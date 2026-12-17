import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import type { PostgresDrizzleDatabase } from '../database/postgres-drizzle.ts';
import { backgroundTasks, storageCleanupTasks, storageObjects, storageProviders } from '../database/schema/postgres.ts';
import { deleteCredential, getCredential, setCredential } from '../credential-store.ts';
import type { StorageProviderConfig } from '../../shared/contracts.ts';
import type { StorageProviderRepository } from './storage-provider-repository.ts';

type StorageProviderRow = typeof storageProviders.$inferSelect;
type PostgresTransaction = Parameters<Parameters<PostgresDrizzleDatabase['transaction']>[0]>[0];

function parseConfig(row: StorageProviderRow): StorageProviderConfig {
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.configJson) as unknown;
  } catch (error) {
    throw new Error(`解析 PostgreSQL 存储驱动配置失败：${row.id}`, { cause: error });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`PostgreSQL 存储驱动配置格式无效：${row.id}`);
  const stored = parsed as StorageProviderConfig;
  return {
    ...stored,
    id: row.id,
    kind: row.kind as StorageProviderConfig['kind'],
    enabled: row.enabled === 1,
    isDefault: row.isDefault === 1,
    accessKeyId: getCredential(`storage.${row.id}.accessKeyId`) ?? stored.accessKeyId ?? '',
    secretAccessKey: getCredential(`storage.${row.id}.secretAccessKey`) ?? stored.secretAccessKey ?? '',
  };
}

function safeConfig(config: StorageProviderConfig): string {
  return JSON.stringify({ ...config, accessKeyId: '', secretAccessKey: '' });
}

async function assertNoActiveMigration(transaction: PostgresTransaction, providerIds: string[]): Promise<void> {
  const sourceProviderId = sql<string>`${backgroundTasks.payloadJson}::jsonb ->> 'sourceProviderId'`;
  const targetProviderId = sql<string>`${backgroundTasks.payloadJson}::jsonb ->> 'targetProviderId'`;
  const [migration] = await transaction.select({ id: backgroundTasks.id }).from(backgroundTasks).where(and(
    eq(backgroundTasks.type, 'storage-migration'),
    sql`${backgroundTasks.status} IN ('queued', 'running')`,
    or(inArray(sourceProviderId, providerIds), inArray(targetProviderId, providerIds)),
  )).limit(1);
  if (migration) throw new Error('存储驱动正在参与文件迁移，任务完成后才能修改或移除');
}

/** 通过 PostgreSQL + Drizzle 保存存储配置，访问密钥仍交给凭据存储管理。 */
export class PostgresStorageProviderRepository implements StorageProviderRepository {
  constructor(private readonly database: PostgresDrizzleDatabase) {}

  async list(): Promise<StorageProviderConfig[]> {
    try {
      const rows = await this.database.select().from(storageProviders).orderBy(desc(storageProviders.createdAt));
      return rows.map(parseConfig);
    } catch (error) {
      throw new Error('读取 PostgreSQL 存储驱动列表失败', { cause: error });
    }
  }

  async findById(id: string): Promise<StorageProviderConfig | undefined> {
    try {
      const [row] = await this.database.select().from(storageProviders).where(eq(storageProviders.id, id)).limit(1);
      return row ? parseConfig(row) : undefined;
    } catch (error) {
      throw new Error(`读取 PostgreSQL 存储驱动失败：${id}`, { cause: error });
    }
  }

  async save(config: StorageProviderConfig): Promise<StorageProviderConfig> {
    const timestamp = new Date().toISOString();
    try {
      await this.database.transaction(async transaction => {
        const [existing] = await transaction.select().from(storageProviders).where(eq(storageProviders.id, config.id)).for('update');
        if (existing) await assertNoActiveMigration(transaction, [config.id]);
        if (config.isDefault) {
          await transaction.update(storageProviders).set({ isDefault: 0, updatedAt: timestamp });
          await transaction.update(storageProviders).set({
            configJson: sql`jsonb_set(${storageProviders.configJson}::jsonb, '{isDefault}', 'false'::jsonb)::text`,
          });
        }
        await transaction.insert(storageProviders).values({
          id: config.id,
          kind: config.kind,
          configJson: safeConfig(config),
          enabled: config.enabled ? 1 : 0,
          isDefault: config.isDefault ? 1 : 0,
          createdAt: existing?.createdAt ?? timestamp,
          updatedAt: timestamp,
        }).onConflictDoUpdate({
          target: storageProviders.id,
          set: {
            kind: config.kind,
            configJson: safeConfig(config),
            enabled: config.enabled ? 1 : 0,
            isDefault: config.isDefault ? 1 : 0,
            updatedAt: timestamp,
          },
        });
      });
      setCredential(`storage.${config.id}.accessKeyId`, config.accessKeyId ?? '');
      setCredential(`storage.${config.id}.secretAccessKey`, config.secretAccessKey ?? '');
      return config;
    } catch (error) {
      throw new Error(`保存 PostgreSQL 存储驱动配置失败：${config.id}`, { cause: error });
    }
  }

  async setDefault(id: string): Promise<StorageProviderConfig | undefined> {
    try {
      const config = await this.database.transaction(async transaction => {
        const [row] = await transaction.select().from(storageProviders).where(eq(storageProviders.id, id)).for('update');
        if (!row || row.enabled !== 1) return undefined;
        const current = parseConfig(row);
        const updated = { ...current, isDefault: true, accessKeyId: '', secretAccessKey: '' };
        const timestamp = new Date().toISOString();
        await transaction.update(storageProviders).set({ isDefault: 0, updatedAt: timestamp });
        await transaction.update(storageProviders).set({
          isDefault: 1,
          configJson: safeConfig(updated),
          updatedAt: timestamp,
        }).where(eq(storageProviders.id, id));
        return { ...updated, accessKeyId: current.accessKeyId, secretAccessKey: current.secretAccessKey };
      });
      return config;
    } catch (error) {
      throw new Error(`设置 PostgreSQL 默认存储驱动失败：${id}`, { cause: error });
    }
  }

  async delete(id: string): Promise<boolean> {
    try {
      const deleted = await this.database.transaction(async transaction => {
        const [provider] = await transaction.select().from(storageProviders).where(eq(storageProviders.id, id)).for('update');
        if (!provider || provider.isDefault === 1) return false;
        await assertNoActiveMigration(transaction, [id]);
        const [reference] = await transaction.select({ id: storageObjects.id }).from(storageObjects)
          .where(eq(storageObjects.providerId, id)).limit(1);
        const [cleanup] = await transaction.select({ id: storageCleanupTasks.id }).from(storageCleanupTasks)
          .where(eq(storageCleanupTasks.providerId, id)).limit(1);
        if (reference || cleanup) throw new Error('此存储仍有关联文档或待清理文件，完成迁移和清理后才能移除');
        return (await transaction.delete(storageProviders).where(and(
          eq(storageProviders.id, id), eq(storageProviders.isDefault, 0),
        )).returning({ id: storageProviders.id })).length > 0;
      });
      if (deleted) {
        deleteCredential(`storage.${id}.accessKeyId`);
        deleteCredential(`storage.${id}.secretAccessKey`);
      }
      return deleted;
    } catch (error) {
      throw new Error(`删除 PostgreSQL 存储驱动失败：${id}`, { cause: error });
    }
  }
}
