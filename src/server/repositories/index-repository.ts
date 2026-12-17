// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { DocumentChunk, RetrievedChunk } from '../../shared/contracts.ts';

export interface ReplaceDocumentIndexInput {
  documentId: string;
  knowledgeBaseId: string;
  chunks: string[];
  vectors: number[][];
  embeddingKey: string;
  embeddingModel: string;
  dimensions: number;
  parserVersion?: string;
  chunkerVersion: string;
}

export interface KnowledgeBaseIndexEntry {
  documentId: string;
  chunks: string[];
  vectors: number[][];
  embeddingKey: string;
  embeddingModel: string;
  dimensions: number;
  chunkerVersion: string;
}

export interface StoredEmbedding {
  chunkId: string;
  embeddingKey: string;
  dimensions: number;
  vector: Float32Array;
}

/** 索引与检索数据访问端口，允许后续替换全文和向量存储实现。 */
export interface IndexRepository {
  replaceDocumentIndex(input: ReplaceDocumentIndexInput): Promise<void>;
  replaceKnowledgeBaseIndex(knowledgeBaseId: string, entries: KnowledgeBaseIndexEntry[]): Promise<void>;
  listEmbeddings(knowledgeBaseId: string, embeddingKey: string): Promise<StoredEmbedding[]>;
  searchChunksFts(knowledgeBaseId: string, query: string, limit: number): Promise<Array<{ chunkId: string; score: number }>>;
  listKnowledgeBaseChunks(knowledgeBaseId: string): Promise<Array<DocumentChunk & { documentTitle: string }>>;
  getChunksByIds(ids: string[]): Promise<Array<RetrievedChunk & { documentTitle: string }>>;
}
