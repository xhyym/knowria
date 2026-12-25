import type { KnowledgeBaseRagConfig } from '../../shared/contracts.ts';
import { deleteCredential, getCredential, setCredential } from '../credential-store.ts';
import { createDefaultKnowledgeBaseRagConfig } from '../models/default-settings.ts';

/** 返回未配置模型端点的默认知识库检索参数（跟随全局模型配置服务）。 */
export function getDefaultKnowledgeBaseRag(): KnowledgeBaseRagConfig {
  return createDefaultKnowledgeBaseRagConfig();
}

/** 从系统凭据库恢复知识库专属密钥，配置正文始终只包含非敏感字段。 */
export function restoreKnowledgeBaseCredentials(id: string, source: KnowledgeBaseRagConfig): KnowledgeBaseRagConfig {
  const rag = structuredClone(source);
  if (!rag.useGlobalEmbedding) rag.embedding.apiKey = getCredential(`knowledge-base.${id}.embedding`) ?? rag.embedding.apiKey;
  if (!rag.useGlobalReranker) rag.reranker.apiKey = getCredential(`knowledge-base.${id}.reranker`) ?? rag.reranker.apiKey;
  return rag;
}

/** 将知识库密钥写入系统凭据库，并返回可安全写入数据库与同步快照的配置。 */
export function persistKnowledgeBaseCredentials(id: string, rag: KnowledgeBaseRagConfig): KnowledgeBaseRagConfig {
  setCredential(`knowledge-base.${id}.embedding`, rag.useGlobalEmbedding ? '' : rag.embedding.apiKey);
  setCredential(`knowledge-base.${id}.reranker`, rag.useGlobalReranker ? '' : rag.reranker.apiKey);
  return { ...rag, embedding: { ...rag.embedding, apiKey: '' }, reranker: { ...rag.reranker, apiKey: '' } };
}

/** 清除知识库删除后不再使用的专属模型密钥。 */
export function deleteKnowledgeBaseCredentials(id: string): void {
  deleteCredential(`knowledge-base.${id}.embedding`);
  deleteCredential(`knowledge-base.${id}.reranker`);
}
