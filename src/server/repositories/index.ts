// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { PostgresDrizzleDatabase } from '../database/postgres-drizzle.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { RepositoryPort } from './async-contract.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { KnowledgeBaseRepository } from './knowledge-base-repository.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { DocumentRepository } from './document-repository.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { IndexRepository } from './index-repository.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { SettingsRepository } from './settings-repository.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { NoteRepository } from './note-repository.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ConversationRepository } from './conversation-repository.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { HarnessRepository } from './harness-repository.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { BackgroundTaskRepository } from './background-task-repository.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { StorageProviderRepository } from './storage-provider-repository.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { StorageMigrationRepository } from './storage-migration-repository.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { StorageObjectRepository } from './storage-object-repository.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { WorkspaceRepository } from './workspace-repository.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { UserRepository } from './user-repository.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { SyncRepository } from './sync-repository.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { SyncDeviceRepository } from './sync-device-repository.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { KnowledgeEnrichmentRepository } from './knowledge-enrichment-repository.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { KnowledgeBaseAccessRepository } from './knowledge-base-access-repository.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { McpIntegrationRepository } from './mcp-integration-repository.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { IconAssetRepository } from './icon-asset-repository.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { PluginFileRepository } from './plugin-file-repository.ts';

/** 应用端口在服务器启动时绑定到一个数据库实现，避免云端请求混用本地数据。 */
export let knowledgeBaseRepository: RepositoryPort<KnowledgeBaseRepository>;
export let documentRepository: RepositoryPort<DocumentRepository>;
export let indexRepository: RepositoryPort<IndexRepository>;
export let settingsRepository: RepositoryPort<SettingsRepository>;
export let noteRepository: RepositoryPort<NoteRepository>;
export let conversationRepository: RepositoryPort<ConversationRepository>;
export let harnessRepository: RepositoryPort<HarnessRepository>;
export let backgroundTaskRepository: RepositoryPort<BackgroundTaskRepository>;
export let storageProviderRepository: RepositoryPort<StorageProviderRepository>;
export let storageMigrationRepository: RepositoryPort<StorageMigrationRepository>;
export let storageObjectRepository: RepositoryPort<StorageObjectRepository>;
export let workspaceRepository: RepositoryPort<WorkspaceRepository>;
export let userRepository: RepositoryPort<UserRepository>;
export let syncRepository: RepositoryPort<SyncRepository>;
export let syncDeviceRepository: RepositoryPort<SyncDeviceRepository>;
export let knowledgeEnrichmentRepository: RepositoryPort<KnowledgeEnrichmentRepository>;
export let knowledgeBaseAccessRepository: RepositoryPort<KnowledgeBaseAccessRepository>;
export let mcpIntegrationRepository: RepositoryPort<McpIntegrationRepository>;
export let iconAssetRepository: RepositoryPort<IconAssetRepository>;
export let pluginFileRepository: RepositoryPort<PluginFileRepository>;

let configuredDriver: 'sqlite' | 'postgres' | undefined;

function ensureUnconfigured(driver: 'sqlite' | 'postgres'): void {
  if (configuredDriver) throw new Error(`仓储已绑定到 ${configuredDriver}，不能再次切换到 ${driver}`);
  configuredDriver = driver;
}

/** Electron 和本地 Web 使用 SQLite，适配器只在选择 SQLite 时加载。 */
export async function configureSqliteRepositories(): Promise<void> {
  ensureUnconfigured('sqlite');
  try {
    const [knowledgeBase, document, index, settings, note, conversation, harness, backgroundTask, storageProvider, storageMigration, storageObject, workspace, user, sync, syncDevice, enrichment, access, mcpIntegration, iconAsset, pluginFile] = await Promise.all([
      import('./sqlite-knowledge-base-repository.ts'),
      import('./sqlite-document-repository.ts'),
      import('./sqlite-index-repository.ts'),
      import('./sqlite-settings-repository.ts'),
      import('./sqlite-note-repository.ts'),
      import('./sqlite-conversation-repository.ts'),
      import('./sqlite-harness-repository.ts'),
      import('./sqlite-background-task-repository.ts'),
      import('./sqlite-storage-provider-repository.ts'),
      import('./sqlite-storage-migration-repository.ts'),
      import('./sqlite-storage-object-repository.ts'),
      import('./sqlite-workspace-repository.ts'),
      import('./sqlite-user-repository.ts'),
      import('./sqlite-sync-repository.ts'),
      import('./sqlite-sync-device-repository.ts'),
      import('./sqlite-knowledge-enrichment-repository.ts'),
      import('./sqlite-knowledge-base-access-repository.ts'),
      import('./sqlite-mcp-integration-repository.ts'),
      import('./sqlite-icon-asset-repository.ts'),
      import('./sqlite-plugin-file-repository.ts'),
    ]);
    const { database } = await import('../db.ts');
    knowledgeBaseRepository = new knowledgeBase.SqliteKnowledgeBaseRepository();
    documentRepository = new document.SqliteDocumentRepository();
    indexRepository = new index.SqliteIndexRepository();
    settingsRepository = new settings.SqliteSettingsRepository();
    noteRepository = new note.SqliteNoteRepository();
    conversationRepository = new conversation.SqliteConversationRepository();
    harnessRepository = new harness.SqliteHarnessRepository();
    backgroundTaskRepository = new backgroundTask.SqliteBackgroundTaskRepository();
    storageProviderRepository = new storageProvider.SqliteStorageProviderRepository();
    storageMigrationRepository = new storageMigration.SqliteStorageMigrationRepository();
    storageObjectRepository = new storageObject.SqliteStorageObjectRepository();
    workspaceRepository = new workspace.SqliteWorkspaceRepository();
    userRepository = new user.SqliteUserRepository();
    syncRepository = new sync.SqliteSyncRepository(database);
    syncDeviceRepository = new syncDevice.SqliteSyncDeviceRepository();
    knowledgeEnrichmentRepository = new enrichment.SqliteKnowledgeEnrichmentRepository();
    knowledgeBaseAccessRepository = new access.SqliteKnowledgeBaseAccessRepository();
    mcpIntegrationRepository = new mcpIntegration.SqliteMcpIntegrationRepository();
    iconAssetRepository = new iconAsset.SqliteIconAssetRepository();
    pluginFileRepository = new pluginFile.SqlitePluginFileRepository();
  } catch (error) {
    configuredDriver = undefined;
    throw new Error('初始化 SQLite 仓储失败', { cause: error });
  }
}

/** PostgreSQL 连接与迁移完成后一次性绑定全部云端仓储。 */
export async function configurePostgresRepositories(database: PostgresDrizzleDatabase): Promise<void> {
  ensureUnconfigured('postgres');
  try {
    const [knowledgeBase, document, index, settings, note, conversation, harness, backgroundTask, storageProvider, storageMigration, storageObject, workspace, user, sync, syncDevice, enrichment, access, mcpIntegration, iconAsset, pluginFile] = await Promise.all([
      import('./postgres-knowledge-base-repository.ts'),
      import('./postgres-document-repository.ts'),
      import('./postgres-index-repository.ts'),
      import('./postgres-settings-repository.ts'),
      import('./postgres-note-repository.ts'),
      import('./postgres-conversation-repository.ts'),
      import('./postgres-harness-repository.ts'),
      import('./postgres-background-task-repository.ts'),
      import('./postgres-storage-provider-repository.ts'),
      import('./postgres-storage-migration-repository.ts'),
      import('./postgres-storage-object-repository.ts'),
      import('./postgres-workspace-repository.ts'),
      import('./postgres-user-repository.ts'),
      import('./postgres-sync-repository.ts'),
      import('./postgres-sync-device-repository.ts'),
      import('./postgres-knowledge-enrichment-repository.ts'),
      import('./postgres-knowledge-base-access-repository.ts'),
      import('./postgres-mcp-integration-repository.ts'),
      import('./postgres-icon-asset-repository.ts'),
      import('./postgres-plugin-file-repository.ts'),
    ]);
    knowledgeBaseRepository = new knowledgeBase.PostgresKnowledgeBaseRepository(database);
    documentRepository = new document.PostgresDocumentRepository(database);
    indexRepository = new index.PostgresIndexRepository(database);
    settingsRepository = new settings.PostgresSettingsRepository(database);
    noteRepository = new note.PostgresNoteRepository(database);
    conversationRepository = new conversation.PostgresConversationRepository(database);
    harnessRepository = new harness.PostgresHarnessRepository(database);
    backgroundTaskRepository = new backgroundTask.PostgresBackgroundTaskRepository(database);
    storageProviderRepository = new storageProvider.PostgresStorageProviderRepository(database);
    storageMigrationRepository = new storageMigration.PostgresStorageMigrationRepository(database);
    storageObjectRepository = new storageObject.PostgresStorageObjectRepository(database);
    workspaceRepository = new workspace.PostgresWorkspaceRepository(database);
    userRepository = new user.PostgresUserRepository(database);
    syncRepository = new sync.PostgresSyncRepository(database);
    syncDeviceRepository = new syncDevice.PostgresSyncDeviceRepository(database);
    knowledgeEnrichmentRepository = new enrichment.PostgresKnowledgeEnrichmentRepository(database);
    knowledgeBaseAccessRepository = new access.PostgresKnowledgeBaseAccessRepository(database);
    mcpIntegrationRepository = new mcpIntegration.PostgresMcpIntegrationRepository(database);
    iconAssetRepository = new iconAsset.PostgresIconAssetRepository(database);
    pluginFileRepository = new pluginFile.PostgresPluginFileRepository(database);
  } catch (error) {
    configuredDriver = undefined;
    throw new Error('初始化 PostgreSQL 仓储失败', { cause: error });
  }
}
