// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { AudioSpeechConfig, EmbeddingConfig, ProviderEndpointConfig } from '../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { requireModelCapability } from './models/registry.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ModelChatMessage, ModelToolDefinition } from './models/types.ts';

function withRequestTimeout(signal: AbortSignal | undefined, timeoutMs: number | undefined, applyDefault = true): AbortSignal | undefined {
  if (timeoutMs === undefined && !applyDefault) return signal;
  const timeoutSignal = AbortSignal.timeout(Math.max(5_000, Math.min(300_000, Math.floor(timeoutMs ?? 90_000))));
  return signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
}

export const listRemoteModels = (baseUrl: string, apiKey: string, providerId?: string, options: { signal?: AbortSignal; timeoutMs?: number } = {}) =>
  requireModelCapability(providerId, 'model-list').listModels!(baseUrl, apiKey, { signal: withRequestTimeout(options.signal, options.timeoutMs) });

export const embedTexts = (config: EmbeddingConfig, texts: string[], options: { signal?: AbortSignal; timeoutMs?: number } = {}) =>
  requireModelCapability(config.providerId, 'embedding').embedTexts!(config, texts, { signal: withRequestTimeout(options.signal, options.timeoutMs ?? config.requestTimeoutMs) });

export const rerankDocuments = (config: ProviderEndpointConfig, query: string, documents: string[], topN: number, options: { signal?: AbortSignal; timeoutMs?: number } = {}) =>
  requireModelCapability(config.providerId, 'reranker').rerankDocuments!(config, query, documents, topN, { signal: withRequestTimeout(options.signal, options.timeoutMs ?? config.requestTimeoutMs) });

export const understandImage = (config: ProviderEndpointConfig, bytes: Uint8Array, mimeType: string, options: { signal?: AbortSignal } = {}) =>
  requireModelCapability(config.providerId, 'image-understanding').understandImage!(config, bytes, mimeType, { signal: withRequestTimeout(options.signal, config.requestTimeoutMs) });

export const transcribeAudio = (config: ProviderEndpointConfig, bytes: Uint8Array, mimeType: string, fileName: string, options: { signal?: AbortSignal } = {}) =>
  requireModelCapability(config.providerId, 'audio-transcription').transcribeAudio!(config, bytes, mimeType, fileName, { signal: withRequestTimeout(options.signal, config.requestTimeoutMs) });

export const synthesizeSpeech = (config: AudioSpeechConfig, text: string, options: { signal?: AbortSignal } = {}) =>
  requireModelCapability(config.providerId, 'audio-speech').synthesizeSpeech!(config, text, { signal: withRequestTimeout(options.signal, config.requestTimeoutMs) });

export const streamChatCompletion = (config: ProviderEndpointConfig, messages: ModelChatMessage[], options: { enableThinking?: boolean; signal?: AbortSignal; tools?: ModelToolDefinition[] } = {}) =>
  requireModelCapability(config.providerId, 'chat').streamChatCompletion!(config, messages, { ...options, signal: withRequestTimeout(options.signal, config.requestTimeoutMs, false) });
