import type { DatabaseSync } from 'node:sqlite';
import type { KnowledgeBaseRagConfig } from '../../shared/contracts.ts';
import { SyncApplicationError } from '../sync/errors.ts';
import { createKnowledgeBasePermissionEntityId } from '../sync/knowledge-base-permission.ts';
import type { SyncChange, SyncEntityType, SyncJsonValue, SyncOperation } from '../sync/types.ts';

type SqliteSyncDatabase = Pick<DatabaseSync, 'exec' | 'prepare'>;
type AppendSyncChangeInput = {
  workspaceId: string;
  entityType: SyncEntityType;
  entityId: string;
  operation: SyncOperation;
  data?: Record<string, SyncJsonValue>;
  updatedAt?: string;
};

export type SyncSnapshotDependencies = {
  noteSyncData(entityId: string): Record<string, SyncJsonValue> | undefined;
  appendSyncChange(input: AppendSyncChangeInput): SyncChange;
  ensureSyncUser(userId: string, displayName: string): void;
  enqueueStorageCleanup(documentId: string): void;
  deleteSyncedDocument(documentId: string, workspaceId: string): void;
};

function fieldNumber(row: Record<string, unknown>, key: string): number {
  const value = Number(row[key]);
  if (!Number.isFinite(value)) throw new SyncApplicationError(`同步数据库字段 ${key} 无效`);
  return value;
}

function requireSyncSnapshot(change: SyncChange): Record<string, SyncJsonValue> {
  if (!change.data) throw new SyncApplicationError(`同步实体缺少快照数据：${change.entityType}/${change.entityId}`);
  return change.data;
}

function requireSyncText(snapshot: Record<string, SyncJsonValue>, key: string, change: SyncChange): string {
  const value = snapshot[key];
  if (typeof value !== 'string') throw new SyncApplicationError(`同步实体字段 ${key} 无效：${change.entityType}/${change.entityId}`);
  return value;
}

function requireSyncNullableText(snapshot: Record<string, SyncJsonValue>, key: string, change: SyncChange): string | null {
  const value = snapshot[key];
  if (value === null) return null;
  if (typeof value !== 'string') throw new SyncApplicationError(`同步实体字段 ${key} 无效：${change.entityType}/${change.entityId}`);
  return value;
}

export function applySqliteSyncEntityState(database: SqliteSyncDatabase, change: SyncChange, dependencies: SyncSnapshotDependencies): void {
  const timestamp = change.revision.updatedAt;
  if (change.operation === 'delete') {
    switch (change.entityType) {
      case 'workspace':
        throw new SyncApplicationError('工作区删除尚未开放，远端工作区 tombstone 无法应用');
      case 'workspace-member': {
        const prefix = `${change.workspaceId}:`;
        if (!change.entityId.startsWith(prefix)) throw new SyncApplicationError(`同步成员 ID 与工作区不匹配：${change.entityId}`);
        const userId = change.entityId.slice(`${change.workspaceId}:`.length);
        const permissionRows = database.prepare('SELECT p.knowledge_base_id FROM knowledge_base_permissions p JOIN knowledge_bases kb ON kb.id=p.knowledge_base_id WHERE kb.workspace_id=? AND p.user_id=?')
          .all(change.workspaceId, userId) as Array<{ knowledge_base_id: string }>;
        for (const permission of permissionRows) {
          database.prepare('DELETE FROM knowledge_base_permissions WHERE knowledge_base_id=? AND user_id=?')
            .run(permission.knowledge_base_id, userId);
        }
        database.prepare('DELETE FROM workspace_members WHERE workspace_id=? AND user_id=?').run(change.workspaceId, userId);
        return;
      }
      case 'knowledge-base-permission':
        throw new SyncApplicationError('知识库权限恢复继承必须通过 inherit 快照同步');
      case 'knowledge-base': {
        const knowledgeBase = database.prepare('SELECT workspace_id FROM knowledge_bases WHERE id=?').get(change.entityId) as { workspace_id: string } | undefined;
        if (!knowledgeBase) return;
        if (knowledgeBase.workspace_id !== change.workspaceId) throw new SyncApplicationError(`同步知识库不属于当前工作区：${change.entityId}`);
        const linkedNotes = database.prepare('SELECT id FROM notes WHERE linked_knowledge_base_id=? AND workspace_id=?').all(change.entityId, change.workspaceId) as Array<{ id: string }>;
        for (const note of linkedNotes) {
          database.prepare('UPDATE notes SET linked_knowledge_base_id=NULL,updated_at=? WHERE id=? AND workspace_id=?').run(timestamp, note.id, change.workspaceId);
          const data = dependencies.noteSyncData(note.id);
          if (data) dependencies.appendSyncChange({ workspaceId: change.workspaceId, entityType: 'note', entityId: note.id, operation: 'upsert', data, updatedAt: timestamp });
        }
        const documents = database.prepare('SELECT id FROM documents WHERE knowledge_base_id=? AND workspace_id=?').all(change.entityId, change.workspaceId) as Array<{ id: string }>;
        for (const document of documents) {
          dependencies.appendSyncChange({ workspaceId: change.workspaceId, entityType: 'document', entityId: document.id, operation: 'delete', updatedAt: timestamp });
          database.prepare('DELETE FROM chunks_fts WHERE chunk_id IN (SELECT id FROM document_chunks WHERE document_id=?)').run(document.id);
          dependencies.enqueueStorageCleanup(document.id);
        }
        database.prepare('DELETE FROM knowledge_bases WHERE id=? AND workspace_id=?').run(change.entityId, change.workspaceId);
        return;
      }
      case 'document':
        dependencies.deleteSyncedDocument(change.entityId, change.workspaceId);
        return;
      case 'note':
        database.prepare('DELETE FROM notes WHERE id=? AND workspace_id=?').run(change.entityId, change.workspaceId);
        return;
      case 'thread': {
        const thread = database.prepare('SELECT workspace_id FROM threads WHERE id=?').get(change.entityId) as { workspace_id: string } | undefined;
        if (!thread) return;
        if (thread.workspace_id !== change.workspaceId) throw new SyncApplicationError(`同步会话不属于当前工作区：${change.entityId}`);
        const messages = database.prepare('SELECT id FROM messages WHERE thread_id=?').all(change.entityId) as Array<{ id: string }>;
        for (const message of messages) dependencies.appendSyncChange({ workspaceId: change.workspaceId, entityType: 'message', entityId: message.id, operation: 'delete', updatedAt: timestamp });
        database.prepare('DELETE FROM threads WHERE id=? AND workspace_id=?').run(change.entityId, change.workspaceId);
        return;
      }
      case 'message': {
        const result = database.prepare('DELETE FROM messages WHERE id=? AND thread_id IN (SELECT id FROM threads WHERE workspace_id=?)').run(change.entityId, change.workspaceId);
        if (Number(result.changes) === 0) {
          const elsewhere = database.prepare('SELECT 1 FROM messages WHERE id=?').get(change.entityId);
          if (elsewhere) throw new SyncApplicationError(`同步消息不属于当前工作区：${change.entityId}`);
        }
        return;
      }
    }
  }

  const snapshot = requireSyncSnapshot(change);
  switch (change.entityType) {
    case 'workspace': {
      const id = requireSyncText(snapshot, 'id', change);
      const createdBy = requireSyncText(snapshot, 'createdBy', change);
      const name = requireSyncText(snapshot, 'name', change);
      const kind = requireSyncText(snapshot, 'kind', change);
      if (id !== change.workspaceId || id !== change.entityId || (kind !== 'personal' && kind !== 'team')) throw new SyncApplicationError(`同步工作区快照无效：${change.entityId}`);
      const existing = database.prepare('SELECT created_by,kind FROM workspaces WHERE id=?').get(id) as { created_by: string; kind: 'personal' | 'team' } | undefined;
      if (existing && (existing.created_by !== createdBy || existing.kind !== kind)) throw new SyncApplicationError(`同步工作区不能更改创建者或类型：${id}`);
      dependencies.ensureSyncUser(createdBy, createdBy);
      database.prepare('INSERT INTO workspaces(id,name,kind,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,updated_at=excluded.updated_at')
        .run(id, name, kind, createdBy, requireSyncText(snapshot, 'createdAt', change), requireSyncText(snapshot, 'updatedAt', change));
      return;
    }
    case 'workspace-member': {
      const userId = requireSyncText(snapshot, 'userId', change);
      const role = requireSyncText(snapshot, 'role', change);
      if (`${change.workspaceId}:${userId}` !== change.entityId) throw new SyncApplicationError(`同步成员 ID 与快照不匹配：${change.entityId}`);
      if (!database.prepare('SELECT 1 FROM workspaces WHERE id=?').get(change.workspaceId)) throw new SyncApplicationError(`同步成员所属工作区尚未创建：${change.workspaceId}`);
      dependencies.ensureSyncUser(userId, typeof snapshot.displayName === 'string' ? snapshot.displayName : userId);
      database.prepare('INSERT INTO workspace_members(workspace_id,user_id,role,joined_at) VALUES(?,?,?,?) ON CONFLICT(workspace_id,user_id) DO UPDATE SET role=excluded.role,joined_at=excluded.joined_at')
        .run(change.workspaceId, userId, role, requireSyncText(snapshot, 'joinedAt', change));
      return;
    }
    case 'knowledge-base': {
      const id = requireSyncText(snapshot, 'id', change);
      if (id !== change.entityId || snapshot.workspaceId !== change.workspaceId) throw new SyncApplicationError(`同步知识库快照无效：${change.entityId}`);
      const workspace = database.prepare('SELECT created_by FROM workspaces WHERE id=?').get(change.workspaceId) as { created_by: string } | undefined;
      if (!workspace) throw new SyncApplicationError(`同步知识库所属工作区尚未创建：${change.workspaceId}`);
      const current = database.prepare('SELECT workspace_id,created_by FROM knowledge_bases WHERE id=?').get(id) as { workspace_id: string; created_by: string } | undefined;
      if (current && current.workspace_id !== change.workspaceId) throw new SyncApplicationError(`同步知识库 ID 已被其他工作区占用：${id}`);
      const ragValue = snapshot.rag;
      if (!ragValue || typeof ragValue !== 'object' || Array.isArray(ragValue)) throw new SyncApplicationError(`同步知识库缺少检索配置：${id}`);
      const rag = JSON.parse(JSON.stringify(ragValue)) as KnowledgeBaseRagConfig;
      const safeRag: KnowledgeBaseRagConfig = { ...rag, embedding: { ...rag.embedding, apiKey: '' }, reranker: { ...rag.reranker, apiKey: '' } };
      const createdBy = typeof snapshot.createdBy === 'string' ? snapshot.createdBy : current?.created_by ?? workspace.created_by;
      database.prepare('INSERT INTO knowledge_bases(id,workspace_id,created_by,name,description,rag_config_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,description=excluded.description,rag_config_json=excluded.rag_config_json,updated_at=excluded.updated_at')
        .run(id, change.workspaceId, createdBy, requireSyncText(snapshot, 'name', change), requireSyncText(snapshot, 'description', change), JSON.stringify(safeRag), requireSyncText(snapshot, 'createdAt', change), requireSyncText(snapshot, 'updatedAt', change));
      return;
    }
    case 'knowledge-base-permission': {
      const id = requireSyncText(snapshot, 'id', change);
      const knowledgeBaseId = requireSyncText(snapshot, 'knowledgeBaseId', change);
      const userId = requireSyncText(snapshot, 'userId', change);
      const permission = requireSyncText(snapshot, 'permission', change);
      if (id !== change.entityId || snapshot.workspaceId !== change.workspaceId
        || id !== createKnowledgeBasePermissionEntityId(knowledgeBaseId, userId)
        || !['viewer', 'editor', 'blocked', 'inherit'].includes(permission)) {
        throw new SyncApplicationError(`同步知识库成员权限快照无效：${change.entityId}`);
      }
      const knowledgeBase = database.prepare('SELECT workspace_id FROM knowledge_bases WHERE id=?').get(knowledgeBaseId) as { workspace_id: string } | undefined;
      if (!knowledgeBase || knowledgeBase.workspace_id !== change.workspaceId) throw new SyncApplicationError(`同步权限所属知识库尚未创建或不属于当前工作区：${knowledgeBaseId}`);
      if (permission === 'inherit') {
        database.prepare('DELETE FROM knowledge_base_permissions WHERE knowledge_base_id=? AND user_id=?').run(knowledgeBaseId, userId);
        return;
      }
      if (!database.prepare('SELECT 1 FROM workspace_members WHERE workspace_id=? AND user_id=?').get(change.workspaceId, userId)) {
        throw new SyncApplicationError(`同步权限目标用户不是当前工作区成员：${userId}`);
      }
      database.prepare('INSERT INTO knowledge_base_permissions(knowledge_base_id,user_id,permission,updated_at) VALUES(?,?,?,?) ON CONFLICT(knowledge_base_id,user_id) DO UPDATE SET permission=excluded.permission,updated_at=excluded.updated_at')
        .run(knowledgeBaseId, userId, permission, requireSyncText(snapshot, 'updatedAt', change));
      return;
    }
    case 'document': {
      const id = requireSyncText(snapshot, 'id', change);
      const objectValue = snapshot.object;
      const object = objectValue && typeof objectValue === 'object' && !Array.isArray(objectValue) ? objectValue : undefined;
      if (id !== change.entityId || snapshot.workspaceId !== change.workspaceId || !object) throw new SyncApplicationError(`同步文档快照无效：${change.entityId}`);
      const knowledgeBaseId = requireSyncText(snapshot, 'knowledgeBaseId', change);
      const existing = database.prepare('SELECT workspace_id,knowledge_base_id,chunker_version FROM documents WHERE id=?').get(id) as { workspace_id: string; knowledge_base_id: string; chunker_version: string | null } | undefined;
      if (!existing) throw new SyncApplicationError(`文档原始文件传输与解析流程尚未完成，暂时不能应用此同步变更：${id}`);
      if (existing.workspace_id !== change.workspaceId || existing.knowledge_base_id !== knowledgeBaseId) throw new SyncApplicationError(`同步文档工作区或知识库与本地记录不匹配：${id}`);
      const objectRow = database.prepare("SELECT checksum,content_type,size_bytes,status FROM storage_objects WHERE document_id=?").get(id) as Record<string, unknown> | undefined;
      if (!objectRow || objectRow.status !== 'ready' || objectRow.checksum !== object.checksum || objectRow.content_type !== object.contentType || fieldNumber(objectRow, 'size_bytes') !== Number(object.sizeBytes)) {
        throw new SyncApplicationError(`文档原始文件对象尚未同步或校验不一致：${id}`);
      }
      const folderPath = typeof snapshot.folderPath === 'string' ? snapshot.folderPath : '';
      const tags = Array.isArray(snapshot.tags) && snapshot.tags.every(tag => typeof tag === 'string') ? snapshot.tags : [];
      const keywords = Array.isArray(snapshot.keywords) && snapshot.keywords.every(keyword => typeof keyword === 'string') ? snapshot.keywords : [];
      const chunkerVersion = snapshot.chunkerVersion === null
        ? null
        : typeof snapshot.chunkerVersion === 'string' ? snapshot.chunkerVersion : existing?.chunker_version ?? null;
      database.prepare('UPDATE documents SET title=?,source_type=?,source_url=?,mime_type=?,size_bytes=?,summary=?,keywords_json=?,folder_path=?,tags_json=?,chunker_version=?,updated_at=? WHERE id=? AND workspace_id=?')
        .run(requireSyncText(snapshot, 'title', change), requireSyncText(snapshot, 'sourceType', change), typeof snapshot.sourceUrl === 'string' ? snapshot.sourceUrl : null, requireSyncText(snapshot, 'mimeType', change), Number(snapshot.sizeBytes), typeof snapshot.summary === 'string' ? snapshot.summary : '', JSON.stringify(keywords), folderPath, JSON.stringify(tags), chunkerVersion, requireSyncText(snapshot, 'updatedAt', change), id, change.workspaceId);
      if (Array.isArray(snapshot.enabledChunks)) {
        const updateChunkEnabled = database.prepare('UPDATE document_chunks SET enabled=? WHERE document_id=? AND chunk_index=?');
        for (const [chunkIndex, enabled] of snapshot.enabledChunks.entries()) {
          if (typeof enabled === 'boolean') updateChunkEnabled.run(enabled ? 1 : 0, id, chunkIndex);
        }
      }
      return;
    }
    case 'note': {
      const id = requireSyncText(snapshot, 'id', change);
      if (id !== change.entityId || snapshot.workspaceId !== change.workspaceId) throw new SyncApplicationError(`同步笔记快照无效：${change.entityId}`);
      const current = database.prepare('SELECT workspace_id,created_by FROM notes WHERE id=?').get(id) as { workspace_id: string; created_by: string } | undefined;
      if (current && current.workspace_id !== change.workspaceId) throw new SyncApplicationError(`同步笔记 ID 已被其他工作区占用：${id}`);
      const createdBy = typeof snapshot.createdBy === 'string' ? snapshot.createdBy : current?.created_by ?? 'local-user';
      const sourceThreadId = requireSyncNullableText(snapshot, 'sourceThreadId', change);
      const linkedKnowledgeBaseId = requireSyncNullableText(snapshot, 'linkedKnowledgeBaseId', change);
      if (sourceThreadId) {
        const sourceThread = database.prepare('SELECT workspace_id FROM threads WHERE id=?').get(sourceThreadId) as { workspace_id: string } | undefined;
        if (!sourceThread || sourceThread.workspace_id !== change.workspaceId) throw new SyncApplicationError(`笔记来源会话尚未创建或不属于当前工作区：${sourceThreadId}`);
      }
      if (linkedKnowledgeBaseId) {
        const knowledgeBase = database.prepare('SELECT workspace_id FROM knowledge_bases WHERE id=?').get(linkedKnowledgeBaseId) as { workspace_id: string } | undefined;
        if (!knowledgeBase || knowledgeBase.workspace_id !== change.workspaceId) throw new SyncApplicationError(`笔记关联知识库尚未创建或不属于当前工作区：${linkedKnowledgeBaseId}`);
      }
      database.prepare('INSERT INTO notes(id,workspace_id,created_by,title,content,source_thread_id,linked_knowledge_base_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,content=excluded.content,source_thread_id=excluded.source_thread_id,linked_knowledge_base_id=excluded.linked_knowledge_base_id,updated_at=excluded.updated_at')
        .run(id, change.workspaceId, createdBy, requireSyncText(snapshot, 'title', change), requireSyncText(snapshot, 'content', change), sourceThreadId, linkedKnowledgeBaseId, requireSyncText(snapshot, 'createdAt', change), requireSyncText(snapshot, 'updatedAt', change));
      return;
    }
    case 'thread': {
      const id = requireSyncText(snapshot, 'id', change);
      if (id !== change.entityId || snapshot.workspaceId !== change.workspaceId) throw new SyncApplicationError(`同步会话快照无效：${change.entityId}`);
      const current = database.prepare('SELECT workspace_id,created_by FROM threads WHERE id=?').get(id) as { workspace_id: string; created_by: string } | undefined;
      if (current && current.workspace_id !== change.workspaceId) throw new SyncApplicationError(`同步会话 ID 已被其他工作区占用：${id}`);
      const createdBy = typeof snapshot.createdBy === 'string' ? snapshot.createdBy : current?.created_by ?? 'local-user';
      const knowledgeBaseId = requireSyncNullableText(snapshot, 'knowledgeBaseId', change);
      if (knowledgeBaseId) {
        const knowledgeBase = database.prepare('SELECT workspace_id FROM knowledge_bases WHERE id=?').get(knowledgeBaseId) as { workspace_id: string } | undefined;
        if (!knowledgeBase || knowledgeBase.workspace_id !== change.workspaceId) throw new SyncApplicationError(`会话关联知识库尚未创建或不属于当前工作区：${knowledgeBaseId}`);
      }
      database.prepare('INSERT INTO threads(id,workspace_id,created_by,title,knowledge_base_id,model,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,knowledge_base_id=excluded.knowledge_base_id,model=excluded.model,updated_at=excluded.updated_at')
        .run(id, change.workspaceId, createdBy, requireSyncText(snapshot, 'title', change), knowledgeBaseId, requireSyncNullableText(snapshot, 'model', change), requireSyncText(snapshot, 'createdAt', change), requireSyncText(snapshot, 'updatedAt', change));
      return;
    }
    case 'message': {
      const id = requireSyncText(snapshot, 'id', change);
      const threadId = requireSyncText(snapshot, 'threadId', change);
      if (id !== change.entityId) throw new SyncApplicationError(`同步消息快照无效：${change.entityId}`);
      const thread = database.prepare('SELECT workspace_id FROM threads WHERE id=?').get(threadId) as { workspace_id: string } | undefined;
      if (!thread || thread.workspace_id !== change.workspaceId) throw new SyncApplicationError(`同步消息所属会话尚未创建或不属于当前工作区：${id}`);
      const knowledgeBaseId = requireSyncNullableText(snapshot, 'knowledgeBaseId', change);
      if (knowledgeBaseId) {
        const knowledgeBase = database.prepare('SELECT workspace_id FROM knowledge_bases WHERE id=?').get(knowledgeBaseId) as { workspace_id: string } | undefined;
        if (!knowledgeBase || knowledgeBase.workspace_id !== change.workspaceId) throw new SyncApplicationError(`消息关联知识库尚未创建或不属于当前工作区：${knowledgeBaseId}`);
      }
      const current = database.prepare('SELECT thread_id FROM messages WHERE id=?').get(id) as { thread_id: string } | undefined;
      if (current && current.thread_id !== threadId) throw new SyncApplicationError(`同步消息 ID 已关联其他会话：${id}`);
      const jsonArray = (key: string): string => {
        const value = snapshot[key];
        if (value === undefined || value === null) return '[]';
        if (!Array.isArray(value)) throw new SyncApplicationError(`同步消息字段 ${key} 无效：${id}`);
        return JSON.stringify(value);
      };
      const citationValidation = snapshot.citationValidation;
      database.prepare('INSERT INTO messages(id,thread_id,role,content,reasoning,citations_json,citation_validation_json,knowledge_base_id,knowledge_base_name,model,attachments_json,created_at,artifacts_json,widgets_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET role=excluded.role,content=excluded.content,reasoning=excluded.reasoning,citations_json=excluded.citations_json,citation_validation_json=excluded.citation_validation_json,knowledge_base_id=excluded.knowledge_base_id,knowledge_base_name=excluded.knowledge_base_name,model=excluded.model,attachments_json=excluded.attachments_json,created_at=excluded.created_at,artifacts_json=COALESCE(excluded.artifacts_json, messages.artifacts_json),widgets_json=COALESCE(excluded.widgets_json, messages.widgets_json)')
        .run(id, threadId, requireSyncText(snapshot, 'role', change), requireSyncText(snapshot, 'content', change), requireSyncNullableText(snapshot, 'reasoning', change), jsonArray('citations'), citationValidation === undefined || citationValidation === null ? null : JSON.stringify(citationValidation), knowledgeBaseId, requireSyncNullableText(snapshot, 'knowledgeBaseName', change), requireSyncNullableText(snapshot, 'model', change), jsonArray('attachments'), requireSyncText(snapshot, 'createdAt', change), snapshot.artifacts === undefined || snapshot.artifacts === null ? null : jsonArray('artifacts'), snapshot.widgets === undefined || snapshot.widgets === null ? null : jsonArray('widgets'));
      return;
    }
  }
}

