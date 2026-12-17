import { asc, desc, eq, gt, and } from 'drizzle-orm';
import type { DatabaseSync } from 'node:sqlite';
import {
  appendSyncChange,
  appendSyncChangeInTransaction,
  applyRemoteSyncChangeInTransaction,
  cleanupSyncTombstones,
  getLatestSyncChange,
  getLocalSyncDeviceId,
  resolveSyncConflictInTransaction,
} from '../database/sqlite-sync-transactions.ts';
import { applySqliteSyncEntityState } from '../database/sqlite-sync-snapshot-applier.ts';
import { getConfiguredSqliteSyncSnapshotReader, readNoteSyncData } from '../database/sqlite-sync-snapshots.ts';
import { sqliteDrizzle } from '../database/sqlite-drizzle.ts';
import { syncChanges, syncConflicts, syncEntityVersions } from '../database/schema/sqlite.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { SyncRepository } from './sync-repository.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { SyncApplyResult, SyncBatch, SyncChange, SyncConflict, SyncConflictResolutionResult, SyncCursor, SyncEntityType, SyncJsonValue, SyncOperation } from '../sync/types.ts';

type SqliteSyncDatabase = Pick<DatabaseSync, 'exec' | 'prepare'>;

function parseSyncJson<T>(value: string, context: string): T {
  try {
    return JSON.parse(value) as T;
  } catch (error) {
    throw new Error(`解析 SQLite ${context} 失败`, { cause: error });
  }
}

function mapChange(row: typeof syncChanges.$inferSelect): SyncChange {
  const data = row.dataJson ? parseSyncJson<Record<string, SyncJsonValue>>(row.dataJson, '同步变更数据') : undefined;
  return {
    changeId: row.changeId,
    workspaceId: row.workspaceId,
    entityType: row.entityType as SyncEntityType,
    entityId: row.entityId,
    operation: row.operation as SyncOperation,
    baseRevision: row.baseRevision,
    revision: { revision: row.revision, deviceId: row.deviceId, updatedAt: row.updatedAt },
    ...(data && Object.keys(data).length > 0 ? { data } : {}),
  };
}

function mapConflict(row: typeof syncConflicts.$inferSelect): SyncConflict {
  return {
    conflictId: row.conflictId,
    workspaceId: row.workspaceId,
    entityType: row.entityType as SyncEntityType,
    entityId: row.entityId,
    local: parseSyncJson<SyncChange>(row.localChangeJson, '本地冲突快照'),
    remote: parseSyncJson<SyncChange>(row.remoteChangeJson, '远端冲突快照'),
    detectedAt: row.detectedAt,
    ...(row.resolvedAt ? { resolvedAt: row.resolvedAt } : {}),
    ...(row.resolution ? { resolution: row.resolution as SyncConflict['resolution'] } : {}),
  };
}

function normalizePosition(position: string): number {
  const parsed = Number(position);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

/** SQLite 同步记录通过 Drizzle 查询，变更应用由同步事务与快照适配模块共同完成。 */
export class SqliteSyncRepository implements SyncRepository {
  constructor(private readonly database: SqliteSyncDatabase) {}

  private applySnapshot(change: SyncChange): void {
    const snapshots = getConfiguredSqliteSyncSnapshotReader();
    applySqliteSyncEntityState(this.database, change, {
      noteSyncData: readNoteSyncData,
      appendSyncChange: input => appendSyncChangeInTransaction(this.database, input),
      ensureSyncUser: snapshots.ensureSyncUser,
      enqueueStorageCleanup: snapshots.enqueueStorageCleanup,
      deleteSyncedDocument: snapshots.deleteSyncedDocument,
    });
  }

  async appendLocalChange(input: { workspaceId: string; entityType: SyncEntityType; entityId: string; operation: SyncOperation; data?: Record<string, SyncJsonValue>; baseRevision?: number }): Promise<SyncChange> {
    try {
      return appendSyncChange(this.database, input);
    } catch (error) {
      throw new Error(`追加 SQLite 同步变更失败：${input.entityType}/${input.entityId}`, { cause: error });
    }
  }

  async readSince(cursor: SyncCursor, limit: number): Promise<SyncBatch> {
    const safeLimit = Math.max(1, Math.min(500, Math.trunc(limit)));
    const position = normalizePosition(cursor.position);
    try {
      const rows = await sqliteDrizzle.select().from(syncChanges)
        .where(and(eq(syncChanges.workspaceId, cursor.workspaceId), gt(syncChanges.sequence, position)))
        .orderBy(asc(syncChanges.sequence)).limit(safeLimit + 1);
      const hasMore = rows.length > safeLimit;
      const selected = hasMore ? rows.slice(0, safeLimit) : rows;
      return {
        cursor: { workspaceId: cursor.workspaceId, position: selected.length ? String(selected[selected.length - 1]!.sequence) : String(position) },
        changes: selected.map(mapChange),
        hasMore,
      };
    } catch (error) {
      throw new Error(`读取 SQLite 同步变更失败：${cursor.workspaceId}`, { cause: error });
    }
  }

  async getLatest(workspaceId: string, entityType: SyncEntityType, entityId: string): Promise<SyncChange | undefined> {
    try {
      const [version] = await sqliteDrizzle.select().from(syncEntityVersions).where(and(
        eq(syncEntityVersions.workspaceId, workspaceId),
        eq(syncEntityVersions.entityType, entityType),
        eq(syncEntityVersions.entityId, entityId),
      )).limit(1);
      if (!version) return undefined;
      const [change] = await sqliteDrizzle.select().from(syncChanges).where(eq(syncChanges.changeId, version.changeId)).limit(1);
      if (change) return mapChange(change);
      // 已压缩的删除日志仍保留在实体版本表中，用它阻止旧设备复活实体。
      const data = version.dataJson ? parseSyncJson<Record<string, SyncJsonValue>>(version.dataJson, '压缩后的同步版本') : undefined;
      return {
        changeId: version.changeId,
        workspaceId: version.workspaceId,
        entityType: version.entityType as SyncEntityType,
        entityId: version.entityId,
        operation: version.operation as SyncOperation,
        baseRevision: version.revision - 1,
        revision: { revision: version.revision, deviceId: version.deviceId, updatedAt: version.updatedAt },
        ...(data && Object.keys(data).length > 0 ? { data } : {}),
      };
    } catch (error) {
      throw new Error(`读取 SQLite 最新同步版本失败：${entityType}/${entityId}`, { cause: error });
    }
  }

  async applyRemoteChange(change: SyncChange): Promise<SyncApplyResult> {
    this.database.exec('BEGIN IMMEDIATE');
    try {
      const result = applyRemoteSyncChangeInTransaction(this.database, change, {
        getLatest: (workspaceId, entityType, entityId) => getLatestSyncChange(this.database, workspaceId, entityType, entityId),
        applyEntityState: snapshot => this.applySnapshot(snapshot),
        now: () => new Date().toISOString(),
      });
      this.database.exec('COMMIT');
      return result;
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw new Error(`应用 SQLite 远端同步变更失败：${change.entityType}/${change.entityId}`, { cause: error });
    }
  }

  async applyRemoteWorkspaceBootstrap(workspaceChange: SyncChange, ownerMembershipChange: SyncChange): Promise<{ workspace: SyncApplyResult; membership: SyncApplyResult }> {
    if (workspaceChange.workspaceId !== ownerMembershipChange.workspaceId
      || workspaceChange.entityType !== 'workspace'
      || ownerMembershipChange.entityType !== 'workspace-member') {
      throw new Error('首次同步的工作区和所有者变更类型或归属不匹配');
    }
    this.database.exec('BEGIN IMMEDIATE');
    try {
      const helpers = {
        getLatest: (workspaceId: string, entityType: SyncEntityType, entityId: string) => getLatestSyncChange(this.database, workspaceId, entityType, entityId),
        applyEntityState: (snapshot: SyncChange) => this.applySnapshot(snapshot),
        now: () => new Date().toISOString(),
      };
      const workspace = applyRemoteSyncChangeInTransaction(this.database, workspaceChange, helpers);
      if (workspace.status === 'conflict') throw new Error(`首次同步工作区发生修订冲突：${workspaceChange.entityId}`);
      const membership = applyRemoteSyncChangeInTransaction(this.database, ownerMembershipChange, helpers);
      if (membership.status === 'conflict') throw new Error(`首次同步所有者成员记录发生修订冲突：${ownerMembershipChange.entityId}`);
      this.database.exec('COMMIT');
      return { workspace, membership };
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw new Error(`原子应用 SQLite 同步工作区失败：${workspaceChange.entityId}`, { cause: error });
    }
  }

  async saveConflict(conflict: SyncConflict): Promise<void> {
    try {
      await sqliteDrizzle.insert(syncConflicts).values({
        conflictId: conflict.conflictId,
        workspaceId: conflict.workspaceId,
        entityType: conflict.entityType,
        entityId: conflict.entityId,
        localChangeJson: JSON.stringify(conflict.local),
        remoteChangeJson: JSON.stringify(conflict.remote),
        detectedAt: conflict.detectedAt,
        resolvedAt: conflict.resolvedAt ?? null,
        resolution: conflict.resolution ?? null,
      }).onConflictDoUpdate({
        target: syncConflicts.conflictId,
        set: {
          workspaceId: conflict.workspaceId,
          entityType: conflict.entityType,
          entityId: conflict.entityId,
          localChangeJson: JSON.stringify(conflict.local),
          remoteChangeJson: JSON.stringify(conflict.remote),
          detectedAt: conflict.detectedAt,
          resolvedAt: conflict.resolvedAt ?? null,
          resolution: conflict.resolution ?? null,
        },
      });
    } catch (error) {
      throw new Error(`保存 SQLite 同步冲突失败：${conflict.conflictId}`, { cause: error });
    }
  }

  async findConflict(workspaceId: string, conflictId: string): Promise<SyncConflict | undefined> {
    try {
      const [row] = await sqliteDrizzle.select().from(syncConflicts).where(and(
        eq(syncConflicts.workspaceId, workspaceId), eq(syncConflicts.conflictId, conflictId),
      )).limit(1);
      return row ? mapConflict(row) : undefined;
    } catch (error) {
      throw new Error(`读取 SQLite 同步冲突失败：${workspaceId}/${conflictId}`, { cause: error });
    }
  }

  async listConflicts(workspaceId: string, limit: number): Promise<SyncConflict[]> {
    try {
      const rows = await sqliteDrizzle.select().from(syncConflicts).where(eq(syncConflicts.workspaceId, workspaceId))
        .orderBy(desc(syncConflicts.detectedAt)).limit(Math.max(1, Math.min(500, Math.trunc(limit))));
      return rows.map(mapConflict);
    } catch (error) {
      throw new Error(`读取 SQLite 同步冲突列表失败：${workspaceId}`, { cause: error });
    }
  }

  async resolveConflict(workspaceId: string, conflictId: string, resolution: NonNullable<SyncConflict['resolution']>, resolvedAt: string, mergedData?: Record<string, SyncJsonValue>): Promise<SyncConflictResolutionResult | undefined> {
    this.database.exec('BEGIN IMMEDIATE');
    try {
      const result = resolveSyncConflictInTransaction(this.database, {
        workspaceId, conflictId, resolution, resolvedAt, ...(mergedData ? { mergedData } : {}),
      }, {
        getLatest: (entityWorkspaceId, entityType, entityId) => getLatestSyncChange(this.database, entityWorkspaceId, entityType, entityId),
        applyEntityState: snapshot => this.applySnapshot(snapshot),
        deviceId: getLocalSyncDeviceId(this.database),
      });
      this.database.exec('COMMIT');
      return result;
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw new Error(`解决 SQLite 同步冲突失败：${conflictId}`, { cause: error });
    }
  }

  async cleanupTombstones(input: { retentionBefore: string; limit: number }): Promise<number> {
    try {
      return cleanupSyncTombstones(this.database, input);
    } catch (error) {
      throw new Error('清理 SQLite 同步墓碑失败', { cause: error });
    }
  }
}
