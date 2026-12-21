// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { BackgroundTask, KnowledgeDocument } from '../../shared/contracts.ts';

export interface BackgroundTaskUpdate {
  status?: BackgroundTask['status'];
  progress?: number;
  message?: string | null;
  errorMessage?: string | null;
  resultId?: string | null;
  payload?: Record<string, unknown>;
}

/** 持久化后台任务的数据访问端口。 */
export interface BackgroundTaskRepository {
  create(type: BackgroundTask['type'], payload: Record<string, unknown>): Promise<BackgroundTask>;
  findById(id: string, workspaceId?: string): Promise<BackgroundTask | undefined>;
  findActiveSyncDocumentImport(documentId: string): Promise<BackgroundTask | undefined>;
  findLatestDocumentImport(documentId: string, workspaceId: string): Promise<BackgroundTask | undefined>;
  getPayload(id: string): Promise<Record<string, unknown> | undefined>;
  list(limit?: number, workspaceId?: string): Promise<BackgroundTask[]>;
  listInstanceTasks(limit?: number): Promise<BackgroundTask[]>;
  update(id: string, values: BackgroundTaskUpdate): Promise<void>;
  cancel(id: string, workspaceId?: string): Promise<boolean>;
  retry(id: string, workspaceId?: string): Promise<BackgroundTask | undefined>;
  getStatus(id: string): Promise<BackgroundTask['status'] | undefined>;
  listProtectedUploadStagingIds(): Promise<Set<string>>;
  claimNext(): Promise<{ task: BackgroundTask; payload: Record<string, unknown> } | undefined>;
  recoverRunning(): Promise<void>;
  recordMigrationEvent(input: { taskId: string; documentId: string; outcome: 'succeeded' | 'failed'; details?: string }): Promise<void>;
  listLegacySourceDocuments(knowledgeBaseId?: string): Promise<KnowledgeDocument[]>;
  listMigrationEvents(taskId: string): Promise<Array<{ id: string; taskId: string; documentId: string; outcome: 'succeeded' | 'failed'; details?: string; createdAt: string }>>;
}
