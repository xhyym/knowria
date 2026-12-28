import { createHash, randomUUID } from 'node:crypto';
import yauzl from 'yauzl';
import { extname } from 'node:path';
import mammoth from 'mammoth';
import ExcelJS from 'exceljs';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ChatMessageArtifact, PluginFileRecord } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { getDocumentMimeType } from '../../shared/document-types.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { conversationRepository, pluginFileRepository, storageProviderRepository } from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { deleteStoredObjectBestEffort, getStorageDriver, readStoredObjectBytes } from '../storage/service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { extractPptxPreview } from '../parsers/pptx-parser.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { extractPptxLayout } from '../parsers/pptx-layout.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { checksumStagedUpload, deleteStagedUpload, stageUploadedFile } from './upload-staging-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { assertKnowledgeBaseAccess, type RequestContext } from './access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { enqueueDocumentImport } from './task-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { HttpInputError } from '../http.ts';

export const MAX_PLUGIN_FILE_BYTES = 25 * 1024 * 1024;

export class PluginFileNotFoundError extends Error {
  readonly statusCode = 404;
  constructor(message: string) { super(message); this.name = 'PluginFileNotFoundError'; }
}

const ALLOWED_UPLOAD_EXTENSIONS = new Set([
  '.pdf', '.docx', '.xlsx', '.pptx', '.csv', '.tsv', '.txt', '.md', '.markdown', '.json',
]);

const LEGACY_OFFICE_EXTENSIONS = new Set(['.doc', '.xls', '.ppt']);

export function sanitizeUploadFileName(name: string): string {
  const base = String(name || '').replace(/\\/gu, '/').split('/').pop() ?? '';
  const clean = base.replace(/[\u0000-\u001f\u007f]/gu, '').replace(/[<>:"|?*]/gu, '_').trim().slice(0, 180);
  return clean || `file-${Date.now()}`;
}

export function resolveUploadMimeType(fileName: string, providedMime?: string): { ext: string; mimeType: string } {
  const ext = extname(fileName).toLowerCase();
  if (LEGACY_OFFICE_EXTENSIONS.has(ext)) {
    throw new HttpInputError('旧版 Office 格式（.doc/.xls/.ppt）暂不支持直接解析，请先用 Office/WPS 另存为 .docx/.xlsx/.pptx 后再上传', 400);
  }
  const isTextLike = ext === '.csv' || ext === '.tsv' || ext === '.txt' || ext === '.md' || ext === '.markdown' || ext === '.json';
  const fallbackTextMime = ext === '.json' ? 'application/json' : (ext === '.csv' ? 'text/csv' : (ext === '.tsv' ? 'text/tab-separated-values' : (ext === '.txt' ? 'text/plain' : 'text/markdown')));
  const mimeType = (isTextLike
    ? fallbackTextMime
    : getDocumentMimeType(fileName, providedMime || '') || getDocumentMimeType(fileName, '') || providedMime) || '';
  if (!ALLOWED_UPLOAD_EXTENSIONS.has(ext) || !mimeType) {
    throw new HttpInputError('暂不支持此文件格式，可上传 Word（.docx）、Excel（.xlsx）、PPT（.pptx）、PDF 或文本/CSV 文件', 400);
  }
  return { ext, mimeType };
}

function toArtifactMeta(record: PluginFileRecord): ChatMessageArtifact {
  return {
    id: record.id,
    name: record.fileName,
    mimeType: record.mimeType,
    sizeBytes: record.sizeBytes,
    kind: record.kind,
    ...(record.savedDocumentId ? { savedDocumentId: record.savedDocumentId } : {}),
  };
}

export { toArtifactMeta };

async function persistPluginFileBinary(input: {
  workspaceId: string;
  threadId?: string | null;
  kind: 'upload' | 'artifact';
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
  id?: string;
}): Promise<PluginFileRecord> {
  if (input.bytes.byteLength === 0) throw new HttpInputError('文件内容为空', 400);
  if (input.bytes.byteLength > MAX_PLUGIN_FILE_BYTES) throw new HttpInputError('单个文件不能超过 25 MB', 413);
  const providers = await storageProviderRepository.list();
  const defaultProvider = providers.find(p => p.isDefault && p.enabled);
  if (!defaultProvider) throw new HttpInputError('尚未配置默认文件存储，请先在「设置 → 文件存储」启用一个默认存储位置', 400);
  const id = input.id ?? randomUUID();
  const objectKey = `workspaces/${input.workspaceId}/plugin-files/${id}`;
  const checksum = createHash('sha256').update(input.bytes).digest('hex');
  const driver = await getStorageDriver(defaultProvider.id);
  await driver.put(objectKey, input.bytes, input.mimeType);
  try {
    return await pluginFileRepository.create({
      id,
      workspaceId: input.workspaceId,
      threadId: input.threadId ?? null,
      kind: input.kind,
      fileName: sanitizeUploadFileName(input.fileName),
      mimeType: input.mimeType,
      sizeBytes: input.bytes.byteLength,
      checksum,
      providerId: defaultProvider.id,
      objectKey,
    });
  } catch (error) {
    await driver.delete(objectKey).catch(() => {});
    throw error;
  }
}

export async function createUploadedPluginFile(input: {
  workspaceId: string;
  fileName: string;
  mimeType?: string;
  bytes: Uint8Array;
}): Promise<PluginFileRecord> {
  const name = sanitizeUploadFileName(input.fileName);
  const { mimeType } = resolveUploadMimeType(name, input.mimeType);
  return persistPluginFileBinary({
    workspaceId: input.workspaceId,
    kind: 'upload',
    fileName: name,
    mimeType,
    bytes: input.bytes,
  });
}

export async function createArtifactPluginFile(input: {
  workspaceId: string;
  threadId?: string | null;
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
  id?: string;
}): Promise<PluginFileRecord> {
  return persistPluginFileBinary({
    workspaceId: input.workspaceId,
    ...(input.threadId ? { threadId: input.threadId } : {}),
    kind: 'artifact',
    fileName: sanitizeUploadFileName(input.fileName),
    mimeType: input.mimeType,
    bytes: input.bytes,
    ...(input.id ? { id: input.id } : {}),
  });
}

export async function requireOwnedPluginFile(context: RequestContext, fileId: string): Promise<PluginFileRecord> {
  const record = await pluginFileRepository.findById(context.workspaceId, fileId);
  if (!record) throw new PluginFileNotFoundError('文件不存在或不属于当前工作区');
  return record;
}

export async function readPluginFileBytes(record: PluginFileRecord): Promise<Uint8Array> {
  const bytes = await readStoredObjectBytes(record.providerId, record.objectKey);
  if (record.checksum) {
    const actual = createHash('sha256').update(bytes).digest('hex');
    if (actual !== record.checksum) throw new Error('文件内容校验失败（与存储记录不一致）');
  }
  return bytes;
}

function readZipTextEntry(bytes: Uint8Array, entryName: string): Promise<string> {
  return new Promise<string>((resolvePromise) => {
    yauzl.fromBuffer(Buffer.from(bytes), { lazyEntries: true }, (err, zip) => {
      if (err || !zip) { resolvePromise(''); return; }
      let doneFlag = false;
      const done = (val: string) => { if (!doneFlag) { doneFlag = true; resolvePromise(val); } };
      zip.readEntry();
      zip.on('entry', (entry) => {
        if (entry.fileName !== entryName) { zip.readEntry(); return; }
        zip.openReadStream(entry, (e2, stream) => {
          if (e2 || !stream) { zip.readEntry(); return; }
          const chunks: Buffer[] = [];
          stream.on('data', c => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
          stream.on('end', () => { zip.close(); done(Buffer.concat(chunks).toString('utf8')); });
          stream.on('error', () => { zip.close(); done(''); });
        });
      });
      zip.on('end', () => done(''));
      zip.on('error', () => done(''));
    });
  });
}

async function extractDocxThemeAccent(bytes: Uint8Array): Promise<string> {
  const docXml = await readZipTextEntry(bytes, 'word/document.xml');
  const counts = new Map<string, number>();
  const neutral = new Set(['222222', '262626', '000000', '333333', '444444', '666666', '777777', '888888', '999999', 'ffffff']);
  const re = /<w:color\b[^>]*w:val="([0-9a-fA-F]{6})"/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(docXml)) !== null) {
    const hex = m[1]!.toUpperCase();
    if (neutral.has(hex.toLowerCase())) continue;
    counts.set(hex, (counts.get(hex) || 0) + 1);
  }
  let best = '5B4CE6';
  let bestCount = 0;
  for (const [hex, c] of counts) {
    if (c > bestCount) { best = hex; bestCount = c; }
  }
  return `#${best}`;
}

function sanitizeMammothHtml(html: string): string {
  return html
    .replace(/<(script|iframe|object|embed|style|link|meta|base)\b[^>]*>[\s\S]*?<\/\1>/giu, '')
    .replace(/<(script|iframe|object|embed|style|link|meta|base)\b[^>]*\/?>/giu, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/giu, '')
    .replace(/(href|src)\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*')/giu, '$1="#"');
}

export async function readPluginFilePreview(record: PluginFileRecord): Promise<Record<string, unknown>> {
  const ext = extname(record.fileName).toLowerCase();
  const bytes = await readPluginFileBytes(record);
  if (ext === '.docx') {
    const result = await mammoth.convertToHtml({ buffer: Buffer.from(bytes) });
    const themeAccent = await extractDocxThemeAccent(bytes);
    return { kind: 'docx', html: sanitizeMammothHtml(result.value), themeAccent };
  }
  if (ext === '.xlsx') {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(bytes) as never);
    const sheets: Array<{ name: string; totalRows: number; totalCols: number; truncated: boolean; rows: string[][]; merges: Array<{ row: number; col: number; rowSpan: number; colSpan: number }> }> = [];
    for (const ws of wb.worksheets.filter(w => w.state !== 'veryHidden').slice(0, 30)) {
      const maxR = Math.min(ws.rowCount, 2000);
      const maxC = Math.min(ws.columnCount, 50);
      const rows: string[][] = [];
      for (let r = 1; r <= maxR; r++) {
        const rowVals: string[] = [];
        const rowObj = ws.getRow(r);
        for (let c = 1; c <= maxC; c++) {
          const v = rowObj.getCell(c).value;
          let text = '';
          if (v !== null && v !== undefined) {
            if (v instanceof Date) {
              text = v.toISOString().slice(0, 10);
            } else if (typeof v === 'object') {
              if ('result' in v && v.result !== undefined) text = String(v.result ?? '');
              else if ('richText' in v && Array.isArray((v as { richText?: Array<{ text: string }> }).richText)) text = (v as { richText: Array<{ text: string }> }).richText.map(p => p.text).join('');
              else if ('text' in v) text = String((v as { text: unknown }).text ?? '');
              else text = '';
            } else {
              text = String(v);
            }
          }
          rowVals.push(text);
        }
        rows.push(rowVals);
      }
      const merges: Array<{ row: number; col: number; rowSpan: number; colSpan: number }> = [];
      const model = ws.model as { merges?: string[] };
      for (const m of (model.merges ?? []).slice(0, 500)) {
        const mm = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/iu.exec(m);
        if (!mm) continue;
        const colNum = (s: string) => s.toUpperCase().split('').reduce((acc, ch) => acc * 26 + (ch.charCodeAt(0) - 64), 0);
        const c1 = colNum(mm[1]!), r1 = Number(mm[2]), c2 = colNum(mm[3]!), r2 = Number(mm[4]);
        if (r1 - 1 < maxR && c1 - 1 < maxC) {
          merges.push({ row: r1 - 1, col: c1 - 1, rowSpan: Math.min(r2 - r1 + 1, maxR - r1 + 1), colSpan: Math.min(c2 - c1 + 1, maxC - c1 + 1) });
        }
      }
      sheets.push({ name: ws.name, totalRows: ws.rowCount, totalCols: ws.columnCount, truncated: ws.rowCount > maxR, rows, merges });
    }
    return { kind: 'xlsx', sheets };
  }
  if (ext === '.pptx') {
    const layout = await extractPptxLayout(bytes);
    return { kind: 'pptx', layout };
  }
  if (ext === '.pdf') {
    return { kind: 'pdf' };
  }
  if (['.txt', '.md', '.markdown', '.csv', '.tsv', '.json'].includes(ext)) {
    return { kind: 'text', text: new TextDecoder().decode(bytes).slice(0, 200_000) };
  }
  return { kind: 'binary' };
}

export async function savePluginFileToKnowledgeBase(context: RequestContext, fileId: string, knowledgeBaseId: string, targetDocumentId?: string) {
  const kbId = knowledgeBaseId?.trim();
  if (!kbId) throw new HttpInputError('请选择目标知识库', 400);
  await assertKnowledgeBaseAccess(context, kbId, 'write');
  const record = await requireOwnedPluginFile(context, fileId);
  // 确认目标格式受知识库解析器支持
  resolveUploadMimeType(record.fileName, record.mimeType);
  const bytes = await readPluginFileBytes(record);

  async function* oneChunk() {
    yield bytes;
  }
  const staged = await stageUploadedFile(oneChunk());
  try {
    const checksum = await checksumStagedUpload(staged.id);
    const task = await enqueueDocumentImport({
      knowledgeBaseId: kbId,
      title: record.fileName,
      fileName: record.fileName,
      stagingFileId: staged.id,
      expectedChecksum: checksum,
      sourceType: 'file',
      mimeType: record.mimeType,
      ...(targetDocumentId ? { documentId: targetDocumentId, replaceExisting: true } : {}),
    }, context);
    // 解析入库是后台异步任务，导入完成后 result_id 为 documentId；这里先按已知 documentId 或后续查询匹配标题
    if (targetDocumentId) {
      await pluginFileRepository.update(context.workspaceId, record.id, { savedDocumentId: targetDocumentId });
      return { taskId: task.id, documentId: targetDocumentId, status: 'queued' as const };
    }
    // 创建时如果立即知道同名任务 documentId 则回填；否则轮询任务在完成后回填（见前端保存后的回调拉取）
    return { taskId: task.id, status: 'queued' as const };
  } catch (error) {
    await deleteStagedUpload(staged.id).catch(() => {});
    throw error;
  }
}

/** 导入任务完成后回填 savedDocumentId，并同步更新历史会话消息中的 artifacts 状态 */
export async function markPluginFileSaved(context: RequestContext, fileId: string, documentId: string): Promise<ChatMessageArtifact> {
  await requireOwnedPluginFile(context, fileId);
  await pluginFileRepository.update(context.workspaceId, fileId, { savedDocumentId: documentId });
  await conversationRepository.updateArtifactSavedStatus(context.workspaceId, fileId, documentId);
  return toArtifactMeta(await requireOwnedPluginFile(context, fileId));
}

export { deleteStoredObjectBestEffort };
