import { desc, sql } from 'drizzle-orm';
import { blob, check, foreignKey, index, integer, primaryKey, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core';

export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  valueJson: text('value_json').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  displayName: text('display_name').notNull(),
  status: text('status').notNull(),
  createdAt: text('created_at').notNull(),
});

export const workspaces = sqliteTable('workspaces', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  kind: text('kind').notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, table => [
  foreignKey({ columns: [table.createdBy], foreignColumns: [users.id], name: 'workspaces_created_by_fk' }),
  check('workspaces_kind_check', sql`${table.kind} IN ('personal', 'team')`),
]);

export const workspaceMembers = sqliteTable('workspace_members', {
  workspaceId: text('workspace_id').notNull(),
  userId: text('user_id').notNull(),
  role: text('role').notNull(),
  joinedAt: text('joined_at').notNull(),
}, table => [
  primaryKey({ name: 'workspace_members_pk', columns: [table.workspaceId, table.userId] }),
  index('idx_workspace_members_user').on(table.userId, table.workspaceId),
  foreignKey({ columns: [table.workspaceId], foreignColumns: [workspaces.id], name: 'workspace_members_workspace_fk' }).onDelete('cascade'),
  foreignKey({ columns: [table.userId], foreignColumns: [users.id], name: 'workspace_members_user_fk' }).onDelete('cascade'),
  check('workspace_members_role_check', sql`${table.role} IN ('owner', 'admin', 'member', 'viewer')`),
]);

export const workspaceInvitations = sqliteTable('workspace_invitations', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  tokenHash: text('token_hash').notNull(),
  role: text('role').notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: text('created_at').notNull(),
  expiresAt: text('expires_at').notNull(),
  acceptedBy: text('accepted_by'),
  acceptedAt: text('accepted_at'),
  revokedAt: text('revoked_at'),
}, table => [
  unique('workspace_invitations_token_hash_unique').on(table.tokenHash),
  index('idx_workspace_invitations_workspace').on(table.workspaceId, desc(table.createdAt)),
  foreignKey({ columns: [table.workspaceId], foreignColumns: [workspaces.id], name: 'workspace_invitations_workspace_fk' }).onDelete('cascade'),
  foreignKey({ columns: [table.createdBy], foreignColumns: [users.id], name: 'workspace_invitations_created_by_fk' }),
  foreignKey({ columns: [table.acceptedBy], foreignColumns: [users.id], name: 'workspace_invitations_accepted_by_fk' }),
  check('workspace_invitations_role_check', sql`${table.role} IN ('owner', 'admin', 'member', 'viewer')`),
]);

export const threads = sqliteTable('threads', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  createdBy: text('created_by').notNull(),
  title: text('title').notNull(),
  knowledgeBaseId: text('knowledge_base_id'),
  knowledgeBaseIdsJson: text('knowledge_base_ids_json'),
  model: text('model'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, table => [
  index('idx_threads_updated').on(desc(table.updatedAt)),
  index('idx_threads_workspace_updated').on(table.workspaceId, desc(table.updatedAt), desc(table.id)),
]);

export const messages = sqliteTable('messages', {
  id: text('id').primaryKey(),
  threadId: text('thread_id').notNull(),
  role: text('role').notNull(),
  content: text('content').notNull(),
  reasoning: text('reasoning'),
  citationsJson: text('citations_json'),
  citationValidationJson: text('citation_validation_json'),
  knowledgeBaseId: text('knowledge_base_id'),
  knowledgeBaseName: text('knowledge_base_name'),
  knowledgeBaseIdsJson: text('knowledge_base_ids_json'),
  model: text('model'),
  attachmentsJson: text('attachments_json'),
  artifactsJson: text('artifacts_json'),
  widgetsJson: text('widgets_json'),
  createdAt: text('created_at').notNull(),
}, table => [
  index('idx_messages_thread').on(table.threadId, table.createdAt),
  foreignKey({ columns: [table.threadId], foreignColumns: [threads.id], name: 'messages_thread_fk' }).onDelete('cascade'),
]);

export const pluginFiles = sqliteTable('plugin_files', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  threadId: text('thread_id'),
  messageId: text('message_id'),
  kind: text('kind').notNull(),
  fileName: text('file_name').notNull(),
  mimeType: text('mime_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  checksum: text('checksum').notNull().default(''),
  providerId: text('provider_id').notNull(),
  objectKey: text('object_key').notNull(),
  savedDocumentId: text('saved_document_id'),
  createdAt: text('created_at').notNull(),
}, table => [index('idx_plugin_files_workspace').on(table.workspaceId, table.createdAt)]);

export const notes = sqliteTable('notes', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  createdBy: text('created_by').notNull(),
  title: text('title').notNull(),
  content: text('content').notNull(),
  sourceThreadId: text('source_thread_id'),
  linkedKnowledgeBaseId: text('linked_knowledge_base_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, table => [index('idx_notes_workspace_updated').on(table.workspaceId, table.updatedAt)]);

export const harnessRuns = sqliteTable('harness_runs', {
  id: text('id').primaryKey(),
  threadId: text('thread_id').notNull(),
  status: text('status').notNull(),
  currentStep: text('current_step').notNull(),
  query: text('query').notNull(),
  knowledgeBaseId: text('knowledge_base_id'),
  chatProviderId: text('chat_provider_id'),
  model: text('model'),
  errorMessage: text('error_message'),
  createdAt: text('created_at').notNull(),
  retryContextJson: text('retry_context_json').notNull(),
  checkpointJson: text('checkpoint_json'),
  updatedAt: text('updated_at').notNull(),
  workspaceId: text('workspace_id').notNull(),
  createdBy: text('created_by').notNull(),
  completedAt: text('completed_at'),
}, table => [index('idx_harness_runs_thread').on(table.threadId, desc(table.createdAt))]);

export const harnessRunEvents = sqliteTable('harness_run_events', {
  id: text('id').primaryKey(),
  runId: text('run_id').notNull(),
  sequence: integer('sequence').notNull(),
  eventJson: text('event_json').notNull(),
  createdAt: text('created_at').notNull(),
}, table => [
  index('idx_harness_run_events_run').on(table.runId, table.sequence),
  unique('harness_run_events_run_sequence_unique').on(table.runId, table.sequence),
  foreignKey({ columns: [table.runId], foreignColumns: [harnessRuns.id], name: 'harness_run_events_run_fk' }).onDelete('cascade'),
]);

export const harnessToolApprovals = sqliteTable('harness_tool_approvals', {
  id: text('id').primaryKey(),
  runId: text('run_id').notNull(),
  workspaceId: text('workspace_id').notNull(),
  createdBy: text('created_by').notNull(),
  toolCallId: text('tool_call_id').notNull(),
  toolName: text('tool_name').notNull(),
  summary: text('summary').notNull(),
  status: text('status').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, table => [
  index('idx_harness_tool_approvals_run').on(table.runId, table.createdAt),
  unique('harness_tool_approvals_run_tool_call_unique').on(table.runId, table.toolCallId),
  foreignKey({ columns: [table.runId], foreignColumns: [harnessRuns.id], name: 'harness_tool_approvals_run_fk' }).onDelete('cascade'),
  check('harness_tool_approvals_status_check', sql`${table.status} IN ('pending', 'approved', 'denied', 'consumed', 'interrupted')`),
]);

/** 映射当前桌面数据库中的知识库领域表，现有 SQLite 文件结构保持兼容。 */
export const knowledgeBases = sqliteTable('knowledge_bases', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  createdBy: text('created_by').notNull(),
  name: text('name').notNull(),
  description: text('description').notNull(),
  ragConfigJson: text('rag_config_json').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, table => [index('idx_knowledge_bases_workspace_created').on(table.workspaceId, table.createdAt)]);

export const knowledgeBasePermissions = sqliteTable('knowledge_base_permissions', {
  knowledgeBaseId: text('knowledge_base_id').notNull(),
  userId: text('user_id').notNull(),
  permission: text('permission').notNull(),
  updatedAt: text('updated_at').notNull(),
}, table => [
  primaryKey({ name: 'knowledge_base_permissions_pk', columns: [table.knowledgeBaseId, table.userId] }),
  index('idx_knowledge_base_permissions_user').on(table.userId, table.knowledgeBaseId),
  foreignKey({ columns: [table.knowledgeBaseId], foreignColumns: [knowledgeBases.id], name: 'knowledge_base_permissions_kb_fk' }).onDelete('cascade'),
  foreignKey({ columns: [table.userId], foreignColumns: [users.id], name: 'knowledge_base_permissions_user_fk' }).onDelete('cascade'),
  check('knowledge_base_permissions_permission_check', sql`${table.permission} IN ('viewer', 'editor', 'blocked')`),
]);

export const knowledgeBaseShareLinks = sqliteTable('knowledge_base_share_links', {
  id: text('id').primaryKey(),
  knowledgeBaseId: text('knowledge_base_id').notNull(),
  tokenHash: text('token_hash').notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: text('created_at').notNull(),
  expiresAt: text('expires_at'),
  revokedAt: text('revoked_at'),
  lastUsedAt: text('last_used_at'),
}, table => [
  unique('knowledge_base_share_links_token_hash_unique').on(table.tokenHash),
  index('idx_knowledge_base_share_links_kb').on(table.knowledgeBaseId, desc(table.createdAt)),
  foreignKey({ columns: [table.knowledgeBaseId], foreignColumns: [knowledgeBases.id], name: 'knowledge_base_share_links_kb_fk' }).onDelete('cascade'),
  foreignKey({ columns: [table.createdBy], foreignColumns: [users.id], name: 'knowledge_base_share_links_created_by_fk' }),
]);

export const documents = sqliteTable('documents', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  knowledgeBaseId: text('knowledge_base_id').notNull(),
  title: text('title').notNull(),
  sourceType: text('source_type').notNull(),
  sourceUrl: text('source_url'),
  mimeType: text('mime_type').notNull(),
  rawContent: text('raw_content').notNull(),
  parsedContent: text('parsed_content').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  chunkCount: integer('chunk_count').notNull(),
  status: text('status').notNull(),
  errorMessage: text('error_message'),
  embeddingModel: text('embedding_model'),
  embeddingDimensions: integer('embedding_dimensions'),
  parserVersion: text('parser_version'),
  chunkerVersion: text('chunker_version'),
  summary: text('summary').notNull().default(''),
  keywordsJson: text('keywords_json').notNull().default('[]'),
  folderPath: text('folder_path').notNull().default(''),
  tagsJson: text('tags_json').notNull().default('[]'),
  storageObjectId: text('storage_object_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, table => [
  index('idx_documents_kb').on(table.knowledgeBaseId, desc(table.createdAt)),
  foreignKey({ columns: [table.knowledgeBaseId], foreignColumns: [knowledgeBases.id], name: 'documents_knowledge_base_fk' }).onDelete('cascade'),
]);

export const documentChunks = sqliteTable('document_chunks', {
  id: text('id').primaryKey(),
  documentId: text('document_id').notNull(),
  knowledgeBaseId: text('knowledge_base_id').notNull(),
  chunkIndex: integer('chunk_index').notNull(),
  content: text('content').notNull(),
  tokenEstimate: integer('token_estimate').notNull(),
  enabled: integer('enabled').notNull().default(1),
  createdAt: text('created_at').notNull(),
}, table => [
  index('idx_chunks_kb').on(table.knowledgeBaseId),
  foreignKey({ columns: [table.documentId], foreignColumns: [documents.id], name: 'document_chunks_document_fk' }).onDelete('cascade'),
  foreignKey({ columns: [table.knowledgeBaseId], foreignColumns: [knowledgeBases.id], name: 'document_chunks_knowledge_base_fk' }).onDelete('cascade'),
]);

export const chunkEmbeddings = sqliteTable('chunk_embeddings', {
  chunkId: text('chunk_id').primaryKey(),
  documentId: text('document_id').notNull(),
  knowledgeBaseId: text('knowledge_base_id').notNull(),
  embeddingKey: text('embedding_key').notNull(),
  dimensions: integer('dimensions').notNull(),
  vectorBlob: blob('vector_blob', { mode: 'buffer' }).notNull(),
  createdAt: text('created_at').notNull(),
}, table => [foreignKey({ columns: [table.chunkId], foreignColumns: [documentChunks.id], name: 'chunk_embeddings_chunk_fk' }).onDelete('cascade')]);

export const chunksFts = sqliteTable('chunks_fts', {
  chunkId: text('chunk_id').notNull(),
  knowledgeBaseId: text('knowledge_base_id').notNull(),
  content: text('content').notNull(),
});

export const storageProviders = sqliteTable('storage_providers', {
  id: text('id').primaryKey(),
  kind: text('kind').notNull(),
  configJson: text('config_json').notNull(),
  enabled: integer('enabled').notNull().default(1),
  isDefault: integer('is_default').notNull().default(0),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const storageObjects = sqliteTable('storage_objects', {
  id: text('id').primaryKey(),
  documentId: text('document_id').notNull(),
  knowledgeBaseId: text('knowledge_base_id').notNull(),
  providerId: text('provider_id').notNull(),
  objectKey: text('object_key').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  contentType: text('content_type').notNull(),
  checksum: text('checksum').notNull(),
  status: text('status').notNull(),
  lastError: text('last_error'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, table => [
  unique('storage_objects_document_id_unique').on(table.documentId),
  index('idx_storage_objects_provider').on(table.providerId),
  foreignKey({ columns: [table.providerId], foreignColumns: [storageProviders.id], name: 'storage_objects_provider_fk' }).onDelete('restrict'),
]);

export const storageCleanupTasks = sqliteTable('storage_cleanup_tasks', {
  id: text('id').primaryKey(),
  providerId: text('provider_id').notNull(),
  objectKey: text('object_key').notNull(),
  attempts: integer('attempts').notNull(),
  nextAttemptAt: text('next_attempt_at').notNull(),
  lastError: text('last_error'),
  createdAt: text('created_at').notNull(),
}, table => [foreignKey({ columns: [table.providerId], foreignColumns: [storageProviders.id], name: 'storage_cleanup_tasks_provider_fk' }).onDelete('restrict')]);

export const backgroundTasks = sqliteTable('background_tasks', {
  id: text('id').primaryKey(),
  type: text('type').notNull(),
  status: text('status').notNull(),
  payloadJson: text('payload_json').notNull(),
  progress: integer('progress').notNull(),
  message: text('message'),
  errorMessage: text('error_message'),
  resultId: text('result_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const sourceMigrationEvents = sqliteTable('source_migration_events', {
  id: text('id').primaryKey(),
  taskId: text('task_id').notNull(),
  documentId: text('document_id').notNull(),
  outcome: text('outcome').notNull(),
  details: text('details'),
  createdAt: text('created_at').notNull(),
}, table => [index('idx_source_migration_events_task').on(table.taskId, table.createdAt)]);

export const syncChanges = sqliteTable('sync_changes', {
  sequence: integer('sequence').primaryKey({ autoIncrement: true }),
  changeId: text('change_id').notNull().unique(),
  workspaceId: text('workspace_id').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  operation: text('operation').notNull(),
  baseRevision: integer('base_revision').notNull(),
  revision: integer('revision').notNull(),
  deviceId: text('device_id').notNull(),
  updatedAt: text('updated_at').notNull(),
  dataJson: text('data_json'),
}, table => [
  index('idx_sync_changes_workspace_sequence').on(table.workspaceId, table.sequence),
  unique('sync_changes_change_id_unique').on(table.changeId),
  check('sync_changes_operation_check', sql`${table.operation} IN ('upsert', 'delete')`),
]);

export const syncEntityVersions = sqliteTable('sync_entity_versions', {
  workspaceId: text('workspace_id').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  revision: integer('revision').notNull(),
  deviceId: text('device_id').notNull(),
  operation: text('operation').notNull(),
  updatedAt: text('updated_at').notNull(),
  dataJson: text('data_json'),
  changeId: text('change_id').notNull(),
}, table => [
  primaryKey({ name: 'sync_entity_versions_pk', columns: [table.workspaceId, table.entityType, table.entityId] }),
  check('sync_entity_versions_operation_check', sql`${table.operation} IN ('upsert', 'delete')`),
]);

export const syncConflicts = sqliteTable('sync_conflicts', {
  conflictId: text('conflict_id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  localChangeJson: text('local_change_json').notNull(),
  remoteChangeJson: text('remote_change_json').notNull(),
  detectedAt: text('detected_at').notNull(),
  resolvedAt: text('resolved_at'),
  resolution: text('resolution'),
}, table => [
  index('idx_sync_conflicts_workspace').on(table.workspaceId, desc(table.detectedAt)),
  check('sync_conflicts_resolution_check', sql`${table.resolution} IS NULL OR ${table.resolution} IN ('local', 'remote', 'merged', 'manual')`),
]);

export const syncRemoteReceipts = sqliteTable('sync_remote_receipts', {
  changeId: text('change_id').primaryKey(),
  workspaceId: text('workspace_id').notNull().default(''),
  status: text('status').notNull(),
  localChangeId: text('local_change_id'),
  conflictId: text('conflict_id'),
  receivedAt: text('received_at').notNull(),
}, table => [check('sync_remote_receipts_status_check', sql`${table.status} IN ('applied', 'conflict')`)]);

export const syncDevices = sqliteTable('sync_devices', {
  deviceId: text('device_id').notNull(),
  userId: text('user_id').notNull(),
  name: text('name').notNull(),
  status: text('status').notNull(),
  createdAt: text('created_at').notNull(),
  lastSeenAt: text('last_seen_at').notNull(),
  trustedAt: text('trusted_at'),
  revokedAt: text('revoked_at'),
}, table => [
  primaryKey({ name: 'sync_devices_pk', columns: [table.deviceId, table.userId] }),
  index('idx_sync_devices_user_status').on(table.userId, table.status, desc(table.lastSeenAt)),
  foreignKey({ columns: [table.userId], foreignColumns: [users.id], name: 'sync_devices_user_fk' }).onDelete('cascade'),
  check('sync_devices_status_check', sql`${table.status} IN ('pending', 'trusted', 'revoked')`),
]);

export const syncDeviceCursors = sqliteTable('sync_device_cursors', {
  deviceId: text('device_id').notNull(),
  userId: text('user_id').notNull(),
  workspaceId: text('workspace_id').notNull(),
  position: integer('position').notNull().default(0),
  deliveredPosition: integer('delivered_position').notNull().default(0),
  acknowledgedAt: text('acknowledged_at').notNull().default(''),
}, table => [
  primaryKey({ name: 'sync_device_cursors_pk', columns: [table.deviceId, table.userId, table.workspaceId] }),
  index('idx_sync_device_cursors_workspace').on(table.workspaceId, table.deviceId, table.userId),
  foreignKey({ columns: [table.deviceId, table.userId], foreignColumns: [syncDevices.deviceId, syncDevices.userId], name: 'sync_device_cursors_device_fk' }).onDelete('cascade'),
  foreignKey({ columns: [table.workspaceId], foreignColumns: [workspaces.id], name: 'sync_device_cursors_workspace_fk' }).onDelete('cascade'),
  check('sync_device_cursors_position_check', sql`${table.position} >= 0 AND ${table.deliveredPosition} >= 0`),
]);

export const documentImages = sqliteTable('document_images', {
  id: text('id').primaryKey(),
  knowledgeBaseId: text('knowledge_base_id').notNull(),
  documentId: text('document_id').notNull(),
  imageIndex: integer('image_index').notNull(),
  pageNumber: integer('page_number'),
  mimeType: text('mime_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  width: integer('width'),
  height: integer('height'),
  caption: text('caption'),
  storageProviderId: text('storage_provider_id').notNull(),
  objectKey: text('object_key').notNull(),
  createdAt: text('created_at').notNull(),
}, table => [
  index('idx_document_images_kb').on(table.knowledgeBaseId, table.createdAt),
  index('idx_document_images_doc').on(table.documentId, table.imageIndex),
  foreignKey({ columns: [table.documentId], foreignColumns: [documents.id], name: 'document_images_doc_fk' }).onDelete('cascade'),
  foreignKey({ columns: [table.knowledgeBaseId], foreignColumns: [knowledgeBases.id], name: 'document_images_kb_fk' }).onDelete('cascade'),
]);

export const knowledgeBaseMindmaps = sqliteTable('knowledge_base_mindmaps', {
  knowledgeBaseId: text('knowledge_base_id').primaryKey(),
  status: text('status').notNull(),
  model: text('model').notNull(),
  documentCount: integer('document_count').notNull().default(0),
  summary: text('summary').notNull().default(''),
  treeJson: text('tree_json').notNull(),
  errorMessage: text('error_message'),
  updatedAt: text('updated_at').notNull(),
}, table => [
  foreignKey({ columns: [table.knowledgeBaseId], foreignColumns: [knowledgeBases.id], name: 'kb_mindmaps_kb_fk' }).onDelete('cascade'),
]);

export const documentMindmaps = sqliteTable('document_mindmaps', {
  documentId: text('document_id').primaryKey(),
  knowledgeBaseId: text('knowledge_base_id').notNull(),
  status: text('status').notNull(),
  model: text('model').notNull(),
  chunkCount: integer('chunk_count').notNull().default(0),
  rootTitle: text('root_title').notNull().default(''),
  summary: text('summary').notNull().default(''),
  treeJson: text('tree_json').notNull(),
  errorMessage: text('error_message'),
  updatedAt: text('updated_at').notNull(),
}, table => [
  index('idx_document_mindmaps_kb').on(table.knowledgeBaseId, table.updatedAt),
  foreignKey({ columns: [table.documentId], foreignColumns: [documents.id], name: 'doc_mindmaps_doc_fk' }).onDelete('cascade'),
  foreignKey({ columns: [table.knowledgeBaseId], foreignColumns: [knowledgeBases.id], name: 'doc_mindmaps_kb_fk' }).onDelete('cascade'),
]);

export const mcpServers = sqliteTable('mcp_servers', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  category: text('category').notNull().default('custom'),
  transport: text('transport').notNull(),
  authType: text('auth_type').notNull().default('none'),
  oauthStatus: text('oauth_status').notNull().default('unauthenticated'),
  oauthExpiresAt: text('oauth_expires_at'),
  oauthScope: text('oauth_scope'),
  oauthClientId: text('oauth_client_id'),
  enabled: integer('enabled').notNull().default(1),
  endpointUrl: text('endpoint_url'),
  command: text('command'),
  argsJson: text('args_json').notNull().default('[]'),
  headerNamesJson: text('header_names_json').notNull().default('[]'),
  envKeysJson: text('env_keys_json').notNull().default('[]'),
  boundKnowledgeBaseIdsJson: text('bound_knowledge_base_ids_json').notNull().default('[]'),
  enabledToolsJson: text('enabled_tools_json').notNull().default('[]'),
  requireConfirmation: integer('require_confirmation').notNull().default(1),
  discoveredToolsJson: text('discovered_tools_json').notNull().default('[]'),
  lastConnectedAt: text('last_connected_at'),
  lastError: text('last_error'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, table => [
  index('idx_mcp_servers_workspace').on(table.workspaceId, table.updatedAt),
  foreignKey({ columns: [table.workspaceId], foreignColumns: [workspaces.id], name: 'mcp_servers_workspace_fk' }).onDelete('cascade'),
]);

export const apiKeys = sqliteTable('api_keys', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  name: text('name').notNull(),
  keyPrefix: text('key_prefix').notNull(),
  keyHash: text('key_hash').notNull(),
  scope: text('scope').notNull().default('read'),
  allowedKnowledgeBaseIdsJson: text('allowed_knowledge_base_ids_json').notNull().default('[]'),
  createdBy: text('created_by').notNull(),
  createdAt: text('created_at').notNull(),
  expiresAt: text('expires_at'),
  revokedAt: text('revoked_at'),
  lastUsedAt: text('last_used_at'),
}, table => [
  index('idx_api_keys_workspace').on(table.workspaceId, table.createdAt),
  index('idx_api_keys_hash').on(table.keyHash),
  foreignKey({ columns: [table.workspaceId], foreignColumns: [workspaces.id], name: 'api_keys_workspace_fk' }).onDelete('cascade'),
]);

export const iconAssets = sqliteTable('icon_assets', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  name: text('name').notNull(),
  category: text('category').notNull().default('custom'),
  slotKey: text('slot_key'),
  svgContent: text('svg_content').notNull(),
  prompt: text('prompt'),
  modelUsed: text('model_used'),
  source: text('source').notNull().default('upload'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, table => [
  index('idx_icon_assets_workspace').on(table.workspaceId, table.updatedAt),
  foreignKey({ columns: [table.workspaceId], foreignColumns: [workspaces.id], name: 'icon_assets_workspace_fk' }).onDelete('cascade'),
]);

export const sqliteDrizzleSchema = {
  appSettings,
  users,
  workspaces,
  workspaceMembers,
  workspaceInvitations,
  threads,
  messages,
  pluginFiles,
  notes,
  harnessRuns,
  harnessRunEvents,
  harnessToolApprovals,
  knowledgeBases,
  knowledgeBasePermissions,
  knowledgeBaseShareLinks,
  documents,
  documentChunks,
  documentImages,
  knowledgeBaseMindmaps,
  documentMindmaps,
  chunkEmbeddings,
  chunksFts,
  storageProviders,
  storageObjects,
  storageCleanupTasks,
  backgroundTasks,
  sourceMigrationEvents,
  syncChanges,
  syncEntityVersions,
  syncConflicts,
  syncRemoteReceipts,
  syncDevices,
  syncDeviceCursors,
  mcpServers,
  apiKeys,
  iconAssets,
};

export type KnowledgeBaseRow = typeof knowledgeBases.$inferSelect;
export type NewKnowledgeBaseRow = typeof knowledgeBases.$inferInsert;
