import { createCanvas } from '@napi-rs/canvas';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ContentParser, ContentParserInput, ParsedContent } from './types.ts';

const MAX_PDF_PAGES = 1000;
const MAX_EXTRACTED_CHARACTERS = 10_000_000;
const MAX_OCR_PAGES = 100;
const MAX_RENDERED_PAGE_PIXELS = 2_000_000;

function readTextItem(item: unknown): string {
  if (!item || typeof item !== 'object' || !('str' in item) || typeof item.str !== 'string') return '';
  return `${item.str}${'hasEOL' in item && item.hasEOL === true ? '\n' : ''}`;
}

/** 使用 PDF.js 提取文本，对无文本层页面按需调用图像理解服务做 OCR。 */
export class PdfParser implements ContentParser {
  readonly id = 'pdfjs-text-image-ocr-v2';

  supports(mimeType: string): boolean {
    return mimeType === 'application/pdf';
  }

  async parse(input: ContentParserInput): Promise<ParsedContent> {
    if (!input.bytes || input.bytes.byteLength < 5) throw new Error('PDF 文件内容为空或缺失');
    const header = new TextDecoder('ascii').decode(input.bytes.subarray(0, 5));
    if (header !== '%PDF-') throw new Error('文件内容与 PDF 类型不匹配');

    const loadingTask = getDocument({ data: input.bytes, useSystemFonts: true });
    try {
      const document = await loadingTask.promise;
      if (document.numPages > MAX_PDF_PAGES) throw new Error(`PDF 页数超过 ${MAX_PDF_PAGES} 页限制`);
      const pages: string[] = [];
      let extractedCharacters = 0;
      let ocrPageCount = 0;
      const understandImage = input.services.understandImage;
      for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
        if (input.services.shouldCancel?.()) throw new Error('文档导入任务已取消');
        const page = await document.getPage(pageNumber);
        const textContent = await page.getTextContent();
        let pageText = textContent.items.map(readTextItem).join('').trim();
        const shouldRunOcr = understandImage !== undefined
          && (pageText.length === 0 || pageText.length < 20);
        if (shouldRunOcr) {
          ocrPageCount += 1;
          if (ocrPageCount > MAX_OCR_PAGES) throw new Error(`扫描 PDF 超过 ${MAX_OCR_PAGES} 页 OCR 限制，请拆分文件后导入`);
          if (!understandImage) throw new Error('PDF OCR 服务配置状态异常');
          const scaleOneViewport = page.getViewport({ scale: 1 });
          const scale = Math.min(2, Math.sqrt(MAX_RENDERED_PAGE_PIXELS / (scaleOneViewport.width * scaleOneViewport.height)));
          const viewport = page.getViewport({ scale });
          const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
          try {
            await page.render({ canvas: null, canvasContext: canvas.getContext('2d') as never, viewport }).promise;
            pageText = (await understandImage(canvas.toBuffer('image/png'), 'image/png')).trim();
          } catch (error) {
            throw new Error(`PDF 第 ${pageNumber} 页 OCR 失败：${error instanceof Error ? error.message : String(error)}`, { cause: error });
          } finally {
            canvas.width = 0;
            canvas.height = 0;
          }
        }
        if (input.services.shouldCancel?.()) throw new Error('文档导入任务已取消');
        extractedCharacters += pageText.length;
        if (extractedCharacters > MAX_EXTRACTED_CHARACTERS) {
          throw new Error(`PDF 提取文本超过 ${MAX_EXTRACTED_CHARACTERS} 个字符限制`);
        }
        if (pageText) pages.push(pageText);
      }

      const content = pages.join('\n\n').trim();
      if (!content) throw new Error('PDF 未提取到文本，扫描件需要配置 OCR 服务');
      return { parserId: this.id, content, mimeType: 'text/plain' };
    } finally {
      await loadingTask.destroy();
    }
  }
}
