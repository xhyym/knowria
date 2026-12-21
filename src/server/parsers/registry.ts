// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ContentParser, ContentParserServices, ParsedContent } from './types.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { PlainTextParser } from './plain-text-parser.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { WebPageParser } from './web-page-parser.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { PdfParser } from './pdf-parser.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { DocxParser } from './docx-parser.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { XlsxParser } from './xlsx-parser.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { PptxParser } from './pptx-parser.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { ImageParser } from './image-parser.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { AudioParser } from './audio-parser.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { VideoParser } from './video-parser.ts';

const contentParsers: ContentParser[] = [];

export function registerContentParser(parser: ContentParser): void {
  if (!parser.id.trim()) throw new Error('内容解析器 ID 不能为空');
  if (contentParsers.some(candidate => candidate.id === parser.id)) throw new Error(`内容解析器 ID 已注册：${parser.id}`);
  contentParsers.push(parser);
}

registerContentParser(new WebPageParser());
registerContentParser(new PdfParser());
registerContentParser(new DocxParser());
registerContentParser(new XlsxParser());
registerContentParser(new PptxParser());
registerContentParser(new ImageParser());
registerContentParser(new AudioParser());
registerContentParser(new VideoParser());
registerContentParser(new PlainTextParser());

export async function parseContent(source: string, mimeType: string, bytes?: Uint8Array, services: ContentParserServices = {}): Promise<ParsedContent> {
  const parser = contentParsers.find(candidate => candidate.supports(mimeType));
  if (!parser) throw new Error(`暂不支持此内容类型：${mimeType}`);
  return parser.parse({ source, mimeType, services, ...(bytes ? { bytes } : {}) });
}
