import { and, eq, inArray } from 'drizzle-orm';
import type { StorageProviderConfig } from '../../shared/contracts.ts';
import { deleteCredential, getCredential, setCredential } from '../credential-store.ts';
import { sqliteDrizzle } from '../database/sqlite-drizzle.ts';
import { backgroundTasks, storageCleanupTasks, storageObjects, storageProviders } from '../database/schema/sqlite.ts';
import type { StorageProviderRepository } from './storage-provider-repository.ts';

type StorageProviderRow = typeof storageProviders.$inferSelect;

function parseConfig(row: StorageProviderRow): StorageProviderConfig {
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.configJson) as unknown;
  } catch (error) {
    throw new Error(`解析 SQLite 存储驱动配置失败：${row.id}`, { cause: error });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`SQLite 存储驱动配置格式无效：${row.id}`);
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

function hasProviderId(payloadJson: string, providerIds: Set<string>): boolean {
  try {
    const payload: unknown = JSON.parse(payloadJson);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
    const record = payload as Record<string, unknown>;
    return (typeof record.sourceProviderId === 'string' && providerIds.has(record.sourceProviderId))
      || (typeof record.targetProviderId === 'string' && providerIds.has(record.targetProviderId));
  } catch (error) {
    throw new Error('解析 SQLite 存储迁移任务负载失败', { cause: error });
  }
}

async function assertNoActiveMigration(providerIds: string[]): Promise<void> {
  const providerIdSet = new Set(providerIds);
  const rows = await sqliteDrizzle.select({ payloadJson: backgroundTasks.payloadJson })
    .from(backgroundTasks)
    .where(and(
      eq(backgroundTasks.type, 'storage-migration'),
      inArray(backgroundTasks.status, ['queued', 'running']),
    ));
  if (rows.some(row => hasProviderId(row.payloadJson, providerIdSet))) {
    throw new Error('存储驱动正在参与文件迁移，任务完成后才能修改或移除');
  }
}

/** 使用 Drizzle 保存存储驱动，访问密钥继续由系统凭据库保护。 */
export class SqliteStorageProviderRepository implements StorageProviderRepository {
  async list(): Promise<StorageProviderConfig[]> {
    try {
      const rows = await sqliteDrizzle.select().from(storageProviders).orderBy(storageProviders.createdAt);
      return rows.map(parseConfig);
    } catch (error) {
      throw new Error('读取 SQLite 存储驱动列表失败', { cause: error });
    }
  }

  async findById(id: string): Promise<StorageProviderConfig | undefined> {
    try {
      const [row] = await sqliteDrizzle.select().from(storageProviders).where(eq(storageProviders.id, id)).limit(1);
      return row ? parseConfig(row) : undefined;
    } catch (error) {
      throw new Error(`读取 SQLite 存储驱动失败：${id}`, { cause: error });
    }
  }

  async save(config: StorageProviderConfig): Promise<StorageProviderConfig> {
    const timestamp = new Date().toISOString();
    try {
      const [existing] = await sqliteDrizzle.select().from(storageProviders).where(eq(storageProviders.id, config.id)).limit(1);
      if (existing) await assertNoActiveMigration([config.id]);
      await sqliteDrizzle.transaction(async transaction => {
        if (config.isDefault) {
          await transaction.update(storageProviders).set({ isDefault: 0, updatedAt: timestamp });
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
      throw new Error(`保存 SQLite 存储驱动配置失败：${config.id}`, { cause: error });
    }
  }

  async setDefault(id: string): Promise<StorageProviderConfig | undefined> {
    try {
      const current = await this.findById(id);
      if (!current || !current.enabled) return undefined;
      const timestamp = new Date().toISOString();
      await sqliteDrizzle.transaction(async transaction => {
        await transaction.update(storageProviders).set({ isDefault: 0, updatedAt: timestamp });
        await transaction.update(storageProviders).set({ isDefault: 1, updatedAt: timestamp }).where(eq(storageProviders.id, id));
      });
      return { ...current, isDefault: true };
    } catch (error) {
      throw new Error(`设置 SQLite 默认存储驱动失败：${id}`, { cause: error });
    }
  }

  async delete(id: string): Promise<boolean> {
    try {
      const deleted = await sqliteDrizzle.transaction(async transaction => {
        const [provider] = await transaction.select().from(storageProviders).where(eq(storageProviders.id, id)).limit(1);
        if (!provider || provider.isDefault === 1) return false;
        await assertNoActiveMigration([id]);
        const [reference] = await transaction.select({ id: storageObjects.id }).from(storageObjects).where(eq(storageObjects.providerId, id)).limit(1);
        const [cleanup] = await transaction.select({ id: storageCleanupTasks.id }).from(storageCleanupTasks).where(eq(storageCleanupTasks.providerId, id)).limit(1);
        if (reference || cleanup) throw new Error('此存储仍有关联文档或待清理文件，完成迁移和清理后才能移除');
        return (await transaction.delete(storageProviders).where(and(eq(storageProviders.id, id), eq(storageProviders.isDefault, 0))).returning({ id: storageProviders.id })).length > 0;
      });
      if (deleted) {
        deleteCredential(`storage.${id}.accessKeyId`);
        deleteCredential(`storage.${id}.secretAccessKey`);
      }
      return deleted;
    } catch (error) {
      throw new Error(`删除 SQLite 存储驱动失败：${id}`, { cause: error });
    }
  }
}
