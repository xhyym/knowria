// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { AudioSpeechConfig, EmbeddingConfig, ProviderEndpointConfig, RemoteModelInfo } from '../../shared/contracts.ts';

export interface ModelToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface ModelToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ModelChatMessage {
  role: string;
  content: string | null;
  toolCalls?: ModelToolCall[];
  toolCallId?: string;
}

export type ModelStreamEvent =
  | { type: 'reasoning' | 'delta'; delta: string }
  | { type: 'tool_call'; toolCall: ModelToolCall };

/** 适配器只需实现其实际提供的能力，避免为接入单项能力伪造无关接口。 */
export interface ModelProvider {
  readonly id: string;
  listModels?(baseUrl: string, apiKey: string, options?: { signal?: AbortSignal }): Promise<RemoteModelInfo[]>;
  embedTexts?(config: EmbeddingConfig, texts: string[], options?: { signal?: AbortSignal }): Promise<number[][]>;
  rerankDocuments?(config: ProviderEndpointConfig, query: string, documents: string[], topN: number, options?: { signal?: AbortSignal }): Promise<Array<{ index: number; score: number }>>;
  understandImage?(config: ProviderEndpointConfig, bytes: Uint8Array, mimeType: string, options?: { signal?: AbortSignal }): Promise<string>;
  transcribeAudio?(config: ProviderEndpointConfig, bytes: Uint8Array, mimeType: string, fileName: string, options?: { signal?: AbortSignal }): Promise<string>;
  synthesizeSpeech?(config: AudioSpeechConfig, text: string, options?: { signal?: AbortSignal }): Promise<{ bytes: Uint8Array; mimeType: string }>;
  streamChatCompletion?(config: ProviderEndpointConfig, messages: ModelChatMessage[], options?: { enableThinking?: boolean; signal?: AbortSignal; tools?: ModelToolDefinition[] }): AsyncGenerator<ModelStreamEvent>;
}

export type ModelCapability = 'model-list' | 'embedding' | 'reranker' | 'image-understanding' | 'audio-transcription' | 'audio-speech' | 'chat';
