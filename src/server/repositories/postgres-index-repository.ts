import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { PostgresDrizzleDatabase } from '../database/postgres-drizzle.ts';
import {
  chunkEmbeddings,
  chunksFts,
  documents,
  documentChunks,
  knowledgeBases,
} from '../database/schema/postgres.ts';
import type { DocumentChunk, RetrievedChunk } from '../../shared/contracts.ts';
import type {
  IndexRepository,
  KnowledgeBaseIndexEntry,
  ReplaceDocumentIndexInput,
  StoredEmbedding,
} from './index-repository.ts';

type PostgresTransaction = Parameters<Parameters<PostgresDrizzleDatabase['transaction']>[0]>[0];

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

/** 使用 PostgreSQL + Drizzle 原子维护切片、全文索引和变长向量。 */
export class PostgresIndexRepository implements IndexRepository {
  constructor(private readonly database: PostgresDrizzleDatabase) {}

  async replaceDocumentIndex(input: ReplaceDocumentIndexInput): Promise<void> {
    const timestamp = new Date().toISOString();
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
        await transaction.delete(chunksFts).where(inArray(chunksFts.chunkId, currentChunks));
        await transaction.delete(documentChunks).where(eq(documentChunks.knowledgeBaseId, knowledgeBaseId));
        const indexedDocumentIds = new Set<string>();
        for (const entry of entries) {
          if (indexedDocumentIds.has(entry.documentId)) throw new Error(`知识库重建索引包含重复文档：${entry.documentId}`);
          indexedDocumentIds.add(entry.documentId);
          await insertDocumentIndex(transaction, { ...entry, knowledgeBaseId }, timestamp);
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
      }).from(chunkEmbeddings).where(and(
        eq(chunkEmbeddings.knowledgeBaseId, knowledgeBaseId), eq(chunkEmbeddings.embeddingKey, embeddingKey),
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

  async searchChunksFts(knowledgeBaseId: string, query: string, limit: number): Promise<Array<{ chunkId: string; score: number }>> {
    const normalizedQuery = query.trim();
    if (!normalizedQuery) return [];
    const boundedLimit = Math.max(1, Math.min(Math.trunc(limit), 1000));
    try {
      return await this.database.select({
        chunkId: chunksFts.chunkId,
        score: sql<number>`ts_rank_cd(${chunksFts.searchVector}, websearch_to_tsquery('simple', ${normalizedQuery}))`,
      }).from(chunksFts).where(and(
        eq(chunksFts.knowledgeBaseId, knowledgeBaseId),
        sql`${chunksFts.searchVector} @@ websearch_to_tsquery('simple', ${normalizedQuery})`,
      )).orderBy(desc(sql`ts_rank_cd(${chunksFts.searchVector}, websearch_to_tsquery('simple', ${normalizedQuery}))`))
        .limit(boundedLimit);
    } catch (error) {
      throw new Error(`执行 PostgreSQL 全文检索失败：${knowledgeBaseId}`, { cause: error });
    }
  }

  async listKnowledgeBaseChunks(knowledgeBaseId: string): Promise<Array<DocumentChunk & { documentTitle: string }>> {
    try {
      const rows = await this.database.select({
        chunk: documentChunks,
        documentTitle: documents.title,
      }).from(documentChunks).innerJoin(documents, eq(documents.id, documentChunks.documentId))
        .where(eq(documentChunks.knowledgeBaseId, knowledgeBaseId))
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
        .where(inArray(documentChunks.id, ids));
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
}
