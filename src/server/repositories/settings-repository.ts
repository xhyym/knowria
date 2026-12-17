// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { GlobalModelSettings } from '../../shared/contracts.ts';

/** 配置持久化端口，凭据安全存储由具体适配器负责。 */
export interface SettingsRepository {
  readGlobal(): Promise<GlobalModelSettings>;
  saveGlobal(settings: GlobalModelSettings): Promise<GlobalModelSettings>;
}
