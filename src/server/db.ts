import { createDefaultKnowledgeBaseRagConfig, createDefaultModelSettings } from './models/default-settings.ts';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteSyncEntityState } from './database/sqlite-sync-snapshot-applier.ts';
import {
  appendSyncChangeInTransaction as appendSqliteSyncChangeInTransaction,
  appendSyncChange as appendSqliteSyncChange,
  configureSqliteSyncDatabase,
  applyRemoteSyncChangeInTransaction as applySqliteRemoteSyncChangeInTransaction,
  cleanupSyncTombstones as cleanupSqliteSyncTombstones,
  getLatestSyncChange as getLatestSqliteSyncChange,
  getLocalSyncDeviceId,
  resolveSyncConflictInTransaction as resolveSqliteSyncConflictInTransaction,
} from './database/sqlite-sync-transactions.ts';
import { configureSqliteSyncSnapshotReader } from './database/sqlite-sync-snapshots.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { deleteCredential, getCredential, setCredential } from './credential-store.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type {
  BackgroundTask, BackgroundTaskType, ChatMessage, ChatThreadDetail, ChatThreadSummary, ChatThreadSummaryPage, CitationItem, ChatStreamEvent, DocumentChunk,
  CitationValidation, GlobalModelSettings, KnowledgeBase, KnowledgeBaseRagConfig, KnowledgeDocument, StorageProviderConfig,
  NoteItem, RetrievedChunk, SourceMigrationEvent, HarnessRun, HarnessRunEvent, HarnessTaskMode,
  SyncApplyResult, SyncCursorAcknowledgement, SyncDeviceRecord, SyncDeviceStatus,
} from '../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { loadEnvConfig } from './env.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { StorageObjectRecord } from './repositories/storage-object-types.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { WorkspaceKind, WorkspaceMemberSummary, WorkspaceMembership, WorkspaceRecord, WorkspaceRole } from './repositories/workspace-repository.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { UserRecord, UserStatus } from './repositories/user-repository.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { HarnessCheckpoint, HarnessCheckpointRecord } from './repositories/harness-repository.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { SyncBatch, SyncChange, SyncConflict, SyncConflictResolutionResult, SyncCursor, SyncEntityType, SyncJsonValue, SyncOperation } from './sync/types.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { SyncApplicationError } from './sync/errors.ts';

const envConfig = loadEnvConfig();
const dbPath = envConfig.dbPath === ':memory:' ? ':memory:' : resolve(process.cwd(), envConfig.dbPath);
if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
export const database = new DatabaseSync(dbPath);
configureSqliteSyncDatabase(database);
database.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
database.exec(`
CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, display_name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('personal','team')), created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, FOREIGN KEY(created_by) REFERENCES users(id));
CREATE TABLE IF NOT EXISTS workspace_members (workspace_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('owner','admin','member','viewer')), joined_at TEXT NOT NULL, PRIMARY KEY(workspace_id,user_id), FOREIGN KEY(workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE, FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS idx_workspace_members_user ON workspace_members(user_id,workspace_id);
CREATE TABLE IF NOT EXISTS workspace_invitations (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, role TEXT NOT NULL CHECK(role IN ('owner','admin','member','viewer')), created_by TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, accepted_by TEXT, accepted_at TEXT, revoked_at TEXT, FOREIGN KEY(workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE, FOREIGN KEY(created_by) REFERENCES users(id), FOREIGN KEY(accepted_by) REFERENCES users(id));
CREATE INDEX IF NOT EXISTS idx_workspace_invitations_workspace ON workspace_invitations(workspace_id,created_at DESC);
CREATE TABLE IF NOT EXISTS knowledge_bases (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, created_by TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL, rag_config_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_knowledge_bases_workspace_created ON knowledge_bases(workspace_id,created_at);
CREATE TABLE IF NOT EXISTS knowledge_base_permissions (knowledge_base_id TEXT NOT NULL, user_id TEXT NOT NULL, permission TEXT NOT NULL CHECK(permission IN ('viewer','editor','blocked')), updated_at TEXT NOT NULL, PRIMARY KEY(knowledge_base_id,user_id), FOREIGN KEY(knowledge_base_id) REFERENCES knowledge_bases(id) ON DELETE CASCADE, FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS idx_knowledge_base_permissions_user ON knowledge_base_permissions(user_id,knowledge_base_id);
CREATE TABLE IF NOT EXISTS knowledge_base_share_links (id TEXT PRIMARY KEY, knowledge_base_id TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, created_by TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT, revoked_at TEXT, last_used_at TEXT, FOREIGN KEY(knowledge_base_id) REFERENCES knowledge_bases(id) ON DELETE CASCADE, FOREIGN KEY(created_by) REFERENCES users(id));
CREATE INDEX IF NOT EXISTS idx_knowledge_base_share_links_kb ON knowledge_base_share_links(knowledge_base_id,created_at DESC);
CREATE TABLE IF NOT EXISTS documents (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, knowledge_base_id TEXT NOT NULL, title TEXT NOT NULL, source_type TEXT NOT NULL, source_url TEXT, mime_type TEXT NOT NULL, raw_content TEXT NOT NULL, parsed_content TEXT NOT NULL DEFAULT '', size_bytes INTEGER NOT NULL, chunk_count INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, error_message TEXT, embedding_model TEXT, embedding_dimensions INTEGER, parser_version TEXT, chunker_version TEXT, summary TEXT NOT NULL DEFAULT '', keywords_json TEXT NOT NULL DEFAULT '[]', folder_path TEXT NOT NULL DEFAULT '', tags_json TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, FOREIGN KEY (knowledge_base_id) REFERENCES knowledge_bases(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS document_chunks (id TEXT PRIMARY KEY, document_id TEXT NOT NULL, knowledge_base_id TEXT NOT NULL, chunk_index INTEGER NOT NULL, content TEXT NOT NULL, token_estimate INTEGER NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE, FOREIGN KEY (knowledge_base_id) REFERENCES knowledge_bases(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS chunk_embeddings (chunk_id TEXT PRIMARY KEY, document_id TEXT NOT NULL, knowledge_base_id TEXT NOT NULL, embedding_key TEXT NOT NULL, dimensions INTEGER NOT NULL, vector_blob BLOB NOT NULL, created_at TEXT NOT NULL, FOREIGN KEY (chunk_id) REFERENCES document_chunks(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS storage_providers (id TEXT PRIMARY KEY, kind TEXT NOT NULL, config_json TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, is_default INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS storage_objects (id TEXT PRIMARY KEY, document_id TEXT NOT NULL UNIQUE, knowledge_base_id TEXT NOT NULL, provider_id TEXT NOT NULL, object_key TEXT NOT NULL, size_bytes INTEGER NOT NULL DEFAULT 0, content_type TEXT NOT NULL, checksum TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', last_error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, FOREIGN KEY (provider_id) REFERENCES storage_providers(id) ON DELETE RESTRICT);
CREATE INDEX IF NOT EXISTS idx_storage_objects_provider ON storage_objects(provider_id);
CREATE TABLE IF NOT EXISTS storage_cleanup_tasks (id TEXT PRIMARY KEY, provider_id TEXT NOT NULL, object_key TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at TEXT NOT NULL, last_error TEXT, created_at TEXT NOT NULL, FOREIGN KEY (provider_id) REFERENCES storage_providers(id) ON DELETE RESTRICT);
CREATE TABLE IF NOT EXISTS background_tasks (id TEXT PRIMARY KEY, type TEXT NOT NULL, status TEXT NOT NULL, payload_json TEXT NOT NULL, progress INTEGER NOT NULL DEFAULT 0, message TEXT, error_message TEXT, result_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS harness_runs (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, status TEXT NOT NULL, current_step TEXT NOT NULL, query TEXT NOT NULL, knowledge_base_id TEXT, chat_provider_id TEXT, model TEXT, error_message TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, completed_at TEXT, workspace_id TEXT NOT NULL DEFAULT 'default', created_by TEXT NOT NULL DEFAULT 'local-user', retry_context_json TEXT NOT NULL DEFAULT '{}', checkpoint_json TEXT);
CREATE TABLE IF NOT EXISTS harness_run_events (id TEXT PRIMARY KEY, run_id TEXT NOT NULL, sequence INTEGER NOT NULL, event_json TEXT NOT NULL, created_at TEXT NOT NULL, FOREIGN KEY (run_id) REFERENCES harness_runs(id) ON DELETE CASCADE, UNIQUE(run_id,sequence));
CREATE INDEX IF NOT EXISTS idx_harness_runs_thread ON harness_runs(thread_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_harness_run_events_run ON harness_run_events(run_id,sequence);
CREATE TABLE IF NOT EXISTS harness_tool_approvals (id TEXT PRIMARY KEY, run_id TEXT NOT NULL, workspace_id TEXT NOT NULL, created_by TEXT NOT NULL, tool_call_id TEXT NOT NULL, tool_name TEXT NOT NULL, summary TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','approved','denied','consumed','interrupted')), created_at TEXT NOT NULL, updated_at TEXT NOT NULL, FOREIGN KEY(run_id) REFERENCES harness_runs(id) ON DELETE CASCADE, UNIQUE(run_id,tool_call_id));
CREATE INDEX IF NOT EXISTS idx_harness_tool_approvals_run ON harness_tool_approvals(run_id,created_at);
CREATE TABLE IF NOT EXISTS source_migration_events (id TEXT PRIMARY KEY, task_id TEXT NOT NULL, document_id TEXT NOT NULL, outcome TEXT NOT NULL, details TEXT, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_source_migration_events_task ON source_migration_events(task_id,created_at);
CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(chunk_id UNINDEXED, knowledge_base_id UNINDEXED, content, tokenize='unicode61');
CREATE TABLE IF NOT EXISTS threads (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, created_by TEXT NOT NULL, title TEXT NOT NULL, knowledge_base_id TEXT, knowledge_base_ids_json TEXT, model TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_threads_updated ON threads(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_threads_workspace_updated ON threads(workspace_id,updated_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, reasoning TEXT, citations_json TEXT, citation_validation_json TEXT, knowledge_base_id TEXT, knowledge_base_name TEXT, knowledge_base_ids_json TEXT, model TEXT, attachments_json TEXT, artifacts_json TEXT, widgets_json TEXT, created_at TEXT NOT NULL, FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS plugin_files (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, thread_id TEXT, message_id TEXT, kind TEXT NOT NULL CHECK(kind IN ('upload','artifact')), file_name TEXT NOT NULL, mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL, checksum TEXT NOT NULL DEFAULT '', provider_id TEXT NOT NULL, object_key TEXT NOT NULL, saved_document_id TEXT, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_plugin_files_workspace ON plugin_files(workspace_id, created_at);
CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, created_by TEXT NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL, source_thread_id TEXT, linked_knowledge_base_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_notes_workspace_updated ON notes(workspace_id,updated_at);
CREATE INDEX IF NOT EXISTS idx_documents_kb ON documents(knowledge_base_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_chunks_kb ON document_chunks(knowledge_base_id);
CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id, created_at);
CREATE TABLE IF NOT EXISTS sync_entity_versions (workspace_id TEXT NOT NULL, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, revision INTEGER NOT NULL, device_id TEXT NOT NULL, operation TEXT NOT NULL CHECK(operation IN ('upsert','delete')), updated_at TEXT NOT NULL, data_json TEXT, change_id TEXT NOT NULL, PRIMARY KEY(workspace_id,entity_type,entity_id));
CREATE TABLE IF NOT EXISTS sync_changes (sequence INTEGER PRIMARY KEY AUTOINCREMENT, change_id TEXT NOT NULL UNIQUE, workspace_id TEXT NOT NULL, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, operation TEXT NOT NULL CHECK(operation IN ('upsert','delete')), base_revision INTEGER NOT NULL, revision INTEGER NOT NULL, device_id TEXT NOT NULL, updated_at TEXT NOT NULL, data_json TEXT);
CREATE INDEX IF NOT EXISTS idx_sync_changes_workspace_sequence ON sync_changes(workspace_id,sequence);
CREATE TABLE IF NOT EXISTS sync_conflicts (conflict_id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, local_change_json TEXT NOT NULL, remote_change_json TEXT NOT NULL, detected_at TEXT NOT NULL, resolved_at TEXT, resolution TEXT CHECK(resolution IN ('local','remote','merged','manual')));
CREATE INDEX IF NOT EXISTS idx_sync_conflicts_workspace ON sync_conflicts(workspace_id,detected_at DESC);
CREATE TABLE IF NOT EXISTS sync_remote_receipts (change_id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL DEFAULT '', status TEXT NOT NULL CHECK(status IN ('applied','conflict')), local_change_id TEXT, conflict_id TEXT, received_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sync_devices (device_id TEXT NOT NULL, user_id TEXT NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','trusted','revoked')), created_at TEXT NOT NULL, last_seen_at TEXT NOT NULL, trusted_at TEXT, revoked_at TEXT, PRIMARY KEY(device_id,user_id), FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS idx_sync_devices_user_status ON sync_devices(user_id,status,last_seen_at DESC);
CREATE TABLE IF NOT EXISTS sync_device_cursors (device_id TEXT NOT NULL, user_id TEXT NOT NULL, workspace_id TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0 CHECK(position>=0), delivered_position INTEGER NOT NULL DEFAULT 0 CHECK(delivered_position>=0), acknowledged_at TEXT NOT NULL DEFAULT '', PRIMARY KEY(device_id,user_id,workspace_id), FOREIGN KEY(device_id,user_id) REFERENCES sync_devices(device_id,user_id) ON DELETE CASCADE, FOREIGN KEY(workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS idx_sync_device_cursors_workspace ON sync_device_cursors(workspace_id,device_id,user_id);
CREATE TABLE IF NOT EXISTS document_images (id TEXT PRIMARY KEY, knowledge_base_id TEXT NOT NULL, document_id TEXT NOT NULL, image_index INTEGER NOT NULL, page_number INTEGER, mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL, width INTEGER, height INTEGER, caption TEXT, storage_provider_id TEXT NOT NULL, object_key TEXT NOT NULL, created_at TEXT NOT NULL, FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE, FOREIGN KEY (knowledge_base_id) REFERENCES knowledge_bases(id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS idx_document_images_kb ON document_images(knowledge_base_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_document_images_doc ON document_images(document_id, image_index);
CREATE TABLE IF NOT EXISTS knowledge_base_mindmaps (knowledge_base_id TEXT PRIMARY KEY, status TEXT NOT NULL, model TEXT NOT NULL, document_count INTEGER NOT NULL DEFAULT 0, summary TEXT NOT NULL DEFAULT '', tree_json TEXT NOT NULL, error_message TEXT, updated_at TEXT NOT NULL, FOREIGN KEY (knowledge_base_id) REFERENCES knowledge_bases(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS document_mindmaps (document_id TEXT PRIMARY KEY, knowledge_base_id TEXT NOT NULL, status TEXT NOT NULL, model TEXT NOT NULL, chunk_count INTEGER NOT NULL DEFAULT 0, root_title TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL DEFAULT '', tree_json TEXT NOT NULL, error_message TEXT, updated_at TEXT NOT NULL, FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE, FOREIGN KEY (knowledge_base_id) REFERENCES knowledge_bases(id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS idx_document_mindmaps_kb ON document_mindmaps(knowledge_base_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS mcp_servers (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT 'custom', transport TEXT NOT NULL, auth_type TEXT NOT NULL DEFAULT 'none', oauth_status TEXT NOT NULL DEFAULT 'unauthenticated', oauth_expires_at TEXT, oauth_scope TEXT, oauth_client_id TEXT, enabled INTEGER NOT NULL DEFAULT 1, endpoint_url TEXT, command TEXT, args_json TEXT NOT NULL DEFAULT '[]', header_names_json TEXT NOT NULL DEFAULT '[]', env_keys_json TEXT NOT NULL DEFAULT '[]', bound_knowledge_base_ids_json TEXT NOT NULL DEFAULT '[]', enabled_tools_json TEXT NOT NULL DEFAULT '[]', require_confirmation INTEGER NOT NULL DEFAULT 1, discovered_tools_json TEXT NOT NULL DEFAULT '[]', last_connected_at TEXT, last_error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS idx_mcp_servers_workspace ON mcp_servers(workspace_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS api_keys (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL, key_prefix TEXT NOT NULL, key_hash TEXT NOT NULL, scope TEXT NOT NULL DEFAULT 'read', allowed_knowledge_base_ids_json TEXT NOT NULL DEFAULT '[]', created_by TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT, revoked_at TEXT, last_used_at TEXT, FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS idx_api_keys_workspace ON api_keys(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_api_keys_hash ON api_keys(key_hash);
CREATE TABLE IF NOT EXISTS icon_assets (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'custom', slot_key TEXT, svg_content TEXT NOT NULL, prompt TEXT, model_used TEXT, source TEXT NOT NULL DEFAULT 'upload', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS idx_icon_assets_workspace ON icon_assets(workspace_id, updated_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_icon_assets_workspace_slot ON icon_assets(workspace_id, slot_key) WHERE slot_key IS NOT NULL AND slot_key <> '';
`);

const remoteReceiptColumns = database.prepare('PRAGMA table_info(sync_remote_receipts)').all() as Array<{ name: string }>;
if (!remoteReceiptColumns.some(column => column.name === 'workspace_id')) database.exec("ALTER TABLE sync_remote_receipts ADD COLUMN workspace_id TEXT NOT NULL DEFAULT ''");
const mcpServerColumns = database.prepare('PRAGMA table_info(mcp_servers)').all() as Array<{ name: string }>;
if (!mcpServerColumns.some(column => column.name === 'auth_type')) database.exec("ALTER TABLE mcp_servers ADD COLUMN auth_type TEXT NOT NULL DEFAULT 'none'");
if (!mcpServerColumns.some(column => column.name === 'oauth_status')) database.exec("ALTER TABLE mcp_servers ADD COLUMN oauth_status TEXT NOT NULL DEFAULT 'unauthenticated'");
if (!mcpServerColumns.some(column => column.name === 'oauth_expires_at')) database.exec('ALTER TABLE mcp_servers ADD COLUMN oauth_expires_at TEXT');
if (!mcpServerColumns.some(column => column.name === 'oauth_scope')) database.exec('ALTER TABLE mcp_servers ADD COLUMN oauth_scope TEXT');
if (!mcpServerColumns.some(column => column.name === 'oauth_client_id')) database.exec('ALTER TABLE mcp_servers ADD COLUMN oauth_client_id TEXT');
database.exec("UPDATE sync_remote_receipts SET workspace_id=COALESCE((SELECT workspace_id FROM sync_changes WHERE sync_changes.change_id=sync_remote_receipts.local_change_id),(SELECT workspace_id FROM sync_conflicts WHERE sync_conflicts.conflict_id=sync_remote_receipts.conflict_id),'') WHERE workspace_id=''");

const documentColumns = database.prepare('PRAGMA table_info(documents)').all() as Array<{ name: string }>;
if (!documentColumns.some(column => column.name === 'storage_object_id')) database.exec('ALTER TABLE documents ADD COLUMN storage_object_id TEXT');
if (!documentColumns.some(column => column.name === 'parser_version')) database.exec('ALTER TABLE documents ADD COLUMN parser_version TEXT');
if (!documentColumns.some(column => column.name === 'chunker_version')) database.exec('ALTER TABLE documents ADD COLUMN chunker_version TEXT');
if (!documentColumns.some(column => column.name === 'parsed_content')) database.exec("ALTER TABLE documents ADD COLUMN parsed_content TEXT NOT NULL DEFAULT ''");
if (!documentColumns.some(column => column.name === 'folder_path')) database.exec("ALTER TABLE documents ADD COLUMN folder_path TEXT NOT NULL DEFAULT ''");
if (!documentColumns.some(column => column.name === 'tags_json')) database.exec("ALTER TABLE documents ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]'");
if (!documentColumns.some(column => column.name === 'summary')) database.exec("ALTER TABLE documents ADD COLUMN summary TEXT NOT NULL DEFAULT ''");
if (!documentColumns.some(column => column.name === 'keywords_json')) database.exec("ALTER TABLE documents ADD COLUMN keywords_json TEXT NOT NULL DEFAULT '[]'");
if (!documentColumns.some(column => column.name === 'source_url')) database.exec('ALTER TABLE documents ADD COLUMN source_url TEXT');
const documentChunkColumns = database.prepare('PRAGMA table_info(document_chunks)').all() as Array<{ name: string }>;
if (!documentChunkColumns.some(column => column.name === 'enabled')) database.exec('ALTER TABLE document_chunks ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1');
const messageColumns = database.prepare('PRAGMA table_info(messages)').all() as Array<{ name: string }>;
if (!messageColumns.some(column => column.name === 'citation_validation_json')) database.exec('ALTER TABLE messages ADD COLUMN citation_validation_json TEXT');
if (!messageColumns.some(column => column.name === 'knowledge_base_ids_json')) database.exec('ALTER TABLE messages ADD COLUMN knowledge_base_ids_json TEXT');
if (!messageColumns.some(column => column.name === 'artifacts_json')) database.exec('ALTER TABLE messages ADD COLUMN artifacts_json TEXT');
if (!messageColumns.some(column => column.name === 'widgets_json')) database.exec('ALTER TABLE messages ADD COLUMN widgets_json TEXT');
const threadColumns = database.prepare('PRAGMA table_info(threads)').all() as Array<{ name: string }>;
if (!threadColumns.some(column => column.name === 'knowledge_base_ids_json')) database.exec('ALTER TABLE threads ADD COLUMN knowledge_base_ids_json TEXT');
const storageObjectColumns = database.prepare('PRAGMA table_info(storage_objects)').all() as Array<{ name: string }>;
if (!storageObjectColumns.some(column => column.name === 'status')) database.exec("ALTER TABLE storage_objects ADD COLUMN status TEXT NOT NULL DEFAULT 'ready'");
if (!storageObjectColumns.some(column => column.name === 'last_error')) database.exec('ALTER TABLE storage_objects ADD COLUMN last_error TEXT');
if (!storageObjectColumns.some(column => column.name === 'updated_at')) database.exec("ALTER TABLE storage_objects ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''");
database.exec("UPDATE storage_objects SET updated_at=created_at WHERE updated_at=''");
const harnessRunColumns = database.prepare('PRAGMA table_info(harness_runs)').all() as Array<{ name: string }>;
if (!harnessRunColumns.some(column => column.name === 'chat_provider_id')) database.exec('ALTER TABLE harness_runs ADD COLUMN chat_provider_id TEXT');
if (!harnessRunColumns.some(column => column.name === 'workspace_id')) database.exec("ALTER TABLE harness_runs ADD COLUMN workspace_id TEXT NOT NULL DEFAULT 'default'");
if (!harnessRunColumns.some(column => column.name === 'created_by')) database.exec("ALTER TABLE harness_runs ADD COLUMN created_by TEXT NOT NULL DEFAULT 'local-user'");
if (!harnessRunColumns.some(column => column.name === 'retry_context_json')) database.exec("ALTER TABLE harness_runs ADD COLUMN retry_context_json TEXT NOT NULL DEFAULT '{}'");
if (!harnessRunColumns.some(column => column.name === 'checkpoint_json')) database.exec('ALTER TABLE harness_runs ADD COLUMN checkpoint_json TEXT');

const DEFAULT_RAG: KnowledgeBaseRagConfig = createDefaultKnowledgeBaseRagConfig();
const DEFAULT_SETTINGS_FALLBACK: GlobalModelSettings = createDefaultModelSettings();
const now = (): string => new Date().toISOString();
const syncSnapshotReader = configureSqliteSyncSnapshotReader(database, DEFAULT_RAG);
const knowledgeBaseSyncData = syncSnapshotReader.knowledgeBaseSyncData;
const knowledgeBasePermissionSyncData = syncSnapshotReader.knowledgeBasePermissionSyncData;
const documentSyncData = syncSnapshotReader.documentSyncData;
const noteSyncData = syncSnapshotReader.noteSyncData;
const threadSyncData = syncSnapshotReader.threadSyncData;
const messageSyncData = syncSnapshotReader.messageSyncData;
const workspaceSyncData = syncSnapshotReader.workspaceSyncData;
const memberSyncData = syncSnapshotReader.memberSyncData;
/** 在当前事务中追加同步变更，调用方负责保证领域记录与日志处于同一事务。 */
export function appendSyncChangeInTransaction(input: {
  workspaceId: string;
  entityType: SyncEntityType;
  entityId: string;
  operation: SyncOperation;
  data?: Record<string, SyncJsonValue>;
  baseRevision?: number;
  deviceId?: string;
  updatedAt?: string;
}): SyncChange {
  return appendSqliteSyncChangeInTransaction(database, input);
}

function mapSyncChange(row: Record<string, unknown>): SyncChange {
  const data = nullableText(row, 'data_json');
  const parsed = data ? parseJson<Record<string, SyncJsonValue>>(data, {}) : undefined;
  return {
    changeId: text(row, 'change_id'), workspaceId: text(row, 'workspace_id'), entityType: text(row, 'entity_type') as SyncEntityType,
    entityId: text(row, 'entity_id'), operation: text(row, 'operation') as SyncOperation, baseRevision: number(row, 'base_revision'),
    revision: { revision: number(row, 'revision'), deviceId: text(row, 'device_id'), updatedAt: text(row, 'updated_at') },
    ...(parsed && Object.keys(parsed).length > 0 ? { data: parsed } : {}),
  };
}

export function appendSyncChange(change: Omit<Parameters<typeof appendSyncChangeInTransaction>[0], 'baseRevision'> & { baseRevision?: number }): SyncChange {
  return appendSqliteSyncChange(database, change);
}

export function readSyncChanges(cursor: SyncCursor, limit: number): SyncBatch {
  const safeLimit = Math.max(1, Math.min(500, Math.trunc(limit)));
  const position = Number.isSafeInteger(Number(cursor.position)) && Number(cursor.position) >= 0 ? Number(cursor.position) : 0;
  const rows = database.prepare('SELECT sequence,change_id,workspace_id,entity_type,entity_id,operation,base_revision,revision,device_id,updated_at,data_json FROM sync_changes WHERE workspace_id=? AND sequence>? ORDER BY sequence LIMIT ?').all(cursor.workspaceId, position, safeLimit + 1) as Record<string, unknown>[];
  const hasMore = rows.length > safeLimit;
  const selected = hasMore ? rows.slice(0, safeLimit) : rows;
  const nextPosition = selected.length > 0 ? String(Number(selected[selected.length - 1]!.sequence)) : String(position);
  return { cursor: { workspaceId: cursor.workspaceId, position: nextPosition }, changes: selected.map(mapSyncChange), hasMore };
}

export function getLatestSyncChange(workspaceId: string, entityType: SyncEntityType, entityId: string): SyncChange | undefined {
  return getLatestSqliteSyncChange(database, workspaceId, entityType, entityId);
}

/**
 * 只删除已经被所有受信设备确认的过期删除日志，实体版本表中的墓碑会继续保留。
 * 待确认设备按尚未完成首次同步处理，避免新设备错过删除记录。
 */
export function cleanupSyncTombstones(input: { retentionBefore: string; limit: number }): number {
  return cleanupSqliteSyncTombstones(database, input);
}

export function saveSyncConflict(conflict: SyncConflict): void {
  database.prepare('INSERT OR REPLACE INTO sync_conflicts(conflict_id,workspace_id,entity_type,entity_id,local_change_json,remote_change_json,detected_at,resolved_at,resolution) VALUES(?,?,?,?,?,?,?,?,?)').run(conflict.conflictId, conflict.workspaceId, conflict.entityType, conflict.entityId, JSON.stringify(conflict.local), JSON.stringify(conflict.remote), conflict.detectedAt, conflict.resolvedAt ?? null, conflict.resolution ?? null);
}

function mapSyncConflict(row: Record<string, unknown>): SyncConflict {
  return {
    conflictId: text(row, 'conflict_id'), workspaceId: text(row, 'workspace_id'), entityType: text(row, 'entity_type') as SyncEntityType, entityId: text(row, 'entity_id'),
    local: parseJson<SyncChange>(text(row, 'local_change_json'), {} as SyncChange), remote: parseJson<SyncChange>(text(row, 'remote_change_json'), {} as SyncChange), detectedAt: text(row, 'detected_at'),
    ...(nullableText(row, 'resolved_at') ? { resolvedAt: text(row, 'resolved_at') } : {}), ...(nullableText(row, 'resolution') ? { resolution: text(row, 'resolution') as SyncConflict['resolution'] } : {}),
  };
}

export function findSyncConflict(workspaceId: string, conflictId: string): SyncConflict | undefined {
  const row = database.prepare('SELECT * FROM sync_conflicts WHERE workspace_id=? AND conflict_id=?').get(workspaceId, conflictId) as Record<string, unknown> | undefined;
  return row ? mapSyncConflict(row) : undefined;
}

export function listSyncConflicts(workspaceId: string, limit: number): SyncConflict[] {
  const rows = database.prepare('SELECT * FROM sync_conflicts WHERE workspace_id=? ORDER BY detected_at DESC LIMIT ?').all(workspaceId, Math.max(1, Math.min(500, Math.trunc(limit)))) as Array<Record<string, unknown>>;
  return rows.map(mapSyncConflict);
}

function mapSyncDevice(row: Record<string, unknown>): SyncDeviceRecord {
  return {
    id: text(row, 'device_id'),
    name: text(row, 'name'),
    status: text(row, 'status') as SyncDeviceStatus,
    createdAt: text(row, 'created_at'),
    lastSeenAt: text(row, 'last_seen_at'),
    ...(nullableText(row, 'trusted_at') ? { trustedAt: text(row, 'trusted_at') } : {}),
    ...(nullableText(row, 'revoked_at') ? { revokedAt: text(row, 'revoked_at') } : {}),
    ...(nullableText(row, 'last_acknowledged_at') ? { lastAcknowledgedAt: text(row, 'last_acknowledged_at') } : {}),
  };
}

/** 首次见到的新设备进入待确认状态，已撤销设备不会通过普通请求重新启用。 */
export function observeSyncDevice(input: { id: string; userId: string; name: string; observedAt: string }): SyncDeviceRecord {
  database.prepare("INSERT OR IGNORE INTO sync_devices(device_id,user_id,name,status,created_at,last_seen_at) VALUES(?,?,?,'pending',?,?)")
    .run(input.id, input.userId, input.name, input.observedAt, input.observedAt);
  const existing = database.prepare('SELECT status FROM sync_devices WHERE device_id=? AND user_id=?').get(input.id, input.userId) as { status: SyncDeviceStatus } | undefined;
  if (!existing) throw new Error(`同步设备登记后无法读取：${input.id}`);
  if (existing.status !== 'revoked') {
    database.prepare("UPDATE sync_devices SET name=?,last_seen_at=? WHERE device_id=? AND user_id=? AND status<>'revoked'")
      .run(input.name, input.observedAt, input.id, input.userId);
  }
  const device = findSyncDeviceForUser(input.userId, input.id);
  if (!device) throw new Error(`同步设备登记后无法读取：${input.id}`);
  return device;
}

/** 只返回当前身份拥有的设备与最近确认游标时间，不包含其他成员设备。 */
export function listSyncDevicesForUser(userId: string): SyncDeviceRecord[] {
  const rows = database.prepare(`
    SELECT d.*, (SELECT MAX(c.acknowledged_at) FROM sync_device_cursors c WHERE c.device_id=d.device_id AND c.user_id=d.user_id) AS last_acknowledged_at
    FROM sync_devices d WHERE d.user_id=? ORDER BY d.last_seen_at DESC
  `).all(userId) as Array<Record<string, unknown>>;
  return rows.map(mapSyncDevice);
}

export function findSyncDeviceForUser(userId: string, deviceId: string): SyncDeviceRecord | undefined {
  const row = database.prepare(`
    SELECT d.*, (SELECT MAX(c.acknowledged_at) FROM sync_device_cursors c WHERE c.device_id=d.device_id AND c.user_id=d.user_id) AS last_acknowledged_at
    FROM sync_devices d WHERE d.user_id=? AND d.device_id=?
  `).get(userId, deviceId) as Record<string, unknown> | undefined;
  return row ? mapSyncDevice(row) : undefined;
}

/** 首台设备可自助初始化，之后必须由受信设备确认，事务内检查以阻止并发绕过。 */
export function trustSyncDeviceForUser(userId: string, deviceId: string, trustedAt: string, trustingDeviceId?: string): SyncDeviceRecord | undefined {
  database.exec('BEGIN IMMEDIATE');
  try {
    const device = findSyncDeviceForUser(userId, deviceId);
    if (!device || device.status === 'revoked') {
      database.exec('COMMIT');
      return undefined;
    }
    if (device.status === 'pending') {
      const trustedCount = database.prepare("SELECT COUNT(*) AS count FROM sync_devices WHERE user_id=? AND status='trusted'").get(userId) as { count: number };
      if (Number(trustedCount.count) > 0) {
        const trustedAuthorizer = trustingDeviceId
          ? database.prepare("SELECT 1 FROM sync_devices WHERE user_id=? AND device_id=? AND status='trusted'").get(userId, trustingDeviceId)
          : undefined;
        if (!trustedAuthorizer) {
          database.exec('ROLLBACK');
          return device;
        }
      }
      database.prepare("UPDATE sync_devices SET status='trusted',trusted_at=?,revoked_at=NULL WHERE user_id=? AND device_id=? AND status='pending'")
        .run(trustedAt, userId, deviceId);
    }
    const trustedDevice = findSyncDeviceForUser(userId, deviceId);
    database.exec('COMMIT');
    return trustedDevice;
  } catch (error) {
    database.exec('ROLLBACK');
    throw new Error(`确认同步设备失败：${deviceId}`, { cause: error });
  }
}

/** 撤销后保留设备记录供审计，旧设备 ID 永不自动恢复信任。 */
export function revokeSyncDeviceForUser(userId: string, deviceId: string, revokedAt: string): SyncDeviceRecord | undefined {
  const device = findSyncDeviceForUser(userId, deviceId);
  if (!device) return undefined;
  if (device.status !== 'revoked') {
    database.prepare("UPDATE sync_devices SET status='revoked',revoked_at=? WHERE user_id=? AND device_id=? AND status<>'revoked'")
      .run(revokedAt, userId, deviceId);
  }
  return findSyncDeviceForUser(userId, deviceId);
}

/** 只接受当前用户已信任设备的游标，并拒绝超前或倒退确认。 */
export function acknowledgeSyncDeviceCursor(input: { userId: string; deviceId: string; workspaceId: string; position: number; acknowledgedAt: string }): SyncCursorAcknowledgement {
  const device = findSyncDeviceForUser(input.userId, input.deviceId);
  if (!device || device.status !== 'trusted') throw new Error(`同步设备尚未获信任或已撤销：${input.deviceId}`);
  const latest = database.prepare('SELECT COALESCE(MAX(sequence),0) AS position FROM sync_changes WHERE workspace_id=?').get(input.workspaceId) as Record<string, unknown>;
  const latestPosition = number(latest, 'position');
  if (input.position > latestPosition) throw new Error(`同步游标超出工作区最新变更位置：收到 ${input.position}，当前 ${latestPosition}`);
  const current = readSyncDeviceCursor(input.userId, input.deviceId, input.workspaceId);
  if (input.position > Number(current?.deliveredPosition ?? '0')) throw new Error(`同步游标超过此设备已拉取的位置：收到 ${input.position}，已下发 ${current?.deliveredPosition ?? '0'}`);
  if (current && input.position < Number(current.position)) throw new Error(`同步游标不能倒退：当前 ${current.position}，收到 ${input.position}`);
  database.prepare(`
    INSERT INTO sync_device_cursors(device_id,user_id,workspace_id,position,delivered_position,acknowledged_at) VALUES(?,?,?,?,?,?)
    ON CONFLICT(device_id,user_id,workspace_id) DO UPDATE SET position=excluded.position,acknowledged_at=excluded.acknowledged_at
  `).run(input.deviceId, input.userId, input.workspaceId, input.position, Number(current?.deliveredPosition ?? '0'), input.acknowledgedAt);
  return { workspaceId: input.workspaceId, position: String(input.position), deliveredPosition: current?.deliveredPosition ?? '0', acknowledgedAt: input.acknowledgedAt };
}

/** 只记录实际返回给受信设备的最高游标，阻止客户端跳过未拉取的日志位置。 */
export function recordSyncDeviceDeliveredCursor(input: { userId: string; deviceId: string; workspaceId: string; requestedPosition: number; deliveredPosition: number }): SyncCursorAcknowledgement {
  const device = findSyncDeviceForUser(input.userId, input.deviceId);
  if (!device || device.status !== 'trusted') throw new Error(`同步设备尚未获信任或已撤销：${input.deviceId}`);
  const current = readSyncDeviceCursor(input.userId, input.deviceId, input.workspaceId);
  const maximumRequestPosition = Math.max(Number(current?.position ?? '0'), Number(current?.deliveredPosition ?? '0'));
  if (input.requestedPosition > maximumRequestPosition) throw new Error(`请求游标超过此设备已确认或已下发的位置：收到 ${input.requestedPosition}，允许至 ${maximumRequestPosition}`);
  if (input.deliveredPosition < input.requestedPosition) throw new Error('服务端返回的同步游标早于请求游标');
  const latest = database.prepare('SELECT COALESCE(MAX(sequence),0) AS position FROM sync_changes WHERE workspace_id=?').get(input.workspaceId) as Record<string, unknown>;
  if (input.deliveredPosition > number(latest, 'position')) throw new Error(`下发同步游标超出工作区最新变更位置：${input.deliveredPosition}`);
  const deliveredPosition = Math.max(Number(current?.deliveredPosition ?? '0'), input.deliveredPosition);
  database.prepare(`
    INSERT INTO sync_device_cursors(device_id,user_id,workspace_id,position,delivered_position,acknowledged_at) VALUES(?,?,?,0,?,'')
    ON CONFLICT(device_id,user_id,workspace_id) DO UPDATE SET delivered_position=MAX(sync_device_cursors.delivered_position,excluded.delivered_position)
  `).run(input.deviceId, input.userId, input.workspaceId, deliveredPosition);
  return {
    workspaceId: input.workspaceId,
    position: current?.position ?? '0',
    deliveredPosition: String(deliveredPosition),
    ...(current?.acknowledgedAt ? { acknowledgedAt: current.acknowledgedAt } : {}),
  };
}

export function readSyncDeviceCursor(userId: string, deviceId: string, workspaceId: string): SyncCursorAcknowledgement | undefined {
  const row = database.prepare('SELECT workspace_id,position,delivered_position,acknowledged_at FROM sync_device_cursors WHERE user_id=? AND device_id=? AND workspace_id=?')
    .get(userId, deviceId, workspaceId) as Record<string, unknown> | undefined;
  if (!row) return undefined;
  const acknowledgedAt = nullableText(row, 'acknowledged_at');
  return {
    workspaceId: text(row, 'workspace_id'),
    position: String(number(row, 'position')),
    deliveredPosition: String(number(row, 'delivered_position')),
    ...(acknowledgedAt ? { acknowledgedAt } : {}),
  };
}

export function resolveSyncConflict(workspaceId: string, conflictId: string, resolution: NonNullable<SyncConflict['resolution']>, resolvedAt: string, mergedData?: Record<string, SyncJsonValue>): SyncConflictResolutionResult | undefined {
  database.exec('BEGIN IMMEDIATE');
  try {
    const result = resolveSqliteSyncConflictInTransaction(database, {
      workspaceId, conflictId, resolution, resolvedAt, ...(mergedData ? { mergedData } : {}),
    }, {
      getLatest: getLatestSyncChange,
      applyEntityState: applySqliteSyncSnapshot,
      deviceId: getLocalSyncDeviceId(database),
    });
    database.exec('COMMIT');
    return result;
  } catch (error) {
    database.exec('ROLLBACK');
    if (error instanceof SyncApplicationError) throw error;
    throw new Error(`解决同步冲突失败：${conflictId}`, { cause: error });
  }
}

/** 绑定本地领域快照和文件清理逻辑，同时沿用当前事务连接。 */
function applySqliteSyncSnapshot(change: SyncChange): void {
  applySqliteSyncEntityState(database, change, {
    noteSyncData,
    appendSyncChange: appendSyncChangeInTransaction,
    ensureSyncUser: syncSnapshotReader.ensureSyncUser,
    enqueueStorageCleanup: syncSnapshotReader.enqueueStorageCleanup,
    deleteSyncedDocument: syncSnapshotReader.deleteSyncedDocument,
  });
}

/** 在调用方事务内更新领域记录、版本日志和远端回执。 */
function applyRemoteSyncChangeInTransaction(change: SyncChange): SyncApplyResult {
  return applySqliteRemoteSyncChangeInTransaction(database, change, {
    getLatest: getLatestSyncChange,
    applyEntityState: applySqliteSyncSnapshot,
    now,
  });
}

/** 远端单条变更在同一事务中更新领域记录、同步版本和回执。 */
export function applyRemoteSyncChange(change: SyncChange): SyncApplyResult {
  database.exec('BEGIN IMMEDIATE');
  try {
    const result = applyRemoteSyncChangeInTransaction(change);
    database.exec('COMMIT');
    return result;
  } catch (error) {
    database.exec('ROLLBACK');
    const details = error instanceof Error ? error.message : String(error);
    throw new Error(`应用远端同步变更失败：${change.entityType}/${change.entityId}：${details}`, { cause: error });
  }
}

/** 工作区记录和首位所有者成员记录必须原子写入，防止初始化中断留下不可访问的工作区。 */
export function applyRemoteSyncWorkspaceBootstrap(workspaceChange: SyncChange, ownerMembershipChange: SyncChange): { workspace: SyncApplyResult; membership: SyncApplyResult } {
  if (workspaceChange.workspaceId !== ownerMembershipChange.workspaceId
    || workspaceChange.entityType !== 'workspace'
    || ownerMembershipChange.entityType !== 'workspace-member') throw new Error('首次同步的工作区和所有者变更类型或归属不匹配');
  database.exec('BEGIN IMMEDIATE');
  try {
    const workspace = applyRemoteSyncChangeInTransaction(workspaceChange);
    if (workspace.status === 'conflict') throw new Error(`首次同步工作区发生修订冲突：${workspaceChange.entityId}`);
    const membership = applyRemoteSyncChangeInTransaction(ownerMembershipChange);
    if (membership.status === 'conflict') throw new Error(`首次同步所有者成员记录发生修订冲突：${ownerMembershipChange.entityId}`);
    database.exec('COMMIT');
    return { workspace, membership };
  } catch (error) {
    database.exec('ROLLBACK');
    throw new Error(`原子初始化同步工作区失败：${workspaceChange.entityId}`, { cause: error });
  }
}
/** 将旧表中出现的工作区与创建者迁入显式租户表，原业务数据 ID 保持不变。 */
function migrateLegacyWorkspaceRecords(): void {
  const timestamp = now();
  const actors = database.prepare(`SELECT created_by AS user_id FROM knowledge_bases UNION SELECT created_by FROM threads UNION SELECT created_by FROM notes`).all() as Array<{ user_id: string }>;
  if (actors.length === 0) actors.push({ user_id: 'local-user' });
  const insertUser = database.prepare("INSERT OR IGNORE INTO users(id,display_name,status,created_at) VALUES(?,?,'active',?)");
  for (const actor of actors) insertUser.run(actor.user_id, actor.user_id === 'local-user' ? '本地用户' : actor.user_id, timestamp);
  const workspaces = database.prepare(`SELECT workspace_id, MIN(created_by) AS created_by FROM (SELECT workspace_id,created_by FROM knowledge_bases UNION ALL SELECT workspace_id,created_by FROM threads UNION ALL SELECT workspace_id,created_by FROM notes) GROUP BY workspace_id`).all() as Array<{ workspace_id: string; created_by: string }>;
  if (workspaces.length === 0) workspaces.push({ workspace_id: 'default', created_by: actors[0]!.user_id });
  const insertWorkspace = database.prepare("INSERT OR IGNORE INTO workspaces(id,name,kind,created_by,created_at,updated_at) VALUES(?,?,'personal',?,?,?)");
  const insertMember = database.prepare("INSERT OR IGNORE INTO workspace_members(workspace_id,user_id,role,joined_at) VALUES(?,?,'owner',?)");
  const legacyPairs = database.prepare(`SELECT workspace_id,created_by FROM knowledge_bases UNION SELECT workspace_id,created_by FROM threads UNION SELECT workspace_id,created_by FROM notes`).all() as Array<{ workspace_id: string; created_by: string }>;
  for (const workspace of workspaces) insertWorkspace.run(workspace.workspace_id, workspace.workspace_id === 'default' ? '个人工作区' : workspace.workspace_id, workspace.created_by, timestamp, timestamp);
  for (const pair of legacyPairs) insertMember.run(pair.workspace_id, pair.created_by, timestamp);
  if (legacyPairs.length === 0) insertMember.run('default', actors[0]!.user_id, timestamp);
}
migrateLegacyWorkspaceRecords();
function mapBackgroundTask(row: Record<string, unknown>): BackgroundTask {
  const type = text(row, 'type') as BackgroundTaskType;
  const message = nullableText(row, 'message');
  const errorMessage = nullableText(row, 'error_message');
  const resultId = nullableText(row, 'result_id');
  const taskPayload = parseJson<Record<string, unknown>>(row.payload_json, {});
  const payload = type === 'storage-migration'
    ? taskPayload as { sourceProviderId?: unknown; targetProviderId?: unknown; documentIds?: unknown }
    : undefined;
  const sourceProviderId = typeof payload?.sourceProviderId === 'string' ? payload.sourceProviderId : undefined;
  const targetProviderId = typeof payload?.targetProviderId === 'string' ? payload.targetProviderId : undefined;
  const documentIds = Array.isArray(payload?.documentIds) ? payload.documentIds : [];
  const taskStatus = text(row, 'status') as BackgroundTask['status'];
  const updatedAt = text(row, 'updated_at');
  const hasExpiredStagedFile = type === 'document-import'
    && typeof taskPayload.stagingFileId === 'string'
    && taskPayload.content === undefined
    && taskPayload.url === undefined
    && ['failed', 'cancelled'].includes(taskStatus)
    && (!updatedAt || Date.parse(updatedAt) < Date.now() - 7 * 24 * 60 * 60 * 1000);
  return {
    id: text(row, 'id'),
    type,
    status: taskStatus,
    progress: number(row, 'progress'),
    ...(message ? { message } : {}),
    ...(errorMessage ? { errorMessage } : {}),
    ...(resultId ? { resultId } : {}),
    ...(['failed', 'cancelled'].includes(taskStatus) ? { retryable: !hasExpiredStagedFile } : {}),
    ...(hasExpiredStagedFile ? { retryBlockedReason: '原始文件暂存已超过 7 天保留期，请重新上传后再试。' } : {}),
    ...(sourceProviderId && targetProviderId ? { storageMigration: { sourceProviderId, targetProviderId, totalObjects: documentIds.length } } : {}),
    createdAt: text(row, 'created_at'),
    updatedAt,
  };
}
function mapHarnessRun(row: Record<string, unknown>): HarnessRun {
  const knowledgeBaseId = nullableText(row, 'knowledge_base_id');
  const model = nullableText(row, 'model');
  const chatProviderId = nullableText(row, 'chat_provider_id');
  const errorMessage = nullableText(row, 'error_message');
  const completedAt = nullableText(row, 'completed_at');
  const retryContext = parseJson<Record<string, unknown>>(row.retry_context_json, {});
  const taskMode: HarnessTaskMode = retryContext.taskMode === 'research' || retryContext.taskMode === 'summary' ? retryContext.taskMode : 'answer';
  return {
    id: text(row, 'id'),
    threadId: text(row, 'thread_id'),
    status: text(row, 'status') as HarnessRun['status'],
    currentStep: text(row, 'current_step'),
    query: text(row, 'query'),
    ...(knowledgeBaseId ? { knowledgeBaseId } : {}),
    ...(chatProviderId ? { chatProviderId } : {}),
    ...(model ? { model } : {}),
    taskMode,
    ...(errorMessage ? { errorMessage } : {}),
    createdAt: text(row, 'created_at'),
    updatedAt: text(row, 'updated_at'),
    ...(completedAt ? { completedAt } : {}),
  };
}
function mapHarnessRunEvent(row: Record<string, unknown>): HarnessRunEvent {
  return {
    id: text(row, 'id'),
    runId: text(row, 'run_id'),
    sequence: number(row, 'sequence'),
    event: parseJson<ChatStreamEvent>(row.event_json, { type: 'error', message: 'Harness 事件记录无法解析' }),
    createdAt: text(row, 'created_at'),
  };
}
function mapHarnessToolApproval(row: Record<string, unknown>): import('./repositories/harness-repository.ts').HarnessToolApproval {
  return {
    id: text(row, 'id'), runId: text(row, 'run_id'), workspaceId: text(row, 'workspace_id'), createdBy: text(row, 'created_by'),
    toolCallId: text(row, 'tool_call_id'), toolName: text(row, 'tool_name'), summary: text(row, 'summary'),
    status: text(row, 'status') as import('./repositories/harness-repository.ts').HarnessToolApproval['status'],
    createdAt: text(row, 'created_at'), updatedAt: text(row, 'updated_at'),
  };
}
const parseJson = <T>(value: unknown, fallback: T): T => {
  if (typeof value !== 'string') return fallback;
  try { return JSON.parse(value) as T; } catch { return fallback; }
};
const text = (row: Record<string, unknown>, key: string): string => String(row[key] ?? '');
const number = (row: Record<string, unknown>, key: string): number => Number(row[key] ?? 0);
const nullableText = (row: Record<string, unknown>, key: string): string | undefined => row[key] == null ? undefined : String(row[key]);

/** 首次启用同步时为既有业务记录建立基线，防止新设备只能看到升级后的变更。 */
function initializeSyncBaseline(): void {
  if (database.prepare("SELECT 1 FROM app_settings WHERE key='sync_baseline_initialized'").get()) return;
  database.exec('BEGIN IMMEDIATE');
  try {
    const timestamp = now();
    const workspaces = database.prepare('SELECT id FROM workspaces').all() as Array<{ id: string }>;
    for (const row of workspaces) {
      const data = workspaceSyncData(row.id);
      if (data) appendSyncChangeInTransaction({ workspaceId: row.id, entityType: 'workspace', entityId: row.id, operation: 'upsert', data, updatedAt: timestamp });
    }
    const memberships = database.prepare('SELECT workspace_id,user_id FROM workspace_members').all() as Array<{ workspace_id: string; user_id: string }>;
    for (const row of memberships) {
      const data = memberSyncData(row.workspace_id, row.user_id);
      if (data) appendSyncChangeInTransaction({ workspaceId: row.workspace_id, entityType: 'workspace-member', entityId: `${row.workspace_id}:${row.user_id}`, operation: 'upsert', data, updatedAt: timestamp });
    }
    const knowledgeBases = database.prepare('SELECT id,workspace_id FROM knowledge_bases').all() as Array<{ id: string; workspace_id: string }>;
    for (const row of knowledgeBases) {
      const data = knowledgeBaseSyncData(row.id);
      if (data) appendSyncChangeInTransaction({ workspaceId: row.workspace_id, entityType: 'knowledge-base', entityId: row.id, operation: 'upsert', data, updatedAt: timestamp });
    }
    const knowledgeBasePermissions = database.prepare('SELECT knowledge_base_id,user_id FROM knowledge_base_permissions').all() as Array<{ knowledge_base_id: string; user_id: string }>;
    for (const row of knowledgeBasePermissions) {
      const data = knowledgeBasePermissionSyncData(row.knowledge_base_id, row.user_id);
      if (data && typeof data.workspaceId === 'string' && typeof data.id === 'string') {
        appendSyncChangeInTransaction({ workspaceId: data.workspaceId, entityType: 'knowledge-base-permission', entityId: data.id, operation: 'upsert', data, updatedAt: timestamp });
      }
    }
    const documents = database.prepare('SELECT id,workspace_id FROM documents').all() as Array<{ id: string; workspace_id: string }>;
    for (const row of documents) {
      const data = documentSyncData(row.id);
      if (data) appendSyncChangeInTransaction({ workspaceId: row.workspace_id, entityType: 'document', entityId: row.id, operation: 'upsert', data, updatedAt: timestamp });
    }
    const threads = database.prepare('SELECT id,workspace_id FROM threads').all() as Array<{ id: string; workspace_id: string }>;
    for (const row of threads) {
      const threadData = threadSyncData(row.id);
      if (threadData) appendSyncChangeInTransaction({ workspaceId: row.workspace_id, entityType: 'thread', entityId: row.id, operation: 'upsert', data: threadData, updatedAt: timestamp });
      const messages = database.prepare('SELECT id FROM messages WHERE thread_id=?').all(row.id) as Array<{ id: string }>;
      for (const message of messages) {
        const messageData = messageSyncData(message.id);
        if (messageData) appendSyncChangeInTransaction({ workspaceId: row.workspace_id, entityType: 'message', entityId: message.id, operation: 'upsert', data: messageData, updatedAt: timestamp });
      }
    }
    const notes = database.prepare('SELECT id,workspace_id FROM notes').all() as Array<{ id: string; workspace_id: string }>;
    for (const row of notes) {
      const data = noteSyncData(row.id);
      if (data) appendSyncChangeInTransaction({ workspaceId: row.workspace_id, entityType: 'note', entityId: row.id, operation: 'upsert', data, updatedAt: timestamp });
    }
    database.prepare("INSERT INTO app_settings(key,value_json,updated_at) VALUES('sync_baseline_initialized','true',?)").run(timestamp);
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw new Error('初始化本地同步基线失败，数据库仍保留完整业务数据', { cause: error });
  }
}

/** 为升级前已存在的知识库权限补建独立同步基线。 */
function initializeKnowledgeBasePermissionSyncBaseline(): void {
  if (database.prepare("SELECT 1 FROM app_settings WHERE key='sync_knowledge_base_permission_baseline_initialized'").get()) return;
  database.exec('BEGIN IMMEDIATE');
  try {
    const timestamp = now();
    const permissions = database.prepare('SELECT knowledge_base_id,user_id FROM knowledge_base_permissions').all() as Array<{ knowledge_base_id: string; user_id: string }>;
    for (const permission of permissions) {
      const data = knowledgeBasePermissionSyncData(permission.knowledge_base_id, permission.user_id);
      if (!data || typeof data.workspaceId !== 'string' || typeof data.id !== 'string') continue;
      const existing = database.prepare("SELECT 1 FROM sync_entity_versions WHERE workspace_id=? AND entity_type='knowledge-base-permission' AND entity_id=?")
        .get(data.workspaceId, data.id);
      if (!existing) appendSyncChangeInTransaction({
        workspaceId: data.workspaceId,
        entityType: 'knowledge-base-permission',
        entityId: data.id,
        operation: 'upsert',
        data,
        updatedAt: timestamp,
      });
    }
    database.prepare("INSERT INTO app_settings(key,value_json,updated_at) VALUES('sync_knowledge_base_permission_baseline_initialized','true',?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at")
      .run(timestamp);
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw new Error('初始化知识库权限同步基线失败，数据库仍保留完整权限数据', { cause: error });
  }
}

export function restoreKnowledgeBaseCredentials(id: string, source: KnowledgeBaseRagConfig): KnowledgeBaseRagConfig {
  const rag = structuredClone(source);
  if (!rag.useGlobalEmbedding) rag.embedding.apiKey = getCredential(`knowledge-base.${id}.embedding`) ?? rag.embedding.apiKey;
  if (!rag.useGlobalReranker) rag.reranker.apiKey = getCredential(`knowledge-base.${id}.reranker`) ?? rag.reranker.apiKey;
  return rag;
}

export function getDefaultKnowledgeBaseRag(): KnowledgeBaseRagConfig {
  return structuredClone(DEFAULT_RAG);
}

function mapKnowledgeBase(row: Record<string, unknown>): KnowledgeBase {
  const id = text(row, 'id');
  const rag = restoreKnowledgeBaseCredentials(id, parseJson<KnowledgeBaseRagConfig>(row.rag_config_json, DEFAULT_RAG));
  return {
    id, workspaceId: text(row, 'workspace_id'), name: text(row, 'name'), description: text(row, 'description'),
    documentCount: number(database.prepare('SELECT COUNT(*) AS count FROM documents WHERE knowledge_base_id = ?').get(id) ?? {}, 'count'),
    chunkCount: number(database.prepare('SELECT COUNT(*) AS count FROM document_chunks WHERE knowledge_base_id = ?').get(id) ?? {}, 'count'),
    rag, createdAt: text(row, 'created_at'), updatedAt: text(row, 'updated_at'),
  };
}
export function persistKnowledgeBaseCredentials(id: string, rag: KnowledgeBaseRagConfig): KnowledgeBaseRagConfig {
  setCredential(`knowledge-base.${id}.embedding`, rag.useGlobalEmbedding ? '' : rag.embedding.apiKey);
  setCredential(`knowledge-base.${id}.reranker`, rag.useGlobalReranker ? '' : rag.reranker.apiKey);
  return { ...rag, embedding: { ...rag.embedding, apiKey: '' }, reranker: { ...rag.reranker, apiKey: '' } };
}
function mapDocument(row: Record<string, unknown>): KnowledgeDocument {
  const errorMessage = nullableText(row, 'error_message');
  const embeddingModel = nullableText(row, 'embedding_model');
  const embeddingDimensions = row.embedding_dimensions == null ? undefined : number(row, 'embedding_dimensions');
  const parsedTags = parseJson<unknown>(text(row, 'tags_json') || '[]', []);
  const tags = Array.isArray(parsedTags) && parsedTags.every(tag => typeof tag === 'string') ? parsedTags : [];
  const parsedKeywords = parseJson<unknown>(text(row, 'keywords_json') || '[]', []);
  const keywords = Array.isArray(parsedKeywords) && parsedKeywords.every(keyword => typeof keyword === 'string') ? parsedKeywords : [];
  return {
    id: text(row, 'id'), knowledgeBaseId: text(row, 'knowledge_base_id'), title: text(row, 'title'),
    sourceType: text(row, 'source_type') as KnowledgeDocument['sourceType'],
    ...(nullableText(row, 'source_url') ? { sourceUrl: text(row, 'source_url') } : {}), mimeType: text(row, 'mime_type'),
    sizeBytes: number(row, 'size_bytes'), chunkCount: number(row, 'chunk_count'), status: text(row, 'status') as KnowledgeDocument['status'],
    ...(errorMessage ? { errorMessage } : {}), ...(embeddingModel ? { embeddingModel } : {}),
    ...(embeddingDimensions === undefined ? {} : { embeddingDimensions }),
    ...(nullableText(row, 'parser_version') ? { parserVersion: text(row, 'parser_version') } : {}),
    ...(nullableText(row, 'chunker_version') ? { chunkerVersion: text(row, 'chunker_version') } : {}),
    summary: text(row, 'summary'), keywords,
    folderPath: text(row, 'folder_path'), tags,
    createdAt: text(row, 'created_at'), updatedAt: text(row, 'updated_at'),
  };
}
function mapChunk(row: Record<string, unknown>): DocumentChunk {
  return { id: text(row, 'id'), documentId: text(row, 'document_id'), knowledgeBaseId: text(row, 'knowledge_base_id'), chunkIndex: number(row, 'chunk_index'), content: text(row, 'content'), tokenEstimate: number(row, 'token_estimate'), enabled: number(row, 'enabled') !== 0, createdAt: text(row, 'created_at') };
}
function mapMessage(row: Record<string, unknown>): ChatMessage {
  return {
    id: text(row, 'id'), threadId: text(row, 'thread_id'), role: text(row, 'role') as ChatMessage['role'], content: text(row, 'content'),
    ...(nullableText(row, 'reasoning') ? { reasoning: text(row, 'reasoning') } : {}),
    ...(row.citations_json ? { citations: parseJson<CitationItem[]>(row.citations_json, []) } : {}),
    ...(row.citation_validation_json ? { citationValidation: parseJson<CitationValidation>(row.citation_validation_json, { valid: false, checkedReferenceCount: 0, referencedIndexes: [], invalidIndexes: [] }) } : {}),
    ...(row.knowledge_base_id == null ? {} : { knowledgeBaseId: String(row.knowledge_base_id) }),
    ...(nullableText(row, 'knowledge_base_name') ? { knowledgeBaseName: text(row, 'knowledge_base_name') } : {}),
    ...(nullableText(row, 'model') ? { model: text(row, 'model') } : {}),
    ...(row.attachments_json ? { attachments: parseJson<string[]>(row.attachments_json, []) } : {}), createdAt: text(row, 'created_at'),
  };
}
function mapThread(row: Record<string, unknown>): ChatThreadSummary {
  const id = text(row, 'id');
  return { id, title: text(row, 'title'), knowledgeBaseId: nullableText(row, 'knowledge_base_id') ?? null,
    ...(nullableText(row, 'model') ? { model: text(row, 'model') } : {}),
    messageCount: 'message_count' in row
      ? number(row, 'message_count')
      : number(database.prepare('SELECT COUNT(*) AS count FROM messages WHERE thread_id = ?').get(id) ?? {}, 'count'),
    createdAt: text(row, 'created_at'), updatedAt: text(row, 'updated_at') };
}
function mapNote(row: Record<string, unknown>): NoteItem {
  return { id: text(row, 'id'), workspaceId: text(row, 'workspace_id'), title: text(row, 'title'), content: text(row, 'content'),
    sourceThreadId: nullableText(row, 'source_thread_id') ?? null, linkedKnowledgeBaseId: nullableText(row, 'linked_knowledge_base_id') ?? null,
    createdAt: text(row, 'created_at'), updatedAt: text(row, 'updated_at') };
}
function mapWorkspace(row: Record<string, unknown>): WorkspaceRecord {
  return { id: text(row, 'id'), name: text(row, 'name'), kind: text(row, 'kind') as WorkspaceKind, createdBy: text(row, 'created_by'), createdAt: text(row, 'created_at'), updatedAt: text(row, 'updated_at') };
}
function mapWorkspaceMembership(row: Record<string, unknown>): WorkspaceMembership {
  return { workspaceId: text(row, 'workspace_id'), userId: text(row, 'user_id'), role: text(row, 'role') as WorkspaceRole, joinedAt: text(row, 'joined_at') };
}
function mapUser(row: Record<string, unknown>): UserRecord {
  return { id: text(row, 'id'), displayName: text(row, 'display_name'), status: text(row, 'status') as UserStatus, createdAt: text(row, 'created_at') };
}

// 历史纯文本/网页/笔记正文若遗留于 raw_content 且 parsed_content 为空，幂等迁移到 parsed_content，避免挂载存储对象后正文丢失。
database.exec(`UPDATE documents SET parsed_content = raw_content, raw_content = '' WHERE (parsed_content IS NULL OR parsed_content = '') AND raw_content IS NOT NULL AND raw_content <> ''`);

initializeSyncBaseline();
initializeKnowledgeBasePermissionSyncBaseline();

if (!database.prepare("SELECT 1 FROM app_settings WHERE key = 'global_settings'").get()) {
  setGlobalSettings(createDefaultModelSettings());
}
if (!database.prepare('SELECT 1 FROM storage_providers LIMIT 1').get()) {
  const providerId = 'local-default';
  const config: StorageProviderConfig = {
    id: providerId,
    name: '本机文件夹',
    kind: 'local',
    enabled: true,
    isDefault: true,
    rootPath: resolve(envConfig.storageRoot),
  };
  const timestamp = new Date().toISOString();
  database.prepare('INSERT INTO storage_providers(id,kind,config_json,enabled,is_default,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').run(providerId, config.kind, JSON.stringify(config), 1, 1, timestamp, timestamp);
}
if (number(database.prepare('SELECT COUNT(*) AS count FROM knowledge_bases').get() ?? {}, 'count') === 0) {
  createKnowledgeBase('默认知识库', '', DEFAULT_RAG);
}

/** 首次升级时将旧配置内的密钥逐项写入系统凭据库，成功后再从 SQLite 清除。 */
function migrateInlineCredentialsToKeyring(): void {
  if (database.prepare("SELECT 1 FROM app_settings WHERE key='credential_storage_migration'").get()) return;
  const settingsRow = database.prepare("SELECT value_json FROM app_settings WHERE key='global_settings'").get() as { value_json: string } | undefined;
  if (settingsRow) {
    const settings = parseJson<GlobalModelSettings>(settingsRow.value_json, DEFAULT_SETTINGS_FALLBACK);
    let changed = false;
    for (const kind of ['chat', 'embedding', 'reranker'] as const) {
      if (settings[kind].apiKey) {
        setCredential(`global.${kind}`, settings[kind].apiKey);
        settings[kind].apiKey = '';
        changed = true;
      }
    }
    if (settings.toolSelectionModel?.apiKey) {
      setCredential('global.toolSelectionModel', settings.toolSelectionModel.apiKey);
      settings.toolSelectionModel.apiKey = '';
      changed = true;
    }
    if (settings.imageUnderstanding?.apiKey) {
      setCredential('global.imageUnderstanding', settings.imageUnderstanding.apiKey);
      settings.imageUnderstanding.apiKey = '';
      changed = true;
    }
    if (settings.audioTranscription?.apiKey) {
      setCredential('global.audioTranscription', settings.audioTranscription.apiKey);
      settings.audioTranscription.apiKey = '';
      changed = true;
    }
    if (settings.audioSpeech?.apiKey) {
      setCredential('global.audioSpeech', settings.audioSpeech.apiKey);
      settings.audioSpeech.apiKey = '';
      changed = true;
    }
    if (changed) database.prepare("UPDATE app_settings SET value_json=?,updated_at=? WHERE key='global_settings'").run(JSON.stringify(settings), now());
  }
  const knowledgeBases = database.prepare('SELECT id,rag_config_json FROM knowledge_bases').all() as Array<{ id: string; rag_config_json: string }>;
  for (const row of knowledgeBases) {
    const rag = parseJson<KnowledgeBaseRagConfig>(row.rag_config_json, DEFAULT_RAG);
    let changed = false;
    for (const [kind, endpoint] of [['embedding', rag.embedding], ['reranker', rag.reranker]] as const) {
      if (endpoint.apiKey) {
        const usesGlobal = kind === 'embedding' ? rag.useGlobalEmbedding : rag.useGlobalReranker;
        if (usesGlobal) deleteCredential(`knowledge-base.${row.id}.${kind}`);
        else setCredential(`knowledge-base.${row.id}.${kind}`, endpoint.apiKey);
        endpoint.apiKey = '';
        changed = true;
      }
    }
    if (changed) database.prepare('UPDATE knowledge_bases SET rag_config_json=?,updated_at=? WHERE id=?').run(JSON.stringify(rag), now(), row.id);
  }
  const providers = database.prepare('SELECT id,config_json FROM storage_providers').all() as Array<{ id: string; config_json: string }>;
  for (const row of providers) {
    const config = parseJson<StorageProviderConfig>(row.config_json, { id: row.id, name: '', kind: 'local', enabled: false, isDefault: false });
    let changed = false;
    for (const kind of ['accessKeyId', 'secretAccessKey'] as const) {
      if (config[kind]) {
        setCredential(`storage.${row.id}.${kind}`, config[kind]!);
        config[kind] = '';
        changed = true;
      }
    }
    if (changed) database.prepare('UPDATE storage_providers SET config_json=?,updated_at=? WHERE id=?').run(JSON.stringify(config), now(), row.id);
  }
  database.prepare("INSERT INTO app_settings(key,value_json,updated_at) VALUES('credential_storage_migration','{\"version\":1}',?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at").run(now());
}
migrateInlineCredentialsToKeyring();

export function getGlobalSettings(): GlobalModelSettings {
  const row = database.prepare("SELECT value_json FROM app_settings WHERE key = 'global_settings'").get();
  const settings = parseJson(row?.value_json, DEFAULT_SETTINGS_FALLBACK);
  for (const kind of ['chat', 'embedding', 'reranker'] as const) {
    const key = `global.${kind}`;
    const stored = getCredential(key);
    if (stored === undefined && settings[kind].apiKey) setCredential(key, settings[kind].apiKey);
    settings[kind].apiKey = stored ?? settings[kind].apiKey;
  }
  if (settings.chatFallback) {
    const storedFallbackKey = getCredential('global.chatFallback');
    if (storedFallbackKey === undefined && settings.chatFallback.apiKey) {
      setCredential('global.chatFallback', settings.chatFallback.apiKey);
      const safeSettings = { ...settings, chatFallback: { ...settings.chatFallback, apiKey: '' } };
      database.prepare("UPDATE app_settings SET value_json=?,updated_at=? WHERE key='global_settings'").run(JSON.stringify(safeSettings), now());
    }
    settings.chatFallback.apiKey = storedFallbackKey ?? settings.chatFallback.apiKey;
  }
  if (settings.toolSelectionModel) {
    const storedToolSelectionKey = getCredential('global.toolSelectionModel');
    if (storedToolSelectionKey === undefined && settings.toolSelectionModel.apiKey) {
      setCredential('global.toolSelectionModel', settings.toolSelectionModel.apiKey);
      const safeSettings = { ...settings, toolSelectionModel: { ...settings.toolSelectionModel, apiKey: '' } };
      database.prepare("UPDATE app_settings SET value_json=?,updated_at=? WHERE key='global_settings'").run(JSON.stringify(safeSettings), now());
    }
    settings.toolSelectionModel.apiKey = storedToolSelectionKey ?? settings.toolSelectionModel.apiKey;
  }
  if (settings.imageUnderstanding) {
    const storedImageKey = getCredential('global.imageUnderstanding');
    if (storedImageKey === undefined && settings.imageUnderstanding.apiKey) {
      setCredential('global.imageUnderstanding', settings.imageUnderstanding.apiKey);
      const safeSettings = { ...settings, imageUnderstanding: { ...settings.imageUnderstanding, apiKey: '' } };
      database.prepare("UPDATE app_settings SET value_json=?,updated_at=? WHERE key='global_settings'").run(JSON.stringify(safeSettings), now());
    }
    settings.imageUnderstanding.apiKey = storedImageKey ?? settings.imageUnderstanding.apiKey;
  }
  if (settings.audioTranscription) {
    const storedAudioKey = getCredential('global.audioTranscription');
    if (storedAudioKey === undefined && settings.audioTranscription.apiKey) {
      setCredential('global.audioTranscription', settings.audioTranscription.apiKey);
      const safeSettings = { ...settings, audioTranscription: { ...settings.audioTranscription, apiKey: '' } };
      database.prepare("UPDATE app_settings SET value_json=?,updated_at=? WHERE key='global_settings'").run(JSON.stringify(safeSettings), now());
    }
    settings.audioTranscription.apiKey = storedAudioKey ?? settings.audioTranscription.apiKey;
  }
  if (settings.audioSpeech) {
    const storedSpeechKey = getCredential('global.audioSpeech');
    if (storedSpeechKey === undefined && settings.audioSpeech.apiKey) {
      setCredential('global.audioSpeech', settings.audioSpeech.apiKey);
      const safeSettings = { ...settings, audioSpeech: { ...settings.audioSpeech, apiKey: '' } };
      database.prepare("UPDATE app_settings SET value_json=?,updated_at=? WHERE key='global_settings'").run(JSON.stringify(safeSettings), now());
    }
    settings.audioSpeech.apiKey = storedSpeechKey ?? settings.audioSpeech.apiKey;
  }
  return settings;
}
export function setGlobalSettings(settings: GlobalModelSettings): GlobalModelSettings {
  for (const kind of ['chat', 'embedding', 'reranker'] as const) setCredential(`global.${kind}`, settings[kind].apiKey);
  setCredential('global.chatFallback', settings.chatFallback?.apiKey ?? '');
  setCredential('global.toolSelectionModel', settings.toolSelectionModel?.apiKey ?? '');
  setCredential('global.imageUnderstanding', settings.imageUnderstanding?.apiKey ?? '');
  setCredential('global.audioTranscription', settings.audioTranscription?.apiKey ?? '');
  setCredential('global.audioSpeech', settings.audioSpeech?.apiKey ?? '');
  const safeSettings = {
    ...settings,
    chat: { ...settings.chat, apiKey: '' },
    ...(settings.chatFallback ? { chatFallback: { ...settings.chatFallback, apiKey: '' } } : { chatFallback: undefined }),
    ...(settings.toolSelectionModel ? { toolSelectionModel: { ...settings.toolSelectionModel, apiKey: '' } } : { toolSelectionModel: undefined }),
    ...(settings.imageUnderstanding ? { imageUnderstanding: { ...settings.imageUnderstanding, apiKey: '' } } : { imageUnderstanding: undefined }),
    ...(settings.audioTranscription ? { audioTranscription: { ...settings.audioTranscription, apiKey: '' } } : { audioTranscription: undefined }),
    ...(settings.audioSpeech ? { audioSpeech: { ...settings.audioSpeech, apiKey: '' } } : { audioSpeech: undefined }),
    embedding: { ...settings.embedding, apiKey: '' },
    reranker: { ...settings.reranker, apiKey: '' },
  };
  database.prepare('INSERT INTO app_settings(key,value_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at').run('global_settings', JSON.stringify(safeSettings), now());
  return settings;
}
/** 任务负载保存在本地数据库，确保服务重启后仍能继续执行导入。 */
export function createBackgroundTask(type: BackgroundTaskType, payload: Record<string, unknown>): BackgroundTask {
  const id = randomUUID(); const timestamp = now();
  database.prepare('INSERT INTO background_tasks(id,type,status,payload_json,progress,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').run(id, type, 'queued', JSON.stringify(payload), 0, timestamp, timestamp);
  return getBackgroundTask(id)!;
}
export function getBackgroundTask(id: string, workspaceId?: string): BackgroundTask | undefined {
  const row = (workspaceId
    ? database.prepare("SELECT * FROM background_tasks WHERE id=? AND COALESCE(json_extract(payload_json,'$.workspaceId'),'default')=? AND type NOT IN ('legacy-source-migration','storage-migration')").get(id, workspaceId)
    : database.prepare('SELECT * FROM background_tasks WHERE id=?').get(id)) as Record<string, unknown> | undefined;
  return row ? mapBackgroundTask(row) : undefined;
}
/** 查询同一文档仍在处理的同步原件任务，避免网络重试重复导入。 */
export function findActiveSyncDocumentImportTask(documentId: string): BackgroundTask | undefined {
  const row = database.prepare("SELECT * FROM background_tasks WHERE type='document-import' AND status IN ('queued','running') AND json_extract(payload_json,'$.suppressSyncChange')=1 AND json_extract(payload_json,'$.documentId')=? ORDER BY created_at DESC LIMIT 1").get(documentId) as Record<string, unknown> | undefined;
  return row ? mapBackgroundTask(row) : undefined;
}
export function listBackgroundTasks(limit = 100, workspaceId?: string): BackgroundTask[] {
  const boundedLimit = Math.max(1, Math.min(limit, 500));
  const rows = workspaceId
    ? database.prepare("SELECT * FROM background_tasks WHERE COALESCE(json_extract(payload_json,'$.workspaceId'),'default')=? AND type NOT IN ('legacy-source-migration','storage-migration') ORDER BY created_at DESC LIMIT ?").all(workspaceId, boundedLimit)
    : database.prepare('SELECT * FROM background_tasks ORDER BY created_at DESC LIMIT ?').all(boundedLimit);
  return (rows as Record<string, unknown>[]).map(mapBackgroundTask);
}
/** 全局存储和正文迁移只供实例管理员查看，避免落入名为 default 的普通工作区。 */
export function listInstanceBackgroundTasks(limit = 100): BackgroundTask[] {
  const boundedLimit = Math.max(1, Math.min(limit, 500));
  const rows = database.prepare("SELECT * FROM background_tasks WHERE type IN ('legacy-source-migration','storage-migration') AND json_extract(payload_json,'$.workspaceId') IS NULL ORDER BY created_at DESC LIMIT ?").all(boundedLimit);
  return (rows as Record<string, unknown>[]).map(mapBackgroundTask);
}
export function findActiveStorageMigrationTask(sourceProviderId: string): BackgroundTask | undefined {
  const row = database.prepare("SELECT * FROM background_tasks WHERE type='storage-migration' AND status IN ('queued','running') AND json_extract(payload_json,'$.sourceProviderId')=? ORDER BY created_at DESC LIMIT 1").get(sourceProviderId) as Record<string, unknown> | undefined;
  return row ? mapBackgroundTask(row) : undefined;
}
export function hasActiveStorageMigrationForProvider(providerId: string): boolean {
  return Boolean(database.prepare("SELECT 1 FROM background_tasks WHERE type='storage-migration' AND status IN ('queued','running') AND (json_extract(payload_json,'$.sourceProviderId')=? OR json_extract(payload_json,'$.targetProviderId')=?) LIMIT 1").get(providerId, providerId));
}
export function createStorageMigrationTask(input: { sourceProviderId: string; targetProviderId: string; documentIds: string[] }): BackgroundTask | undefined {
  database.exec('BEGIN IMMEDIATE');
  try {
    const activeTask = database.prepare("SELECT id FROM background_tasks WHERE type='storage-migration' AND status IN ('queued','running') AND (json_extract(payload_json,'$.sourceProviderId')=? OR json_extract(payload_json,'$.targetProviderId')=?) LIMIT 1").get(input.sourceProviderId, input.targetProviderId);
    if (activeTask) {
      database.exec('COMMIT');
      return undefined;
    }
    const task = createBackgroundTask('storage-migration', input);
    database.exec('COMMIT');
    return task;
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}
/** 创建可追溯的 Harness 运行记录，查询文本仅保存在本机数据库。 */
export function createHarnessRun(input: { id: string; threadId: string; query: string; knowledgeBaseId?: string; chatProviderId?: string; model?: string; workspaceId?: string; createdBy?: string; retryContext?: { enableThinking: boolean; ragOnly?: boolean; taskMode?: HarnessTaskMode; attachments: Array<{ name: string; content?: string }>; threadExisted?: boolean } }): HarnessRun {
  const timestamp = now();
  database.prepare('INSERT INTO harness_runs(id,thread_id,status,current_step,query,knowledge_base_id,chat_provider_id,model,created_at,updated_at,workspace_id,created_by,retry_context_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(input.id, input.threadId, 'running', 'accepted', input.query, input.knowledgeBaseId ?? null, input.chatProviderId ?? null, input.model ?? null, timestamp, timestamp, input.workspaceId ?? 'default', input.createdBy ?? 'local-user', JSON.stringify(input.retryContext ?? { enableThinking: false, ragOnly: false, taskMode: 'answer', attachments: [] }));
  return getHarnessRun(input.id)!;
}
export function getHarnessRun(id: string, workspaceId?: string): HarnessRun | undefined {
  const row = (workspaceId ? database.prepare('SELECT * FROM harness_runs WHERE id=? AND workspace_id=?').get(id, workspaceId) : database.prepare('SELECT * FROM harness_runs WHERE id=?').get(id)) as Record<string, unknown> | undefined;
  return row ? mapHarnessRun(row) : undefined;
}
/** 按工作区读取重跑所需上下文，避免运行详情接口暴露附件正文。 */
export function getHarnessRetryContext(id: string, workspaceId: string): { enableThinking: boolean; ragOnly: boolean; taskMode: HarnessTaskMode; attachments: Array<{ name: string; content?: string }>; threadExisted?: boolean } | undefined {
  const row = database.prepare('SELECT retry_context_json FROM harness_runs WHERE id=? AND workspace_id=?').get(id, workspaceId) as { retry_context_json: string } | undefined;
  if (!row) return undefined;
  const value = parseJson<unknown>(row.retry_context_json, {});
  if (value === null) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { enableThinking: false, ragOnly: false, taskMode: 'answer', attachments: [] };
  const context = value as Record<string, unknown>;
  const attachments = Array.isArray(context.attachments)
    ? context.attachments.flatMap(item => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
      const attachment = item as Record<string, unknown>;
      if (typeof attachment.name !== 'string') return [];
      return [{ name: attachment.name, ...(typeof attachment.content === 'string' ? { content: attachment.content } : {}) }];
    })
    : [];
  const taskMode = context.taskMode === 'research' || context.taskMode === 'summary' ? context.taskMode : 'answer';
  return {
    enableThinking: context.enableThinking === true,
    ragOnly: context.ragOnly === true,
    taskMode,
    attachments,
    ...(typeof context.threadExisted === 'boolean' ? { threadExisted: context.threadExisted } : {}),
  };
}
function isHarnessCheckpoint(value: unknown): value is HarnessCheckpoint {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const checkpoint = value as Record<string, unknown>;
  if (checkpoint.version !== 1 || !Array.isArray(checkpoint.messages) || !Array.isArray(checkpoint.citations) || !Array.isArray(checkpoint.pendingToolCalls)) return false;
  if (typeof checkpoint.answer !== 'string' || typeof checkpoint.answerComplete !== 'boolean' || typeof checkpoint.reasoning !== 'string' || typeof checkpoint.usedModel !== 'string') return false;
  if (typeof checkpoint.enableThinking !== 'boolean' || typeof checkpoint.usesSeparateToolSelectionModel !== 'boolean') return false;
  if (!Number.isInteger(checkpoint.toolInvocationCount) || !Number.isInteger(checkpoint.nextModelRound) || !Number.isInteger(checkpoint.nextToolIndex)) return false;
  if (typeof checkpoint.currentToolCounted !== 'boolean') return false;
  return checkpoint.messages.every(message => Boolean(message && typeof message === 'object' && !Array.isArray(message)))
    && checkpoint.pendingToolCalls.every(call => Boolean(call && typeof call === 'object' && !Array.isArray(call)));
}
/** 只向同一工作区返回内部续跑状态，避免通用运行详情泄露模型上下文。 */
export function getHarnessCheckpoint(id: string, workspaceId: string): HarnessCheckpointRecord | undefined {
  const row = database.prepare('SELECT checkpoint_json FROM harness_runs WHERE id=? AND workspace_id=?').get(id, workspaceId) as { checkpoint_json: string | null } | undefined;
  if (!row?.checkpoint_json) return undefined;
  const value = parseJson<unknown>(row.checkpoint_json, null);
  if (!isHarnessCheckpoint(value) || !value || typeof value !== 'object') return undefined;
  const record = value as HarnessCheckpoint & { eventSequence?: unknown };
  return { checkpoint: value, eventSequence: Number.isSafeInteger(record.eventSequence) ? Number(record.eventSequence) : 0 };
}
/** 在运行事件边界原子保存模型上下文，续跑时可判断检查点之后是否发生过写入。 */
export function saveHarnessCheckpoint(id: string, checkpoint: HarnessCheckpoint): void {
  const serializedBytes = Buffer.byteLength(JSON.stringify(checkpoint), 'utf8');
  if (serializedBytes > 4 * 1024 * 1024) throw new Error(`Harness 检查点超过 4 MiB 限制：${id}`);
  database.exec('BEGIN IMMEDIATE');
  try {
    const eventSequence = number(database.prepare('SELECT COALESCE(MAX(sequence),0) AS sequence FROM harness_run_events WHERE run_id=?').get(id) as Record<string, unknown>, 'sequence');
    const value = JSON.stringify({ ...checkpoint, eventSequence });
    const result = database.prepare("UPDATE harness_runs SET checkpoint_json=?,updated_at=? WHERE id=? AND status='running'").run(value, now(), id);
    if (Number(result.changes) !== 1) throw new Error(`Harness 运行已结束，不能更新检查点：${id}`);
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}
export function createHarnessToolApproval(input: { id: string; runId: string; workspaceId: string; createdBy: string; toolCallId: string; toolName: string; summary: string }): import('./repositories/harness-repository.ts').HarnessToolApproval {
  const timestamp = now();
  database.prepare("INSERT INTO harness_tool_approvals(id,run_id,workspace_id,created_by,tool_call_id,tool_name,summary,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'pending',?,?)")
    .run(input.id, input.runId, input.workspaceId, input.createdBy, input.toolCallId, input.toolName, input.summary, timestamp, timestamp);
  const row = database.prepare('SELECT * FROM harness_tool_approvals WHERE id=?').get(input.id) as Record<string, unknown> | undefined;
  if (!row) throw new Error(`Harness 确认记录写入后无法读取：${input.id}`);
  return mapHarnessToolApproval(row);
}
export function getHarnessToolApproval(id: string, workspaceId: string): import('./repositories/harness-repository.ts').HarnessToolApproval | undefined {
  const row = database.prepare('SELECT * FROM harness_tool_approvals WHERE id=? AND workspace_id=?').get(id, workspaceId) as Record<string, unknown> | undefined;
  return row ? mapHarnessToolApproval(row) : undefined;
}
/** 只有发起者可在运行仍等待期间作出一次确认或拒绝。 */
export function resolveHarnessToolApproval(id: string, runId: string, workspaceId: string, userId: string, decision: 'approved' | 'denied'): boolean {
  database.exec('BEGIN IMMEDIATE');
  try {
    const row = database.prepare("SELECT a.id,a.created_by,a.status,r.status AS run_status FROM harness_tool_approvals a JOIN harness_runs r ON r.id=a.run_id WHERE a.id=? AND a.run_id=? AND a.workspace_id=?")
      .get(id, runId, workspaceId) as Record<string, unknown> | undefined;
    if (!row || text(row, 'created_by') !== userId || text(row, 'status') !== 'pending' || text(row, 'run_status') !== 'running') {
      database.exec('ROLLBACK');
      return false;
    }
    const result = database.prepare("UPDATE harness_tool_approvals SET status=?,updated_at=? WHERE id=? AND status='pending'").run(decision, now(), id);
    if (Number(result.changes) !== 1) {
      database.exec('ROLLBACK');
      return false;
    }
    database.exec('COMMIT');
    return true;
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}
export function completeHarnessToolApproval(id: string, status: 'consumed' | 'interrupted'): void {
  database.prepare("UPDATE harness_tool_approvals SET status=?,updated_at=? WHERE id=? AND status IN ('pending','approved','denied')").run(status, now(), id);
}
export function interruptHarnessToolApprovals(runId: string): void {
  database.prepare("UPDATE harness_tool_approvals SET status='interrupted',updated_at=? WHERE run_id=? AND status IN ('pending','approved')").run(now(), runId);
}
export function listHarnessRuns(limit = 100, workspaceId?: string): HarnessRun[] {
  const boundedLimit = Math.max(1, Math.min(limit, 500));
  const rows = workspaceId ? database.prepare('SELECT * FROM harness_runs WHERE workspace_id=? ORDER BY created_at DESC LIMIT ?').all(workspaceId, boundedLimit) : database.prepare('SELECT * FROM harness_runs ORDER BY created_at DESC LIMIT ?').all(boundedLimit);
  return (rows as Record<string, unknown>[]).map(mapHarnessRun);
}
export function listRunningHarnessRuns(): HarnessRun[] {
  return (database.prepare("SELECT * FROM harness_runs WHERE status='running' ORDER BY created_at").all() as Record<string, unknown>[]).map(mapHarnessRun);
}
/** 更新运行阶段或最终状态，终态写入完成时间供故障排查和恢复使用。 */
export function updateHarnessRun(id: string, input: { currentStep?: string; status?: HarnessRun['status']; errorMessage?: string | null; model?: string; chatProviderId?: string }): HarnessRun | undefined {
  const current = getHarnessRun(id);
  if (!current) return undefined;
  const status = input.status ?? current.status;
  const completedAt = ['succeeded', 'failed', 'cancelled'].includes(status) ? now() : null;
  database.prepare('UPDATE harness_runs SET status=?,current_step=?,error_message=?,model=?,chat_provider_id=?,updated_at=?,completed_at=? WHERE id=?')
    .run(status, input.currentStep ?? current.currentStep, input.errorMessage === undefined ? current.errorMessage ?? null : input.errorMessage, input.model ?? current.model ?? null, input.chatProviderId ?? current.chatProviderId ?? null, now(), completedAt, id);
  return getHarnessRun(id);
}
/** 按运行顺序保存流事件，使断线后仍能查看已完成的编排阶段。 */
export function appendHarnessRunEvent(runId: string, event: ChatStreamEvent, state: { currentStep: string; status?: HarnessRun['status']; errorMessage?: string; model?: string; chatProviderId?: string }): HarnessRunEvent {
  database.exec('BEGIN IMMEDIATE');
  try {
    const sequence = number(database.prepare('SELECT COALESCE(MAX(sequence),0)+1 AS sequence FROM harness_run_events WHERE run_id=?').get(runId) as Record<string, unknown>, 'sequence');
    const id = randomUUID();
    const createdAt = now();
    database.prepare('INSERT INTO harness_run_events(id,run_id,sequence,event_json,created_at) VALUES(?,?,?,?,?)').run(id, runId, sequence, JSON.stringify(event), createdAt);
    const status = state.status ?? 'running';
    const completedAt = ['succeeded', 'failed', 'cancelled'].includes(status) ? createdAt : null;
    database.prepare("UPDATE harness_runs SET status=?,current_step=?,error_message=?,model=COALESCE(?,model),chat_provider_id=COALESCE(?,chat_provider_id),retry_context_json=CASE WHEN ?='done' THEN '{}' ELSE retry_context_json END,checkpoint_json=CASE WHEN ?='done' THEN NULL ELSE checkpoint_json END,updated_at=?,completed_at=? WHERE id=?")
      .run(status, state.currentStep, state.errorMessage ?? null, state.model ?? null, state.chatProviderId ?? null, event.type, event.type, createdAt, completedAt, runId);
    database.exec('COMMIT');
    return { id, runId, sequence, event, createdAt };
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}
export function listHarnessRunEvents(runId: string): HarnessRunEvent[] {
  return (database.prepare('SELECT * FROM harness_run_events WHERE run_id=? ORDER BY sequence').all(runId) as Record<string, unknown>[]).map(mapHarnessRunEvent);
}
export function listLegacySourceDocuments(knowledgeBaseId?: string): KnowledgeDocument[] {
  const sql = "SELECT d.* FROM documents d LEFT JOIN storage_objects s ON s.document_id=d.id WHERE length(d.raw_content)>0 AND s.id IS NULL";
  const rows = knowledgeBaseId
    ? database.prepare(`${sql} AND d.knowledge_base_id=? ORDER BY d.created_at`).all(knowledgeBaseId)
    : database.prepare(`${sql} ORDER BY d.created_at`).all();
  return (rows as Record<string, unknown>[]).map(mapDocument);
}
export function recordSourceMigrationEvent(input: { taskId: string; documentId: string; outcome: SourceMigrationEvent['outcome']; details?: string }): SourceMigrationEvent {
  const id = randomUUID(); const timestamp = now();
  database.prepare('INSERT INTO source_migration_events(id,task_id,document_id,outcome,details,created_at) VALUES(?,?,?,?,?,?)').run(id, input.taskId, input.documentId, input.outcome, input.details ?? null, timestamp);
  return { id, taskId: input.taskId, documentId: input.documentId, outcome: input.outcome, ...(input.details ? { details: input.details } : {}), createdAt: timestamp };
}
export function listSourceMigrationEvents(taskId: string): SourceMigrationEvent[] {
  return (database.prepare('SELECT * FROM source_migration_events WHERE task_id=? ORDER BY created_at').all(taskId) as Record<string, unknown>[]).map(row => ({ id: text(row, 'id'), taskId: text(row, 'task_id'), documentId: text(row, 'document_id'), outcome: text(row, 'outcome') as SourceMigrationEvent['outcome'], ...(nullableText(row, 'details') ? { details: text(row, 'details') } : {}), createdAt: text(row, 'created_at') }));
}
export function recoverBackgroundTasks(): void {
  database.prepare("UPDATE background_tasks SET status='queued',message='服务重启后继续执行',updated_at=? WHERE status='running'").run(now());
}
export function claimBackgroundTask(): { task: BackgroundTask; payload: Record<string, unknown> } | undefined {
  database.exec('BEGIN IMMEDIATE');
  try {
    const row = database.prepare("SELECT * FROM background_tasks WHERE status='queued' ORDER BY created_at LIMIT 1").get() as Record<string, unknown> | undefined;
    if (!row) { database.exec('COMMIT'); return undefined; }
    const timestamp = now();
    database.prepare("UPDATE background_tasks SET status='running',message='正在处理',updated_at=? WHERE id=? AND status='queued'").run(timestamp, text(row, 'id'));
    database.exec('COMMIT');
    const updated = getBackgroundTask(text(row, 'id'));
    const payload = parseJson<Record<string, unknown>>(row.payload_json, {});
    return updated ? { task: updated, payload } : undefined;
  } catch (error) { database.exec('ROLLBACK'); throw error; }
}
export function updateBackgroundTask(id: string, values: { status?: BackgroundTask['status']; progress?: number; message?: string | null; errorMessage?: string | null; resultId?: string | null; payload?: Record<string, unknown> }): void {
  const row = database.prepare('SELECT * FROM background_tasks WHERE id=?').get(id) as Record<string, unknown> | undefined;
  if (!row) throw new Error(`后台任务不存在：${id}`);
  const message = values.message === undefined ? nullableText(row, 'message') ?? null : values.message;
  const errorMessage = values.errorMessage === undefined ? nullableText(row, 'error_message') ?? null : values.errorMessage;
  const resultId = values.resultId === undefined ? nullableText(row, 'result_id') ?? null : values.resultId;
  database.prepare('UPDATE background_tasks SET status=?,progress=?,message=?,error_message=?,result_id=?,payload_json=?,updated_at=? WHERE id=?').run(values.status ?? text(row, 'status'), values.progress ?? number(row, 'progress'), message, errorMessage, resultId, values.payload === undefined ? text(row, 'payload_json') : JSON.stringify(values.payload), now(), id);
}
export function getBackgroundTaskPayload(id: string): Record<string, unknown> | undefined {
  const row = database.prepare('SELECT payload_json FROM background_tasks WHERE id=?').get(id) as { payload_json: string } | undefined;
  return row ? parseJson<Record<string, unknown>>(row.payload_json, {}) : undefined;
}

/** 返回仍可用于恢复或重试的上传暂存 ID，供服务启动清理孤儿文件时保护。 */
export function listProtectedUploadStagingIds(): Set<string> {
  const rows = database.prepare("SELECT status,payload_json,updated_at FROM background_tasks WHERE status IN ('queued','running','failed','cancelled')").all() as Array<{ status: string; payload_json: string; updated_at: string }>;
  const terminalRetentionCutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const ids = new Set<string>();
  for (const row of rows) {
    if ((row.status === 'failed' || row.status === 'cancelled') && (!row.updated_at || Date.parse(row.updated_at) < terminalRetentionCutoff)) continue;
    const payload = parseJson<Record<string, unknown>>(row.payload_json, {});
    if (typeof payload.stagingFileId === 'string' && /^[0-9a-f-]{36}$/iu.test(payload.stagingFileId)) ids.add(payload.stagingFileId);
  }
  return ids;
}
export function requestBackgroundTaskCancellation(id: string, workspaceId?: string): boolean {
  const result = workspaceId
    ? database.prepare("UPDATE background_tasks SET status='cancelled',message='已取消',updated_at=? WHERE id=? AND COALESCE(json_extract(payload_json,'$.workspaceId'),'default')=? AND type NOT IN ('legacy-source-migration','storage-migration') AND status IN ('queued','running')").run(now(), id, workspaceId)
    : database.prepare("UPDATE background_tasks SET status='cancelled',message='已取消',updated_at=? WHERE id=? AND status IN ('queued','running')").run(now(), id);
  return Number(result.changes) > 0;
}
export const cancelBackgroundTask = requestBackgroundTaskCancellation;
export function retryBackgroundTask(id: string, workspaceId?: string): BackgroundTask | undefined {
  const task = getBackgroundTask(id, workspaceId);
  if (!task || !['failed', 'cancelled'].includes(task.status)) return undefined;
  const row = database.prepare('SELECT type,payload_json,updated_at FROM background_tasks WHERE id=?').get(id) as { type: string; payload_json: string; updated_at: string } | undefined;
  if (!row) return undefined;
  const payload = parseJson<Record<string, unknown>>(row.payload_json, {});
  const needsStagedUpload = row.type === 'document-import'
    && typeof payload.stagingFileId === 'string'
    && payload.content === undefined
    && payload.url === undefined;
  if (needsStagedUpload && (!row.updated_at || Date.parse(row.updated_at) < Date.now() - 7 * 24 * 60 * 60 * 1000)) return undefined;
  const result = workspaceId
    ? database.prepare("UPDATE background_tasks SET status='queued',progress=0,message='等待重试',error_message=NULL,updated_at=? WHERE id=? AND COALESCE(json_extract(payload_json,'$.workspaceId'),'default')=? AND status IN ('failed','cancelled')").run(now(), id, workspaceId)
    : database.prepare("UPDATE background_tasks SET status='queued',progress=0,message='等待重试',error_message=NULL,updated_at=? WHERE id=? AND status IN ('failed','cancelled')").run(now(), id);
  return Number(result.changes) > 0 ? getBackgroundTask(id, workspaceId) : undefined;
}
export function getBackgroundTaskStatus(id: string): BackgroundTask['status'] | undefined {
  const row = database.prepare('SELECT status FROM background_tasks WHERE id=?').get(id) as { status: BackgroundTask['status'] } | undefined;
  return row?.status;
}
export function listKnowledgeBases(workspaceId?: string): KnowledgeBase[] {
  const rows = workspaceId
    ? database.prepare('SELECT * FROM knowledge_bases WHERE workspace_id=? ORDER BY created_at').all(workspaceId)
    : database.prepare('SELECT * FROM knowledge_bases ORDER BY created_at').all();
  return (rows as Record<string, unknown>[]).map(mapKnowledgeBase);
}
export function getKnowledgeBase(id: string, workspaceId?: string): KnowledgeBase | undefined {
  const row = workspaceId
    ? database.prepare('SELECT * FROM knowledge_bases WHERE id=? AND workspace_id=?').get(id, workspaceId)
    : database.prepare('SELECT * FROM knowledge_bases WHERE id = ?').get(id);
  return row ? mapKnowledgeBase(row) : undefined;
}
export function createKnowledgeBase(name: string, description = '', rag?: KnowledgeBaseRagConfig, workspaceId = 'default', userId = 'local-user'): KnowledgeBase {
  const id = randomUUID(); const timestamp = now();
  const config = rag ?? DEFAULT_RAG;
  database.exec('BEGIN IMMEDIATE');
  try {
    database.prepare('INSERT INTO knowledge_bases VALUES(?,?,?,?,?,?,?,?)').run(id, workspaceId, userId, name, description, JSON.stringify(persistKnowledgeBaseCredentials(id, config)), timestamp, timestamp);
    const data = knowledgeBaseSyncData(id);
    if (data) appendSyncChangeInTransaction({ workspaceId, entityType: 'knowledge-base', entityId: id, operation: 'upsert', data, updatedAt: timestamp });
    database.exec('COMMIT');
  } catch (error) { database.exec('ROLLBACK'); throw new Error(`创建知识库并写入同步日志失败：${id}`, { cause: error }); }
  return getKnowledgeBase(id)!;
}
export function updateKnowledgeBase(id: string, values: { name?: string; description?: string; rag?: KnowledgeBaseRagConfig }, workspaceId?: string): KnowledgeBase | undefined {
  database.exec('BEGIN IMMEDIATE');
  try {
    const current = getKnowledgeBase(id, workspaceId);
    if (!current) { database.exec('COMMIT'); return undefined; }
    const rag = values.rag ?? current.rag;
    const timestamp = now();
    const result = database.prepare('UPDATE knowledge_bases SET name=?, description=?, rag_config_json=?, updated_at=? WHERE id=? AND workspace_id=?').run(values.name ?? current.name, values.description ?? current.description, JSON.stringify(persistKnowledgeBaseCredentials(id, rag)), timestamp, id, current.workspaceId);
    if (Number(result.changes) !== 1) { database.exec('COMMIT'); return undefined; }
    const data = knowledgeBaseSyncData(id);
    if (data) appendSyncChangeInTransaction({ workspaceId: current.workspaceId, entityType: 'knowledge-base', entityId: id, operation: 'upsert', data, updatedAt: timestamp });
    database.exec('COMMIT');
    return getKnowledgeBase(id, current.workspaceId);
  } catch (error) { database.exec('ROLLBACK'); throw new Error(`更新知识库并写入同步日志失败：${id}`, { cause: error }); }
}
export function deleteKnowledgeBase(id: string, workspaceId?: string): boolean {
  const statement = database.prepare('DELETE FROM knowledge_bases WHERE id=?');
  database.exec('BEGIN IMMEDIATE');
  try {
    const knowledgeBase = database.prepare('SELECT workspace_id FROM knowledge_bases WHERE id=?').get(id) as { workspace_id: string } | undefined;
    if (!knowledgeBase || (workspaceId && knowledgeBase.workspace_id !== workspaceId)) {
      database.exec('COMMIT');
      return false;
    }
    const timestamp = now();
    const linkedNotes = database.prepare('SELECT id FROM notes WHERE linked_knowledge_base_id=? AND workspace_id=?').all(id, knowledgeBase.workspace_id) as Array<{ id: string }>;
    for (const note of linkedNotes) {
      database.prepare('UPDATE notes SET linked_knowledge_base_id=NULL,updated_at=? WHERE id=? AND workspace_id=?').run(timestamp, note.id, knowledgeBase.workspace_id);
      const data = noteSyncData(note.id);
      if (data) appendSyncChangeInTransaction({ workspaceId: knowledgeBase.workspace_id, entityType: 'note', entityId: note.id, operation: 'upsert', data, updatedAt: timestamp });
    }
    const documentRows = database.prepare('SELECT id FROM documents WHERE knowledge_base_id=?').all(id) as Array<{ id: string }>;
    for (const document of documentRows) appendSyncChangeInTransaction({ workspaceId: knowledgeBase.workspace_id, entityType: 'document', entityId: document.id, operation: 'delete', updatedAt: timestamp });
    appendSyncChangeInTransaction({ workspaceId: knowledgeBase.workspace_id, entityType: 'knowledge-base', entityId: id, operation: 'delete', updatedAt: timestamp });
    database.prepare('DELETE FROM chunks_fts WHERE knowledge_base_id=?').run(id);
    const objects = database.prepare('SELECT id,provider_id,object_key FROM storage_objects WHERE knowledge_base_id=?').all(id) as Array<Record<string, unknown>>;
    const enqueue = database.prepare('INSERT INTO storage_cleanup_tasks(id,provider_id,object_key,next_attempt_at,created_at) VALUES(?,?,?,?,?)');
    for (const object of objects) {
      enqueue.run(randomUUID(), text(object, 'provider_id'), text(object, 'object_key'), timestamp, timestamp);
    }
    database.prepare('DELETE FROM storage_objects WHERE knowledge_base_id=?').run(id);
    const result = workspaceId
      ? database.prepare('DELETE FROM knowledge_bases WHERE id=? AND workspace_id=?').run(id, workspaceId)
      : statement.run(id);
    database.exec('COMMIT');
    const deleted = Number(result.changes) > 0;
    if (deleted) {
      deleteCredential(`knowledge-base.${id}.embedding`);
      deleteCredential(`knowledge-base.${id}.reranker`);
    }
    return deleted;
  } catch (error) { database.exec('ROLLBACK'); throw error; }
}
export function createDocument(input: { id?: string; storageObjectId?: string; knowledgeBaseId: string; title: string; sourceType: string; sourceUrl?: string; mimeType: string; content: string; parsedContent?: string; sizeBytes?: number; status?: string }): KnowledgeDocument {
  const id = input.id ?? randomUUID(); const timestamp = now();
  const knowledgeBase = database.prepare('SELECT workspace_id FROM knowledge_bases WHERE id=?').get(input.knowledgeBaseId) as { workspace_id: string } | undefined;
  if (!knowledgeBase) throw new Error(`创建文档时找不到所属知识库：${input.knowledgeBaseId}`);
  database.exec('BEGIN IMMEDIATE');
  try {
    database.prepare('INSERT INTO documents(id,workspace_id,knowledge_base_id,title,source_type,source_url,mime_type,raw_content,parsed_content,storage_object_id,size_bytes,chunk_count,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id, knowledgeBase.workspace_id, input.knowledgeBaseId, input.title, input.sourceType, input.sourceUrl ?? null, input.mimeType, input.storageObjectId || input.parsedContent ? '' : input.content, input.parsedContent ?? '', input.storageObjectId ?? null, input.sizeBytes ?? Buffer.byteLength(input.content), 0, input.status ?? 'processing', timestamp, timestamp);
    const data = documentSyncData(id);
    if (data) appendSyncChangeInTransaction({ workspaceId: knowledgeBase.workspace_id, entityType: 'document', entityId: id, operation: 'upsert', data, updatedAt: timestamp });
    database.exec('COMMIT');
  } catch (error) { database.exec('ROLLBACK'); throw new Error(`创建文档并写入同步日志失败：${id}`, { cause: error }); }
  return getDocument(id)!;
}
export function getDocument(id: string): KnowledgeDocument | undefined {
  const row = database.prepare('SELECT * FROM documents WHERE id=?').get(id); return row ? mapDocument(row) : undefined;
}
export function getDocumentContent(id: string): string | undefined {
  const row = database.prepare('SELECT raw_content,parsed_content FROM documents WHERE id=?').get(id) as { raw_content: string; parsed_content: string } | undefined;
  if (!row) return undefined;
  return row.parsed_content || row.raw_content;
}
export function getStorageProviders(): StorageProviderConfig[] {
  return (database.prepare('SELECT config_json,enabled,is_default FROM storage_providers ORDER BY created_at').all() as Array<{ config_json: string; enabled: number; is_default: number }>).map(row => hydrateStorageProvider(parseJson<StorageProviderConfig>(row.config_json, { id: '', name: '', kind: 'local', enabled: false, isDefault: false }), row.enabled === 1, row.is_default === 1));
}
export function getStorageProvider(id: string): StorageProviderConfig | undefined {
  const row = database.prepare('SELECT config_json,enabled,is_default FROM storage_providers WHERE id=?').get(id) as { config_json: string; enabled: number; is_default: number } | undefined;
  return row ? hydrateStorageProvider(parseJson<StorageProviderConfig>(row.config_json, { id, name: '', kind: 'local', enabled: false, isDefault: false }), row.enabled === 1, row.is_default === 1) : undefined;
}
export function getDefaultStorageProvider(): StorageProviderConfig | undefined {
  const row = database.prepare('SELECT config_json,enabled,is_default FROM storage_providers WHERE is_default=1 AND enabled=1 LIMIT 1').get() as { config_json: string; enabled: number; is_default: number } | undefined;
  return row ? hydrateStorageProvider(parseJson<StorageProviderConfig>(row.config_json, { id: '', name: '', kind: 'local', enabled: false, isDefault: false }), row.enabled === 1, row.is_default === 1) : undefined;
}
function hydrateStorageProvider(config: StorageProviderConfig, enabled: boolean, isDefault: boolean): StorageProviderConfig {
  return { ...config, accessKeyId: getCredential(`storage.${config.id}.accessKeyId`) ?? config.accessKeyId, secretAccessKey: getCredential(`storage.${config.id}.secretAccessKey`) ?? config.secretAccessKey, enabled, isDefault };
}
export function saveStorageProvider(config: StorageProviderConfig): StorageProviderConfig {
  const activeMigration = database.prepare("SELECT id FROM background_tasks WHERE type='storage-migration' AND status IN ('queued','running') AND (json_extract(payload_json,'$.sourceProviderId')=? OR json_extract(payload_json,'$.targetProviderId')=?) LIMIT 1").get(config.id, config.id);
  if (activeMigration && database.prepare('SELECT 1 FROM storage_providers WHERE id=?').get(config.id)) {
    throw new Error('存储驱动正在参与文件迁移，任务完成后才能修改配置');
  }
  const timestamp = now();
  setCredential(`storage.${config.id}.accessKeyId`, config.accessKeyId ?? '');
  setCredential(`storage.${config.id}.secretAccessKey`, config.secretAccessKey ?? '');
  const safeConfig = { ...config, accessKeyId: '', secretAccessKey: '' };
  database.exec('BEGIN');
  try {
    if (config.isDefault) {
      database.prepare('UPDATE storage_providers SET is_default=0').run();
      database.prepare("UPDATE storage_providers SET config_json=json_set(config_json, '$.isDefault', 0)").run();
    }
    database.prepare('INSERT INTO storage_providers(id,kind,config_json,enabled,is_default,created_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,config_json=excluded.config_json,enabled=excluded.enabled,is_default=excluded.is_default,updated_at=excluded.updated_at').run(config.id, config.kind, JSON.stringify(safeConfig), config.enabled ? 1 : 0, config.isDefault ? 1 : 0, timestamp, timestamp);
    database.exec('COMMIT');
    return config;
  } catch (error) { database.exec('ROLLBACK'); throw error; }
}
export function setDefaultStorageProvider(id: string): StorageProviderConfig | undefined {
  const config = getStorageProvider(id);
  if (!config || !config.enabled) return undefined;
  database.exec('BEGIN');
  try {
    database.prepare('UPDATE storage_providers SET is_default=0').run();
    const updated = { ...config, isDefault: true, accessKeyId: '', secretAccessKey: '' };
    database.prepare('UPDATE storage_providers SET config_json=?,is_default=1,updated_at=? WHERE id=?').run(JSON.stringify(updated), now(), id);
    database.exec('COMMIT');
    return updated;
  } catch (error) { database.exec('ROLLBACK'); throw error; }
}
export function deleteStorageProvider(id: string): boolean {
  const activeMigration = database.prepare("SELECT id FROM background_tasks WHERE type='storage-migration' AND status IN ('queued','running') AND (json_extract(payload_json,'$.sourceProviderId')=? OR json_extract(payload_json,'$.targetProviderId')=?) LIMIT 1").get(id, id);
  if (activeMigration) throw new Error('存储驱动正在参与文件迁移，任务完成后才能移除');
  const references = database.prepare('SELECT COUNT(*) AS count FROM storage_objects WHERE provider_id=?').get(id) as { count: number };
  const pendingCleanups = database.prepare('SELECT COUNT(*) AS count FROM storage_cleanup_tasks WHERE provider_id=?').get(id) as { count: number };
  if (Number(references.count) > 0 || Number(pendingCleanups.count) > 0) throw new Error('此存储仍有关联文档或待清理文件，完成迁移和清理后才能移除');
  const deleted = Number(database.prepare('DELETE FROM storage_providers WHERE id=? AND is_default=0').run(id).changes) > 0;
  if (deleted) { deleteCredential(`storage.${id}.accessKeyId`); deleteCredential(`storage.${id}.secretAccessKey`); }
  return deleted;
}
export function createStorageObject(input: StorageObjectRecord): void {
  const timestamp = now();
  database.prepare('INSERT INTO storage_objects(id,document_id,knowledge_base_id,provider_id,object_key,size_bytes,content_type,checksum,status,last_error,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(input.id, input.documentId, input.knowledgeBaseId, input.providerId, input.objectKey, input.sizeBytes, input.contentType, input.checksum, input.status, input.lastError ?? null, timestamp, timestamp);
}
export function getStorageObject(documentId: string): StorageObjectRecord | undefined {
  const row = database.prepare('SELECT * FROM storage_objects WHERE document_id=?').get(documentId) as Record<string, unknown> | undefined;
  return row ? { id: text(row, 'id'), documentId: text(row, 'document_id'), knowledgeBaseId: text(row, 'knowledge_base_id'), providerId: text(row, 'provider_id'), objectKey: text(row, 'object_key'), sizeBytes: number(row, 'size_bytes'), contentType: text(row, 'content_type'), checksum: text(row, 'checksum'), status: text(row, 'status') as StorageObjectRecord['status'], ...(nullableText(row, 'last_error') ? { lastError: text(row, 'last_error') } : {}) } : undefined;
}
export function listStorageObjects(knowledgeBaseId: string): StorageObjectRecord[] {
  return (database.prepare('SELECT * FROM storage_objects WHERE knowledge_base_id=?').all(knowledgeBaseId) as Record<string, unknown>[]).map(row => ({ id: text(row, 'id'), documentId: text(row, 'document_id'), knowledgeBaseId: text(row, 'knowledge_base_id'), providerId: text(row, 'provider_id'), objectKey: text(row, 'object_key'), sizeBytes: number(row, 'size_bytes'), contentType: text(row, 'content_type'), checksum: text(row, 'checksum'), status: text(row, 'status') as StorageObjectRecord['status'], ...(nullableText(row, 'last_error') ? { lastError: text(row, 'last_error') } : {}) }));
}
export function listStorageObjectsByProvider(providerId: string): StorageObjectRecord[] {
  return (database.prepare('SELECT * FROM storage_objects WHERE provider_id=? ORDER BY created_at').all(providerId) as Record<string, unknown>[]).map(row => ({ id: text(row, 'id'), documentId: text(row, 'document_id'), knowledgeBaseId: text(row, 'knowledge_base_id'), providerId: text(row, 'provider_id'), objectKey: text(row, 'object_key'), sizeBytes: number(row, 'size_bytes'), contentType: text(row, 'content_type'), checksum: text(row, 'checksum'), status: text(row, 'status') as StorageObjectRecord['status'], ...(nullableText(row, 'last_error') ? { lastError: text(row, 'last_error') } : {}) }));
}
export function listPendingStorageObjects(): StorageObjectRecord[] {
  return (database.prepare("SELECT * FROM storage_objects WHERE status IN ('pending','error') ORDER BY created_at").all() as Record<string, unknown>[]).map(row => ({ id: text(row, 'id'), documentId: text(row, 'document_id'), knowledgeBaseId: text(row, 'knowledge_base_id'), providerId: text(row, 'provider_id'), objectKey: text(row, 'object_key'), sizeBytes: number(row, 'size_bytes'), contentType: text(row, 'content_type'), checksum: text(row, 'checksum'), status: text(row, 'status') as StorageObjectRecord['status'], ...(nullableText(row, 'last_error') ? { lastError: text(row, 'last_error') } : {}) }));
}
export function updateStorageObject(id: string, values: { sizeBytes?: number; contentType?: string; checksum?: string; status: StorageObjectRecord['status']; lastError?: string | null }): void {
  const row = database.prepare('SELECT size_bytes,content_type,checksum FROM storage_objects WHERE id=?').get(id) as Record<string, unknown> | undefined;
  if (!row) throw new Error(`存储对象记录不存在：${id}`);
  database.prepare('UPDATE storage_objects SET size_bytes=?,content_type=?,checksum=?,status=?,last_error=?,updated_at=? WHERE id=?').run(values.sizeBytes ?? number(row, 'size_bytes'), values.contentType ?? text(row, 'content_type'), values.checksum ?? text(row, 'checksum'), values.status, values.lastError ?? null, now(), id);
}
/** 新对象通过校验后，再原子切换引用并将旧对象加入可重试清理队列。 */
export function switchStorageObjectProvider(id: string, values: { providerId: string; objectKey: string; sizeBytes: number; contentType: string; checksum: string }): void {
  database.exec('BEGIN IMMEDIATE');
  try {
    const current = database.prepare('SELECT provider_id,object_key,document_id FROM storage_objects WHERE id=?').get(id) as Record<string, unknown> | undefined;
    if (!current) throw new Error(`存储对象记录不存在：${id}`);
    const previousProviderId = text(current, 'provider_id');
    const previousObjectKey = text(current, 'object_key');
    const timestamp = now();
    database.prepare("UPDATE storage_objects SET provider_id=?,object_key=?,size_bytes=?,content_type=?,checksum=?,status='ready',last_error=NULL,updated_at=? WHERE id=?")
      .run(values.providerId, values.objectKey, values.sizeBytes, values.contentType, values.checksum, timestamp, id);
    const documentId = text(current, 'document_id');
    database.prepare('UPDATE documents SET updated_at=? WHERE id=?').run(timestamp, documentId);
    const document = database.prepare('SELECT workspace_id FROM documents WHERE id=?').get(documentId) as { workspace_id: string } | undefined;
    const data = documentSyncData(documentId);
    if (document && data) appendSyncChangeInTransaction({ workspaceId: document.workspace_id, entityType: 'document', entityId: documentId, operation: 'upsert', data, updatedAt: timestamp });
    if (previousProviderId !== values.providerId || previousObjectKey !== values.objectKey) {
      database.prepare('INSERT INTO storage_cleanup_tasks(id,provider_id,object_key,next_attempt_at,created_at) VALUES(?,?,?,?,?)')
        .run(randomUUID(), previousProviderId, previousObjectKey, now(), now());
    }
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}
export function attachStorageObjectToDocument(documentId: string, objectId: string, options: { recordSyncChange?: boolean } = {}): void {
  database.exec('BEGIN IMMEDIATE');
  try {
    const timestamp = now();
    const result = database.prepare("UPDATE documents SET storage_object_id=?,raw_content='',status=CASE WHEN status='ready' THEN status ELSE 'processing' END,error_message=CASE WHEN status='ready' THEN error_message ELSE NULL END,updated_at=? WHERE id=? AND status IN ('processing','error','ready')").run(objectId, timestamp, documentId);
    if (Number(result.changes) !== 1) throw new Error(`文档无法关联存储对象：${documentId}`);
    database.prepare("UPDATE storage_objects SET status='ready',last_error=NULL,updated_at=? WHERE id=?").run(timestamp, objectId);
    const document = database.prepare('SELECT workspace_id FROM documents WHERE id=?').get(documentId) as { workspace_id: string } | undefined;
    const data = options.recordSyncChange === false ? undefined : documentSyncData(documentId);
    if (document && data) appendSyncChangeInTransaction({ workspaceId: document.workspace_id, entityType: 'document', entityId: documentId, operation: 'upsert', data, updatedAt: timestamp });
    database.exec('COMMIT');
  } catch (error) { database.exec('ROLLBACK'); throw error; }
}
export function enqueueStorageCleanup(providerId: string, objectKey: string): void {
  database.prepare('INSERT INTO storage_cleanup_tasks(id,provider_id,object_key,next_attempt_at,created_at) VALUES(?,?,?,?,?)').run(randomUUID(), providerId, objectKey, now(), now());
}
export function listStorageCleanupTasks(limit = 100): Array<{ id: string; providerId: string; objectKey: string; attempts: number }> {
  return (database.prepare('SELECT id,provider_id,object_key,attempts FROM storage_cleanup_tasks WHERE next_attempt_at<=? ORDER BY created_at LIMIT ?').all(now(), limit) as Record<string, unknown>[]).map(row => ({ id: text(row, 'id'), providerId: text(row, 'provider_id'), objectKey: text(row, 'object_key'), attempts: number(row, 'attempts') }));
}
export function completeStorageCleanupTask(id: string): void { database.prepare('DELETE FROM storage_cleanup_tasks WHERE id=?').run(id); }
export function hasStorageCleanupTasks(): boolean {
  const result = database.prepare('SELECT 1 FROM storage_cleanup_tasks LIMIT 1').get();
  return Boolean(result);
}
export function hasStorageObjectReference(providerId: string, objectKey: string): boolean {
  return Boolean(database.prepare('SELECT 1 FROM storage_objects WHERE provider_id=? AND object_key=? LIMIT 1').get(providerId, objectKey));
}
export function failStorageCleanupTask(id: string, attempts: number, error: string): void {
  const delayMs = Math.min(60 * 60 * 1000, 1000 * 2 ** Math.min(attempts, 12));
  database.prepare('UPDATE storage_cleanup_tasks SET attempts=?,last_error=?,next_attempt_at=? WHERE id=?').run(attempts + 1, error.slice(0, 1000), new Date(Date.now() + delayMs).toISOString(), id);
}
export function deleteStorageObject(id: string): void {
  database.prepare('DELETE FROM storage_objects WHERE id=?').run(id);
}
export function listDocuments(knowledgeBaseId: string): KnowledgeDocument[] {
  return (database.prepare('SELECT * FROM documents WHERE knowledge_base_id=? ORDER BY created_at DESC').all(knowledgeBaseId) as Record<string, unknown>[]).map(mapDocument);
}
/** 服务端按标题搜索并分页读取资料元数据，避免客户端一次载入整个知识库。 */
export function listDocumentsPage(knowledgeBaseId: string, input: { offset: number; limit: number; query?: string }): import('../shared/contracts.ts').KnowledgeDocumentPage {
  const offset = Math.max(0, Math.trunc(input.offset));
  const limit = Math.max(1, Math.min(100, Math.trunc(input.limit)));
  const query = input.query?.trim() ?? '';
  const likeQuery = `%${query.replace(/[\\%_]/gu, character => `\\${character}`)}%`;
  const totalCountRow = database.prepare('SELECT COUNT(*) AS count FROM documents WHERE knowledge_base_id=?').get(knowledgeBaseId) as { count: number };
  const matchingCountRow = query
    ? database.prepare("SELECT COUNT(*) AS count FROM documents WHERE knowledge_base_id=? AND title LIKE ? ESCAPE '\\'").get(knowledgeBaseId, likeQuery) as { count: number }
    : totalCountRow;
  const rows = query
    ? database.prepare("SELECT * FROM documents WHERE knowledge_base_id=? AND title LIKE ? ESCAPE '\\' ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?").all(knowledgeBaseId, likeQuery, limit, offset)
    : database.prepare('SELECT * FROM documents WHERE knowledge_base_id=? ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?').all(knowledgeBaseId, limit, offset);
  return { items: (rows as Record<string, unknown>[]).map(mapDocument), total: Number(matchingCountRow.count), totalCount: Number(totalCountRow.count), offset, limit };
}
export function listProcessingDocuments(): KnowledgeDocument[] {
  return (database.prepare("SELECT * FROM documents WHERE status='processing' ORDER BY created_at").all() as Record<string, unknown>[]).map(mapDocument);
}
export function updateDocument(id: string, values: { status?: string; errorMessage?: string | null; chunkCount?: number; embeddingModel?: string; embeddingDimensions?: number; parserVersion?: string; chunkerVersion?: string }): void {
  const current = database.prepare('SELECT status, error_message, chunk_count, embedding_model, embedding_dimensions, parser_version, chunker_version FROM documents WHERE id=?').get(id) as Record<string, unknown> | undefined; if (!current) return;
  database.prepare('UPDATE documents SET status=?,error_message=?,chunk_count=?,embedding_model=?,embedding_dimensions=?,parser_version=?,chunker_version=?,updated_at=? WHERE id=?').run(values.status ?? text(current, 'status'), values.errorMessage === undefined ? nullableText(current, 'error_message') ?? null : values.errorMessage, values.chunkCount ?? number(current, 'chunk_count'), values.embeddingModel ?? nullableText(current, 'embedding_model') ?? null, values.embeddingDimensions ?? (current.embedding_dimensions == null ? null : number(current, 'embedding_dimensions')), values.parserVersion ?? nullableText(current, 'parser_version') ?? null, values.chunkerVersion ?? nullableText(current, 'chunker_version') ?? null, now(), id);
}
export function deleteDocument(id: string): boolean {
  database.exec('BEGIN IMMEDIATE');
  try {
    const document = database.prepare('SELECT workspace_id FROM documents WHERE id=?').get(id) as { workspace_id: string } | undefined;
    if (!document) { database.exec('COMMIT'); return false; }
    appendSyncChangeInTransaction({ workspaceId: document.workspace_id, entityType: 'document', entityId: id, operation: 'delete' });
    database.prepare('DELETE FROM chunks_fts WHERE chunk_id IN (SELECT id FROM document_chunks WHERE document_id=?)').run(id);
    const object = database.prepare('SELECT id,provider_id,object_key FROM storage_objects WHERE document_id=?').get(id) as Record<string, unknown> | undefined;
    if (object) {
      const timestamp = now();
      database.prepare('INSERT INTO storage_cleanup_tasks(id,provider_id,object_key,next_attempt_at,created_at) VALUES(?,?,?,?,?)').run(randomUUID(), text(object, 'provider_id'), text(object, 'object_key'), timestamp, timestamp);
      database.prepare('DELETE FROM storage_objects WHERE id=?').run(text(object, 'id'));
    }
    const result = database.prepare('DELETE FROM documents WHERE id=?').run(id);
    database.exec('COMMIT');
    return Number(result.changes) > 0;
  }
  catch (error) { database.exec('ROLLBACK'); throw error; }
}
export function listChunks(documentId: string): DocumentChunk[] {
  return (database.prepare('SELECT * FROM document_chunks WHERE document_id=? ORDER BY chunk_index').all(documentId) as Record<string, unknown>[]).map(mapChunk);
}
export function deleteDocumentChunks(documentId: string): void {
  database.exec('BEGIN');
  try {
    database.prepare('DELETE FROM chunks_fts WHERE chunk_id IN (SELECT id FROM document_chunks WHERE document_id=?)').run(documentId);
    database.prepare('DELETE FROM document_chunks WHERE document_id=?').run(documentId);
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}
export function listKnowledgeBaseChunks(knowledgeBaseId: string): Array<DocumentChunk & { documentTitle: string }> {
  return (database.prepare('SELECT c.*,d.title AS document_title FROM document_chunks c JOIN documents d ON d.id=c.document_id WHERE c.knowledge_base_id=? ORDER BY c.document_id,c.chunk_index').all(knowledgeBaseId) as Record<string, unknown>[]).map(row => ({ ...mapChunk(row), documentTitle: text(row, 'document_title') }));
}
export function clearKnowledgeBaseChunks(knowledgeBaseId: string): void {
  database.exec('BEGIN');
  try { database.prepare('DELETE FROM chunks_fts WHERE knowledge_base_id=?').run(knowledgeBaseId); database.prepare('DELETE FROM document_chunks WHERE knowledge_base_id=?').run(knowledgeBaseId); database.prepare("UPDATE documents SET chunk_count=0,status='processing',error_message=NULL,updated_at=? WHERE knowledge_base_id=?").run(now(), knowledgeBaseId); database.exec('COMMIT'); }
  catch (error) { database.exec('ROLLBACK'); throw error; }
}
export function saveChunks(documentId: string, knowledgeBaseId: string, chunks: string[]): DocumentChunk[] {
  const timestamp = now(); const insert = database.prepare('INSERT INTO document_chunks(id,document_id,knowledge_base_id,chunk_index,content,token_estimate,created_at) VALUES(?,?,?,?,?,?,?)'); const fts = database.prepare('INSERT INTO chunks_fts(chunk_id,knowledge_base_id,content) VALUES(?,?,?)');
  const saved: DocumentChunk[] = [];
  database.exec('BEGIN');
  try { chunks.forEach((content, chunkIndex) => { const id = randomUUID(); const tokenEstimate = Math.ceil(content.length / 2); insert.run(id, documentId, knowledgeBaseId, chunkIndex, content, tokenEstimate, timestamp); fts.run(id, knowledgeBaseId, content); saved.push({ id, documentId, knowledgeBaseId, chunkIndex, content, tokenEstimate, enabled: true, createdAt: timestamp }); }); database.exec('COMMIT'); return saved; }
  catch (error) { database.exec('ROLLBACK'); throw error; }
}
/** 单文档向量生成完成后再原子替换旧切片，模型请求失败不会破坏现有检索结果。 */
export function replaceDocumentIndex(input: { documentId: string; knowledgeBaseId: string; chunks: string[]; vectors: number[][]; embeddingKey: string; embeddingModel: string; dimensions: number; parserVersion?: string; chunkerVersion: string; enabledChunks?: boolean[] }): void {
  if (input.chunks.length !== input.vectors.length) throw new Error(`文档索引数据长度不一致：${input.documentId}`);
  database.exec('BEGIN IMMEDIATE');
  try {
    database.prepare('DELETE FROM chunks_fts WHERE chunk_id IN (SELECT id FROM document_chunks WHERE document_id=?)').run(input.documentId);
    database.prepare('DELETE FROM document_chunks WHERE document_id=?').run(input.documentId);
    const timestamp = now();
    const insertChunk = database.prepare('INSERT INTO document_chunks(id,document_id,knowledge_base_id,chunk_index,content,token_estimate,enabled,created_at) VALUES(?,?,?,?,?,?,?,?)');
    const insertFts = database.prepare('INSERT INTO chunks_fts(chunk_id,knowledge_base_id,content) VALUES(?,?,?)');
    const insertEmbedding = database.prepare('INSERT INTO chunk_embeddings VALUES(?,?,?,?,?,?,?)');
    input.chunks.forEach((content, chunkIndex) => {
      const vector = input.vectors[chunkIndex];
      if (!vector || vector.length !== input.dimensions) throw new Error(`文档向量维度不一致：${input.documentId}，切片 ${chunkIndex + 1}`);
      const chunkId = randomUUID();
      insertChunk.run(chunkId, input.documentId, input.knowledgeBaseId, chunkIndex, content, Math.ceil(content.length / 2), input.enabledChunks?.[chunkIndex] === false ? 0 : 1, timestamp);
      insertFts.run(chunkId, input.knowledgeBaseId, content);
      insertEmbedding.run(chunkId, input.documentId, input.knowledgeBaseId, input.embeddingKey, input.dimensions, Buffer.from(new Float32Array(vector).buffer), timestamp);
    });
    database.prepare("UPDATE documents SET chunk_count=?,status='ready',error_message=NULL,embedding_model=?,embedding_dimensions=?,parser_version=COALESCE(?,parser_version),chunker_version=?,updated_at=? WHERE id=? AND knowledge_base_id=?").run(input.chunks.length, input.embeddingModel, input.dimensions, input.parserVersion ?? null, input.chunkerVersion, timestamp, input.documentId, input.knowledgeBaseId);
    database.exec('COMMIT');
  } catch (error) { database.exec('ROLLBACK'); throw error; }
}
export function saveEmbedding(chunkId: string, documentId: string, knowledgeBaseId: string, embeddingKey: string, vector: Float32Array): void {
  database.prepare('INSERT INTO chunk_embeddings VALUES(?,?,?,?,?,?,?) ON CONFLICT(chunk_id) DO UPDATE SET document_id=excluded.document_id,knowledge_base_id=excluded.knowledge_base_id,embedding_key=excluded.embedding_key,dimensions=excluded.dimensions,vector_blob=excluded.vector_blob,created_at=excluded.created_at').run(chunkId, documentId, knowledgeBaseId, embeddingKey, vector.length, Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength), now());
}
/** 在事务中切换已构建完毕的索引，失败时保留旧索引供检索使用。 */
export function replaceKnowledgeBaseIndex(knowledgeBaseId: string, entries: Array<{ documentId: string; chunks: string[]; vectors: number[][]; embeddingKey: string; embeddingModel: string; dimensions: number; chunkerVersion: string }>): void {
  database.exec('BEGIN IMMEDIATE');
  try {
    database.prepare('DELETE FROM chunks_fts WHERE knowledge_base_id=?').run(knowledgeBaseId);
    database.prepare('DELETE FROM document_chunks WHERE knowledge_base_id=?').run(knowledgeBaseId);
    const insertChunk = database.prepare('INSERT INTO document_chunks(id,document_id,knowledge_base_id,chunk_index,content,token_estimate,created_at) VALUES(?,?,?,?,?,?,?)');
    const insertFts = database.prepare('INSERT INTO chunks_fts(chunk_id,knowledge_base_id,content) VALUES(?,?,?)');
    const insertEmbedding = database.prepare('INSERT INTO chunk_embeddings VALUES(?,?,?,?,?,?,?)');
    const updateDocument = database.prepare("UPDATE documents SET chunk_count=?,status='ready',error_message=NULL,embedding_model=?,embedding_dimensions=?,chunker_version=?,updated_at=? WHERE id=? AND knowledge_base_id=?");
    const timestamp = now();
    for (const entry of entries) {
      if (entry.chunks.length !== entry.vectors.length) throw new Error(`文档索引数据长度不一致：${entry.documentId}`);
      entry.chunks.forEach((content, chunkIndex) => {
        const chunkId = randomUUID(); const vector = entry.vectors[chunkIndex];
        if (!vector || vector.length !== entry.dimensions) throw new Error(`文档向量维度不一致：${entry.documentId}，切片 ${chunkIndex + 1}`);
        const tokenEstimate = Math.ceil(content.length / 2);
        insertChunk.run(chunkId, entry.documentId, knowledgeBaseId, chunkIndex, content, tokenEstimate, timestamp);
        insertFts.run(chunkId, knowledgeBaseId, content);
        insertEmbedding.run(chunkId, entry.documentId, knowledgeBaseId, entry.embeddingKey, entry.dimensions, Buffer.from(new Float32Array(vector).buffer), timestamp);
      });
      updateDocument.run(entry.chunks.length, entry.embeddingModel, entry.dimensions, entry.chunkerVersion, timestamp, entry.documentId, knowledgeBaseId);
    }
    database.prepare("UPDATE documents SET chunk_count=0,status='ready',error_message=NULL,updated_at=? WHERE knowledge_base_id=? AND id NOT IN (SELECT document_id FROM document_chunks WHERE knowledge_base_id=?)").run(timestamp, knowledgeBaseId, knowledgeBaseId);
    database.exec('COMMIT');
  } catch (error) { database.exec('ROLLBACK'); throw error; }
}
export interface StoredEmbedding { chunkId: string; embeddingKey: string; dimensions: number; vector: Float32Array; }
export function listEmbeddings(knowledgeBaseId: string, embeddingKey: string): StoredEmbedding[] {
  return (database.prepare('SELECT chunk_id,embedding_key,dimensions,vector_blob FROM chunk_embeddings WHERE knowledge_base_id=? AND embedding_key=?').all(knowledgeBaseId, embeddingKey) as Record<string, unknown>[]).map(row => {
    const blob = row.vector_blob as Uint8Array; const copy = new Uint8Array(blob.byteLength); copy.set(blob);
    return { chunkId: text(row, 'chunk_id'), embeddingKey: text(row, 'embedding_key'), dimensions: number(row, 'dimensions'), vector: new Float32Array(copy.buffer) };
  });
}
export function searchChunksFts(knowledgeBaseId: string, query: string, limit: number): Array<{ chunkId: string; score: number }> {
  try { return (database.prepare('SELECT chunk_id, bm25(chunks_fts) AS rank FROM chunks_fts WHERE chunks_fts MATCH ? AND knowledge_base_id=? ORDER BY rank LIMIT ?').all(query, knowledgeBaseId, limit) as Record<string, unknown>[]).map(row => ({ chunkId: text(row, 'chunk_id'), score: 1 / (1 + Math.max(0, number(row, 'rank'))) })); }
  catch { return []; }
}
export function listThreads(workspaceId?: string): ChatThreadSummary[] {
  const rows = workspaceId
    ? database.prepare('SELECT t.*, (SELECT COUNT(*) FROM messages m WHERE m.thread_id=t.id) AS message_count FROM threads t WHERE t.workspace_id=? ORDER BY t.updated_at DESC,t.id DESC').all(workspaceId)
    : database.prepare('SELECT t.*, (SELECT COUNT(*) FROM messages m WHERE m.thread_id=t.id) AS message_count FROM threads t ORDER BY t.updated_at DESC,t.id DESC').all();
  return (rows as Record<string, unknown>[]).map(mapThread);
}
/** 分页读取会话摘要，并在单次查询中取消息数，避免搜索与侧栏列表产生逐行查询。 */
export function listThreadSummariesPage(workspaceId: string, input: { offset: number; limit: number; query?: string }): ChatThreadSummaryPage {
  const offset = Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Math.trunc(input.offset)));
  const limit = Math.max(1, Math.min(100, Math.trunc(input.limit)));
  const query = input.query?.trim() ?? '';
  const escapedQuery = `%${query.replace(/[\\%_]/gu, character => `\\${character}`)}%`;
  const count = query
    ? database.prepare("SELECT COUNT(*) AS count FROM threads WHERE workspace_id=? AND title LIKE ? ESCAPE '\\'").get(workspaceId, escapedQuery) as { count: number }
    : database.prepare('SELECT COUNT(*) AS count FROM threads WHERE workspace_id=?').get(workspaceId) as { count: number };
  const rows = query
    ? database.prepare("SELECT t.*, (SELECT COUNT(*) FROM messages m WHERE m.thread_id=t.id) AS message_count FROM threads t WHERE t.workspace_id=? AND t.title LIKE ? ESCAPE '\\' ORDER BY t.updated_at DESC,t.id DESC LIMIT ? OFFSET ?").all(workspaceId, escapedQuery, limit, offset)
    : database.prepare('SELECT t.*, (SELECT COUNT(*) FROM messages m WHERE m.thread_id=t.id) AS message_count FROM threads t WHERE t.workspace_id=? ORDER BY t.updated_at DESC,t.id DESC LIMIT ? OFFSET ?').all(workspaceId, limit, offset);
  return { items: (rows as Record<string, unknown>[]).map(mapThread), total: Number(count.count), offset, limit };
}
export function getThread(id: string, workspaceId?: string): ChatThreadDetail | undefined {
  const row = (workspaceId ? database.prepare('SELECT * FROM threads WHERE id=? AND workspace_id=?').get(id, workspaceId) : database.prepare('SELECT * FROM threads WHERE id=?').get(id)) as Record<string, unknown> | undefined;
  if (!row) return undefined;
  const messages = (database.prepare('SELECT * FROM messages WHERE thread_id=? ORDER BY created_at').all(id) as Record<string, unknown>[]).map(mapMessage);
  return { ...mapThread(row), messages };
}
export function deleteThread(id: string, workspaceId?: string): boolean {
  database.exec('BEGIN IMMEDIATE');
  try {
    const thread = database.prepare('SELECT workspace_id FROM threads WHERE id=?').get(id) as { workspace_id: string } | undefined;
    if (!thread || (workspaceId && thread.workspace_id !== workspaceId)) { database.exec('COMMIT'); return false; }
    const messages = database.prepare('SELECT id FROM messages WHERE thread_id=?').all(id) as Array<{ id: string }>;
    for (const message of messages) appendSyncChangeInTransaction({ workspaceId: thread.workspace_id, entityType: 'message', entityId: message.id, operation: 'delete' });
    const result = workspaceId
      ? database.prepare('DELETE FROM threads WHERE id=? AND workspace_id=?').run(id, workspaceId)
      : database.prepare('DELETE FROM threads WHERE id=?').run(id);
    if (Number(result.changes) === 0) {
      database.exec('ROLLBACK');
      return false;
    }
    appendSyncChangeInTransaction({ workspaceId: thread.workspace_id, entityType: 'thread', entityId: id, operation: 'delete' });
    database.prepare("UPDATE harness_runs SET retry_context_json='null',checkpoint_json=NULL,updated_at=? WHERE thread_id=? AND (? IS NULL OR workspace_id=?)").run(now(), id, workspaceId ?? null, workspaceId ?? null);
    database.exec('COMMIT');
    return true;
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}
export function saveChatTurn(input: { threadId: string; title: string; knowledgeBaseId?: string | null; model: string; userContent: string; userAttachments: string[]; assistantContent: string; reasoning: string; citations: CitationItem[]; citationValidation?: CitationValidation; harnessRunId: string; workspaceId?: string; userId?: string }): ChatThreadDetail {
  const timestamp = now();
  const workspaceId = input.workspaceId ?? 'default';
  const userId = input.userId ?? 'local-user';
  database.exec('BEGIN');
  try {
    const existingThread = database.prepare('SELECT workspace_id FROM threads WHERE id=?').get(input.threadId) as { workspace_id: string } | undefined;
    if (existingThread && existingThread.workspace_id !== workspaceId) throw new Error(`会话不属于当前工作区：${input.threadId}`);
    database.prepare('INSERT INTO threads(id,workspace_id,created_by,title,knowledge_base_id,model,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,knowledge_base_id=excluded.knowledge_base_id,model=excluded.model,updated_at=excluded.updated_at WHERE threads.workspace_id=excluded.workspace_id').run(input.threadId, workspaceId, userId, input.title, input.knowledgeBaseId ?? null, input.model, timestamp, timestamp);
    const add = database.prepare('INSERT INTO messages(id,thread_id,role,content,reasoning,citations_json,citation_validation_json,knowledge_base_id,knowledge_base_name,model,attachments_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)');
    const userMessageId = randomUUID();
    add.run(userMessageId, input.threadId, 'user', input.userContent, null, null, null, input.knowledgeBaseId ?? null, null, input.model, JSON.stringify(input.userAttachments), timestamp);
    const kb = input.knowledgeBaseId ? getKnowledgeBase(input.knowledgeBaseId, workspaceId) : undefined;
    const assistantMessageId = randomUUID();
    add.run(assistantMessageId, input.threadId, 'assistant', input.assistantContent, input.reasoning || null, JSON.stringify(input.citations), input.citationValidation ? JSON.stringify(input.citationValidation) : null, input.knowledgeBaseId ?? null, kb?.name ?? null, input.model, '[]', new Date(Date.now() + 1).toISOString());
    const harnessResult = database.prepare("UPDATE harness_runs SET checkpoint_json=NULL,retry_context_json='{}',current_step='回复已保存',updated_at=? WHERE id=? AND workspace_id=? AND status='running'").run(timestamp, input.harnessRunId, workspaceId);
    if (Number(harnessResult.changes) !== 1) throw new Error(`Harness 运行状态不允许保存会话结果：${input.harnessRunId}`);
    const threadData = threadSyncData(input.threadId);
    const userMessageData = messageSyncData(userMessageId);
    const assistantMessageData = messageSyncData(assistantMessageId);
    if (threadData) appendSyncChangeInTransaction({ workspaceId, entityType: 'thread', entityId: input.threadId, operation: 'upsert', data: threadData, updatedAt: timestamp });
    if (userMessageData) appendSyncChangeInTransaction({ workspaceId, entityType: 'message', entityId: userMessageId, operation: 'upsert', data: userMessageData, updatedAt: timestamp });
    if (assistantMessageData) appendSyncChangeInTransaction({ workspaceId, entityType: 'message', entityId: assistantMessageId, operation: 'upsert', data: assistantMessageData, updatedAt: timestamp });
    database.exec('COMMIT');
  } catch (error) { database.exec('ROLLBACK'); throw error; }
  const thread = getThread(input.threadId, workspaceId);
  if (!thread) throw new Error(`会话保存后无法读取：${input.threadId}`);
  return thread;
}
export function listNotes(workspaceId?: string): NoteItem[] {
  const rows = workspaceId ? database.prepare('SELECT * FROM notes WHERE workspace_id=? ORDER BY updated_at DESC').all(workspaceId) : database.prepare('SELECT * FROM notes ORDER BY updated_at DESC').all();
  return (rows as Record<string, unknown>[]).map(mapNote);
}
/** 按标题或正文搜索笔记摘要，避免列表接口传输全部正文。 */
export function listNoteSummariesPage(workspaceId: string, input: { offset: number; limit: number; query?: string }): import('../shared/contracts.ts').NoteSummaryPage {
  const offset = Math.max(0, Math.trunc(input.offset));
  const limit = Math.max(1, Math.min(100, Math.trunc(input.limit)));
  const query = input.query?.trim() ?? '';
  const likeQuery = `%${query.replace(/[\\%_]/gu, character => `\\${character}`)}%`;
  const count = query
    ? database.prepare("SELECT COUNT(*) AS count FROM notes WHERE workspace_id=? AND (title LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\')").get(workspaceId, likeQuery, likeQuery) as { count: number }
    : database.prepare('SELECT COUNT(*) AS count FROM notes WHERE workspace_id=?').get(workspaceId) as { count: number };
  const rows = query
    ? database.prepare("SELECT id,workspace_id,title,substr(content,1,280) AS content_preview,source_thread_id,linked_knowledge_base_id,created_at,updated_at FROM notes WHERE workspace_id=? AND (title LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\') ORDER BY updated_at DESC,id DESC LIMIT ? OFFSET ?").all(workspaceId, likeQuery, likeQuery, limit, offset)
    : database.prepare('SELECT id,workspace_id,title,substr(content,1,280) AS content_preview,source_thread_id,linked_knowledge_base_id,created_at,updated_at FROM notes WHERE workspace_id=? ORDER BY updated_at DESC,id DESC LIMIT ? OFFSET ?').all(workspaceId, limit, offset);
  return {
    items: (rows as Record<string, unknown>[]).map(row => ({
      id: text(row, 'id'), workspaceId: text(row, 'workspace_id'), title: text(row, 'title'), contentPreview: text(row, 'content_preview'),
      sourceThreadId: nullableText(row, 'source_thread_id') ?? null, linkedKnowledgeBaseId: nullableText(row, 'linked_knowledge_base_id') ?? null,
      createdAt: text(row, 'created_at'), updatedAt: text(row, 'updated_at'),
    })),
    total: Number(count.count), offset, limit,
  };
}
export function getNote(id: string, workspaceId?: string): NoteItem | undefined {
  const row = (workspaceId ? database.prepare('SELECT * FROM notes WHERE id=? AND workspace_id=?').get(id, workspaceId) : database.prepare('SELECT * FROM notes WHERE id=?').get(id)) as Record<string, unknown> | undefined;
  return row ? mapNote(row) : undefined;
}
export function createNote(title: string, content: string, sourceThreadId?: string | null, workspaceId = 'default', userId = 'local-user'): NoteItem {
  const id = randomUUID(); const timestamp = now();
  database.exec('BEGIN IMMEDIATE');
  try {
    database.prepare('INSERT INTO notes VALUES(?,?,?,?,?,?,?,?,?)').run(id, workspaceId, userId, title, content, sourceThreadId ?? null, null, timestamp, timestamp);
    const data = noteSyncData(id);
    if (data) appendSyncChangeInTransaction({ workspaceId, entityType: 'note', entityId: id, operation: 'upsert', data, updatedAt: timestamp });
    database.exec('COMMIT');
  } catch (error) { database.exec('ROLLBACK'); throw new Error(`创建笔记并写入同步日志失败：${id}`, { cause: error }); }
  return getNote(id)!;
}
export function updateNote(id: string, values: { title?: string; content?: string }, workspaceId?: string): NoteItem | undefined {
  database.exec('BEGIN IMMEDIATE');
  try {
    const current = getNote(id, workspaceId);
    if (!current) { database.exec('COMMIT'); return undefined; }
    const timestamp = now();
    database.prepare('UPDATE notes SET title=?,content=?,updated_at=? WHERE id=? AND workspace_id=?').run(values.title ?? current.title, values.content ?? current.content, timestamp, id, current.workspaceId);
    const data = noteSyncData(id);
    if (data) appendSyncChangeInTransaction({ workspaceId: current.workspaceId, entityType: 'note', entityId: id, operation: 'upsert', data, updatedAt: timestamp });
    database.exec('COMMIT');
    return getNote(id, current.workspaceId);
  } catch (error) { database.exec('ROLLBACK'); throw new Error(`更新笔记并写入同步日志失败：${id}`, { cause: error }); }
}
export function linkNoteToKnowledgeBase(id: string, knowledgeBaseId: string, workspaceId?: string): void {
  database.exec('BEGIN IMMEDIATE');
  try {
    const current = getNote(id, workspaceId);
    if (!current) throw new Error(`笔记不属于当前工作区：${id}`);
    const timestamp = now();
    const result = workspaceId ? database.prepare('UPDATE notes SET linked_knowledge_base_id=?,updated_at=? WHERE id=? AND workspace_id=?').run(knowledgeBaseId, timestamp, id, workspaceId) : database.prepare('UPDATE notes SET linked_knowledge_base_id=?,updated_at=? WHERE id=?').run(knowledgeBaseId, timestamp, id);
    if (Number(result.changes) !== 1) throw new Error(`笔记不属于当前工作区：${id}`);
    const data = noteSyncData(id);
    if (data) appendSyncChangeInTransaction({ workspaceId: current.workspaceId, entityType: 'note', entityId: id, operation: 'upsert', data, updatedAt: timestamp });
    database.exec('COMMIT');
  } catch (error) { database.exec('ROLLBACK'); throw new Error(`关联笔记与知识库失败：${id}`, { cause: error }); }
}
export function deleteNote(id: string, workspaceId?: string): boolean {
  database.exec('BEGIN IMMEDIATE');
  try {
    const current = getNote(id, workspaceId);
    if (!current) { database.exec('COMMIT'); return false; }
    appendSyncChangeInTransaction({ workspaceId: current.workspaceId, entityType: 'note', entityId: id, operation: 'delete' });
    const result = workspaceId ? database.prepare('DELETE FROM notes WHERE id=? AND workspace_id=?').run(id, workspaceId) : database.prepare('DELETE FROM notes WHERE id=?').run(id);
    if (Number(result.changes) !== 1) throw new Error(`删除笔记记录时未命中：${id}`);
    database.exec('COMMIT');
    return true;
  } catch (error) { database.exec('ROLLBACK'); throw new Error(`删除笔记并写入同步日志失败：${id}`, { cause: error }); }
}

export function listWorkspacesForUser(userId: string): WorkspaceRecord[] {
  return (database.prepare('SELECT w.* FROM workspaces w JOIN workspace_members m ON m.workspace_id=w.id WHERE m.user_id=? ORDER BY w.created_at').all(userId) as Record<string, unknown>[]).map(mapWorkspace);
}
export function findWorkspace(id: string): WorkspaceRecord | undefined {
  const row = database.prepare('SELECT * FROM workspaces WHERE id=?').get(id) as Record<string, unknown> | undefined;
  return row ? mapWorkspace(row) : undefined;
}
export function findWorkspaceMembership(workspaceId: string, userId: string): WorkspaceMembership | undefined {
  const row = database.prepare('SELECT * FROM workspace_members WHERE workspace_id=? AND user_id=?').get(workspaceId, userId) as Record<string, unknown> | undefined;
  return row ? mapWorkspaceMembership(row) : undefined;
}
export function listWorkspaceMembers(workspaceId: string): WorkspaceMemberSummary[] {
  return (database.prepare('SELECT m.workspace_id,m.user_id,m.role,m.joined_at,u.display_name,u.status FROM workspace_members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? ORDER BY CASE m.role WHEN \'owner\' THEN 0 WHEN \'admin\' THEN 1 ELSE 2 END,u.display_name').all(workspaceId) as Record<string, unknown>[]).map(row => ({
    ...mapWorkspaceMembership(row),
    displayName: text(row, 'display_name'),
    status: text(row, 'status') as WorkspaceMemberSummary['status'],
  }));
}
/** 创建工作区及其首位所有者，成员关系必须与工作区同时提交。 */
export function createWorkspace(input: { id: string; name: string; kind: WorkspaceKind; createdBy: string }): WorkspaceRecord {
  const timestamp = now();
  database.exec('BEGIN IMMEDIATE');
  try {
    database.prepare('INSERT INTO workspaces(id,name,kind,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?)').run(input.id, input.name, input.kind, input.createdBy, timestamp, timestamp);
    database.prepare("INSERT INTO workspace_members(workspace_id,user_id,role,joined_at) VALUES(?,?,'owner',?)").run(input.id, input.createdBy, timestamp);
    const workspaceData = workspaceSyncData(input.id);
    const memberData = memberSyncData(input.id, input.createdBy);
    if (workspaceData) appendSyncChangeInTransaction({ workspaceId: input.id, entityType: 'workspace', entityId: input.id, operation: 'upsert', data: workspaceData, updatedAt: timestamp });
    if (memberData) appendSyncChangeInTransaction({ workspaceId: input.id, entityType: 'workspace-member', entityId: `${input.id}:${input.createdBy}`, operation: 'upsert', data: memberData, updatedAt: timestamp });
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
  const workspace = findWorkspace(input.id);
  if (!workspace) throw new Error(`工作区写入后无法读取：${input.id}`);
  return workspace;
}
/** 原子地确保首次认证的用户已拥有个人工作区，避免并发登录重复建空间。 */
export function ensurePersonalWorkspace(userId: string): WorkspaceRecord {
  database.exec('BEGIN IMMEDIATE');
  try {
    const existing = database.prepare(`SELECT w.* FROM workspaces w JOIN workspace_members m ON m.workspace_id=w.id WHERE m.user_id=? AND m.role='owner' AND w.kind='personal' AND w.created_by=? ORDER BY w.created_at LIMIT 1`).get(userId, userId) as Record<string, unknown> | undefined;
    if (existing) {
      database.exec('COMMIT');
      return mapWorkspace(existing);
    }
    const id = `personal-${randomUUID()}`;
    const timestamp = now();
    database.prepare('INSERT INTO workspaces(id,name,kind,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?)').run(id, '个人工作区', 'personal', userId, timestamp, timestamp);
    database.prepare("INSERT INTO workspace_members(workspace_id,user_id,role,joined_at) VALUES(?,?,'owner',?)").run(id, userId, timestamp);
    const workspaceData = workspaceSyncData(id);
    const memberData = memberSyncData(id, userId);
    if (workspaceData) appendSyncChangeInTransaction({ workspaceId: id, entityType: 'workspace', entityId: id, operation: 'upsert', data: workspaceData, updatedAt: timestamp });
    if (memberData) appendSyncChangeInTransaction({ workspaceId: id, entityType: 'workspace-member', entityId: `${id}:${userId}`, operation: 'upsert', data: memberData, updatedAt: timestamp });
    database.exec('COMMIT');
    const workspace = findWorkspace(id);
    if (!workspace) throw new Error(`个人工作区创建后无法读取：${id}`);
    return workspace;
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}
export function setWorkspaceMemberRole(workspaceId: string, userId: string, role: WorkspaceRole): void {
  database.exec('BEGIN IMMEDIATE');
  try {
    const current = database.prepare('SELECT role FROM workspace_members WHERE workspace_id=? AND user_id=?').get(workspaceId, userId) as { role: WorkspaceRole } | undefined;
    if (current?.role === 'owner' && role !== 'owner') {
      const otherOwners = database.prepare("SELECT COUNT(*) AS count FROM workspace_members WHERE workspace_id=? AND role='owner' AND user_id<>?").get(workspaceId, userId) as { count: number };
      if (number(otherOwners, 'count') === 0) throw new Error(`无法移除工作区唯一所有者：${workspaceId}`);
    }
    const timestamp = now();
    database.prepare('INSERT INTO workspace_members(workspace_id,user_id,role,joined_at) VALUES(?,?,?,?) ON CONFLICT(workspace_id,user_id) DO UPDATE SET role=excluded.role').run(workspaceId, userId, role, timestamp);
    const memberData = memberSyncData(workspaceId, userId);
    if (memberData) appendSyncChangeInTransaction({ workspaceId, entityType: 'workspace-member', entityId: `${workspaceId}:${userId}`, operation: 'upsert', data: memberData, updatedAt: timestamp });
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}
export function removeWorkspaceMember(workspaceId: string, userId: string): boolean {
  database.exec('BEGIN IMMEDIATE');
  try {
    const current = database.prepare('SELECT role FROM workspace_members WHERE workspace_id=? AND user_id=?').get(workspaceId, userId) as { role: WorkspaceRole } | undefined;
    if (!current) { database.exec('COMMIT'); return false; }
    if (current?.role === 'owner') {
      const otherOwners = database.prepare("SELECT COUNT(*) AS count FROM workspace_members WHERE workspace_id=? AND role='owner' AND user_id<>?").get(workspaceId, userId) as { count: number };
      if (number(otherOwners, 'count') === 0) throw new Error(`无法移除工作区唯一所有者：${workspaceId}`);
    }
    appendSyncChangeInTransaction({ workspaceId, entityType: 'workspace-member', entityId: `${workspaceId}:${userId}`, operation: 'delete' });
    const removed = Number(database.prepare('DELETE FROM workspace_members WHERE workspace_id=? AND user_id=?').run(workspaceId, userId).changes) > 0;
    database.exec('COMMIT');
    return removed;
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}
export interface WorkspaceInvitationRow {
  id: string;
  workspaceId: string;
  role: WorkspaceRole;
  createdBy: string;
  createdAt: string;
  expiresAt: string;
  acceptedBy?: string;
  acceptedAt?: string;
  revokedAt?: string;
}
function mapWorkspaceInvitation(row: Record<string, unknown>): WorkspaceInvitationRow {
  return {
    id: text(row, 'id'), workspaceId: text(row, 'workspace_id'), role: text(row, 'role') as WorkspaceRole,
    createdBy: text(row, 'created_by'), createdAt: text(row, 'created_at'), expiresAt: text(row, 'expires_at'),
    ...(nullableText(row, 'accepted_by') ? { acceptedBy: text(row, 'accepted_by') } : {}),
    ...(nullableText(row, 'accepted_at') ? { acceptedAt: text(row, 'accepted_at') } : {}),
    ...(nullableText(row, 'revoked_at') ? { revokedAt: text(row, 'revoked_at') } : {}),
  };
}
/** 创建邀请记录并返回不含令牌摘要的公开字段。 */
export function createWorkspaceInvitation(input: { id: string; workspaceId: string; tokenHash: string; role: WorkspaceRole; createdBy: string; expiresAt: string }): WorkspaceInvitationRow {
  database.exec('BEGIN IMMEDIATE');
  try {
    const workspace = database.prepare('SELECT kind FROM workspaces WHERE id=?').get(input.workspaceId) as { kind: WorkspaceKind } | undefined;
    if (workspace?.kind !== 'team') throw new Error(`只能为团队工作区创建邀请：${input.workspaceId}`);
    const createdAt = now();
    database.prepare('INSERT INTO workspace_invitations(id,workspace_id,token_hash,role,created_by,created_at,expires_at) VALUES(?,?,?,?,?,?,?)').run(input.id, input.workspaceId, input.tokenHash, input.role, input.createdBy, createdAt, input.expiresAt);
    const row = database.prepare('SELECT * FROM workspace_invitations WHERE id=?').get(input.id) as Record<string, unknown> | undefined;
    if (!row) throw new Error(`工作区邀请写入后无法读取：${input.id}`);
    database.exec('COMMIT');
    return mapWorkspaceInvitation(row);
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}
/** 按工作区读取邀请状态所需的最小元数据。 */
export function listWorkspaceInvitations(workspaceId: string): WorkspaceInvitationRow[] {
  return (database.prepare('SELECT * FROM workspace_invitations WHERE workspace_id=? ORDER BY created_at DESC').all(workspaceId) as Record<string, unknown>[]).map(mapWorkspaceInvitation);
}
/** 读取单条邀请的非敏感信息，用于执行角色级撤销授权。 */
export function findWorkspaceInvitation(workspaceId: string, invitationId: string): WorkspaceInvitationRow | undefined {
  const row = database.prepare('SELECT * FROM workspace_invitations WHERE id=? AND workspace_id=?').get(invitationId, workspaceId) as Record<string, unknown> | undefined;
  return row ? mapWorkspaceInvitation(row) : undefined;
}
/** 撤销尚未接受或撤销的工作区邀请。 */
export function revokeWorkspaceInvitation(workspaceId: string, invitationId: string): boolean {
  return Number(database.prepare('UPDATE workspace_invitations SET revoked_at=? WHERE id=? AND workspace_id=? AND accepted_at IS NULL AND revoked_at IS NULL').run(now(), invitationId, workspaceId).changes) > 0;
}
/** 在单个写事务中消费邀请并建立成员关系，防止同一令牌并发重复使用。 */
export function acceptWorkspaceInvitation(tokenHash: string, userId: string): { workspaceId: string; role: WorkspaceRole } | undefined {
  database.exec('BEGIN IMMEDIATE');
  try {
    const row = database.prepare('SELECT * FROM workspace_invitations WHERE token_hash=?').get(tokenHash) as Record<string, unknown> | undefined;
    const timestamp = now();
    if (!row || nullableText(row, 'accepted_at') || nullableText(row, 'revoked_at') || text(row, 'expires_at') <= timestamp) {
      database.exec('ROLLBACK');
      return undefined;
    }
    const workspaceId = text(row, 'workspace_id');
    const workspace = database.prepare('SELECT kind FROM workspaces WHERE id=?').get(workspaceId) as { kind: WorkspaceKind } | undefined;
    if (workspace?.kind !== 'team') {
      database.exec('ROLLBACK');
      return undefined;
    }
    const role = text(row, 'role') as WorkspaceRole;
    const memberInsert = database.prepare('INSERT INTO workspace_members(workspace_id,user_id,role,joined_at) VALUES(?,?,?,?) ON CONFLICT(workspace_id,user_id) DO NOTHING').run(workspaceId, userId, role, timestamp);
    if (Number(memberInsert.changes) !== 1) {
      database.exec('ROLLBACK');
      return undefined;
    }
    const memberData = memberSyncData(workspaceId, userId);
    if (memberData) appendSyncChangeInTransaction({ workspaceId, entityType: 'workspace-member', entityId: `${workspaceId}:${userId}`, operation: 'upsert', data: memberData, updatedAt: timestamp });
    database.prepare('UPDATE workspace_invitations SET accepted_by=?,accepted_at=? WHERE id=? AND accepted_at IS NULL AND revoked_at IS NULL').run(userId, timestamp, text(row, 'id'));
    database.exec('COMMIT');
    return { workspaceId, role };
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}
export function listUsers(): UserRecord[] {
  return (database.prepare('SELECT * FROM users ORDER BY created_at').all() as Record<string, unknown>[]).map(mapUser);
}
export function findUser(id: string): UserRecord | undefined {
  const row = database.prepare('SELECT * FROM users WHERE id=?').get(id) as Record<string, unknown> | undefined;
  return row ? mapUser(row) : undefined;
}
export function createUser(input: { id: string; displayName: string }): UserRecord {
  database.prepare("INSERT INTO users(id,display_name,status,created_at) VALUES(?,?,'active',?)").run(input.id, input.displayName, now());
  const user = findUser(input.id);
  if (!user) throw new Error(`用户写入后无法读取：${input.id}`);
  return user;
}
/** 幂等写入经过服务端认证的用户目录记录，不覆盖已有用户状态。 */
export function ensureUser(input: { id: string; displayName: string }): UserRecord {
  database.prepare("INSERT OR IGNORE INTO users(id,display_name,status,created_at) VALUES(?,?,'active',?)").run(input.id, input.displayName, now());
  const user = findUser(input.id);
  if (!user) throw new Error(`认证用户同步后无法读取：${input.id}`);
  return user;
}
export function setUserStatus(id: string, status: UserStatus): boolean {
  return Number(database.prepare('UPDATE users SET status=? WHERE id=?').run(status, id).changes) > 0;
}

export function getChunksByIds(ids: string[]): Array<RetrievedChunk & { documentTitle: string }> {
  if (ids.length === 0) return [];
  const placeholders = ids.map(() => '?').join(',');
  const rows = database.prepare(`SELECT c.*,d.title AS document_title FROM document_chunks c JOIN documents d ON d.id=c.document_id WHERE c.id IN (${placeholders})`).all(...ids) as Record<string, unknown>[];
  return rows.map(row => ({ chunkId: text(row, 'id'), documentId: text(row, 'document_id'), documentTitle: text(row, 'document_title'), knowledgeBaseId: text(row, 'knowledge_base_id'), chunkIndex: number(row, 'chunk_index'), content: text(row, 'content'), finalScore: 0 }));
}
