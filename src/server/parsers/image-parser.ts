// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ContentParser, ContentParserInput, ParsedContent } from './types.ts';

const SUPPORTED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_IMAGE_DESCRIPTION_CHARACTERS = 120_000;

function matchesImageSignature(bytes: Uint8Array, mimeType: string): boolean {
  if (mimeType === 'image/png') return bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((value, index) => bytes[index] === value);
  if (mimeType === 'image/jpeg') return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  return mimeType === 'image/webp' && bytes.length >= 12
    && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF'
    && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP';
}

/** 将受支持的图片交给用户已配置的视觉模型，索引只保存提取后的文字。 */
export class ImageParser implements ContentParser {
  readonly id = 'image-understanding-v1';

  supports(mimeType: string): boolean {
    return SUPPORTED_IMAGE_TYPES.has(mimeType);
  }

  async parse(input: ContentParserInput): Promise<ParsedContent> {
    if (!SUPPORTED_IMAGE_TYPES.has(input.mimeType)) throw new Error(`图片格式暂不支持：${input.mimeType}`);
    if (!input.bytes || input.bytes.byteLength === 0) throw new Error('图片文件内容为空或缺失');
    if (input.bytes.byteLength > MAX_IMAGE_BYTES) throw new Error(`图片超过 ${MAX_IMAGE_BYTES / 1024 / 1024} MiB 的模型处理上限`);
    if (!matchesImageSignature(input.bytes, input.mimeType)) throw new Error('文件内容与图片类型不匹配');
    if (!input.services.understandImage) throw new Error('图片解析需要先在“模型与设置”中启用图像理解服务');
    if (input.services.signal?.aborted) throw new Error('文档导入任务已取消', { cause: input.services.signal.reason });
    const content = (await input.services.understandImage(input.bytes, input.mimeType)).trim();
    if (input.services.signal?.aborted) throw new Error('文档导入任务已取消', { cause: input.services.signal.reason });
    if (!content) throw new Error('图像理解服务没有提取到可用内容');
    if (content.length > MAX_IMAGE_DESCRIPTION_CHARACTERS) throw new Error(`图片解析文本超过 ${MAX_IMAGE_DESCRIPTION_CHARACTERS} 个字符限制`);
    return { parserId: this.id, content, mimeType: 'text/plain' };
  }
}
