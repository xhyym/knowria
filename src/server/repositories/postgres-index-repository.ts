import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { PostgresDrizzleDatabase } from '../database/postgres-drizzle.ts';
import {
  chunkEmbeddings,
  chunksFts,
  documents,
  documentChunks,
  knowledgeBases,
} from '../database/schema/postgres.ts';
import type { DocumentChunk, KnowledgeDocumentFilters, RetrievedChunk } from '../../shared/contracts.ts';
import type {
  IndexRepository,
  KnowledgeBaseIndexEntry,
  ReplaceDocumentIndexInput,
  ReplaceDocumentTextIndexInput,
  StoredEmbedding,
} from './index-repository.ts';
import { readPostgresDocumentSyncData } from './postgres-document-repository.ts';
import { appendPostgresSyncChange } from './postgres-sync-change.ts';

type PostgresTransaction = Parameters<Parameters<PostgresDrizzleDatabase['transaction']>[0]>[0];

function buildDocumentFilterConditions(filters?: KnowledgeDocumentFilters): SQL[] {
  const conditions: SQL[] = [];
  if (filters?.category === 'web_note') conditions.push(sql`${documents.sourceType} IN ('url', 'note')`);
  if (filters?.category === 'image') conditions.push(sql`lower(${documents.mimeType}) LIKE 'image/%'`);
  if (filters?.category === 'media') conditions.push(sql`lower(${documents.mimeType}) LIKE 'audio/%' OR lower(${documents.mimeType}) LIKE 'video/%'`);
  if (filters?.category === 'document') conditions.push(sql`${documents.sourceType} NOT IN ('url', 'note') AND lower(${documents.mimeType}) NOT LIKE 'image/%' AND lower(${documents.mimeType}) NOT LIKE 'audio/%' AND lower(${documents.mimeType}) NOT LIKE 'video/%'`);
  if (filters?.folderPath) conditions.push(eq(documents.folderPath, filters.folderPath));
  if (filters?.tag) conditions.push(sql`EXISTS (SELECT 1 FROM jsonb_array_elements_text(${documents.tagsJson}::jsonb) AS tag(value) WHERE tag.value = ${filters.tag})`);
  return conditions;
}

function createVectorBlob(vector: number[], dimensions: number, documentId: string, chunkIndex: number): Buffer {
  if (vector.length !== dimensions || vector.some(value => !Number.isFinite(value))) {
    throw new Error(`文档向量数据无效：${documentId}，切片 ${chunkIndex + 1}，期望 ${dimensions} 维，收到 ${vector.length} 维`);
  }
  return Buffer.from(new Float32Array(vector).buffer);
}

async function removeDocumentIndex(transaction: PostgresTransaction, documentId: string): Promise<void> {
  await transaction.delete(chunksFts).where(inArray(chunksFts.chunkId,
    transaction.select({ id: documentChunks.id }).from(documentChunks).where(eq(documentChunks.documentId, documentId))));
  await transaction.delete(documentChunks).where(eq(documentChunks.documentId, documentId));
}

async function insertDocumentIndex(
  transaction: PostgresTransaction,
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
  )).for('update');
  if (!document) throw new Error(`文档不存在或不属于指定知识库：${input.documentId}`);
  await removeDocumentIndex(transaction, input.documentId);
  for (let chunkIndex = 0; chunkIndex < input.chunks.length; chunkIndex += 1) {
    const content = input.chunks[chunkIndex]!;
    const vector = input.vectors[chunkIndex]!;
    const chunkId = randomUUID();
    const tokenEstimate = Math.ceil(content.length / 2);
    await transaction.insert(documentChunks).values({
      id: chunkId,
      documentId: input.documentId,
      knowledgeBaseId: input.knowledgeBaseId,
      chunkIndex,
      content,
      tokenEstimate,
      enabled: input.enabledChunks?.[chunkIndex] === false ? 0 : 1,
      createdAt: timestamp,
    });
    await transaction.insert(chunksFts).values({
      chunkId,
      knowledgeBaseId: input.knowledgeBaseId,
      content,
      searchVector: sql`to_tsvector('simple', ${content})`,
    });
    await transaction.insert(chunkEmbeddings).values({
      chunkId,
      documentId: input.documentId,
      knowledgeBaseId: input.knowledgeBaseId,
      embeddingKey: input.embeddingKey,
      dimensions: input.dimensions,
      vectorBlob: createVectorBlob(vector, input.dimensions, input.documentId, chunkIndex),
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
    const data = await readPostgresDocumentSyncData(transaction, input.documentId);
    if (data && typeof data.workspaceId === 'string') await appendPostgresSyncChange(transaction, {
      workspaceId: data.workspaceId,
      entityType: 'document',
      entityId: input.documentId,
      operation: 'upsert',
      data,
      updatedAt: timestamp,
    });
  }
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

/** 使用 PostgreSQL + Drizzle 原子维护切片、全文索引和变长向量。 */
async function insertDocumentTextIndex(
  transaction: PostgresTransaction,
  input: ReplaceDocumentTextIndexInput,
  timestamp: string,
): Promise<void> {
  const [document] = await transaction.select({ id: documents.id }).from(documents).where(and(
    eq(documents.id, input.documentId), eq(documents.knowledgeBaseId, input.knowledgeBaseId),
  )).for('update');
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
    await transaction.insert(chunksFts).values({
      chunkId,
      knowledgeBaseId: input.knowledgeBaseId,
      content,
      searchVector: sql`to_tsvector('simple', ${content})`,
    });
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
    const data = await readPostgresDocumentSyncData(transaction, input.documentId);
    if (data && typeof data.workspaceId === 'string') await appendPostgresSyncChange(transaction, {
      workspaceId: data.workspaceId,
      entityType: 'document',
      entityId: input.documentId,
      operation: 'upsert',
      data,
      updatedAt: timestamp,
    });
  }
}

export class PostgresIndexRepository implements IndexRepository {
  async replaceDocumentTextIndex(input: ReplaceDocumentTextIndexInput): Promise<void> {
    const timestamp = input.updatedAt ?? new Date().toISOString();
    try {
      await this.database.transaction(transaction => insertDocumentTextIndex(transaction, input, timestamp));
    } catch (error) {
      throw new Error(`替换 PostgreSQL 文档纯文本索引失败：${input.documentId}`, { cause: error });
    }
  }
  constructor(private readonly database: PostgresDrizzleDatabase) {}

  /** 覆盖更新开始前清除旧切片，防止新向量生成失败时继续检索旧版本。 */
  async clearDocumentIndex(documentId: string): Promise<void> {
    try {
      await this.database.transaction(async transaction => {
        const [document] = await transaction.select({ id: documents.id }).from(documents)
          .where(eq(documents.id, documentId)).for('update');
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
      throw new Error(`清除 PostgreSQL 文档旧索引失败：${documentId}`, { cause: error });
    }
  }

  async replaceDocumentIndex(input: ReplaceDocumentIndexInput): Promise<void> {
    const timestamp = input.updatedAt ?? new Date().toISOString();
    try {
      await this.database.transaction(transaction => insertDocumentIndex(transaction, input, timestamp));
    } catch (error) {
      throw new Error(`替换 PostgreSQL 文档索引失败：${input.documentId}`, { cause: error });
    }
  }

  async replaceKnowledgeBaseIndex(knowledgeBaseId: string, entries: KnowledgeBaseIndexEntry[]): Promise<void> {
    const timestamp = new Date().toISOString();
    try {
      await this.database.transaction(async transaction => {
        const [knowledgeBase] = await transaction.select({ id: knowledgeBases.id }).from(knowledgeBases)
          .where(eq(knowledgeBases.id, knowledgeBaseId)).for('update');
        if (!knowledgeBase) throw new Error(`知识库不存在：${knowledgeBaseId}`);
        const currentChunks = transaction.select({ id: documentChunks.id }).from(documentChunks)
          .where(eq(documentChunks.knowledgeBaseId, knowledgeBaseId));
        const existingChunks = await transaction.select({ documentId: documentChunks.documentId, chunkIndex: documentChunks.chunkIndex, enabled: documentChunks.enabled })
          .from(documentChunks).where(eq(documentChunks.knowledgeBaseId, knowledgeBaseId));
        const enabledByDocument = new Map<string, Map<number, boolean>>();
        for (const chunk of existingChunks) {
          const documentEnabled = enabledByDocument.get(chunk.documentId) ?? new Map<number, boolean>();
          documentEnabled.set(chunk.chunkIndex, chunk.enabled !== 0);
          enabledByDocument.set(chunk.documentId, documentEnabled);
        }
        await transaction.delete(chunksFts).where(inArray(chunksFts.chunkId, currentChunks));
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
            chunkCount: 0,
            status: 'ready',
            errorMessage: null,
            updatedAt: timestamp,
          }).where(eq(documents.id, document.id));
        }
      });
    } catch (error) {
      throw new Error(`重建 PostgreSQL 知识库索引失败：${knowledgeBaseId}`, { cause: error });
    }
  }

  async listEmbeddings(knowledgeBaseId: string, embeddingKey: string): Promise<StoredEmbedding[]> {
    try {
      const rows = await this.database.select({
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
          throw new Error(`PostgreSQL 向量字节长度与维度不匹配：${row.chunkId}`);
        }
        const copy = Uint8Array.from(row.vectorBlob);
        return {
          chunkId: row.chunkId,
          embeddingKey: row.embeddingKey,
          dimensions: row.dimensions,
          vector: new Float32Array(copy.buffer),
        };
      });
    } catch (error) {
      throw new Error(`读取 PostgreSQL 知识库向量失败：${knowledgeBaseId}`, { cause: error });
    }
  }

  async searchChunksFts(knowledgeBaseId: string, query: string, limit: number, offset = 0, filters?: KnowledgeDocumentFilters): Promise<Array<{ chunkId: string; score: number }>> {
    const normalizedQuery = query.trim();
    if (!normalizedQuery) return [];
    const boundedLimit = Math.max(1, Math.min(Math.trunc(limit), 1000));
    try {
      return await this.database.select({
        chunkId: chunksFts.chunkId,
        score: sql<number>`ts_rank_cd(${chunksFts.searchVector}, websearch_to_tsquery('simple', ${normalizedQuery}))`,
      }).from(chunksFts).innerJoin(documentChunks, eq(documentChunks.id, chunksFts.chunkId))
        .innerJoin(documents, eq(documents.id, documentChunks.documentId)).where(and(
        eq(chunksFts.knowledgeBaseId, knowledgeBaseId),
        eq(documentChunks.enabled, 1),
        sql`${chunksFts.searchVector} @@ websearch_to_tsquery('simple', ${normalizedQuery})`,
        ...buildDocumentFilterConditions(filters),
      )).orderBy(desc(sql`ts_rank_cd(${chunksFts.searchVector}, websearch_to_tsquery('simple', ${normalizedQuery}))`))
        .limit(boundedLimit).offset(Math.max(0, Math.trunc(offset)));
    } catch (error) {
      throw new Error(`执行 PostgreSQL 全文检索失败：${knowledgeBaseId}`, { cause: error });
    }
  }

  async countChunksFts(knowledgeBaseId: string, query: string, filters?: KnowledgeDocumentFilters): Promise<number> {
    const normalizedQuery = query.trim();
    if (!normalizedQuery) return 0;
    try {
      const [row] = await this.database.select({ count: sql<number>`count(*)::int` }).from(chunksFts)
        .innerJoin(documentChunks, eq(documentChunks.id, chunksFts.chunkId))
        .innerJoin(documents, eq(documents.id, documentChunks.documentId)).where(and(
        eq(chunksFts.knowledgeBaseId, knowledgeBaseId),
        eq(documentChunks.enabled, 1),
        sql`${chunksFts.searchVector} @@ websearch_to_tsquery('simple', ${normalizedQuery})`,
        ...buildDocumentFilterConditions(filters),
      ));
      return Number(row?.count ?? 0);
    } catch (error) {
      throw new Error(`统计 PostgreSQL 全文检索结果失败：${knowledgeBaseId}`, { cause: error });
    }
  }

  async listKnowledgeBaseChunks(knowledgeBaseId: string, filters?: KnowledgeDocumentFilters, includeDisabled = false): Promise<Array<DocumentChunk & { documentTitle: string }>> {
    try {
      const rows = await this.database.select({
        chunk: documentChunks,
        documentTitle: documents.title,
      }).from(documentChunks).innerJoin(documents, eq(documents.id, documentChunks.documentId))
        .where(and(
          eq(documentChunks.knowledgeBaseId, knowledgeBaseId),
          ...(includeDisabled ? [] : [eq(documentChunks.enabled, 1)]),
          ...buildDocumentFilterConditions(filters),
        ))
        .orderBy(asc(documentChunks.documentId), asc(documentChunks.chunkIndex));
      return rows.map(row => ({ ...mapChunk(row.chunk), documentTitle: row.documentTitle }));
    } catch (error) {
      throw new Error(`读取 PostgreSQL 知识库全部切片失败：${knowledgeBaseId}`, { cause: error });
    }
  }

  async getChunksByIds(ids: string[]): Promise<Array<RetrievedChunk & { documentTitle: string }>> {
    if (ids.length === 0) return [];
    try {
      const rows = await this.database.select({
        chunk: documentChunks,
        documentTitle: documents.title,
      }).from(documentChunks).innerJoin(documents, eq(documents.id, documentChunks.documentId))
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
      throw new Error('按标识读取 PostgreSQL 检索切片失败', { cause: error });
    }
  }

  async setChunkEnabled(documentId: string, chunkId: string, enabled: boolean, options: { recordSyncChange?: boolean } = {}): Promise<DocumentChunk | undefined> {
    try {
      return await this.database.transaction(async transaction => {
        const [chunk] = await transaction.select().from(documentChunks).where(and(
          eq(documentChunks.id, chunkId), eq(documentChunks.documentId, documentId),
        )).for('update').limit(1);
        if (!chunk) return undefined;
        await transaction.update(documentChunks).set({ enabled: enabled ? 1 : 0 }).where(eq(documentChunks.id, chunkId));
        const updatedAt = new Date().toISOString();
        await transaction.update(documents).set({ updatedAt }).where(eq(documents.id, documentId));
        if (options.recordSyncChange !== false) {
          const [document] = await transaction.select({ workspaceId: documents.workspaceId }).from(documents)
            .where(eq(documents.id, documentId)).limit(1);
          if (document) {
            const data = await readPostgresDocumentSyncData(transaction, documentId, { includeEnabledChunks: true });
            if (data) await appendPostgresSyncChange(transaction, {
              workspaceId: document.workspaceId,
              entityType: 'document',
              entityId: documentId,
              operation: 'upsert',
              data,
              updatedAt,
            });
          }
        }
        return { ...mapChunk(chunk), enabled };
      });
    } catch (error) {
      throw new Error(`更新 PostgreSQL 文档切片启用状态失败：${documentId}/${chunkId}`, { cause: error });
    }
  }
}
