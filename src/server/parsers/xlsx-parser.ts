import ExcelJS from 'exceljs';
import yauzl from 'yauzl';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ContentParser, ContentParserInput, ExtractedDocumentImage, ParsedContent } from './types.ts';

const XLSX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MAX_XLSX_ARCHIVE_ENTRIES = 10_000;
const MAX_XLSX_ENTRY_BYTES = 50 * 1024 * 1024;
const MAX_XLSX_EXPANDED_BYTES = 120 * 1024 * 1024;
const MAX_SHEETS = 30;
const MAX_ROWS_PER_SHEET = 5000;
const MAX_COLS_PER_SHEET = 80;
const MAX_EXTRACTED_CHARACTERS = 10_000_000;
const TABLE_BLOCK_ROWS = 20;
const WIDE_TABLE_COL_THRESHOLD = 9;
const MAX_PREVIEW_ROWS = 300;
const MAX_PREVIEW_COLS = 50;

const MIN_EXTRACTED_IMAGE_BYTES = 2 * 1024;
const MAX_SINGLE_EXTRACTED_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_TOTAL_EXTRACTED_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_EXTRACTED_IMAGES_PER_DOC = 24;

interface MergeRect {
  top: number; // 0-based
  left: number; // 0-based
  bottom: number; // 0-based inclusive
  right: number; // 0-based inclusive
}

export interface XlsxPreviewMerge {
  row: number;
  col: number;
  rowSpan: number;
  colSpan: number;
}

export interface XlsxPreviewSheet {
  name: string;
  totalRows: number;
  totalCols: number;
  truncated: boolean;
  rows: string[][];
  merges: XlsxPreviewMerge[];
}

export interface XlsxPreviewResult {
  sheets: XlsxPreviewSheet[];
}

function resolveMediaImageMime(fileName: string): 'image/png' | 'image/jpeg' | 'image/webp' | undefined {
  const lower = fileName.toLowerCase();
  if (!lower.startsWith('xl/media/')) return undefined;
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  return undefined;
}

/** 校验 XLSX ZIP 结构防止压缩炸弹，并安全提取 xl/media/ 中内嵌图片。 */
function validateAndExtractXlsxMedia(bytes: Uint8Array): Promise<ExtractedDocumentImage[]> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(Buffer.from(bytes), { lazyEntries: true, autoClose: true, validateEntrySizes: true }, (openError, archive) => {
      if (openError || !archive) {
        reject(new Error('Excel (.xlsx) 压缩包结构无效', { cause: openError }));
        return;
      }
      let entryCount = 0;
      let expandedBytes = 0;
      let hasContentTypes = false;
      let hasWorkbook = false;
      let extractedBytesTotal = 0;
      const rawImages: Array<{ fileName: string; mimeType: 'image/png' | 'image/jpeg' | 'image/webp'; bytes: Uint8Array }> = [];
      let settled = false;

      const fail = (error: Error): void => {
        if (settled) return;
        settled = true;
        archive.close();
        reject(error);
      };

      archive.on('error', error => fail(new Error('读取 Excel 压缩包失败', { cause: error })));
      archive.on('entry', entry => {
        entryCount += 1;
        expandedBytes += entry.uncompressedSize;
        if (entryCount > MAX_XLSX_ARCHIVE_ENTRIES) {
          fail(new Error(`Excel 文件条目超过 ${MAX_XLSX_ARCHIVE_ENTRIES} 项限制`));
          return;
        }
        if (entry.uncompressedSize > MAX_XLSX_ENTRY_BYTES || expandedBytes > MAX_XLSX_EXPANDED_BYTES) {
          fail(new Error('Excel 解压后内容超过安全大小限制'));
          return;
        }
        hasContentTypes ||= entry.fileName === '[Content_Types].xml';
        hasWorkbook ||= entry.fileName === 'xl/workbook.xml';

        const imageMime = resolveMediaImageMime(entry.fileName);
        const shouldExtract =
          imageMime !== undefined
          && rawImages.length < MAX_EXTRACTED_IMAGES_PER_DOC
          && entry.uncompressedSize >= MIN_EXTRACTED_IMAGE_BYTES
          && entry.uncompressedSize <= MAX_SINGLE_EXTRACTED_IMAGE_BYTES
          && extractedBytesTotal + entry.uncompressedSize <= MAX_TOTAL_EXTRACTED_IMAGE_BYTES;

        if (!shouldExtract) {
          archive.readEntry();
          return;
        }

        archive.openReadStream(entry, (streamError, readStream) => {
          if (streamError || !readStream) {
            archive.readEntry();
            return;
          }
          const chunks: Buffer[] = [];
          let byteCount = 0;
          readStream.on('data', (chunk: Buffer) => {
            byteCount += chunk.byteLength;
            if (byteCount <= MAX_SINGLE_EXTRACTED_IMAGE_BYTES) chunks.push(chunk);
          });
          readStream.on('error', () => archive.readEntry());
          readStream.on('end', () => {
            if (byteCount >= MIN_EXTRACTED_IMAGE_BYTES && byteCount <= MAX_SINGLE_EXTRACTED_IMAGE_BYTES) {
              const merged = Buffer.concat(chunks);
              extractedBytesTotal += merged.byteLength;
              rawImages.push({
                fileName: entry.fileName,
                mimeType: imageMime,
                bytes: new Uint8Array(merged.buffer, merged.byteOffset, merged.byteLength),
              });
            }
            archive.readEntry();
          });
        });
      });

      archive.on('end', () => {
        if (settled) return;
        settled = true;
        if (!hasContentTypes || !hasWorkbook) {
          reject(new Error('Excel 文件缺少必需的工作簿结构（xl/workbook.xml）'));
          return;
        }
        rawImages.sort((a, b) => a.fileName.localeCompare(b.fileName, undefined, { numeric: true }));
        resolve(
          rawImages.map((img, idx) => ({
            bytes: img.bytes,
            mimeType: img.mimeType,
            imageIndex: idx + 1,
          })),
        );
      });

      archive.readEntry();
    });
  });
}

function columnLettersToIndex(letters: string): number {
  let index = 0;
  for (let i = 0; i < letters.length; i += 1) {
    index = index * 26 + (letters.charCodeAt(i) - 64);
  }
  return index - 1; // 0-based
}

function parseA1Range(range: string): MergeRect | undefined {
  const match = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/u.exec(range.trim().toUpperCase());
  if (!match) return undefined;
  const c1 = columnLettersToIndex(match[1]!);
  const r1 = Number.parseInt(match[2]!, 10) - 1;
  const c2 = columnLettersToIndex(match[3]!);
  const r2 = Number.parseInt(match[4]!, 10) - 1;
  if (r1 < 0 || c1 < 0 || r2 < r1 || c2 < c1) return undefined;
  return { top: r1, left: c1, bottom: r2, right: c2 };
}

function formatUtcDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  const hh = date.getUTCHours();
  const mm = date.getUTCMinutes();
  const ss = date.getUTCSeconds();
  if (hh === 0 && mm === 0 && ss === 0) return `${y}-${m}-${d}`;
  return `${y}-${m}-${d} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function formatNumberWithNumFmt(value: number, numFmt?: string): string {
  if (!Number.isFinite(value)) return '';
  const fmt = numFmt ?? '';
  if (fmt.includes('%')) {
    const pct = Number((value * 100).toFixed(2));
    return `${pct}%`;
  }
  const currencyMatch = /[¥￥$€£]/u.exec(fmt);
  const cleaned = Number(value.toFixed(6));
  if (currencyMatch) {
    const formatted = Number.isInteger(cleaned)
      ? cleaned.toLocaleString('en-US')
      : cleaned.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `${currencyMatch[0]}${formatted}`;
  }
  return String(cleaned);
}

function cleanCellText(raw: string): string {
  return raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/gu, '')
    .replace(/\r\n?/gu, '\n')
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function formatCellValue(value: ExcelJS.CellValue, numFmt?: string): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return cleanCellText(value);
  if (typeof value === 'number') return formatNumberWithNumFmt(value, numFmt);
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (value instanceof Date) return formatUtcDate(value);

  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) {
      return cleanCellText(value.richText.map(part => part.text ?? '').join(''));
    }
    if ('result' in value || 'formula' in value) {
      const formulaObj = value as { result?: ExcelJS.CellValue; formula?: unknown };
      if (formulaObj.result !== undefined && formulaObj.result !== null) {
        return formatCellValue(formulaObj.result, numFmt);
      }
      if (typeof formulaObj.formula === 'string' && formulaObj.formula) {
        return `=${formulaObj.formula}`;
      }
      if ('sharedFormula' in value) return '';
      return '';
    }
    if ('text' in value && typeof value.text === 'string') {
      return cleanCellText(value.text);
    }
    if ('hyperlink' in value && typeof value.hyperlink === 'string') {
      return cleanCellText(value.hyperlink);
    }
    if ('error' in value && typeof value.error === 'string') {
      return value.error;
    }
  }
  return cleanCellText(String(value));
}

function isNumericLike(value: string): boolean {
  if (!value) return false;
  return /^[+-]?[¥￥$€£]?\s*\d{1,3}(?:,\d{3})*(?:\.\d+)?%?$/u.test(value)
    || /^\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2})?$/u.test(value);
}

function escapeMarkdownCell(value: string): string {
  return value.replace(/\|/gu, '\\|').replace(/\r?\n/gu, ' ');
}

interface NormalizedSheet {
  name: string;
  grid: string[][];
  merges: MergeRect[];
  totalRows: number;
  totalCols: number;
  truncated: boolean;
}

/** 读取单个工作表的紧凑二维矩阵与重映射后的合并单元格范围。 */
function extractWorksheetMatrix(worksheet: ExcelJS.Worksheet, maxRows: number, maxCols: number): NormalizedSheet | undefined {
  const actualRowCount = Math.min(worksheet.rowCount, maxRows);
  const actualColCount = Math.min(worksheet.columnCount, maxCols);
  if (actualRowCount === 0 || actualColCount === 0) return undefined;

  // 先提取所有合并区域（0-based）
  const rawMergeStrings: string[] = Array.isArray((worksheet.model as { merges?: unknown }).merges)
    ? ((worksheet.model as { merges: string[] }).merges)
    : [];
  const rawMerges = rawMergeStrings
    .map(parseA1Range)
    .filter((m): m is MergeRect => m !== undefined && m.top < maxRows && m.left < maxCols)
    .map(m => ({
      top: m.top,
      left: m.left,
      bottom: Math.min(m.bottom, maxRows - 1),
      right: Math.min(m.right, maxCols - 1),
    }));

  // 逐行读取单元格文本
  const fullGrid: string[][] = [];
  let minNonEmptyRow = actualRowCount;
  let maxNonEmptyRow = -1;
  let minNonEmptyCol = actualColCount;
  let maxNonEmptyCol = -1;

  for (let r = 0; r < actualRowCount; r += 1) {
    const row = worksheet.getRow(r + 1);
    const cells: string[] = new Array<string>(actualColCount).fill('');
    let rowHasValue = false;
    for (let c = 0; c < actualColCount; c += 1) {
      const cell = row.getCell(c + 1);
      // 跳过被合并的非主单元格，避免 ExcelJS 重复读出相同值干扰合并边界判断
      if (cell.isMerged && cell.master && cell.master.address !== cell.address) {
        cells[c] = '';
        continue;
      }
      const text = formatCellValue(cell.value, typeof cell.numFmt === 'string' ? cell.numFmt : undefined);
      if (text) {
        cells[c] = text;
        rowHasValue = true;
        if (c < minNonEmptyCol) minNonEmptyCol = c;
        if (c > maxNonEmptyCol) maxNonEmptyCol = c;
      }
    }
    if (rowHasValue) {
      if (r < minNonEmptyRow) minNonEmptyRow = r;
      if (r > maxNonEmptyRow) maxNonEmptyRow = r;
    }
    fullGrid.push(cells);
  }

  if (maxNonEmptyRow < minNonEmptyRow || maxNonEmptyCol < minNonEmptyCol) return undefined;

  // 考虑合并单元格可能向右/向下延伸边界
  for (const merge of rawMerges) {
    const masterVal = fullGrid[merge.top]?.[merge.left];
    if (!masterVal) continue;
    if (merge.top < minNonEmptyRow) minNonEmptyRow = merge.top;
    if (merge.bottom > maxNonEmptyRow) maxNonEmptyRow = merge.bottom;
    if (merge.left < minNonEmptyCol) minNonEmptyCol = merge.left;
    if (merge.right > maxNonEmptyCol) maxNonEmptyCol = merge.right;
  }

  // 裁剪掉四边完全空白的行列
  const trimmedGrid: string[][] = [];
  for (let r = minNonEmptyRow; r <= maxNonEmptyRow; r += 1) {
    trimmedGrid.push(fullGrid[r]!.slice(minNonEmptyCol, maxNonEmptyCol + 1));
  }

  const trimmedMerges: MergeRect[] = [];
  for (const merge of rawMerges) {
    const top = merge.top - minNonEmptyRow;
    const bottom = merge.bottom - minNonEmptyRow;
    const left = merge.left - minNonEmptyCol;
    const right = merge.right - minNonEmptyCol;
    if (top >= 0 && left >= 0 && bottom < trimmedGrid.length && right < trimmedGrid[0]!.length) {
      trimmedMerges.push({ top, left, bottom, right });
    }
  }

  return {
    name: worksheet.name || '未命名工作表',
    grid: trimmedGrid,
    merges: trimmedMerges,
    totalRows: worksheet.rowCount,
    totalCols: worksheet.columnCount,
    truncated: worksheet.rowCount > maxRows || worksheet.columnCount > maxCols,
  };
}

/** 识别是否属于“顶部横幅/说明行”（例如全表合并的大标题或单列备注）。 */
function isPreambleRow(rowIndex: number, grid: string[][], merges: MergeRect[]): boolean {
  const row = grid[rowIndex]!;
  const colCount = row.length;
  if (colCount <= 1) return false;
  const nonEmptyCols = row.map((v, idx) => (v ? idx : -1)).filter(idx => idx >= 0);
  if (nonEmptyCols.length === 0) return true;
  if (nonEmptyCols.length === 1) {
    const onlyCol = nonEmptyCols[0]!;
    const wideMerge = merges.find(
      m => m.top === rowIndex && m.left === onlyCol && (m.right - m.left + 1) >= Math.max(2, Math.ceil(colCount * 0.5)),
    );
    if (wideMerge) return true;
    // 顶部孤立单格标题行（且下一行存在多列）
    const nextRow = grid[rowIndex + 1];
    if (nextRow && nextRow.filter(Boolean).length >= 2) return true;
  }
  return false;
}

/** 判断一个工作表是否为 Key-Value 表单型（如申请单、项目概览、配置表）而非多行明细表。 */
function isKeyValueFormSheet(rows: string[][]): boolean {
  if (rows.length === 0) return false;
  const colCount = rows[0]!.length;
  if (colCount === 2) {
    // 2 列且首行右侧像具体数值/长正文，更像键值对表单
    const firstRight = rows[0]![1] ?? '';
    if (rows.length >= 2 && (isNumericLike(firstRight) || firstRight.length > 24)) return true;
    // 或第 1 列几乎全是非数字短标签、第 2 列变化很大
    const leftShortLabelRatio = rows.filter(r => r[0] && !isNumericLike(r[0]) && r[0].length <= 16).length / rows.length;
    const rightNumericOrLongRatio = rows.filter(r => isNumericLike(r[1] ?? '') || (r[1]?.length ?? 0) > 16).length / rows.length;
    return rows.length <= 30 && leftShortLabelRatio >= 0.85 && rightNumericOrLongRatio >= 0.5 && !/^(字段|属性|参数|名称|项目|key|name|field)$/iu.test(rows[0]![0] ?? '');
  }
  return false;
}

/** 将混乱的工作表规范化为高信噪比、自带表头上下文的 RAG Markdown。 */
function renderNormalizedSheetToMarkdown(sheet: NormalizedSheet): string {
  const { name, grid, merges } = sheet;
  const rowCount = grid.length;
  const colCount = grid[0]?.length ?? 0;
  if (rowCount === 0 || colCount === 0) return '';

  const sections: string[] = [`## 工作表：${name}`];

  // 1. 提取顶部横幅标题与前置说明行（最多扫描前 4 行）
  const preambleNotes: string[] = [];
  let tableStartRow = 0;
  while (tableStartRow < Math.min(4, rowCount - 1) && isPreambleRow(tableStartRow, grid, merges)) {
    const lineText = grid[tableStartRow]!.filter(Boolean).join(' · ');
    if (lineText) preambleNotes.push(lineText);
    tableStartRow += 1;
  }
  if (preambleNotes.length > 0) {
    sections.push(preambleNotes.map(note => `> ${note}`).join('\n'));
  }

  // 2. 展开合并单元格（保留副本以便区分表头横向合并与数据纵向填充）
  const filledGrid = grid.map(row => [...row]);
  for (const merge of merges) {
    const masterVal = grid[merge.top]?.[merge.left] ?? '';
    if (!masterVal) continue;
    for (let r = merge.top; r <= merge.bottom; r += 1) {
      for (let c = merge.left; c <= merge.right; c += 1) {
        if (!filledGrid[r]![c]) filledGrid[r]![c] = masterVal;
      }
    }
  }

  const remainingRows = filledGrid.slice(tableStartRow).filter(r => r.some(Boolean));
  if (remainingRows.length === 0) return sections.join('\n\n');

  // 3. Key-Value 表单型工作表直接输出结构化键值列表
  if (isKeyValueFormSheet(remainingRows)) {
    const kvLines = remainingRows
      .filter(r => r[0] || r[1])
      .map(r => (r[0] && r[1] ? `- **${r[0]}**：${r[1]}` : `- ${r.filter(Boolean).join('：')}`));
    sections.push(kvLines.join('\n'));
    return sections.join('\n\n');
  }

  // 4. 识别多级复合表头深度（1~3 行）
  let headerDepth = 1;
  const headerMerges = merges.filter(m => m.top === tableStartRow);
  for (const merge of headerMerges) {
    const spanHeight = merge.bottom - merge.top + 1;
    if (spanHeight > headerDepth && spanHeight <= 3) {
      headerDepth = spanHeight;
    }
  }
  // 如果第一行存在横向分组大类合并，且下一行全是非数字短文本子列名，自动把第二行纳入多级表头
  const hasHorizontalGroupMerge = headerMerges.some(m => m.right > m.left && (m.right - m.left + 1) < colCount);
  if (headerDepth === 1 && hasHorizontalGroupMerge && tableStartRow + 1 < rowCount) {
    const secondRow = filledGrid[tableStartRow + 1]!;
    const nonEmptySecond = secondRow.filter(Boolean);
    const nonNumericRatio = nonEmptySecond.length > 0
      ? nonEmptySecond.filter(v => !isNumericLike(v)).length / nonEmptySecond.length
      : 0;
    if (nonEmptySecond.length >= 2 && nonNumericRatio >= 0.7) {
      headerDepth = 2;
    }
  }
  if (tableStartRow + headerDepth > rowCount) headerDepth = 1;

  // 组合扁平化的多级列名（例如 "2026 Q1 / 销售额"）
  const headers: string[] = [];
  for (let c = 0; c < colCount; c += 1) {
    const parts: string[] = [];
    for (let h = 0; h < headerDepth; h += 1) {
      const val = filledGrid[tableStartRow + h]?.[c] ?? '';
      if (val && parts[parts.length - 1] !== val) {
        parts.push(val);
      }
    }
    headers.push(parts.join(' / ') || `列${c + 1}`);
  }

  // 5. 提取数据行并过滤空行
  const dataRows = filledGrid
    .slice(tableStartRow + headerDepth)
    .filter(row => row.some(Boolean));

  // 单行工作表兜底
  if (dataRows.length === 0) {
    sections.push(headers.filter(Boolean).join(' | '));
    return sections.join('\n\n');
  }

  sections.push(
    `共 ${dataRows.length} 行数据、${colCount} 列（字段：${headers.join('、')}）${sheet.truncated ? '（超长工作表已按上限截断）' : ''}`,
  );

  // 6. 自适应 RAG 输出：宽表用结构化键值对行，常规表按 20 行分块并每块重复表头，防止切片丢失列名
  if (colCount >= WIDE_TABLE_COL_THRESHOLD) {
    for (let start = 0; start < dataRows.length; start += TABLE_BLOCK_ROWS) {
      const slice = dataRows.slice(start, start + TABLE_BLOCK_ROWS);
      const end = start + slice.length;
      const lines = slice.map((row, offset) => {
        const pairs = headers
          .map((header, colIdx) => {
            const val = row[colIdx] ?? '';
            return val ? `${header}: ${val}` : '';
          })
          .filter(Boolean);
        return `- **第 ${start + offset + 1} 行**：${pairs.join('；')}`;
      });
      sections.push(`### ${name}（第 ${start + 1}–${end} 行）\n${lines.join('\n')}`);
    }
  } else {
    const headerLine = `| ${headers.map(escapeMarkdownCell).join(' | ')} |`;
    const dividerLine = `| ${headers.map(() => '---').join(' | ')} |`;
    for (let start = 0; start < dataRows.length; start += TABLE_BLOCK_ROWS) {
      const slice = dataRows.slice(start, start + TABLE_BLOCK_ROWS);
      const end = start + slice.length;
      const bodyLines = slice.map(
        row => `| ${headers.map((_, colIdx) => escapeMarkdownCell(row[colIdx] ?? '')).join(' | ')} |`,
      );
      const heading = dataRows.length > TABLE_BLOCK_ROWS ? `### ${name}（第 ${start + 1}–${end} 行）\n` : '';
      sections.push(`${heading}${headerLine}\n${dividerLine}\n${bodyLines.join('\n')}`);
    }
  }

  return sections.join('\n\n');
}

/** 生成用于前端多 Sheet 表格预览的结构化数据（保留真实合并单元格 span）。 */
export async function extractXlsxPreview(bytes: Uint8Array): Promise<XlsxPreviewResult> {
  await validateAndExtractXlsxMedia(bytes);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(bytes) as never);

  const sheets: XlsxPreviewSheet[] = [];
  for (const worksheet of workbook.worksheets.slice(0, MAX_SHEETS)) {
    if (worksheet.state === 'veryHidden') continue;
    const normalized = extractWorksheetMatrix(worksheet, MAX_PREVIEW_ROWS, MAX_PREVIEW_COLS);
    if (!normalized) continue;
    sheets.push({
      name: normalized.name,
      totalRows: normalized.totalRows,
      totalCols: normalized.totalCols,
      truncated: normalized.truncated,
      rows: normalized.grid,
      merges: normalized.merges.map(m => ({
        row: m.top,
        col: m.left,
        rowSpan: m.bottom - m.top + 1,
        colSpan: m.right - m.left + 1,
      })),
    });
  }
  return { sheets };
}

/** 智能 Excel (.xlsx) 解析器：支持多工作表、合并单元格展开、多级表头折叠、公式求值、自适应表单/宽表输出与内嵌图片提取。 */
export class XlsxParser implements ContentParser {
  readonly id = 'exceljs-smart-table-v1';

  supports(mimeType: string): boolean {
    return mimeType === XLSX_MIME_TYPE;
  }

  async parse(input: ContentParserInput): Promise<ParsedContent> {
    if (!input.bytes || input.bytes.byteLength < 4) throw new Error('Excel 文件内容为空或缺失');
    const extractedImages = await validateAndExtractXlsxMedia(input.bytes);

    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.load(Buffer.from(input.bytes) as never);
    } catch (error) {
      throw new Error('解析 Excel (.xlsx) 工作簿失败，请确认文件未损坏且未加密', { cause: error });
    }

    const sheetOutputs: string[] = [];
    let totalChars = 0;
    for (const worksheet of workbook.worksheets.slice(0, MAX_SHEETS)) {
      if (worksheet.state === 'veryHidden') continue;
      const normalized = extractWorksheetMatrix(worksheet, MAX_ROWS_PER_SHEET, MAX_COLS_PER_SHEET);
      if (!normalized) continue;
      const md = renderNormalizedSheetToMarkdown(normalized);
      if (!md) continue;
      totalChars += md.length;
      if (totalChars > MAX_EXTRACTED_CHARACTERS) {
        throw new Error(`Excel 提取内容超过 ${MAX_EXTRACTED_CHARACTERS} 字符限制，请拆分工作簿后导入`);
      }
      sheetOutputs.push(md);
    }

    const content = sheetOutputs.join('\n\n---\n\n').trim();
    if (!content && extractedImages.length === 0) {
      throw new Error('Excel 工作簿中没有提取到有效单元格内容或图片');
    }

    return {
      parserId: this.id,
      content: content || `包含 ${extractedImages.length} 张内嵌图片的 Excel 工作簿`,
      mimeType: 'text/markdown',
      ...(extractedImages.length > 0 ? { extractedImages } : {}),
    };
  }
}
