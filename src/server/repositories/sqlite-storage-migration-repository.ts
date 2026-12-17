import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, or, sql } from 'drizzle-orm';
import type { BackgroundTask, StorageProviderConfig } from '../../shared/contracts.ts';
import { sqliteDrizzle } from '../database/sqlite-drizzle.ts';
import { backgroundTasks, storageObjects, storageProviders } from '../database/schema/sqlite.ts';
import type { StorageObjectRecord } from './storage-object-types.ts';
import type { StorageMigrationRepository } from './storage-migration-repository.ts';
import { SqliteStorageProviderRepository } from './sqlite-storage-provider-repository.ts';

function migrationPayload(json: string, taskId: string): { sourceProviderId: string; targetProviderId: string; documentIds: unknown[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json) as unknown;
  } catch (error) {
    throw new Error(`解析 SQLite 存储迁移任务负载失败：${taskId}`, { cause: error });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`SQLite 存储迁移负载格式无效：${taskId}`);
  const payload = parsed as Record<string, unknown>;
  if (typeof payload.sourceProviderId !== 'string' || typeof payload.targetProviderId !== 'string' || !Array.isArray(payload.documentIds)) {
    throw new Error(`SQLite 存储迁移负载字段无效：${taskId}`);
  }
  return { sourceProviderId: payload.sourceProviderId, targetProviderId: payload.targetProviderId, documentIds: payload.documentIds };
}

function mapMigrationTask(row: typeof backgroundTasks.$inferSelect): BackgroundTask {
  const payload = migrationPayload(row.payloadJson, row.id);
  return {
    id: row.id,
    type: 'storage-migration',
    status: row.status as BackgroundTask['status'],
    progress: row.progress,
    ...(row.message ? { message: row.message } : {}),
    ...(row.errorMessage ? { errorMessage: row.errorMessage } : {}),
    storageMigration: {
      sourceProviderId: payload.sourceProviderId,
      targetProviderId: payload.targetProviderId,
      totalObjects: payload.documentIds.length,
    },
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapStorageObject(row: typeof storageObjects.$inferSelect): StorageObjectRecord {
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

/** 使用 Drizzle 管理 SQLite 存储迁移任务，避免同一驱动并发参与多项迁移。 */
export class SqliteStorageMigrationRepository implements StorageMigrationRepository {
  private readonly storageProviderRepository = new SqliteStorageProviderRepository();

  async findProvider(id: string): Promise<StorageProviderConfig | undefined> {
    return this.storageProviderRepository.findById(id);
  }

  async findActiveTask(sourceProviderId: string): Promise<BackgroundTask | undefined> {
    try {
      const [row] = await sqliteDrizzle.select().from(backgroundTasks).where(and(
        eq(backgroundTasks.type, 'storage-migration'),
        sql`${backgroundTasks.status} IN ('queued', 'running')`,
        sql`json_extract(${backgroundTasks.payloadJson}, '$.sourceProviderId') = ${sourceProviderId}`,
      )).orderBy(desc(backgroundTasks.createdAt)).limit(1);
      return row ? mapMigrationTask(row) : undefined;
    } catch (error) {
      throw new Error(`查找 SQLite 存储迁移任务失败：${sourceProviderId}`, { cause: error });
    }
  }

  async hasActiveTaskForProvider(providerId: string): Promise<boolean> {
    try {
      const [row] = await sqliteDrizzle.select({ id: backgroundTasks.id }).from(backgroundTasks).where(and(
        eq(backgroundTasks.type, 'storage-migration'),
        sql`${backgroundTasks.status} IN ('queued', 'running')`,
        or(
          sql`json_extract(${backgroundTasks.payloadJson}, '$.sourceProviderId') = ${providerId}`,
          sql`json_extract(${backgroundTasks.payloadJson}, '$.targetProviderId') = ${providerId}`,
        ),
      )).limit(1);
      return Boolean(row);
    } catch (error) {
      throw new Error(`检查 SQLite 存储驱动迁移状态失败：${providerId}`, { cause: error });
    }
  }

  async listObjects(providerId: string): Promise<StorageObjectRecord[]> {
    try {
      const rows = await sqliteDrizzle.select().from(storageObjects).where(eq(storageObjects.providerId, providerId))
        .orderBy(asc(storageObjects.createdAt));
      return rows.map(mapStorageObject);
    } catch (error) {
      throw new Error(`读取 SQLite 存储驱动对象列表失败：${providerId}`, { cause: error });
    }
  }

  async createTask(input: { sourceProviderId: string; targetProviderId: string; documentIds: string[] }): Promise<BackgroundTask | undefined> {
    const providerIds = [...new Set([input.sourceProviderId, input.targetProviderId])].sort();
    const timestamp = new Date().toISOString();
    const taskId = randomUUID();
    try {
      return await sqliteDrizzle.transaction(async transaction => {
        const providers = await transaction.select({ id: storageProviders.id }).from(storageProviders)
          .where(inArray(storageProviders.id, providerIds)).orderBy(asc(storageProviders.id));
        if (providers.length !== providerIds.length) throw new Error('存储迁移源或目标驱动不存在');
        const [activeTask] = await transaction.select({ id: backgroundTasks.id }).from(backgroundTasks).where(and(
          eq(backgroundTasks.type, 'storage-migration'),
          sql`${backgroundTasks.status} IN ('queued', 'running')`,
          or(
            inArray(sql<string>`json_extract(${backgroundTasks.payloadJson}, '$.sourceProviderId')`, providerIds),
            inArray(sql<string>`json_extract(${backgroundTasks.payloadJson}, '$.targetProviderId')`, providerIds),
          ),
        )).limit(1);
        if (activeTask) return undefined;
        const [row] = await transaction.insert(backgroundTasks).values({
          id: taskId,
          type: 'storage-migration',
          status: 'queued',
          payloadJson: JSON.stringify(input),
          progress: 0,
          createdAt: timestamp,
          updatedAt: timestamp,
        }).returning();
        if (!row) throw new Error('INSERT RETURNING 未返回存储迁移任务');
        return mapMigrationTask(row);
      });
    } catch (error) {
      throw new Error(`创建 SQLite 存储迁移任务失败：${taskId}`, { cause: error });
    }
  }
}
