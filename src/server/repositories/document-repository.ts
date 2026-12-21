// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { DocumentChunk, KnowledgeDocument, KnowledgeDocumentFilters, KnowledgeDocumentPage } from '../../shared/contracts.ts';

export interface CreateDocumentRecord {
  id?: string;
  storageObjectId?: string;
  knowledgeBaseId: string;
  title: string;
  sourceType: string;
  sourceUrl?: string;
  mimeType: string;
  content: string;
  parsedContent?: string;
  summary?: string;
  keywords?: string[];
  folderPath?: string;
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
  summary?: string;
  keywords?: string[];
  folderPath?: string;
  tags?: string[];
}

/** 文档聚合的数据访问端口，索引候选与向量读写由独立端口负责。 */
export interface DocumentRepository {
  create(input: CreateDocumentRecord): Promise<KnowledgeDocument>;
  findById(id: string): Promise<KnowledgeDocument | undefined>;
  findByKnowledgeBaseAndTitle(knowledgeBaseId: string, title: string): Promise<KnowledgeDocument | undefined>;
  readContent(id: string): Promise<string | undefined>;
  listByKnowledgeBase(knowledgeBaseId: string): Promise<KnowledgeDocument[]>;
  listPageByKnowledgeBase(knowledgeBaseId: string, input: { offset: number; limit: number; query?: string } & KnowledgeDocumentFilters): Promise<KnowledgeDocumentPage>;
  listProcessing(): Promise<KnowledgeDocument[]>;
  update(id: string, values: UpdateDocumentRecord): Promise<void>;
  moveToKnowledgeBase(id: string, targetKnowledgeBaseId: string, expectedSourceKnowledgeBaseId?: string): Promise<KnowledgeDocument | undefined>;
  delete(id: string): Promise<boolean>;
  listChunks(documentId: string): Promise<DocumentChunk[]>;
}
