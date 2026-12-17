// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { DocumentChunk, KnowledgeDocument, KnowledgeDocumentPage } from '../../shared/contracts.ts';

export interface CreateDocumentRecord {
  id?: string;
  storageObjectId?: string;
  knowledgeBaseId: string;
  title: string;
  sourceType: string;
  mimeType: string;
  content: string;
  parsedContent?: string;
  sizeBytes?: number;
  status?: string;
}

export interface UpdateDocumentRecord {
  status?: string;
  errorMessage?: string | null;
  chunkCount?: number;
  embeddingModel?: string;
  embeddingDimensions?: number;
  parserVersion?: string;
  chunkerVersion?: string;
}

/** 文档聚合的数据访问端口，索引候选与向量读写由独立端口负责。 */
export interface DocumentRepository {
  create(input: CreateDocumentRecord): Promise<KnowledgeDocument>;
  findById(id: string): Promise<KnowledgeDocument | undefined>;
  readContent(id: string): Promise<string | undefined>;
  listByKnowledgeBase(knowledgeBaseId: string): Promise<KnowledgeDocument[]>;
  listPageByKnowledgeBase(knowledgeBaseId: string, input: { offset: number; limit: number; query?: string }): Promise<KnowledgeDocumentPage>;
  listProcessing(): Promise<KnowledgeDocument[]>;
  update(id: string, values: UpdateDocumentRecord): Promise<void>;
  delete(id: string): Promise<boolean>;
  listChunks(documentId: string): Promise<DocumentChunk[]>;
}
