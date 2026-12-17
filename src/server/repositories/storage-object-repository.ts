import type { StorageObjectRecord } from './storage-object-types.ts';

export interface StorageObjectUpdate {
  sizeBytes?: number;
  contentType?: string;
  checksum?: string;
  status: StorageObjectRecord['status'];
  lastError?: string | null;
}

export interface StorageObjectMigrationTarget {
  providerId: string;
  objectKey: string;
  sizeBytes: number;
  contentType: string;
  checksum: string;
}

/** 文件对象位置、状态和延迟清理队列的数据访问端口。 */
export interface StorageObjectRepository {
  create(input: StorageObjectRecord): Promise<void>;
  findByDocument(documentId: string): Promise<StorageObjectRecord | undefined>;
  listPending(): Promise<StorageObjectRecord[]>;
  update(id: string, values: StorageObjectUpdate): Promise<void>;
  attachToDocument(documentId: string, objectId: string, options?: { recordSyncChange?: boolean }): Promise<void>;
  switchProvider(id: string, target: StorageObjectMigrationTarget): Promise<void>;
  hasReference(providerId: string, objectKey: string): Promise<boolean>;
  enqueueCleanup(providerId: string, objectKey: string): Promise<void>;
  listCleanupTasks(limit?: number): Promise<Array<{ id: string; providerId: string; objectKey: string; attempts: number }>>;
  completeCleanup(id: string): Promise<void>;
  hasCleanupTasks(): Promise<boolean>;
  failCleanup(id: string, attempts: number, error: string): Promise<void>;
}
