import { createHash } from 'node:crypto';
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListPartsCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { StorageProviderConfig } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ResumableStoragePutOptions, StorageProvider, StoredObjectInfo } from './types.ts';

const MULTIPART_PART_SIZE = 8 * 1024 * 1024;

interface S3MultipartPart {
  partNumber: number;
  eTag: string;
}

interface S3MultipartState {
  uploadId: string;
  parts: S3MultipartPart[];
}

class InvalidStorageSourceError extends Error {}

function readMultipartState(value: Record<string, unknown> | undefined): S3MultipartState | undefined {
  if (typeof value?.uploadId !== 'string' || !value.uploadId.trim() || !Array.isArray(value.parts)) return undefined;
  const parts = value.parts.flatMap((part): S3MultipartPart[] => {
    if (!part || typeof part !== 'object' || Array.isArray(part)) return [];
    const candidate = part as Record<string, unknown>;
    return Number.isInteger(candidate.partNumber) && Number(candidate.partNumber) > 0 && typeof candidate.eTag === 'string'
      ? [{ partNumber: Number(candidate.partNumber), eTag: candidate.eTag }]
      : [];
  });
  return { uploadId: value.uploadId, parts };
}

function errorName(error: unknown): string | undefined {
  if (error && typeof error === 'object' && 'name' in error && typeof error.name === 'string') return error.name;
  return undefined;
}

function isMissingS3Object(error: unknown): boolean {
  if (errorName(error) === 'NotFound' || errorName(error) === 'NoSuchKey') return true;
  if (!error || typeof error !== 'object' || !('$metadata' in error)) return false;
  const metadata = (error as { $metadata?: { httpStatusCode?: unknown } }).$metadata;
  return metadata?.httpStatusCode === 404;
}

/** 通过 AWS S3 协议访问兼容对象存储，具体服务由 endpoint、bucket 与密钥决定。 */
export class S3CompatibleProvider implements StorageProvider {
  readonly id: string;
  readonly name: string;
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(config: StorageProviderConfig) {
    if (config.kind !== 's3-compatible') throw new Error('S3 兼容存储配置类型无效');
    if (!config.endpoint || !config.bucket || !config.region || !config.accessKeyId || !config.secretAccessKey) {
      throw new Error('S3 兼容存储需要配置 Endpoint、Bucket、地域和访问密钥');
    }
    const endpoint = new URL(config.endpoint);
    if (!['http:', 'https:'].includes(endpoint.protocol)) throw new Error('S3 Endpoint 只支持 HTTP 或 HTTPS');
    this.id = config.id;
    this.name = config.name;
    this.bucket = config.bucket;
    this.client = new S3Client({
      endpoint: endpoint.toString().replace(/\/$/u, ''),
      region: config.region,
      forcePathStyle: config.forcePathStyle ?? true,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    });
  }

  async checkHealth(): Promise<string> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      return `对象存储 Bucket 可用：${this.bucket}`;
    } catch (error) { throw new Error(`检查对象存储 Bucket 失败：${this.bucket}`, { cause: error }); }
  }

  async put(key: string, content: Uint8Array, contentType: string): Promise<StoredObjectInfo> {
    const checksum = createHash('sha256').update(content).digest('hex');
    try {
      await this.client.send(new PutObjectCommand({
        Bucket: this.bucket, Key: key, Body: content, ContentType: contentType,
        Metadata: { 'knowria-sha256': checksum },
      }));
      return { sizeBytes: content.byteLength, contentType, checksum };
    } catch (error) { throw new Error('上传对象存储文件失败', { cause: error }); }
  }

  async get(key: string, options: { signal?: AbortSignal } = {}): Promise<ReadableStream<Uint8Array>> {
    try {
      const result = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }), { abortSignal: options.signal });
      if (!result.Body) throw new Error('对象存储返回了空文件流');
      return result.Body.transformToWebStream() as ReadableStream<Uint8Array>;
    } catch (error) { throw new Error('读取对象存储文件失败', { cause: error }); }
  }

  /** 以 S3 分片上传保存检查点，重试时只重新上传服务端尚未确认的分片。 */
  async putResumable(key: string, source: ReadableStream<Uint8Array>, contentType: string, options: ResumableStoragePutOptions): Promise<StoredObjectInfo> {
    if (!Number.isSafeInteger(options.expectedSize) || options.expectedSize < 0) throw new Error('S3 兼容存储续传文件大小无效');

    if (options.expectedChecksum) {
      try {
        const existing = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }), { abortSignal: options.signal });
        if (existing.ContentLength === options.expectedSize && existing.Metadata?.['knowria-sha256'] === options.expectedChecksum) {
          const sourceHash = createHash('sha256');
          const sourceReader = source.getReader();
          let sourceBytesRead = 0;
          try {
            while (true) {
              options.signal?.throwIfAborted();
              const item = await sourceReader.read();
              if (item.done) break;
              sourceBytesRead += item.value.byteLength;
              if (sourceBytesRead > options.expectedSize) throw new InvalidStorageSourceError(`S3 续传源文件超出对象记录大小：${key}`);
              sourceHash.update(item.value);
            }
          } catch (error) {
            try {
              await sourceReader.cancel(error);
            } catch (cancelError) {
              throw new AggregateError([error, cancelError], `取消已存在目标对象对应的 S3 源文件流失败：${key}`);
            }
            throw error;
          } finally {
            sourceReader.releaseLock();
          }
          const sourceChecksum = sourceHash.digest('hex');
          if (sourceBytesRead !== options.expectedSize || sourceChecksum !== options.expectedChecksum) {
            throw new InvalidStorageSourceError(`S3 续传源文件与已存在目标对象不匹配：${key}`);
          }
          await options.onProgress({ uploadId: '', parts: [] }, options.expectedSize);
          return { sizeBytes: options.expectedSize, contentType: existing.ContentType ?? contentType, checksum: options.expectedChecksum };
        }
      } catch (error) {
        if (!isMissingS3Object(error)) throw new Error(`检查 S3 续传目标对象失败：${key}`, { cause: error });
      }
    }

    const hash = createHash('sha256');
    const reader = source.getReader();
    let state = readMultipartState(options.resumeState);
    let sourceBytesRead = 0;
    let partNumber = 1;
    let pending = new Uint8Array(0);
    const completedParts = new Map<number, string>();

    try {
      if (options.expectedSize === 0) {
        while (true) {
          options.signal?.throwIfAborted();
          const item = await reader.read();
          if (item.done) break;
          sourceBytesRead += item.value.byteLength;
          hash.update(item.value);
          if (sourceBytesRead > 0) throw new InvalidStorageSourceError('空文件迁移时源内容出现非空数据');
        }
        const checksum = hash.digest('hex');
        if (options.expectedChecksum && checksum !== options.expectedChecksum) throw new InvalidStorageSourceError('空文件源校验和与对象记录不匹配');
        await this.client.send(new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: new Uint8Array(0),
          ContentType: contentType,
          Metadata: { 'knowria-sha256': checksum },
        }), { abortSignal: options.signal });
        await options.onProgress({ uploadId: '', parts: [] }, 0);
        return { sizeBytes: 0, contentType, checksum };
      }

      if (state) {
        try {
          const remoteParts = await this.listMultipartParts(key, state.uploadId, options.signal);
          state = { uploadId: state.uploadId, parts: remoteParts };
        } catch (error) {
          if (errorName(error) !== 'NoSuchUpload') throw error;
          state = undefined;
        }
      }
      if (!state) {
        const created = await this.client.send(new CreateMultipartUploadCommand({
          Bucket: this.bucket,
          Key: key,
          ContentType: contentType,
          ...(options.expectedChecksum ? { Metadata: { 'knowria-sha256': options.expectedChecksum } } : {}),
        }), { abortSignal: options.signal });
        if (!created.UploadId) throw new Error(`S3 未返回分片上传标识：${key}`);
        state = { uploadId: created.UploadId, parts: [] };
      }

      for (const part of state.parts) completedParts.set(part.partNumber, part.eTag);
      await options.onProgress(this.serializeMultipartState(state.uploadId, completedParts), this.completedByteCount(completedParts, options.expectedSize));

      const uploadPart = async (content: Uint8Array): Promise<void> => {
        if (partNumber > 10_000) throw new Error(`S3 分片数量超过 10000 个：${key}`);
        if (!completedParts.has(partNumber)) {
          const uploaded = await this.client.send(new UploadPartCommand({
            Bucket: this.bucket,
            Key: key,
            UploadId: state!.uploadId,
            PartNumber: partNumber,
            Body: content,
          }), { abortSignal: options.signal });
          if (!uploaded.ETag) throw new Error(`S3 未返回第 ${partNumber} 个分片的校验标识：${key}`);
          completedParts.set(partNumber, uploaded.ETag);
          const progress = this.completedByteCount(completedParts, options.expectedSize);
          await options.onProgress(this.serializeMultipartState(state!.uploadId, completedParts), progress);
        }
        partNumber += 1;
      };

      while (true) {
        options.signal?.throwIfAborted();
        const item = await reader.read();
        if (item.done) break;
        const chunk = item.value;
        hash.update(chunk);
        sourceBytesRead += chunk.byteLength;
        if (sourceBytesRead > options.expectedSize) throw new InvalidStorageSourceError(`S3 迁移源文件超出对象记录大小：预期 ${options.expectedSize} 字节`);
        const combined = new Uint8Array(pending.byteLength + chunk.byteLength);
        combined.set(pending);
        combined.set(chunk, pending.byteLength);
        pending = combined;
        while (pending.byteLength >= MULTIPART_PART_SIZE) {
          await uploadPart(pending.subarray(0, MULTIPART_PART_SIZE));
          pending = pending.subarray(MULTIPART_PART_SIZE);
        }
      }
      options.signal?.throwIfAborted();
      if (sourceBytesRead !== options.expectedSize) {
        throw new InvalidStorageSourceError(`S3 迁移源文件大小不符：预期 ${options.expectedSize} 字节，读取 ${sourceBytesRead} 字节`);
      }
      if (pending.byteLength > 0) await uploadPart(pending);
      const checksum = hash.digest('hex');
      if (options.expectedChecksum && checksum !== options.expectedChecksum) {
        throw new InvalidStorageSourceError(`S3 迁移源校验和不匹配：预期 ${options.expectedChecksum}，实际 ${checksum}`);
      }

      const parts = [...completedParts.entries()]
        .sort(([left], [right]) => left - right)
        .map(([number, eTag]) => ({ PartNumber: number, ETag: eTag }));
      await this.client.send(new CompleteMultipartUploadCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: state.uploadId,
        MultipartUpload: { Parts: parts },
      }), { abortSignal: options.signal });
      return { sizeBytes: sourceBytesRead, contentType, checksum };
    } catch (error) {
      const cleanupErrors: unknown[] = [error];
      try {
        await reader.cancel(error);
      } catch (cancelError) {
        cleanupErrors.push(cancelError);
      }
      if (error instanceof InvalidStorageSourceError && state) {
        try {
          await this.client.send(new AbortMultipartUploadCommand({ Bucket: this.bucket, Key: key, UploadId: state.uploadId }));
        } catch (abortError) {
          if (errorName(abortError) !== 'NoSuchUpload') cleanupErrors.push(abortError);
        }
        try {
          await options.onProgress({ uploadId: '', parts: [] }, 0);
        } catch (progressError) {
          cleanupErrors.push(progressError);
        }
      }
      if (cleanupErrors.length > 1) throw new AggregateError(cleanupErrors, `S3 对象续传失败并且资源清理未能全部完成：${key}`);
      throw new Error(`S3 对象续传失败：${key}`, { cause: error });
    } finally {
      reader.releaseLock();
    }
  }

  private async listMultipartParts(key: string, uploadId: string, signal?: AbortSignal): Promise<S3MultipartPart[]> {
    const parts: S3MultipartPart[] = [];
    let partNumberMarker: string | undefined;
    let truncated = true;
    while (truncated) {
      const page = await this.client.send(new ListPartsCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: uploadId,
        ...(partNumberMarker === undefined ? {} : { PartNumberMarker: partNumberMarker }),
      }), { abortSignal: signal });
      for (const part of page.Parts ?? []) {
        if (part.PartNumber !== undefined && part.ETag) parts.push({ partNumber: part.PartNumber, eTag: part.ETag });
      }
      truncated = page.IsTruncated ?? false;
      partNumberMarker = page.NextPartNumberMarker;
      if (truncated && partNumberMarker === undefined) throw new Error(`S3 分片分页缺少下一页标记：${key}`);
    }
    return parts;
  }

  private serializeMultipartState(uploadId: string, parts: Map<number, string>): Record<string, unknown> {
    return {
      uploadId,
      parts: [...parts.entries()].sort(([left], [right]) => left - right).map(([partNumber, eTag]) => ({ partNumber, eTag })),
    };
  }

  private completedByteCount(parts: Map<number, string>, totalBytes: number): number {
    let completedBytes = 0;
    for (const partNumber of parts.keys()) {
      completedBytes += Math.min(MULTIPART_PART_SIZE, Math.max(0, totalBytes - (partNumber - 1) * MULTIPART_PART_SIZE));
    }
    return Math.min(totalBytes, completedBytes);
  }

  async delete(key: string): Promise<void> {
    try { await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key })); }
    catch (error) { throw new Error('删除对象存储文件失败', { cause: error }); }
  }

  async stat(key: string): Promise<StoredObjectInfo> {
    try {
      const result = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return {
        sizeBytes: result.ContentLength ?? 0,
        contentType: result.ContentType ?? 'application/octet-stream',
        checksum: result.Metadata?.['knowria-sha256'] ?? result.ChecksumSHA256 ?? '',
      };
    } catch (error) { throw new Error('读取对象存储文件信息失败', { cause: error }); }
  }
}
