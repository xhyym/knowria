// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type {
  DocumentMindMapNode,
  DocumentMindMapRecord,
  DocumentMindMapStatusSummary,
  KnowledgeMindMapRecord,
  KnowledgeMindMapTopicNode,
} from '../../shared/contracts.ts';

export interface StoredDocumentImageRecord {
  id: string;
  knowledgeBaseId: string;
  documentId: string;
  imageIndex: number;
  pageNumber?: number;
  mimeType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  caption?: string;
  storageProviderId: string;
  objectKey: string;
  createdAt: string;
}

export interface UpsertMindMapInput {
  knowledgeBaseId: string;
  status: 'ready' | 'error';
  model: string;
  documentCount: number;
  summary: string;
  topics: KnowledgeMindMapTopicNode[];
  errorMessage?: string;
  updatedAt: string;
}

export interface UpsertDocumentMindMapInput {
  documentId: string;
  knowledgeBaseId: string;
  status: 'ready' | 'error';
  model: string;
  chunkCount: number;
  rootTitle: string;
  summary: string;
  nodes: DocumentMindMapNode[];
  errorMessage?: string;
  updatedAt: string;
}

export interface KnowledgeEnrichmentRepository {
  listDocumentImagesByKnowledgeBase(knowledgeBaseId: string): Promise<StoredDocumentImageRecord[]>;
  listDocumentImagesByDocument(documentId: string): Promise<StoredDocumentImageRecord[]>;
  findDocumentImageById(imageId: string): Promise<StoredDocumentImageRecord | undefined>;
  replaceDocumentImages(documentId: string, records: StoredDocumentImageRecord[]): Promise<void>;
  deleteDocumentImagesByDocument(documentId: string): Promise<StoredDocumentImageRecord[]>;
  getMindMap(knowledgeBaseId: string): Promise<KnowledgeMindMapRecord | undefined>;
  upsertMindMap(input: UpsertMindMapInput): Promise<KnowledgeMindMapRecord>;
  getDocumentMindMap(documentId: string): Promise<DocumentMindMapRecord | undefined>;
  listDocumentMindMapStatusesByKnowledgeBase(knowledgeBaseId: string): Promise<DocumentMindMapStatusSummary[]>;
  upsertDocumentMindMap(input: UpsertDocumentMindMapInput): Promise<DocumentMindMapRecord>;
  deleteDocumentMindMap(documentId: string): Promise<void>;
}
