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


function nonS3ProtocolHint(host: string, message: string): string | null {
  if (!/XML parse error|Deserialization error|unexpected content|Parsing failed|Invalid character|UnknownError/iu.test(message)) return null;
  if (host.endsWith('volces.com') && !host.includes('-s3')) {
    return 'Endpoint 不兼容 S3 协议：火山引擎 TOS 的 S3 地址需带 -s3（例如 https://tos-s3-cn-beijing.volces.com），当前填的是原生协议地址';
  }
  if (/XML parse error|Deserialization error|unexpected content/iu.test(message)) {
    return '服务返回的数据不是标准 S3 格式，请确认填写的是「S3 兼容访问地址」而不是网页控制台地址';
  }
  return null;
}

/** 通过 AWS S3 协议访问兼容对象存储，具体服务由 endpoint、bucket 与密钥决定。 */
export class S3CompatibleProvider implements StorageProvider {
  readonly id: string;
  readonly name: string;
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly endpointHost: string;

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
    this.endpointHost = endpoint.host;
    this.client = new S3Client({
      endpoint: endpoint.toString().replace(/\/$/u, ''),
      region: config.region,
      forcePathStyle: config.forcePathStyle ?? true,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    });
  }

  async checkHealth(): Promise<string> {
    // 仅 HeadBucket 只能证明「桶存在」，测不出子账号「只能写不能读」等半权限问题。
    // Knowria 存储必须能写入、读回、删除，因此对云端存储执行一次真实的小对象读写删探针测试（探针用完即删）。
    const probeKey = `.knowria-healthcheck-${Date.now().toString(36)}.txt`;
    const probeBody = new TextEncoder().encode(`knowria-healthcheck-${Date.now()}`);
    const classify = (err: unknown): { status?: number; code: string; message: string } => {
      const e = err as { name?: string; message?: string; Code?: string; $metadata?: { httpStatusCode?: number } };
      return {
        status: e.$metadata?.httpStatusCode,
        code: `${e.Code || ''} ${e.name || ''}`,
        message: e.message || '',
      };
    };

    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch (error) {
      const { status, code, message } = classify(error);
      if (status === 404 || /NoSuchBucket|^NotFound$/iu.test(code)) {
        throw new Error(`NoSuchBucket: 存储桶「${this.bucket}」不存在或当前账号不可见`);
      }
      if (status === 403 || /AccessDenied|SignatureDoesNotMatch|InvalidAccessKeyId|Forbidden/iu.test(code)) {
        throw new Error(`AccessDenied: Bucket「${this.bucket}」鉴权失败或没有访问权限（403）`);
      }
      if (status === 301 || /PermanentRedirect/iu.test(code)) {
        throw new Error(`PermanentRedirect: Bucket「${this.bucket}」不在当前配置的 Endpoint 地域`);
      }
      if (/XML parse error|Deserialization error|unexpected content|Parsing failed/iu.test(message)) {
        if (this.endpointHost.endsWith('volces.com') && !this.endpointHost.includes('-s3')) {
          throw new Error('Endpoint 不兼容 S3 协议：火山引擎 TOS 的 S3 地址需带 -s3（例如 https://tos-s3-cn-beijing.volces.com），当前填的是原生协议地址');
        }
        throw new Error('服务返回的数据不是标准 S3 格式，请确认填写的是「S3 兼容访问地址」而不是网页控制台地址');
      }
    }

    // 1. 写入权限
    try {
      await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: probeKey, Body: probeBody, ContentType: 'text/plain' }));
    } catch (error) {
      const { status, code } = classify(error);
      if (status === 403 || /AccessDenied|403/iu.test(`${status} ${code}`)) {
        throw new Error('AccessDenied: 账号没有上传文件（PutObject）权限，请在对象存储控制台为该子账号授权写入权限');
      }
      const msg = (error as Error)?.message || '';
      throw new Error(nonS3ProtocolHint(this.endpointHost, msg) || '向存储桶写入测试文件失败，请检查 Bucket 是否被锁定或网络是否正常');
    }

    // 2. 读回权限（许多「只写权限」模板会导致上传成功但下载文件失败）
    try {
      const readBack = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: probeKey }));
      const bytes = readBack.Body ? await readBack.Body.transformToByteArray() : new Uint8Array(0);
      if (bytes.length !== probeBody.length) throw new Error('读回字节数不一致');
    } catch (error) {
      const { status, code } = classify(error);
      // 读取失败时仍尝试清理测试文件
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: probeKey })).catch(() => {});
      if (status === 403 || /AccessDenied|403/iu.test(`${status} ${code}`)) {
        throw new Error('AccessDenied: 文件可以上传但无法读取（缺少 cos:GetObject / s3:GetObject 下载权限）。没有读取权限时 AI 无法使用已存入云端的文件，请为子账号补充读取权限');
      }
      const msg = (error as Error)?.message || '';
      throw new Error(nonS3ProtocolHint(this.endpointHost, msg) || '读回存储桶测试文件失败，请检查该子账号是否具备 GetObject 读取权限');
    }

    // 3. 删除权限（影响迁移后旧文件清理与覆盖写入）
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: probeKey }));
    } catch (error) {
      const { status, code } = classify(error);
      if (status === 403 || /AccessDenied|403/iu.test(`${status} ${code}`)) {
        throw new Error('AccessDenied: 缺少删除文件（DeleteObject）权限。数据迁移后旧文件将无法自动清理，请为该子账号补充删除权限');
      }
      throw new Error('删除存储桶测试文件失败，请检查 DeleteObject 权限');
    }

    return `对象存储读写权限验证通过：${this.bucket}`;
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
