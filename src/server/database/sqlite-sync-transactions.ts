import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { DatabaseSync } from 'node:sqlite';
import type { SyncApplyResult, SyncChange, SyncConflict, SyncConflictResolutionResult, SyncEntityType, SyncJsonValue, SyncOperation } from '../sync/types.ts';

export type SqliteSyncDatabase = Pick<DatabaseSync, 'exec' | 'prepare'>;
let configuredDatabase: SqliteSyncDatabase | undefined;
const syncDeviceContext = new AsyncLocalStorage<string>();

export function configureSqliteSyncDatabase(database: SqliteSyncDatabase): void {
  if (configuredDatabase && configuredDatabase !== database) throw new Error('SQLite 同步事务模块已绑定到其他数据库连接');
  configuredDatabase = database;
}

/** 在调用方 Drizzle 事务内记录修订，所有适配器共享同一 SQLite 连接。 */
export function appendConfiguredSyncChangeInTransaction(input: Parameters<typeof appendSyncChangeInTransaction>[1]): SyncChange {
  if (!configuredDatabase) throw new Error('SQLite 同步事务数据库尚未初始化');
  return appendSyncChangeInTransaction(configuredDatabase, input);
}

/** 将当前请求的设备身份传递到同一异步调用链内的本地修订。 */
export function runWithSyncDeviceId<T>(deviceId: string | undefined, operation: () => Promise<T>): Promise<T> {
  return deviceId ? syncDeviceContext.run(deviceId, operation) : operation();
}

/** 首次写入时为本地实例分配稳定设备 ID，并保存在设置表中。 */
export function getLocalSyncDeviceId(database: SqliteSyncDatabase): string {
  const row = database.prepare("SELECT value_json FROM app_settings WHERE key='sync_device_id'").get() as { value_json: string } | undefined;
  if (row) {
    try {
      const value: unknown = JSON.parse(row.value_json);
      if (typeof value === 'string' && value.trim()) return value;
    } catch (error) {
      throw new Error('解析 SQLite 本地同步设备 ID 失败', { cause: error });
    }
  }
  const deviceId = randomUUID();
  database.prepare("INSERT INTO app_settings(key,value_json,updated_at) VALUES('sync_device_id',?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at")
    .run(JSON.stringify(deviceId), new Date().toISOString());
  return deviceId;
}

/** 在调用方事务内写入同步日志和最新实体版本。 */
export function appendSyncChangeInTransaction(database: SqliteSyncDatabase, input: {
  workspaceId: string;
  entityType: SyncEntityType;
  entityId: string;
  operation: SyncOperation;
  data?: Record<string, SyncJsonValue>;
  baseRevision?: number;
  deviceId?: string;
  updatedAt?: string;
}): SyncChange {
  const latest = database.prepare('SELECT revision FROM sync_entity_versions WHERE workspace_id=? AND entity_type=? AND entity_id=?')
    .get(input.workspaceId, input.entityType, input.entityId) as { revision: number } | undefined;
  const baseRevision = input.baseRevision ?? latest?.revision ?? 0;
  const currentRevision = latest?.revision ?? 0;
  if (baseRevision !== currentRevision) {
    throw new Error(`同步变更基线已过期：${input.entityType}/${input.entityId}，期望 ${currentRevision}，收到 ${baseRevision}`);
  }
  const revision = {
    revision: baseRevision + 1,
    deviceId: input.deviceId ?? syncDeviceContext.getStore() ?? getLocalSyncDeviceId(database),
    updatedAt: input.updatedAt ?? new Date().toISOString(),
  };
  const change: SyncChange = {
    changeId: randomUUID(),
    workspaceId: input.workspaceId,
    entityType: input.entityType,
    entityId: input.entityId,
    operation: input.operation,
    baseRevision,
    revision,
    ...(input.data ? { data: input.data } : {}),
  };
  const dataJson = input.data ? JSON.stringify(input.data) : null;
  database.prepare('INSERT INTO sync_changes(change_id,workspace_id,entity_type,entity_id,operation,base_revision,revision,device_id,updated_at,data_json) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(change.changeId, change.workspaceId, change.entityType, change.entityId, change.operation, change.baseRevision, revision.revision, revision.deviceId, revision.updatedAt, dataJson);
  database.prepare('INSERT INTO sync_entity_versions(workspace_id,entity_type,entity_id,revision,device_id,operation,updated_at,data_json,change_id) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(workspace_id,entity_type,entity_id) DO UPDATE SET revision=excluded.revision,device_id=excluded.device_id,operation=excluded.operation,updated_at=excluded.updated_at,data_json=excluded.data_json,change_id=excluded.change_id')
    .run(change.workspaceId, change.entityType, change.entityId, revision.revision, revision.deviceId, change.operation, revision.updatedAt, dataJson, change.changeId);
  return change;
}

/** 单独追加一条本地同步变更，供未参与其他领域写入的仓储操作使用。 */
export function appendSyncChange(database: SqliteSyncDatabase, input: Parameters<typeof appendSyncChangeInTransaction>[1]): SyncChange {
  database.exec('BEGIN IMMEDIATE');
  try {
    const change = appendSyncChangeInTransaction(database, input);
    database.exec('COMMIT');
    return change;
  } catch (error) {
    database.exec('ROLLBACK');
    throw new Error(`追加 SQLite 同步变更失败：${input.entityType}/${input.entityId}`, { cause: error });
  }
}

function mapStoredSyncChange(row: Record<string, unknown>): SyncChange {
  let data: Record<string, SyncJsonValue> | undefined;
  if (typeof row.data_json === 'string') {
    try {
      const parsed: unknown = JSON.parse(row.data_json);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) data = parsed as Record<string, SyncJsonValue>;
    } catch (error) {
      throw new Error(`解析 SQLite 同步快照失败：${String(row.entity_type)}/${String(row.entity_id)}`, { cause: error });
    }
  }
  const revision = Number(row.revision);
  const baseRevision = row.base_revision === undefined ? revision - 1 : Number(row.base_revision);
  return {
    changeId: String(row.change_id), workspaceId: String(row.workspace_id),
    entityType: String(row.entity_type) as SyncEntityType, entityId: String(row.entity_id),
    operation: String(row.operation) as SyncOperation, baseRevision,
    revision: { revision, deviceId: String(row.device_id), updatedAt: String(row.updated_at) },
    ...(data && Object.keys(data).length ? { data } : {}),
  };
}

/** 从实体版本表读取最新修订，日志压缩后仍可恢复墓碑版本。 */
export function getLatestSyncChange(database: SqliteSyncDatabase, workspaceId: string, entityType: SyncEntityType, entityId: string): SyncChange | undefined {
  const row = database.prepare('SELECT change_id,workspace_id,entity_type,entity_id,operation,base_revision,revision,device_id,updated_at,data_json FROM sync_changes WHERE change_id=(SELECT change_id FROM sync_entity_versions WHERE workspace_id=? AND entity_type=? AND entity_id=?)')
    .get(workspaceId, entityType, entityId) as Record<string, unknown> | undefined;
  if (row) return mapStoredSyncChange(row);
  const compacted = database.prepare('SELECT workspace_id,entity_type,entity_id,operation,revision,device_id,updated_at,data_json,change_id FROM sync_entity_versions WHERE workspace_id=? AND entity_type=? AND entity_id=?')
    .get(workspaceId, entityType, entityId) as Record<string, unknown> | undefined;
  return compacted ? mapStoredSyncChange(compacted) : undefined;
}

/** 仅清理所有受信设备确认过的过期删除日志，并保留实体版本墓碑。 */
export function cleanupSyncTombstones(database: SqliteSyncDatabase, input: { retentionBefore: string; limit: number }): number {
  const limit = Math.max(1, Math.min(5000, Math.trunc(input.limit)));
  database.exec('BEGIN IMMEDIATE');
  try {
    const candidates = database.prepare(`
      SELECT c.sequence
      FROM sync_changes c
      WHERE c.operation='delete' AND c.updated_at < ?
        AND EXISTS (
          SELECT 1 FROM sync_devices d
          INNER JOIN workspace_members m ON m.workspace_id=c.workspace_id AND m.user_id=d.user_id
          WHERE d.status='trusted'
        )
        AND NOT EXISTS (
          SELECT 1 FROM sync_devices d
          INNER JOIN workspace_members m ON m.workspace_id=c.workspace_id AND m.user_id=d.user_id
          WHERE d.status='pending'
        )
        AND c.sequence <= (
          SELECT MIN(COALESCE(cursor.position, 0))
          FROM sync_devices d
          INNER JOIN workspace_members m ON m.workspace_id=c.workspace_id AND m.user_id=d.user_id
          LEFT JOIN sync_device_cursors cursor
            ON cursor.device_id=d.device_id AND cursor.user_id=d.user_id AND cursor.workspace_id=c.workspace_id
          WHERE d.status='trusted'
        )
      ORDER BY c.sequence
      LIMIT ?
    `).all(input.retentionBefore, limit) as Array<{ sequence: number }>;
    let deleted = 0;
    const remove = database.prepare("DELETE FROM sync_changes WHERE sequence=? AND operation='delete'");
    for (const candidate of candidates) deleted += Number(remove.run(candidate.sequence).changes);
    database.exec('COMMIT');
    return deleted;
  } catch (error) {
    database.exec('ROLLBACK');
    throw new Error('清理 SQLite 同步墓碑失败', { cause: error });
  }
}

function syncJsonValuesEqual(left: SyncJsonValue | undefined, right: SyncJsonValue | undefined): boolean {
  if (left === right) return true;
  if (left === undefined || right === undefined || left === null || right === null || typeof left !== 'object' || typeof right !== 'object') return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((value, index) => syncJsonValuesEqual(value, right[index]));
  }
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  return leftKeys.length === rightKeys.length && leftKeys.every((key, index) => key === rightKeys[index] && syncJsonValuesEqual(left[key]!, right[key]!));
}

function saveConflictInTransaction(database: SqliteSyncDatabase, conflict: SyncConflict): void {
  database.prepare('INSERT INTO sync_conflicts(conflict_id,workspace_id,entity_type,entity_id,local_change_json,remote_change_json,detected_at,resolved_at,resolution) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(conflict_id) DO UPDATE SET workspace_id=excluded.workspace_id,entity_type=excluded.entity_type,entity_id=excluded.entity_id,local_change_json=excluded.local_change_json,remote_change_json=excluded.remote_change_json,detected_at=excluded.detected_at,resolved_at=excluded.resolved_at,resolution=excluded.resolution')
    .run(conflict.conflictId, conflict.workspaceId, conflict.entityType, conflict.entityId, JSON.stringify(conflict.local), JSON.stringify(conflict.remote), conflict.detectedAt, conflict.resolvedAt ?? null, conflict.resolution ?? null);
}

/** 在现有事务内应用快照、记录本地修订，并保存远端幂等回执。 */
export function applyRemoteSyncChangeInTransaction(database: SqliteSyncDatabase, change: SyncChange, helpers: {
  getLatest(workspaceId: string, entityType: SyncEntityType, entityId: string): SyncChange | undefined;
  applyEntityState(change: SyncChange): void;
  now(): string;
}): SyncApplyResult {
  const receipt = database.prepare('SELECT status,conflict_id FROM sync_remote_receipts WHERE change_id=? AND workspace_id=?')
    .get(change.changeId, change.workspaceId) as { status: 'applied' | 'conflict'; conflict_id: string | null } | undefined;
  const current = helpers.getLatest(change.workspaceId, change.entityType, change.entityId);
  const currentRevision = current?.revision.revision ?? 0;
  if (receipt?.status === 'applied') return { status: 'duplicate', currentRevision };
  if (receipt?.status === 'conflict') {
    if (!current) throw new Error(`已记录的同步冲突找不到本地实体版本：${change.entityType}/${change.entityId}`);
    return { status: 'conflict', current, ...(receipt.conflict_id ? { conflictId: receipt.conflict_id } : {}) };
  }
  if (current && current.revision.revision === change.revision.revision
    && current.revision.deviceId === change.revision.deviceId
    && current.revision.updatedAt === change.revision.updatedAt
    && current.operation === change.operation && syncJsonValuesEqual(current.data, change.data)) {
    database.prepare("INSERT INTO sync_remote_receipts(change_id,workspace_id,status,local_change_id,received_at) VALUES(?,?,'applied',?,?)")
      .run(change.changeId, change.workspaceId, current.changeId, helpers.now());
    return { status: 'duplicate', currentRevision };
  }
  if (current?.operation === 'delete' && change.operation === 'delete') {
    // 父级删除可能已级联写入子实体 tombstone，同一实体的并发删除按幂等删除处理。
    database.prepare("INSERT INTO sync_remote_receipts(change_id,workspace_id,status,local_change_id,received_at) VALUES(?,?,'applied',?,?)")
      .run(change.changeId, change.workspaceId, current.changeId, helpers.now());
    return { status: 'duplicate', currentRevision };
  }
  if (change.baseRevision !== currentRevision) {
    if (!current) throw new Error(`远端同步基线无效且缺少本地版本：${change.entityType}/${change.entityId}`);
    const conflict: SyncConflict = {
      conflictId: randomUUID(), workspaceId: change.workspaceId, entityType: change.entityType,
      entityId: change.entityId, local: current, remote: change, detectedAt: helpers.now(),
    };
    saveConflictInTransaction(database, conflict);
    database.prepare("INSERT INTO sync_remote_receipts(change_id,workspace_id,status,conflict_id,received_at) VALUES(?,?,'conflict',?,?)")
      .run(change.changeId, change.workspaceId, conflict.conflictId, conflict.detectedAt);
    return { status: 'conflict', current, conflictId: conflict.conflictId };
  }
  helpers.applyEntityState(change);
  const applied = appendSyncChangeInTransaction(database, {
    workspaceId: change.workspaceId, entityType: change.entityType, entityId: change.entityId,
    operation: change.operation, ...(change.data ? { data: change.data } : {}), baseRevision: currentRevision,
    deviceId: change.revision.deviceId, updatedAt: change.revision.updatedAt,
  });
  database.prepare("INSERT INTO sync_remote_receipts(change_id,workspace_id,status,local_change_id,received_at) VALUES(?,?,'applied',?,?)")
    .run(change.changeId, change.workspaceId, applied.changeId, helpers.now());
  return { status: 'applied', currentRevision: currentRevision + 1 };
}

/** 在同一事务中应用已选冲突版本、追加新修订并关闭冲突。 */
export function resolveSyncConflictInTransaction(database: SqliteSyncDatabase, input: {
  workspaceId: string;
  conflictId: string;
  resolution: NonNullable<SyncConflict['resolution']>;
  resolvedAt: string;
  mergedData?: Record<string, SyncJsonValue>;
}, helpers: {
  getLatest(workspaceId: string, entityType: SyncEntityType, entityId: string): SyncChange | undefined;
  applyEntityState(change: SyncChange): void;
  deviceId: string;
}): SyncConflictResolutionResult | undefined {
  const row = database.prepare('SELECT * FROM sync_conflicts WHERE workspace_id=? AND conflict_id=? AND resolved_at IS NULL')
    .get(input.workspaceId, input.conflictId) as Record<string, unknown> | undefined;
  if (!row) return undefined;
  let local: SyncChange;
  let remote: SyncChange;
  try {
    local = JSON.parse(String(row.local_change_json)) as SyncChange;
    remote = JSON.parse(String(row.remote_change_json)) as SyncChange;
  } catch (error) {
    throw new Error(`解析 SQLite 同步冲突快照失败：${input.conflictId}`, { cause: error });
  }
  const conflict: SyncConflict = {
    conflictId: String(row.conflict_id), workspaceId: String(row.workspace_id), entityType: String(row.entity_type) as SyncEntityType,
    entityId: String(row.entity_id), local, remote, detectedAt: String(row.detected_at),
  };
  if ((input.resolution === 'manual' || input.resolution === 'merged') && !input.mergedData) throw new Error('合并解决冲突必须提供合并后的数据');
  const source = input.resolution === 'remote' ? conflict.remote : conflict.local;
  const operation: SyncOperation = input.resolution === 'manual' || input.resolution === 'merged' ? 'upsert' : source.operation;
  const data = input.resolution === 'manual' || input.resolution === 'merged' ? input.mergedData : source.data;
  const selectedChange: SyncChange = { ...source, operation, ...(data ? { data } : {}) };
  helpers.applyEntityState(selectedChange);
  const latest = helpers.getLatest(conflict.workspaceId, conflict.entityType, conflict.entityId);
  const change = appendSyncChangeInTransaction(database, {
    workspaceId: conflict.workspaceId, entityType: conflict.entityType, entityId: conflict.entityId,
    operation, ...(data ? { data } : {}), baseRevision: latest?.revision.revision ?? 0,
    deviceId: helpers.deviceId, updatedAt: input.resolvedAt,
  });
  database.prepare('UPDATE sync_conflicts SET resolution=?,resolved_at=? WHERE workspace_id=? AND conflict_id=? AND resolved_at IS NULL')
    .run(input.resolution, input.resolvedAt, input.workspaceId, input.conflictId);
  return { conflict: { ...conflict, resolution: input.resolution, resolvedAt: input.resolvedAt }, change };
}
