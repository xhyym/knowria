import { randomUUID } from 'node:crypto';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { markdownChunker } from './chunking/markdown-chunker.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { buildDocumentIndex } from './indexing/service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { DocumentChunk, EmbeddingConfig, GlobalModelSettings, KnowledgeBase, KnowledgeDocument, ProviderEndpointConfig, RetrievalMode, RetrieveRequest, RetrieveResponse } from '../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { readDocumentSource, storeDocumentSource } from './storage/service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { retrieveCandidates } from './retrieval/service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { createEmbeddingIndexKey } from './indexing/embedding-identity.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { validateEmbeddingVectors } from './indexing/embedding-identity.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { embedTexts } from './ai.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { documentRepository, indexRepository, knowledgeBaseRepository, settingsRepository } from './repositories/index.ts';

export interface EffectiveRagConfig {
  embedding: EmbeddingConfig;
  reranker: ProviderEndpointConfig;
  chunkSize: number;
  chunkOverlap: number;
  topK: number;
  scoreThreshold: number;
  retrievalMode: RetrievalMode;
}

export const MANUAL_CHUNKER_VERSION = 'manual-chunks-v1';

export interface PreparedDocumentIndex {
  chunks: string[];
  vectors: number[][];
  embeddingKey: string;
  embeddingModel: string;
  dimensions: number;
  chunkerVersion: string;
  enabledChunks?: boolean[];
}

export function resolveEffectiveRagConfig(kb: KnowledgeBase, globalSettings: GlobalModelSettings): EffectiveRagConfig {
  const embedding = kb.rag.useGlobalEmbedding ? globalSettings.embedding : kb.rag.embedding;
  const reranker = kb.rag.useGlobalReranker ? globalSettings.reranker : kb.rag.reranker;
  const chunkSize = Math.max(128, Math.min(4000, Math.floor(kb.rag.chunkSize)));
  return { embedding, reranker, chunkSize, chunkOverlap: Math.max(0, Math.min(Math.floor(kb.rag.chunkOverlap), chunkSize - 1)), topK: Math.max(1, Math.min(50, Math.floor(kb.rag.topK))), scoreThreshold: Math.max(0, Math.min(1, kb.rag.scoreThreshold)), retrievalMode: kb.rag.retrievalMode };
}

export async function ingestDocumentToKb(input: { documentId?: string; knowledgeBaseId: string; title: string; content: string; sourceType: string; sourceUrl?: string; mimeType: string; parserVersion?: string; summary?: string; keywords?: string[]; folderPath?: string; sourceBytes?: Uint8Array; recordSyncChange?: boolean; globalSettings: GlobalModelSettings; signal?: AbortSignal }): Promise<Awaited<ReturnType<typeof documentRepository.create>>> {
  if (input.signal?.aborted) throw new Error('文档导入任务已取消', { cause: input.signal.reason });
  const kb = await knowledgeBaseRepository.findById(input.knowledgeBaseId); if (!kb) throw new Error('知识库不存在');
  const effective = resolveEffectiveRagConfig(kb, input.globalSettings);
  const documentId = input.documentId ?? randomUUID();
  const document = await documentRepository.create({ id: documentId, knowledgeBaseId: input.knowledgeBaseId, title: input.title, sourceType: input.sourceType, ...(input.sourceUrl === undefined ? {} : { sourceUrl: input.sourceUrl }), mimeType: input.mimeType, content: input.content, parsedContent: input.content, ...(input.summary === undefined ? {} : { summary: input.summary }), ...(input.keywords === undefined ? {} : { keywords: input.keywords }), ...(input.folderPath === undefined ? {} : { folderPath: input.folderPath }), ...(input.sourceBytes ? { sizeBytes: input.sourceBytes.byteLength } : {}) });
  await documentRepository.update(documentId, { parserVersion: input.parserVersion ?? 'plain-text-v1', chunkerVersion: markdownChunker.id });
  try {
    await storeDocumentSource({ documentId, knowledgeBaseId: kb.id, content: input.content, contentType: input.mimeType, ...(input.sourceBytes ? { sourceBytes: input.sourceBytes } : {}), recordSyncChange: input.recordSyncChange });
  } catch (error) {
    await documentRepository.update(document.id, { status: 'error', errorMessage: error instanceof Error ? error.message : String(error) });
    const failed = await documentRepository.findById(document.id);
    if (!failed) throw new Error(`文件原件保存失败后无法读取文档记录：${document.id}`, { cause: error });
    return failed;
  }
  try {
    await indexDocumentContent(document.id, kb.id, input.content, effective, input.signal);
  } catch (error) {
    if (input.signal?.aborted) throw error;
    try {
      await indexTextOnlyContent(document.id, kb.id, input.content, effective);
    } catch {
      const message = error instanceof Error ? error.message : String(error);
      await documentRepository.update(document.id, { status: 'error', errorMessage: message });
    }
  }
  const saved = await documentRepository.findById(document.id);
  if (!saved) throw new Error('文档保存后无法读取');
  return saved;
}

export async function prepareDocumentIndex(
  document: Pick<KnowledgeDocument, 'id' | 'chunkerVersion'>,
  content: string,
  effective: EffectiveRagConfig,
  signal?: AbortSignal,
): Promise<PreparedDocumentIndex> {
  if (document.chunkerVersion === MANUAL_CHUNKER_VERSION) {
    const existingChunks: DocumentChunk[] = await documentRepository.listChunks(document.id);
    if (existingChunks.length > 0) {
      const chunks = existingChunks.map(chunk => chunk.content);
      const vectors = await embedTexts(effective.embedding, chunks, { signal });
      const dimensions = validateEmbeddingVectors(vectors, effective.embedding, '重建人工切片向量');
      return {
        chunks,
        vectors,
        embeddingKey: createEmbeddingIndexKey(effective.embedding, dimensions),
        embeddingModel: effective.embedding.model,
        dimensions,
        chunkerVersion: MANUAL_CHUNKER_VERSION,
        enabledChunks: existingChunks.map(chunk => chunk.enabled),
      };
    }
  }
  const index = await buildDocumentIndex(content, {
    chunkSize: effective.chunkSize,
    chunkOverlap: effective.chunkOverlap,
    embedding: effective.embedding,
    signal,
  });
  const dimensions = index.vectors[0]?.length ?? effective.embedding.dimensions;
  return {
    chunks: index.chunks,
    vectors: index.vectors,
    embeddingKey: createEmbeddingIndexKey(effective.embedding, dimensions),
    embeddingModel: effective.embedding.model,
    dimensions,
    chunkerVersion: index.chunkerVersion,
  };
}

async function indexTextOnlyContent(documentId: string, knowledgeBaseId: string, content: string, effective: EffectiveRagConfig): Promise<void> {
  const document = await documentRepository.findById(documentId);
  if (!document) throw new Error(`建立文本索引时找不到文档：${documentId}`);
  const chunks = content.trim() ? await markdownChunker.chunk(content, { chunkSize: effective.chunkSize, chunkOverlap: effective.chunkOverlap }) : [];
  await indexRepository.replaceDocumentTextIndex({
    documentId,
    knowledgeBaseId,
    chunks,
    chunkerVersion: markdownChunker.id,
    recordSyncChange: true,
  });
}

async function indexDocumentContent(documentId: string, knowledgeBaseId: string, content: string, effective: EffectiveRagConfig, signal?: AbortSignal): Promise<void> {
  const document = await documentRepository.findById(documentId);
  if (!document) throw new Error(`建立文档索引时找不到文档：${documentId}`);
  // 未配置向量模型时直接写入切片 + 全文索引，立即可读、可关键词检索，后续补建向量即可
  if (!effective.embedding.baseUrl.trim() || !effective.embedding.model.trim()) {
    await indexTextOnlyContent(documentId, knowledgeBaseId, content, effective);
    return;
  }
  let index: PreparedDocumentIndex;
  try {
    index = await prepareDocumentIndex(document, content, effective, signal);
  } catch (error) {
    if (signal?.aborted) throw error;
    console.warn('向量索引失败，已降级为纯文本全文索引（资料仍可正常查看与关键词检索）：', error instanceof Error ? error.message : error);
    await indexTextOnlyContent(documentId, knowledgeBaseId, content, effective);
    return;
  }
  await indexRepository.replaceDocumentIndex({
    documentId,
    knowledgeBaseId,
    chunks: index.chunks,
    vectors: index.vectors,
    ...(index.enabledChunks ? { enabledChunks: index.enabledChunks } : {}),
    embeddingKey: index.embeddingKey,
    embeddingModel: index.embeddingModel,
    dimensions: index.dimensions,
    chunkerVersion: index.chunkerVersion,
  });
}

/** 编辑或追加人工切片时重算该文档全部向量，避免同一文档混用不同 Embedding 配置。 */
export async function replaceDocumentChunks(input: {
  documentId: string;
  chunks: string[];
  enabledChunks: boolean[];
  recordSyncChange?: boolean;
  updatedAt?: string;
  signal?: AbortSignal;
}): Promise<void> {
  if (input.chunks.length !== input.enabledChunks.length) throw new Error(`切片启用状态数量不匹配：${input.documentId}`);
  if (input.chunks.length > 1_000 || input.chunks.some(chunk => !chunk.trim() || chunk.length > 20_000
    || /[\u0000\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(chunk))
    || input.chunks.reduce((total, chunk) => total + Buffer.byteLength(chunk, 'utf8'), 0) > 4 * 1024 * 1024) {
    throw new Error(`人工切片数量或内容超出同步限制：${input.documentId}`);
  }
  const document = await documentRepository.findById(input.documentId);
  if (!document) throw new Error(`编辑切片时找不到文档：${input.documentId}`);
  const knowledgeBase = await knowledgeBaseRepository.findById(document.knowledgeBaseId);
  if (!knowledgeBase) throw new Error(`编辑切片时找不到知识库：${document.knowledgeBaseId}`);
  const globalSettings = await settingsRepository.readGlobal();
  const effective = resolveEffectiveRagConfig(knowledgeBase, globalSettings);
  if (!effective.embedding.baseUrl.trim() || !effective.embedding.model.trim()) {
    await indexRepository.replaceDocumentTextIndex({
      documentId: document.id,
      knowledgeBaseId: knowledgeBase.id,
      chunks: input.chunks,
      enabledChunks: input.enabledChunks,
      chunkerVersion: MANUAL_CHUNKER_VERSION,
      recordSyncChange: input.recordSyncChange ?? true,
      ...(input.updatedAt ? { updatedAt: input.updatedAt } : {}),
    });
    return;
  }
  const vectors = input.chunks.length === 0 ? [] : await embedTexts(effective.embedding, input.chunks, { signal: input.signal });
  const dimensions = input.chunks.length === 0
    ? effective.embedding.dimensions
    : validateEmbeddingVectors(vectors, effective.embedding, '人工切片向量生成');
  await indexRepository.replaceDocumentIndex({
    documentId: document.id,
    knowledgeBaseId: knowledgeBase.id,
    chunks: input.chunks,
    vectors,
    enabledChunks: input.enabledChunks,
    embeddingKey: createEmbeddingIndexKey(effective.embedding, dimensions),
    embeddingModel: effective.embedding.model,
    dimensions,
    chunkerVersion: MANUAL_CHUNKER_VERSION,
    recordSyncChange: input.recordSyncChange ?? true,
    ...(input.updatedAt ? { updatedAt: input.updatedAt } : {}),
  });
}

/** 对已有失败文档重试索引，避免重试任务重复创建文档记录。 */
export async function retryDocumentIndex(documentId: string, globalSettings?: GlobalModelSettings, options: { signal?: AbortSignal } = {}): Promise<Awaited<ReturnType<typeof documentRepository.findById>>> {
  const runtimeSettings = globalSettings ?? await settingsRepository.readGlobal();
  const document = await documentRepository.findById(documentId);
  if (!document) throw new Error(`重试导入时找不到文档：${documentId}`);
  const knowledgeBase = await knowledgeBaseRepository.findById(document.knowledgeBaseId);
  if (!knowledgeBase) throw new Error(`文档所属知识库不存在：${document.knowledgeBaseId}`);
  const content = await documentRepository.readContent(documentId) ?? await readDocumentSource(documentId) ?? '';
  if (!content.trim()) throw new Error(`重试导入时找不到文档原文：${documentId}`);
  await documentRepository.update(documentId, { status: 'processing', errorMessage: null });
  try {
    await indexDocumentContent(documentId, knowledgeBase.id, content, resolveEffectiveRagConfig(knowledgeBase, runtimeSettings), options.signal);
  } catch (error) {
    if (options.signal?.aborted) throw error;
    await indexTextOnlyContent(documentId, knowledgeBase.id, content, resolveEffectiveRagConfig(knowledgeBase, runtimeSettings));
  }
  return documentRepository.findById(documentId);
}

/** 服务重启后继续处理在切片或模型调用阶段中断的文档。 */
export async function resumeInterruptedIndexing(globalSettings?: GlobalModelSettings): Promise<void> {
  const runtimeSettings = globalSettings ?? await settingsRepository.readGlobal();
  for (const document of await documentRepository.listProcessing()) {
    try {
      const kb = await knowledgeBaseRepository.findById(document.knowledgeBaseId);
      if (!kb) throw new Error('文档所属知识库不存在');
      const content = await documentRepository.readContent(document.id) ?? await readDocumentSource(document.id) ?? '';
      if (!content.trim()) throw new Error('恢复索引时找不到文档原文');
      await indexDocumentContent(document.id, kb.id, content, resolveEffectiveRagConfig(kb, runtimeSettings));
    } catch (error) {
      await documentRepository.update(document.id, { status: 'error', errorMessage: error instanceof Error ? error.message : String(error) });
    }
  }
}

export async function retrieveFromKnowledgeBase(kbId: string, req: RetrieveRequest, globalSettings?: GlobalModelSettings, options: { signal?: AbortSignal } = {}): Promise<RetrieveResponse> {
  const runtimeSettings = globalSettings ?? await settingsRepository.readGlobal();
  const kb = await knowledgeBaseRepository.findById(kbId);
  if (!kb) throw new Error('知识库不存在');
  const effective = resolveEffectiveRagConfig(kb, runtimeSettings);
  const mode = req.retrievalMode ?? effective.retrievalMode;
  const topK = Math.max(1, Math.min(req.topK ?? effective.topK, 50));
  const query = req.query.trim();
  if (!query) {
    return {
      query,
      chunks: [],
      usedEmbeddingModel: effective.embedding.model,
      usedEmbeddingDimensions: effective.embedding.dimensions,
      usedEmbeddingProviderId: effective.embedding.providerId ?? 'openai-compatible',
      retrievalMode: mode,
      stages: [],
      timingMs: 0,
    };
  }
  return retrieveCandidates({
    knowledgeBaseId: kbId,
    query,
    mode,
    topK,
    config: effective,
    useReranker: req.useReranker !== false,
    signal: options.signal,
  });
}
