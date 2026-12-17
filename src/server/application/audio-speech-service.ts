// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { synthesizeSpeech as requestSpeechAudio } from '../ai.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { readRuntimeSettings } from './settings-service.ts';

export const MAX_AUDIO_SPEECH_TEXT_CHARACTERS = 4_000;

/** 按用户配置调用语音合成端点，不保存输入文本或生成音频。 */
export async function synthesizeUserSpeech(text: string, options: { signal?: AbortSignal } = {}): Promise<{ bytes: Uint8Array; mimeType: string }> {
  const normalizedText = text.trim();
  if (!normalizedText) throw new Error('语音朗读文本不能为空');
  if (normalizedText.length > MAX_AUDIO_SPEECH_TEXT_CHARACTERS) throw new Error(`语音朗读文本不能超过 ${MAX_AUDIO_SPEECH_TEXT_CHARACTERS} 个字符`);

  const configuration = (await readRuntimeSettings()).audioSpeech;
  if (!configuration?.baseUrl.trim() || !configuration.model.trim() || !configuration.voice.trim()) {
    throw new Error('请先在「模型与全局设置」中配置语音合成服务');
  }
  return requestSpeechAudio(configuration, normalizedText, options);
}
