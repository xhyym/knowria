import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, mkdir, unlink, readFile, rename, stat, readdir, writeFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { MAX_DOCUMENT_UPLOAD_BYTES } from '../../shared/document-types.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { loadEnvConfig } from '../env.ts';

export const MAX_UPLOAD_BYTES = MAX_DOCUMENT_UPLOAD_BYTES;
export const MAX_RESUMABLE_UPLOAD_CHUNK_BYTES = 1024 * 1024;
const UPLOAD_STAGING_ROOT = resolve(process.cwd(), loadEnvConfig().uploadStagingRoot);
const MAX_ACTIVE_RESUMABLE_UPLOADS_PER_USER = 8;
const MAX_RESERVED_RESUMABLE_UPLOAD_BYTES_PER_USER = 200 * 1024 * 1024;
const RESUMABLE_UPLOAD_IDLE_TIMEOUT_MS = 24 * 60 * 60 * 1000;

export interface ResumableUploadMetadata {
  uploadId: string;
  workspaceId: string;
  userId: string;
  deviceId: string;
  knowledgeBaseId: string;
  documentId: string;
  totalBytes: number;
  receivedBytes: number;
  checksum: string;
  contentType: string;
  fileName: string;
  status: 'uploading' | 'processing';
  taskId?: string;
  createdAt: string;
  updatedAt: string;
}

export class UploadStagingInputError extends Error {
  constructor(message: string, readonly statusCode: 400 | 413) {
    super(message);
    this.name = 'UploadStagingInputError';
  }
}

export class UploadStagingConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UploadStagingConflictError';
  }
}

const activeChunkWrites = new Set<string>();
const uploadCreationLocks = new Map<string, Promise<void>>();

/** 将原始上传流直接写入受限暂存目录，避免在 API 进程中聚合大文件。 */
export async function stageUploadedFile(source: AsyncIterable<Uint8Array>): Promise<{ id: string; sizeBytes: number }> {
  await mkdir(UPLOAD_STAGING_ROOT, { recursive: true, mode: 0o700 });
  const id = randomUUID();
  const filePath = resolve(UPLOAD_STAGING_ROOT, `${id}.upload`);
  const file = await open(filePath, 'wx', 0o600);
  let sizeBytes = 0;
  try {
    for await (const chunk of source) {
      sizeBytes += chunk.byteLength;
      if (sizeBytes > MAX_UPLOAD_BYTES) throw new UploadStagingInputError('文件超过 25 MiB 限制', 413);
      let offset = 0;
      while (offset < chunk.byteLength) {
        const result = await file.write(chunk, offset, chunk.byteLength - offset);
        if (result.bytesWritten <= 0) throw new Error('写入上传暂存文件时没有进展');
        offset += result.bytesWritten;
      }
    }
    if (sizeBytes === 0) throw new UploadStagingInputError('上传文件不能为空', 400);
    await file.sync();
    return { id, sizeBytes };
  } catch (error) {
    await file.close();
    await unlink(filePath).catch(() => undefined);
    throw error;
  } finally {
    await file.close().catch(() => undefined);
  }
}

function resolveStagedUploadPath(id: string): string {
  if (!/^[0-9a-f-]{36}$/iu.test(id)) throw new Error('上传暂存 ID 无效');
  const path = resolve(UPLOAD_STAGING_ROOT, `${id}.upload`);
  const relativePath = relative(UPLOAD_STAGING_ROOT, path);
  if (!relativePath || relativePath === '..' || relativePath.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) || isAbsolute(relativePath)) throw new Error('上传暂存路径无效');
  return path;
}

function resolveResumableMetadataPath(id: string): string {
  return `${resolveStagedUploadPath(id)}.session.json`;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseResumableUploadMetadata(value: unknown, uploadId: string): ResumableUploadMetadata {
  if (!isPlainRecord(value)
    || value.uploadId !== uploadId
    || typeof value.workspaceId !== 'string'
    || typeof value.userId !== 'string'
    || typeof value.deviceId !== 'string'
    || typeof value.knowledgeBaseId !== 'string'
    || typeof value.documentId !== 'string'
    || !Number.isSafeInteger(value.totalBytes)
    || Number(value.totalBytes) <= 0
    || Number(value.totalBytes) > MAX_UPLOAD_BYTES
    || !Number.isSafeInteger(value.receivedBytes)
    || Number(value.receivedBytes) < 0
    || Number(value.receivedBytes) > Number(value.totalBytes)
    || typeof value.checksum !== 'string'
    || !/^[a-f0-9]{64}$/iu.test(value.checksum)
    || typeof value.contentType !== 'string'
    || typeof value.fileName !== 'string'
    || (value.status !== 'uploading' && value.status !== 'processing')
    || (value.taskId !== undefined && typeof value.taskId !== 'string')
    || typeof value.createdAt !== 'string'
    || Number.isNaN(Date.parse(value.createdAt))
    || typeof value.updatedAt !== 'string'
    || Number.isNaN(Date.parse(value.updatedAt))) {
    throw new Error(`读取分块上传会话元数据失败，内容无效：${uploadId}`);
  }
  return {
    uploadId,
    workspaceId: value.workspaceId,
    userId: value.userId,
    deviceId: value.deviceId,
    knowledgeBaseId: value.knowledgeBaseId,
    documentId: value.documentId,
    totalBytes: Number(value.totalBytes),
    receivedBytes: Number(value.receivedBytes),
    checksum: value.checksum,
    contentType: value.contentType,
    fileName: value.fileName,
    status: value.status,
    ...(typeof value.taskId === 'string' ? { taskId: value.taskId } : {}),
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
  };
}

async function writeResumableMetadata(metadata: ResumableUploadMetadata): Promise<void> {
  const metadataPath = resolveResumableMetadataPath(metadata.uploadId);
  const temporaryPath = `${metadataPath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, JSON.stringify(metadata), { flag: 'wx', mode: 0o600 });
    await rename(temporaryPath, metadataPath);
  } catch (error) {
    await unlink(temporaryPath).catch(() => undefined);
    throw new Error(`保存分块上传会话失败：${metadata.uploadId}`, { cause: error });
  }
}

/** 创建可在请求中断后继续写入的原件会话，并将其绑定到工作区、账号和设备。 */
export async function createResumableUpload(input: Omit<ResumableUploadMetadata, 'receivedBytes' | 'status' | 'createdAt' | 'updatedAt' | 'taskId'>): Promise<ResumableUploadMetadata> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(input.uploadId)) throw new UploadStagingInputError('分块上传会话 ID 无效', 400);
  if (!Number.isSafeInteger(input.totalBytes) || input.totalBytes <= 0 || input.totalBytes > MAX_UPLOAD_BYTES) throw new UploadStagingInputError('同步原件大小必须在 1 字节到 25 MiB 之间', 413);
  if (!/^[a-f0-9]{64}$/iu.test(input.checksum)) throw new UploadStagingInputError('同步原件 SHA-256 校验值无效', 400);
  if (!input.fileName.trim() || input.fileName.length > 200 || /[\u0000-\u001f\u007f]/u.test(input.fileName)) throw new UploadStagingInputError('同步原件文件名无效', 400);
  if (!input.contentType.trim() || input.contentType.length > 200 || /[\u0000-\u001f\u007f]/u.test(input.contentType)) throw new UploadStagingInputError('同步原件 Content-Type 无效', 400);
  await mkdir(UPLOAD_STAGING_ROOT, { recursive: true, mode: 0o700 });
  return withUploadCreationLock(input.userId, async () => {
    const existing = await getResumableUpload(input.uploadId);
    if (existing) {
      const sameInput = existing.workspaceId === input.workspaceId
        && existing.userId === input.userId
        && existing.deviceId === input.deviceId
        && existing.knowledgeBaseId === input.knowledgeBaseId
        && existing.documentId === input.documentId
        && existing.totalBytes === input.totalBytes
        && existing.checksum === input.checksum
        && existing.contentType === input.contentType
        && existing.fileName === input.fileName;
      if (!sameInput) throw new UploadStagingConflictError('分块上传会话已绑定到其他文件或设备');
      return existing;
    }

    const reservation = await readActiveUploadReservation(input.userId);
    if (reservation.sessionCount >= MAX_ACTIVE_RESUMABLE_UPLOADS_PER_USER
      || reservation.reservedBytes + input.totalBytes > MAX_RESERVED_RESUMABLE_UPLOAD_BYTES_PER_USER) {
      throw new UploadStagingConflictError('当前账号有过多未完成的文件同步，请先完成或等待过期会话清理');
    }

    const filePath = resolveStagedUploadPath(input.uploadId);
    const file = await open(filePath, 'wx', 0o600).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new UploadStagingConflictError('分块上传会话文件已存在，请创建新的会话');
      throw new Error(`创建分块上传暂存文件失败：${input.uploadId}`, { cause: error });
    });
    try {
      await file.sync();
    } finally {
      await file.close();
    }
    const timestamp = new Date().toISOString();
    const metadata: ResumableUploadMetadata = { ...input, receivedBytes: 0, status: 'uploading', createdAt: timestamp, updatedAt: timestamp };
    try {
      await writeResumableMetadata(metadata);
    } catch (error) {
      await unlink(filePath).catch(() => undefined);
      throw error;
    }
    return metadata;
  });
}

async function withUploadCreationLock<T>(userId: string, operation: () => Promise<T>): Promise<T> {
  const previous = uploadCreationLocks.get(userId) ?? Promise.resolve();
  let releaseLock: () => void = () => undefined;
  const ownLock = new Promise<void>(resolveLock => { releaseLock = resolveLock; });
  const queued = previous.then(() => ownLock);
  uploadCreationLocks.set(userId, queued);
  await previous;
  try {
    return await operation();
  } finally {
    releaseLock();
    if (uploadCreationLocks.get(userId) === queued) uploadCreationLocks.delete(userId);
  }
}

async function readActiveUploadReservation(userId: string): Promise<{ sessionCount: number; reservedBytes: number }> {
  const entries = await readdir(UPLOAD_STAGING_ROOT, { withFileTypes: true });
  const idleCutoff = Date.now() - RESUMABLE_UPLOAD_IDLE_TIMEOUT_MS;
  let sessionCount = 0;
  let reservedBytes = 0;
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.upload.session.json')) continue;
    const uploadId = entry.name.slice(0, -'.upload.session.json'.length);
    if (!/^[0-9a-f-]{36}$/iu.test(uploadId)) continue;
    const metadata = await getResumableUpload(uploadId);
    if (!metadata || metadata.userId !== userId || metadata.status !== 'uploading' || Date.parse(metadata.updatedAt) < idleCutoff) continue;
    try {
      const info = await stat(resolveStagedUploadPath(uploadId));
      if (!info.isFile()) continue;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw new Error(`检查活动分块上传暂存文件失败：${uploadId}`, { cause: error });
    }
    sessionCount += 1;
    reservedBytes += metadata.totalBytes;
  }
  return { sessionCount, reservedBytes };
}

/** 只读取元数据，不通过客户端提供的路径访问暂存目录。 */
export async function getResumableUpload(uploadId: string): Promise<ResumableUploadMetadata | undefined> {
  const metadataPath = resolveResumableMetadataPath(uploadId);
  let serialized: string;
  try {
    serialized = await readFile(metadataPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new Error(`读取分块上传会话失败：${uploadId}`, { cause: error });
  }
  try {
    return parseResumableUploadMetadata(JSON.parse(serialized) as unknown, uploadId);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('读取分块上传会话元数据失败')) throw error;
    throw new Error(`解析分块上传会话失败：${uploadId}`, { cause: error });
  }
}

/** 只接受按服务端确认偏移开始的连续块，偏移仅在文件同步落盘后推进。 */
export async function appendResumableUploadChunk(input: {
  uploadId: string;
  offset: number;
  totalBytes: number;
  chunkBytes: number;
  source: AsyncIterable<Uint8Array>;
}): Promise<ResumableUploadMetadata> {
  if (activeChunkWrites.has(input.uploadId)) throw new UploadStagingConflictError('此分块上传会话已有数据正在写入');
  activeChunkWrites.add(input.uploadId);
  try {
    const metadata = await getResumableUpload(input.uploadId);
    if (!metadata || metadata.status !== 'uploading') throw new UploadStagingConflictError('分块上传会话不存在或已进入解析阶段');
    if (metadata.totalBytes !== input.totalBytes || metadata.receivedBytes !== input.offset) throw new UploadStagingConflictError(`分块偏移无效，服务端当前已保存 ${metadata.receivedBytes} 字节`);
    if (!Number.isSafeInteger(input.chunkBytes) || input.chunkBytes <= 0 || input.chunkBytes > MAX_RESUMABLE_UPLOAD_CHUNK_BYTES
      || input.offset + input.chunkBytes > metadata.totalBytes) throw new UploadStagingInputError('同步分块大小无效，单块最多 1 MiB', 413);

    const filePath = resolveStagedUploadPath(input.uploadId);
    const file = await open(filePath, 'r+').catch(error => { throw new Error(`打开分块上传暂存文件失败：${input.uploadId}`, { cause: error }); });
    let receivedChunkBytes = 0;
    try {
      const fileInfo = await file.stat();
      if (!fileInfo.isFile() || fileInfo.size < input.offset) throw new UploadStagingConflictError('分块暂存文件小于服务端确认偏移，无法安全续传');
      for await (const rawChunk of input.source) {
        const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
        receivedChunkBytes += chunk.byteLength;
        if (receivedChunkBytes > input.chunkBytes) throw new UploadStagingInputError('分块请求体超过 Content-Range 声明大小', 413);
        let chunkOffset = 0;
        while (chunkOffset < chunk.byteLength) {
          const result = await file.write(chunk, chunkOffset, chunk.byteLength - chunkOffset, input.offset + receivedChunkBytes - chunk.byteLength + chunkOffset);
          if (result.bytesWritten <= 0) throw new Error('写入同步分块时没有进展');
          chunkOffset += result.bytesWritten;
        }
      }
      if (receivedChunkBytes !== input.chunkBytes) throw new UploadStagingInputError('分块请求体大小与 Content-Range 不一致', 400);
      const nextOffset = input.offset + receivedChunkBytes;
      await file.truncate(nextOffset);
      await file.sync();
      const updated: ResumableUploadMetadata = { ...metadata, receivedBytes: nextOffset, updatedAt: new Date().toISOString() };
      await writeResumableMetadata(updated);
      return updated;
    } finally {
      await file.close();
    }
  } finally {
    activeChunkWrites.delete(input.uploadId);
  }
}

/** 完成解析排队后保留会话状态，客户端丢失响应时仍能查到对应任务。 */
export async function markResumableUploadProcessing(uploadId: string, taskId: string): Promise<ResumableUploadMetadata> {
  const metadata = await getResumableUpload(uploadId);
  if (!metadata) throw new UploadStagingConflictError('分块上传会话已过期');
  const updated: ResumableUploadMetadata = { ...metadata, status: 'processing', taskId, updatedAt: new Date().toISOString() };
  await writeResumableMetadata(updated);
  return updated;
}

export async function deleteResumableUploadMetadata(uploadId: string): Promise<void> {
  try {
    await unlink(resolveResumableMetadataPath(uploadId));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`清理分块上传会话元数据失败：${uploadId}`, { cause: error });
  }
}

export async function deleteResumableUpload(uploadId: string): Promise<void> {
  await Promise.all([deleteStagedUpload(uploadId), deleteResumableUploadMetadata(uploadId)]);
}

export async function readStagedUpload(id: string): Promise<Uint8Array> {
  const path = resolveStagedUploadPath(id);
  const info = await stat(path);
  if (!info.isFile() || info.size <= 0 || info.size > MAX_UPLOAD_BYTES) throw new Error('上传暂存文件不存在或大小无效');
  return new Uint8Array(await readFile(path));
}

/** 对暂存原件按流计算摘要，避免上传校验额外复制整份文件到内存。 */
export async function checksumStagedUpload(id: string): Promise<string> {
  const path = resolveStagedUploadPath(id);
  const info = await stat(path);
  if (!info.isFile() || info.size <= 0 || info.size > MAX_UPLOAD_BYTES) throw new Error(`计算原件摘要时发现暂存文件大小无效：${id}`);
  const checksum = createHash('sha256');
  try {
    for await (const chunk of createReadStream(path)) checksum.update(chunk);
  } catch (error) {
    throw new Error(`读取原件暂存文件以计算 SHA-256 失败：${id}`, { cause: error });
  }
  return checksum.digest('hex');
}

export async function deleteStagedUpload(id: string): Promise<void> {
  try {
    await unlink(resolveStagedUploadPath(id));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`清理上传暂存文件失败：${id}`, { cause: error });
  }
}

/**
 * 清理进程中断后遗留的暂存文件。
 * 正在排队或执行的任务，以及七天内可重试的失败或取消任务会传入保护集合。
 */
export async function cleanupOrphanedStagedUploads(protectedIds: ReadonlySet<string>, maxAgeMs = 24 * 60 * 60 * 1000): Promise<number> {
  await mkdir(UPLOAD_STAGING_ROOT, { recursive: true, mode: 0o700 });
  const entries = await readdir(UPLOAD_STAGING_ROOT, { withFileTypes: true });
  const cutoff = Date.now() - Math.max(60_000, maxAgeMs);
  let removed = 0;
  const removedIds = new Set<string>();
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.upload')) continue;
    const id = entry.name.slice(0, -'.upload'.length);
    if (!/^[0-9a-f-]{36}$/iu.test(id) || protectedIds.has(id)) continue;
    const path = resolveStagedUploadPath(id);
    let fileStat;
    try {
      fileStat = await stat(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw new Error(`检查上传暂存文件失败：${id}`, { cause: error });
    }
    if (!fileStat.isFile() || fileStat.mtimeMs >= cutoff) continue;
    try {
      await unlink(path);
      removed += 1;
      removedIds.add(id);
      await deleteResumableUploadMetadata(id);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`清理孤儿上传暂存文件失败：${id}`, { cause: error });
    }
  }
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.upload.session.json')) continue;
    const id = entry.name.slice(0, -'.upload.session.json'.length);
    if (!/^[0-9a-f-]{36}$/iu.test(id) || protectedIds.has(id) || removedIds.has(id)) continue;
    const path = resolveResumableMetadataPath(id);
    let fileStat;
    try { fileStat = await stat(path); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw new Error(`检查分块上传会话文件失败：${id}`, { cause: error });
    }
    if (fileStat.mtimeMs >= cutoff) continue;
    await deleteResumableUploadMetadata(id);
    removed += 1;
  }
  return removed;
}
