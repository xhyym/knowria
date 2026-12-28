import { settingsRepository } from '../repositories/index.ts';
import type { PluginSettings } from './types.ts';

const APP_SETTING_KEY = 'plugin_settings';
export const DEFAULT_PLUGIN_SETTINGS: PluginSettings = {
  disabledPluginIds: [],
  sandboxTimeoutSeconds: 30,
};

export async function readPluginSettings(): Promise<PluginSettings> {
  try {
    const raw = await settingsRepository.readAppSettingDoc(APP_SETTING_KEY);
    if (!raw || typeof raw !== 'object') return { ...DEFAULT_PLUGIN_SETTINGS };
    const doc = raw as Record<string, unknown>;
    const disabled = Array.isArray(doc.disabledPluginIds)
      ? doc.disabledPluginIds.filter((v): v is string => typeof v === 'string' && v.length > 0 && v.length < 64)
      : [];
    const timeout = typeof doc.sandboxTimeoutSeconds === 'number' && Number.isFinite(doc.sandboxTimeoutSeconds)
      ? Math.min(120, Math.max(5, Math.round(doc.sandboxTimeoutSeconds)))
      : DEFAULT_PLUGIN_SETTINGS.sandboxTimeoutSeconds;
    return { disabledPluginIds: [...new Set(disabled)], sandboxTimeoutSeconds: timeout };
  } catch {
    return { ...DEFAULT_PLUGIN_SETTINGS };
  }
}

export async function savePluginSettings(input: Partial<PluginSettings>): Promise<PluginSettings> {
  const current = await readPluginSettings();
  const next: PluginSettings = {
    disabledPluginIds: Array.isArray(input.disabledPluginIds)
      ? [...new Set(input.disabledPluginIds.filter((v): v is string => typeof v === 'string' && v.trim().length > 0))].slice(0, 50)
      : current.disabledPluginIds,
    sandboxTimeoutSeconds: typeof input.sandboxTimeoutSeconds === 'number' && Number.isFinite(input.sandboxTimeoutSeconds)
      ? Math.min(120, Math.max(5, Math.round(input.sandboxTimeoutSeconds)))
      : current.sandboxTimeoutSeconds,
  };
  await settingsRepository.saveAppSettingDoc(APP_SETTING_KEY, next);
  return next;
}
