// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { GlobalModelSettings, KnowledgeBaseRagConfig } from '../../shared/contracts.ts';

/**
 * 模型配置的纯代码空态默认值（未配置任何端点，不包含任何模型名称或地址）。
 *
 * 边界约定：模型配置（端点、模型名、密钥、超时、重试）统一由模型配置服务管理，
 * 持久化在数据库 global_settings 与凭据存储中，不从环境变量读取。
 * 这里仅用于首次初始化空数据库和兼容缺省字段，后续可替换为统一模型配置服务提供的初始模板。
 */
export const DEFAULT_MODEL_SETTINGS: GlobalModelSettings = {
  chat: {
    providerId: 'openai-compatible',
    baseUrl: '',
    apiKey: '',
    model: '',
  },
  chatRetryCount: 1,
  chatTimeoutMs: 90_000,
  embedding: {
    providerId: 'openai-compatible',
    baseUrl: '',
    apiKey: '',
    model: '',
    dimensions: 0,
  },
  reranker: {
    providerId: 'openai-compatible',
    baseUrl: '',
    apiKey: '',
    model: '',
  },
};

/** 返回可安全修改的默认模型设置副本。 */
export function createDefaultModelSettings(): GlobalModelSettings {
  return structuredClone(DEFAULT_MODEL_SETTINGS);
}

/** 新建知识库在未继承其他知识库 RAG 配置时使用的默认检索参数（跟随全局模型配置）。 */
export function createDefaultKnowledgeBaseRagConfig(): KnowledgeBaseRagConfig {
  const defaults = DEFAULT_MODEL_SETTINGS;
  return {
    useGlobalEmbedding: true,
    embedding: structuredClone(defaults.embedding),
    useGlobalReranker: true,
    reranker: structuredClone(defaults.reranker),
    chunkSize: 900,
    chunkOverlap: 120,
    topK: 6,
    scoreThreshold: 0,
    retrievalMode: 'hybrid',
  };
}

/** 判断对话模型是否已完成最小配置（服务地址与模型名称非空）。 */
export function isChatModelConfigured(settings: Pick<GlobalModelSettings, 'chat'> | undefined): boolean {
  return Boolean(settings?.chat.baseUrl.trim() && settings.chat.model.trim());
}
