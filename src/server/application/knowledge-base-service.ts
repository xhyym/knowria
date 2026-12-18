// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { GlobalModelSettings, KnowledgeBase, KnowledgeBaseRagConfig } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { knowledgeBaseRepository } from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { requireModelCapability } from '../models/registry.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { hasPendingStorageCleanupTasks, processStorageCleanupTasks } from '../storage/service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { readRuntimeSettings } from './settings-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { RequestContext } from './access-control-service.ts';

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function stringValue(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function mergeEndpointSettings<T extends GlobalModelSettings['chat']>(incoming: unknown, current: T, capability: 'embedding' | 'reranker'): T {
  const source = objectValue(incoming);
  const providerId = stringValue(source.providerId, current.providerId ?? 'openai-compatible');
  requireModelCapability(providerId, capability);
  const requestTimeoutMs = typeof source.requestTimeoutMs === 'number' ? source.requestTimeoutMs : current.requestTimeoutMs;
  if (requestTimeoutMs !== undefined && (!Number.isInteger(requestTimeoutMs) || requestTimeoutMs < 5_000 || requestTimeoutMs > 300_000)) throw new Error('模型端点超时必须是 5000 到 300000 毫秒之间的整数');
  const currentDimensions = 'dimensions' in current && typeof current.dimensions === 'number' ? current.dimensions : (capability === 'embedding' ? 0 : undefined);
  const dimensions = typeof source.dimensions === 'number' ? source.dimensions : currentDimensions;
  return {
    providerId,
    baseUrl: stringValue(source.baseUrl, current.baseUrl),
    apiKey: stringValue(source.apiKey, '').trim() || current.apiKey,
    model: stringValue(source.model, current.model),
    ...(requestTimeoutMs === undefined ? {} : { requestTimeoutMs }),
    ...(dimensions === undefined ? {} : { dimensions }),
  } as T;
}

function mergeRagConfig(incoming: unknown, current: KnowledgeBaseRagConfig): KnowledgeBaseRagConfig {
  const source = objectValue(incoming);
  const embedding = mergeEndpointSettings(source.embedding, current.embedding, 'embedding');
  const reranker = mergeEndpointSettings(source.reranker, current.reranker, 'reranker');
  if (!Number.isInteger(embedding.dimensions) || (embedding.dimensions !== 0 && (embedding.dimensions < 64 || embedding.dimensions > 4096))) throw new Error('Embedding 维度必须设为自动（0）或 64 到 4096 之间的整数');
  const chunkSize = typeof source.chunkSize === 'number' ? source.chunkSize : current.chunkSize;
  const chunkOverlap = typeof source.chunkOverlap === 'number' ? source.chunkOverlap : current.chunkOverlap;
  const topK = typeof source.topK === 'number' ? source.topK : current.topK;
  const scoreThreshold = typeof source.scoreThreshold === 'number' ? source.scoreThreshold : current.scoreThreshold;
  if (!Number.isInteger(chunkSize) || chunkSize < 128 || chunkSize > 4000) throw new Error('切片长度必须是 128 到 4000 之间的整数');
  if (!Number.isInteger(chunkOverlap) || chunkOverlap < 0 || chunkOverlap >= chunkSize) throw new Error('切片重叠长度必须是 0 到切片长度减 1 之间的整数');
  if (!Number.isInteger(topK) || topK < 1 || topK > 50) throw new Error('召回数量必须是 1 到 50 之间的整数');
  if (!Number.isFinite(scoreThreshold) || scoreThreshold < 0 || scoreThreshold > 1) throw new Error('召回分数阈值必须在 0 到 1 之间');
  return { useGlobalEmbedding: typeof source.useGlobalEmbedding === 'boolean' ? source.useGlobalEmbedding : current.useGlobalEmbedding, embedding, useGlobalReranker: typeof source.useGlobalReranker === 'boolean' ? source.useGlobalReranker : current.useGlobalReranker, reranker, chunkSize, chunkOverlap, topK, scoreThreshold, retrievalMode: source.retrievalMode === 'hybrid' || source.retrievalMode === 'vector' || source.retrievalMode === 'keyword' ? source.retrievalMode : current.retrievalMode };
}

function publicEndpoint<T extends GlobalModelSettings['chat']>(endpoint: T): T {
  return { ...endpoint, apiKey: '', apiKeyConfigured: Boolean(endpoint.apiKey) };
}

function publicKnowledgeBase(knowledgeBase: KnowledgeBase): KnowledgeBase {
  return { ...knowledgeBase, rag: { ...knowledgeBase.rag, embedding: publicEndpoint(knowledgeBase.rag.embedding), reranker: publicEndpoint(knowledgeBase.rag.reranker) } };
}

export async function listKnowledgeBaseSummaries(workspaceId: string): Promise<KnowledgeBase[]> {
  return (await knowledgeBaseRepository.list(workspaceId)).map(publicKnowledgeBase);
}

export async function createKnowledgeBaseFromInput(input: unknown, context: RequestContext): Promise<KnowledgeBase> {
  const source = objectValue(input);
  const settings = await readRuntimeSettings();
  const current = (await knowledgeBaseRepository.list(context.workspaceId))[0];
  const defaults = current?.rag ?? { useGlobalEmbedding: true, embedding: settings.embedding, useGlobalReranker: true, reranker: settings.reranker, chunkSize: 900, chunkOverlap: 120, topK: 6, scoreThreshold: 0, retrievalMode: 'hybrid' as const };
  const name = stringValue(source.name, '未命名知识库').trim();
  if (!name || name.length > 100) throw new Error('知识库名称不能为空且不能超过 100 个字符');
  const description = stringValue(source.description, '');
  if (description.length > 1000) throw new Error('知识库描述不能超过 1000 个字符');
  return publicKnowledgeBase(await knowledgeBaseRepository.create(name, description, mergeRagConfig(source.rag, defaults), context.workspaceId, context.userId));
}

export async function updateKnowledgeBaseFromInput(id: string, input: unknown, context: RequestContext): Promise<KnowledgeBase | undefined> {
  const current = await knowledgeBaseRepository.findById(id, context.workspaceId);
  if (!current) return undefined;
  const source = objectValue(input);
  const name = typeof source.name === 'string' ? source.name.trim() : undefined;
  const description = typeof source.description === 'string' ? source.description : undefined;
  if (name !== undefined && (!name || name.length > 100)) throw new Error('知识库名称不能为空且不能超过 100 个字符');
  if (description !== undefined && description.length > 1000) throw new Error('知识库描述不能超过 1000 个字符');
  const rag = source.rag && typeof source.rag === 'object' ? mergeRagConfig(source.rag, current.rag) : undefined;
  const updated = await knowledgeBaseRepository.update(id, { name, description, rag }, context.workspaceId);
  return updated ? publicKnowledgeBase(updated) : undefined;
}

export async function removeKnowledgeBase(id: string, context: RequestContext): Promise<{ deleted: boolean; cleanupPending: boolean }> {
  const deleted = await knowledgeBaseRepository.delete(id, context.workspaceId);
  if (!deleted) return { deleted: false, cleanupPending: false };
  await processStorageCleanupTasks();
  return { deleted: true, cleanupPending: await hasPendingStorageCleanupTasks() };
}
