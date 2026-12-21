// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { documentRepository, indexRepository, syncDeviceRepository, syncRepository } from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { replaceDocumentChunks } from '../rag.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { SyncApplyResult, SyncBatch, SyncChange, SyncConflict, SyncCursor, SyncJsonValue } from '../sync/types.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { RequestContext } from './access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { AccessControlError, assertKnowledgeBaseAccess } from './access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { requireTrustedSyncDevice } from './sync-device-service.ts';

const SYNC_TOMBSTONE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

function isSyncRecord(value: SyncJsonValue | undefined): value is Record<string, SyncJsonValue> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** 将同步快照里的人工切片和启用状态应用到本机索引，向量由本机模型配置重算。 */
async function applySynchronizedDocumentChunks(change: SyncChange): Promise<void> {
  if (change.entityType !== 'document' || change.operation !== 'upsert' || !change.data) return;
  const manualChunksValue = change.data.manualChunks;
  if (Array.isArray(manualChunksValue)) {
    const chunks: string[] = [];
    const enabledChunks: boolean[] = [];
    for (const value of manualChunksValue) {
      if (!isSyncRecord(value) || typeof value.content !== 'string' || typeof value.enabled !== 'boolean') {
        throw new Error(`同步人工切片快照无效：${change.entityId}`);
      }
      chunks.push(value.content);
      enabledChunks.push(value.enabled);
    }
    await replaceDocumentChunks({
      documentId: change.entityId,
      chunks,
      enabledChunks,
      recordSyncChange: false,
      ...(typeof change.data.updatedAt === 'string' ? { updatedAt: change.data.updatedAt } : {}),
    });
    return;
  }

  const enabledChunksValue = change.data.enabledChunks;
  if (!Array.isArray(enabledChunksValue)) return;
  const existingChunks = await documentRepository.listChunks(change.entityId);
  for (const [chunkIndex, enabled] of enabledChunksValue.entries()) {
    if (typeof enabled !== 'boolean') throw new Error(`同步切片启用状态无效：${change.entityId}/${chunkIndex}`);
    const chunk = existingChunks[chunkIndex];
    if (chunk && chunk.enabled !== enabled) {
      await indexRepository.setChunkEnabled(change.entityId, chunk.id, enabled, { recordSyncChange: false });
    }
  }
}

async function canReadKnowledgeBase(context: RequestContext, knowledgeBaseId: string, cache: Map<string, Promise<boolean>>): Promise<boolean> {
  let result = cache.get(knowledgeBaseId);
  if (!result) {
    result = assertKnowledgeBaseAccess(context, knowledgeBaseId, 'read').then(() => true).catch(error => {
      if (error instanceof AccessControlError && (error.statusCode === 403 || error.statusCode === 404)) return false;
      throw error;
    });
    cache.set(knowledgeBaseId, result);
  }
  return result;
}

async function canDeliverSyncChange(change: SyncChange, context: RequestContext, cache: Map<string, Promise<boolean>>): Promise<boolean> {
  if (change.entityType === 'knowledge-base-permission') {
    return context.isInstanceAdmin || context.role === 'owner' || context.role === 'admin'
      || change.data?.userId === context.userId;
  }
  if ((change.entityType === 'knowledge-base' || change.entityType === 'document') && change.operation === 'delete') return true;

  const knowledgeBaseIds = new Set<string>();
  if (change.entityType === 'knowledge-base') knowledgeBaseIds.add(change.entityId);
  if ((change.entityType === 'document' || change.entityType === 'thread') && change.operation === 'upsert') {
    if (typeof change.data?.knowledgeBaseId === 'string' && change.data.knowledgeBaseId) knowledgeBaseIds.add(change.data.knowledgeBaseId);
    else if (change.entityType === 'document') return false;
  }
  if (change.entityType === 'note' && change.operation === 'upsert'
    && typeof change.data?.linkedKnowledgeBaseId === 'string' && change.data.linkedKnowledgeBaseId) {
    knowledgeBaseIds.add(change.data.linkedKnowledgeBaseId);
  }
  if (change.entityType === 'message' && change.operation === 'upsert') {
    if (typeof change.data?.knowledgeBaseId === 'string' && change.data.knowledgeBaseId) knowledgeBaseIds.add(change.data.knowledgeBaseId);
    if (Array.isArray(change.data?.citations)) {
      for (const citation of change.data.citations) {
        if (citation && typeof citation === 'object' && !Array.isArray(citation)
          && typeof citation.knowledgeBaseId === 'string' && citation.knowledgeBaseId) knowledgeBaseIds.add(citation.knowledgeBaseId);
      }
    }
    if (knowledgeBaseIds.size === 0 && typeof change.data?.threadId === 'string') {
      const thread = await syncRepository.getLatest(context.workspaceId, 'thread', change.data.threadId);
      if (thread?.operation === 'upsert' && typeof thread.data?.knowledgeBaseId === 'string' && thread.data.knowledgeBaseId) {
        knowledgeBaseIds.add(thread.data.knowledgeBaseId);
      }
    }
  }
  for (const knowledgeBaseId of knowledgeBaseIds) {
    if (!await canReadKnowledgeBase(context, knowledgeBaseId, cache)) return false;
  }
  return true;
}

/** 拉取同步变更时同时记下服务器实际下发的位置，供后续游标确认校验。 */
export async function readTrustedWorkspaceSyncBatch(cursor: SyncCursor, limit: number, context: RequestContext): Promise<SyncBatch> {
  const deviceId = await requireTrustedSyncDevice(context);
  const batch = await syncRepository.readSince(cursor, limit);
  const accessCache = new Map<string, Promise<boolean>>();
  const changes: SyncChange[] = [];
  for (const change of batch.changes) {
    if (await canDeliverSyncChange(change, context, accessCache)) changes.push(change);
  }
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
  return { ...batch, changes };
}

/** 读取当前工作区最近的同步冲突，内容仍由工作区成员权限保护。 */
export async function listWorkspaceSyncConflicts(workspaceId: string, limit: number, context: RequestContext): Promise<SyncConflict[]> {
  const conflicts = await syncRepository.listConflicts(workspaceId, limit);
  const accessCache = new Map<string, Promise<boolean>>();
  const visible: SyncConflict[] = [];
  for (const conflict of conflicts) {
    if (await canDeliverSyncChange(conflict.local, context, accessCache)
      && await canDeliverSyncChange(conflict.remote, context, accessCache)) visible.push(conflict);
  }
  return visible;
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
      const result = await syncRepository.applyRemoteChange(change);
      if (result.status === 'applied' || result.status === 'duplicate') await applySynchronizedDocumentChunks(change);
      resultsByChangeId.set(change.changeId, result);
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

export async function getWorkspaceSyncConflictForContext(workspaceId: string, conflictId: string, context: RequestContext): Promise<SyncConflict | undefined> {
  const conflict = await syncRepository.findConflict(workspaceId, conflictId);
  if (!conflict) return undefined;
  const accessCache = new Map<string, Promise<boolean>>();
  if (!await canDeliverSyncChange(conflict.local, context, accessCache)
    || !await canDeliverSyncChange(conflict.remote, context, accessCache)) return undefined;
  return conflict;
}

/** 定期清理已过保留期且所有受信设备都已确认的删除日志。 */
export async function cleanupSyncTombstones(): Promise<number> {
  const retentionBefore = new Date(Date.now() - SYNC_TOMBSTONE_RETENTION_MS).toISOString();
  return syncRepository.cleanupTombstones({ retentionBefore, limit: 500 });
}
