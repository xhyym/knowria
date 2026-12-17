import type { ContentParser, ContentParserInput, ParsedContent } from './types.ts';

const SUPPORTED_VIDEO_TYPES = new Set([
  'video/mp4', 'video/mpeg', 'video/ogg', 'video/quicktime', 'video/webm',
  'video/x-matroska', 'video/x-msvideo',
]);
const MAX_VIDEO_BYTES = 25 * 1024 * 1024;

function matchesVideoSignature(bytes: Uint8Array, mimeType: string): boolean {
  if (mimeType === 'video/mp4' || mimeType === 'video/quicktime') {
    return bytes.length >= 12 && String.fromCharCode(...bytes.subarray(4, 8)) === 'ftyp';
  }
  if (mimeType === 'video/webm' || mimeType === 'video/x-matroska') {
    return bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
  }
  if (mimeType === 'video/x-msvideo') {
    return bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.subarray(8, 12)) === 'AVI ';
  }
  if (mimeType === 'video/ogg') return bytes.length >= 4 && String.fromCharCode(...bytes.subarray(0, 4)) === 'OggS';
  return mimeType === 'video/mpeg' && bytes.length >= 4 && bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1;
}

function formatTimestamp(seconds: number): string {
  const totalSeconds = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const remainder = totalSeconds % 60;
  return hours > 0
    ? `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
    : `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
}

/** 从视频中提取可检索的语音转写与有时间位置的画面描述。 */
export class VideoParser implements ContentParser {
  readonly id = 'video-audio-keyframes-v1';

  supports(mimeType: string): boolean {
    return SUPPORTED_VIDEO_TYPES.has(mimeType);
  }

  async parse(input: ContentParserInput): Promise<ParsedContent> {
    if (!SUPPORTED_VIDEO_TYPES.has(input.mimeType)) throw new Error(`视频格式暂不支持：${input.mimeType}`);
    if (!input.bytes || input.bytes.byteLength === 0) throw new Error('视频文件内容为空或缺失');
    if (input.bytes.byteLength > MAX_VIDEO_BYTES) throw new Error(`视频超过 ${MAX_VIDEO_BYTES / 1024 / 1024} MiB 的处理上限`);
    if (!matchesVideoSignature(input.bytes, input.mimeType)) throw new Error('文件内容与视频类型不匹配');
    if (input.services.signal?.aborted) throw new Error('文档导入任务已取消', { cause: input.services.signal.reason });
    if (!input.services.extractVideoMedia) throw new Error('视频解析器未配置媒体提取服务');
    if (!input.services.transcribeAudio && !input.services.understandImage) {
      throw new Error('视频解析需要至少配置语音转写或图像理解服务');
    }

    const extracted = await input.services.extractVideoMedia(input.bytes, {
      includeAudio: input.services.transcribeAudio !== undefined,
      includeFrames: input.services.understandImage !== undefined,
    });
    const sections: string[] = [];
    if (extracted.audioBytes && input.services.transcribeAudio) {
      const transcript = (await input.services.transcribeAudio(extracted.audioBytes, 'audio/mpeg', 'video-audio.mp3')).trim();
      if (input.services.signal?.aborted) throw new Error('文档导入任务已取消', { cause: input.services.signal.reason });
      if (transcript) sections.push(`## 语音转写\n${transcript}`);
    }
    for (const frame of extracted.frames) {
      if (input.services.shouldCancel?.() || input.services.signal?.aborted) throw new Error('文档导入任务已取消');
      const description = input.services.understandImage
        ? (await input.services.understandImage(frame.bytes, 'image/jpeg')).trim()
        : '';
      if (description) sections.push(`## 画面 ${formatTimestamp(frame.timestampSeconds)}\n${description}`);
    }
    if (!sections.length) throw new Error('视频中没有提取到可检索的语音或画面内容');
    const content = sections.join('\n\n');
    if (content.length > 500_000) throw new Error('视频解析结果超过 500000 个字符限制');
    return { parserId: this.id, content, mimeType: 'text/plain' };
  }
}
