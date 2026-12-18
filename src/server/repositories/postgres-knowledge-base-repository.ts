import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { PostgresDrizzleDatabase } from '../database/postgres-drizzle.ts';
import {
  chunksFts,
  documents,
  documentChunks,
  knowledgeBases,
  notes,
  storageCleanupTasks,
  storageObjects,
} from '../database/schema/postgres.ts';
import { deleteCredential, getCredential, setCredential } from '../credential-store.ts';
import type { KnowledgeBase, KnowledgeBaseRagConfig, SyncJsonValue } from '../../shared/contracts.ts';
import type { KnowledgeBaseRepository } from './knowledge-base-repository.ts';
import { appendPostgresSyncChange } from './postgres-sync-change.ts';

type PostgresTransaction = Parameters<Parameters<PostgresDrizzleDatabase['transaction']>[0]>[0];
type KnowledgeBaseRow = typeof knowledgeBases.$inferSelect;

function parseRagConfig(json: string, knowledgeBaseId: string): KnowledgeBaseRagConfig {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json) as unknown;
  } catch (error) {
    throw new Error(`解析 PostgreSQL 知识库检索配置失败：${knowledgeBaseId}`, { cause: error });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`PostgreSQL 知识库检索配置格式无效：${knowledgeBaseId}`);
  return parsed as KnowledgeBaseRagConfig;
}

function restoreCredentials(id: string, source: KnowledgeBaseRagConfig): KnowledgeBaseRagConfig {
  const rag = structuredClone(source);
  if (!rag.useGlobalEmbedding) rag.embedding.apiKey = getCredential(`knowledge-base.${id}.embedding`) ?? rag.embedding.apiKey;
  if (!rag.useGlobalReranker) rag.reranker.apiKey = getCredential(`knowledge-base.${id}.reranker`) ?? rag.reranker.apiKey;
  return rag;
}

function persistCredentials(id: string, rag: KnowledgeBaseRagConfig): KnowledgeBaseRagConfig {
  setCredential(`knowledge-base.${id}.embedding`, rag.useGlobalEmbedding ? '' : rag.embedding.apiKey);
  setCredential(`knowledge-base.${id}.reranker`, rag.useGlobalReranker ? '' : rag.reranker.apiKey);
  return { ...rag, embedding: { ...rag.embedding, apiKey: '' }, reranker: { ...rag.reranker, apiKey: '' } };
}

async function readSyncSnapshot(transaction: PostgresTransaction, id: string): Promise<Record<string, SyncJsonValue>> {
  const [row] = await transaction.select().from(knowledgeBases).where(eq(knowledgeBases.id, id)).limit(1);
  if (!row) throw new Error(`知识库同步快照写入后无法读取：${id}`);
  const rag = parseRagConfig(row.ragConfigJson, id);
  const safeRag: KnowledgeBaseRagConfig = {
    ...rag,
    embedding: { ...rag.embedding, apiKey: '' },
    reranker: { ...rag.reranker, apiKey: '' },
  };
  const serialized = JSON.stringify({
    id: row.id,
    workspaceId: row.workspaceId,
    createdBy: row.createdBy,
    name: row.name,
    description: row.description,
    rag: safeRag,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized) as unknown;
  } catch (error) {
    throw new Error(`序列化 PostgreSQL 知识库同步快照失败：${id}`, { cause: error });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`知识库同步快照格式无效：${id}`);
  return parsed as Record<string, SyncJsonValue>;
}

async function readNoteSyncSnapshot(transaction: PostgresTransaction, id: string): Promise<Record<string, SyncJsonValue>> {
  const [row] = await transaction.select().from(notes).where(eq(notes.id, id)).limit(1);
  if (!row) throw new Error(`笔记同步快照写入后无法读取：${id}`);
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    createdBy: row.createdBy,
    title: row.title,
    content: row.content,
    sourceThreadId: row.sourceThreadId,
    linkedKnowledgeBaseId: row.linkedKnowledgeBaseId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapKnowledgeBase(row: KnowledgeBaseRow & { documentCount: number; chunkCount: number }): KnowledgeBase {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    description: row.description,
    documentCount: Number(row.documentCount),
    chunkCount: Number(row.chunkCount),
    rag: restoreCredentials(row.id, parseRagConfig(row.ragConfigJson, row.id)),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function knowledgeBaseProjection(database: PostgresDrizzleDatabase | PostgresTransaction) {
  return database.select({
    id: knowledgeBases.id,
    workspaceId: knowledgeBases.workspaceId,
    createdBy: knowledgeBases.createdBy,
    name: knowledgeBases.name,
    description: knowledgeBases.description,
    ragConfigJson: knowledgeBases.ragConfigJson,
    createdAt: knowledgeBases.createdAt,
    updatedAt: knowledgeBases.updatedAt,
    documentCount: sql<number>`(SELECT count(*)::int FROM ${documents} WHERE ${documents.knowledgeBaseId} = "knowledge_bases"."id")`,
    chunkCount: sql<number>`(SELECT count(*)::int FROM ${documentChunks} WHERE ${documentChunks.knowledgeBaseId} = "knowledge_bases"."id")`,
  }).from(knowledgeBases);
}

/** 使用 PostgreSQL + Drizzle 管理知识库配置、密钥引用和删除清理。 */
export class PostgresKnowledgeBaseRepository implements KnowledgeBaseRepository {
  constructor(private readonly database: PostgresDrizzleDatabase) {}

  async list(workspaceId?: string): Promise<KnowledgeBase[]> {
    try {
      const query = knowledgeBaseProjection(this.database);
      const rows = workspaceId
        ? await query.where(eq(knowledgeBases.workspaceId, workspaceId)).orderBy(asc(knowledgeBases.createdAt))
        : await query.orderBy(asc(knowledgeBases.createdAt));
      return rows.map(row => mapKnowledgeBase(row as KnowledgeBaseRow & { documentCount: number; chunkCount: number }));
    } catch (error) {
      throw new Error(`读取 PostgreSQL 知识库列表失败${workspaceId ? `：${workspaceId}` : ''}`, { cause: error });
    }
  }

  async findById(id: string, workspaceId?: string): Promise<KnowledgeBase | undefined> {
    try {
      const query = knowledgeBaseProjection(this.database);
      const rows = workspaceId
        ? await query.where(and(eq(knowledgeBases.id, id), eq(knowledgeBases.workspaceId, workspaceId))).limit(1)
        : await query.where(eq(knowledgeBases.id, id)).limit(1);
      const row = rows[0];
      return row ? mapKnowledgeBase(row as KnowledgeBaseRow & { documentCount: number; chunkCount: number }) : undefined;
    } catch (error) {
      throw new Error(`读取 PostgreSQL 知识库失败：${id}`, { cause: error });
    }
  }

  async create(name: string, description: string, rag: KnowledgeBaseRagConfig, workspaceId = 'default', userId = 'local-user'): Promise<KnowledgeBase> {
    const id = randomUUID();
    const timestamp = new Date().toISOString();
    try {
      const persistedRag = persistCredentials(id, rag);
      await this.database.transaction(async transaction => {
        const [row] = await transaction.insert(knowledgeBases).values({
          id, workspaceId, createdBy: userId, name, description,
          ragConfigJson: JSON.stringify(persistedRag), createdAt: timestamp, updatedAt: timestamp,
        }).returning({ id: knowledgeBases.id });
        if (!row) throw new Error(`INSERT RETURNING 未返回知识库：${id}`);
        await appendPostgresSyncChange(transaction, {
          workspaceId, entityType: 'knowledge-base', entityId: id, operation: 'upsert', updatedAt: timestamp,
          data: await readSyncSnapshot(transaction, id),
        });
      });
      const created = await this.findById(id, workspaceId);
      if (!created) throw new Error(`知识库创建后无法读取：${id}`);
      return created;
    } catch (error) {
      throw new Error(`创建 PostgreSQL 知识库并写入同步日志失败：${id}`, { cause: error });
    }
  }

  async update(id: string, values: { name?: string; description?: string; rag?: KnowledgeBaseRagConfig }, workspaceId?: string): Promise<KnowledgeBase | undefined> {
    try {
      const updatedId = await this.database.transaction(async transaction => {
        const [current] = workspaceId
          ? await transaction.select().from(knowledgeBases).where(and(eq(knowledgeBases.id, id), eq(knowledgeBases.workspaceId, workspaceId))).for('update')
          : await transaction.select().from(knowledgeBases).where(eq(knowledgeBases.id, id)).for('update');
        if (!current) return undefined;
        const currentRag = restoreCredentials(id, parseRagConfig(current.ragConfigJson, id));
        const rag = values.rag ?? currentRag;
        const safeRag = persistCredentials(id, rag);
        const timestamp = new Date().toISOString();
        await transaction.update(knowledgeBases).set({
          name: values.name ?? current.name,
          description: values.description ?? current.description,
          ragConfigJson: JSON.stringify(safeRag),
          updatedAt: timestamp,
        }).where(eq(knowledgeBases.id, id));
        await appendPostgresSyncChange(transaction, {
          workspaceId: current.workspaceId, entityType: 'knowledge-base', entityId: id, operation: 'upsert', updatedAt: timestamp,
          data: await readSyncSnapshot(transaction, id),
        });
        return id;
      });
      return updatedId ? this.findById(updatedId, workspaceId) : undefined;
    } catch (error) {
      throw new Error(`更新 PostgreSQL 知识库并写入同步日志失败：${id}`, { cause: error });
    }
  }

  async delete(id: string, workspaceId?: string): Promise<boolean> {
    let deletedWorkspaceId: string | undefined;
    try {
      const deleted = await this.database.transaction(async transaction => {
        const [knowledgeBase] = workspaceId
          ? await transaction.select().from(knowledgeBases).where(and(eq(knowledgeBases.id, id), eq(knowledgeBases.workspaceId, workspaceId))).for('update')
          : await transaction.select().from(knowledgeBases).where(eq(knowledgeBases.id, id)).for('update');
        if (!knowledgeBase) return false;
        deletedWorkspaceId = knowledgeBase.workspaceId;
        const timestamp = new Date().toISOString();
        const linkedNotes = await transaction.select({ id: notes.id }).from(notes).where(and(
          eq(notes.workspaceId, knowledgeBase.workspaceId), eq(notes.linkedKnowledgeBaseId, id),
        ));
        for (const note of linkedNotes) {
          await transaction.update(notes).set({ linkedKnowledgeBaseId: null, updatedAt: timestamp }).where(eq(notes.id, note.id));
          await appendPostgresSyncChange(transaction, {
            workspaceId: knowledgeBase.workspaceId, entityType: 'note', entityId: note.id, operation: 'upsert', updatedAt: timestamp,
            data: await readNoteSyncSnapshot(transaction, note.id),
          });
        }
        const documentRows = await transaction.select({ id: documents.id }).from(documents)
          .where(eq(documents.knowledgeBaseId, id));
        for (const document of documentRows) {
          await appendPostgresSyncChange(transaction, {
            workspaceId: knowledgeBase.workspaceId, entityType: 'document', entityId: document.id, operation: 'delete', updatedAt: timestamp,
          });
        }
        await appendPostgresSyncChange(transaction, {
          workspaceId: knowledgeBase.workspaceId, entityType: 'knowledge-base', entityId: id, operation: 'delete', updatedAt: timestamp,
        });
        const objects = await transaction.select({
          id: storageObjects.id,
          providerId: storageObjects.providerId,
          objectKey: storageObjects.objectKey,
        }).from(storageObjects).where(eq(storageObjects.knowledgeBaseId, id));
        for (const object of objects) {
          await transaction.insert(storageCleanupTasks).values({
            id: randomUUID(), providerId: object.providerId, objectKey: object.objectKey,
            attempts: 0, nextAttemptAt: timestamp, createdAt: timestamp,
          });
        }
        const chunkIds = transaction.select({ id: documentChunks.id }).from(documentChunks)
          .where(eq(documentChunks.knowledgeBaseId, id));
        await transaction.delete(chunksFts).where(inArray(chunksFts.chunkId, chunkIds));
        await transaction.delete(storageObjects).where(eq(storageObjects.knowledgeBaseId, id));
        const removed = workspaceId
          ? await transaction.delete(knowledgeBases).where(and(eq(knowledgeBases.id, id), eq(knowledgeBases.workspaceId, workspaceId))).returning({ id: knowledgeBases.id })
          : await transaction.delete(knowledgeBases).where(eq(knowledgeBases.id, id)).returning({ id: knowledgeBases.id });
        return removed.length === 1;
      });
      if (deleted) {
        deleteCredential(`knowledge-base.${id}.embedding`);
        deleteCredential(`knowledge-base.${id}.reranker`);
      }
      return deleted;
    } catch (error) {
      throw new Error(`删除 PostgreSQL 知识库并写入同步标记失败：${id}${deletedWorkspaceId ? `（工作区 ${deletedWorkspaceId}）` : ''}`, { cause: error });
    }
  }
}
