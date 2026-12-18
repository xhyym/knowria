// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ContentParser, ContentParserInput, ExtractedDocumentImage, ParsedContent } from './types.ts';

const MAX_INLINE_IMAGES = 20;
const MIN_INLINE_IMAGE_BYTES = 1024;
const MAX_SINGLE_INLINE_IMAGE_BYTES = 5 * 1024 * 1024;
const DATA_IMAGE_PATTERN = /(?:!\[([^\]]*)\]\()?\s*data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\s]+)\)?/giu;

function extractInlineBase64Images(text: string): { cleanedContent: string; images: ExtractedDocumentImage[] } {
  const images: ExtractedDocumentImage[] = [];
  const cleanedContent = text.replace(DATA_IMAGE_PATTERN, (fullMatch, altText: string | undefined, ext: string, rawBase64: string) => {
    if (images.length >= MAX_INLINE_IMAGES) return fullMatch;
    const compact = rawBase64.replace(/\s+/gu, '');
    if (!compact || compact.length > MAX_SINGLE_INLINE_IMAGE_BYTES * 1.4) return fullMatch;
    try {
      const buf = Buffer.from(compact, 'base64');
      if (buf.byteLength < MIN_INLINE_IMAGE_BYTES || buf.byteLength > MAX_SINGLE_INLINE_IMAGE_BYTES) {
        return fullMatch;
      }
      const lowerExt = ext.toLowerCase();
      const mimeType: 'image/png' | 'image/jpeg' | 'image/webp' =
        lowerExt === 'png' ? 'image/png' : lowerExt === 'webp' ? 'image/webp' : 'image/jpeg';
      const index = images.length + 1;
      const caption = altText?.trim() || undefined;
      images.push({
        bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
        mimeType,
        imageIndex: index,
        caption,
      });
      return caption ? `[图片 #${index}：${caption}]` : `[图片 #${index}]`;
    } catch {
      return fullMatch;
    }
  });
  return { cleanedContent, images };
}

export class PlainTextParser implements ContentParser {
  readonly id = 'plain-text-v2';

  supports(mimeType: string): boolean {
    return (mimeType.startsWith('text/') && mimeType !== 'text/html') || mimeType === 'application/json';
  }

  async parse(input: ContentParserInput): Promise<ParsedContent> {
    let content = input.source;
    if (input.bytes) {
      try { content = new TextDecoder('utf-8', { fatal: true }).decode(input.bytes); }
      catch (error) { throw new Error('文本文件不是有效的 UTF-8 编码', { cause: error }); }
    }
    if (content.includes('\u0000')) throw new Error('文本文件包含无效的二进制内容');
    const normalized = content.replace(/\r\n?/gu, '\n').trim();
    const { cleanedContent, images } = extractInlineBase64Images(normalized);
    return {
      parserId: this.id,
      content: cleanedContent.trim() || normalized,
      mimeType: input.mimeType,
      ...(images.length > 0 ? { extractedImages: images } : {}),
    };
  }
}
