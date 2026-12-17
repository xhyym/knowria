// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { SyncBatch, SyncChange, SyncConflict, SyncConflictResolutionResult, SyncCursor, SyncEntityType, SyncJsonValue, SyncOperation, SyncApplyResult } from '../sync/types.ts';

/** 同步日志端口，云端实现可替换本地 SQLite。 */
export interface SyncRepository {
  appendLocalChange(input: { workspaceId: string; entityType: SyncEntityType; entityId: string; operation: SyncOperation; data?: Record<string, SyncJsonValue>; baseRevision?: number }): Promise<SyncChange>;
  readSince(cursor: SyncCursor, limit: number): Promise<SyncBatch>;
  getLatest(workspaceId: string, entityType: SyncEntityType, entityId: string): Promise<SyncChange | undefined>;
  applyRemoteChange(change: SyncChange): Promise<SyncApplyResult>;
  applyRemoteWorkspaceBootstrap(workspaceChange: SyncChange, ownerMembershipChange: SyncChange): Promise<{ workspace: SyncApplyResult; membership: SyncApplyResult }>;
  saveConflict(conflict: SyncConflict): Promise<void>;
  findConflict(workspaceId: string, conflictId: string): Promise<SyncConflict | undefined>;
  listConflicts(workspaceId: string, limit: number): Promise<SyncConflict[]>;
  resolveConflict(workspaceId: string, conflictId: string, resolution: NonNullable<SyncConflict['resolution']>, resolvedAt: string, mergedData?: Record<string, SyncJsonValue>): Promise<SyncConflictResolutionResult | undefined>;
  /** 仅清理所有受信设备已确认且没有待确认设备阻塞的过期删除日志。 */
  cleanupTombstones(input: { retentionBefore: string; limit: number }): Promise<number>;
}
