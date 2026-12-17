import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, resolve } from 'node:path';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { KnowledgeDocument } from '../src/shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { getGlobalSettings, getKnowledgeBase, listDocuments, listKnowledgeBases } from '../src/server/db.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { retrieveFromKnowledgeBase } from '../src/server/rag.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { configureSqliteRepositories } from '../src/server/repositories/index.ts';

const EVALUATION_CHUNK_CANDIDATE_LIMIT = 50;

interface EvaluationCase {
  id: string;
  query: string;
  relevantDocuments: Array<{ aliases: string[]; relevance: number }>;
}

interface EvaluationDataset {
  version: number;
  description: string;
  cases: EvaluationCase[];
}

interface CaseResult {
  id: string;
  query: string;
  recallAt5: number;
  recallAt10: number;
  reciprocalRank: number;
  ndcgAt10: number;
  expectedDocumentCount: number;
  rankedDocumentTitles: string[];
  unresolvedAliases: string[];
}

function readArgument(name: string): string | undefined {
  const prefix = `--${name}=`;
  const value = process.argv.find(argument => argument.startsWith(prefix));
  return value?.slice(prefix.length);
}

function hasFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parseEvaluationDataset(serialized: string, datasetPath: string): EvaluationDataset {
  let source: unknown;
  try {
    source = JSON.parse(serialized) as unknown;
  } catch (error) {
    throw new Error(`评估问题集 JSON 格式无效：${datasetPath}`, { cause: error });
  }
  if (!isRecord(source) || source.version !== 1 || typeof source.description !== 'string'
    || !source.description.trim() || source.description.length > 1000
    || !Array.isArray(source.cases) || source.cases.length < 1 || source.cases.length > 500) {
    throw new Error(`评估问题集格式无效或问题数量不在 1 到 500 之间：${datasetPath}`);
  }

  const caseIds = new Set<string>();
  const caseCandidates = source.cases as unknown[];
  const cases = caseCandidates.map((candidate: unknown, index: number): EvaluationCase => {
    if (!isRecord(candidate) || typeof candidate.id !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,99}$/iu.test(candidate.id)
      || caseIds.has(candidate.id) || typeof candidate.query !== 'string' || !candidate.query.trim()
      || candidate.query.length > 2000 || !Array.isArray(candidate.relevantDocuments)
      || candidate.relevantDocuments.length < 1 || candidate.relevantDocuments.length > 100) {
      throw new Error(`评估问题集第 ${index + 1} 题格式无效或题目 ID 重复：${datasetPath}`);
    }
    caseIds.add(candidate.id);
    const relevantDocumentCandidates = candidate.relevantDocuments as unknown[];
    const relevantDocuments = relevantDocumentCandidates.map((expected: unknown, expectedIndex: number): EvaluationCase['relevantDocuments'][number] => {
      const aliases: unknown[] = isRecord(expected) && Array.isArray(expected.aliases) ? expected.aliases : [];
      if (!isRecord(expected) || aliases.length < 1 || aliases.length > 20
        || aliases.some((alias: unknown) => typeof alias !== 'string' || !alias.trim() || alias.length > 200 || !normalizeTitle(alias))
        || !Number.isInteger(expected.relevance) || Number(expected.relevance) < 1 || Number(expected.relevance) > 3) {
        throw new Error(`评估问题集第 ${index + 1} 题的第 ${expectedIndex + 1} 个来源标注无效：${datasetPath}`);
      }
      return { aliases: aliases as string[], relevance: Number(expected.relevance) };
    });
    return { id: candidate.id, query: candidate.query, relevantDocuments };
  });
  return { version: 1, description: source.description, cases };
}

function normalizeTitle(value: string): string {
  return value.toLowerCase().replaceAll(/[^\p{L}\p{N}]+/gu, '');
}

function resolveExpectedDocuments(
  evaluationCase: EvaluationCase,
  documents: KnowledgeDocument[],
): { relevanceByDocumentId: Map<string, number>; unresolvedAliases: string[] } {
  const relevanceByDocumentId = new Map<string, number>();
  const unresolvedAliases: string[] = [];
  for (const expected of evaluationCase.relevantDocuments) {
    let matched = false;
    const ambiguousAliases: string[] = [];
    for (const alias of expected.aliases) {
      const normalizedAlias = normalizeTitle(alias);
      if (!normalizedAlias) {
        unresolvedAliases.push(alias);
        continue;
      }
      const exactMatches = documents.filter(document => normalizeTitle(document.title) === normalizedAlias);
      const matches = exactMatches.length > 0
        ? exactMatches
        : documents.filter(document => normalizeTitle(document.title).includes(normalizedAlias));
      if (matches.length === 0) continue;
      if (matches.length > 1) {
        // 模糊别名命中多份资料时不猜测相关来源，避免把 Recall 和 nDCG 算高。
        ambiguousAliases.push(alias);
        continue;
      }
      matched = true;
      for (const document of matches) {
        relevanceByDocumentId.set(document.id, Math.max(relevanceByDocumentId.get(document.id) ?? 0, expected.relevance));
      }
    }
    if (!matched) {
      const unresolvedLabel = ambiguousAliases.length > 0
        ? `别名匹配到多个文档：${ambiguousAliases.join(' / ')}`
        : expected.aliases.join(' / ');
      unresolvedAliases.push(unresolvedLabel);
    }
  }
  return { relevanceByDocumentId, unresolvedAliases };
}

function calculateRecall(rankedIds: string[], relevantIds: Set<string>, limit: number): number {
  if (relevantIds.size === 0) return 0;
  const found = rankedIds.slice(0, limit).filter(id => relevantIds.has(id)).length;
  return found / relevantIds.size;
}

function calculateReciprocalRank(rankedIds: string[], relevantIds: Set<string>): number {
  const rank = rankedIds.findIndex(id => relevantIds.has(id));
  return rank < 0 ? 0 : 1 / (rank + 1);
}

function calculateNdcgAt10(rankedIds: string[], relevanceByDocumentId: Map<string, number>): number {
  const gain = (relevance: number, rank: number): number => (2 ** relevance - 1) / Math.log2(rank + 2);
  const actual = rankedIds.slice(0, 10).reduce((sum, id, rank) => sum + gain(relevanceByDocumentId.get(id) ?? 0, rank), 0);
  const ideal = [...relevanceByDocumentId.values()].sort((left, right) => right - left).slice(0, 10)
    .reduce((sum, relevance, rank) => sum + gain(relevance, rank), 0);
  return ideal === 0 ? 0 : actual / ideal;
}

function mean(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function writeOutput(outputPath: string | undefined, content: string): void {
  if (!outputPath) {
    process.stdout.write(`${content}\n`);
    return;
  }
  const absolutePath = resolve(process.cwd(), outputPath);
  try {
    writeFileSync(absolutePath, `${content}\n`, 'utf8');
    process.stdout.write(`离线检索评估报告已写入：${absolutePath}\n`);
  } catch (error) {
    throw new Error(`写入离线检索评估报告失败：${absolutePath}`, { cause: error });
  }
}

async function runEvaluation(): Promise<void> {
  await configureSqliteRepositories(getGlobalSettings());
  const requestedDatasetPath = readArgument('dataset') ?? 'docs/evaluation/retrieval-cases.json';
  const datasetPath = resolve(process.cwd(), requestedDatasetPath);
  const datasetLabel = isAbsolute(requestedDatasetPath) ? basename(datasetPath) : requestedDatasetPath;
  let datasetInfo: ReturnType<typeof statSync>;
  try {
    datasetInfo = statSync(datasetPath);
  } catch (error) {
    throw new Error(`读取评估问题集元信息失败：${datasetPath}`, { cause: error });
  }
  if (!datasetInfo.isFile() || datasetInfo.size > 1024 * 1024) throw new Error(`评估问题集必须是小于 1 MiB 的普通文件：${datasetPath}`);
  let dataset: EvaluationDataset;
  try {
    dataset = parseEvaluationDataset(readFileSync(datasetPath, 'utf8'), datasetPath);
  } catch (error) {
    throw new Error(`读取评估问题集失败：${datasetPath}`, { cause: error });
  }

  const requestedKnowledgeBaseId = readArgument('knowledge-base');
  const useReranker = !hasFlag('without-reranker');
  const knowledgeBases = listKnowledgeBases();
  const knowledgeBase = requestedKnowledgeBaseId
    ? getKnowledgeBase(requestedKnowledgeBaseId)
    : knowledgeBases.length === 1 ? knowledgeBases[0] : undefined;
  if (!knowledgeBase) {
    const choices = knowledgeBases.map(item => `${item.id} (${item.name})`).join(', ');
    throw new Error(`请使用 --knowledge-base=<ID> 指定知识库。可用知识库：${choices || '无'}`);
  }

  const documents = listDocuments(knowledgeBase.id).filter(document => document.status === 'ready');
  const evaluationResults: CaseResult[] = [];
  for (const evaluationCase of dataset.cases) {
    const expected = resolveExpectedDocuments(evaluationCase, documents);
    if (expected.unresolvedAliases.length > 0 || expected.relevanceByDocumentId.size === 0) {
      evaluationResults.push({
        id: evaluationCase.id,
        query: evaluationCase.query,
        recallAt5: 0,
        recallAt10: 0,
        reciprocalRank: 0,
        ndcgAt10: 0,
        expectedDocumentCount: 0,
        rankedDocumentTitles: [],
        unresolvedAliases: expected.unresolvedAliases,
      });
      continue;
    }
    const retrieval = await retrieveFromKnowledgeBase(knowledgeBase.id, {
      query: evaluationCase.query,
      topK: EVALUATION_CHUNK_CANDIDATE_LIMIT,
      useReranker,
    }, getGlobalSettings());
    const rankedDocumentIds: string[] = [];
    const rankedDocumentTitles: string[] = [];
    for (const chunk of retrieval.chunks) {
      if (rankedDocumentIds.includes(chunk.documentId)) continue;
      rankedDocumentIds.push(chunk.documentId);
      rankedDocumentTitles.push(chunk.documentTitle);
    }
    const relevantIds = new Set(expected.relevanceByDocumentId.keys());
    evaluationResults.push({
      id: evaluationCase.id,
      query: evaluationCase.query,
      recallAt5: calculateRecall(rankedDocumentIds, relevantIds, 5),
      recallAt10: calculateRecall(rankedDocumentIds, relevantIds, 10),
      reciprocalRank: calculateReciprocalRank(rankedDocumentIds, relevantIds),
      ndcgAt10: calculateNdcgAt10(rankedDocumentIds, expected.relevanceByDocumentId),
      expectedDocumentCount: relevantIds.size,
      rankedDocumentTitles,
      unresolvedAliases: [],
    });
  }

  const evaluatedCases = evaluationResults.filter(result => result.expectedDocumentCount > 0);
  const settings = getGlobalSettings();
  const report = {
    dataset: { path: datasetLabel, version: dataset.version, description: dataset.description },
    generatedAt: new Date().toISOString(),
    knowledgeBase: { id: knowledgeBase.id, name: knowledgeBase.name },
    configuration: {
      retrievalMode: knowledgeBase.rag.retrievalMode,
      candidateChunkLimit: EVALUATION_CHUNK_CANDIDATE_LIMIT,
      documentMetricCutoffs: [5, 10],
      configuredKnowledgeBaseTopK: knowledgeBase.rag.topK,
      useReranker,
      embeddingProviderId: (knowledgeBase.rag.useGlobalEmbedding ? settings.embedding : knowledgeBase.rag.embedding).providerId ?? 'openai-compatible',
      embeddingModel: (knowledgeBase.rag.useGlobalEmbedding ? settings.embedding : knowledgeBase.rag.embedding).model,
      embeddingDimensions: (knowledgeBase.rag.useGlobalEmbedding ? settings.embedding : knowledgeBase.rag.embedding).dimensions,
      rerankerProviderId: (knowledgeBase.rag.useGlobalReranker ? settings.reranker : knowledgeBase.rag.reranker).providerId ?? 'openai-compatible',
      rerankerModel: (knowledgeBase.rag.useGlobalReranker ? settings.reranker : knowledgeBase.rag.reranker).model,
    },
    summary: {
      totalCases: dataset.cases.length,
      evaluatedCases: evaluatedCases.length,
      unresolvedCases: dataset.cases.length - evaluatedCases.length,
      recallAt5: mean(evaluatedCases.map(result => result.recallAt5)),
      recallAt10: mean(evaluatedCases.map(result => result.recallAt10)),
      mrr: mean(evaluatedCases.map(result => result.reciprocalRank)),
      ndcgAt10: mean(evaluatedCases.map(result => result.ndcgAt10)),
    },
    cases: evaluationResults,
  };
  writeOutput(readArgument('output'), JSON.stringify(report, null, 2));
  if (report.summary.unresolvedCases > 0) process.exitCode = 2;
}

runEvaluation().catch(error => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`离线检索评估失败：${message}\n`);
  process.exitCode = 1;
});
