// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type {
  DocumentMindMapNode,
  DocumentMindMapRecord,
  DocumentMindMapStatusSummary,
  KnowledgeMindMapRecord,
  KnowledgeMindMapTopicNode,
} from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { database } from '../db.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type {
  KnowledgeEnrichmentRepository,
  StoredDocumentImageRecord,
  UpsertDocumentMindMapInput,
  UpsertMindMapInput,
} from './knowledge-enrichment-repository.ts';

interface SqliteImageRow {
  id: string;
  knowledge_base_id: string;
  document_id: string;
  image_index: number;
  page_number: number | null;
  mime_type: string;
  size_bytes: number;
  width: number | null;
  height: number | null;
  caption: string | null;
  storage_provider_id: string;
  object_key: string;
  created_at: string;
}

interface SqliteMindMapRow {
  knowledge_base_id: string;
  status: 'ready' | 'error';
  model: string;
  document_count: number;
  summary: string;
  tree_json: string;
  error_message: string | null;
  updated_at: string;
}

interface SqliteDocumentMindMapRow {
  document_id: string;
  knowledge_base_id: string;
  status: 'ready' | 'error';
  model: string;
  chunk_count: number;
  root_title: string;
  summary: string;
  tree_json: string;
  error_message: string | null;
  updated_at: string;
}

interface SqliteDocumentMindMapStatusRow {
  document_id: string;
  status: 'ready' | 'error';
  chunk_count: number;
  updated_at: string;
}

function mapImageRow(row: SqliteImageRow): StoredDocumentImageRecord {
  return {
    id: row.id,
    knowledgeBaseId: row.knowledge_base_id,
    documentId: row.document_id,
    imageIndex: row.image_index,
    ...(row.page_number !== null ? { pageNumber: row.page_number } : {}),
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    ...(row.width !== null ? { width: row.width } : {}),
    ...(row.height !== null ? { height: row.height } : {}),
    ...(row.caption !== null ? { caption: row.caption } : {}),
    storageProviderId: row.storage_provider_id,
    objectKey: row.object_key,
    createdAt: row.created_at,
  };
}

function mapMindMapRow(row: SqliteMindMapRow): KnowledgeMindMapRecord {
  let topics: KnowledgeMindMapTopicNode[] = [];
  try {
    const parsed = JSON.parse(row.tree_json) as unknown;
    if (Array.isArray(parsed)) topics = parsed as KnowledgeMindMapTopicNode[];
  } catch {
    topics = [];
  }
  return {
    knowledgeBaseId: row.knowledge_base_id,
    status: row.status,
    model: row.model,
    documentCount: row.document_count,
    summary: row.summary,
    topics,
    ...(row.error_message ? { errorMessage: row.error_message } : {}),
    updatedAt: row.updated_at,
  };
}

function mapDocumentMindMapRow(row: SqliteDocumentMindMapRow): DocumentMindMapRecord {
  let nodes: DocumentMindMapNode[] = [];
  try {
    const parsed = JSON.parse(row.tree_json) as unknown;
    if (Array.isArray(parsed)) nodes = parsed as DocumentMindMapNode[];
  } catch {
    nodes = [];
  }
  return {
    documentId: row.document_id,
    knowledgeBaseId: row.knowledge_base_id,
    status: row.status === 'error' ? 'error' : 'ready',
    model: row.model,
    chunkCount: row.chunk_count,
    rootTitle: row.root_title,
    summary: row.summary,
    nodes,
    ...(row.error_message ? { errorMessage: row.error_message } : {}),
    updatedAt: row.updated_at,
  };
}

export class SqliteKnowledgeEnrichmentRepository implements KnowledgeEnrichmentRepository {
  async listDocumentImagesByKnowledgeBase(knowledgeBaseId: string): Promise<StoredDocumentImageRecord[]> {
    const rows = database
      .prepare('SELECT * FROM document_images WHERE knowledge_base_id = ? ORDER BY created_at DESC, image_index ASC')
      .all(knowledgeBaseId) as unknown as SqliteImageRow[];
    return rows.map(mapImageRow);
  }

  async listDocumentImagesByDocument(documentId: string): Promise<StoredDocumentImageRecord[]> {
    const rows = database
      .prepare('SELECT * FROM document_images WHERE document_id = ? ORDER BY image_index ASC')
      .all(documentId) as unknown as SqliteImageRow[];
    return rows.map(mapImageRow);
  }

  async findDocumentImageById(imageId: string): Promise<StoredDocumentImageRecord | undefined> {
    const row = database
      .prepare('SELECT * FROM document_images WHERE id = ?')
      .get(imageId) as unknown as SqliteImageRow | undefined;
    return row ? mapImageRow(row) : undefined;
  }

  async replaceDocumentImages(documentId: string, records: StoredDocumentImageRecord[]): Promise<void> {
    database.exec('BEGIN');
    try {
      database.prepare('DELETE FROM document_images WHERE document_id = ?').run(documentId);
      const insert = database.prepare(
        `INSERT INTO document_images (id, knowledge_base_id, document_id, image_index, page_number, mime_type, size_bytes, width, height, caption, storage_provider_id, object_key, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const item of records) {
        insert.run(
          item.id,
          item.knowledgeBaseId,
          item.documentId,
          item.imageIndex,
          item.pageNumber ?? null,
          item.mimeType,
          item.sizeBytes,
          item.width ?? null,
          item.height ?? null,
          item.caption ?? null,
          item.storageProviderId,
          item.objectKey,
          item.createdAt,
        );
      }
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  }

  async deleteDocumentImagesByDocument(documentId: string): Promise<StoredDocumentImageRecord[]> {
    const existing = await this.listDocumentImagesByDocument(documentId);
    database.prepare('DELETE FROM document_images WHERE document_id = ?').run(documentId);
    return existing;
  }

  async getMindMap(knowledgeBaseId: string): Promise<KnowledgeMindMapRecord | undefined> {
    const row = database
      .prepare('SELECT * FROM knowledge_base_mindmaps WHERE knowledge_base_id = ?')
      .get(knowledgeBaseId) as unknown as SqliteMindMapRow | undefined;
    return row ? mapMindMapRow(row) : undefined;
  }

  async upsertMindMap(input: UpsertMindMapInput): Promise<KnowledgeMindMapRecord> {
    database
      .prepare(
        `INSERT INTO knowledge_base_mindmaps (knowledge_base_id, status, model, document_count, summary, tree_json, error_message, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(knowledge_base_id) DO UPDATE SET
           status = excluded.status,
           model = excluded.model,
           document_count = excluded.document_count,
           summary = excluded.summary,
           tree_json = excluded.tree_json,
           error_message = excluded.error_message,
           updated_at = excluded.updated_at`,
      )
      .run(
        input.knowledgeBaseId,
        input.status,
        input.model,
        input.documentCount,
        input.summary,
        JSON.stringify(input.topics),
        input.errorMessage ?? null,
        input.updatedAt,
      );
    return {
      knowledgeBaseId: input.knowledgeBaseId,
      status: input.status,
      model: input.model,
      documentCount: input.documentCount,
      summary: input.summary,
      topics: input.topics,
      ...(input.errorMessage ? { errorMessage: input.errorMessage } : {}),
      updatedAt: input.updatedAt,
    };
  }

  async getDocumentMindMap(documentId: string): Promise<DocumentMindMapRecord | undefined> {
    const row = database
      .prepare('SELECT * FROM document_mindmaps WHERE document_id = ?')
      .get(documentId) as unknown as SqliteDocumentMindMapRow | undefined;
    return row ? mapDocumentMindMapRow(row) : undefined;
  }

  async listDocumentMindMapStatusesByKnowledgeBase(
    knowledgeBaseId: string,
  ): Promise<DocumentMindMapStatusSummary[]> {
    const rows = database
      .prepare(
        'SELECT document_id, status, chunk_count, updated_at FROM document_mindmaps WHERE knowledge_base_id = ? ORDER BY updated_at DESC',
      )
      .all(knowledgeBaseId) as unknown as SqliteDocumentMindMapStatusRow[];
    return rows.map(row => ({
      documentId: row.document_id,
      status: row.status === 'error' ? 'error' : 'ready',
      chunkCount: row.chunk_count,
      updatedAt: row.updated_at,
    }));
  }

  async upsertDocumentMindMap(input: UpsertDocumentMindMapInput): Promise<DocumentMindMapRecord> {
    database
      .prepare(
        `INSERT INTO document_mindmaps (document_id, knowledge_base_id, status, model, chunk_count, root_title, summary, tree_json, error_message, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(document_id) DO UPDATE SET
           knowledge_base_id = excluded.knowledge_base_id,
           status = excluded.status,
           model = excluded.model,
           chunk_count = excluded.chunk_count,
           root_title = excluded.root_title,
           summary = excluded.summary,
           tree_json = excluded.tree_json,
           error_message = excluded.error_message,
           updated_at = excluded.updated_at`,
      )
      .run(
        input.documentId,
        input.knowledgeBaseId,
        input.status,
        input.model,
        input.chunkCount,
        input.rootTitle,
        input.summary,
        JSON.stringify(input.nodes),
        input.errorMessage ?? null,
        input.updatedAt,
      );
    return {
      documentId: input.documentId,
      knowledgeBaseId: input.knowledgeBaseId,
      status: input.status,
      model: input.model,
      chunkCount: input.chunkCount,
      rootTitle: input.rootTitle,
      summary: input.summary,
      nodes: input.nodes,
      ...(input.errorMessage ? { errorMessage: input.errorMessage } : {}),
      updatedAt: input.updatedAt,
    };
  }

  async deleteDocumentMindMap(documentId: string): Promise<void> {
    database.prepare('DELETE FROM document_mindmaps WHERE document_id = ?').run(documentId);
  }
}
