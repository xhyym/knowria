import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, or, sql } from 'drizzle-orm';
import type { PostgresDrizzleDatabase } from '../database/postgres-drizzle.ts';
import { backgroundTasks, storageObjects, storageProviders } from '../database/schema/postgres.ts';
import type { BackgroundTask, StorageProviderConfig } from '../../shared/contracts.ts';
import type { StorageObjectRecord } from './storage-object-types.ts';
import type { StorageMigrationRepository } from './storage-migration-repository.ts';
import { PostgresStorageProviderRepository } from './postgres-storage-provider-repository.ts';

/** 使用 PostgreSQL 读写迁移元数据，并以 provider 行锁阻止同一驱动并发迁移。 */
export class PostgresStorageMigrationRepository implements StorageMigrationRepository {
  private readonly storageProviderRepository: PostgresStorageProviderRepository;

  constructor(private readonly database: PostgresDrizzleDatabase) {
    this.storageProviderRepository = new PostgresStorageProviderRepository(database);
  }

  async findProvider(id: string): Promise<StorageProviderConfig | undefined> {
    return this.storageProviderRepository.findById(id);
  }

  async findActiveTask(sourceProviderId: string): Promise<BackgroundTask | undefined> {
    try {
      const [row] = await this.database.select().from(backgroundTasks).where(and(
        eq(backgroundTasks.type, 'storage-migration'),
        sql`${backgroundTasks.status} IN ('queued', 'running')`,
        sql`${backgroundTasks.payloadJson}::jsonb ->> 'sourceProviderId' = ${sourceProviderId}`,
      )).orderBy(desc(backgroundTasks.createdAt)).limit(1);
      return row ? this.mapMigrationTask(row) : undefined;
    } catch (error) {
      throw new Error(`查找 PostgreSQL 存储迁移任务失败：${sourceProviderId}`, { cause: error });
    }
  }

  async hasActiveTaskForProvider(providerId: string): Promise<boolean> {
    try {
      const [row] = await this.database.select({ id: backgroundTasks.id }).from(backgroundTasks).where(and(
        eq(backgroundTasks.type, 'storage-migration'),
        sql`${backgroundTasks.status} IN ('queued', 'running')`,
        or(
          sql`${backgroundTasks.payloadJson}::jsonb ->> 'sourceProviderId' = ${providerId}`,
          sql`${backgroundTasks.payloadJson}::jsonb ->> 'targetProviderId' = ${providerId}`,
        ),
      )).limit(1);
      return Boolean(row);
    } catch (error) {
      throw new Error(`检查 PostgreSQL 存储驱动迁移状态失败：${providerId}`, { cause: error });
    }
  }

  async listObjects(providerId: string): Promise<StorageObjectRecord[]> {
    try {
      const rows = await this.database.select().from(storageObjects).where(eq(storageObjects.providerId, providerId)).orderBy(asc(storageObjects.createdAt));
      return rows.map(row => ({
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
      }));
    } catch (error) {
      throw new Error(`读取 PostgreSQL 存储驱动对象列表失败：${providerId}`, { cause: error });
    }
  }

  async createTask(input: { sourceProviderId: string; targetProviderId: string; documentIds: string[] }): Promise<BackgroundTask | undefined> {
    const providerIds = [...new Set([input.sourceProviderId, input.targetProviderId])].sort();
    const timestamp = new Date().toISOString();
    const taskId = randomUUID();
    try {
      return await this.database.transaction(async transaction => {
        const lockedProviders = await transaction.select({ id: storageProviders.id }).from(storageProviders)
          .where(inArray(storageProviders.id, providerIds)).orderBy(asc(storageProviders.id)).for('update');
        if (lockedProviders.length !== providerIds.length) throw new Error('存储迁移源或目标驱动不存在');
        const [activeTask] = await transaction.select({ id: backgroundTasks.id }).from(backgroundTasks).where(and(
          eq(backgroundTasks.type, 'storage-migration'),
          sql`${backgroundTasks.status} IN ('queued', 'running')`,
          or(
            inArray(sql<string>`${backgroundTasks.payloadJson}::jsonb ->> 'sourceProviderId'`, providerIds),
            inArray(sql<string>`${backgroundTasks.payloadJson}::jsonb ->> 'targetProviderId'`, providerIds),
          ),
        )).limit(1);
        if (activeTask) return undefined;
        const payloadJson = JSON.stringify(input);
        const [row] = await transaction.insert(backgroundTasks).values({
          id: taskId,
          type: 'storage-migration',
          status: 'queued',
          payloadJson,
          progress: 0,
          createdAt: timestamp,
          updatedAt: timestamp,
        }).returning();
        if (!row) throw new Error('INSERT RETURNING 未返回存储迁移任务');
        return this.mapMigrationTask(row);
      });
    } catch (error) {
      throw new Error(`创建 PostgreSQL 存储迁移任务失败：${taskId}`, { cause: error });
    }
  }

  private mapMigrationTask(row: typeof backgroundTasks.$inferSelect): BackgroundTask {
    let parsed: unknown;
    try {
      parsed = JSON.parse(row.payloadJson) as unknown;
    } catch (error) {
      throw new Error(`解析 PostgreSQL 存储迁移任务负载失败：${row.id}`, { cause: error });
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`PostgreSQL 存储迁移负载格式无效：${row.id}`);
    const payload = parsed as Record<string, unknown>;
    if (typeof payload.sourceProviderId !== 'string' || typeof payload.targetProviderId !== 'string' || !Array.isArray(payload.documentIds)) {
      throw new Error(`PostgreSQL 存储迁移负载字段无效：${row.id}`);
    }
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
}
