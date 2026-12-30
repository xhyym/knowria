import {
  check,
  bigint,
  bigserial,
  customType,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });
const tsvector = customType<{ data: string; driverData: string }>({ dataType: () => 'tsvector' });

/** PostgreSQL 全量领域 schema 与 SQLite 表名及字段名对齐，便于后续仓储逐域迁移。 */
export const appSettings = pgTable('app_settings', {
  key: text('key').primaryKey(),
  valueJson: text('value_json').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  displayName: text('display_name').notNull(),
  status: text('status').notNull().default('active'),
  createdAt: text('created_at').notNull(),
});

export const workspaces = pgTable('workspaces', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  kind: text('kind').notNull(),
  createdBy: text('created_by').notNull().references(() => users.id),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, table => [check('workspaces_kind_check', sql`${table.kind} IN ('personal', 'team')`)]);

export const workspaceMembers = pgTable('workspace_members', {
  workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  role: text('role').notNull(),
  joinedAt: text('joined_at').notNull(),
}, table => [
  primaryKey({ name: 'workspace_members_pk', columns: [table.workspaceId, table.userId] }),
  check('workspace_members_role_check', sql`${table.role} IN ('owner', 'admin', 'member', 'viewer')`),
  index('idx_workspace_members_user').on(table.userId, table.workspaceId),
]);

export const workspaceInvitations = pgTable('workspace_invitations', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  role: text('role').notNull(),
  createdBy: text('created_by').notNull().references(() => users.id),
  createdAt: text('created_at').notNull(),
  expiresAt: text('expires_at').notNull(),
  acceptedBy: text('accepted_by').references(() => users.id),
  acceptedAt: text('accepted_at'),
  revokedAt: text('revoked_at'),
}, table => [
  check('workspace_invitations_role_check', sql`${table.role} IN ('owner', 'admin', 'member', 'viewer')`),
  index('idx_workspace_invitations_workspace').on(table.workspaceId, table.createdAt.desc()),
]);

export const knowledgeBases = pgTable('knowledge_bases', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  createdBy: text('created_by').notNull(),
  name: text('name').notNull(),
  description: text('description').notNull(),
  ragConfigJson: text('rag_config_json').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, table => [index('idx_knowledge_bases_workspace_created').on(table.workspaceId, table.createdAt)]);

export const knowledgeBasePermissions = pgTable('knowledge_base_permissions', {
  knowledgeBaseId: text('knowledge_base_id').notNull().references(() => knowledgeBases.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  permission: text('permission').notNull(),
  updatedAt: text('updated_at').notNull(),
}, table => [
  primaryKey({ name: 'knowledge_base_permissions_pk', columns: [table.knowledgeBaseId, table.userId] }),
  index('idx_knowledge_base_permissions_user').on(table.userId, table.knowledgeBaseId),
  check('knowledge_base_permissions_permission_check', sql`${table.permission} IN ('viewer', 'editor', 'blocked')`),
]);

export const knowledgeBaseShareLinks = pgTable('knowledge_base_share_links', {
  id: text('id').primaryKey(),
  knowledgeBaseId: text('knowledge_base_id').notNull().references(() => knowledgeBases.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull(),
  createdBy: text('created_by').notNull().references(() => users.id),
  createdAt: text('created_at').notNull(),
  expiresAt: text('expires_at'),
  revokedAt: text('revoked_at'),
  lastUsedAt: text('last_used_at'),
}, table => [
  uniqueIndex('knowledge_base_share_links_token_hash_unique').on(table.tokenHash),
  index('idx_knowledge_base_share_links_kb').on(table.knowledgeBaseId, table.createdAt.desc()),
]);

export const documents = pgTable('documents', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  knowledgeBaseId: text('knowledge_base_id').notNull().references(() => knowledgeBases.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  sourceType: text('source_type').notNull(),
  sourceUrl: text('source_url'),
  mimeType: text('mime_type').notNull(),
  rawContent: text('raw_content').notNull(),
  parsedContent: text('parsed_content').notNull().default(''),
  sizeBytes: integer('size_bytes').notNull(),
  chunkCount: integer('chunk_count').notNull().default(0),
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
}, table => [index('idx_documents_kb').on(table.knowledgeBaseId, table.createdAt.desc())]);

export const documentChunks = pgTable('document_chunks', {
  id: text('id').primaryKey(),
  documentId: text('document_id').notNull().references(() => documents.id, { onDelete: 'cascade' }),
  knowledgeBaseId: text('knowledge_base_id').notNull().references(() => knowledgeBases.id, { onDelete: 'cascade' }),
  chunkIndex: integer('chunk_index').notNull(),
  content: text('content').notNull(),
  tokenEstimate: integer('token_estimate').notNull(),
  enabled: integer('enabled').notNull().default(1),
  createdAt: text('created_at').notNull(),
}, table => [index('idx_chunks_kb').on(table.knowledgeBaseId)]);

export const chunkEmbeddings = pgTable('chunk_embeddings', {
  chunkId: text('chunk_id').primaryKey().references(() => documentChunks.id, { onDelete: 'cascade' }),
  documentId: text('document_id').notNull(),
  knowledgeBaseId: text('knowledge_base_id').notNull(),
  embeddingKey: text('embedding_key').notNull(),
  dimensions: integer('dimensions').notNull(),
  vectorBlob: bytea('vector_blob').notNull(),
  createdAt: text('created_at').notNull(),
}, table => [index('idx_chunk_embeddings_lookup').on(table.knowledgeBaseId, table.embeddingKey)]);

export const storageProviders = pgTable('storage_providers', {
  id: text('id').primaryKey(),
  kind: text('kind').notNull(),
  configJson: text('config_json').notNull(),
  enabled: integer('enabled').notNull().default(1),
  isDefault: integer('is_default').notNull().default(0),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const storageObjects = pgTable('storage_objects', {
  id: text('id').primaryKey(),
  documentId: text('document_id').notNull().unique(),
  knowledgeBaseId: text('knowledge_base_id').notNull(),
  providerId: text('provider_id').notNull().references(() => storageProviders.id, { onDelete: 'restrict' }),
  objectKey: text('object_key').notNull(),
  sizeBytes: integer('size_bytes').notNull().default(0),
  contentType: text('content_type').notNull(),
  checksum: text('checksum').notNull().default(''),
  status: text('status').notNull().default('pending'),
  lastError: text('last_error'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const storageCleanupTasks = pgTable('storage_cleanup_tasks', {
  id: text('id').primaryKey(),
  providerId: text('provider_id').notNull().references(() => storageProviders.id, { onDelete: 'restrict' }),
  objectKey: text('object_key').notNull(),
  attempts: integer('attempts').notNull().default(0),
  nextAttemptAt: text('next_attempt_at').notNull(),
  lastError: text('last_error'),
  createdAt: text('created_at').notNull(),
});

export const backgroundTasks = pgTable('background_tasks', {
  id: text('id').primaryKey(),
  type: text('type').notNull(),
  status: text('status').notNull(),
  payloadJson: text('payload_json').notNull(),
  progress: integer('progress').notNull().default(0),
  message: text('message'),
  errorMessage: text('error_message'),
  resultId: text('result_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const harnessRuns = pgTable('harness_runs', {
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
  updatedAt: text('updated_at').notNull(),
  completedAt: text('completed_at'),
  workspaceId: text('workspace_id').notNull().default('default'),
  createdBy: text('created_by').notNull().default('local-user'),
  retryContextJson: text('retry_context_json').notNull().default('{}'),
  checkpointJson: text('checkpoint_json'),
}, table => [index('idx_harness_runs_thread').on(table.threadId, table.createdAt.desc())]);

export const harnessRunEvents = pgTable('harness_run_events', {
  id: text('id').primaryKey(),
  runId: text('run_id').notNull().references(() => harnessRuns.id, { onDelete: 'cascade' }),
  sequence: integer('sequence').notNull(),
  eventJson: text('event_json').notNull(),
  createdAt: text('created_at').notNull(),
}, table => [
  uniqueIndex('idx_harness_run_events_unique').on(table.runId, table.sequence),
  index('idx_harness_run_events_run').on(table.runId, table.sequence),
]);

export const harnessToolApprovals = pgTable('harness_tool_approvals', {
  id: text('id').primaryKey(),
  runId: text('run_id').notNull().references(() => harnessRuns.id, { onDelete: 'cascade' }),
  workspaceId: text('workspace_id').notNull(),
  createdBy: text('created_by').notNull(),
  toolCallId: text('tool_call_id').notNull(),
  toolName: text('tool_name').notNull(),
  summary: text('summary').notNull(),
  status: text('status').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, table => [
  uniqueIndex('idx_harness_tool_approvals_unique').on(table.runId, table.toolCallId),
  index('idx_harness_tool_approvals_run').on(table.runId, table.createdAt),
  check('harness_tool_approvals_status_check', sql`${table.status} IN ('pending', 'approved', 'denied', 'consumed', 'interrupted')`),
]);

export const sourceMigrationEvents = pgTable('source_migration_events', {
  id: text('id').primaryKey(),
  taskId: text('task_id').notNull(),
  documentId: text('document_id').notNull(),
  outcome: text('outcome').notNull(),
  details: text('details'),
  createdAt: text('created_at').notNull(),
}, table => [index('idx_source_migration_events_task').on(table.taskId, table.createdAt)]);

export const chunksFts = pgTable('chunks_fts', {
  chunkId: text('chunk_id').primaryKey(),
  knowledgeBaseId: text('knowledge_base_id').notNull(),
  content: text('content').notNull(),
  searchVector: tsvector('search_vector').notNull(),
}, table => [index('idx_chunks_fts_knowledge_base').on(table.knowledgeBaseId), index('idx_chunks_fts_vector').using('gin', table.searchVector)]);

export const threads = pgTable('threads', {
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
  index('idx_threads_updated').on(table.updatedAt.desc()),
  index('idx_threads_workspace_updated').on(table.workspaceId, table.updatedAt.desc(), table.id.desc()),
]);

export const messages = pgTable('messages', {
  id: text('id').primaryKey(),
  threadId: text('thread_id').notNull().references(() => threads.id, { onDelete: 'cascade' }),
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
}, table => [index('idx_messages_thread').on(table.threadId, table.createdAt)]);

export const pluginFiles = pgTable('plugin_files', {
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

export const notes = pgTable('notes', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  createdBy: text('created_by').notNull(),
  title: text('title').notNull(),
  content: text('content').notNull(),
  sourceThreadId: text('source_thread_id'),
  linkedKnowledgeBaseId: text('linked_knowledge_base_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const syncEntityVersions = pgTable('sync_entity_versions', {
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

export const syncChanges = pgTable('sync_changes', {
  sequence: bigserial('sequence', { mode: 'number' }).primaryKey(),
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
  check('sync_changes_operation_check', sql`${table.operation} IN ('upsert', 'delete')`),
]);

export const syncConflicts = pgTable('sync_conflicts', {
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
  index('idx_sync_conflicts_workspace').on(table.workspaceId, table.detectedAt.desc()),
  check('sync_conflicts_resolution_check', sql`${table.resolution} IS NULL OR ${table.resolution} IN ('local', 'remote', 'merged', 'manual')`),
]);

export const syncRemoteReceipts = pgTable('sync_remote_receipts', {
  changeId: text('change_id').primaryKey(),
  workspaceId: text('workspace_id').notNull().default(''),
  status: text('status').notNull(),
  localChangeId: text('local_change_id'),
  conflictId: text('conflict_id'),
  receivedAt: text('received_at').notNull(),
}, table => [check('sync_remote_receipts_status_check', sql`${table.status} IN ('applied', 'conflict')`)]);

export const syncDevices = pgTable('sync_devices', {
  deviceId: text('device_id').notNull(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  status: text('status').notNull(),
  createdAt: text('created_at').notNull(),
  lastSeenAt: text('last_seen_at').notNull(),
  trustedAt: text('trusted_at'),
  revokedAt: text('revoked_at'),
}, table => [
  primaryKey({ name: 'sync_devices_pk', columns: [table.deviceId, table.userId] }),
  index('idx_sync_devices_user_status').on(table.userId, table.status, table.lastSeenAt.desc()),
  check('sync_devices_status_check', sql`${table.status} IN ('pending', 'trusted', 'revoked')`),
]);

export const syncDeviceCursors = pgTable('sync_device_cursors', {
  deviceId: text('device_id').notNull(),
  userId: text('user_id').notNull(),
  workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  position: bigint('position', { mode: 'number' }).notNull().default(0),
  deliveredPosition: bigint('delivered_position', { mode: 'number' }).notNull().default(0),
  acknowledgedAt: text('acknowledged_at').notNull().default(''),
}, table => [
  primaryKey({ name: 'sync_device_cursors_pk', columns: [table.deviceId, table.userId, table.workspaceId] }),
  foreignKey({ columns: [table.deviceId, table.userId], foreignColumns: [syncDevices.deviceId, syncDevices.userId], name: 'sync_device_cursors_device_fk' }).onDelete('cascade'),
  check('sync_device_cursors_position_check', sql`${table.position} >= 0 AND ${table.deliveredPosition} >= 0`),
]);

export const documentImages = pgTable('document_images', {
  id: text('id').primaryKey(),
  knowledgeBaseId: text('knowledge_base_id').notNull().references(() => knowledgeBases.id, { onDelete: 'cascade' }),
  documentId: text('document_id').notNull().references(() => documents.id, { onDelete: 'cascade' }),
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
  index('idx_document_images_kb').on(table.knowledgeBaseId, table.createdAt.desc()),
  index('idx_document_images_doc').on(table.documentId, table.imageIndex),
]);

export const knowledgeBaseMindmaps = pgTable('knowledge_base_mindmaps', {
  knowledgeBaseId: text('knowledge_base_id').primaryKey().references(() => knowledgeBases.id, { onDelete: 'cascade' }),
  status: text('status').notNull(),
  model: text('model').notNull(),
  documentCount: integer('document_count').notNull().default(0),
  summary: text('summary').notNull().default(''),
  treeJson: text('tree_json').notNull(),
  errorMessage: text('error_message'),
  updatedAt: text('updated_at').notNull(),
});

export const documentMindmaps = pgTable('document_mindmaps', {
  documentId: text('document_id').primaryKey().references(() => documents.id, { onDelete: 'cascade' }),
  knowledgeBaseId: text('knowledge_base_id').notNull().references(() => knowledgeBases.id, { onDelete: 'cascade' }),
  status: text('status').notNull(),
  model: text('model').notNull(),
  chunkCount: integer('chunk_count').notNull().default(0),
  rootTitle: text('root_title').notNull().default(''),
  summary: text('summary').notNull().default(''),
  treeJson: text('tree_json').notNull(),
  errorMessage: text('error_message'),
  updatedAt: text('updated_at').notNull(),
}, table => [
  index('idx_document_mindmaps_kb').on(table.knowledgeBaseId, table.updatedAt.desc()),
]);

export const mcpServers = pgTable('mcp_servers', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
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
  index('idx_mcp_servers_workspace').on(table.workspaceId, table.updatedAt.desc()),
]);

export const apiKeys = pgTable('api_keys', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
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
  index('idx_api_keys_workspace').on(table.workspaceId, table.createdAt.desc()),
  index('idx_api_keys_hash').on(table.keyHash),
]);

export const iconAssets = pgTable('icon_assets', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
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
  index('idx_icon_assets_workspace').on(table.workspaceId, table.updatedAt.desc()),
  uniqueIndex('idx_icon_assets_workspace_slot')
    .on(table.workspaceId, table.slotKey)
    .where(sql`${table.slotKey} is not null and ${table.slotKey} <> ''`),
]);

export const postgresDrizzleSchema = {
  appSettings,
  users,
  workspaces,
  workspaceMembers,
  workspaceInvitations,
  knowledgeBases,
  pluginFiles,
  knowledgeBasePermissions,
  knowledgeBaseShareLinks,
  documents,
  documentChunks,
  documentImages,
  knowledgeBaseMindmaps,
  documentMindmaps,
  chunkEmbeddings,
  storageProviders,
  storageObjects,
  storageCleanupTasks,
  backgroundTasks,
  harnessRuns,
  harnessRunEvents,
  harnessToolApprovals,
  sourceMigrationEvents,
  chunksFts,
  threads,
  messages,
  notes,
  syncEntityVersions,
  syncChanges,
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
