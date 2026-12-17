// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { syncDeviceRepository, syncRepository } from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { SyncApplyResult, SyncBatch, SyncChange, SyncConflict, SyncCursor, SyncJsonValue } from '../sync/types.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { RequestContext } from './access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { requireTrustedSyncDevice } from './sync-device-service.ts';

const SYNC_TOMBSTONE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** 拉取同步变更时同时记下服务器实际下发的位置，供后续游标确认校验。 */
export async function readTrustedWorkspaceSyncBatch(cursor: SyncCursor, limit: number, context: RequestContext): Promise<SyncBatch> {
  const deviceId = await requireTrustedSyncDevice(context);
  const batch = await syncRepository.readSince(cursor, limit);
  const requestedPosition = Number(cursor.position);
  const deliveredPosition = Number(batch.cursor.position);
  if (!Number.isSafeInteger(requestedPosition) || !Number.isSafeInteger(deliveredPosition)) throw new Error('同步游标超出安全整数范围');
  await syncDeviceRepository.recordDeliveredCursor({
    userId: context.userId,
    deviceId,
    workspaceId: context.workspaceId,
    requestedPosition,
    deliveredPosition,
  });
  return batch;
}

/** 读取当前工作区最近的同步冲突，内容仍由工作区成员权限保护。 */
export async function listWorkspaceSyncConflicts(workspaceId: string, limit: number): Promise<SyncConflict[]> {
  return syncRepository.listConflicts(workspaceId, limit);
}

export async function getWorkspaceSyncConflict(workspaceId: string, conflictId: string): Promise<SyncConflict | undefined> {
  return syncRepository.findConflict(workspaceId, conflictId);
}

/** 提交远端变更时逐条执行幂等版本检查，单条失败不会丢失其他回执。 */
/** 按日志顺序逐条应用，保留同一实体的修订顺序与回执对应关系。 */
export async function submitWorkspaceSyncChanges(
  workspaceId: string,
  changes: SyncChange[],
  bootstrap?: { workspaceChange: SyncChange; ownerMembershipChange: SyncChange },
): Promise<Array<{ changeId: string; result: SyncApplyResult }>> {
  if (changes.some(change => change.workspaceId !== workspaceId)) throw new Error('同步变更工作区与当前请求不一致');
  const resultsByChangeId = new Map<string, SyncApplyResult>();
  const bootstrapChangeIds = new Set<string>();
  if (bootstrap) {
    bootstrapChangeIds.add(bootstrap.workspaceChange.changeId);
    bootstrapChangeIds.add(bootstrap.ownerMembershipChange.changeId);
    try {
      const results = await syncRepository.applyRemoteWorkspaceBootstrap(bootstrap.workspaceChange, bootstrap.ownerMembershipChange);
      resultsByChangeId.set(bootstrap.workspaceChange.changeId, results.workspace);
      resultsByChangeId.set(bootstrap.ownerMembershipChange.changeId, results.membership);
    } catch (error) {
      const message = `首次同步初始化工作区失败：${error instanceof Error ? error.message : String(error)}`;
      return changes.map(change => ({ changeId: change.changeId, result: { status: 'error', error: message } }));
    }
  }
  for (const change of changes) {
    if (bootstrapChangeIds.has(change.changeId)) continue;
    try {
      resultsByChangeId.set(change.changeId, await syncRepository.applyRemoteChange(change));
    } catch (error) {
      resultsByChangeId.set(change.changeId, { status: 'error', error: `应用 ${change.entityType}/${change.entityId} 变更失败：${error instanceof Error ? error.message : String(error)}` });
    }
  }
  return changes.map(change => {
    const result = resultsByChangeId.get(change.changeId);
    if (!result) throw new Error(`同步变更缺少处理结果：${change.changeId}`);
    return { changeId: change.changeId, result };
  });
}

export async function resolveWorkspaceSyncConflict(input: { workspaceId: string; conflictId: string; resolution: NonNullable<SyncConflict['resolution']>; resolvedAt: string; mergedData?: Record<string, SyncJsonValue> }) {
  if ((input.resolution === 'merged' || input.resolution === 'manual') && !input.mergedData) throw new Error('合并解决冲突必须提供合并后的数据');
  const conflict = await syncRepository.findConflict(input.workspaceId, input.conflictId);
  if (!conflict) return undefined;
  return syncRepository.resolveConflict(input.workspaceId, input.conflictId, input.resolution, input.resolvedAt, input.mergedData);
}

/** 定期清理已过保留期且所有受信设备都已确认的删除日志。 */
export async function cleanupSyncTombstones(): Promise<number> {
  const retentionBefore = new Date(Date.now() - SYNC_TOMBSTONE_RETENTION_MS).toISOString();
  return syncRepository.cleanupTombstones({ retentionBefore, limit: 500 });
}
