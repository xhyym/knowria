// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { EmbeddingConfig } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { embedTexts } from '../ai.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { markdownChunker } from '../chunking/markdown-chunker.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { validateEmbeddingVectors } from './embedding-identity.ts';

export interface DocumentIndex {
  chunks: string[];
  vectors: number[][];
  chunkerVersion: string;
}

/** 封装切分与 Embedding 调用，接入新的切分策略或向量适配器时只改此服务边界。 */
export async function buildDocumentIndex(content: string, options: { chunkSize: number; chunkOverlap: number; embedding: EmbeddingConfig; signal?: AbortSignal }): Promise<DocumentIndex> {
  if (options.signal?.aborted) throw new Error('文档索引任务已取消', { cause: options.signal.reason });
  const chunks = markdownChunker.chunk(content, options);
  const vectors = await embedTexts(options.embedding, chunks, { signal: options.signal });
  if (options.signal?.aborted) throw new Error('文档索引任务已取消', { cause: options.signal.reason });
  if (vectors.length !== chunks.length) throw new Error('向量数量与分块数量不一致');
  validateEmbeddingVectors(vectors, options.embedding, '文档向量生成', chunks.length === 0);
  return { chunks, vectors, chunkerVersion: markdownChunker.id };
}
