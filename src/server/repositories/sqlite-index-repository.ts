import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { DocumentChunk, KnowledgeDocumentFilters, RetrievedChunk } from '../../shared/contracts.ts';
import { sqliteDrizzle } from '../database/sqlite-drizzle.ts';
import { appendConfiguredSyncChangeInTransaction } from '../database/sqlite-sync-transactions.ts';
import { readDocumentSyncData } from '../database/sqlite-sync-snapshots.ts';
import {
  chunkEmbeddings,
  chunksFts,
  documents,
  documentChunks,
  knowledgeBases,
} from '../database/schema/sqlite.ts';
import type { IndexRepository, KnowledgeBaseIndexEntry, ReplaceDocumentIndexInput, ReplaceDocumentTextIndexInput, StoredEmbedding } from './index-repository.ts';

type SqliteTransaction = Parameters<Parameters<typeof sqliteDrizzle.transaction>[0]>[0];

function buildDocumentFilterConditions(filters?: KnowledgeDocumentFilters): SQL[] {
  const conditions: SQL[] = [];
  if (filters?.category === 'web_note') conditions.push(sql`${documents.sourceType} IN ('url', 'note')`);
  if (filters?.category === 'image') conditions.push(sql`lower(${documents.mimeType}) LIKE 'image/%'`);
  if (filters?.category === 'media') conditions.push(sql`lower(${documents.mimeType}) LIKE 'audio/%' OR lower(${documents.mimeType}) LIKE 'video/%'`);
  if (filters?.category === 'document') conditions.push(sql`${documents.sourceType} NOT IN ('url', 'note') AND lower(${documents.mimeType}) NOT LIKE 'image/%' AND lower(${documents.mimeType}) NOT LIKE 'audio/%' AND lower(${documents.mimeType}) NOT LIKE 'video/%'`);
  if (filters?.folderPath) conditions.push(eq(documents.folderPath, filters.folderPath));
  if (filters?.tag) conditions.push(sql`EXISTS (SELECT 1 FROM json_each(${documents.tagsJson}) AS tag WHERE tag.value = ${filters.tag})`);
  return conditions;
}

function vectorBlob(vector: number[], dimensions: number, documentId: string, chunkIndex: number): Buffer {
  if (vector.length !== dimensions || vector.some(value => !Number.isFinite(value))) {
    throw new Error(`文档向量数据无效：${documentId}，切片 ${chunkIndex + 1}，期望 ${dimensions} 维，收到 ${vector.length} 维`);
  }
  return Buffer.from(new Float32Array(vector).buffer);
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

async function removeDocumentIndex(transaction: SqliteTransaction, documentId: string): Promise<void> {
  const chunks = transaction.select({ id: documentChunks.id }).from(documentChunks).where(eq(documentChunks.documentId, documentId));
  await transaction.delete(chunksFts).where(inArray(chunksFts.chunkId, chunks));
  await transaction.delete(documentChunks).where(eq(documentChunks.documentId, documentId));
}

async function insertDocumentIndex(
  transaction: SqliteTransaction,
  input: {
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
  },
  timestamp: string,
): Promise<void> {
  if (input.chunks.length !== input.vectors.length) throw new Error(`文档索引数据长度不一致：${input.documentId}`);
  const [document] = await transaction.select({ id: documents.id }).from(documents).where(and(
    eq(documents.id, input.documentId), eq(documents.knowledgeBaseId, input.knowledgeBaseId),
  )).limit(1);
  if (!document) throw new Error(`文档不存在或不属于指定知识库：${input.documentId}`);
  await removeDocumentIndex(transaction, input.documentId);
  for (let chunkIndex = 0; chunkIndex < input.chunks.length; chunkIndex += 1) {
    const content = input.chunks[chunkIndex]!;
    const vector = input.vectors[chunkIndex]!;
    const chunkId = randomUUID();
    await transaction.insert(documentChunks).values({
      id: chunkId,
      documentId: input.documentId,
      knowledgeBaseId: input.knowledgeBaseId,
      chunkIndex,
      content,
      tokenEstimate: Math.ceil(content.length / 2),
      enabled: input.enabledChunks?.[chunkIndex] === false ? 0 : 1,
      createdAt: timestamp,
    });
    await transaction.insert(chunksFts).values({ chunkId, knowledgeBaseId: input.knowledgeBaseId, content });
    await transaction.insert(chunkEmbeddings).values({
      chunkId,
      documentId: input.documentId,
      knowledgeBaseId: input.knowledgeBaseId,
      embeddingKey: input.embeddingKey,
      dimensions: input.dimensions,
      vectorBlob: vectorBlob(vector, input.dimensions, input.documentId, chunkIndex),
      createdAt: timestamp,
    });
  }
  await transaction.update(documents).set({
    chunkCount: input.chunks.length,
    status: 'ready',
    errorMessage: null,
    embeddingModel: input.embeddingModel,
    embeddingDimensions: input.dimensions,
    ...(input.parserVersion === undefined ? {} : { parserVersion: input.parserVersion }),
    chunkerVersion: input.chunkerVersion,
    updatedAt: timestamp,
  }).where(eq(documents.id, input.documentId));
  if (input.recordSyncChange) {
    const data = readDocumentSyncData(input.documentId);
    const workspaceId = data?.workspaceId;
    if (data && typeof workspaceId === 'string') appendConfiguredSyncChangeInTransaction({
      workspaceId,
      entityType: 'document',
      entityId: input.documentId,
      operation: 'upsert',
      data,
      updatedAt: timestamp,
    });
  }
}

/** 使用 Drizzle 原子维护 SQLite 切片、全文索引和变长向量。 */
async function insertDocumentTextIndex(
  transaction: SqliteTransaction,
  input: ReplaceDocumentTextIndexInput,
  timestamp: string,
): Promise<void> {
  const [document] = await transaction.select({ id: documents.id }).from(documents).where(and(
    eq(documents.id, input.documentId), eq(documents.knowledgeBaseId, input.knowledgeBaseId),
  )).limit(1);
  if (!document) throw new Error(`文档不存在或不属于指定知识库：${input.documentId}`);
  await removeDocumentIndex(transaction, input.documentId);
  for (let chunkIndex = 0; chunkIndex < input.chunks.length; chunkIndex += 1) {
    const content = input.chunks[chunkIndex]!;
    if (!content.trim()) continue;
    const chunkId = randomUUID();
    await transaction.insert(documentChunks).values({
      id: chunkId,
      documentId: input.documentId,
      knowledgeBaseId: input.knowledgeBaseId,
      chunkIndex,
      content,
      tokenEstimate: Math.ceil(content.length / 2),
      enabled: input.enabledChunks?.[chunkIndex] === false ? 0 : 1,
      createdAt: timestamp,
    });
    await transaction.insert(chunksFts).values({ chunkId, knowledgeBaseId: input.knowledgeBaseId, content });
  }
  await transaction.update(documents).set({
    chunkCount: input.chunks.length,
    status: 'ready',
    errorMessage: null,
    embeddingModel: null,
    embeddingDimensions: null,
    ...(input.parserVersion === undefined ? {} : { parserVersion: input.parserVersion }),
    chunkerVersion: input.chunkerVersion,
    updatedAt: timestamp,
  }).where(eq(documents.id, input.documentId));
  if (input.recordSyncChange) {
    const data = readDocumentSyncData(input.documentId);
    const workspaceId = data?.workspaceId;
    if (data && typeof workspaceId === 'string') appendConfiguredSyncChangeInTransaction({
      workspaceId,
      entityType: 'document',
      entityId: input.documentId,
      operation: 'upsert',
      data,
      updatedAt: timestamp,
    });
  }
}

export class SqliteIndexRepository implements IndexRepository {
  async replaceDocumentTextIndex(input: ReplaceDocumentTextIndexInput): Promise<void> {
    const timestamp = input.updatedAt ?? new Date().toISOString();
    try {
      await sqliteDrizzle.transaction(async transaction => insertDocumentTextIndex(transaction, input, timestamp));
    } catch (error) {
      throw new Error(`替换 SQLite 文档纯文本索引失败：${input.documentId}`, { cause: error });
    }
  }
  /** 覆盖更新开始前清除旧切片，防止新向量生成失败时继续检索旧版本。 */
  async clearDocumentIndex(documentId: string): Promise<void> {
    try {
      await sqliteDrizzle.transaction(async transaction => {
        const [document] = await transaction.select({ id: documents.id }).from(documents)
          .where(eq(documents.id, documentId)).limit(1);
        if (!document) throw new Error(`清除索引时找不到文档：${documentId}`);
        await removeDocumentIndex(transaction, documentId);
        await transaction.update(documents).set({
          chunkCount: 0,
          status: 'processing',
          errorMessage: null,
          embeddingModel: null,
          embeddingDimensions: null,
          chunkerVersion: null,
          updatedAt: new Date().toISOString(),
        }).where(eq(documents.id, documentId));
      });
    } catch (error) {
      throw new Error(`清除 SQLite 文档旧索引失败：${documentId}`, { cause: error });
    }
  }

  async replaceDocumentIndex(input: ReplaceDocumentIndexInput): Promise<void> {
    const timestamp = input.updatedAt ?? new Date().toISOString();
    try {
      await sqliteDrizzle.transaction(transaction => insertDocumentIndex(transaction, input, timestamp));
    } catch (error) {
      throw new Error(`替换 SQLite 文档索引失败：${input.documentId}`, { cause: error });
    }
  }

  async replaceKnowledgeBaseIndex(knowledgeBaseId: string, entries: KnowledgeBaseIndexEntry[]): Promise<void> {
    const timestamp = new Date().toISOString();
    try {
      await sqliteDrizzle.transaction(async transaction => {
        const [knowledgeBase] = await transaction.select({ id: knowledgeBases.id }).from(knowledgeBases)
          .where(eq(knowledgeBases.id, knowledgeBaseId)).limit(1);
        if (!knowledgeBase) throw new Error(`知识库不存在：${knowledgeBaseId}`);
        const chunks = transaction.select({ id: documentChunks.id }).from(documentChunks)
          .where(eq(documentChunks.knowledgeBaseId, knowledgeBaseId));
        const existingChunks = await transaction.select({ documentId: documentChunks.documentId, chunkIndex: documentChunks.chunkIndex, enabled: documentChunks.enabled })
          .from(documentChunks).where(eq(documentChunks.knowledgeBaseId, knowledgeBaseId));
        const enabledByDocument = new Map<string, Map<number, boolean>>();
        for (const chunk of existingChunks) {
          const documentEnabled = enabledByDocument.get(chunk.documentId) ?? new Map<number, boolean>();
          documentEnabled.set(chunk.chunkIndex, chunk.enabled !== 0);
          enabledByDocument.set(chunk.documentId, documentEnabled);
        }
        await transaction.delete(chunksFts).where(inArray(chunksFts.chunkId, chunks));
        await transaction.delete(documentChunks).where(eq(documentChunks.knowledgeBaseId, knowledgeBaseId));
        const indexedDocumentIds = new Set<string>();
        for (const entry of entries) {
          if (indexedDocumentIds.has(entry.documentId)) throw new Error(`知识库重建索引包含重复文档：${entry.documentId}`);
          indexedDocumentIds.add(entry.documentId);
          const previousEnabled = enabledByDocument.get(entry.documentId);
          await insertDocumentIndex(transaction, {
            ...entry,
            knowledgeBaseId,
            enabledChunks: entry.enabledChunks ?? entry.chunks.map((_, chunkIndex) => previousEnabled?.get(chunkIndex) ?? true),
          }, timestamp);
        }
        const allDocuments = await transaction.select({ id: documents.id }).from(documents)
          .where(eq(documents.knowledgeBaseId, knowledgeBaseId));
        for (const document of allDocuments) {
          if (indexedDocumentIds.has(document.id)) continue;
          await transaction.update(documents).set({
            chunkCount: 0, status: 'ready', errorMessage: null, updatedAt: timestamp,
          }).where(eq(documents.id, document.id));
        }
      });
    } catch (error) {
      throw new Error(`重建 SQLite 知识库索引失败：${knowledgeBaseId}`, { cause: error });
    }
  }

  async listEmbeddings(knowledgeBaseId: string, embeddingKey: string): Promise<StoredEmbedding[]> {
    try {
      const rows = await sqliteDrizzle.select({
        chunkId: chunkEmbeddings.chunkId,
        embeddingKey: chunkEmbeddings.embeddingKey,
        dimensions: chunkEmbeddings.dimensions,
        vectorBlob: chunkEmbeddings.vectorBlob,
      }).from(chunkEmbeddings).innerJoin(documentChunks, eq(documentChunks.id, chunkEmbeddings.chunkId)).where(and(
        eq(chunkEmbeddings.knowledgeBaseId, knowledgeBaseId), eq(chunkEmbeddings.embeddingKey, embeddingKey),
        eq(documentChunks.enabled, 1),
      ));
      return rows.map(row => {
        if (row.vectorBlob.byteLength !== row.dimensions * Float32Array.BYTES_PER_ELEMENT) {
          throw new Error(`SQLite 向量字节长度与维度不匹配：${row.chunkId}`);
        }
        const bytes = Uint8Array.from(row.vectorBlob);
        return {
          chunkId: row.chunkId,
          embeddingKey: row.embeddingKey,
          dimensions: row.dimensions,
          vector: new Float32Array(bytes.buffer),
        };
      });
    } catch (error) {
      throw new Error(`读取 SQLite 知识库向量失败：${knowledgeBaseId}`, { cause: error });
    }
  }

  async searchChunksFts(knowledgeBaseId: string, query: string, limit: number, offset = 0, filters?: KnowledgeDocumentFilters): Promise<Array<{ chunkId: string; score: number }>> {
    const normalizedQuery = query.trim();
    if (!normalizedQuery) return [];
    const boundedLimit = Math.max(1, Math.min(Math.trunc(limit), 1000));
    try {
      return await sqliteDrizzle.select({
        chunkId: chunksFts.chunkId,
        rank: sql<number>`bm25(chunks_fts)`,
      }).from(chunksFts).innerJoin(documentChunks, eq(documentChunks.id, chunksFts.chunkId))
        .innerJoin(documents, eq(documents.id, documentChunks.documentId)).where(and(
        sql`chunks_fts MATCH ${normalizedQuery}`,
        eq(chunksFts.knowledgeBaseId, knowledgeBaseId),
        eq(documentChunks.enabled, 1),
        ...buildDocumentFilterConditions(filters),
      )).orderBy(asc(sql`bm25(chunks_fts)`)).limit(boundedLimit).offset(Math.max(0, Math.trunc(offset))).then(rows => rows.map(row => ({
        chunkId: row.chunkId,
        // SQLite bm25() 返回负数且越小越相关（如 -0.36、-8.2），映射到 (0, 1] 与向量分数量纲对齐。
        score: row.rank < 0 ? (-row.rank) / (1 - row.rank) : 0,
      })));
    } catch (error) {
      throw new Error(`执行 SQLite 全文检索失败：${knowledgeBaseId}`, { cause: error });
    }
  }

  async countChunksFts(knowledgeBaseId: string, query: string, filters?: KnowledgeDocumentFilters): Promise<number> {
    const normalizedQuery = query.trim();
    if (!normalizedQuery) return 0;
    try {
      const [row] = await sqliteDrizzle.select({ count: sql<number>`count(*)` }).from(chunksFts)
        .innerJoin(documentChunks, eq(documentChunks.id, chunksFts.chunkId))
        .innerJoin(documents, eq(documents.id, documentChunks.documentId)).where(and(
        sql`chunks_fts MATCH ${normalizedQuery}`,
        eq(chunksFts.knowledgeBaseId, knowledgeBaseId),
        eq(documentChunks.enabled, 1),
        ...buildDocumentFilterConditions(filters),
      ));
      return Number(row?.count ?? 0);
    } catch (error) {
      throw new Error(`统计 SQLite 全文检索结果失败：${knowledgeBaseId}`, { cause: error });
    }
  }

  async listKnowledgeBaseChunks(knowledgeBaseId: string, filters?: KnowledgeDocumentFilters, includeDisabled = false): Promise<Array<DocumentChunk & { documentTitle: string }>> {
    try {
      const rows = await sqliteDrizzle.select({ chunk: documentChunks, documentTitle: documents.title })
        .from(documentChunks).innerJoin(documents, eq(documents.id, documentChunks.documentId))
        .where(and(
          eq(documentChunks.knowledgeBaseId, knowledgeBaseId),
          ...(includeDisabled ? [] : [eq(documentChunks.enabled, 1)]),
          ...buildDocumentFilterConditions(filters),
        ))
        .orderBy(asc(documentChunks.documentId), asc(documentChunks.chunkIndex));
      return rows.map(row => ({ ...mapChunk(row.chunk), documentTitle: row.documentTitle }));
    } catch (error) {
      throw new Error(`读取 SQLite 知识库全部切片失败：${knowledgeBaseId}`, { cause: error });
    }
  }

  async getChunksByIds(ids: string[]): Promise<Array<RetrievedChunk & { documentTitle: string }>> {
    if (ids.length === 0) return [];
    try {
      const rows = await sqliteDrizzle.select({ chunk: documentChunks, documentTitle: documents.title })
        .from(documentChunks).innerJoin(documents, eq(documents.id, documentChunks.documentId))
        .where(and(inArray(documentChunks.id, ids), eq(documentChunks.enabled, 1)));
      return rows.map(row => ({
        chunkId: row.chunk.id,
        documentId: row.chunk.documentId,
        documentTitle: row.documentTitle,
        knowledgeBaseId: row.chunk.knowledgeBaseId,
        chunkIndex: row.chunk.chunkIndex,
        content: row.chunk.content,
        finalScore: 0,
      }));
    } catch (error) {
      throw new Error('按标识读取 SQLite 检索切片失败', { cause: error });
    }
  }

  async setChunkEnabled(documentId: string, chunkId: string, enabled: boolean, options: { recordSyncChange?: boolean } = {}): Promise<DocumentChunk | undefined> {
    try {
      return await sqliteDrizzle.transaction(async transaction => {
        const [chunk] = await transaction.select().from(documentChunks).where(and(
          eq(documentChunks.id, chunkId), eq(documentChunks.documentId, documentId),
        )).limit(1);
        if (!chunk) return undefined;
        await transaction.update(documentChunks).set({ enabled: enabled ? 1 : 0 }).where(eq(documentChunks.id, chunkId));
        const updatedAt = new Date().toISOString();
        await transaction.update(documents).set({ updatedAt }).where(eq(documents.id, documentId));
        if (options.recordSyncChange !== false) {
          const [document] = await transaction.select({ workspaceId: documents.workspaceId }).from(documents)
            .where(eq(documents.id, documentId)).limit(1);
          const data = readDocumentSyncData(documentId, { includeEnabledChunks: true });
          if (document && data) appendConfiguredSyncChangeInTransaction({
            workspaceId: document.workspaceId,
            entityType: 'document',
            entityId: documentId,
            operation: 'upsert',
            data,
            updatedAt,
          });
        }
        return { ...mapChunk(chunk), enabled };
      });
    } catch (error) {
      throw new Error(`更新 SQLite 文档切片启用状态失败：${documentId}/${chunkId}`, { cause: error });
    }
  }
}
