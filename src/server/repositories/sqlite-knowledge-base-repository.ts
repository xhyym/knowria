// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { deleteKnowledgeBaseCredentials, getDefaultKnowledgeBaseRag, persistKnowledgeBaseCredentials, restoreKnowledgeBaseCredentials } from '../database/sqlite-knowledge-base-credentials.ts';
import { readKnowledgeBaseSyncData, readNoteSyncData } from '../database/sqlite-sync-snapshots.ts';
import { appendConfiguredSyncChangeInTransaction } from '../database/sqlite-sync-transactions.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { KnowledgeBaseRepository } from './knowledge-base-repository.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { KnowledgeBase, KnowledgeBaseRagConfig } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { sqliteDrizzle } from '../database/sqlite-drizzle.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { chunksFts, documents, knowledgeBases, notes, storageCleanupTasks, storageObjects } from '../database/schema/sqlite.ts';

interface KnowledgeBaseProjection {
  id: string;
  workspaceId: string;
  createdBy: string;
  name: string;
  description: string;
  ragConfigJson: string;
  createdAt: string;
  updatedAt: string;
  documentCount: number;
  chunkCount: number;
}

function parseRagConfig(value: string): KnowledgeBaseRagConfig {
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as KnowledgeBaseRagConfig;
  } catch (error) {
    throw new Error('解析 SQLite 知识库检索配置失败', { cause: error });
  }
  return getDefaultKnowledgeBaseRag();
}

function toKnowledgeBase(row: KnowledgeBaseProjection): KnowledgeBase {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    description: row.description,
    documentCount: Number(row.documentCount),
    chunkCount: Number(row.chunkCount),
    rag: restoreKnowledgeBaseCredentials(row.id, parseRagConfig(row.ragConfigJson)),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function selectKnowledgeBaseProjection(executor: Pick<typeof sqliteDrizzle, 'select'> = sqliteDrizzle) {
  return executor.select({
    id: knowledgeBases.id,
    workspaceId: knowledgeBases.workspaceId,
    createdBy: knowledgeBases.createdBy,
    name: knowledgeBases.name,
    description: knowledgeBases.description,
    ragConfigJson: knowledgeBases.ragConfigJson,
    createdAt: knowledgeBases.createdAt,
    updatedAt: knowledgeBases.updatedAt,
    documentCount: sql<number>`(SELECT count(*) FROM documents WHERE documents.knowledge_base_id = "knowledge_bases"."id")`,
    chunkCount: sql<number>`(SELECT count(*) FROM document_chunks WHERE document_chunks.knowledge_base_id = "knowledge_bases"."id")`,
  }).from(knowledgeBases);
}

function knowledgeBaseSyncChange(knowledgeBase: KnowledgeBase): void {
  const data = readKnowledgeBaseSyncData(knowledgeBase.id);
  if (data) {
    appendConfiguredSyncChangeInTransaction({
      workspaceId: knowledgeBase.workspaceId,
      entityType: 'knowledge-base',
      entityId: knowledgeBase.id,
      operation: 'upsert',
      data,
      updatedAt: knowledgeBase.updatedAt,
    });
  }
}

/** 使用 Drizzle 管理知识库及删除时的同步、全文索引和对象清理事务。 */
export class SqliteKnowledgeBaseRepository implements KnowledgeBaseRepository {
  async list(workspaceId?: string): Promise<KnowledgeBase[]> {
    const query = selectKnowledgeBaseProjection();
    const rows = workspaceId
      ? await query.where(eq(knowledgeBases.workspaceId, workspaceId)).orderBy(knowledgeBases.createdAt)
      : await query.orderBy(knowledgeBases.createdAt);
    return rows.map(row => toKnowledgeBase(row as KnowledgeBaseProjection));
  }

  async findById(id: string, workspaceId?: string): Promise<KnowledgeBase | undefined> {
    const query = selectKnowledgeBaseProjection();
    const rows = workspaceId
      ? await query.where(and(eq(knowledgeBases.id, id), eq(knowledgeBases.workspaceId, workspaceId))).limit(1)
      : await query.where(eq(knowledgeBases.id, id)).limit(1);
    const row = rows[0];
    return row ? toKnowledgeBase(row as KnowledgeBaseProjection) : undefined;
  }

  async create(name: string, description: string, rag: KnowledgeBaseRagConfig, workspaceId = 'default', userId = 'local-user'): Promise<KnowledgeBase> {
    const id = randomUUID();
    const timestamp = new Date().toISOString();
    try {
      await sqliteDrizzle.transaction(async transaction => {
        const persistedRag = persistKnowledgeBaseCredentials(id, rag);
        await transaction.insert(knowledgeBases).values({
          id,
          workspaceId,
          createdBy: userId,
          name,
          description,
          ragConfigJson: JSON.stringify(persistedRag),
          createdAt: timestamp,
          updatedAt: timestamp,
        });
        const insertedRows = await selectKnowledgeBaseProjection(transaction).where(eq(knowledgeBases.id, id)).limit(1);
        const inserted = insertedRows[0];
        if (!inserted) throw new Error(`Drizzle 写入后无法读取知识库：${id}`);
        knowledgeBaseSyncChange(toKnowledgeBase(inserted as KnowledgeBaseProjection));
      });
    } catch (error) {
      throw new Error(`Drizzle 创建知识库并写入同步日志失败：${id}`, { cause: error });
    }
    const created = await this.findById(id, workspaceId);
    if (!created) throw new Error(`Drizzle 创建知识库后无法读取记录：${id}`);
    return created;
  }

  async update(id: string, values: { name?: string; description?: string; rag?: KnowledgeBaseRagConfig }, workspaceId?: string): Promise<KnowledgeBase | undefined> {
    try {
      return await sqliteDrizzle.transaction(async transaction => {
        const existingRows = workspaceId
          ? await selectKnowledgeBaseProjection(transaction).where(and(eq(knowledgeBases.id, id), eq(knowledgeBases.workspaceId, workspaceId))).limit(1)
          : await selectKnowledgeBaseProjection(transaction).where(eq(knowledgeBases.id, id)).limit(1);
        const existing = existingRows[0];
        if (!existing) return undefined;
        const current = toKnowledgeBase(existing as KnowledgeBaseProjection);
        const timestamp = new Date().toISOString();
        const ragConfig = persistKnowledgeBaseCredentials(id, values.rag ?? current.rag);
        await transaction.update(knowledgeBases).set({
          name: values.name ?? current.name,
          description: values.description ?? current.description,
          ragConfigJson: JSON.stringify(ragConfig),
          updatedAt: timestamp,
        }).where(and(eq(knowledgeBases.id, id), eq(knowledgeBases.workspaceId, current.workspaceId)));
        const updatedRows = await selectKnowledgeBaseProjection(transaction).where(eq(knowledgeBases.id, id)).limit(1);
        const updated = updatedRows[0];
        if (!updated) throw new Error(`Drizzle 更新后无法读取知识库：${id}`);
        const mapped = toKnowledgeBase(updated as KnowledgeBaseProjection);
        knowledgeBaseSyncChange(mapped);
        return mapped;
      });
    } catch (error) {
      throw new Error(`Drizzle 更新知识库并写入同步日志失败：${id}`, { cause: error });
    }
  }

  async delete(id: string, workspaceId?: string): Promise<boolean> {
    const timestamp = new Date().toISOString();
    let deleted = false;
    try {
      deleted = await sqliteDrizzle.transaction(async transaction => {
        const conditions = workspaceId
          ? and(eq(knowledgeBases.id, id), eq(knowledgeBases.workspaceId, workspaceId))
          : eq(knowledgeBases.id, id);
        const [knowledgeBase] = await transaction.select({ id: knowledgeBases.id, workspaceId: knowledgeBases.workspaceId })
          .from(knowledgeBases).where(conditions).limit(1);
        if (!knowledgeBase) return false;

        const linkedNotes = await transaction.select({ id: notes.id })
          .from(notes).where(and(eq(notes.linkedKnowledgeBaseId, id), eq(notes.workspaceId, knowledgeBase.workspaceId)));
        for (const note of linkedNotes) {
          await transaction.update(notes).set({ linkedKnowledgeBaseId: null, updatedAt: timestamp })
            .where(and(eq(notes.id, note.id), eq(notes.workspaceId, knowledgeBase.workspaceId)));
          const data = readNoteSyncData(note.id);
          if (data) appendConfiguredSyncChangeInTransaction({
            workspaceId: knowledgeBase.workspaceId,
            entityType: 'note',
            entityId: note.id,
            operation: 'upsert',
            data,
            updatedAt: timestamp,
          });
        }

        const linkedDocuments = await transaction.select({ id: documents.id })
          .from(documents).where(eq(documents.knowledgeBaseId, id));
        for (const document of linkedDocuments) appendConfiguredSyncChangeInTransaction({
          workspaceId: knowledgeBase.workspaceId,
          entityType: 'document',
          entityId: document.id,
          operation: 'delete',
          updatedAt: timestamp,
        });
        appendConfiguredSyncChangeInTransaction({
          workspaceId: knowledgeBase.workspaceId,
          entityType: 'knowledge-base',
          entityId: id,
          operation: 'delete',
          updatedAt: timestamp,
        });

        await transaction.delete(chunksFts).where(eq(chunksFts.knowledgeBaseId, id));
        const objects = await transaction.select({ providerId: storageObjects.providerId, objectKey: storageObjects.objectKey })
          .from(storageObjects).where(eq(storageObjects.knowledgeBaseId, id));
        if (objects.length) await transaction.insert(storageCleanupTasks).values(objects.map(object => ({
          id: randomUUID(),
          providerId: object.providerId,
          objectKey: object.objectKey,
          attempts: 0,
          nextAttemptAt: timestamp,
          lastError: null,
          createdAt: timestamp,
        })));
        await transaction.delete(storageObjects).where(eq(storageObjects.knowledgeBaseId, id));
        const removed = await transaction.delete(knowledgeBases).where(conditions).returning({ id: knowledgeBases.id });
        return removed.length > 0;
      });
    } catch (error) {
      throw new Error(`删除 SQLite 知识库并清理关联数据失败：${id}`, { cause: error });
    }
    if (deleted) deleteKnowledgeBaseCredentials(id);
    return deleted;
  }
}
