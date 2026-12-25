// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { DocumentChunk, KnowledgeDocumentFilters, RetrievedChunk } from '../../shared/contracts.ts';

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
  enabledChunks?: boolean[];
  recordSyncChange?: boolean;
  updatedAt?: string;
}

export interface ReplaceDocumentTextIndexInput {
  documentId: string;
  knowledgeBaseId: string;
  chunks: string[];
  enabledChunks?: boolean[];
  parserVersion?: string;
  chunkerVersion: string;
  recordSyncChange?: boolean;
  updatedAt?: string;
}

export interface KnowledgeBaseIndexEntry {
  documentId: string;
  chunks: string[];
  vectors: number[][];
  embeddingKey: string;
  embeddingModel: string;
  dimensions: number;
  chunkerVersion: string;
  enabledChunks?: boolean[];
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
  /** 纯文本索引（切片 + 全文检索索引），不写入向量，用于未配置向量模型时立即可搜、稍后补建向量 */
  replaceDocumentTextIndex(input: ReplaceDocumentTextIndexInput): Promise<void>;
  clearDocumentIndex(documentId: string): Promise<void>;
  replaceKnowledgeBaseIndex(knowledgeBaseId: string, entries: KnowledgeBaseIndexEntry[]): Promise<void>;
  listEmbeddings(knowledgeBaseId: string, embeddingKey: string): Promise<StoredEmbedding[]>;
  searchChunksFts(knowledgeBaseId: string, query: string, limit: number, offset?: number, filters?: KnowledgeDocumentFilters): Promise<Array<{ chunkId: string; score: number }>>;
  countChunksFts(knowledgeBaseId: string, query: string, filters?: KnowledgeDocumentFilters): Promise<number>;
  listKnowledgeBaseChunks(knowledgeBaseId: string, filters?: KnowledgeDocumentFilters, includeDisabled?: boolean): Promise<Array<DocumentChunk & { documentTitle: string }>>;
  getChunksByIds(ids: string[]): Promise<Array<RetrievedChunk & { documentTitle: string }>>;
  setChunkEnabled(documentId: string, chunkId: string, enabled: boolean, options?: { recordSyncChange?: boolean }): Promise<DocumentChunk | undefined>;
}
