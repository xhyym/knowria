// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { GlobalModelSettings } from '../../shared/contracts.ts';
import type { ModelConfiguration } from '../../shared/contracts.ts';

/** 配置持久化端口，凭据安全存储由具体适配器负责。 */
export interface SettingsRepository {
  readGlobal(): Promise<GlobalModelSettings>;
  saveGlobal(settings: GlobalModelSettings): Promise<GlobalModelSettings>;
  /** 读取统一模型配置文档（Profile + 角色绑定结构），未初始化时返回 undefined */
  readModelConfigurationDoc(): Promise<ModelConfiguration | undefined>;
  /** 持久化统一模型配置文档（密钥已剥离到凭据库，文档内只存非敏感字段） */
  saveModelConfigurationDoc(config: ModelConfiguration): Promise<ModelConfiguration>;
  /** 读取独立键值的非敏感 JSON 设置文档（如节日主题偏好），不污染全局模型配置 */
  readAppSettingDoc(key: string): Promise<unknown | undefined>;
  saveAppSettingDoc(key: string, value: unknown): Promise<void>;
}
