import { performance } from 'node:perf_hooks';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { KnowledgeBase, RetrievedChunk, RetrieveRequest, RetrievalStageTrace } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { rerankDocuments } from '../ai.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { assertKnowledgeBaseAccess, AccessControlError, type RequestContext } from './access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { resolveEffectiveRagConfig } from '../rag.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { retrieveKnowledgeBase } from './retrieval-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { readEffectiveModelSettings } from './model-config-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { knowledgeBaseRepository } from '../repositories/index.ts';

export interface MultiKnowledgeBaseChunk extends RetrievedChunk {
  knowledgeBaseName: string;
}

export interface MultiKnowledgeBaseRetrieveResult {
  chunks: MultiKnowledgeBaseChunk[];
  knowledgeBaseNames: Record<string, string>;
  failedKnowledgeBases: Array<{ id: string; name: string; error: string }>;
  usedReranker: boolean;
  retrievalMode: RetrieveRequest['retrievalMode'];
  timingMs: number;
  stages: RetrievalStageTrace[];
}

/**
 * 跨知识库混合检索：
 * 1. 对请求中的每个知识库单独执行 assertKnowledgeBaseAccess('read') 权限校验（越权直接抛 403，不静默吞掉）；
 * 2. 各库并行调用现有单库检索（各库使用自己的 Embedding 配置独立向量化查询，向量空间互不混用）；
 * 3. 跨库合并去重后，优先调用统一 Reranker 做交叉编码器重排（重排分数与向量空间无关，跨库比较最准确）；
 * 4. 未配置 Reranker 或重排失败时，用 RRF（倒数排名融合）对各库召回排名融合，避免不同 Embedding 余弦分尺度不可比；
 * 5. 单个库检索失败时局部降级，其余库正常返回，并在结果中记录失败库供轨迹提示。
 */
export async function retrieveAcrossKnowledgeBases(input: {
  context: RequestContext;
  knowledgeBaseIds: string[];
  query: string;
  topK?: number;
  retrievalMode?: 'hybrid' | 'vector' | 'keyword';
  useReranker?: boolean;
  signal?: AbortSignal;
}): Promise<MultiKnowledgeBaseRetrieveResult> {
  const startedAt = performance.now();
  const ids = [...new Set(input.knowledgeBaseIds.map(id => id.trim()).filter(Boolean))].slice(0, 5);
  const finalTopK = Math.max(1, Math.min(input.topK ?? 10, 30));
  const query = input.query.trim();
  const knowledgeBaseNames: Record<string, string> = {};
  const stages: RetrievalStageTrace[] = [];

  // 1. 权限校验：先拉取知识库元数据并逐库 assertKnowledgeBaseAccess
  const accessibleKbs: KnowledgeBase[] = [];
  for (const kbId of ids) {
    await assertKnowledgeBaseAccess(input.context, kbId, 'read');
    const kb = await knowledgeBaseRepository.findById(kbId, input.context.workspaceId);
    if (!kb || kb.workspaceId !== input.context.workspaceId) {
      throw new AccessControlError('知识库不存在', 404);
    }
    knowledgeBaseNames[kb.id] = kb.name;
    accessibleKbs.push(kb);
  }

  if (accessibleKbs.length === 0 || !query) {
    return {
      chunks: [],
      knowledgeBaseNames,
      failedKnowledgeBases: [],
      usedReranker: false,
      retrievalMode: input.retrievalMode ?? 'hybrid',
      timingMs: performance.now() - startedAt,
      stages,
    };
  }

  // 2. 各库并行召回（单库候选量放宽，以便跨库融合后仍有充足候选）
  const settings = await readEffectiveModelSettings();
  const firstKb = accessibleKbs[0]!;
  const firstEffective = resolveEffectiveRagConfig(firstKb, settings);
  const retrievalMode = input.retrievalMode ?? firstEffective.retrievalMode;
  const perKbLimit = Math.max(12, Math.ceil(finalTopK * 1.5));

  const settled = await Promise.allSettled(accessibleKbs.map(async (kb) => {
    // 单库召回阶段先不做重排，合并候选后统一做一次跨库重排（避免每库重排 + 跨库重排造成重复计算和尺度混杂）
    const result = await retrieveKnowledgeBase(kb.id, {
      query,
      topK: perKbLimit,
      useReranker: false,
      retrievalMode,
    }, { signal: input.signal });
    return { kb, result };
  }));

  const failedKnowledgeBases: Array<{ id: string; name: string; error: string }> = [];
  const successResults: Array<{ kb: KnowledgeBase; result: Awaited<ReturnType<typeof retrieveKnowledgeBase>> }> = [];
  for (let i = 0; i < settled.length; i++) {
    const outcome = settled[i]!;
    const kb = accessibleKbs[i]!;
    if (outcome.status === 'fulfilled') {
      successResults.push(outcome.value);
      for (const st of outcome.value.result.stages) {
        stages.push({ ...st, name: st.name });
      }
    } else {
      failedKnowledgeBases.push({
        id: kb.id,
        name: kb.name,
        error: outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason),
      });
    }
  }

  // 3. 合并去重（按 chunkId）并保留各库排名
  const chunkMap = new Map<string, { chunk: MultiKnowledgeBaseChunk; kbRanks: number[]; bestOriginalScore: number }>();
  for (const { kb, result } of successResults) {
    result.chunks.forEach((chunk, rankIdx) => {
      const existing = chunkMap.get(chunk.chunkId);
      const kbName = kb.name;
      if (!existing) {
        chunkMap.set(chunk.chunkId, {
          chunk: { ...chunk, knowledgeBaseId: chunk.knowledgeBaseId || kb.id, knowledgeBaseName: kbName },
          kbRanks: [rankIdx + 1],
          bestOriginalScore: chunk.rerankScore ?? chunk.finalScore,
        });
      } else {
        existing.kbRanks.push(rankIdx + 1);
        existing.bestOriginalScore = Math.max(existing.bestOriginalScore, chunk.rerankScore ?? chunk.finalScore);
      }
    });
  }

  const candidateEntries = [...chunkMap.values()];

  // 4. 统一重排（若启用 reranker 且端点可用）：跨库相关性在同一模型尺度下排序
  let usedReranker = false;
  const rerankerConfig = firstEffective.reranker;
  const canRerank = input.useReranker !== false && Boolean(rerankerConfig.baseUrl.trim() && rerankerConfig.model.trim());

  let orderedChunks: MultiKnowledgeBaseChunk[] = [];
  if (canRerank && candidateEntries.length > 0) {
    try {
      const startRerank = performance.now();
      const ordered = await rerankDocuments(
        rerankerConfig,
        query,
        candidateEntries.map(entry => entry.chunk.content),
        Math.min(candidateEntries.length, finalTopK),
        { signal: input.signal },
      );
      if (ordered.length > 0) {
        const byIndex = new Map(ordered.map(r => [r.index, r.score]));
        const rerankedEntries = candidateEntries
          .map((entry, idx) => ({ entry, rscore: byIndex.get(idx) }))
          .filter((x): x is { entry: typeof candidateEntries[number]; rscore: number } => x.rscore !== undefined)
          .sort((a, b) => b.rscore - a.rscore)
          .map(({ entry, rscore }) => ({ ...entry.chunk, rerankScore: rscore, finalScore: rscore }));
        const rerankedIds = new Set(rerankedEntries.map(c => c.chunkId));
        const remainder = candidateEntries
          .filter(e => !rerankedIds.has(e.chunk.chunkId))
          .map(e => ({ ...e.chunk, finalScore: e.chunk.finalScore }));
        orderedChunks = [...rerankedEntries, ...remainder].slice(0, finalTopK);
        usedReranker = true;
        stages.push({ name: 'rerank', candidateCount: ordered.length, durationMs: performance.now() - startRerank, providerId: rerankerConfig.providerId, model: rerankerConfig.model });
      }
    } catch {
      usedReranker = false;
    }
  }

  if (!usedReranker) {
    // 5. 无重排降级：RRF 倒数排名融合（k=60，对排名融合，天然消除跨模型分数量纲差异）
    const RRF_K = 60;
    const scored = candidateEntries.map(entry => {
      const rrf = entry.kbRanks.reduce((sum, rank) => sum + 1 / (RRF_K + rank), 0);
      return { chunk: { ...entry.chunk, finalScore: rrf }, rrf };
    });
    scored.sort((a, b) => b.rrf - a.rrf);

    // 保证每个成功返回了命中的知识库至少能在结果里占有一个席位（防止单一大库淹没小库）
    const resultList: MultiKnowledgeBaseChunk[] = [];
    const pickedIds = new Set<string>();
    const representedKbs = new Set<string>();
    for (const item of scored) {
      if (resultList.length >= finalTopK) break;
      if (item.chunk.knowledgeBaseId && !representedKbs.has(item.chunk.knowledgeBaseId)) {
        resultList.push(item.chunk);
        pickedIds.add(item.chunk.chunkId);
        representedKbs.add(item.chunk.knowledgeBaseId);
      }
    }
    for (const item of scored) {
      if (resultList.length >= finalTopK) break;
      if (!pickedIds.has(item.chunk.chunkId)) {
        resultList.push(item.chunk);
        pickedIds.add(item.chunk.chunkId);
      }
    }
    resultList.sort((a, b) => b.finalScore - a.finalScore);
    orderedChunks = resultList;
    stages.push({ name: 'fusion', candidateCount: candidateEntries.length, durationMs: performance.now() - startedAt });
  }

  return {
    chunks: orderedChunks,
    knowledgeBaseNames,
    failedKnowledgeBases,
    usedReranker,
    retrievalMode,
    timingMs: performance.now() - startedAt,
    stages,
  };
}
