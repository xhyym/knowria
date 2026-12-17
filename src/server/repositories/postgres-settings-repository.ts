import { eq } from 'drizzle-orm';
import type { GlobalModelSettings } from '../../shared/contracts.ts';
import { deleteCredential, getCredential, setCredential } from '../credential-store.ts';
import type { PostgresDrizzleDatabase } from '../database/postgres-drizzle.ts';
import { appSettings } from '../database/schema/postgres.ts';
import type { SettingsRepository } from './settings-repository.ts';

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
    const credentialName = `global.${key}`;
    if (endpoint) setCredential(credentialName, endpoint.apiKey);
    else deleteCredential(credentialName);
  }
}

/** PostgreSQL 只保存去密钥设置，模型 API 密钥继续由系统凭据库保护。 */
export class PostgresSettingsRepository implements SettingsRepository {
  constructor(
    private readonly database: PostgresDrizzleDatabase,
    private readonly initialSettings: GlobalModelSettings,
  ) {}

  async readGlobal(): Promise<GlobalModelSettings> {
    try {
      const [row] = await this.database.select({ valueJson: appSettings.valueJson })
        .from(appSettings).where(eq(appSettings.key, 'global_settings')).limit(1);
      if (!row) {
        storeApiKeys(this.initialSettings);
        await this.database.insert(appSettings).values({
          key: 'global_settings', valueJson: JSON.stringify(withoutApiKeys(this.initialSettings)),
          updatedAt: new Date().toISOString(),
        }).onConflictDoNothing();
        return this.readGlobal();
      }
      let settings: GlobalModelSettings;
      try {
        settings = JSON.parse(row.valueJson) as GlobalModelSettings;
      } catch (error) {
        throw new Error('PostgreSQL 全局模型设置 JSON 格式无效', { cause: error });
      }
      return restoreApiKeys(settings);
    } catch (error) {
      throw new Error('读取 PostgreSQL 全局模型设置失败', { cause: error });
    }
  }

  async saveGlobal(settings: GlobalModelSettings): Promise<GlobalModelSettings> {
    try {
      storeApiKeys(settings);
      await this.database.insert(appSettings).values({
        key: 'global_settings', valueJson: JSON.stringify(withoutApiKeys(settings)),
        updatedAt: new Date().toISOString(),
      }).onConflictDoUpdate({
        target: appSettings.key,
        set: { valueJson: JSON.stringify(withoutApiKeys(settings)), updatedAt: new Date().toISOString() },
      });
      return structuredClone(settings);
    } catch (error) {
      throw new Error('保存 PostgreSQL 全局模型设置失败', { cause: error });
    }
  }
}
