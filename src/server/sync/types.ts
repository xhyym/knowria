// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { SyncApplyResult, SyncBatch, SyncChange, SyncConflict, SyncConflictResolutionResult, SyncCursor, SyncEntityType, SyncJsonValue, SyncOperation } from '../../shared/contracts.ts';

export type { SyncApplyResult, SyncBatch, SyncChange, SyncConflict, SyncConflictResolutionResult, SyncCursor, SyncEntityType, SyncJsonValue, SyncOperation };

/** 云端同步执行器依赖的最小端口，本地 SQLite 和云端数据库可分别实现。 */
export interface SyncRepository {
  /** 与领域记录更新处于同一事务，避免数据已变更但同步日志缺失。 */
  appendLocalChange(change: SyncChange): void;
  readSince(cursor: SyncCursor, limit: number): SyncBatch;
  getLatest(workspaceId: string, entityType: SyncEntityType, entityId: string): SyncChange | undefined;
  /** 需在单个事务内检查 baseRevision、写入实体版本并追加变更。 */
  applyRemoteChange(change: SyncChange): SyncApplyResult;
  saveConflict(conflict: SyncConflict): void;
  listConflicts(workspaceId: string, limit: number): SyncConflict[];
  resolveConflict(conflictId: string, resolution: SyncConflict['resolution'], resolvedAt: string): void;
}
