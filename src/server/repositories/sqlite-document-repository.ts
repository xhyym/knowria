import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { DocumentChunk, KnowledgeDocument, KnowledgeDocumentFilters, KnowledgeDocumentPage, SyncJsonValue } from '../../shared/contracts.ts';
import { appendConfiguredSyncChangeInTransaction } from '../database/sqlite-sync-transactions.ts';
import { readDocumentSyncData } from '../database/sqlite-sync-snapshots.ts';
import { sqliteDrizzle } from '../database/sqlite-drizzle.ts';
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
} from '../database/schema/sqlite.ts';
import type { CreateDocumentRecord, DocumentRepository, UpdateDocumentRecord } from './document-repository.ts';

type DocumentRow = typeof documents.$inferSelect;

function parseTags(value: string, documentId: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed) || parsed.some(tag => typeof tag !== 'string')) throw new Error('标签数据不是字符串数组');
    return parsed;
  } catch (error) {
    throw new Error(`解析 SQLite 文档标签失败：${documentId}`, { cause: error });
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

function readSyncData(id: string): Record<string, SyncJsonValue> | undefined {
  return readDocumentSyncData(id);
}

function boundedPage(input: { offset: number; limit: number }): { offset: number; limit: number } {
  return { offset: Math.max(0, Math.trunc(input.offset)), limit: Math.max(1, Math.min(100, Math.trunc(input.limit))) };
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

/** 使用 Drizzle 管理 SQLite 文档及原件清理队列，并保留同步删除标记。 */
export class SqliteDocumentRepository implements DocumentRepository {
  async create(input: CreateDocumentRecord): Promise<KnowledgeDocument> {
    const id = input.id ?? randomUUID();
    const timestamp = new Date().toISOString();
    try {
      const row = await sqliteDrizzle.transaction(async transaction => {
        const [knowledgeBase] = await transaction.select({ workspaceId: knowledgeBases.workspaceId })
          .from(knowledgeBases).where(eq(knowledgeBases.id, input.knowledgeBaseId)).limit(1);
        if (!knowledgeBase) throw new Error(`创建文档时找不到所属知识库：${input.knowledgeBaseId}`);
        const [created] = await transaction.insert(documents).values({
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
        if (!created) throw new Error(`INSERT RETURNING 未返回文档：${id}`);
        const data = readSyncData(id);
        if (data) appendConfiguredSyncChangeInTransaction({
          workspaceId: created.workspaceId,
          entityType: 'document',
          entityId: id,
          operation: 'upsert',
          updatedAt: created.updatedAt,
          data,
        });
        return created;
      });
      return mapDocument(row);
    } catch (error) {
      throw new Error(`创建 SQLite 文档并写入同步日志失败：${id}`, { cause: error });
    }
  }

  async findById(id: string): Promise<KnowledgeDocument | undefined> {
    try {
      const [row] = await sqliteDrizzle.select().from(documents).where(eq(documents.id, id)).limit(1);
      return row ? mapDocument(row) : undefined;
    } catch (error) {
      throw new Error(`读取 SQLite 文档失败：${id}`, { cause: error });
    }
  }

  /** 上传重名检测在数据库内完成大小写折叠，避免把整库资料载入内存。 */
  async findByKnowledgeBaseAndTitle(knowledgeBaseId: string, title: string): Promise<KnowledgeDocument | undefined> {
    const normalizedTitle = title.trim().toLowerCase();
    if (!normalizedTitle) return undefined;
    try {
      const [row] = await sqliteDrizzle.select().from(documents).where(and(
        eq(documents.knowledgeBaseId, knowledgeBaseId),
        sql`lower(${documents.title}) = ${normalizedTitle}`,
      )).orderBy(desc(documents.createdAt), desc(documents.id)).limit(1);
      return row ? mapDocument(row) : undefined;
    } catch (error) {
      throw new Error(`按知识库和标题读取 SQLite 重名资料失败：${knowledgeBaseId}/${title}`, { cause: error });
    }
  }

  async readContent(id: string): Promise<string | undefined> {
    try {
      const [row] = await sqliteDrizzle.select({ rawContent: documents.rawContent, parsedContent: documents.parsedContent })
        .from(documents).where(eq(documents.id, id)).limit(1);
      if (!row) return undefined;
      const content = row.parsedContent || row.rawContent;
      return content ? content : undefined;
    } catch (error) {
      throw new Error(`读取 SQLite 文档正文失败：${id}`, { cause: error });
    }
  }

  async listByKnowledgeBase(knowledgeBaseId: string): Promise<KnowledgeDocument[]> {
    try {
      const rows = await sqliteDrizzle.select().from(documents).where(eq(documents.knowledgeBaseId, knowledgeBaseId)).orderBy(desc(documents.createdAt));
      return rows.map(mapDocument);
    } catch (error) {
      throw new Error(`读取 SQLite 知识库文档列表失败：${knowledgeBaseId}`, { cause: error });
    }
  }

  async listPageByKnowledgeBase(knowledgeBaseId: string, input: { offset: number; limit: number; query?: string } & KnowledgeDocumentFilters): Promise<KnowledgeDocumentPage> {
    const { offset, limit } = boundedPage(input);
    const query = input.query?.trim() ?? '';
    try {
      const conditions = [eq(documents.knowledgeBaseId, knowledgeBaseId)];
      if (query) conditions.push(sql`${documents.title} LIKE ${escapeLikeQuery(query)} ESCAPE '\\'`);
      if (input.category === 'web_note') conditions.push(sql`${documents.sourceType} IN ('url', 'note')`);
      if (input.category === 'image') conditions.push(sql`lower(${documents.mimeType}) LIKE 'image/%'`);
      if (input.category === 'media') conditions.push(sql`lower(${documents.mimeType}) LIKE 'audio/%' OR lower(${documents.mimeType}) LIKE 'video/%'`);
      if (input.category === 'document') conditions.push(sql`${documents.sourceType} NOT IN ('url', 'note') AND lower(${documents.mimeType}) NOT LIKE 'image/%' AND lower(${documents.mimeType}) NOT LIKE 'audio/%' AND lower(${documents.mimeType}) NOT LIKE 'video/%'`);
      if (input.folderPath) conditions.push(eq(documents.folderPath, input.folderPath));
      if (input.tag) conditions.push(sql`EXISTS (SELECT 1 FROM json_each(${documents.tagsJson}) AS tag WHERE tag.value = ${input.tag})`);
      const whereClause = and(...conditions);
      const hasFilters = Boolean(query || input.category || input.folderPath || input.tag);
      const [totalRow] = await sqliteDrizzle.select({ count: sql<number>`count(*)` }).from(documents)
        .where(eq(documents.knowledgeBaseId, knowledgeBaseId));
      const [matchingRow] = hasFilters
        ? await sqliteDrizzle.select({ count: sql<number>`count(*)` }).from(documents).where(whereClause)
        : [totalRow];
      const rows = await sqliteDrizzle.select().from(documents).where(whereClause)
        .orderBy(desc(documents.createdAt), desc(documents.id)).limit(limit).offset(offset);
      return {
        items: rows.map(mapDocument),
        total: Number(matchingRow?.count ?? 0),
        totalCount: Number(totalRow?.count ?? 0),
        offset,
        limit,
      };
    } catch (error) {
      throw new Error(`搜索 SQLite 知识库文档失败：${knowledgeBaseId}`, { cause: error });
    }
  }

  async listProcessing(): Promise<KnowledgeDocument[]> {
    try {
      const rows = await sqliteDrizzle.select().from(documents).where(eq(documents.status, 'processing')).orderBy(asc(documents.createdAt));
      return rows.map(mapDocument);
    } catch (error) {
      throw new Error('读取 SQLite 处理中资料失败', { cause: error });
    }
  }

  async update(id: string, values: UpdateDocumentRecord): Promise<void> {
    try {
      await sqliteDrizzle.update(documents).set({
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
      throw new Error(`更新 SQLite 文档状态失败：${id}`, { cause: error });
    }
  }

  async moveToKnowledgeBase(id: string, targetKnowledgeBaseId: string, expectedSourceKnowledgeBaseId?: string): Promise<KnowledgeDocument | undefined> {
    try {
      const row = await sqliteDrizzle.transaction(async transaction => {
        const [current] = await transaction.select().from(documents).where(eq(documents.id, id)).limit(1);
        const [target] = await transaction.select({ id: knowledgeBases.id, workspaceId: knowledgeBases.workspaceId }).from(knowledgeBases)
          .where(eq(knowledgeBases.id, targetKnowledgeBaseId)).limit(1);
        if (!current || !target || current.workspaceId !== target.workspaceId
          || (expectedSourceKnowledgeBaseId !== undefined && current.knowledgeBaseId !== expectedSourceKnowledgeBaseId)) return undefined;
        const timestamp = new Date().toISOString();
        await transaction.update(documents).set({ knowledgeBaseId: targetKnowledgeBaseId, updatedAt: timestamp }).where(eq(documents.id, id));
        await transaction.update(documentChunks).set({ knowledgeBaseId: targetKnowledgeBaseId }).where(eq(documentChunks.documentId, id));
        await transaction.update(chunkEmbeddings).set({ knowledgeBaseId: targetKnowledgeBaseId }).where(eq(chunkEmbeddings.documentId, id));
        await transaction.update(chunksFts).set({ knowledgeBaseId: targetKnowledgeBaseId }).where(inArray(
          chunksFts.chunkId,
          transaction.select({ id: documentChunks.id }).from(documentChunks).where(eq(documentChunks.documentId, id)),
        ));
        await transaction.update(storageObjects).set({ knowledgeBaseId: targetKnowledgeBaseId, updatedAt: timestamp }).where(eq(storageObjects.documentId, id));
        await transaction.update(documentImages).set({ knowledgeBaseId: targetKnowledgeBaseId }).where(eq(documentImages.documentId, id));
        await transaction.update(documentMindmaps).set({ knowledgeBaseId: targetKnowledgeBaseId }).where(eq(documentMindmaps.documentId, id));
        const [updated] = await transaction.select().from(documents).where(eq(documents.id, id)).limit(1);
        if (updated) {
          const data = readSyncData(id);
          if (data) appendConfiguredSyncChangeInTransaction({ workspaceId: updated.workspaceId, entityType: 'document', entityId: id, operation: 'upsert', updatedAt: timestamp, data });
        }
        return updated;
      });
      return row ? mapDocument(row) : undefined;
    } catch (error) {
      throw new Error(`移动 SQLite 文档失败：${id} -> ${targetKnowledgeBaseId}`, { cause: error });
    }
  }

  async delete(id: string): Promise<boolean> {
    try {
      return await sqliteDrizzle.transaction(async transaction => {
        const [document] = await transaction.select().from(documents).where(eq(documents.id, id)).limit(1);
        if (!document) return false;
        appendConfiguredSyncChangeInTransaction({
          workspaceId: document.workspaceId,
          entityType: 'document',
          entityId: id,
          operation: 'delete',
          updatedAt: new Date().toISOString(),
        });
        const [object] = await transaction.select({
          id: storageObjects.id,
          providerId: storageObjects.providerId,
          objectKey: storageObjects.objectKey,
        }).from(storageObjects).where(eq(storageObjects.documentId, id)).limit(1);
        if (object) {
          const timestamp = new Date().toISOString();
          await transaction.insert(storageCleanupTasks).values({
            id: randomUUID(), providerId: object.providerId, objectKey: object.objectKey,
            attempts: 0, nextAttemptAt: timestamp, createdAt: timestamp,
          });
          await transaction.delete(storageObjects).where(eq(storageObjects.id, object.id));
        }
        const chunks = transaction.select({ id: documentChunks.id }).from(documentChunks).where(eq(documentChunks.documentId, id));
        await transaction.delete(chunksFts).where(inArray(chunksFts.chunkId, chunks));
        const removed = await transaction.delete(documents).where(eq(documents.id, id)).returning({ id: documents.id });
        return removed.length === 1;
      });
    } catch (error) {
      throw new Error(`删除 SQLite 文档并写入同步标记失败：${id}`, { cause: error });
    }
  }

  async listChunks(documentId: string): Promise<DocumentChunk[]> {
    try {
      const rows = await sqliteDrizzle.select().from(documentChunks).where(eq(documentChunks.documentId, documentId))
        .orderBy(asc(documentChunks.chunkIndex));
      return rows.map(mapChunk);
    } catch (error) {
      throw new Error(`读取 SQLite 文档切片失败：${documentId}`, { cause: error });
    }
  }
}
