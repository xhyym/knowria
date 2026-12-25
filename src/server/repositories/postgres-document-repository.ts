import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { PostgresDrizzleDatabase } from '../database/postgres-drizzle.ts';
import {
  chunkEmbeddings,
  chunksFts,
  documentChunks,
  documentImages,
  documentMindmaps,
  documents,
  knowledgeBases,
  storageCleanupTasks,
  storageObjects,
} from '../database/schema/postgres.ts';
import type { DocumentChunk, KnowledgeDocument, KnowledgeDocumentFilters, KnowledgeDocumentPage, SyncJsonValue } from '../../shared/contracts.ts';
import type { CreateDocumentRecord, DocumentRepository, UpdateDocumentRecord } from './document-repository.ts';
import { appendPostgresSyncChange } from './postgres-sync-change.ts';

export type PostgresTransaction = Parameters<Parameters<PostgresDrizzleDatabase['transaction']>[0]>[0];
type DocumentRow = typeof documents.$inferSelect;

function parseTags(value: string, documentId: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed) || parsed.some(tag => typeof tag !== 'string')) throw new Error('标签数据不是字符串数组');
    return parsed;
  } catch (error) {
    throw new Error(`解析 PostgreSQL 文档标签失败：${documentId}`, { cause: error });
  }
}

function mapDocument(row: DocumentRow): KnowledgeDocument {
  return {
    id: row.id,
    knowledgeBaseId: row.knowledgeBaseId,
    title: row.title,
    sourceType: row.sourceType as KnowledgeDocument['sourceType'],
    ...(row.sourceUrl ? { sourceUrl: row.sourceUrl } : {}),
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    chunkCount: row.chunkCount,
    status: row.status as KnowledgeDocument['status'],
    ...(row.errorMessage ? { errorMessage: row.errorMessage } : {}),
    ...(row.embeddingModel ? { embeddingModel: row.embeddingModel } : {}),
    ...(row.embeddingDimensions === null ? {} : { embeddingDimensions: row.embeddingDimensions }),
    ...(row.parserVersion ? { parserVersion: row.parserVersion } : {}),
    ...(row.chunkerVersion ? { chunkerVersion: row.chunkerVersion } : {}),
    summary: row.summary,
    keywords: parseTags(row.keywordsJson, row.id),
    folderPath: row.folderPath,
    tags: parseTags(row.tagsJson, row.id),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function escapeLikeQuery(query: string): string {
  return `%${query.replace(/[\\%_]/gu, character => `\\${character}`)}%`;
}

export async function readPostgresDocumentSyncData(
  transaction: PostgresTransaction,
  id: string,
  options: { includeEnabledChunks?: boolean } = {},
): Promise<Record<string, SyncJsonValue> | undefined> {
  const [row] = await transaction.select({
    id: documents.id,
    workspaceId: documents.workspaceId,
    knowledgeBaseId: documents.knowledgeBaseId,
    title: documents.title,
    sourceType: documents.sourceType,
    sourceUrl: documents.sourceUrl,
    mimeType: documents.mimeType,
    sizeBytes: documents.sizeBytes,
    summary: documents.summary,
    keywordsJson: documents.keywordsJson,
    folderPath: documents.folderPath,
    tagsJson: documents.tagsJson,
    chunkerVersion: documents.chunkerVersion,
    createdAt: documents.createdAt,
    updatedAt: documents.updatedAt,
    checksum: storageObjects.checksum,
    contentType: storageObjects.contentType,
    objectSizeBytes: storageObjects.sizeBytes,
    objectStatus: storageObjects.status,
    providerId: storageObjects.providerId,
    objectKey: storageObjects.objectKey,
  }).from(documents).leftJoin(storageObjects, eq(storageObjects.documentId, documents.id))
    .where(eq(documents.id, id)).limit(1);
  if (!row || row.objectStatus !== 'ready' || !row.providerId || !row.objectKey || !/^[a-f0-9]{64}$/u.test(row.checksum ?? '')) return undefined;
  const chunks = row.chunkerVersion
    ? await transaction.select({ content: documentChunks.content, enabled: documentChunks.enabled })
      .from(documentChunks).where(eq(documentChunks.documentId, id)).orderBy(asc(documentChunks.chunkIndex))
    : [];
  const hasDisabledChunks = chunks.some(chunk => chunk.enabled === 0);
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    knowledgeBaseId: row.knowledgeBaseId,
    title: row.title,
    sourceType: row.sourceType,
    sourceUrl: row.sourceUrl,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    summary: row.summary,
    keywords: (() => {
      try {
        const parsed = JSON.parse(row.keywordsJson) as unknown;
        return Array.isArray(parsed) && parsed.every(keyword => typeof keyword === 'string') ? parsed : [];
      } catch { return []; }
    })(),
    folderPath: row.folderPath,
    tags: (() => {
      try {
        const parsed = JSON.parse(row.tagsJson) as unknown;
        return Array.isArray(parsed) && parsed.every(tag => typeof tag === 'string') ? parsed : [];
      } catch { return []; }
    })(),
    chunkerVersion: row.chunkerVersion,
    ...(row.chunkerVersion === 'manual-chunks-v1'
      ? { manualChunks: chunks.map(chunk => ({ content: chunk.content, enabled: chunk.enabled !== 0 })) }
      : row.chunkerVersion && (options.includeEnabledChunks || hasDisabledChunks)
        ? { enabledChunks: chunks.map(chunk => chunk.enabled !== 0) }
        : {}),
    object: { checksum: row.checksum!, contentType: row.contentType!, sizeBytes: row.objectSizeBytes! },
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapChunk(row: typeof documentChunks.$inferSelect): DocumentChunk {
  return {
    id: row.id,
    documentId: row.documentId,
    knowledgeBaseId: row.knowledgeBaseId,
    chunkIndex: row.chunkIndex,
    content: row.content,
    tokenEstimate: row.tokenEstimate,
    createdAt: row.createdAt,
    enabled: row.enabled !== 0,
  };
}

/** 使用 PostgreSQL + Drizzle 管理文档元数据、正文、删除和同步快照。 */
export class PostgresDocumentRepository implements DocumentRepository {
  constructor(private readonly database: PostgresDrizzleDatabase) {}

  async create(input: CreateDocumentRecord): Promise<KnowledgeDocument> {
    const id = input.id ?? randomUUID();
    const timestamp = new Date().toISOString();
    try {
      return await this.database.transaction(async transaction => {
        const [knowledgeBase] = await transaction.select({ workspaceId: knowledgeBases.workspaceId })
          .from(knowledgeBases).where(eq(knowledgeBases.id, input.knowledgeBaseId)).limit(1);
        if (!knowledgeBase) throw new Error(`创建文档时找不到所属知识库：${input.knowledgeBaseId}`);
        const [row] = await transaction.insert(documents).values({
          id,
          workspaceId: knowledgeBase.workspaceId,
          knowledgeBaseId: input.knowledgeBaseId,
          title: input.title,
          sourceType: input.sourceType,
          sourceUrl: input.sourceUrl ?? null,
          mimeType: input.mimeType,
          rawContent: input.storageObjectId || input.parsedContent ? '' : input.content,
          parsedContent: input.parsedContent ?? '',
          folderPath: input.folderPath ?? '',
          storageObjectId: input.storageObjectId ?? null,
          sizeBytes: input.sizeBytes ?? Buffer.byteLength(input.content),
          chunkCount: 0,
          status: input.status ?? 'processing',
          createdAt: timestamp,
          updatedAt: timestamp,
        }).returning();
        if (!row) throw new Error(`INSERT RETURNING 未返回文档：${id}`);
        const data = await readPostgresDocumentSyncData(transaction, id);
        if (data) await appendPostgresSyncChange(transaction, {
          workspaceId: row.workspaceId,
          entityType: 'document',
          entityId: id,
          operation: 'upsert',
          updatedAt: row.updatedAt,
          data,
        });
        return mapDocument(row);
      });
    } catch (error) {
      throw new Error(`创建 PostgreSQL 文档并写入同步日志失败：${id}`, { cause: error });
    }
  }

  async findById(id: string): Promise<KnowledgeDocument | undefined> {
    try {
      const [row] = await this.database.select().from(documents).where(eq(documents.id, id)).limit(1);
      return row ? mapDocument(row) : undefined;
    } catch (error) {
      throw new Error(`读取 PostgreSQL 文档失败：${id}`, { cause: error });
    }
  }

  /** 上传重名检测在数据库内完成大小写折叠，避免把整库资料载入内存。 */
  async findByKnowledgeBaseAndTitle(knowledgeBaseId: string, title: string): Promise<KnowledgeDocument | undefined> {
    const normalizedTitle = title.trim().toLowerCase();
    if (!normalizedTitle) return undefined;
    try {
      const [row] = await this.database.select().from(documents).where(and(
        eq(documents.knowledgeBaseId, knowledgeBaseId),
        sql`lower(${documents.title}) = ${normalizedTitle}`,
      )).orderBy(desc(documents.createdAt), desc(documents.id)).limit(1);
      return row ? mapDocument(row) : undefined;
    } catch (error) {
      throw new Error(`按知识库和标题读取 PostgreSQL 重名资料失败：${knowledgeBaseId}/${title}`, { cause: error });
    }
  }

  async readContent(id: string): Promise<string | undefined> {
    try {
      const [row] = await this.database.select({ rawContent: documents.rawContent, parsedContent: documents.parsedContent })
        .from(documents).where(eq(documents.id, id)).limit(1);
      if (!row) return undefined;
      const content = row.parsedContent || row.rawContent;
      return content ? content : undefined;
    } catch (error) {
      throw new Error(`读取 PostgreSQL 文档正文失败：${id}`, { cause: error });
    }
  }

  async listByKnowledgeBase(knowledgeBaseId: string): Promise<KnowledgeDocument[]> {
    try {
      const rows = await this.database.select().from(documents).where(eq(documents.knowledgeBaseId, knowledgeBaseId)).orderBy(desc(documents.createdAt));
      return rows.map(mapDocument);
    } catch (error) {
      throw new Error(`读取 PostgreSQL 知识库文档列表失败：${knowledgeBaseId}`, { cause: error });
    }
  }

  async listPageByKnowledgeBase(knowledgeBaseId: string, input: { offset: number; limit: number; query?: string } & KnowledgeDocumentFilters): Promise<KnowledgeDocumentPage> {
    const offset = Math.max(0, Math.trunc(input.offset));
    const limit = Math.max(1, Math.min(100, Math.trunc(input.limit)));
    const query = input.query?.trim() ?? '';
    try {
      const conditions = [eq(documents.knowledgeBaseId, knowledgeBaseId)];
      if (query) conditions.push(sql`${documents.title} ILIKE ${escapeLikeQuery(query)} ESCAPE E'\\'` as typeof conditions[number]);
      if (input.category === 'web_note') conditions.push(sql`${documents.sourceType} IN ('url', 'note')` as typeof conditions[number]);
      if (input.category === 'image') conditions.push(sql`lower(${documents.mimeType}) LIKE 'image/%'` as typeof conditions[number]);
      if (input.category === 'media') conditions.push(sql`lower(${documents.mimeType}) LIKE 'audio/%' OR lower(${documents.mimeType}) LIKE 'video/%'` as typeof conditions[number]);
      if (input.category === 'document') conditions.push(sql`${documents.sourceType} NOT IN ('url', 'note') AND lower(${documents.mimeType}) NOT LIKE 'image/%' AND lower(${documents.mimeType}) NOT LIKE 'audio/%' AND lower(${documents.mimeType}) NOT LIKE 'video/%'` as typeof conditions[number]);
      if (input.folderPath) conditions.push(eq(documents.folderPath, input.folderPath));
      if (input.tag) conditions.push(sql`EXISTS (SELECT 1 FROM jsonb_array_elements_text(${documents.tagsJson}::jsonb) AS tag(value) WHERE tag.value = ${input.tag})` as typeof conditions[number]);
      const whereClause = and(...conditions);
      const hasFilters = Boolean(query || input.category || input.folderPath || input.tag);
      const [totalCountRow] = await this.database.select({ count: sql<number>`count(*)::int` }).from(documents)
        .where(eq(documents.knowledgeBaseId, knowledgeBaseId));
      const [matchingCountRow] = hasFilters
        ? await this.database.select({ count: sql<number>`count(*)::int` }).from(documents).where(whereClause)
        : [totalCountRow];
      const rows = await this.database.select().from(documents).where(whereClause)
        .orderBy(desc(documents.createdAt), desc(documents.id)).limit(limit).offset(offset);
      return {
        items: rows.map(mapDocument),
        total: Number(matchingCountRow?.count ?? 0),
        totalCount: Number(totalCountRow?.count ?? 0),
        offset,
        limit,
      };
    } catch (error) {
      throw new Error(`搜索 PostgreSQL 知识库文档失败：${knowledgeBaseId}`, { cause: error });
    }
  }

  async listProcessing(): Promise<KnowledgeDocument[]> {
    try {
      const rows = await this.database.select().from(documents).where(eq(documents.status, 'processing')).orderBy(asc(documents.createdAt));
      return rows.map(mapDocument);
    } catch (error) {
      throw new Error('读取 PostgreSQL 处理中资料失败', { cause: error });
    }
  }

  async update(id: string, values: UpdateDocumentRecord): Promise<void> {
    try {
      await this.database.update(documents).set({
        ...(values.status === undefined ? {} : { status: values.status }),
        ...(values.errorMessage === undefined ? {} : { errorMessage: values.errorMessage }),
        ...(values.chunkCount === undefined ? {} : { chunkCount: values.chunkCount }),
        ...(values.embeddingModel === undefined ? {} : { embeddingModel: values.embeddingModel }),
        ...(values.embeddingDimensions === undefined ? {} : { embeddingDimensions: values.embeddingDimensions }),
        ...(values.parserVersion === undefined ? {} : { parserVersion: values.parserVersion }),
        ...(values.chunkerVersion === undefined ? {} : { chunkerVersion: values.chunkerVersion }),
        ...(values.summary === undefined ? {} : { summary: values.summary }),
        ...(values.keywords === undefined ? {} : { keywordsJson: JSON.stringify(values.keywords) }),
        ...(values.folderPath === undefined ? {} : { folderPath: values.folderPath }),
        ...(values.tags === undefined ? {} : { tagsJson: JSON.stringify(values.tags) }),
        updatedAt: new Date().toISOString(),
      }).where(eq(documents.id, id));
    } catch (error) {
      throw new Error(`更新 PostgreSQL 文档状态失败：${id}`, { cause: error });
    }
  }

  async moveToKnowledgeBase(id: string, targetKnowledgeBaseId: string, expectedSourceKnowledgeBaseId?: string): Promise<KnowledgeDocument | undefined> {
    try {
      return await this.database.transaction(async transaction => {
        const [current] = await transaction.select().from(documents).where(eq(documents.id, id)).for('update');
        const [target] = await transaction.select({ id: knowledgeBases.id, workspaceId: knowledgeBases.workspaceId }).from(knowledgeBases)
          .where(eq(knowledgeBases.id, targetKnowledgeBaseId)).for('update');
        if (!current || !target || current.workspaceId !== target.workspaceId
          || (expectedSourceKnowledgeBaseId !== undefined && current.knowledgeBaseId !== expectedSourceKnowledgeBaseId)) return undefined;
        const timestamp = new Date().toISOString();
        await transaction.update(documents).set({ knowledgeBaseId: targetKnowledgeBaseId, updatedAt: timestamp }).where(eq(documents.id, id));
        await transaction.update(documentChunks).set({ knowledgeBaseId: targetKnowledgeBaseId }).where(eq(documentChunks.documentId, id));
        await transaction.update(chunkEmbeddings).set({ knowledgeBaseId: targetKnowledgeBaseId }).where(eq(chunkEmbeddings.documentId, id));
        await transaction.update(chunksFts).set({ knowledgeBaseId: targetKnowledgeBaseId }).where(sql`${chunksFts.chunkId} IN (
          SELECT ${documentChunks.id} FROM ${documentChunks} WHERE ${documentChunks.documentId} = ${id}
        )`);
        await transaction.update(storageObjects).set({ knowledgeBaseId: targetKnowledgeBaseId, updatedAt: timestamp }).where(eq(storageObjects.documentId, id));
        await transaction.update(documentImages).set({ knowledgeBaseId: targetKnowledgeBaseId }).where(eq(documentImages.documentId, id));
        await transaction.update(documentMindmaps).set({ knowledgeBaseId: targetKnowledgeBaseId }).where(eq(documentMindmaps.documentId, id));
        const [updated] = await transaction.select().from(documents).where(eq(documents.id, id));
        if (updated) {
          const data = await readPostgresDocumentSyncData(transaction, id);
          if (data) await appendPostgresSyncChange(transaction, { workspaceId: updated.workspaceId, entityType: 'document', entityId: id, operation: 'upsert', updatedAt: timestamp, data });
        }
        return updated ? mapDocument(updated) : undefined;
      });
    } catch (error) {
      throw new Error(`移动 PostgreSQL 文档失败：${id} -> ${targetKnowledgeBaseId}`, { cause: error });
    }
  }

  async delete(id: string): Promise<boolean> {
    try {
      return await this.database.transaction(async transaction => {
        const [document] = await transaction.select().from(documents).where(eq(documents.id, id)).for('update');
        if (!document) return false;
        await appendPostgresSyncChange(transaction, {
          workspaceId: document.workspaceId,
          entityType: 'document',
          entityId: id,
          operation: 'delete',
          updatedAt: new Date().toISOString(),
        });
        const [object] = await transaction.select({ id: storageObjects.id, providerId: storageObjects.providerId, objectKey: storageObjects.objectKey })
          .from(storageObjects).where(eq(storageObjects.documentId, id)).limit(1);
        if (object) {
          const timestamp = new Date().toISOString();
          await transaction.insert(storageCleanupTasks).values({
            id: randomUUID(), providerId: object.providerId, objectKey: object.objectKey,
            attempts: 0, nextAttemptAt: timestamp, createdAt: timestamp,
          });
          await transaction.delete(storageObjects).where(eq(storageObjects.id, object.id));
        }
        await transaction.delete(chunksFts).where(sql`${chunksFts.chunkId} IN (
          SELECT ${documentChunks.id} FROM ${documentChunks} WHERE ${documentChunks.documentId} = ${id}
        )`);
        const removed = await transaction.delete(documents).where(eq(documents.id, id)).returning({ id: documents.id });
        return removed.length === 1;
      });
    } catch (error) {
      throw new Error(`删除 PostgreSQL 文档并写入同步标记失败：${id}`, { cause: error });
    }
  }

  async listChunks(documentId: string): Promise<DocumentChunk[]> {
    try {
      const rows = await this.database.select().from(documentChunks).where(eq(documentChunks.documentId, documentId))
        .orderBy(asc(documentChunks.chunkIndex));
      return rows.map(mapChunk);
    } catch (error) {
      throw new Error(`读取 PostgreSQL 文档切片失败：${documentId}`, { cause: error });
    }
  }
}
