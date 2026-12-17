// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { transcribeAudio } from '../ai.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { readRuntimeSettings } from './settings-service.ts';

/** 将用户录音转写为文本，服务端只返回文本，不保存录音副本。 */
export async function transcribeUserAudio(input: {
  bytes: Uint8Array;
  mimeType: string;
  fileName: string;
  signal?: AbortSignal;
}): Promise<string> {
  const configuration = (await readRuntimeSettings()).audioTranscription;
  if (!configuration?.baseUrl.trim() || !configuration.model.trim()) {
    throw new Error('请先在「模型与全局设置」中启用音频转写服务');
  }
  return transcribeAudio(configuration, input.bytes, input.mimeType, input.fileName, {
    ...(input.signal ? { signal: input.signal } : {}),
  });
}
