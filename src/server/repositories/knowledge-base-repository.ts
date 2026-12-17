// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { KnowledgeBase, KnowledgeBaseRagConfig } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。

/** 知识库聚合的数据访问端口，业务服务不依赖具体数据库。 */
export interface KnowledgeBaseRepository {
  list(workspaceId?: string): Promise<KnowledgeBase[]>;
  findById(id: string, workspaceId?: string): Promise<KnowledgeBase | undefined>;
  create(name: string, description: string, rag: KnowledgeBaseRagConfig, workspaceId?: string, userId?: string): Promise<KnowledgeBase>;
  update(id: string, values: { name?: string; description?: string; rag?: KnowledgeBaseRagConfig }, workspaceId?: string): Promise<KnowledgeBase | undefined>;
  delete(id: string, workspaceId?: string): Promise<boolean>;
}
