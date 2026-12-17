// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { BackgroundTask, StorageProviderConfig } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { StorageObjectRecord } from './storage-object-types.ts';

/** 文件存储迁移编排所需的元数据访问端口。 */
export interface StorageMigrationRepository {
  findProvider(id: string): Promise<StorageProviderConfig | undefined>;
  findActiveTask(sourceProviderId: string): Promise<BackgroundTask | undefined>;
  hasActiveTaskForProvider(providerId: string): Promise<boolean>;
  listObjects(providerId: string): Promise<StorageObjectRecord[]>;
  createTask(input: { sourceProviderId: string; targetProviderId: string; documentIds: string[] }): Promise<BackgroundTask | undefined>;
}
