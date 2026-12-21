import { randomUUID } from 'node:crypto';
import { and, asc, eq, lte, sql } from 'drizzle-orm';
import type { PostgresDrizzleDatabase } from '../database/postgres-drizzle.ts';
import { documents, storageCleanupTasks, storageObjects } from '../database/schema/postgres.ts';
import type { StorageObjectRecord } from './storage-object-types.ts';
import { readPostgresDocumentSyncData } from './postgres-document-repository.ts';
import type {
  DocumentSourceReplacement,
  StorageObjectMigrationTarget,
  StorageObjectRepository,
  StorageObjectUpdate,
} from './storage-object-repository.ts';
import { appendPostgresSyncChange } from './postgres-sync-change.ts';

type StorageObjectRow = typeof storageObjects.$inferSelect;

function mapStorageObject(row: StorageObjectRow): StorageObjectRecord {
  return {
    id: row.id,
    documentId: row.documentId,
    knowledgeBaseId: row.knowledgeBaseId,
    providerId: row.providerId,
    objectKey: row.objectKey,
    sizeBytes: row.sizeBytes,
    contentType: row.contentType,
    checksum: row.checksum,
    status: row.status as StorageObjectRecord['status'],
    ...(row.lastError ? { lastError: row.lastError } : {}),
  };
}

/** 使用 PostgreSQL + Drizzle 管理对象位置、引用切换和可重试的远端清理。 */
export class PostgresStorageObjectRepository implements StorageObjectRepository {
  constructor(private readonly database: PostgresDrizzleDatabase) {}

  async create(input: StorageObjectRecord): Promise<void> {
    const timestamp = new Date().toISOString();
    try {
      await this.database.insert(storageObjects).values({
        ...input,
        lastError: input.lastError ?? null,
        createdAt: timestamp,
        updatedAt: timestamp,
      });
    } catch (error) {
      throw new Error(`创建 PostgreSQL 存储对象记录失败：${input.documentId}`, { cause: error });
    }
  }

  async findByDocument(documentId: string): Promise<StorageObjectRecord | undefined> {
    try {
      const [row] = await this.database.select().from(storageObjects).where(eq(storageObjects.documentId, documentId)).limit(1);
      return row ? mapStorageObject(row) : undefined;
    } catch (error) {
      throw new Error(`读取 PostgreSQL 存储对象失败：${documentId}`, { cause: error });
    }
  }

  async findByChecksum(knowledgeBaseId: string, checksum: string): Promise<StorageObjectRecord | undefined> {
    try {
      const [row] = await this.database.select().from(storageObjects).where(and(
        eq(storageObjects.knowledgeBaseId, knowledgeBaseId), eq(storageObjects.checksum, checksum), eq(storageObjects.status, 'ready'),
      )).limit(1);
      return row ? mapStorageObject(row) : undefined;
    } catch (error) {
      throw new Error(`按摘要读取 PostgreSQL 重复文档失败：${knowledgeBaseId}`, { cause: error });
    }
  }

  async listPending(): Promise<StorageObjectRecord[]> {
    try {
      const rows = await this.database.select().from(storageObjects)
        .where(sql`${storageObjects.status} IN ('pending', 'error')`).orderBy(asc(storageObjects.createdAt));
      return rows.map(mapStorageObject);
    } catch (error) {
      throw new Error('读取待恢复的 PostgreSQL 存储对象失败', { cause: error });
    }
  }

  async update(id: string, values: StorageObjectUpdate): Promise<void> {
    try {
      const [current] = await this.database.select().from(storageObjects).where(eq(storageObjects.id, id)).limit(1);
      if (!current) throw new Error(`存储对象记录不存在：${id}`);
      await this.database.update(storageObjects).set({
        sizeBytes: values.sizeBytes ?? current.sizeBytes,
        contentType: values.contentType ?? current.contentType,
        checksum: values.checksum ?? current.checksum,
        status: values.status,
        lastError: values.lastError ?? null,
        updatedAt: new Date().toISOString(),
      }).where(eq(storageObjects.id, id));
    } catch (error) {
      throw new Error(`更新 PostgreSQL 存储对象失败：${id}`, { cause: error });
    }
  }

  async attachToDocument(documentId: string, objectId: string, options: { recordSyncChange?: boolean } = {}): Promise<void> {
    try {
      await this.database.transaction(async transaction => {
        const [object] = await transaction.select().from(storageObjects).where(and(
          eq(storageObjects.id, objectId), eq(storageObjects.documentId, documentId),
        )).for('update');
        if (!object) throw new Error(`存储对象不属于指定文档：${documentId}/${objectId}`);
        const timestamp = new Date().toISOString();
        const [document] = await transaction.update(documents).set({
          storageObjectId: objectId,
          rawContent: '',
          status: sql`CASE WHEN ${documents.status} = 'ready' THEN ${documents.status} ELSE 'processing' END`,
          errorMessage: sql`CASE WHEN ${documents.status} = 'ready' THEN ${documents.errorMessage} ELSE NULL END`,
          updatedAt: timestamp,
        }).where(and(
          eq(documents.id, documentId), sql`${documents.status} IN ('processing', 'error', 'ready')`,
        )).returning({ id: documents.id, workspaceId: documents.workspaceId });
        if (!document) throw new Error(`文档当前状态不允许关联存储对象：${documentId}`);
        await transaction.update(storageObjects).set({ status: 'ready', lastError: null, updatedAt: timestamp })
          .where(eq(storageObjects.id, objectId));
        if (options.recordSyncChange !== false) {
          await appendPostgresSyncChange(transaction, {
            workspaceId: document.workspaceId,
            entityType: 'document',
            entityId: documentId,
            operation: 'upsert',
            updatedAt: timestamp,
            data: await readPostgresDocumentSyncData(transaction, documentId),
          });
        }
      });
    } catch (error) {
      throw new Error(`关联 PostgreSQL 文档与存储对象失败：${documentId}`, { cause: error });
    }
  }

  async switchProvider(id: string, target: StorageObjectMigrationTarget): Promise<void> {
    try {
      await this.database.transaction(async transaction => {
        const [current] = await transaction.select().from(storageObjects).where(eq(storageObjects.id, id)).for('update');
        if (!current) throw new Error(`存储对象记录不存在：${id}`);
        const timestamp = new Date().toISOString();
        const [document] = await transaction.select({ workspaceId: documents.workspaceId }).from(documents)
          .where(eq(documents.id, current.documentId)).for('update');
        if (!document) throw new Error(`存储对象对应文档不存在：${current.documentId}`);
        await transaction.update(storageObjects).set({
          providerId: target.providerId,
          objectKey: target.objectKey,
          sizeBytes: target.sizeBytes,
          contentType: target.contentType,
          checksum: target.checksum,
          status: 'ready',
          lastError: null,
          updatedAt: timestamp,
        }).where(eq(storageObjects.id, id));
        await transaction.update(documents).set({ updatedAt: timestamp }).where(eq(documents.id, current.documentId));
        await appendPostgresSyncChange(transaction, {
          workspaceId: document.workspaceId,
          entityType: 'document',
          entityId: current.documentId,
          operation: 'upsert',
          updatedAt: timestamp,
          data: await readPostgresDocumentSyncData(transaction, current.documentId),
        });
        if (current.providerId !== target.providerId || current.objectKey !== target.objectKey) {
          await transaction.insert(storageCleanupTasks).values({
            id: randomUUID(), providerId: current.providerId, objectKey: current.objectKey,
            attempts: 0, nextAttemptAt: timestamp, createdAt: timestamp,
          });
        }
      });
    } catch (error) {
      throw new Error(`切换 PostgreSQL 存储对象位置失败：${id}`, { cause: error });
    }
  }

  async replaceDocumentSource(input: DocumentSourceReplacement): Promise<void> {
    try {
      await this.database.transaction(async transaction => {
        const [document] = await transaction.select({ workspaceId: documents.workspaceId, knowledgeBaseId: documents.knowledgeBaseId })
          .from(documents).where(eq(documents.id, input.documentId)).for('update');
        if (!document || document.knowledgeBaseId !== input.knowledgeBaseId) {
          throw new Error(`待替换文档不存在或不属于目标知识库：${input.documentId}/${input.knowledgeBaseId}`);
        }
        const [current] = await transaction.select().from(storageObjects)
          .where(eq(storageObjects.documentId, input.documentId)).for('update');
        if (current && current.id !== input.storageObjectId) throw new Error(`文档原件引用已变化：${input.documentId}`);
        const timestamp = new Date().toISOString();
        await transaction.update(documents).set({
          title: input.title,
          sourceType: input.sourceType,
          sourceUrl: input.sourceUrl ?? null,
          mimeType: input.contentType,
          rawContent: '',
          parsedContent: input.parsedContent,
          sizeBytes: input.sizeBytes,
          chunkCount: 0,
          status: 'processing',
          errorMessage: null,
          embeddingModel: null,
          embeddingDimensions: null,
          parserVersion: input.parserVersion,
          summary: input.summary,
          keywordsJson: JSON.stringify(input.keywords),
          ...(input.folderPath === undefined ? {} : { folderPath: input.folderPath }),
          chunkerVersion: null,
          storageObjectId: input.storageObjectId,
          updatedAt: timestamp,
        }).where(eq(documents.id, input.documentId));
        const objectValues = {
          documentId: input.documentId,
          knowledgeBaseId: input.knowledgeBaseId,
          providerId: input.providerId,
          objectKey: input.objectKey,
          sizeBytes: input.sizeBytes,
          contentType: input.contentType,
          checksum: input.checksum,
          status: 'ready',
          lastError: null,
          updatedAt: timestamp,
        } as const;
        if (current) {
          await transaction.update(storageObjects).set(objectValues).where(eq(storageObjects.id, current.id));
        } else {
          await transaction.insert(storageObjects).values({
            id: input.storageObjectId,
            ...objectValues,
            createdAt: timestamp,
          });
        }
        if (current && (current.providerId !== input.providerId || current.objectKey !== input.objectKey)) {
          await transaction.insert(storageCleanupTasks).values({
            id: randomUUID(), providerId: current.providerId, objectKey: current.objectKey,
            attempts: 0, nextAttemptAt: timestamp, createdAt: timestamp,
          });
        }
        if (input.recordSyncChange !== false) {
          await appendPostgresSyncChange(transaction, {
            workspaceId: document.workspaceId,
            entityType: 'document',
            entityId: input.documentId,
            operation: 'upsert',
            updatedAt: timestamp,
            data: await readPostgresDocumentSyncData(transaction, input.documentId),
          });
        }
      });
    } catch (error) {
      throw new Error(`原子替换 PostgreSQL 文档正文和原件引用失败：${input.documentId}`, { cause: error });
    }
  }

  async hasReference(providerId: string, objectKey: string): Promise<boolean> {
    try {
      const [row] = await this.database.select({ id: storageObjects.id }).from(storageObjects).where(and(
        eq(storageObjects.providerId, providerId), eq(storageObjects.objectKey, objectKey),
      )).limit(1);
      return Boolean(row);
    } catch (error) {
      throw new Error(`检查 PostgreSQL 对象引用失败：${providerId}/${objectKey}`, { cause: error });
    }
  }

  async enqueueCleanup(providerId: string, objectKey: string): Promise<void> {
    const timestamp = new Date().toISOString();
    try {
      await this.database.insert(storageCleanupTasks).values({
        id: randomUUID(), providerId, objectKey, attempts: 0, nextAttemptAt: timestamp, createdAt: timestamp,
      });
    } catch (error) {
      throw new Error(`加入 PostgreSQL 对象清理队列失败：${providerId}/${objectKey}`, { cause: error });
    }
  }

  async listCleanupTasks(limit = 100): Promise<Array<{ id: string; providerId: string; objectKey: string; attempts: number }>> {
    const boundedLimit = Math.max(1, Math.min(Math.trunc(limit), 500));
    try {
      return await this.database.select({
        id: storageCleanupTasks.id,
        providerId: storageCleanupTasks.providerId,
        objectKey: storageCleanupTasks.objectKey,
        attempts: storageCleanupTasks.attempts,
      }).from(storageCleanupTasks).where(lte(storageCleanupTasks.nextAttemptAt, new Date().toISOString()))
        .orderBy(asc(storageCleanupTasks.createdAt)).limit(boundedLimit);
    } catch (error) {
      throw new Error('读取待执行的 PostgreSQL 对象清理任务失败', { cause: error });
    }
  }

  async completeCleanup(id: string): Promise<void> {
    try {
      await this.database.delete(storageCleanupTasks).where(eq(storageCleanupTasks.id, id));
    } catch (error) {
      throw new Error(`完成 PostgreSQL 对象清理任务失败：${id}`, { cause: error });
    }
  }

  async hasCleanupTasks(): Promise<boolean> {
    try {
      const [row] = await this.database.select({ id: storageCleanupTasks.id }).from(storageCleanupTasks).limit(1);
      return Boolean(row);
    } catch (error) {
      throw new Error('检查 PostgreSQL 对象清理队列失败', { cause: error });
    }
  }

  async failCleanup(id: string, attempts: number, errorMessage: string): Promise<void> {
    const delayMs = Math.min(60 * 60 * 1000, 1000 * 2 ** Math.min(attempts, 12));
    try {
      await this.database.update(storageCleanupTasks).set({
        attempts: attempts + 1,
        lastError: errorMessage.slice(0, 1000),
        nextAttemptAt: new Date(Date.now() + delayMs).toISOString(),
      }).where(eq(storageCleanupTasks.id, id));
    } catch (error) {
      throw new Error(`记录 PostgreSQL 对象清理失败状态：${id}`, { cause: error });
    }
  }
}
