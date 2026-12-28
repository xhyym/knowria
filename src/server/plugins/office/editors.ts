import ExcelJS from 'exceljs';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ChatMessageArtifact } from '../../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { assertDocumentAccess, type RequestContext } from '../../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { createArtifactPluginFile, readPluginFileBytes, requireOwnedPluginFile, toArtifactMeta } from '../../application/plugin-file-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { readDocumentSourceBytes } from '../../storage/service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { extractPptxPreview, extractPptxSlideRawImages } from '../../parsers/pptx-parser.ts';
import { type DocxBlock } from './generator-docx.ts';
import { reviseDocxInPlace } from './revise-docx.ts';
import { generatePptxBuffer, type PptxSlideSpec } from './generator-pptx.ts';
import { resolveImageFromSource } from '../shared-media.ts';
import type { HarnessToolContext } from '../../harness/tools.ts';

export function toRequestContext(context: HarnessToolContext): RequestContext {
  return {
    userId: context.userId,
    workspaceId: context.workspaceId,
    role: context.role,
    isInstanceAdmin: Boolean(context.isInstanceAdmin),
  };
}

export async function loadSourceFile(context: HarnessToolContext, fileId?: string, documentId?: string): Promise<{ name: string; mimeType: string; bytes: Uint8Array }> {
  if (!fileId && !documentId) throw new Error('请传入要修改的文件来源：fileId（对话附件/生成的文件）或 documentId（知识库文件）');
  const reqCtx = toRequestContext(context);
  if (fileId) {
    const rec = await requireOwnedPluginFile(reqCtx, fileId);
    const bytes = await readPluginFileBytes(rec);
    return { name: rec.fileName, mimeType: rec.mimeType, bytes };
  }
  await assertDocumentAccess(reqCtx, documentId!, 'read');
  const src = await readDocumentSourceBytes(documentId!, { includeLegacyContent: false });
  if (!src) throw new Error('该知识库文档没有可编辑的二进制原件');
  const { documentRepository } = await import('../../repositories/index.ts');
  const doc = await documentRepository.findById(documentId!);
  return { name: doc?.title || 'document', mimeType: src.contentType || doc?.mimeType || '', bytes: src.bytes };
}

export function stripExtension(name: string): string {
  return name.replace(/\.(docx|xlsx|pptx|pdf)$/iu, '').replace(/_修订$/u, '');
}

export function ensureExt(name: string, ext: string): string {
  return name.toLowerCase().endsWith(`.${ext}`) ? name : `${name}.${ext}`;
}

export function sanitizeOutName(raw: string, ext: string): string {
  const clean = stripExtension(raw).replace(/[<>:"|?*\\/]/gu, '_').trim().slice(0, 80) || '未命名文档';
  return `${clean}.${ext}`;
}

/** 将 DocxBlock 列表里的 image 类型块通过 imageUrl/fileId 预取图片字节 */
export async function hydrateImageBlocks(blocks: DocxBlock[], context: HarnessToolContext): Promise<DocxBlock[]> {
  const out: DocxBlock[] = [];
  for (const b of blocks) {
    if (b.type === 'image') {
      const extB = b as DocxBlock & { imageUrl?: string; fileId?: string };
      const srcUrl = extB.imageUrl;
      const srcFileId = extB.fileId;
      if (srcUrl || srcFileId) {
        try {
          const img = await resolveImageFromSource({ ...(srcUrl ? { imageUrl: srcUrl } : {}), ...(srcFileId ? { fileId: srcFileId } : {}) }, toRequestContext(context));
          out.push({
            ...b,
            imageBytes: img.bytes,
            imageFormat: img.format,
            imageWidth: img.width,
            imageHeight: img.height,
            ...(b.caption || img.creator ? { caption: b.caption || `图片来源：${img.creator}` } : {}),
          });
          continue;
        } catch (error) {
          out.push({ type: 'quote', text: `（配图下载失败：${error instanceof Error ? error.message.slice(0, 60) : '未知错误'}）` });
          continue;
        }
      }
    }
    out.push(b);
  }
  return out;
}

export async function hydratePptImages(slides: PptxSlideSpec[], context: HarnessToolContext): Promise<PptxSlideSpec[]> {
  const out: PptxSlideSpec[] = [];
  for (const s of slides) {
    const src = s as PptxSlideSpec & { imageUrl?: string; fileId?: string };
    if (src.imageUrl || src.fileId) {
      try {
        const img = await resolveImageFromSource({ ...(src.imageUrl ? { imageUrl: src.imageUrl } : {}), ...(src.fileId ? { fileId: src.fileId } : {}) }, toRequestContext(context));
        const cap = src.imageCaption || (img.creator ? `${img.title || '配图'}（来源：${img.creator}${img.license ? ` · CC ${img.license.toUpperCase()}` : ''}）` : (src.imageUrl ? `图片来源：${new URL(src.imageUrl).hostname}` : ''));
        out.push({
          ...s,
          imageDataBase64: Buffer.from(img.bytes).toString('base64'),
          imageFormat: img.format,
          imageWidth: img.width,
          imageHeight: img.height,
          ...(cap ? { imageCaption: cap } : {}),
        });
        continue;
      } catch (error) {
        // 图片下载失败不阻断整份 PPT 生成，在备注里注明
        out.push({ ...s, notes: `${s.notes || ''}\n[配图获取失败：${error instanceof Error ? error.message.slice(0, 60) : '错误'}]` });
        continue;
      }
    }
    out.push(s);
  }
  return out;
}

export async function deliverArtifact(context: HarnessToolContext, fileName: string, mimeType: string, bytes: Uint8Array, summary: string): Promise<{ content: string; summary: string; artifacts: ChatMessageArtifact[] }> {
  const record = await createArtifactPluginFile({
    workspaceId: context.workspaceId,
    threadId: context.threadId,
    fileName,
    mimeType,
    bytes,
  });
  return {
    content: JSON.stringify({
      fileId: record.id,
      fileName: record.fileName,
      sizeBytes: record.sizeBytes,
      deliveredAsCard: true,
      note: '文件已生成并作为卡片展示给用户下载或预览。请用自然语言告知用户，不要编造下载链接。',
    }),
    summary,
    artifacts: [toArtifactMeta(record)],
  };
}

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

export async function executeWordRevise(input: Record<string, unknown>, context: HarnessToolContext) {
  const src = await loadSourceFile(context, input.fileId as string | undefined, input.documentId as string | undefined);
  const isDocx = src.name.toLowerCase().endsWith('.docx') || src.mimeType.includes('wordprocessingml');
  if (!isDocx) throw new Error(`只能修订 Word（.docx）文件，当前文件是《${src.name}》`);

  const rawReplacements = Array.isArray(input.replacements) ? input.replacements.slice(0, 100) : [];
  const replacements = rawReplacements
    .filter(r => r && typeof r === 'object')
    .map(r => ({
      find: String((r as Record<string, unknown>).find || ''),
      replace: String((r as Record<string, unknown>).replace ?? '').slice(0, 10_000),
    }))
    .filter(r => r.find.trim());

  const appendInput: DocxBlock[] = [];
  if (Array.isArray(input.appendBlocks) && input.appendBlocks.length > 0) {
    const mapped = (input.appendBlocks as Array<Record<string, unknown>>).map(b => ({
      type: (['heading', 'paragraph', 'bullets', 'numbered', 'table', 'quote', 'callout', 'pageBreak', 'image'].includes(String(b.type)) ? b.type : 'paragraph') as DocxBlock['type'],
      ...(b.level !== undefined ? { level: Number(b.level) } : {}),
      ...(b.text !== undefined ? { text: String(b.text) } : {}),
      ...(Array.isArray(b.items) ? { items: b.items.map(String) } : {}),
      ...(Array.isArray(b.headers) ? { headers: b.headers.map(String) } : {}),
      ...(Array.isArray(b.rows) ? { rows: (b.rows as unknown[]).filter(Array.isArray).map(r => (r as unknown[]).map(String)) } : {}),
      ...(b.imageUrl ? { imageUrl: String(b.imageUrl) } : {}),
      ...(b.fileId ? { fileId: String(b.fileId) } : {}),
      ...(b.caption ? { caption: String(b.caption) } : {}),
    } as DocxBlock & { imageUrl?: string; fileId?: string }));
    appendInput.push(...(await hydrateImageBlocks(mapped, context)));
  }

  const { bytes, changes } = await reviseDocxInPlace(src.bytes, {
    replacements,
    ...(Array.isArray(input.removeContaining) ? { removeContaining: (input.removeContaining as unknown[]).map(String) } : {}),
    ...(typeof input.title === 'string' ? { title: input.title } : {}),
    ...(appendInput.length > 0 ? { appendBlocks: appendInput } : {}),
  });

  const outName = sanitizeOutName(`${stripExtension(src.name)}_修订`, 'docx');
  const res = await deliverArtifact(context, outName, DOCX_MIME, bytes, `已在保留原样式的前提下生成修订版《${outName}》`);
  return {
    ...res,
    content: `${res.content}\n修订方式：在原文件内直接修改文字，原字体、颜色、字号、表格样式、内嵌图片与页眉页脚均已保留（未套用新主题模板）。\n修订明细：${JSON.stringify(changes)}`,
  };
}

export async function executeSheetEdit(input: Record<string, unknown>, context: HarnessToolContext) {
  const src = await loadSourceFile(context, input.fileId as string | undefined, input.documentId as string | undefined);
  const isXlsx = src.name.toLowerCase().endsWith('.xlsx') || src.mimeType.includes('spreadsheetml');
  if (!isXlsx) throw new Error(`只能编辑 Excel（.xlsx）文件，当前文件是《${src.name}》`);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(src.bytes) as never);
  const ops = Array.isArray(input.operations) ? input.operations.slice(0, 200) : [];
  if (ops.length === 0) throw new Error('请提供 operations 编辑操作数组');
  const logs: string[] = [];

  for (const raw of ops) {
    if (!raw || typeof raw !== 'object') continue;
    const op = raw as Record<string, unknown>;
    const kind = String(op.op || '');
    if (kind === 'addSheet') {
      const name = String(op.name || `Sheet${wb.worksheets.length + 1}`).slice(0, 30);
      if (wb.getWorksheet(name)) throw new Error(`工作表「${name}」已存在`);
      const ws = wb.addWorksheet(name);
      const cols = Array.isArray(op.columns) ? op.columns.map(c => String(c)) : [];
      if (cols.length > 0) ws.addRow(cols);
      for (const r of (Array.isArray(op.rows) ? op.rows : []).slice(0, 2000)) {
        if (Array.isArray(r)) ws.addRow(r.map(v => typeof v === 'string' && v.startsWith('=') ? { formula: v.slice(1) } : v));
      }
      styleHeader(ws, Math.max(cols.length, 1));
      logs.push(`新建工作表「${name}」`);
      continue;
    }

    const availableNames = wb.worksheets.map(w => w.name).join('、');
    let ws = op.sheet ? wb.getWorksheet(String(op.sheet)) : undefined;
    if (!ws) {
      // 未传 sheet 或猜测了不存在的默认名（如 Sheet1）时：若只有一个工作表自动使用唯一工作表
      if (wb.worksheets.length === 1) {
        ws = wb.worksheets[0]!;
      } else {
        throw new Error(`找不到工作表「${String(op.sheet || '')}」。当前工作簿实际包含的工作表名称有：${availableNames}。请使用上述准确名称立即重试（无需再调用读取工具）。`);
      }
    }
    if (kind === 'setCell') {
      const addr = String(op.cell || '').trim().toUpperCase();
      if (!/^[A-Z]{1,3}[1-9][0-9]{0,5}$/u.test(addr)) throw new Error(`非法单元格地址：${addr}`);
      const val = op.value;
      ws.getCell(addr).value = typeof val === 'string' && val.startsWith('=') ? { formula: val.slice(1) } : (val as ExcelJS.CellValue);
      logs.push(`工作表「${ws.name}」${addr} 设为 ${String(val).slice(0, 40)}`);
    } else if (kind === 'appendRows') {
      const rows = Array.isArray(op.rows) ? op.rows.filter(Array.isArray).slice(0, 2000) : [];
      for (const r of rows) ws.addRow((r as unknown[]).map(v => typeof v === 'string' && v.startsWith('=') ? { formula: v.slice(1) } : v as ExcelJS.CellValue));
      logs.push(`工作表「${ws.name}」末尾追加 ${rows.length} 行`);
    } else if (kind === 'updateRowsWhere') {
      const matchCol = String(op.matchColumn || 'A').toUpperCase();
      const matchValue = String(op.matchValue ?? '');
      const values = (op.values && typeof op.values === 'object' ? op.values : {}) as Record<string, unknown>;
      let count = 0;
      ws.eachRow((row, rowNumber) => {
        if (rowNumber === 1 && op.skipHeader !== false) return;
        const cellVal = row.getCell(matchCol).value;
        if (String(cellVal ?? '') === matchValue || String(cellVal ?? '').includes(matchValue)) {
          for (const [colLetter, v] of Object.entries(values)) {
            row.getCell(colLetter.toUpperCase()).value = typeof v === 'string' && v.startsWith('=') ? { formula: v.slice(1) } : (v as ExcelJS.CellValue);
          }
          count += 1;
        }
      });
      logs.push(`工作表「${ws.name}」按 ${matchCol} 列匹配「${matchValue}」更新了 ${count} 行`);
    } else if (kind === 'deleteRows') {
      const startRow = Math.max(1, Math.floor(Number(op.startRow || 1)));
      const count = Math.min(500, Math.max(1, Math.floor(Number(op.count || 1))));
      ws.spliceRows(startRow, count);
      logs.push(`工作表「${ws.name}」删除第 ${startRow} 行起共 ${count} 行`);
    } else {
      throw new Error(`不支持的编辑操作类型：${kind}（支持 setCell、appendRows、updateRowsWhere、deleteRows、addSheet）`);
    }
  }

  const buffer = new Uint8Array(await wb.xlsx.writeBuffer());
  const outName = sanitizeOutName(`${stripExtension(src.name)}_修订`, 'xlsx');
  const res = await deliverArtifact(context, outName, XLSX_MIME, buffer, `已生成 Excel 修订版《${outName}》`);
  return { ...res, content: `${res.content}\n修改明细：${JSON.stringify(logs)}（已保留原工作簿公式与其他格式）` };
}

function styleHeader(ws: ExcelJS.Worksheet, colCount: number) {
  const r = ws.getRow(1);
  r.eachCell({ includeEmpty: true }, (cell, n) => {
    if (n > colCount) return;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF5B4CE6' } };
  });
}

export async function executeSlideRevise(input: Record<string, unknown>, context: HarnessToolContext) {
  const src = await loadSourceFile(context, input.fileId as string | undefined, input.documentId as string | undefined);
  const isPptx = src.name.toLowerCase().endsWith('.pptx') || src.mimeType.includes('presentationml');
  if (!isPptx) throw new Error(`只能修订 PPT（.pptx）文件，当前文件是《${src.name}》`);
  const preview = await extractPptxPreview(src.bytes);
  const rawImages = await extractPptxSlideRawImages(src.bytes);
  type RichSlide = PptxSlideSpec & { __rawImage?: { base64: string; mimeType: string } };
  let slides: RichSlide[] = preview.slides.map((s, idx) => {
    const origImgs = rawImages.get(s.slideNumber) ?? [];
    // 优先挑尺寸大的主图（跳过小图标）
    const biggest = origImgs.slice().sort((a, b) => b.bytes.byteLength - a.bytes.byteLength)[0];
    return {
      layout: biggest ? (idx === 0 ? 'cover' : 'imageFull') : (idx === 0 ? 'cover' : (s.tables.length > 0 ? 'table' : 'titleContent')),
      title: s.title || '',
      bullets: s.paragraphs.map(p => ({ text: p.text, level: p.level })),
      ...(s.tables[0] ? { tableHeaders: s.tables[0][0] || [], tableRows: s.tables[0].slice(1) } : {}),
      ...(s.notes ? { notes: s.notes } : {}),
      ...(biggest ? { __rawImage: { base64: Buffer.from(biggest.bytes).toString('base64'), mimeType: biggest.mimeType } } : {}),
    };
  });

  const ops = Array.isArray(input.operations) ? input.operations.slice(0, 80) : [];
  if (ops.length === 0) throw new Error('请提供 operations 幻灯片修改操作数组');
  const logs: string[] = [];

  for (const raw of ops) {
    if (!raw || typeof raw !== 'object') continue;
    const op = raw as Record<string, unknown>;
    const kind = String(op.op || '');
    if (kind === 'appendSlides') {
      const added = normalizeSlideSpecs(op.slides);
      slides.push(...added);
      logs.push(`末尾追加 ${added.length} 页`);
      continue;
    }
    const slideNumber = Math.floor(Number(op.slideNumber || 0));
    const idx = slideNumber - 1;
    if (idx < 0 || idx >= slides.length) throw new Error(`页码 ${slideNumber} 超出范围（当前共 ${slides.length} 页）`);
    if (kind === 'replaceSlide') {
      const replacement = normalizeSlideSpecs([op.slide])[0]! as RichSlide;
      if (slides[idx]!.__rawImage && !op.slide || (slides[idx]!.__rawImage && (op.slide as Record<string, unknown>)?.imageUrl === undefined)) {
        replacement.__rawImage = slides[idx]!.__rawImage;
      }
      slides[idx] = replacement;
      logs.push(`重做第 ${slideNumber} 页`);
    } else if (kind === 'setTitleBullets') {
      if (op.title !== undefined) slides[idx]!.title = String(op.title);
      if (Array.isArray(op.bullets)) slides[idx]!.bullets = op.bullets.map(b => String(b));
      logs.push(`更新第 ${slideNumber} 页标题/要点`);
    } else if (kind === 'deleteSlide') {
      slides.splice(idx, 1);
      logs.push(`删除第 ${slideNumber} 页`);
    } else if (kind === 'insertSlide') {
      const pos = Math.min(slides.length, Math.max(0, slideNumber - 1));
      slides.splice(pos, 0, normalizeSlideSpecs([op.slide])[0]!);
      logs.push(`在原第 ${slideNumber} 页位置插入 1 页`);
    } else {
      throw new Error(`不支持的 PPT 操作：${kind}（支持 replaceSlide、setTitleBullets、insertSlide、appendSlides、deleteSlide）`);
    }
  }
  if (slides.length === 0) throw new Error('修改后幻灯片页数不能为 0');
  const preservedMap = new Map<number, { base64: string; mimeType: string }>();
  slides.forEach((s, i) => { if (s.__rawImage) preservedMap.set(i, s.__rawImage); });
  slides = (await hydratePptImages(slides, context)) as RichSlide[];
  slides.forEach((s, i) => {
    if (!s.imageDataBase64 && preservedMap.has(i)) {
      const raw = preservedMap.get(i)!;
      s.imageDataBase64 = raw.base64;
      s.imageMimeType = raw.mimeType;
    }
    delete s.__rawImage;
  });
  const bytes = await generatePptxBuffer(slides[0]?.title || stripExtension(src.name), slides, typeof input.theme === 'string' ? input.theme : 'violet');
  const outName = sanitizeOutName(`${stripExtension(src.name)}_修订`, 'pptx');
  return deliverArtifact(context, outName, PPTX_MIME, bytes, `已生成 PPT 修订版《${outName}》（共 ${slides.length} 页）`);
}

export function normalizeSlideSpecs(input: unknown): PptxSlideSpec[] {
  if (!Array.isArray(input)) return [];
  const allowedLayouts = ['cover', 'toc', 'titleContent', 'twoColumn', 'table', 'quote', 'imageFull', 'imageSide', 'end'];
  return input.slice(0, 60).map((s) => {
    const r = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
    return {
      layout: (allowedLayouts.includes(String(r.layout)) ? r.layout : 'titleContent') as PptxSlideSpec['layout'],
      ...(r.title !== undefined ? { title: String(r.title).slice(0, 200) } : {}),
      ...(r.subtitle !== undefined ? { subtitle: String(r.subtitle).slice(0, 300) } : {}),
      ...(Array.isArray(r.bullets) ? { bullets: r.bullets.slice(0, 20).map(b => typeof b === 'string' ? b.slice(0, 500) : { text: String((b as Record<string, unknown>)?.text || '').slice(0, 500), level: Number((b as Record<string, unknown>)?.level || 0) }) } : {}),
      ...(r.leftTitle !== undefined ? { leftTitle: String(r.leftTitle) } : {}),
      ...(r.rightTitle !== undefined ? { rightTitle: String(r.rightTitle) } : {}),
      ...(Array.isArray(r.leftBullets) ? { leftBullets: r.leftBullets.map(String) } : {}),
      ...(Array.isArray(r.rightBullets) ? { rightBullets: r.rightBullets.map(String) } : {}),
      ...(Array.isArray(r.tableHeaders) ? { tableHeaders: r.tableHeaders.map(String) } : {}),
      ...(Array.isArray(r.tableRows) ? { tableRows: (r.tableRows as unknown[]).filter(Array.isArray).map(x => (x as unknown[]).map(c => typeof c === 'number' ? c : String(c))) } : {}),
      ...(r.quote !== undefined ? { quote: String(r.quote).slice(0, 500) } : {}),
      ...(r.notes !== undefined ? { notes: String(r.notes).slice(0, 2000) } : {}),
      ...(r.imageUrl !== undefined ? { imageUrl: String(r.imageUrl) } as Record<string, unknown> : {}),
      ...(r.imageCaption !== undefined ? { imageCaption: String(r.imageCaption).slice(0, 200) } : {}),
    } as PptxSlideSpec;
  });
}
