import { performance } from 'node:perf_hooks';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { EmbeddingConfig, ProviderEndpointConfig, RetrievalMode, RetrievalStageTrace, RetrieveResponse, RetrievedChunk } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { embedTexts, rerankDocuments } from '../ai.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { indexRepository } from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { createEmbeddingIndexKey, validateEmbeddingVectors } from '../indexing/embedding-identity.ts';

interface RetrievalConfig {
  embedding: EmbeddingConfig;
  reranker: ProviderEndpointConfig;
  topK: number;
  scoreThreshold: number;
}

interface CandidateScore {
  vectorScore?: number;
  keywordScore?: number;
  rerankScore?: number;
  sources: Set<'vector' | 'keyword'>;
  finalScore: number;
}

function cosineSimilarity(query: number[], stored: Float32Array): number | undefined {
  if (query.length !== stored.length) return undefined;
  const queryMagnitude = Math.hypot(...query);
  if (queryMagnitude === 0) return undefined;
  let dotProduct = 0;
  let storedMagnitudeSquared = 0;
  for (let index = 0; index < query.length; index += 1) {
    const queryValue = query[index]!;
    const storedValue = stored[index]!;
    dotProduct += queryValue * storedValue;
    storedMagnitudeSquared += storedValue ** 2;
  }
  if (storedMagnitudeSquared === 0) return 0;
  return dotProduct / (queryMagnitude * Math.sqrt(storedMagnitudeSquared));
}

/**
 * 构造安全的 FTS5 查询表达式：
 * FTS5 会把未加引号的连字符(-)、冒号(:)、加号(+)等解析为列过滤或特殊语法，导致 `no such column: TO` / `syntax error` 抛错。
 * 这里把非中英文数字字符作为分隔符拆出词元，并对每个词元加双引号，组合为 OR 查询。
 */
export function sanitizedFtsQuery(query: string): string {
  const tokens = query
    .split(/[^\p{L}\p{N}_.]+/gu)
    .map(token => token.trim().replace(/^\.|\.$/gu, ''))
    .filter(token => token.length >= 2)
    .slice(0, 24);
  const unique = [...new Set(tokens.map(t => t.toLocaleLowerCase()))].slice(0, 24);
  return unique.map(token => `"${token.replace(/"/gu, '""')}"`).join(' OR ');
}

function getOrCreateScore(scores: Map<string, CandidateScore>, chunkId: string): CandidateScore {
  const existing = scores.get(chunkId);
  if (existing) return existing;
  const score: CandidateScore = { sources: new Set(), finalScore: 0 };
  scores.set(chunkId, score);
  return score;
}

/** 全文、向量、融合和重排共用候选结构，并输出各阶段的命中数与耗时。 */
export async function retrieveCandidates(input: {
  knowledgeBaseId: string;
  query: string;
  mode: RetrievalMode;
  topK: number;
  config: RetrievalConfig;
  useReranker: boolean;
  signal?: AbortSignal;
}): Promise<RetrieveResponse> {
  const startedAt = performance.now();
  const stages: RetrievalStageTrace[] = [];
  const scores = new Map<string, CandidateScore>();
  const candidateLimit = Math.max(30, input.topK * 5);
  let usedEmbeddingDimensions = input.config.embedding.dimensions;

  let effectiveMode: RetrievalMode = input.mode;
  if (input.mode === 'vector' || input.mode === 'hybrid') {
    const stageStartedAt = performance.now();
    try {
      const queryVectors = await embedTexts(input.config.embedding, [input.query], { signal: input.signal });
      const queryDimensions = validateEmbeddingVectors(queryVectors, input.config.embedding, '检索查询向量');
      usedEmbeddingDimensions = queryDimensions;
      const queryVector = queryVectors[0]!;
      const embeddingKey = createEmbeddingIndexKey(input.config.embedding, queryDimensions);
      const embeddings = await indexRepository.listEmbeddings(input.knowledgeBaseId, embeddingKey);
      for (const embedding of embeddings) {
        const score = cosineSimilarity(queryVector, embedding.vector);
        if (score === undefined) continue;
        const candidate = getOrCreateScore(scores, embedding.chunkId);
        candidate.vectorScore = score;
        candidate.sources.add('vector');
      }
      stages.push({ name: 'vector', candidateCount: embeddings.filter(item => item.dimensions === queryVector.length).length, durationMs: performance.now() - stageStartedAt, providerId: input.config.embedding.providerId ?? 'openai-compatible', model: input.config.embedding.model });
    } catch (error) {
      if (input.signal?.aborted) throw error;
      // 向量服务不可用/未配置时自动降级到关键词检索，保证知识库仍然能搜
      console.warn('向量召回失败，已自动降级为关键词检索：', error instanceof Error ? error.message : error);
      effectiveMode = 'keyword';
      stages.push({ name: 'vector', candidateCount: 0, durationMs: performance.now() - stageStartedAt, providerId: input.config.embedding.providerId ?? 'openai-compatible', model: input.config.embedding.model });
    }
  }

  if (effectiveMode === 'keyword' || effectiveMode === 'hybrid') {
    const stageStartedAt = performance.now();
    const sanitized = sanitizedFtsQuery(input.query);
    let fts: Array<{ chunkId: string; score: number }> = [];
    if (sanitized) {
      try {
        fts = await indexRepository.searchChunksFts(input.knowledgeBaseId, sanitized, candidateLimit);
      } catch (error) {
        // FTS5 查询失败时降级到内存子串匹配，绝不因关键词语法问题导致整个库召回失败
        console.warn('FTS 查询失败，降级为子串匹配：', error instanceof Error ? error.message : error);
      }
    }
    for (const item of fts) {
      const candidate = getOrCreateScore(scores, item.chunkId);
      candidate.keywordScore = item.score;
      candidate.sources.add('keyword');
    }
    if (fts.length === 0) {
      const lowerQuery = input.query.toLocaleLowerCase().replace(/\s+/gu, '');
      const rawTokens = input.query.toLocaleLowerCase().split(/[^\p{L}\p{N}_.]+/gu).filter(t => t.length >= 2).slice(0, 12);
      // 对中文等连续非空格字符串额外切 2-gram 子词，克服默认 unicode61 把整句当一个词导致短词搜不到的问题
      const bigrams = new Set<string>();
      for (const tk of rawTokens) {
        if (tk.length === 2) bigrams.add(tk);
        for (let i = 0; i < tk.length - 1; i++) {
          if (/[\u4e00-\u9fff]/u.test(tk[i]!)) bigrams.add(tk.slice(i, i + 2));
        }
      }
      const searchTerms = [...new Set([...rawTokens, ...bigrams])].slice(0, 40);
      for (const chunk of await indexRepository.listKnowledgeBaseChunks(input.knowledgeBaseId)) {
        const hay = chunk.content.toLocaleLowerCase().replace(/\s+/gu, '');
        let hits = 0;
        if (lowerQuery.length >= 2 && hay.includes(lowerQuery)) hits += 4;
        for (const term of searchTerms) {
          if (hay.includes(term)) hits += (term.length >= 3 ? 1.5 : 1);
        }
        if (hits === 0) continue;
        const candidate = getOrCreateScore(scores, chunk.id);
        candidate.keywordScore = Math.min(1, hits / Math.max(4, searchTerms.length * 1.2));
        candidate.sources.add('keyword');
      }
    }
    stages.push({ name: 'keyword', candidateCount: [...scores.values()].filter(item => item.sources.has('keyword')).length, durationMs: performance.now() - stageStartedAt });
  }

  const fusionStartedAt = performance.now();
  const chunks = await indexRepository.getChunksByIds([...scores.keys()]);
  const candidates = chunks.map(chunk => {
    const score = scores.get(chunk.chunkId)!;
    const vectorScore = score.vectorScore ?? 0;
    const keywordScore = score.keywordScore ?? 0;
    score.finalScore = effectiveMode === 'vector' ? vectorScore : effectiveMode === 'keyword' ? keywordScore : vectorScore * 0.7 + keywordScore * 0.3;
    return { ...chunk, vectorScore: score.vectorScore, keywordScore: score.keywordScore, finalScore: score.finalScore };
  }).filter(candidate => candidate.finalScore >= input.config.scoreThreshold)
    .sort((left, right) => right.finalScore - left.finalScore)
    .slice(0, candidateLimit);
  stages.push({ name: 'fusion', candidateCount: candidates.length, durationMs: performance.now() - fusionStartedAt });

  let usedRerankerModel: string | undefined;
  if (input.useReranker && input.config.reranker.baseUrl && input.config.reranker.model && candidates.length > 0) {
    const stageStartedAt = performance.now();
    try {
      const reranked = await rerankDocuments(input.config.reranker, input.query, candidates.map(item => item.content), candidates.length, { signal: input.signal });
      for (const item of reranked) {
        const candidate = candidates[item.index];
        if (!candidate) continue;
        candidate.rerankScore = item.score;
        const score = scores.get(candidate.chunkId);
        if (score) score.rerankScore = item.score;
      }
      usedRerankerModel = input.config.reranker.model;
      stages.push({ name: 'rerank', candidateCount: reranked.length, durationMs: performance.now() - stageStartedAt, providerId: input.config.reranker.providerId ?? 'openai-compatible', model: input.config.reranker.model });
    } catch (error) {
      if (input.signal?.aborted) throw error;
      // 重排服务异常（如 404、超时、鉴权失败）时自动降级使用粗排结果，不阻断整个问答
      console.warn('重排请求失败，已自动降级为粗排结果：', error instanceof Error ? error.message : error);
      stages.push({ name: 'rerank', candidateCount: 0, durationMs: performance.now() - stageStartedAt, providerId: input.config.reranker.providerId ?? 'openai-compatible', model: input.config.reranker.model });
    }
  }

  const result: RetrievedChunk[] = candidates.map(item => ({
    chunkId: item.chunkId,
    documentId: item.documentId,
    documentTitle: item.documentTitle,
    knowledgeBaseId: item.knowledgeBaseId,
    chunkIndex: item.chunkIndex,
    content: item.content,
    ...(item.vectorScore === undefined ? {} : { vectorScore: item.vectorScore }),
    ...(item.keywordScore === undefined ? {} : { keywordScore: item.keywordScore }),
    ...(item.rerankScore === undefined ? {} : { rerankScore: item.rerankScore }),
    sources: [...(scores.get(item.chunkId)?.sources ?? [])],
    finalScore: item.rerankScore ?? item.finalScore,
  })).sort((left, right) => right.finalScore - left.finalScore).slice(0, input.topK);

  return {
    query: input.query,
    chunks: result,
    usedEmbeddingModel: input.config.embedding.model,
    usedEmbeddingDimensions,
    usedEmbeddingProviderId: input.config.embedding.providerId ?? 'openai-compatible',
    ...(usedRerankerModel ? { usedRerankerModel } : {}),
    retrievalMode: effectiveMode,
    stages,
    timingMs: performance.now() - startedAt,
  };
}
