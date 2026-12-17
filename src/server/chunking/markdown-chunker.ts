// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ChunkingOptions, TextChunker } from './types.ts';

export class MarkdownChunker implements TextChunker {
  readonly id = 'markdown-heading-sentence-v1';

  chunk(text: string, options: ChunkingOptions): string[] {
    const normalized = text.replace(/\r\n?/gu, '\n').trim();
    if (!normalized) return [];
    const size = Math.max(1, Math.floor(options.chunkSize));
    const overlap = Math.max(0, Math.min(Math.floor(options.chunkOverlap), size - 1));
    const headingPath: string[] = [];
    const paragraphs: string[] = [];
    let paragraphLines: string[] = [];
    const flushParagraph = (): void => {
      const body = paragraphLines.join(' ').trim();
      paragraphLines = [];
      if (!body) return;
      const path = headingPath.filter(Boolean).join(' / ');
      paragraphs.push(path ? `${path}\n${body}` : body);
    };
    for (const line of normalized.split('\n')) {
      const heading = /^(#{1,6})\s+(.+?)\s*#*$/u.exec(line.trim());
      if (heading) {
        flushParagraph();
        const level = heading[1]!.length;
        headingPath.length = level - 1;
        headingPath[level - 1] = heading[2]!.trim();
      } else if (!line.trim()) flushParagraph();
      else paragraphLines.push(line.trim());
    }
    flushParagraph();
    const units: string[] = [];
    for (const paragraph of paragraphs) {
      const separator = paragraph.indexOf('\n');
      const path = separator >= 0 ? paragraph.slice(0, separator) : '';
      const body = separator >= 0 ? paragraph.slice(separator + 1) : paragraph;
      const pieces = body.split(/(?<=[。！？.!?])\s+|(?<=[。！？.!?])(?=[\u4e00-\u9fff])/u).filter(Boolean);
      const sentences = pieces.length === 0 ? [body] : pieces;
      units.push(...sentences.map(sentence => path ? `${path}\n${sentence}` : sentence));
    }
    const chunks: string[] = [];
    let current = '';
    const append = (unit: string): void => {
      if (unit.length > size && !current) {
        let offset = 0;
        while (offset < unit.length) {
          const part = unit.slice(offset, offset + size).trim();
          if (part) chunks.push(part);
          const nextOffset = offset + size - overlap;
          if (nextOffset <= offset) break;
          offset = nextOffset;
        }
        return;
      }
      if (!current) { current = unit; return; }
      if (current.length + 1 + unit.length <= size) { current += ` ${unit}`; return; }
      chunks.push(current.trim());
      const tail = current.slice(Math.max(0, current.length - overlap)).trim();
      current = tail ? `${tail} ${unit}` : unit;
      while (current.length > size) {
        chunks.push(current.slice(0, size).trim());
        current = current.slice(Math.max(1, size - overlap)).trim();
      }
    };
    for (const unit of units) append(unit);
    if (current.trim()) chunks.push(current.trim());
    return chunks.filter(Boolean);
  }
}

export const markdownChunker = new MarkdownChunker();
