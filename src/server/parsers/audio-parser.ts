import type { ContentParser, ContentParserInput, ParsedContent } from './types.ts';

const SUPPORTED_AUDIO_TYPES = new Set([
  'audio/aac', 'audio/flac', 'audio/m4a', 'audio/mp4', 'audio/mpeg', 'audio/mpga',
  'audio/ogg', 'audio/wav', 'audio/webm', 'audio/x-m4a', 'audio/x-wav',
]);
const MAX_AUDIO_BYTES = 24_000_000;

function matchesAudioSignature(bytes: Uint8Array, mimeType: string): boolean {
  if (mimeType === 'audio/wav' || mimeType === 'audio/x-wav') {
    return bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.subarray(8, 12)) === 'WAVE';
  }
  if (mimeType === 'audio/mpeg' || mimeType === 'audio/mpga') {
    return bytes.length >= 3 && (String.fromCharCode(...bytes.subarray(0, 3)) === 'ID3' || (bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0));
  }
  if (mimeType === 'audio/flac') return bytes.length >= 4 && String.fromCharCode(...bytes.subarray(0, 4)) === 'fLaC';
  if (mimeType === 'audio/ogg') return bytes.length >= 4 && String.fromCharCode(...bytes.subarray(0, 4)) === 'OggS';
  if (mimeType === 'audio/webm') return bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
  if (mimeType === 'audio/aac') return bytes.length >= 2 && bytes[0] === 0xff && (bytes[1]! & 0xf6) === 0xf0;
  if (mimeType === 'audio/m4a' || mimeType === 'audio/mp4' || mimeType === 'audio/x-m4a') {
    return bytes.length >= 12 && String.fromCharCode(...bytes.subarray(4, 8)) === 'ftyp';
  }
  return false;
}

function extensionForMimeType(mimeType: string): string {
  if (mimeType === 'audio/wav' || mimeType === 'audio/x-wav') return 'wav';
  if (mimeType === 'audio/flac') return 'flac';
  if (mimeType === 'audio/ogg') return 'ogg';
  if (mimeType === 'audio/webm') return 'webm';
  if (mimeType === 'audio/aac') return 'aac';
  if (mimeType === 'audio/m4a' || mimeType === 'audio/mp4' || mimeType === 'audio/x-m4a') return 'm4a';
  return 'mp3';
}

/** 将常见录音格式交给独立配置的音频转写服务，并把文本结果写入索引。 */
export class AudioParser implements ContentParser {
  readonly id = 'audio-transcription-v1';

  supports(mimeType: string): boolean {
    return SUPPORTED_AUDIO_TYPES.has(mimeType);
  }

  async parse(input: ContentParserInput): Promise<ParsedContent> {
    if (!SUPPORTED_AUDIO_TYPES.has(input.mimeType)) throw new Error(`音频格式暂不支持：${input.mimeType}`);
    if (!input.bytes || input.bytes.byteLength === 0) throw new Error('音频文件内容为空或缺失');
    if (input.bytes.byteLength > MAX_AUDIO_BYTES) throw new Error(`音频超过 ${MAX_AUDIO_BYTES / 1_000_000} MB 的转写服务上限`);
    if (!matchesAudioSignature(input.bytes, input.mimeType)) throw new Error('文件内容与音频类型不匹配');
    if (input.services.signal?.aborted) throw new Error('文档导入任务已取消', { cause: input.services.signal.reason });
    if (!input.services.transcribeAudio) throw new Error('音频解析需要先在“模型与设置”中配置语音转写服务');
    const fileName = input.source.trim() || `audio.${extensionForMimeType(input.mimeType)}`;
    const transcript = (await input.services.transcribeAudio(input.bytes, input.mimeType, fileName)).trim();
    if (input.services.signal?.aborted) throw new Error('文档导入任务已取消', { cause: input.services.signal.reason });
    if (!transcript) throw new Error('语音转写服务没有识别到可用内容');
    return { parserId: this.id, content: transcript, mimeType: 'text/plain' };
  }
}
