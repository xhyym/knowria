// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { KnowledgeBasePermission, KnowledgeBasePermissionRecord, KnowledgeBaseShareLinkRecord } from '../../shared/contracts.ts';

export interface StoredKnowledgeBaseShareLink extends KnowledgeBaseShareLinkRecord {
  tokenHash: string;
  createdBy: string;
}

/** 知识库成员例外权限与只读分享令牌的数据访问端口。 */
export interface KnowledgeBaseAccessRepository {
  findPermission(knowledgeBaseId: string, userId: string): Promise<KnowledgeBasePermissionRecord | undefined>;
  listPermissions(knowledgeBaseId: string): Promise<KnowledgeBasePermissionRecord[]>;
  listPermissionsForUser(userId: string): Promise<KnowledgeBasePermissionRecord[]>;
  setPermission(knowledgeBaseId: string, userId: string, permission: KnowledgeBasePermission, workspaceId: string): Promise<KnowledgeBasePermissionRecord>;
  removePermission(knowledgeBaseId: string, userId: string, workspaceId: string): Promise<boolean>;
  createShareLink(input: { id: string; knowledgeBaseId: string; tokenHash: string; createdBy: string; expiresAt: string | null }): Promise<StoredKnowledgeBaseShareLink>;
  listShareLinks(knowledgeBaseId: string): Promise<KnowledgeBaseShareLinkRecord[]>;
  findShareLinkByTokenHash(tokenHash: string): Promise<StoredKnowledgeBaseShareLink | undefined>;
  updateShareLinkLastUsedAt(id: string, lastUsedAt: string): Promise<void>;
  revokeShareLink(knowledgeBaseId: string, id: string, revokedAt: string): Promise<KnowledgeBaseShareLinkRecord | undefined>;
}
