import type { KnowledgeBaseRagConfig } from '../../shared/contracts.ts';
import { deleteCredential, getCredential, setCredential } from '../credential-store.ts';
import { loadEnvConfig } from '../env.ts';

const INITIAL_SETTINGS = loadEnvConfig().initialSettings;

/** 返回与本地服务初始模型配置一致的知识库默认检索参数。 */
export function getDefaultKnowledgeBaseRag(): KnowledgeBaseRagConfig {
  return structuredClone({
    useGlobalEmbedding: true,
    embedding: INITIAL_SETTINGS.embedding,
    useGlobalReranker: true,
    reranker: INITIAL_SETTINGS.reranker,
    chunkSize: 900,
    chunkOverlap: 120,
    topK: 6,
    scoreThreshold: 0,
    retrievalMode: 'hybrid',
  });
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
