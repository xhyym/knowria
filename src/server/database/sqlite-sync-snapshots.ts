import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { KnowledgeBaseRagConfig } from '../../shared/contracts.ts';
import { SyncApplicationError } from '../sync/errors.ts';
import type { SyncJsonValue } from '../sync/types.ts';
import { createKnowledgeBasePermissionEntityId } from '../sync/knowledge-base-permission.ts';

type SqliteSyncDatabase = Pick<DatabaseSync, 'exec' | 'prepare'>;
type SqliteSyncSnapshotReader = ReturnType<typeof createSqliteSyncSnapshotReader>;
let configuredReader: SqliteSyncSnapshotReader | undefined;

/** 在 SQLite 数据库初始化时绑定快照读取器，仓储可直接复用而无需依赖旧数据库模块。 */
export function configureSqliteSyncSnapshotReader(database: SqliteSyncDatabase, defaultRag: KnowledgeBaseRagConfig): SqliteSyncSnapshotReader {
  configuredReader = createSqliteSyncSnapshotReader(database, defaultRag);
  return configuredReader;
}

function getConfiguredReader(): SqliteSyncSnapshotReader {
  if (!configuredReader) throw new Error('SQLite 同步快照读取器尚未初始化');
  return configuredReader;
}

export function getConfiguredSqliteSyncSnapshotReader(): SqliteSyncSnapshotReader {
  return getConfiguredReader();
}

export function readKnowledgeBaseSyncData(id: string): Record<string, SyncJsonValue> | undefined {
  return getConfiguredReader().knowledgeBaseSyncData(id);
}

export function readKnowledgeBasePermissionSyncData(knowledgeBaseId: string, userId: string): Record<string, SyncJsonValue> | undefined {
  return getConfiguredReader().knowledgeBasePermissionSyncData(knowledgeBaseId, userId);
}

export function readDocumentSyncData(id: string, options: { includeEnabledChunks?: boolean } = {}): Record<string, SyncJsonValue> | undefined {
  return getConfiguredReader().documentSyncData(id, options.includeEnabledChunks);
}

export function readNoteSyncData(id: string): Record<string, SyncJsonValue> | undefined {
  return getConfiguredReader().noteSyncData(id);
}

export function readThreadSyncData(id: string): Record<string, SyncJsonValue> | undefined {
  return getConfiguredReader().threadSyncData(id);
}

export function readMessageSyncData(id: string): Record<string, SyncJsonValue> | undefined {
  return getConfiguredReader().messageSyncData(id);
}

function toSyncData(value: Record<string, unknown>): Record<string, SyncJsonValue> {
  const serialized = JSON.stringify(value);
  if (!serialized) throw new Error('同步实体数据无法序列化');
  const parsed = JSON.parse(serialized) as SyncJsonValue;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('同步实体数据必须是 JSON 对象');
  return parsed as Record<string, SyncJsonValue>;
}

function text(row: Record<string, unknown>, key: string): string {
  return String(row[key] ?? '');
}

function number(row: Record<string, unknown>, key: string): number {
  return Number(row[key] ?? 0);
}

function nullableText(row: Record<string, unknown>, key: string): string | undefined {
  return row[key] == null ? undefined : String(row[key]);
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string') return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

/** 读取写入同步日志所需的安全快照，知识库凭据不会进入同步数据。 */
export function createSqliteSyncSnapshotReader(database: SqliteSyncDatabase, defaultRag: KnowledgeBaseRagConfig) {
  function ensureSyncUser(userId: string, displayName: string): void {
    database.prepare("INSERT OR IGNORE INTO users(id,display_name,status,created_at) VALUES(?,?,'active',?)")
      .run(userId, displayName || userId, new Date().toISOString());
  }

  function enqueueStorageCleanup(documentId: string): void {
    const object = database.prepare('SELECT id,provider_id,object_key FROM storage_objects WHERE document_id=?').get(documentId) as Record<string, unknown> | undefined;
    if (!object) return;
    const timestamp = new Date().toISOString();
    database.prepare('INSERT INTO storage_cleanup_tasks(id,provider_id,object_key,next_attempt_at,created_at) VALUES(?,?,?,?,?)')
      .run(randomUUID(), text(object, 'provider_id'), text(object, 'object_key'), timestamp, timestamp);
    database.prepare('DELETE FROM storage_objects WHERE id=?').run(text(object, 'id'));
  }

  function deleteSyncedDocument(documentId: string, workspaceId: string): void {
    const document = database.prepare('SELECT workspace_id FROM documents WHERE id=?').get(documentId) as { workspace_id: string } | undefined;
    if (!document) return;
    if (document.workspace_id !== workspaceId) throw new SyncApplicationError(`同步文档不属于当前工作区：${documentId}`);
    database.prepare('DELETE FROM chunks_fts WHERE chunk_id IN (SELECT id FROM document_chunks WHERE document_id=?)').run(documentId);
    enqueueStorageCleanup(documentId);
    database.prepare('DELETE FROM documents WHERE id=? AND workspace_id=?').run(documentId, workspaceId);
  }

  function knowledgeBaseSyncData(id: string): Record<string, SyncJsonValue> | undefined {
    const row = database.prepare('SELECT id,workspace_id,created_by,name,description,rag_config_json,created_at,updated_at FROM knowledge_bases WHERE id=?').get(id) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    const rag = parseJson<KnowledgeBaseRagConfig>(row.rag_config_json, defaultRag);
    const safeRag: KnowledgeBaseRagConfig = {
      ...rag,
      embedding: { ...rag.embedding, apiKey: '' },
      reranker: { ...rag.reranker, apiKey: '' },
    };
    return toSyncData({
      id: text(row, 'id'), workspaceId: text(row, 'workspace_id'), createdBy: text(row, 'created_by'),
      name: text(row, 'name'), description: text(row, 'description'), rag: safeRag,
      createdAt: text(row, 'created_at'), updatedAt: text(row, 'updated_at'),
    });
  }

  function knowledgeBasePermissionSyncData(knowledgeBaseId: string, userId: string): Record<string, SyncJsonValue> | undefined {
    const row = database.prepare('SELECT kb.workspace_id,p.knowledge_base_id,p.user_id,p.permission,p.updated_at FROM knowledge_base_permissions p JOIN knowledge_bases kb ON kb.id=p.knowledge_base_id WHERE p.knowledge_base_id=? AND p.user_id=?').get(knowledgeBaseId, userId) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    const id = createKnowledgeBasePermissionEntityId(knowledgeBaseId, userId);
    return toSyncData({
      id, workspaceId: text(row, 'workspace_id'), knowledgeBaseId: text(row, 'knowledge_base_id'),
      userId: text(row, 'user_id'), permission: text(row, 'permission'), updatedAt: text(row, 'updated_at'),
    });
  }

  function documentSyncData(id: string, includeEnabledChunks = false): Record<string, SyncJsonValue> | undefined {
    const row = database.prepare("SELECT d.id,d.workspace_id,d.knowledge_base_id,d.title,d.source_type,d.source_url,d.mime_type,d.size_bytes,d.summary,d.keywords_json,d.folder_path,d.tags_json,d.chunker_version,d.created_at,d.updated_at,s.provider_id,s.object_key,s.checksum,s.content_type,s.size_bytes AS object_size_bytes,s.status AS object_status FROM documents d LEFT JOIN storage_objects s ON s.document_id=d.id WHERE d.id=?").get(id) as Record<string, unknown> | undefined;
    if (!row || row.object_status !== 'ready' || !nullableText(row, 'provider_id') || !nullableText(row, 'object_key') || !/^[a-f0-9]{64}$/u.test(text(row, 'checksum'))) return undefined;
    const object = { checksum: text(row, 'checksum'), contentType: text(row, 'content_type'), sizeBytes: number(row, 'object_size_bytes') };
    const chunkerVersion = nullableText(row, 'chunker_version') ?? null;
    const chunks = chunkerVersion
      ? database.prepare('SELECT content,enabled FROM document_chunks WHERE document_id=? ORDER BY chunk_index').all(id) as Array<Record<string, unknown>>
      : [];
    const hasDisabledChunks = chunks.some(chunk => number(chunk, 'enabled') === 0);
    return toSyncData({
      id: text(row, 'id'), workspaceId: text(row, 'workspace_id'), knowledgeBaseId: text(row, 'knowledge_base_id'),
      title: text(row, 'title'), sourceType: text(row, 'source_type'), sourceUrl: nullableText(row, 'source_url'), mimeType: text(row, 'mime_type'),
      sizeBytes: number(row, 'size_bytes'), summary: text(row, 'summary'), keywords: parseJson<string[]>(row.keywords_json, []),
      folderPath: text(row, 'folder_path'), tags: parseJson<string[]>(row.tags_json, []), object,
      chunkerVersion,
      ...(chunkerVersion === 'manual-chunks-v1'
        ? { manualChunks: chunks.map(chunk => ({ content: text(chunk, 'content'), enabled: number(chunk, 'enabled') !== 0 })) }
        : chunkerVersion && (includeEnabledChunks || hasDisabledChunks)
          ? { enabledChunks: chunks.map(chunk => number(chunk, 'enabled') !== 0) }
          : {}),
      createdAt: text(row, 'created_at'), updatedAt: text(row, 'updated_at'),
    });
  }

  function noteSyncData(id: string): Record<string, SyncJsonValue> | undefined {
    const row = database.prepare('SELECT * FROM notes WHERE id=?').get(id) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    return toSyncData({
      id: text(row, 'id'), workspaceId: text(row, 'workspace_id'), createdBy: text(row, 'created_by'),
      title: text(row, 'title'), content: text(row, 'content'),
      sourceThreadId: nullableText(row, 'source_thread_id') ?? null,
      linkedKnowledgeBaseId: nullableText(row, 'linked_knowledge_base_id') ?? null,
      createdAt: text(row, 'created_at'), updatedAt: text(row, 'updated_at'),
    });
  }

  function threadSyncData(id: string): Record<string, SyncJsonValue> | undefined {
    const row = database.prepare('SELECT id,workspace_id,created_by,title,knowledge_base_id,model,created_at,updated_at FROM threads WHERE id=?').get(id) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    return toSyncData({
      id: text(row, 'id'), workspaceId: text(row, 'workspace_id'), createdBy: text(row, 'created_by'),
      title: text(row, 'title'), knowledgeBaseId: nullableText(row, 'knowledge_base_id') ?? null,
      model: nullableText(row, 'model') ?? null, createdAt: text(row, 'created_at'), updatedAt: text(row, 'updated_at'),
    });
  }

  function messageSyncData(id: string): Record<string, SyncJsonValue> | undefined {
    const row = database.prepare('SELECT id,thread_id,role,content,reasoning,citations_json,citation_validation_json,knowledge_base_id,knowledge_base_name,model,attachments_json,artifacts_json,widgets_json,created_at FROM messages WHERE id=?').get(id) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    return toSyncData({
      id: text(row, 'id'), threadId: text(row, 'thread_id'), role: text(row, 'role'), content: text(row, 'content'),
      reasoning: nullableText(row, 'reasoning') ?? null, citations: parseJson<SyncJsonValue[]>(row.citations_json, []),
      citationValidation: row.citation_validation_json ? parseJson<SyncJsonValue>(row.citation_validation_json, null) : null,
      knowledgeBaseId: nullableText(row, 'knowledge_base_id') ?? null,
      knowledgeBaseName: nullableText(row, 'knowledge_base_name') ?? null,
      model: nullableText(row, 'model') ?? null, attachments: parseJson<SyncJsonValue[]>(row.attachments_json, []),
      artifacts: row.artifacts_json ? parseJson<SyncJsonValue[]>(row.artifacts_json, []) : [],
      widgets: row.widgets_json ? parseJson<SyncJsonValue[]>(row.widgets_json, []) : [],
      createdAt: text(row, 'created_at'),
    });
  }

  function workspaceSyncData(id: string): Record<string, SyncJsonValue> | undefined {
    const row = database.prepare('SELECT id,name,kind,created_by,created_at,updated_at FROM workspaces WHERE id=?').get(id) as Record<string, unknown> | undefined;
    return row ? toSyncData({
      id: text(row, 'id'), name: text(row, 'name'), kind: text(row, 'kind'), createdBy: text(row, 'created_by'),
      createdAt: text(row, 'created_at'), updatedAt: text(row, 'updated_at'),
    }) : undefined;
  }

  function memberSyncData(workspaceId: string, userId: string): Record<string, SyncJsonValue> | undefined {
    const row = database.prepare('SELECT m.workspace_id,m.user_id,m.role,m.joined_at,u.display_name FROM workspace_members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND m.user_id=?').get(workspaceId, userId) as Record<string, unknown> | undefined;
    return row ? toSyncData({
      workspaceId: text(row, 'workspace_id'), userId: text(row, 'user_id'), displayName: text(row, 'display_name'),
      role: text(row, 'role'), joinedAt: text(row, 'joined_at'),
    }) : undefined;
  }

  return {
    knowledgeBaseSyncData, knowledgeBasePermissionSyncData, documentSyncData, noteSyncData, threadSyncData, messageSyncData,
    workspaceSyncData, memberSyncData, ensureSyncUser, enqueueStorageCleanup, deleteSyncedDocument,
  };
}
