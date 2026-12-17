import type { StorageProviderConfig } from '../../shared/contracts.ts';

export interface StoredObjectInfo {
  sizeBytes: number;
  contentType: string;
  checksum: string;
}

export interface ResumableStoragePutOptions {
  sessionId: string;
  expectedSize: number;
  expectedChecksum?: string;
  resumeState?: Record<string, unknown>;
  signal?: AbortSignal;
  onProgress(state: Record<string, unknown>, completedBytes: number): Promise<void>;
}

/** 后端各存储驱动实现此接口，业务流程只使用稳定的对象键读写文件。 */
export interface StorageProvider {
  readonly id: string;
  readonly name: string;
  checkHealth(): Promise<string>;
  put(key: string, content: Uint8Array, contentType: string): Promise<StoredObjectInfo>;
  putResumable?(key: string, source: ReadableStream<Uint8Array>, contentType: string, options: ResumableStoragePutOptions): Promise<StoredObjectInfo>;
  get(key: string, options?: { signal?: AbortSignal }): Promise<ReadableStream<Uint8Array>>;
  delete(key: string): Promise<void>;
  stat(key: string): Promise<StoredObjectInfo>;
}

export type StorageProviderFactory = (config: StorageProviderConfig) => StorageProvider;
