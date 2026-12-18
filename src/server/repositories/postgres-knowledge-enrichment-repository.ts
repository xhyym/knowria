import { asc, desc, eq } from 'drizzle-orm';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type {
  DocumentMindMapNode,
  DocumentMindMapRecord,
  DocumentMindMapStatusSummary,
  KnowledgeMindMapRecord,
  KnowledgeMindMapTopicNode,
} from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { PostgresDrizzleDatabase } from '../database/postgres-drizzle.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { documentImages, documentMindmaps, knowledgeBaseMindmaps } from '../database/schema/postgres.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type {
  KnowledgeEnrichmentRepository,
  StoredDocumentImageRecord,
  UpsertDocumentMindMapInput,
  UpsertMindMapInput,
} from './knowledge-enrichment-repository.ts';

function mapImageRow(row: typeof documentImages.$inferSelect): StoredDocumentImageRecord {
  return {
    id: row.id,
    knowledgeBaseId: row.knowledgeBaseId,
    documentId: row.documentId,
    imageIndex: row.imageIndex,
    ...(row.pageNumber !== null ? { pageNumber: row.pageNumber } : {}),
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    ...(row.width !== null ? { width: row.width } : {}),
    ...(row.height !== null ? { height: row.height } : {}),
    ...(row.caption !== null ? { caption: row.caption } : {}),
    storageProviderId: row.storageProviderId,
    objectKey: row.objectKey,
    createdAt: row.createdAt,
  };
}

function mapMindMapRow(row: typeof knowledgeBaseMindmaps.$inferSelect): KnowledgeMindMapRecord {
  let topics: KnowledgeMindMapTopicNode[] = [];
  try {
    const parsed = JSON.parse(row.treeJson) as unknown;
    if (Array.isArray(parsed)) topics = parsed as KnowledgeMindMapTopicNode[];
  } catch {
    topics = [];
  }
  return {
    knowledgeBaseId: row.knowledgeBaseId,
    status: row.status === 'error' ? 'error' : 'ready',
    model: row.model,
    documentCount: row.documentCount,
    summary: row.summary,
    topics,
    ...(row.errorMessage ? { errorMessage: row.errorMessage } : {}),
    updatedAt: row.updatedAt,
  };
}

function mapDocumentMindMapRow(row: typeof documentMindmaps.$inferSelect): DocumentMindMapRecord {
  let nodes: DocumentMindMapNode[] = [];
  try {
    const parsed = JSON.parse(row.treeJson) as unknown;
    if (Array.isArray(parsed)) nodes = parsed as DocumentMindMapNode[];
  } catch {
    nodes = [];
  }
  return {
    documentId: row.documentId,
    knowledgeBaseId: row.knowledgeBaseId,
    status: row.status === 'error' ? 'error' : 'ready',
    model: row.model,
    chunkCount: row.chunkCount,
    rootTitle: row.rootTitle,
    summary: row.summary,
    nodes,
    ...(row.errorMessage ? { errorMessage: row.errorMessage } : {}),
    updatedAt: row.updatedAt,
  };
}

export class PostgresKnowledgeEnrichmentRepository implements KnowledgeEnrichmentRepository {
  constructor(private readonly db: PostgresDrizzleDatabase) {}

  async listDocumentImagesByKnowledgeBase(knowledgeBaseId: string): Promise<StoredDocumentImageRecord[]> {
    const rows = await this.db
      .select()
      .from(documentImages)
      .where(eq(documentImages.knowledgeBaseId, knowledgeBaseId))
      .orderBy(desc(documentImages.createdAt), asc(documentImages.imageIndex));
    return rows.map(mapImageRow);
  }

  async listDocumentImagesByDocument(documentId: string): Promise<StoredDocumentImageRecord[]> {
    const rows = await this.db
      .select()
      .from(documentImages)
      .where(eq(documentImages.documentId, documentId))
      .orderBy(asc(documentImages.imageIndex));
    return rows.map(mapImageRow);
  }

  async findDocumentImageById(imageId: string): Promise<StoredDocumentImageRecord | undefined> {
    const [row] = await this.db.select().from(documentImages).where(eq(documentImages.id, imageId)).limit(1);
    return row ? mapImageRow(row) : undefined;
  }

  async replaceDocumentImages(documentId: string, records: StoredDocumentImageRecord[]): Promise<void> {
    await this.db.transaction(async tx => {
      await tx.delete(documentImages).where(eq(documentImages.documentId, documentId));
      if (records.length > 0) {
        await tx.insert(documentImages).values(
          records.map(item => ({
            id: item.id,
            knowledgeBaseId: item.knowledgeBaseId,
            documentId: item.documentId,
            imageIndex: item.imageIndex,
            pageNumber: item.pageNumber ?? null,
            mimeType: item.mimeType,
            sizeBytes: item.sizeBytes,
            width: item.width ?? null,
            height: item.height ?? null,
            caption: item.caption ?? null,
            storageProviderId: item.storageProviderId,
            objectKey: item.objectKey,
            createdAt: item.createdAt,
          })),
        );
      }
    });
  }

  async deleteDocumentImagesByDocument(documentId: string): Promise<StoredDocumentImageRecord[]> {
    const existing = await this.listDocumentImagesByDocument(documentId);
    await this.db.delete(documentImages).where(eq(documentImages.documentId, documentId));
    return existing;
  }

  async getMindMap(knowledgeBaseId: string): Promise<KnowledgeMindMapRecord | undefined> {
    const [row] = await this.db
      .select()
      .from(knowledgeBaseMindmaps)
      .where(eq(knowledgeBaseMindmaps.knowledgeBaseId, knowledgeBaseId))
      .limit(1);
    return row ? mapMindMapRow(row) : undefined;
  }

  async upsertMindMap(input: UpsertMindMapInput): Promise<KnowledgeMindMapRecord> {
    await this.db
      .insert(knowledgeBaseMindmaps)
      .values({
        knowledgeBaseId: input.knowledgeBaseId,
        status: input.status,
        model: input.model,
        documentCount: input.documentCount,
        summary: input.summary,
        treeJson: JSON.stringify(input.topics),
        errorMessage: input.errorMessage ?? null,
        updatedAt: input.updatedAt,
      })
      .onConflictDoUpdate({
        target: knowledgeBaseMindmaps.knowledgeBaseId,
        set: {
          status: input.status,
          model: input.model,
          documentCount: input.documentCount,
          summary: input.summary,
          treeJson: JSON.stringify(input.topics),
          errorMessage: input.errorMessage ?? null,
          updatedAt: input.updatedAt,
        },
      });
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
    const [row] = await this.db
      .select()
      .from(documentMindmaps)
      .where(eq(documentMindmaps.documentId, documentId))
      .limit(1);
    return row ? mapDocumentMindMapRow(row) : undefined;
  }

  async listDocumentMindMapStatusesByKnowledgeBase(
    knowledgeBaseId: string,
  ): Promise<DocumentMindMapStatusSummary[]> {
    const rows = await this.db
      .select({
        documentId: documentMindmaps.documentId,
        status: documentMindmaps.status,
        chunkCount: documentMindmaps.chunkCount,
        updatedAt: documentMindmaps.updatedAt,
      })
      .from(documentMindmaps)
      .where(eq(documentMindmaps.knowledgeBaseId, knowledgeBaseId))
      .orderBy(desc(documentMindmaps.updatedAt));
    return rows.map(row => ({
      documentId: row.documentId,
      status: row.status === 'error' ? 'error' : 'ready',
      chunkCount: row.chunkCount,
      updatedAt: row.updatedAt,
    }));
  }

  async upsertDocumentMindMap(input: UpsertDocumentMindMapInput): Promise<DocumentMindMapRecord> {
    await this.db
      .insert(documentMindmaps)
      .values({
        documentId: input.documentId,
        knowledgeBaseId: input.knowledgeBaseId,
        status: input.status,
        model: input.model,
        chunkCount: input.chunkCount,
        rootTitle: input.rootTitle,
        summary: input.summary,
        treeJson: JSON.stringify(input.nodes),
        errorMessage: input.errorMessage ?? null,
        updatedAt: input.updatedAt,
      })
      .onConflictDoUpdate({
        target: documentMindmaps.documentId,
        set: {
          knowledgeBaseId: input.knowledgeBaseId,
          status: input.status,
          model: input.model,
          chunkCount: input.chunkCount,
          rootTitle: input.rootTitle,
          summary: input.summary,
          treeJson: JSON.stringify(input.nodes),
          errorMessage: input.errorMessage ?? null,
          updatedAt: input.updatedAt,
        },
      });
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
    await this.db.delete(documentMindmaps).where(eq(documentMindmaps.documentId, documentId));
  }
}
