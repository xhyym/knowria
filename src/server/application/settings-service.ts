// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { AudioSpeechConfig, GlobalModelSettings } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { requireModelCapability } from '../models/registry.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { settingsRepository } from '../repositories/index.ts';
import { readEffectiveModelSettings } from './model-config-service.ts';

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function stringValue(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function mergeEndpointSettings<T extends GlobalModelSettings['chat']>(incoming: unknown, current: T, capability: 'chat' | 'embedding' | 'reranker' | 'image-understanding' | 'audio-transcription' | 'audio-speech'): T {
  const source = objectValue(incoming);
  const providerId = stringValue(source.providerId, current.providerId ?? 'openai-compatible');
  requireModelCapability(providerId, capability);
  const requestTimeoutMs = typeof source.requestTimeoutMs === 'number' ? source.requestTimeoutMs : current.requestTimeoutMs;
  if (requestTimeoutMs !== undefined && (!Number.isInteger(requestTimeoutMs) || requestTimeoutMs < 5_000 || requestTimeoutMs > 300_000)) throw new Error('模型端点超时必须是 5000 到 300000 毫秒之间的整数');
  return {
    providerId,
    baseUrl: stringValue(source.baseUrl, current.baseUrl),
    apiKey: stringValue(source.apiKey, '').trim() || current.apiKey,
    model: stringValue(source.model, current.model),
    ...(requestTimeoutMs === undefined ? {} : { requestTimeoutMs }),
    ...(typeof source.dimensions === 'number' ? { dimensions: source.dimensions } : {}),
    ...('voice' in current && typeof current.voice === 'string' ? { voice: stringValue(source.voice, current.voice) } : {}),
  } as T;
}

export async function readPublicSettings(): Promise<GlobalModelSettings> {
  const settings = await readEffectiveModelSettings();
  const publicEndpoint = <T extends GlobalModelSettings['chat']>(endpoint: T): T => ({ ...endpoint, apiKey: '', apiKeyConfigured: Boolean(endpoint.apiKey) });
  return {
    chat: publicEndpoint(settings.chat),
    ...(settings.chatFallback ? { chatFallback: publicEndpoint(settings.chatFallback) } : {}),
    ...(settings.toolSelectionModel ? { toolSelectionModel: publicEndpoint(settings.toolSelectionModel) } : {}),
    ...(settings.imageUnderstanding ? { imageUnderstanding: publicEndpoint(settings.imageUnderstanding) } : {}),
    ...(settings.audioTranscription ? { audioTranscription: publicEndpoint(settings.audioTranscription) } : {}),
    ...(settings.audioSpeech ? { audioSpeech: publicEndpoint(settings.audioSpeech) } : {}),
    chatRetryCount: settings.chatRetryCount ?? 1,
    chatTimeoutMs: settings.chatTimeoutMs ?? 90_000,
    embedding: publicEndpoint(settings.embedding),
    reranker: publicEndpoint(settings.reranker),
  };
}

/** 读取内部模型调用所需配置，调用方必须确保不会将密钥返回给客户端。 */
export async function readRuntimeSettings(): Promise<GlobalModelSettings> {
  return readEffectiveModelSettings();
}

export async function updateSettings(input: unknown): Promise<GlobalModelSettings> {
  const source = objectValue(input);
  const current = await settingsRepository.readGlobal();
  const settings: GlobalModelSettings = {
    chat: mergeEndpointSettings(source.chat, current.chat, 'chat'),
    ...(source.chatFallback === null
      ? {}
      : source.chatFallback && typeof source.chatFallback === 'object'
        ? { chatFallback: mergeEndpointSettings(source.chatFallback, current.chatFallback ?? { providerId: 'openai-compatible', baseUrl: '', apiKey: '', model: '' }, 'chat') }
        : current.chatFallback ? { chatFallback: current.chatFallback } : {}),
    ...(source.toolSelectionModel === null
      ? {}
      : source.toolSelectionModel && typeof source.toolSelectionModel === 'object'
        ? { toolSelectionModel: mergeEndpointSettings(source.toolSelectionModel, current.toolSelectionModel ?? { providerId: 'openai-compatible', baseUrl: '', apiKey: '', model: '' }, 'chat') }
        : current.toolSelectionModel ? { toolSelectionModel: current.toolSelectionModel } : {}),
    ...(source.imageUnderstanding === null
      ? {}
      : source.imageUnderstanding && typeof source.imageUnderstanding === 'object'
        ? { imageUnderstanding: mergeEndpointSettings(source.imageUnderstanding, current.imageUnderstanding ?? { providerId: 'openai-compatible', baseUrl: '', apiKey: '', model: '' }, 'image-understanding') }
        : current.imageUnderstanding ? { imageUnderstanding: current.imageUnderstanding } : {}),
    ...(source.audioTranscription === null
      ? {}
      : source.audioTranscription && typeof source.audioTranscription === 'object'
        ? { audioTranscription: mergeEndpointSettings(source.audioTranscription, current.audioTranscription ?? { providerId: 'openai-compatible', baseUrl: '', apiKey: '', model: '' }, 'audio-transcription') }
        : current.audioTranscription ? { audioTranscription: current.audioTranscription } : {}),
    ...(source.audioSpeech === null
      ? {}
      : source.audioSpeech && typeof source.audioSpeech === 'object'
        ? { audioSpeech: mergeEndpointSettings<AudioSpeechConfig>(source.audioSpeech, current.audioSpeech ?? { providerId: 'openai-compatible', baseUrl: '', apiKey: '', model: '', voice: 'alloy' }, 'audio-speech') }
        : current.audioSpeech ? { audioSpeech: current.audioSpeech } : {}),
    chatRetryCount: typeof source.chatRetryCount === 'number' ? source.chatRetryCount : current.chatRetryCount ?? 1,
    chatTimeoutMs: typeof source.chatTimeoutMs === 'number' ? source.chatTimeoutMs : current.chatTimeoutMs ?? 90_000,
    embedding: mergeEndpointSettings(source.embedding, current.embedding, 'embedding'),
    reranker: mergeEndpointSettings(source.reranker, current.reranker, 'reranker'),
  };
  const retryCount = settings.chatRetryCount ?? 1;
  const timeoutMs = settings.chatTimeoutMs ?? 90_000;
  const embeddingDimensions = settings.embedding.dimensions;
  if (!Number.isInteger(retryCount) || retryCount < 0 || retryCount > 3) throw new Error('聊天模型重试次数必须是 0 到 3 之间的整数');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 5_000 || timeoutMs > 300_000) throw new Error('聊天模型超时必须是 5000 到 300000 毫秒之间的整数');
  if (!Number.isInteger(embeddingDimensions) || (embeddingDimensions !== 0 && (embeddingDimensions < 64 || embeddingDimensions > 4096))) throw new Error('Embedding 维度必须设为自动（0）或 64 到 4096 之间的整数');
  if (settings.chatFallback && (!settings.chatFallback.baseUrl.trim() || !settings.chatFallback.model.trim())) throw new Error('备用聊天模型需要配置服务地址和模型名称');
  if (settings.toolSelectionModel && (!settings.toolSelectionModel.baseUrl.trim() || !settings.toolSelectionModel.model.trim())) throw new Error('工具决策模型需要配置服务地址和模型名称');
  if (settings.imageUnderstanding && (!settings.imageUnderstanding.baseUrl.trim() || !settings.imageUnderstanding.model.trim())) throw new Error('图像理解服务需要配置服务地址和模型名称');
  if (settings.audioTranscription && (!settings.audioTranscription.baseUrl.trim() || !settings.audioTranscription.model.trim())) throw new Error('音频转写服务需要配置服务地址和模型名称');
  if (settings.audioSpeech && (!settings.audioSpeech.baseUrl.trim() || !settings.audioSpeech.model.trim() || !settings.audioSpeech.voice.trim() || settings.audioSpeech.voice.length > 100)) throw new Error('语音合成服务需要配置服务地址、模型名称和有效音色');
  // 向后兼容：若旧客户端仍通过 PUT /api/settings 修改模型配置，按角色差异安全合并到统一配置文档，保留既有 Profile 分组与凭据。
  const savedLegacy = await settingsRepository.saveGlobal(settings);
  const currentDoc = await settingsRepository.readModelConfigurationDoc();
  if (currentDoc && currentDoc.source === 'local') {
    const { mergeLegacySettingsIntoConfiguration } = await import('../models/model-config-domain.ts');
    const merged = mergeLegacySettingsIntoConfiguration(currentDoc, savedLegacy);
    await settingsRepository.saveModelConfigurationDoc(merged);
  }
  const saved = savedLegacy;
  return {
    chat: { ...saved.chat, apiKey: '', apiKeyConfigured: Boolean(saved.chat.apiKey) },
    ...(saved.chatFallback ? { chatFallback: { ...saved.chatFallback, apiKey: '', apiKeyConfigured: Boolean(saved.chatFallback.apiKey) } } : {}),
    ...(saved.toolSelectionModel ? { toolSelectionModel: { ...saved.toolSelectionModel, apiKey: '', apiKeyConfigured: Boolean(saved.toolSelectionModel.apiKey) } } : {}),
    ...(saved.imageUnderstanding ? { imageUnderstanding: { ...saved.imageUnderstanding, apiKey: '', apiKeyConfigured: Boolean(saved.imageUnderstanding.apiKey) } } : {}),
    ...(saved.audioTranscription ? { audioTranscription: { ...saved.audioTranscription, apiKey: '', apiKeyConfigured: Boolean(saved.audioTranscription.apiKey) } } : {}),
    ...(saved.audioSpeech ? { audioSpeech: { ...saved.audioSpeech, apiKey: '', apiKeyConfigured: Boolean(saved.audioSpeech.apiKey) } } : {}),
    chatRetryCount: saved.chatRetryCount,
    chatTimeoutMs: saved.chatTimeoutMs,
    embedding: { ...saved.embedding, apiKey: '', apiKeyConfigured: Boolean(saved.embedding.apiKey) },
    reranker: { ...saved.reranker, apiKey: '', apiKeyConfigured: Boolean(saved.reranker.apiKey) },
  };
}
