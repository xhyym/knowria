import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, gt, sql } from 'drizzle-orm';
import type { PostgresDrizzleDatabase } from '../database/postgres-drizzle.ts';
import {
  chunksFts, documentChunks, documents, knowledgeBasePermissions, knowledgeBases, messages, notes,
  storageCleanupTasks, storageObjects, syncChanges, syncConflicts, syncEntityVersions,
  syncRemoteReceipts, threads, users, workspaceMembers, workspaces,
} from '../database/schema/postgres.ts';
import { SyncApplicationError } from '../sync/errors.ts';
import type {
  SyncApplyResult, SyncBatch, SyncChange, SyncConflict, SyncConflictResolutionResult,
  SyncCursor, SyncEntityType, SyncJsonValue, SyncOperation,
} from '../sync/types.ts';
import type { SyncRepository } from './sync-repository.ts';
import { appendPostgresSyncChange } from './postgres-sync-change.ts';
import { createKnowledgeBasePermissionEntityId } from '../sync/knowledge-base-permission.ts';

type PostgresTransaction = Parameters<Parameters<PostgresDrizzleDatabase['transaction']>[0]>[0];
type Queryable = PostgresTransaction | PostgresDrizzleDatabase;
type SyncChangeRow = typeof syncChanges.$inferSelect;

function parseSyncChange(value: string): SyncChange {
  try {
    return JSON.parse(value) as SyncChange;
  } catch (error) {
    throw new Error('解析 PostgreSQL 同步变更失败', { cause: error });
  }
}

function mapChange(row: SyncChangeRow): SyncChange {
  let data: Record<string, SyncJsonValue> | undefined;
  if (row.dataJson) {
    try {
      const parsed = JSON.parse(row.dataJson) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('同步快照必须是 JSON 对象');
      data = parsed as Record<string, SyncJsonValue>;
    } catch (error) {
      throw new Error(`解析 PostgreSQL 同步快照失败：${row.entityType}/${row.entityId}`, { cause: error });
    }
  }
  return {
    changeId: row.changeId,
    workspaceId: row.workspaceId,
    entityType: row.entityType as SyncEntityType,
    entityId: row.entityId,
    operation: row.operation as SyncOperation,
    baseRevision: row.baseRevision,
    revision: { revision: row.revision, deviceId: row.deviceId, updatedAt: row.updatedAt },
    ...(data ? { data } : {}),
  };
}

function mapConflict(row: typeof syncConflicts.$inferSelect): SyncConflict {
  return {
    conflictId: row.conflictId,
    workspaceId: row.workspaceId,
    entityType: row.entityType as SyncEntityType,
    entityId: row.entityId,
    local: parseSyncChange(row.localChangeJson),
    remote: parseSyncChange(row.remoteChangeJson),
    detectedAt: row.detectedAt,
    ...(row.resolvedAt ? { resolvedAt: row.resolvedAt } : {}),
    ...(row.resolution ? { resolution: row.resolution as NonNullable<SyncConflict['resolution']> } : {}),
  };
}

function sameJson(left: SyncJsonValue | undefined, right: SyncJsonValue | undefined): boolean {
  const normalize = (value: SyncJsonValue | undefined): string => {
    if (value === undefined) return 'undefined';
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return `[${value.map(normalize).join(',')}]`;
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${normalize(value[key]!)}`).join(',')}}`;
  };
  return normalize(left) === normalize(right);
}

function requireSnapshot(change: SyncChange): Record<string, SyncJsonValue> {
  if (!change.data) throw new SyncApplicationError(`同步实体缺少快照数据：${change.entityType}/${change.entityId}`);
  return change.data;
}

function requireText(snapshot: Record<string, SyncJsonValue>, key: string, change: SyncChange): string {
  const value = snapshot[key];
  if (typeof value !== 'string') throw new SyncApplicationError(`同步实体字段 ${key} 无效：${change.entityType}/${change.entityId}`);
  return value;
}

function requireNullableText(snapshot: Record<string, SyncJsonValue>, key: string, change: SyncChange): string | null {
  const value = snapshot[key];
  if (value === null) return null;
  if (typeof value !== 'string') throw new SyncApplicationError(`同步实体字段 ${key} 无效：${change.entityType}/${change.entityId}`);
  return value;
}

function requireRecord(value: SyncJsonValue | undefined, message: string): Record<string, SyncJsonValue> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SyncApplicationError(message);
  return value as Record<string, SyncJsonValue>;
}

async function getLatestInTransaction(queryable: Queryable, workspaceId: string, entityType: SyncEntityType, entityId: string): Promise<SyncChange | undefined> {
  const [version] = await queryable.select().from(syncEntityVersions).where(and(
    eq(syncEntityVersions.workspaceId, workspaceId),
    eq(syncEntityVersions.entityType, entityType),
    eq(syncEntityVersions.entityId, entityId),
  )).limit(1);
  if (!version) return undefined;
  const [row] = await queryable.select().from(syncChanges).where(eq(syncChanges.changeId, version.changeId)).limit(1);
  if (row) return mapChange(row);
  // 过期 tombstone 清理后保留实体版本，仍需恢复删除修订，避免旧客户端重新创建实体。
  let data: Record<string, SyncJsonValue> | undefined;
  if (version.dataJson) {
    try {
      const parsed = JSON.parse(version.dataJson) as Record<string, SyncJsonValue>;
      if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error('同步墓碑快照必须是 JSON 对象');
      data = parsed;
    } catch (error) {
      throw new Error(`解析 PostgreSQL 压缩同步快照失败：${entityType}/${entityId}`, { cause: error });
    }
  }
  return {
    changeId: version.changeId,
    workspaceId: version.workspaceId,
    entityType: version.entityType as SyncEntityType,
    entityId: version.entityId,
    operation: version.operation as SyncOperation,
    baseRevision: version.revision - 1,
    revision: { revision: version.revision, deviceId: version.deviceId, updatedAt: version.updatedAt },
    ...(data ? { data } : {}),
  };
}

async function ensureUser(transaction: PostgresTransaction, userId: string, displayName: string): Promise<void> {
  await transaction.insert(users).values({
    id: userId, displayName: displayName || userId, status: 'active', createdAt: new Date().toISOString(),
  }).onConflictDoNothing();
}

async function readNoteSnapshot(transaction: PostgresTransaction, id: string): Promise<Record<string, SyncJsonValue> | undefined> {
  const [row] = await transaction.select().from(notes).where(eq(notes.id, id)).limit(1);
  return row ? {
    id: row.id, workspaceId: row.workspaceId, createdBy: row.createdBy, title: row.title, content: row.content,
    sourceThreadId: row.sourceThreadId, linkedKnowledgeBaseId: row.linkedKnowledgeBaseId,
    createdAt: row.createdAt, updatedAt: row.updatedAt,
  } : undefined;
}

async function enqueueObjectCleanup(transaction: PostgresTransaction, documentId: string, timestamp: string): Promise<void> {
  const [object] = await transaction.select().from(storageObjects).where(eq(storageObjects.documentId, documentId)).limit(1);
  if (!object) return;
  await transaction.insert(storageCleanupTasks).values({
    id: randomUUID(), providerId: object.providerId, objectKey: object.objectKey,
    attempts: 0, nextAttemptAt: timestamp, createdAt: timestamp,
  });
  await transaction.delete(storageObjects).where(eq(storageObjects.id, object.id));
}

async function ensureNoCrossWorkspaceId(
  transaction: PostgresTransaction,
  table: typeof knowledgeBases | typeof documents | typeof notes | typeof threads,
  id: string,
  workspaceId: string,
  entityName: string,
): Promise<void> {
  const [existing] = await transaction.select({ workspaceId: table.workspaceId }).from(table).where(eq(table.id, id)).limit(1);
  if (existing && existing.workspaceId !== workspaceId) throw new SyncApplicationError(`${entityName} ID 已被其他工作区占用：${id}`);
}

async function deleteDocument(transaction: PostgresTransaction, documentId: string, workspaceId: string, timestamp: string): Promise<void> {
  const [document] = await transaction.select({ workspaceId: documents.workspaceId }).from(documents).where(eq(documents.id, documentId)).limit(1);
  if (!document) return;
  if (document.workspaceId !== workspaceId) throw new SyncApplicationError(`同步文档不属于当前工作区：${documentId}`);
  const chunkRows = await transaction.select({ id: documentChunks.id }).from(documentChunks).where(eq(documentChunks.documentId, documentId));
  for (const chunk of chunkRows) {
    await transaction.delete(chunksFts).where(eq(chunksFts.chunkId, chunk.id));
  }
  await enqueueObjectCleanup(transaction, documentId, timestamp);
  await transaction.delete(documents).where(and(eq(documents.id, documentId), eq(documents.workspaceId, workspaceId)));
}

/** 在一个 PostgreSQL 事务中应用同步快照，并同步维护关联对象与墓碑。 */
async function applyEntityState(transaction: PostgresTransaction, change: SyncChange): Promise<void> {
  const timestamp = change.revision.updatedAt;
  if (change.operation === 'delete') {
    switch (change.entityType) {
      case 'workspace':
        throw new SyncApplicationError('工作区删除尚未开放，远端工作区墓碑无法应用');
      case 'workspace-member': {
        const prefix = `${change.workspaceId}:`;
        if (!change.entityId.startsWith(prefix)) throw new SyncApplicationError(`同步成员 ID 与工作区不匹配：${change.entityId}`);
        const userId = change.entityId.slice(prefix.length);
        const permissions = await transaction.select({ knowledgeBaseId: knowledgeBasePermissions.knowledgeBaseId })
          .from(knowledgeBasePermissions).innerJoin(knowledgeBases, eq(knowledgeBases.id, knowledgeBasePermissions.knowledgeBaseId))
          .where(and(eq(knowledgeBases.workspaceId, change.workspaceId), eq(knowledgeBasePermissions.userId, userId)));
        for (const permission of permissions) {
          await transaction.delete(knowledgeBasePermissions).where(and(
            eq(knowledgeBasePermissions.knowledgeBaseId, permission.knowledgeBaseId),
            eq(knowledgeBasePermissions.userId, userId),
          ));
        }
        await transaction.delete(workspaceMembers).where(and(
          eq(workspaceMembers.workspaceId, change.workspaceId), eq(workspaceMembers.userId, userId),
        ));
        return;
      }
      case 'knowledge-base-permission':
        throw new SyncApplicationError('知识库权限恢复继承必须通过 inherit 快照同步');
      case 'knowledge-base': {
        const [knowledgeBase] = await transaction.select({ workspaceId: knowledgeBases.workspaceId }).from(knowledgeBases)
          .where(eq(knowledgeBases.id, change.entityId)).limit(1);
        if (!knowledgeBase) return;
        if (knowledgeBase.workspaceId !== change.workspaceId) throw new SyncApplicationError(`同步知识库不属于当前工作区：${change.entityId}`);
        const linkedNotes = await transaction.select({ id: notes.id }).from(notes).where(and(
          eq(notes.workspaceId, change.workspaceId), eq(notes.linkedKnowledgeBaseId, change.entityId),
        ));
        for (const note of linkedNotes) {
          await transaction.update(notes).set({ linkedKnowledgeBaseId: null, updatedAt: timestamp }).where(eq(notes.id, note.id));
          const snapshot = await readNoteSnapshot(transaction, note.id);
          if (snapshot) await appendPostgresSyncChange(transaction, {
            workspaceId: change.workspaceId, entityType: 'note', entityId: note.id, operation: 'upsert', data: snapshot, updatedAt: timestamp,
          });
        }
        const childDocuments = await transaction.select({ id: documents.id }).from(documents).where(and(
          eq(documents.knowledgeBaseId, change.entityId), eq(documents.workspaceId, change.workspaceId),
        ));
        for (const document of childDocuments) {
          await appendPostgresSyncChange(transaction, {
            workspaceId: change.workspaceId, entityType: 'document', entityId: document.id, operation: 'delete', updatedAt: timestamp,
          });
          await deleteDocument(transaction, document.id, change.workspaceId, timestamp);
        }
        await transaction.delete(knowledgeBases).where(and(eq(knowledgeBases.id, change.entityId), eq(knowledgeBases.workspaceId, change.workspaceId)));
        return;
      }
      case 'document':
        await deleteDocument(transaction, change.entityId, change.workspaceId, timestamp);
        return;
      case 'note':
        await transaction.delete(notes).where(and(eq(notes.id, change.entityId), eq(notes.workspaceId, change.workspaceId)));
        return;
      case 'thread': {
        const [thread] = await transaction.select({ workspaceId: threads.workspaceId }).from(threads).where(eq(threads.id, change.entityId)).limit(1);
        if (!thread) return;
        if (thread.workspaceId !== change.workspaceId) throw new SyncApplicationError(`同步会话不属于当前工作区：${change.entityId}`);
        const childMessages = await transaction.select({ id: messages.id }).from(messages).where(eq(messages.threadId, change.entityId));
        for (const message of childMessages) await appendPostgresSyncChange(transaction, {
          workspaceId: change.workspaceId, entityType: 'message', entityId: message.id, operation: 'delete', updatedAt: timestamp,
        });
        await transaction.delete(threads).where(eq(threads.id, change.entityId));
        return;
      }
      case 'message': {
        const [message] = await transaction.select({ threadId: messages.threadId }).from(messages).where(eq(messages.id, change.entityId)).limit(1);
        if (!message) return;
        const [thread] = await transaction.select({ workspaceId: threads.workspaceId }).from(threads).where(eq(threads.id, message.threadId)).limit(1);
        if (thread?.workspaceId !== change.workspaceId) throw new SyncApplicationError(`同步消息不属于当前工作区：${change.entityId}`);
        await transaction.delete(messages).where(eq(messages.id, change.entityId));
        return;
      }
    }
  }

  const snapshot = requireSnapshot(change);
  switch (change.entityType) {
    case 'workspace': {
      const id = requireText(snapshot, 'id', change);
      const creator = requireText(snapshot, 'createdBy', change);
      const kind = requireText(snapshot, 'kind', change);
      if (id !== change.workspaceId || id !== change.entityId || (kind !== 'personal' && kind !== 'team')) throw new SyncApplicationError(`同步工作区快照无效：${id}`);
      const [existing] = await transaction.select({ createdBy: workspaces.createdBy, kind: workspaces.kind })
        .from(workspaces).where(eq(workspaces.id, id)).limit(1);
      if (existing && (existing.createdBy !== creator || existing.kind !== kind)) throw new SyncApplicationError(`同步工作区不能更改创建者或类型：${id}`);
      await ensureUser(transaction, creator, creator);
      await transaction.insert(workspaces).values({
        id, name: requireText(snapshot, 'name', change), kind, createdBy: creator,
        createdAt: requireText(snapshot, 'createdAt', change), updatedAt: requireText(snapshot, 'updatedAt', change),
      }).onConflictDoUpdate({
        target: workspaces.id,
        set: { name: requireText(snapshot, 'name', change), updatedAt: requireText(snapshot, 'updatedAt', change) },
      });
      return;
    }
    case 'workspace-member': {
      const userId = requireText(snapshot, 'userId', change);
      if (`${change.workspaceId}:${userId}` !== change.entityId) throw new SyncApplicationError(`同步成员 ID 与快照不匹配：${change.entityId}`);
      const [workspace] = await transaction.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, change.workspaceId)).limit(1);
      if (!workspace) throw new SyncApplicationError(`同步成员所属工作区尚未创建：${change.workspaceId}`);
      await ensureUser(transaction, userId, typeof snapshot.displayName === 'string' ? snapshot.displayName : userId);
      await transaction.insert(workspaceMembers).values({
        workspaceId: change.workspaceId, userId, role: requireText(snapshot, 'role', change), joinedAt: requireText(snapshot, 'joinedAt', change),
      }).onConflictDoUpdate({
        target: [workspaceMembers.workspaceId, workspaceMembers.userId],
        set: { role: requireText(snapshot, 'role', change), joinedAt: requireText(snapshot, 'joinedAt', change) },
      });
      return;
    }
    case 'knowledge-base': {
      const id = requireText(snapshot, 'id', change);
      if (id !== change.entityId || snapshot.workspaceId !== change.workspaceId) throw new SyncApplicationError(`同步知识库快照无效：${id}`);
      await ensureNoCrossWorkspaceId(transaction, knowledgeBases, id, change.workspaceId, '知识库');
      const [workspace] = await transaction.select({ createdBy: workspaces.createdBy }).from(workspaces).where(eq(workspaces.id, change.workspaceId)).limit(1);
      if (!workspace) throw new SyncApplicationError(`同步知识库所属工作区尚未创建：${change.workspaceId}`);
      const rag = structuredClone(requireRecord(snapshot.rag, `同步知识库缺少检索配置：${id}`));
      const embedding = requireRecord(rag.embedding, `同步知识库 Embedding 配置无效：${id}`);
      const reranker = requireRecord(rag.reranker, `同步知识库重排配置无效：${id}`);
      embedding.apiKey = '';
      reranker.apiKey = '';
      const values = {
        id, workspaceId: change.workspaceId,
        createdBy: typeof snapshot.createdBy === 'string' ? snapshot.createdBy : workspace.createdBy,
        name: requireText(snapshot, 'name', change), description: requireText(snapshot, 'description', change),
        ragConfigJson: JSON.stringify(rag), createdAt: requireText(snapshot, 'createdAt', change), updatedAt: requireText(snapshot, 'updatedAt', change),
      };
      await transaction.insert(knowledgeBases).values(values).onConflictDoUpdate({
        target: knowledgeBases.id,
        set: { name: values.name, description: values.description, ragConfigJson: values.ragConfigJson, updatedAt: values.updatedAt },
      });
      return;
    }
    case 'knowledge-base-permission': {
      const id = requireText(snapshot, 'id', change);
      const knowledgeBaseId = requireText(snapshot, 'knowledgeBaseId', change);
      const userId = requireText(snapshot, 'userId', change);
      const permission = requireText(snapshot, 'permission', change);
      if (id !== change.entityId || snapshot.workspaceId !== change.workspaceId
        || id !== createKnowledgeBasePermissionEntityId(knowledgeBaseId, userId)
        || !['viewer', 'editor', 'blocked', 'inherit'].includes(permission)) {
        throw new SyncApplicationError(`同步知识库成员权限快照无效：${change.entityId}`);
      }
      const [knowledgeBase] = await transaction.select({ workspaceId: knowledgeBases.workspaceId })
        .from(knowledgeBases).where(eq(knowledgeBases.id, knowledgeBaseId)).limit(1);
      if (knowledgeBase?.workspaceId !== change.workspaceId) throw new SyncApplicationError(`同步权限所属知识库尚未创建或不属于当前工作区：${knowledgeBaseId}`);
      if (permission === 'inherit') {
        await transaction.delete(knowledgeBasePermissions).where(and(
          eq(knowledgeBasePermissions.knowledgeBaseId, knowledgeBaseId),
          eq(knowledgeBasePermissions.userId, userId),
        ));
        return;
      }
      const [membership] = await transaction.select({ userId: workspaceMembers.userId }).from(workspaceMembers).where(and(
        eq(workspaceMembers.workspaceId, change.workspaceId), eq(workspaceMembers.userId, userId),
      )).limit(1);
      if (!membership) throw new SyncApplicationError(`同步权限目标用户不是当前工作区成员：${userId}`);
      await transaction.insert(knowledgeBasePermissions).values({
        knowledgeBaseId, userId, permission, updatedAt: requireText(snapshot, 'updatedAt', change),
      }).onConflictDoUpdate({
        target: [knowledgeBasePermissions.knowledgeBaseId, knowledgeBasePermissions.userId],
        set: { permission, updatedAt: requireText(snapshot, 'updatedAt', change) },
      });
      return;
    }
    case 'document': {
      const id = requireText(snapshot, 'id', change);
      const object = requireRecord(snapshot.object, `同步文档快照缺少对象校验信息：${id}`);
      if (id !== change.entityId || snapshot.workspaceId !== change.workspaceId) throw new SyncApplicationError(`同步文档快照无效：${id}`);
      const knowledgeBaseId = requireText(snapshot, 'knowledgeBaseId', change);
      const [document] = await transaction.select().from(documents).where(eq(documents.id, id)).limit(1);
      if (!document) throw new SyncApplicationError(`文档原始文件传输与解析流程尚未完成：${id}`);
      if (document.workspaceId !== change.workspaceId || document.knowledgeBaseId !== knowledgeBaseId) throw new SyncApplicationError(`同步文档工作区或知识库与本地记录不匹配：${id}`);
      const [objectRow] = await transaction.select().from(storageObjects).where(eq(storageObjects.documentId, id)).limit(1);
      if (!objectRow || objectRow.status !== 'ready' || objectRow.checksum !== object.checksum
        || objectRow.contentType !== object.contentType || objectRow.sizeBytes !== object.sizeBytes) {
        throw new SyncApplicationError(`文档原始文件对象尚未同步或校验不一致：${id}`);
      }
      await transaction.update(documents).set({
        title: requireText(snapshot, 'title', change), sourceType: requireText(snapshot, 'sourceType', change),
        sourceUrl: typeof snapshot.sourceUrl === 'string' ? snapshot.sourceUrl : null,
        mimeType: requireText(snapshot, 'mimeType', change), sizeBytes: Number(snapshot.sizeBytes), updatedAt: requireText(snapshot, 'updatedAt', change),
        chunkerVersion: snapshot.chunkerVersion === null
          ? null
          : typeof snapshot.chunkerVersion === 'string' ? snapshot.chunkerVersion : document.chunkerVersion,
      }).where(eq(documents.id, id));
      if (Array.isArray(snapshot.enabledChunks)) {
        const chunks = await transaction.select({ id: documentChunks.id, chunkIndex: documentChunks.chunkIndex })
          .from(documentChunks).where(eq(documentChunks.documentId, id));
        const enabledByIndex = new Map<number, boolean>();
        for (const [chunkIndex, enabled] of snapshot.enabledChunks.entries()) {
          if (typeof enabled === 'boolean') enabledByIndex.set(chunkIndex, enabled);
        }
        for (const chunk of chunks) {
          const enabled = enabledByIndex.get(chunk.chunkIndex);
          if (enabled !== undefined) await transaction.update(documentChunks).set({ enabled: enabled ? 1 : 0 }).where(eq(documentChunks.id, chunk.id));
        }
      }
      return;
    }
    case 'note': {
      const id = requireText(snapshot, 'id', change);
      if (id !== change.entityId || snapshot.workspaceId !== change.workspaceId) throw new SyncApplicationError(`同步笔记快照无效：${id}`);
      await ensureNoCrossWorkspaceId(transaction, notes, id, change.workspaceId, '笔记');
      const sourceThreadId = requireNullableText(snapshot, 'sourceThreadId', change);
      const linkedKnowledgeBaseId = requireNullableText(snapshot, 'linkedKnowledgeBaseId', change);
      if (sourceThreadId) {
        const [source] = await transaction.select({ workspaceId: threads.workspaceId }).from(threads).where(eq(threads.id, sourceThreadId)).limit(1);
        if (source?.workspaceId !== change.workspaceId) throw new SyncApplicationError(`笔记来源会话尚未创建或不属于当前工作区：${sourceThreadId}`);
      }
      if (linkedKnowledgeBaseId) {
        const [linked] = await transaction.select({ workspaceId: knowledgeBases.workspaceId }).from(knowledgeBases).where(eq(knowledgeBases.id, linkedKnowledgeBaseId)).limit(1);
        if (linked?.workspaceId !== change.workspaceId) throw new SyncApplicationError(`笔记关联知识库尚未创建或不属于当前工作区：${linkedKnowledgeBaseId}`);
      }
      const createdBy = typeof snapshot.createdBy === 'string' ? snapshot.createdBy : 'local-user';
      await ensureUser(transaction, createdBy, createdBy);
      const values = {
        id, workspaceId: change.workspaceId, createdBy, title: requireText(snapshot, 'title', change),
        content: requireText(snapshot, 'content', change), sourceThreadId, linkedKnowledgeBaseId,
        createdAt: requireText(snapshot, 'createdAt', change), updatedAt: requireText(snapshot, 'updatedAt', change),
      };
      await transaction.insert(notes).values(values).onConflictDoUpdate({
        target: notes.id,
        set: { title: values.title, content: values.content, sourceThreadId, linkedKnowledgeBaseId, updatedAt: values.updatedAt },
      });
      return;
    }
    case 'thread': {
      const id = requireText(snapshot, 'id', change);
      if (id !== change.entityId || snapshot.workspaceId !== change.workspaceId) throw new SyncApplicationError(`同步会话快照无效：${id}`);
      await ensureNoCrossWorkspaceId(transaction, threads, id, change.workspaceId, '会话');
      const knowledgeBaseId = requireNullableText(snapshot, 'knowledgeBaseId', change);
      if (knowledgeBaseId) {
        const [knowledgeBase] = await transaction.select({ workspaceId: knowledgeBases.workspaceId }).from(knowledgeBases).where(eq(knowledgeBases.id, knowledgeBaseId)).limit(1);
        if (knowledgeBase?.workspaceId !== change.workspaceId) throw new SyncApplicationError(`会话关联知识库尚未创建或不属于当前工作区：${knowledgeBaseId}`);
      }
      const createdBy = typeof snapshot.createdBy === 'string' ? snapshot.createdBy : 'local-user';
      await ensureUser(transaction, createdBy, createdBy);
      const values = {
        id, workspaceId: change.workspaceId, createdBy, title: requireText(snapshot, 'title', change),
        knowledgeBaseId, model: requireNullableText(snapshot, 'model', change),
        createdAt: requireText(snapshot, 'createdAt', change), updatedAt: requireText(snapshot, 'updatedAt', change),
      };
      await transaction.insert(threads).values(values).onConflictDoUpdate({
        target: threads.id,
        set: { title: values.title, knowledgeBaseId, model: values.model, updatedAt: values.updatedAt },
      });
      return;
    }
    case 'message': {
      const id = requireText(snapshot, 'id', change);
      const threadId = requireText(snapshot, 'threadId', change);
      if (id !== change.entityId) throw new SyncApplicationError(`同步消息快照无效：${id}`);
      const [thread] = await transaction.select({ workspaceId: threads.workspaceId }).from(threads).where(eq(threads.id, threadId)).limit(1);
      if (thread?.workspaceId !== change.workspaceId) throw new SyncApplicationError(`同步消息所属会话尚未创建或不属于当前工作区：${id}`);
      const knowledgeBaseId = requireNullableText(snapshot, 'knowledgeBaseId', change);
      if (knowledgeBaseId) {
        const [knowledgeBase] = await transaction.select({ workspaceId: knowledgeBases.workspaceId }).from(knowledgeBases).where(eq(knowledgeBases.id, knowledgeBaseId)).limit(1);
        if (knowledgeBase?.workspaceId !== change.workspaceId) throw new SyncApplicationError(`消息关联知识库尚未创建或不属于当前工作区：${knowledgeBaseId}`);
      }
      const [current] = await transaction.select({ threadId: messages.threadId }).from(messages).where(eq(messages.id, id)).limit(1);
      if (current && current.threadId !== threadId) throw new SyncApplicationError(`同步消息 ID 已关联其他会话：${id}`);
      const toJsonArray = (key: string): string => {
        const value = snapshot[key];
        if (value === undefined || value === null) return '[]';
        if (!Array.isArray(value)) throw new SyncApplicationError(`同步消息字段 ${key} 无效：${id}`);
        return JSON.stringify(value);
      };
      const values = {
        id, threadId, role: requireText(snapshot, 'role', change), content: requireText(snapshot, 'content', change),
        reasoning: requireNullableText(snapshot, 'reasoning', change), citationsJson: toJsonArray('citations'),
        citationValidationJson: snapshot.citationValidation == null ? null : JSON.stringify(snapshot.citationValidation),
        knowledgeBaseId, knowledgeBaseName: requireNullableText(snapshot, 'knowledgeBaseName', change),
        model: requireNullableText(snapshot, 'model', change), attachmentsJson: toJsonArray('attachments'),
        createdAt: requireText(snapshot, 'createdAt', change),
        ...(snapshot.artifacts !== undefined && snapshot.artifacts !== null ? { artifactsJson: toJsonArray('artifacts') } : {}),
        ...(snapshot.widgets !== undefined && snapshot.widgets !== null ? { widgetsJson: toJsonArray('widgets') } : {}),
      };
      await transaction.insert(messages).values(values).onConflictDoUpdate({
        target: messages.id,
        set: {
          role: values.role, content: values.content, reasoning: values.reasoning, citationsJson: values.citationsJson,
          citationValidationJson: values.citationValidationJson, knowledgeBaseId, knowledgeBaseName: values.knowledgeBaseName,
          model: values.model, attachmentsJson: values.attachmentsJson, createdAt: values.createdAt,
          ...(snapshot.artifacts !== undefined && snapshot.artifacts !== null ? { artifactsJson: toJsonArray('artifacts') } : {}),
        ...(snapshot.widgets !== undefined && snapshot.widgets !== null ? { widgetsJson: toJsonArray('widgets') } : {}),
        },
      });
      return;
    }
  }
}

/** PostgreSQL 同步日志、墓碑和冲突记录统一由 Drizzle 事务维护。 */
export class PostgresSyncRepository implements SyncRepository {
  constructor(private readonly database: PostgresDrizzleDatabase) {}

  async appendLocalChange(input: { workspaceId: string; entityType: SyncEntityType; entityId: string; operation: SyncOperation; data?: Record<string, SyncJsonValue>; baseRevision?: number }): Promise<SyncChange> {
    try {
      return await this.database.transaction(transaction => appendPostgresSyncChange(transaction, {
        ...input, updatedAt: new Date().toISOString(),
      }));
    } catch (error) {
      throw new Error(`追加 PostgreSQL 同步变更失败：${input.entityType}/${input.entityId}`, { cause: error });
    }
  }

  async readSince(cursor: SyncCursor, limit: number): Promise<SyncBatch> {
    const parsedPosition = Number(cursor.position);
    const position = Number.isSafeInteger(parsedPosition) && parsedPosition >= 0 ? parsedPosition : 0;
    const safeLimit = Math.max(1, Math.min(500, Math.trunc(limit)));
    try {
      const rows = await this.database.select().from(syncChanges).where(and(
        eq(syncChanges.workspaceId, cursor.workspaceId), gt(syncChanges.sequence, position),
      )).orderBy(asc(syncChanges.sequence)).limit(safeLimit + 1);
      const hasMore = rows.length > safeLimit;
      const selected = hasMore ? rows.slice(0, safeLimit) : rows;
      const nextPosition = selected.length > 0 ? String(selected[selected.length - 1]!.sequence) : String(position);
      return { cursor: { workspaceId: cursor.workspaceId, position: nextPosition }, changes: selected.map(mapChange), hasMore };
    } catch (error) {
      throw new Error(`读取 PostgreSQL 同步变更失败：${cursor.workspaceId}`, { cause: error });
    }
  }

  async getLatest(workspaceId: string, entityType: SyncEntityType, entityId: string): Promise<SyncChange | undefined> {
    try {
      return await getLatestInTransaction(this.database, workspaceId, entityType, entityId);
    } catch (error) {
      throw new Error(`读取 PostgreSQL 最新同步版本失败：${entityType}/${entityId}`, { cause: error });
    }
  }

  async applyRemoteChange(change: SyncChange): Promise<SyncApplyResult> {
    try {
      return await this.database.transaction(transaction => this.applyRemoteChangeInTransaction(transaction, change));
    } catch (error) {
      if (error instanceof SyncApplicationError) throw error;
      throw new Error(`应用 PostgreSQL 远端同步变更失败：${change.entityType}/${change.entityId}`, { cause: error });
    }
  }

  async applyRemoteWorkspaceBootstrap(workspaceChange: SyncChange, ownerMembershipChange: SyncChange): Promise<{ workspace: SyncApplyResult; membership: SyncApplyResult }> {
    if (workspaceChange.workspaceId !== ownerMembershipChange.workspaceId
      || workspaceChange.entityType !== 'workspace' || ownerMembershipChange.entityType !== 'workspace-member') {
      throw new SyncApplicationError('首次同步的工作区和所有者变更类型或归属不匹配');
    }
    try {
      return await this.database.transaction(async transaction => {
        const workspace = await this.applyRemoteChangeInTransaction(transaction, workspaceChange);
        if (workspace.status === 'conflict') throw new SyncApplicationError(`首次同步工作区发生修订冲突：${workspaceChange.entityId}`);
        const membership = await this.applyRemoteChangeInTransaction(transaction, ownerMembershipChange);
        if (membership.status === 'conflict') throw new SyncApplicationError(`首次同步所有者成员记录发生修订冲突：${ownerMembershipChange.entityId}`);
        return { workspace, membership };
      });
    } catch (error) {
      throw new Error(`原子初始化 PostgreSQL 同步工作区失败：${workspaceChange.entityId}`, { cause: error });
    }
  }

  async saveConflict(conflict: SyncConflict): Promise<void> {
    try {
      await this.database.insert(syncConflicts).values({
        conflictId: conflict.conflictId, workspaceId: conflict.workspaceId,
        entityType: conflict.entityType, entityId: conflict.entityId,
        localChangeJson: JSON.stringify(conflict.local), remoteChangeJson: JSON.stringify(conflict.remote),
        detectedAt: conflict.detectedAt, resolvedAt: conflict.resolvedAt ?? null, resolution: conflict.resolution ?? null,
      }).onConflictDoUpdate({
        target: syncConflicts.conflictId,
        set: {
          localChangeJson: JSON.stringify(conflict.local), remoteChangeJson: JSON.stringify(conflict.remote),
          detectedAt: conflict.detectedAt, resolvedAt: conflict.resolvedAt ?? null, resolution: conflict.resolution ?? null,
        },
      });
    } catch (error) {
      throw new Error(`保存 PostgreSQL 同步冲突失败：${conflict.conflictId}`, { cause: error });
    }
  }

  async findConflict(workspaceId: string, conflictId: string): Promise<SyncConflict | undefined> {
    try {
      const [row] = await this.database.select().from(syncConflicts).where(and(
        eq(syncConflicts.workspaceId, workspaceId), eq(syncConflicts.conflictId, conflictId),
      )).limit(1);
      return row ? mapConflict(row) : undefined;
    } catch (error) {
      throw new Error(`读取 PostgreSQL 同步冲突失败：${workspaceId}/${conflictId}`, { cause: error });
    }
  }

  async listConflicts(workspaceId: string, limit: number): Promise<SyncConflict[]> {
    const safeLimit = Math.max(1, Math.min(500, Math.trunc(limit)));
    try {
      const rows = await this.database.select().from(syncConflicts).where(eq(syncConflicts.workspaceId, workspaceId))
        .orderBy(desc(syncConflicts.detectedAt)).limit(safeLimit);
      return rows.map(mapConflict);
    } catch (error) {
      throw new Error(`读取 PostgreSQL 同步冲突列表失败：${workspaceId}`, { cause: error });
    }
  }

  async resolveConflict(workspaceId: string, conflictId: string, resolution: NonNullable<SyncConflict['resolution']>, resolvedAt: string, mergedData?: Record<string, SyncJsonValue>): Promise<SyncConflictResolutionResult | undefined> {
    if ((resolution === 'manual' || resolution === 'merged') && !mergedData) throw new Error('合并解决冲突必须提供合并后的数据');
    try {
      return await this.database.transaction(async transaction => {
        await transaction.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${workspaceId}:${conflictId}`}, 0))`);
        const [row] = await transaction.select().from(syncConflicts).where(and(
          eq(syncConflicts.workspaceId, workspaceId), eq(syncConflicts.conflictId, conflictId), sql`${syncConflicts.resolvedAt} IS NULL`,
        )).limit(1).for('update');
        if (!row) return undefined;
        const conflict = mapConflict(row);
        const source = resolution === 'remote' ? conflict.remote : conflict.local;
        const operation: SyncOperation = resolution === 'manual' || resolution === 'merged' ? 'upsert' : source.operation;
        const data = resolution === 'manual' || resolution === 'merged' ? mergedData : source.data;
        const selected: SyncChange = { ...source, operation, ...(data ? { data } : {}), revision: { ...source.revision, updatedAt: resolvedAt } };
        await applyEntityState(transaction, selected);
        const change = await appendPostgresSyncChange(transaction, {
          workspaceId, entityType: conflict.entityType, entityId: conflict.entityId, operation, data,
          updatedAt: resolvedAt,
        });
        await transaction.update(syncConflicts).set({ resolution, resolvedAt }).where(and(
          eq(syncConflicts.workspaceId, workspaceId), eq(syncConflicts.conflictId, conflictId),
        ));
        return { conflict: { ...conflict, resolution, resolvedAt }, change };
      });
    } catch (error) {
      if (error instanceof SyncApplicationError) throw error;
      throw new Error(`解决 PostgreSQL 同步冲突失败：${conflictId}`, { cause: error });
    }
  }

  /** 只清理所有受信设备已确认的过期删除日志，保留实体版本表中的墓碑。 */
  async cleanupTombstones(input: { retentionBefore: string; limit: number }): Promise<number> {
    const limit = Math.max(1, Math.min(5000, Math.trunc(input.limit)));
    try {
      return await this.database.transaction(async transaction => {
        const candidates = await transaction.select({ sequence: syncChanges.sequence })
          .from(syncChanges)
          .where(sql`${syncChanges.operation} = 'delete'
            AND ${syncChanges.updatedAt} < ${input.retentionBefore}
            AND EXISTS (
              SELECT 1 FROM sync_devices cleanup_trusted_device
              INNER JOIN workspace_members cleanup_trusted_member
                ON cleanup_trusted_member.user_id = cleanup_trusted_device.user_id
               AND cleanup_trusted_member.workspace_id = ${syncChanges.workspaceId}
              WHERE cleanup_trusted_device.status = 'trusted'
            )
            AND NOT EXISTS (
              SELECT 1 FROM sync_devices cleanup_pending_device
              INNER JOIN workspace_members cleanup_pending_member
                ON cleanup_pending_member.user_id = cleanup_pending_device.user_id
               AND cleanup_pending_member.workspace_id = ${syncChanges.workspaceId}
              WHERE cleanup_pending_device.status = 'pending'
            )
            AND ${syncChanges.sequence} <= (
              SELECT MIN(COALESCE(cleanup_cursor.position, 0))
              FROM sync_devices cleanup_device
              INNER JOIN workspace_members cleanup_member
                ON cleanup_member.user_id = cleanup_device.user_id
               AND cleanup_member.workspace_id = ${syncChanges.workspaceId}
              LEFT JOIN sync_device_cursors cleanup_cursor
                ON cleanup_cursor.device_id = cleanup_device.device_id
               AND cleanup_cursor.user_id = cleanup_device.user_id
               AND cleanup_cursor.workspace_id = ${syncChanges.workspaceId}
              WHERE cleanup_device.status = 'trusted'
            )`)
          .orderBy(asc(syncChanges.sequence))
          .limit(limit);
        let deleted = 0;
        for (const candidate of candidates) {
          const removed = await transaction.delete(syncChanges).where(and(
            eq(syncChanges.sequence, candidate.sequence), eq(syncChanges.operation, 'delete'),
          )).returning({ sequence: syncChanges.sequence });
          deleted += removed.length;
        }
        return deleted;
      });
    } catch (error) {
      throw new Error('清理 PostgreSQL 同步墓碑失败', { cause: error });
    }
  }

  private async applyRemoteChangeInTransaction(transaction: PostgresTransaction, change: SyncChange): Promise<SyncApplyResult> {
    const versionKey = `${change.workspaceId}:${change.entityType}:${change.entityId}`;
    await transaction.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${versionKey}, 0))`);
    const [receipt] = await transaction.select().from(syncRemoteReceipts).where(and(
      eq(syncRemoteReceipts.changeId, change.changeId), eq(syncRemoteReceipts.workspaceId, change.workspaceId),
    )).limit(1);
    const current = await getLatestInTransaction(transaction, change.workspaceId, change.entityType, change.entityId);
    const currentRevision = current?.revision.revision ?? 0;
    if (receipt?.status === 'applied') return { status: 'duplicate', currentRevision };
    if (receipt?.status === 'conflict') {
      if (!current) throw new Error(`已记录冲突但缺少当前版本：${change.entityType}/${change.entityId}`);
      return { status: 'conflict', current, ...(receipt.conflictId ? { conflictId: receipt.conflictId } : {}) };
    }
    if (current && current.revision.revision === change.revision.revision
      && current.revision.deviceId === change.revision.deviceId && current.revision.updatedAt === change.revision.updatedAt
      && current.operation === change.operation && sameJson(current.data, change.data)) {
      await transaction.insert(syncRemoteReceipts).values({
        changeId: change.changeId, workspaceId: change.workspaceId, status: 'applied',
        localChangeId: current.changeId, receivedAt: new Date().toISOString(),
      });
      return { status: 'duplicate', currentRevision };
    }
    if (current?.operation === 'delete' && change.operation === 'delete') {
      await transaction.insert(syncRemoteReceipts).values({
        changeId: change.changeId, workspaceId: change.workspaceId, status: 'applied',
        localChangeId: current.changeId, receivedAt: new Date().toISOString(),
      });
      return { status: 'duplicate', currentRevision };
    }
    if (change.baseRevision !== currentRevision) {
      if (!current) throw new Error(`远端同步基线无效且缺少本地版本：${change.entityType}/${change.entityId}`);
      const conflict: SyncConflict = {
        conflictId: randomUUID(), workspaceId: change.workspaceId, entityType: change.entityType,
        entityId: change.entityId, local: current, remote: change, detectedAt: new Date().toISOString(),
      };
      await transaction.insert(syncConflicts).values({
        conflictId: conflict.conflictId, workspaceId: conflict.workspaceId,
        entityType: conflict.entityType, entityId: conflict.entityId,
        localChangeJson: JSON.stringify(conflict.local), remoteChangeJson: JSON.stringify(conflict.remote), detectedAt: conflict.detectedAt,
      });
      await transaction.insert(syncRemoteReceipts).values({
        changeId: change.changeId, workspaceId: change.workspaceId, status: 'conflict',
        conflictId: conflict.conflictId, receivedAt: conflict.detectedAt,
      });
      return { status: 'conflict', current, conflictId: conflict.conflictId };
    }
    await applyEntityState(transaction, change);
    const applied = await appendPostgresSyncChange(transaction, {
      workspaceId: change.workspaceId, entityType: change.entityType, entityId: change.entityId,
      operation: change.operation, data: change.data, baseRevision: currentRevision,
      deviceId: change.revision.deviceId, updatedAt: change.revision.updatedAt,
    });
    await transaction.insert(syncRemoteReceipts).values({
      changeId: change.changeId, workspaceId: change.workspaceId, status: 'applied',
      localChangeId: applied.changeId, receivedAt: new Date().toISOString(),
    });
    return { status: 'applied', currentRevision: currentRevision + 1 };
  }
}
