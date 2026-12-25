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
  const baseUrl = typeof source.baseUrl === 'string' && source.baseUrl.trim() ? source.baseUrl.trim() : settings.chat.baseUrl;
  if (!baseUrl.trim()) throw new Error('请先配置对话模型服务地址');
  // 仅当目标地址与已保存对话端点一致时才允许复用凭据库中的密钥，避免向其他地址泄露凭据。
  const normalizeBase = (value: string): string => value.trim().replace(/\/+$/, '');
  const sameEndpoint = normalizeBase(baseUrl) === normalizeBase(settings.chat.baseUrl);
  const apiKey = typeof source.apiKey === 'string' && source.apiKey.trim() ? source.apiKey.trim() : (sameEndpoint ? settings.chat.apiKey : '');
  return listRemoteModels(baseUrl, apiKey, providerId, { timeoutMs: settings.chat.requestTimeoutMs });
}
