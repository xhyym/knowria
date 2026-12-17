import { performance } from 'node:perf_hooks';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { EmbeddingConfig, ProviderEndpointConfig, RagModelEndpointCapability, RagModelEndpointTestResult } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { embedTexts, rerankDocuments } from '../ai.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { validateEmbeddingVectors } from '../indexing/embedding-identity.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { requireModelCapability } from '../models/registry.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { knowledgeBaseRepository, settingsRepository } from '../repositories/index.ts';

export class ModelEndpointConfigurationError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ModelEndpointConfigurationError';
  }
}

type ParsedEndpointTest =
  | { capability: 'embedding'; config: EmbeddingConfig }
  | { capability: 'reranker'; config: ProviderEndpointConfig };

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function normalizeEndpointUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch (error) {
    throw new ModelEndpointConfigurationError('模型服务地址必须是有效的绝对 URL', { cause: error });
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new ModelEndpointConfigurationError('模型服务地址只允许 HTTP 或 HTTPS，且不能包含账号、查询参数或片段');
  }
  url.pathname = url.pathname.replace(/\/+$/u, '');
  return url.toString().replace(/\/$/u, '');
}

function parseEndpointTest(input: unknown): ParsedEndpointTest {
  const source = objectValue(input);
  if (source.capability !== 'embedding' && source.capability !== 'reranker') {
    throw new ModelEndpointConfigurationError('只支持测试 Embedding 或 Reranker 配置');
  }
  const endpoint = objectValue(source.config);
  const providerId = typeof endpoint.providerId === 'string' ? endpoint.providerId.trim() : 'openai-compatible';
  const baseUrl = typeof endpoint.baseUrl === 'string' ? endpoint.baseUrl.trim() : '';
  const model = typeof endpoint.model === 'string' ? endpoint.model.trim() : '';
  const apiKey = typeof endpoint.apiKey === 'string' ? endpoint.apiKey.trim() : '';
  const requestTimeoutMs = typeof endpoint.requestTimeoutMs === 'number' ? endpoint.requestTimeoutMs : undefined;
  if (!/^[a-z0-9][a-z0-9._-]{0,99}$/iu.test(providerId)) throw new ModelEndpointConfigurationError('模型提供方标识无效');
  if (!baseUrl || baseUrl.length > 2048) throw new ModelEndpointConfigurationError('模型服务地址不能为空且不能超过 2048 个字符');
  if (!model || model.length > 200) throw new ModelEndpointConfigurationError('模型名称不能为空且不能超过 200 个字符');
  if (apiKey.length > 8192) throw new ModelEndpointConfigurationError('模型密钥超过 8192 个字符');
  if (requestTimeoutMs !== undefined && (!Number.isInteger(requestTimeoutMs) || requestTimeoutMs < 5_000 || requestTimeoutMs > 300_000)) {
    throw new ModelEndpointConfigurationError('请求超时必须是 5000 到 300000 毫秒之间的整数');
  }
  normalizeEndpointUrl(baseUrl);
  const shared = { providerId, baseUrl, apiKey, model, ...(requestTimeoutMs === undefined ? {} : { requestTimeoutMs }) };
  if (source.capability === 'reranker') return { capability: 'reranker', config: shared };

  const dimensions = endpoint.dimensions;
  if (typeof dimensions !== 'number' || !Number.isInteger(dimensions) || (dimensions !== 0 && (dimensions < 64 || dimensions > 4096))) {
    throw new ModelEndpointConfigurationError('Embedding 维度必须设为自动（0）或 64 到 4096 之间的整数');
  }
  return { capability: 'embedding', config: { ...shared, dimensions } };
}

function canReuseSavedCredential(
  incoming: ProviderEndpointConfig,
  saved: ProviderEndpointConfig,
): boolean {
  return (incoming.providerId ?? 'openai-compatible') === (saved.providerId ?? 'openai-compatible')
    && normalizeEndpointUrl(incoming.baseUrl) === normalizeEndpointUrl(saved.baseUrl);
}

function applySavedCredential<T extends ProviderEndpointConfig>(incoming: T, saved: ProviderEndpointConfig): T {
  if (incoming.apiKey || !saved.apiKey || !canReuseSavedCredential(incoming, saved)) return incoming;
  return { ...incoming, apiKey: saved.apiKey };
}

function requireEndpointCapability(providerId: string, capability: RagModelEndpointCapability): void {
  try {
    requireModelCapability(providerId, capability);
  } catch (error) {
    throw new ModelEndpointConfigurationError(error instanceof Error ? error.message : String(error), { cause: error });
  }
}

async function runEndpointTest(input: ParsedEndpointTest, saved: ProviderEndpointConfig): Promise<RagModelEndpointTestResult> {
  const startedAt = performance.now();

  if (input.capability === 'embedding') {
    const config = applySavedCredential(input.config, saved);
    requireEndpointCapability(config.providerId ?? 'openai-compatible', input.capability);
    const vectors = await embedTexts(config, ['Knowria 向量服务连接检查']);
    const dimensions = validateEmbeddingVectors(vectors, config, 'Embedding 连接检查');
    return {
      capability: 'embedding',
      providerId: config.providerId ?? 'openai-compatible',
      model: config.model,
      durationMs: Math.round(performance.now() - startedAt),
      dimensions,
    };
  }

  const config = applySavedCredential(input.config, saved);
  requireEndpointCapability(config.providerId ?? 'openai-compatible', input.capability);
  const results = await rerankDocuments(
    config,
    'Knowria 知识检索连接检查',
    ['Knowria 是一款支持知识检索的工作台。', '周末的天气适合去公园散步。'],
    2,
  );
  if (results.length === 0) throw new Error('Reranker 服务未返回有效排序结果');
  return {
    capability: 'reranker',
    providerId: config.providerId ?? 'openai-compatible',
    model: config.model,
    durationMs: Math.round(performance.now() - startedAt),
    returnedCandidates: results.length,
  };
}

/** 测试全局配置时复用已保存密钥，避免把凭据发送回界面。 */
export async function testGlobalModelEndpoint(input: unknown): Promise<RagModelEndpointTestResult> {
  const parsed = parseEndpointTest(input);
  const settings = await settingsRepository.readGlobal();
  const saved = parsed.capability === 'embedding' ? settings.embedding : settings.reranker;
  return runEndpointTest(parsed, saved);
}

/** 测试知识库草稿时只复用与草稿提供方和地址相同的已保存密钥。 */
export async function testKnowledgeBaseModelEndpoint(input: {
  knowledgeBaseId: string;
  workspaceId: string;
  endpoint: unknown;
}): Promise<RagModelEndpointTestResult> {
  const parsed = parseEndpointTest(input.endpoint);
  const knowledgeBase = await knowledgeBaseRepository.findById(input.knowledgeBaseId, input.workspaceId);
  if (!knowledgeBase) throw new ModelEndpointConfigurationError('知识库不存在');
  const settings = await settingsRepository.readGlobal();
  const saved = parsed.capability === 'embedding'
    ? knowledgeBase.rag.useGlobalEmbedding ? settings.embedding : knowledgeBase.rag.embedding
    : knowledgeBase.rag.useGlobalReranker ? settings.reranker : knowledgeBase.rag.reranker;
  return runEndpointTest(parsed, saved);
}
