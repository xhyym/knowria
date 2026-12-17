// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { SettingsRepository } from './settings-repository.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { GlobalModelSettings } from '../../shared/contracts.ts';
import { eq } from 'drizzle-orm';
import { deleteCredential, getCredential, setCredential } from '../credential-store.ts';
import { sqliteDrizzle } from '../database/sqlite-drizzle.ts';
import { appSettings } from '../database/schema/sqlite.ts';

const CREDENTIAL_KEYS = [
  'chat', 'chatFallback', 'toolSelectionModel', 'imageUnderstanding',
  'audioTranscription', 'audioSpeech', 'embedding', 'reranker',
] as const;

function withoutApiKeys(settings: GlobalModelSettings): GlobalModelSettings {
  const result = structuredClone(settings);
  for (const key of CREDENTIAL_KEYS) {
    const endpoint = result[key];
    if (endpoint) endpoint.apiKey = '';
  }
  return result;
}

function restoreApiKeys(settings: GlobalModelSettings): GlobalModelSettings {
  const result = structuredClone(settings);
  for (const key of CREDENTIAL_KEYS) {
    const endpoint = result[key];
    if (endpoint) endpoint.apiKey = getCredential(`global.${key}`) ?? '';
  }
  return result;
}

function storeApiKeys(settings: GlobalModelSettings): void {
  for (const key of CREDENTIAL_KEYS) {
    const endpoint = settings[key];
    if (endpoint) setCredential(`global.${key}`, endpoint.apiKey);
    else deleteCredential(`global.${key}`);
  }
}

/** 保留 SQLite 配置与系统凭据库之间的既有读写行为。 */
export class SqliteSettingsRepository implements SettingsRepository {
  constructor(private readonly initialSettings: GlobalModelSettings) {}

  async readGlobal(): Promise<GlobalModelSettings> {
    try {
      const [row] = await sqliteDrizzle.select({ valueJson: appSettings.valueJson })
        .from(appSettings).where(eq(appSettings.key, 'global_settings')).limit(1);
      if (!row) {
        storeApiKeys(this.initialSettings);
        await sqliteDrizzle.insert(appSettings).values({
          key: 'global_settings', valueJson: JSON.stringify(withoutApiKeys(this.initialSettings)),
          updatedAt: new Date().toISOString(),
        }).onConflictDoNothing();
        return structuredClone(this.initialSettings);
      }
      let settings: GlobalModelSettings;
      try {
        settings = JSON.parse(row.valueJson) as GlobalModelSettings;
      } catch (error) {
        throw new Error('SQLite 全局模型设置 JSON 格式无效', { cause: error });
      }
      return restoreApiKeys(settings);
    } catch (error) {
      throw new Error('读取 SQLite 全局模型设置失败', { cause: error });
    }
  }

  async saveGlobal(settings: GlobalModelSettings): Promise<GlobalModelSettings> {
    try {
      storeApiKeys(settings);
      const valueJson = JSON.stringify(withoutApiKeys(settings));
      await sqliteDrizzle.insert(appSettings).values({
        key: 'global_settings', valueJson, updatedAt: new Date().toISOString(),
      }).onConflictDoUpdate({
        target: appSettings.key,
        set: { valueJson, updatedAt: new Date().toISOString() },
      });
      return structuredClone(settings);
    } catch (error) {
      throw new Error('保存 SQLite 全局模型设置失败', { cause: error });
    }
  }
}
