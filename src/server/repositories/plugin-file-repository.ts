// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { PluginFileRecord } from '../../shared/contracts.ts';

export interface CreatePluginFileInput {
  id?: string;
  workspaceId: string;
  threadId?: string | null;
  messageId?: string | null;
  kind: 'upload' | 'artifact';
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  checksum?: string;
  providerId: string;
  objectKey: string;
  savedDocumentId?: string | null;
}

export interface PluginFileRepository {
  create(input: CreatePluginFileInput): Promise<PluginFileRecord>;
  findById(workspaceId: string, id: string): Promise<PluginFileRecord | undefined>;
  findByIds(workspaceId: string, ids: string[]): Promise<PluginFileRecord[]>;
  listByWorkspace(workspaceId: string): Promise<PluginFileRecord[]>;
  update(workspaceId: string, id: string, values: { savedDocumentId?: string | null; messageId?: string | null }): Promise<void>;
  markSavedDocumentByFileId(fileId: string, documentId: string): Promise<void>;
}
