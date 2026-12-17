// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ContentParser, ContentParserInput, ParsedContent } from './types.ts';

export class PlainTextParser implements ContentParser {
  readonly id = 'plain-text-v1';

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
    return { parserId: this.id, content: content.replace(/\r\n?/gu, '\n').trim(), mimeType: input.mimeType };
  }
}
