import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { DocumentChunk, KnowledgeDocument, KnowledgeDocumentPage, SyncJsonValue } from '../../shared/contracts.ts';
import { appendConfiguredSyncChangeInTransaction } from '../database/sqlite-sync-transactions.ts';
import { readDocumentSyncData } from '../database/sqlite-sync-snapshots.ts';
import { sqliteDrizzle } from '../database/sqlite-drizzle.ts';
import {
  chunksFts,
  documents,
  documentChunks,
  knowledgeBases,
  storageCleanupTasks,
  storageObjects,
} from '../database/schema/sqlite.ts';
import type { CreateDocumentRecord, DocumentRepository, UpdateDocumentRecord } from './document-repository.ts';

type DocumentRow = typeof documents.$inferSelect;

function mapDocument(row: DocumentRow): KnowledgeDocument {
  return {
    id: row.id,
    knowledgeBaseId: row.knowledgeBaseId,
    title: row.title,
    sourceType: row.sourceType as KnowledgeDocument['sourceType'],
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    chunkCount: row.chunkCount,
    status: row.status as KnowledgeDocument['status'],
    ...(row.errorMessage ? { errorMessage: row.errorMessage } : {}),
    ...(row.embeddingModel ? { embeddingModel: row.embeddingModel } : {}),
    ...(row.embeddingDimensions === null ? {} : { embeddingDimensions: row.embeddingDimensions }),
    ...(row.parserVersion ? { parserVersion: row.parserVersion } : {}),
    ...(row.chunkerVersion ? { chunkerVersion: row.chunkerVersion } : {}),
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
          mimeType: input.mimeType,
          rawContent: input.storageObjectId || input.parsedContent ? '' : input.content,
          parsedContent: input.parsedContent ?? '',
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

  async readContent(id: string): Promise<string | undefined> {
    try {
      const [row] = await sqliteDrizzle.select({ rawContent: documents.rawContent, parsedContent: documents.parsedContent })
        .from(documents).where(eq(documents.id, id)).limit(1);
      return row ? row.parsedContent || row.rawContent : undefined;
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

  async listPageByKnowledgeBase(knowledgeBaseId: string, input: { offset: number; limit: number; query?: string }): Promise<KnowledgeDocumentPage> {
    const { offset, limit } = boundedPage(input);
    const query = input.query?.trim() ?? '';
    try {
      const whereClause = query
        ? and(eq(documents.knowledgeBaseId, knowledgeBaseId), sql`${documents.title} LIKE ${escapeLikeQuery(query)} ESCAPE '\\'`)
        : eq(documents.knowledgeBaseId, knowledgeBaseId);
      const [totalRow] = await sqliteDrizzle.select({ count: sql<number>`count(*)` }).from(documents)
        .where(eq(documents.knowledgeBaseId, knowledgeBaseId));
      const [matchingRow] = query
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
        updatedAt: new Date().toISOString(),
      }).where(eq(documents.id, id));
    } catch (error) {
      throw new Error(`更新 SQLite 文档状态失败：${id}`, { cause: error });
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
