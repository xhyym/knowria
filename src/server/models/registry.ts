// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { OpenAiCompatibleProvider } from './providers/openai-compatible.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ModelCapability, ModelProvider } from './types.ts';

const providers = new Map<string, ModelProvider>();
const defaultProvider = new OpenAiCompatibleProvider();
providers.set(defaultProvider.id, defaultProvider);

/** 合并同一提供方分批注册的能力，同时保留 class 方法所需的实例上下文。 */
function mergeProviderCapabilities(provider: ModelProvider, existing?: ModelProvider): ModelProvider {
  return {
    id: provider.id,
    listModels: provider.listModels?.bind(provider) ?? existing?.listModels?.bind(existing),
    embedTexts: provider.embedTexts?.bind(provider) ?? existing?.embedTexts?.bind(existing),
    rerankDocuments: provider.rerankDocuments?.bind(provider) ?? existing?.rerankDocuments?.bind(existing),
    understandImage: provider.understandImage?.bind(provider) ?? existing?.understandImage?.bind(existing),
    transcribeAudio: provider.transcribeAudio?.bind(provider) ?? existing?.transcribeAudio?.bind(existing),
    synthesizeSpeech: provider.synthesizeSpeech?.bind(provider) ?? existing?.synthesizeSpeech?.bind(existing),
    streamChatCompletion: provider.streamChatCompletion?.bind(provider) ?? existing?.streamChatCompletion?.bind(existing),
  };
}

/** 允许新增厂商适配器注册，而不改动 RAG 与聊天业务流程。 */
export function registerModelProvider(provider: ModelProvider): void {
  if (!provider.id.trim()) throw new Error('模型适配器标识不能为空');
  const existing = providers.get(provider.id);
  providers.set(provider.id, mergeProviderCapabilities(provider, existing));
}

export function getModelProvider(providerId = 'openai-compatible'): ModelProvider {
  const provider = providers.get(providerId);
  if (!provider) throw new Error(`模型适配器未注册：${providerId}`);
  return provider;
}

export function listModelProviderIds(): string[] {
  return [...providers.keys()];
}

/** 确认指定提供方实现了某项能力，避免请求在远端调用时才失败。 */
export function requireModelCapability(providerId: string | undefined, capability: ModelCapability): ModelProvider {
  const provider = getModelProvider(providerId);
  const hasCapability = capability === 'model-list' ? typeof provider.listModels === 'function'
    : capability === 'embedding' ? typeof provider.embedTexts === 'function'
      : capability === 'reranker' ? typeof provider.rerankDocuments === 'function'
        : capability === 'image-understanding' ? typeof provider.understandImage === 'function'
          : capability === 'audio-transcription' ? typeof provider.transcribeAudio === 'function'
            : capability === 'audio-speech' ? typeof provider.synthesizeSpeech === 'function'
              : typeof provider.streamChatCompletion === 'function';
  if (!hasCapability) throw new Error(`模型适配器未提供所需能力：${providerId ?? 'openai-compatible'}（${capability}）`);
  return provider;
}

/** 列出已注册且实现指定能力的提供方，供配置与能力发现接口使用。 */
export function listModelProviderIdsByCapability(capability: ModelCapability): string[] {
  return [...providers.values()]
    .filter(provider => {
      if (capability === 'model-list') return typeof provider.listModels === 'function';
      if (capability === 'embedding') return typeof provider.embedTexts === 'function';
      if (capability === 'reranker') return typeof provider.rerankDocuments === 'function';
      if (capability === 'image-understanding') return typeof provider.understandImage === 'function';
      if (capability === 'audio-transcription') return typeof provider.transcribeAudio === 'function';
      if (capability === 'audio-speech') return typeof provider.synthesizeSpeech === 'function';
      return typeof provider.streamChatCompletion === 'function';
    })
    .map(provider => provider.id);
}
