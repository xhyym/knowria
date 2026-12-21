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

/** 原子替换文档解析正文与已校验原件引用，避免数据库指向半成品对象。 */
export interface DocumentSourceReplacement {
  documentId: string;
  knowledgeBaseId: string;
  storageObjectId: string;
  title: string;
  sourceType: string;
  sourceUrl?: string | null;
  contentType: string;
  parsedContent: string;
  parserVersion: string;
  summary: string;
  keywords: string[];
  folderPath?: string;
  sizeBytes: number;
  providerId: string;
  objectKey: string;
  checksum: string;
  recordSyncChange?: boolean;
}

/** 文件对象位置、状态和延迟清理队列的数据访问端口。 */
export interface StorageObjectRepository {
  create(input: StorageObjectRecord): Promise<void>;
  findByDocument(documentId: string): Promise<StorageObjectRecord | undefined>;
  findByChecksum(knowledgeBaseId: string, checksum: string): Promise<StorageObjectRecord | undefined>;
  listPending(): Promise<StorageObjectRecord[]>;
  update(id: string, values: StorageObjectUpdate): Promise<void>;
  attachToDocument(documentId: string, objectId: string, options?: { recordSyncChange?: boolean }): Promise<void>;
  switchProvider(id: string, target: StorageObjectMigrationTarget): Promise<void>;
  replaceDocumentSource(input: DocumentSourceReplacement): Promise<void>;
  hasReference(providerId: string, objectKey: string): Promise<boolean>;
  enqueueCleanup(providerId: string, objectKey: string): Promise<void>;
  listCleanupTasks(limit?: number): Promise<Array<{ id: string; providerId: string; objectKey: string; attempts: number }>>;
  completeCleanup(id: string): Promise<void>;
  hasCleanupTasks(): Promise<boolean>;
  failCleanup(id: string, attempts: number, error: string): Promise<void>;
}
