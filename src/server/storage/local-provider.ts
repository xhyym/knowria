import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { StorageProviderConfig } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ResumableStoragePutOptions, StorageProvider, StoredObjectInfo } from './types.ts';

class InvalidLocalStorageSourceError extends Error {}

/** 将对象键安全映射到应用配置的本地根目录。 */
export class LocalFilesystemProvider implements StorageProvider {
  readonly id: string;
  readonly name: string;
  private readonly rootPath: string;

  constructor(config: StorageProviderConfig) {
    if (config.kind !== 'local' || !config.rootPath?.trim()) throw new Error('本地存储缺少根目录配置');
    this.id = config.id;
    this.name = config.name;
    this.rootPath = resolve(config.rootPath);
  }

  async checkHealth(): Promise<string> {
    await mkdir(this.rootPath, { recursive: true });
    const info = await stat(this.rootPath);
    if (!info.isDirectory()) throw new Error('本地存储根路径不是目录');
    return `本地目录可用：${this.rootPath}`;
  }

  async put(key: string, content: Uint8Array, contentType: string): Promise<StoredObjectInfo> {
    const targetPath = this.resolveKey(key);
    const temporaryPath = `${targetPath}.${randomUUID()}.tmp`;
    await mkdir(resolve(targetPath, '..'), { recursive: true });
    try {
      await writeFile(temporaryPath, content, { flag: 'wx' });
      await rename(temporaryPath, targetPath);
    } catch (error) {
      try {
        await unlink(temporaryPath);
      } catch (cleanupError) {
        if ((cleanupError as NodeJS.ErrnoException).code !== 'ENOENT') {
          throw new AggregateError([error, cleanupError], `写入本地对象失败且清理暂存文件也失败：${basename(targetPath)}`);
        }
      }
      const detail = error instanceof Error && error.message ? `（${error.message}）` : '';
      throw new Error(`写入本地存储对象失败：${basename(targetPath)}${detail}`, { cause: error });
    }
    return { sizeBytes: content.byteLength, contentType, checksum: createHash('sha256').update(content).digest('hex') };
  }

  /** 通过固定偏移暂存文件续写对象，进程中断后按数据库确认位置恢复。 */
  async putResumable(key: string, source: ReadableStream<Uint8Array>, contentType: string, options: ResumableStoragePutOptions): Promise<StoredObjectInfo> {
    if (!/^[0-9a-f-]{36}$/iu.test(options.sessionId)) throw new Error('本地对象续传会话标识无效');
    if (!Number.isSafeInteger(options.expectedSize) || options.expectedSize < 0) throw new Error('本地对象续传文件大小无效');

    const targetPath = this.resolveKey(key);
    const temporaryDirectory = resolve(this.rootPath, '.knowria-multipart');
    const temporaryPath = resolve(temporaryDirectory, `${options.sessionId}.part`);
    await mkdir(dirname(targetPath), { recursive: true });
    await mkdir(temporaryDirectory, { recursive: true, mode: 0o700 });

    let existingTarget: Awaited<ReturnType<typeof stat>> | undefined;
    try {
      existingTarget = await stat(targetPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`检查本地续传目标文件失败：${basename(targetPath)}`, { cause: error });
    }
    if (existingTarget && existingTarget.size === options.expectedSize && options.expectedChecksum) {
      const existingInfo = await this.stat(key);
      if (existingInfo.checksum === options.expectedChecksum) {
        const sourceHash = createHash('sha256');
        const reader = source.getReader();
        let sourceBytesRead = 0;
        try {
          while (true) {
            options.signal?.throwIfAborted();
            const item = await reader.read();
            if (item.done) break;
            sourceBytesRead += item.value.byteLength;
            sourceHash.update(item.value);
          }
        } finally {
          reader.releaseLock();
        }
        const sourceChecksum = sourceHash.digest('hex');
        if (sourceBytesRead !== options.expectedSize || sourceChecksum !== options.expectedChecksum) {
          throw new InvalidLocalStorageSourceError(`源文件与已存在的本地目标对象不匹配：预期 ${options.expectedSize} 字节，读取 ${sourceBytesRead} 字节`);
        }
        await options.onProgress({ bytesWritten: options.expectedSize }, options.expectedSize);
        return { ...existingInfo, contentType };
      }
    }

    let handle: Awaited<ReturnType<typeof open>>;
    try {
      handle = await open(temporaryPath, 'a+');
    } catch (error) {
      throw new Error(`创建本地续传暂存文件失败：${options.sessionId}`, { cause: error });
    }

    const checksum = createHash('sha256');
    let sourceBytesRead = 0;
    let bytesSinceCheckpoint = 0;
    let bytesWritten = 0;
    let handleOpen = true;
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
      const storedOffset = options.resumeState?.bytesWritten;
      const requestedOffset = typeof storedOffset === 'number' && Number.isSafeInteger(storedOffset) && storedOffset >= 0 ? storedOffset : 0;
      const fileInfo = await handle.stat();
      bytesWritten = Math.min(requestedOffset, fileInfo.size, options.expectedSize);
      await handle.truncate(bytesWritten);
      reader = source.getReader();
      while (true) {
        options.signal?.throwIfAborted();
        const item = await reader.read();
        if (item.done) break;
        const chunk = item.value;
        checksum.update(chunk);
        const chunkStart = sourceBytesRead;
        sourceBytesRead += chunk.byteLength;
        if (sourceBytesRead > options.expectedSize) throw new InvalidLocalStorageSourceError(`源文件超出对象记录大小：预期 ${options.expectedSize} 字节`);

        if (sourceBytesRead > bytesWritten) {
          const skipBytes = Math.max(0, bytesWritten - chunkStart);
          const remaining = chunk.subarray(skipBytes);
          let writtenFromChunk = 0;
          while (writtenFromChunk < remaining.byteLength) {
            const result = await handle.write(remaining, writtenFromChunk, remaining.byteLength - writtenFromChunk, null);
            if (result.bytesWritten <= 0) throw new Error('本地续传写入未能前进');
            writtenFromChunk += result.bytesWritten;
          }
          bytesWritten += remaining.byteLength;
          bytesSinceCheckpoint += remaining.byteLength;
        }

        if (bytesSinceCheckpoint >= 1024 * 1024) {
          await handle.sync();
          await options.onProgress({ bytesWritten }, bytesWritten);
          bytesSinceCheckpoint = 0;
        }
      }
      options.signal?.throwIfAborted();
      if (sourceBytesRead !== options.expectedSize || bytesWritten !== options.expectedSize) {
        throw new InvalidLocalStorageSourceError(`源文件大小不符：预期 ${options.expectedSize} 字节，读取 ${sourceBytesRead} 字节，已恢复 ${bytesWritten} 字节`);
      }
      const actualChecksum = checksum.digest('hex');
      if (options.expectedChecksum && actualChecksum !== options.expectedChecksum) {
        throw new InvalidLocalStorageSourceError(`源文件校验和不匹配：预期 ${options.expectedChecksum}，实际 ${actualChecksum}`);
      }
      await handle.sync();
      await options.onProgress({ bytesWritten }, bytesWritten);
      await handle.close();
      handleOpen = false;
      await rename(temporaryPath, targetPath);
      return { sizeBytes: bytesWritten, contentType, checksum: actualChecksum };
    } catch (error) {
      if (error instanceof InvalidLocalStorageSourceError) {
        try {
          await reader?.cancel(error);
        } catch (cancelError) {
          throw new AggregateError([error, cancelError], `取消不符合对象记录的本地源文件流失败：${options.sessionId}`);
        }
        if (handleOpen) {
          try {
            await handle.close();
            handleOpen = false;
          } catch (closeError) {
            throw new AggregateError([error, closeError], `关闭无效的本地续传文件失败：${options.sessionId}`);
          }
        }
        try {
          await unlink(temporaryPath);
        } catch (cleanupError) {
          if ((cleanupError as NodeJS.ErrnoException).code !== 'ENOENT') {
            throw new AggregateError([error, cleanupError], `清理无效的本地续传文件失败：${options.sessionId}`);
          }
        }
        try {
          await options.onProgress({ bytesWritten: 0 }, 0);
        } catch (progressError) {
          throw new AggregateError([error, progressError], `清除无效本地续传进度失败：${options.sessionId}`);
        }
        throw new Error(`本地源文件校验失败：${basename(targetPath)}`, { cause: error });
      }
      if (reader) {
        try {
          await reader.cancel(error);
        } catch (cancelError) {
          throw new AggregateError([error, cancelError], `取消本地存储源文件流失败：${options.sessionId}`);
        }
      }
      if (handleOpen) {
        try {
          await handle.close();
          handleOpen = false;
        } catch (closeError) {
          throw new AggregateError([error, closeError], `关闭本地续传文件失败：${options.sessionId}`);
        }
      }
      if (options.signal?.aborted) throw error;
      throw new Error(`本地存储对象续传失败：${basename(targetPath)}`, { cause: error });
    } finally {
      reader?.releaseLock();
    }
  }

  async get(key: string, options: { signal?: AbortSignal } = {}): Promise<ReadableStream<Uint8Array>> {
    const stream = createReadStream(this.resolveKey(key), { signal: options.signal });
    return Readable.toWeb(stream) as ReadableStream<Uint8Array>;
  }

  async delete(key: string): Promise<void> {
    const { unlink } = await import('node:fs/promises');
    try { await unlink(this.resolveKey(key)); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('删除本地存储对象失败', { cause: error });
    }
  }

  async stat(key: string): Promise<StoredObjectInfo> {
    const targetPath = this.resolveKey(key);
    try {
      const info = await stat(targetPath);
      const checksum = createHash('sha256');
      for await (const chunk of createReadStream(targetPath)) checksum.update(chunk);
      return { sizeBytes: info.size, contentType: 'application/octet-stream', checksum: checksum.digest('hex') };
    } catch (error) { throw new Error('读取本地存储对象信息失败', { cause: error }); }
  }

  private resolveKey(key: string): string {
    if (!key.trim() || key.includes('\\') || key.startsWith('/')) throw new Error('存储对象键格式无效');
    const targetPath = resolve(this.rootPath, key);
    const relativePath = relative(this.rootPath, targetPath);
    if (!relativePath || relativePath === '..' || relativePath.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) || isAbsolute(relativePath)) {
      throw new Error('存储对象键不能越过本地根目录');
    }
    return targetPath;
  }
}
