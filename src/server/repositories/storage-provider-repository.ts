// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { StorageProviderConfig } from '../../shared/contracts.ts';

/** 存储驱动配置的数据访问端口，密钥处理由适配器负责。 */
export interface StorageProviderRepository {
  list(): Promise<StorageProviderConfig[]>;
  findById(id: string): Promise<StorageProviderConfig | undefined>;
  save(config: StorageProviderConfig): Promise<StorageProviderConfig>;
  setDefault(id: string): Promise<StorageProviderConfig | undefined>;
  delete(id: string): Promise<boolean>;
}
