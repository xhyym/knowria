// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { listRemoteModels } from '../ai.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { listModelProviderIdsByCapability, requireModelCapability } from '../models/registry.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { readRuntimeSettings } from './settings-service.ts';

/** 查询模型提供方注册项，调用方可据此生成配置表单。 */
export function listAvailableModelProviders() {
  return listModelProviderIdsByCapability('chat');
}

/** 查询指定提供方的远端模型列表，显式校验提供方身份。 */
export async function listConfiguredRemoteModels(input: unknown) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const settings = await readRuntimeSettings();
  const providerId = typeof source.providerId === 'string' ? source.providerId : settings.chat.providerId ?? 'openai-compatible';
  requireModelCapability(providerId, 'model-list');
  const baseUrl = typeof source.baseUrl === 'string' ? source.baseUrl : settings.chat.baseUrl;
  const apiKey = typeof source.apiKey === 'string' && source.apiKey.trim() ? source.apiKey.trim() : settings.chat.apiKey;
  return listRemoteModels(baseUrl, apiKey, providerId, { timeoutMs: settings.chat.requestTimeoutMs });
}
