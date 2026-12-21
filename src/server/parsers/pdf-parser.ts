import { createCanvas } from '@napi-rs/canvas';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ContentParser, ContentParserInput, ExtractedDocumentImage, ParsedContent } from './types.ts';

const MAX_PDF_PAGES = 1000;
const MAX_EXTRACTED_CHARACTERS = 10_000_000;
const MAX_OCR_PAGES = 100;
const MAX_RENDERED_PAGE_PIXELS = 2_000_000;
const MAX_EXTRACTED_IMAGES_PER_PDF = 24;
const MIN_PDF_IMAGE_SIDE_PX = 48;
const MAX_PDF_IMAGE_SIDE_PX = 4096;

interface PdfImageObjectLike {
  width?: number;
  height?: number;
  kind?: number; // 1: GRAYSCALE_1BPP, 2: RGB_24BPP, 3: RGBA_32BPP
  data?: Uint8Array | Uint8ClampedArray;
  bitmap?: unknown;
}

function readTextItem(item: unknown): string {
  if (!item || typeof item !== 'object' || !('str' in item) || typeof item.str !== 'string') return '';
  return `${item.str}${'hasEOL' in item && item.hasEOL === true ? '\n' : ''}`;
}

function encodePdfImageObjectToPng(img: PdfImageObjectLike): { bytes: Uint8Array; width: number; height: number } | undefined {
  const width = typeof img.width === 'number' ? Math.floor(img.width) : 0;
  const height = typeof img.height === 'number' ? Math.floor(img.height) : 0;
  if (width < MIN_PDF_IMAGE_SIDE_PX || height < MIN_PDF_IMAGE_SIDE_PX || width > MAX_PDF_IMAGE_SIDE_PX || height > MAX_PDF_IMAGE_SIDE_PX) {
    return undefined;
  }
  if (!img.data || img.data.length === 0) return undefined;

  const pixelCount = width * height;
  const rgba = new Uint8ClampedArray(pixelCount * 4);
  if (img.data.length === pixelCount * 4) {
    rgba.set(img.data);
  } else if (img.data.length === pixelCount * 3) {
    for (let src = 0, dst = 0; src < img.data.length; src += 3, dst += 4) {
      rgba[dst] = img.data[src]!;
      rgba[dst + 1] = img.data[src + 1]!;
      rgba[dst + 2] = img.data[src + 2]!;
      rgba[dst + 3] = 255;
    }
  } else if (img.data.length === pixelCount) {
    for (let i = 0, dst = 0; i < pixelCount; i += 1, dst += 4) {
      const v = img.data[i]!;
      rgba[dst] = v;
      rgba[dst + 1] = v;
      rgba[dst + 2] = v;
      rgba[dst + 3] = 255;
    }
  } else {
    return undefined;
  }

  const canvas = createCanvas(width, height);
  try {
    const ctx = canvas.getContext('2d');
    const imageData = ctx.createImageData(width, height);
    imageData.data.set(rgba);
    ctx.putImageData(imageData, 0, 0);
    const png = canvas.toBuffer('image/png');
    if (png.byteLength < 2048 || png.byteLength > 5 * 1024 * 1024) return undefined;
    return {
      bytes: new Uint8Array(png.buffer, png.byteOffset, png.byteLength),
      width,
      height,
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function getPageObjectWithTimeout(objs: { has: (k: string) => boolean; get: (k: string, cb?: (obj: unknown) => void) => unknown }, key: string): Promise<PdfImageObjectLike | undefined> {
  return new Promise(resolve => {
    let done = false;
    const timer = setTimeout(() => {
      if (!done) {
        done = true;
        resolve(undefined);
      }
    }, 800);
    try {
      if (objs.has(key)) {
        const direct = objs.get(key) as PdfImageObjectLike | undefined;
        done = true;
        clearTimeout(timer);
        resolve(direct);
        return;
      }
      objs.get(key, obj => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          resolve(obj as PdfImageObjectLike | undefined);
        }
      });
    } catch {
      if (!done) {
        done = true;
        clearTimeout(timer);
        resolve(undefined);
      }
    }
  });
}

/** 使用 PDF.js 提取文本、自动抽取页面内嵌图片，并对扫描页按需调用 OCR。 */
export class PdfParser implements ContentParser {
  readonly id = 'pdfjs-text-image-ocr-v3';

  supports(mimeType: string): boolean {
    return mimeType === 'application/pdf';
  }

  async parse(input: ContentParserInput): Promise<ParsedContent> {
    if (!input.bytes || input.bytes.byteLength < 5) throw new Error('PDF 文件内容为空或缺失');
    const header = new TextDecoder('ascii').decode(input.bytes.subarray(0, 5));
    if (header !== '%PDF-') throw new Error('文件内容与 PDF 类型不匹配');

    // pdfjs-dist 会转移并释放传入 data 的底层 ArrayBuffer；必须传入副本，避免后续写入本地存储时读取到 detached buffer。
    const loadingTask = getDocument({ data: input.bytes.slice(), useSystemFonts: true });
    try {
      const document = await loadingTask.promise;
      if (document.numPages > MAX_PDF_PAGES) throw new Error(`PDF 页数超过 ${MAX_PDF_PAGES} 页限制`);
      const pages: string[] = [];
      const extractedImages: ExtractedDocumentImage[] = [];
      const seenImageKeys = new Set<string>();
      let extractedCharacters = 0;
      let ocrPageCount = 0;
      const understandImage = input.services.understandImage;

      for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
        if (input.services.shouldCancel?.()) throw new Error('文档导入任务已取消');
        const page = await document.getPage(pageNumber);
        const textContent = await page.getTextContent();
        let pageText = textContent.items.map(readTextItem).join('').trim();

        // 从当前 PDF 页提取内嵌栅格图片，失败不影响文本解析
        if (extractedImages.length < MAX_EXTRACTED_IMAGES_PER_PDF) {
          try {
            const operatorList = await page.getOperatorList();
            for (let i = 0; i < operatorList.fnArray.length && extractedImages.length < MAX_EXTRACTED_IMAGES_PER_PDF; i += 1) {
              const fn = operatorList.fnArray[i];
              const args = operatorList.argsArray[i];
              let imgObj: PdfImageObjectLike | undefined;
              if (fn === OPS.paintImageXObject && Array.isArray(args) && typeof args[0] === 'string') {
                const key = args[0];
                if (seenImageKeys.has(key)) continue;
                seenImageKeys.add(key);
                imgObj = await getPageObjectWithTimeout(page.objs as never, key);
              } else if (fn === OPS.paintInlineImageXObject && Array.isArray(args) && args[0] && typeof args[0] === 'object') {
                imgObj = args[0] as PdfImageObjectLike;
              }
              if (!imgObj) continue;
              const encoded = encodePdfImageObjectToPng(imgObj);
              if (encoded) {
                extractedImages.push({
                  bytes: encoded.bytes,
                  mimeType: 'image/png',
                  imageIndex: extractedImages.length + 1,
                  pageNumber,
                  width: encoded.width,
                  height: encoded.height,
                });
              }
            }
          } catch {
            // 忽略特殊编码 PDF 图片对象，继续提取文本与后续页面
          }
        }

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
      if (!content && extractedImages.length === 0) throw new Error('PDF 未提取到文本，扫描件需要配置 OCR 服务');
      return {
        parserId: this.id,
        content: content || `包含 ${extractedImages.length} 张内嵌图片的 PDF 文档`,
        mimeType: 'text/plain',
        ...(extractedImages.length > 0 ? { extractedImages } : {}),
      };
    } finally {
      await loadingTask.destroy();
    }
  }
}
