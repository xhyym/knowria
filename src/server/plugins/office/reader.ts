import { createHash } from 'node:crypto';
import ExcelJS from 'exceljs';
import mammoth from 'mammoth';
import { createCanvas } from '@napi-rs/canvas';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { extractPptxPreview } from '../../parsers/pptx-parser.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { assertDocumentAccess, type RequestContext } from '../../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { readPluginFileBytes, requireOwnedPluginFile } from '../../application/plugin-file-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { readDocumentSourceBytes } from '../../storage/service.ts';

export interface OfficeReadArgs {
  fileId?: string;
  documentId?: string;
  sheet?: string;
  startRow?: number;
  endRow?: number;
  startPage?: number;
  endPage?: number;
  offset?: number;
  maxChars?: number;
}

interface PdfCacheEntry {
  pages: string[];
  numPages: number;
  emptyPages: number[];
  warnings: string[];
}

const pdfPageCache = new Map<string, PdfCacheEntry>();
const MAX_PDF_CACHE_ENTRIES = 16;

function toSafeInt(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function cellText(value: ExcelJS.CellValue | undefined): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value.replace(/\|/gu, '\\|').replace(/\r?\n/gu, ' ');
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value instanceof Date) return value.toISOString().slice(0, 19).replace('T', ' ');
  if (typeof value === 'object') {
    if ('result' in value && value.result !== undefined && value.result !== null) {
      const r = (value as { result: unknown }).result;
      return r === null ? '' : cellText(r as ExcelJS.CellValue);
    }
    if ('richText' in value && Array.isArray((value as { richText?: Array<{ text: string }> }).richText)) {
      return (value as { richText: Array<{ text: string }> }).richText.map(part => part.text).join('').replace(/\|/gu, '\\|');
    }
    if ('formula' in value && typeof (value as { formula?: unknown }).formula === 'string') {
      return '=' + String((value as { formula: string }).formula).replace(/\|/gu, '\\|');
    }
    if ('text' in value && typeof (value as { text?: unknown }).text === 'string') {
      return String((value as { text: string }).text).replace(/\|/gu, '\\|');
    }
    if ('error' in value) return `#错误`;
  }
  return String(value).replace(/\|/gu, '\\|').slice(0, 200);
}

function sliceByOffset(full: string, offset?: number, maxChars?: number) {
  const totalChars = full.length;
  const start = toSafeInt(offset, 0, 0, totalChars);
  const size = toSafeInt(maxChars, 12_000, 500, 20_000);
  const end = Math.min(totalChars, start + size);
  return {
    text: full.slice(start, end),
    totalChars,
    offset: start,
    nextOffset: end < totalChars ? end : null,
  };
}

async function resolveFileBytes(context: RequestContext, args: OfficeReadArgs): Promise<{ name: string; mimeType: string; bytes: Uint8Array }> {
  if (args.fileId && args.documentId) throw new Error('fileId 和 documentId 请二选一传入');
  if (args.fileId) {
    const record = await requireOwnedPluginFile(context, args.fileId);
    const bytes = await readPluginFileBytes(record);
    return { name: record.fileName, mimeType: record.mimeType, bytes };
  }
  if (args.documentId) {
    await assertDocumentAccess(context, args.documentId, 'read');
    const src = await readDocumentSourceBytes(args.documentId, { includeLegacyContent: false });
    if (!src) throw new Error('该知识库文档没有可读取的二进制原件（若是纯文本资料请改用 search_knowledge_base 或 read_document_overview）');
    const { documentRepository } = await import('../../repositories/index.ts');
    const doc = await documentRepository.findById(args.documentId);
    return { name: doc?.title || 'document', mimeType: src.contentType || doc?.mimeType || 'application/octet-stream', bytes: src.bytes };
  }
  throw new Error('必须提供 fileId（对话中上传的附件 ID）或 documentId（知识库文档 ID）之一');
}

async function readPdfPages(bytes: Uint8Array, signal?: AbortSignal): Promise<{ cacheKey: string; entry: PdfCacheEntry }> {
  const cacheKey = createHash('sha256').update(bytes).digest('hex');
  const cached = pdfPageCache.get(cacheKey);
  if (cached) {
    // LRU touch
    pdfPageCache.delete(cacheKey);
    pdfPageCache.set(cacheKey, cached);
    return { cacheKey, entry: cached };
  }

  const loadingTask = getDocument({ data: bytes.slice(), useWorkerFetch: false, isEvalSupported: false } as never);
  const doc = await loadingTask.promise;
  const pages: string[] = [];
  const emptyPages: number[] = [];
  const warnings: string[] = [];
  const pageTexts: string[] = [];

  for (let p = 1; p <= doc.numPages; p++) {
    if (signal?.aborted) throw new Error('读取已取消');
    const page = await doc.getPage(p);
    try {
      const tc = await page.getTextContent();
      const parts: string[] = [];
      for (const item of tc.items) {
        if (!('str' in item)) continue;
        parts.push(`${item.str}${'hasEOL' in item && item.hasEOL ? '\n' : ''}`);
      }
      pageTexts[p] = parts.join('').trim();
    } catch {
      pageTexts[p] = '';
    }
  }

  // 对无文本页做有限 OCR（最多 20 页，单页失败不中断整篇）
  const blankIndices = Array.from({ length: doc.numPages }, (_, i) => i + 1).filter(n => (pageTexts[n] ?? '').length < 20);
  let ocrCount = 0;
  let visionConfig: Parameters<typeof import('../../ai.ts').understandImage>[0] | undefined;
  try {
    const { readEffectiveModelSettings } = await import('../../application/model-config-service.ts');
    const settings = await readEffectiveModelSettings();
    visionConfig = settings.imageUnderstanding;
  } catch { visionConfig = undefined; }

  for (let p = 1; p <= doc.numPages; p++) {
    let text = pageTexts[p] ?? '';
    if (text.length < 20 && visionConfig && ocrCount < 20) {
      ocrCount += 1;
      const page = await doc.getPage(p);
      try {
        const vp1 = page.getViewport({ scale: 1 });
        const scale = Math.min(1.6, Math.sqrt(3_000_000 / (vp1.width * vp1.height)));
        const viewport = page.getViewport({ scale });
        const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
        try {
          await page.render({ canvas: null, canvasContext: canvas.getContext('2d') as never, viewport } as never).promise;
          const { understandImage } = await import('../../ai.ts');
          text = (await understandImage(visionConfig, canvas.toBuffer('image/png'), 'image/png', { signal })).trim();
        } finally {
          canvas.width = 0;
          canvas.height = 0;
        }
      } catch (error) {
        warnings.push(`第 ${p} 页 OCR 识别失败（${error instanceof Error ? error.message.slice(0, 80) : '异常'}），已跳过该页`);
      }
    } else if (text.length < 20) {
      emptyPages.push(p);
    }
    pages.push(`【第 ${p} 页】\n${text || '（本页未提取到文字）'}`);
  }

  if (blankIndices.length > 0 && !visionConfig) {
    warnings.push(`第 ${blankIndices.slice(0, 30).join('、')}${blankIndices.length > 30 ? ' 等' : ''} 页未检测到文字层（可能为扫描图片，未配置图像理解模型，暂无法 OCR）`);
  } else if (emptyPages.length > 0) {
    warnings.push(`第 ${emptyPages.slice(0, 30).join('、')} 页经识别后仍无文字`);
  }

  await loadingTask.destroy().catch(() => {});
  const entry: PdfCacheEntry = { pages, numPages: doc.numPages, emptyPages, warnings };
  pdfPageCache.set(cacheKey, entry);
  if (pdfPageCache.size > MAX_PDF_CACHE_ENTRIES) {
    const oldestKey = pdfPageCache.keys().next().value;
    if (oldestKey) pdfPageCache.delete(oldestKey);
  }
  return { cacheKey, entry };
}

export async function executeOfficeRead(args: OfficeReadArgs, context: RequestContext, signal?: AbortSignal): Promise<string> {
  const resolved = await resolveFileBytes(context, args);
  const ext = resolved.name.toLowerCase().split('.').pop() ?? '';
  const mime = resolved.mimeType.split(';')[0]!.trim().toLowerCase();

  if (['doc', 'xls', 'ppt'].includes(ext)) {
    throw new Error('旧版 Office 格式（.doc/.xls/.ppt）不支持直接解析，请先用 Office/WPS 另存为 .docx/.xlsx/.pptx 后上传');
  }

  const isPdf = ext === 'pdf' || mime === 'application/pdf';
  if (isPdf) {
    const { entry } = await readPdfPages(resolved.bytes, signal);
    const startPage = args.startPage !== undefined ? toSafeInt(args.startPage, 1, 1, entry.numPages) : undefined;
    const endPage = args.endPage !== undefined ? toSafeInt(args.endPage, entry.numPages, 1, entry.numPages) : undefined;
    let full = entry.pages.join('\n\n');
    if (startPage !== undefined || endPage !== undefined) {
      const from = startPage ?? 1;
      const to = Math.max(from, endPage ?? entry.numPages);
      full = entry.pages.slice(from - 1, Math.min(entry.numPages, to)).join('\n\n');
    }
    const sliced = sliceByOffset(full, args.offset, args.maxChars);
    return JSON.stringify({
      fileName: resolved.name,
      format: 'pdf',
      totalPages: entry.numPages,
      requestedRange: startPage !== undefined || endPage !== undefined ? { startPage: startPage ?? 1, endPage: endPage ?? entry.numPages } : null,
      ...sliced,
      ...(entry.warnings.length ? { warnings: entry.warnings } : {}),
    });
  }

  const isDocx = ext === 'docx' || mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (isDocx) {
    const result = await mammoth.extractRawText({ buffer: Buffer.from(resolved.bytes) });
    const full = result.value.replace(/\r\n/gu, '\n').trim();
    if (!full) throw new Error('这份 Word 文档未提取到文字内容（可能是纯图片扫描件）');
    return JSON.stringify({
      fileName: resolved.name,
      format: 'docx',
      ...sliceByOffset(full, args.offset, args.maxChars),
    });
  }

  const isXlsx = ext === 'xlsx' || mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (isXlsx || ext === 'csv') {
    const wb = new ExcelJS.Workbook();
    if (ext === 'csv') {
      const ws = wb.addWorksheet('CSV');
      const lines = new TextDecoder().decode(resolved.bytes).split(/\r?\n/u);
      for (const line of lines) ws.addRow(line.split(','));
    } else {
      await wb.xlsx.load(Buffer.from(resolved.bytes) as never);
    }
    const visible = wb.worksheets.filter(ws => ws.state !== 'veryHidden');
    if (!args.sheet) {
      return JSON.stringify({
        fileName: resolved.name,
        format: 'xlsx',
        sheets: visible.slice(0, 40).map(ws => {
          const headers: string[] = [];
          ws.getRow(1).eachCell({ includeEmpty: false }, (cell, colNumber) => {
            if (colNumber <= 20) headers.push(cellText(cell.value));
          });
          return { name: ws.name, rowCount: ws.rowCount, columnCount: Math.min(ws.columnCount, 100), firstRowPreview: headers };
        }),
        hint: '请用 sheet 参数指定要读取的工作表名称（以及可选 startRow/endRow 行区间）',
      });
    }
    const ws = visible.find(w => w.name === args.sheet) ?? wb.getWorksheet(args.sheet);
    if (!ws) throw new Error(`未找到工作表「${args.sheet}」，可先不带 sheet 参数调用查看所有工作表名称`);
    const startRow = toSafeInt(args.startRow, 1, 1, Math.max(1, ws.rowCount));
    const endRow = Math.min(ws.rowCount, startRow + toSafeInt(args.endRow !== undefined ? args.endRow - startRow + 1 : 80, 80, 1, 300) - 1);
    const maxCols = Math.min(40, Math.max(1, ws.columnCount));
    const table: string[][] = [];
    for (let r = startRow; r <= endRow; r++) {
      const rowValues: string[] = [];
      const row = ws.getRow(r);
      for (let c = 1; c <= maxCols; c++) rowValues.push(cellText(row.getCell(c).value));
      table.push(rowValues);
    }
    // 压缩全空尾行/尾列让输出更紧凑
    const text = table.map((cols, idx) => `${startRow + idx}: ${cols.join(' | ')}`).join('\n');
    return JSON.stringify({
      fileName: resolved.name,
      format: 'xlsx',
      sheet: ws.name,
      totalRowsInSheet: ws.rowCount,
      totalColsInSheet: ws.columnCount,
      startRow,
      endRow,
      returnedRows: table.length,
      nextStartRow: endRow < ws.rowCount ? endRow + 1 : null,
      rowsText: text,
      note: '每行左侧数字为 Excel 原始行号，单元格以 " | " 分隔',
    });
  }

  const isPptx = ext === 'pptx' || mime === 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  if (isPptx) {
    const preview = await extractPptxPreview(resolved.bytes);
    const startPage = args.startPage !== undefined ? toSafeInt(args.startPage, 1, 1, preview.slides.length || 1) : 1;
    const endPage = args.endPage !== undefined ? toSafeInt(args.endPage, preview.slides.length, 1, preview.slides.length || 1) : preview.slides.length;
    const selected = preview.slides.filter(s => s.slideNumber >= startPage && s.slideNumber <= endPage);
    return JSON.stringify({
      fileName: resolved.name,
      format: 'pptx',
      totalSlides: preview.slides.length,
      slides: selected.map(s => ({
        page: s.slideNumber,
        title: s.title,
        paragraphs: s.paragraphs.map(p => `${'  '.repeat(p.level)}- ${p.text}`).join('\n'),
        tables: s.tables.map(t => t.map(r => r.join(' | ')).join('\n')),
        ...(s.notes ? { notes: s.notes } : {}),
      })),
    });
  }

  if (['txt', 'md', 'markdown', 'csv', 'json', 'tsv'].includes(ext) || mime.startsWith('text/')) {
    return JSON.stringify({
      fileName: resolved.name,
      format: ext || 'text',
      ...sliceByOffset(new TextDecoder().decode(resolved.bytes), args.offset, args.maxChars),
    });
  }

  throw new Error(`暂不支持读取此格式文件（${resolved.name}，${mime}），支持 PDF / Word(.docx) / Excel(.xlsx) / PPT(.pptx) / 文本`);
}
