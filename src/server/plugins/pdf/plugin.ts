import { PDFDocument } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createCanvas } from '@napi-rs/canvas';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { RequestContext } from '../../application/access-control-service.ts';
import type { HarnessToolContext, HarnessToolRegistration } from '../../harness/tools.ts';
import { deliverArtifact, loadSourceFile } from '../office/editors.ts';
import { executeOfficeRead } from '../office/reader.ts';
import type { KnowriaPluginDefinition } from '../types.ts';

function parsePageRanges(spec: string, maxPage: number): number[] {
  const pages = new Set<number>();
  for (const part of String(spec || '').split(/[,，\s]+/u).filter(Boolean)) {
    const m = /^(\d+)(?:-(\d+))?$/u.exec(part);
    if (!m) throw new Error(`无法识别的页码表达式「${part}」，请用如 "1-3,5" 的格式`);
    const start = Number(m[1]);
    const end = m[2] ? Number(m[2]) : start;
    if (start < 1 || end > maxPage || start > end) throw new Error(`页码范围 ${part} 超出文件页数（共 ${maxPage} 页）`);
    for (let p = start; p <= end; p++) pages.add(p);
  }
  return [...pages].sort((a, b) => a - b);
}

export function createPdfPlugin(): KnowriaPluginDefinition {
  const readTool: HarnessToolRegistration = {
    definition: {
      name: 'pdf_read',
      description: '审阅/读取 PDF 文档文字内容，支持按页码区间（startPage/endPage）或字符游标（offset/maxChars）分段读取。',
      parameters: {
        type: 'object',
        properties: {
          fileId: { type: 'string', description: '对话附件或生成文件的 fileId' },
          documentId: { type: 'string', description: '知识库文档 documentId' },
          startPage: { type: 'integer', minimum: 1 },
          endPage: { type: 'integer', minimum: 1 },
          offset: { type: 'integer', minimum: 0 },
          maxChars: { type: 'integer', minimum: 500, maximum: 20000 },
        },
        additionalProperties: false,
      },
    },
    permission: 'read',
    scope: 'workspace',
    confirmation: 'none',
    async execute(input, context: HarnessToolContext) {
      const reqCtx: RequestContext = { userId: context.userId, workspaceId: context.workspaceId, role: context.role, isInstanceAdmin: Boolean(context.isInstanceAdmin) };
      const content = await executeOfficeRead(input, reqCtx, context.signal);
      return { content, summary: '已读取 PDF 内容' };
    },
  };

  const mergeTool: HarnessToolRegistration = {
    definition: {
      name: 'pdf_merge',
      description: '把多份 PDF 文件按指定顺序合并成一份全新的 PDF 文件（保持矢量清晰度与原始排版）。可全部整本合并，或对每一份指定 pages（如 "1-3"）只取其中几页参与合并。',
      parameters: {
        type: 'object',
        properties: {
          fileName: { type: 'string', description: '合并后的文件名' },
          items: {
            type: 'array',
            minItems: 2,
            description: '按合并先后顺序排列的 PDF 列表（fileId 与 documentId 二选一）',
            items: {
              type: 'object',
              properties: {
                fileId: { type: 'string' },
                documentId: { type: 'string' },
                pages: { type: 'string', description: '可选：只提取部分页，如 "1-2,5"；不填表示整本合并' },
              },
            },
          },
        },
        required: ['fileName', 'items'],
        additionalProperties: false,
      },
    },
    permission: 'write',
    scope: 'workspace',
    confirmation: 'none',
    maxArgumentChars: 64_000,
    async execute(input, context) {
      const items = Array.isArray(input.items) ? input.items.slice(0, 20) : [];
      if (items.length < 2) throw new Error('合并 PDF 至少需要 2 份文件');
      const merged = await PDFDocument.create();
      for (const raw of items) {
        const entry = raw as Record<string, unknown>;
        const src = await loadSourceFile(context, entry.fileId as string | undefined, entry.documentId as string | undefined);
        const donor = await PDFDocument.load(src.bytes);
        const indices = entry.pages
          ? parsePageRanges(String(entry.pages), donor.getPageCount()).map(p => p - 1)
          : donor.getPageIndices();
        const pages = await merged.copyPages(donor, indices);
        for (const p of pages) merged.addPage(p);
      }
      const bytes = new Uint8Array(await merged.save());
      const outName = `${String(input.fileName || '合并文档').replace(/\.pdf$/iu, '')}.pdf`;
      return deliverArtifact(context, outName, 'application/pdf', bytes, `已合并生成 PDF《${outName}》（共 ${merged.getPageCount()} 页）`);
    },
  };

  const extractTool: HarnessToolRegistration = {
    definition: {
      name: 'pdf_extract_pages',
      description: '从一份 PDF 中提取指定页码（如 pages="1-3,6"）另存为一份新的 PDF 文件，适合拆分长报告、只导出合同某一章节。',
      parameters: {
        type: 'object',
        properties: {
          fileId: { type: 'string' },
          documentId: { type: 'string' },
          pages: { type: 'string', description: '要提取的页码范围，如 "1-3,5"' },
          fileName: { type: 'string', description: '新 PDF 文件名（可选）' },
        },
        required: ['pages'],
        additionalProperties: false,
      },
    },
    permission: 'write',
    scope: 'workspace',
    confirmation: 'none',
    async execute(input, context) {
      const src = await loadSourceFile(context, input.fileId as string | undefined, input.documentId as string | undefined);
      if (!src.name.toLowerCase().endsWith('.pdf')) throw new Error('提取页面只支持 PDF 文件');
      const donor = await PDFDocument.load(src.bytes);
      const indices = parsePageRanges(String(input.pages), donor.getPageCount()).map(p => p - 1);
      if (indices.length === 0) throw new Error('请指定至少一个要提取的页码');
      const outDoc = await PDFDocument.create();
      const copied = await outDoc.copyPages(donor, indices);
      for (const p of copied) outDoc.addPage(p);
      const bytes = new Uint8Array(await outDoc.save());
      const outName = `${String(input.fileName || `${src.name.replace(/\.pdf$/iu, '')}_节选页`)}.pdf`;
      return deliverArtifact(context, outName, 'application/pdf', bytes, `已提取 ${indices.length} 页生成《${outName}》`);
    },
  };

  const exportImagesTool: HarnessToolRegistration = {
    definition: {
      name: 'pdf_export_images',
      description: '把 PDF 指定页面渲染导出为高清 PNG 图片文件（最多一次 8 页），生成图片卡片供下载。',
      parameters: {
        type: 'object',
        properties: {
          fileId: { type: 'string' },
          documentId: { type: 'string' },
          pages: { type: 'string', description: '要导出的页码范围，如 "1-2" 或 "3"（单次最多 8 页）' },
        },
        required: ['pages'],
        additionalProperties: false,
      },
    },
    permission: 'write',
    scope: 'workspace',
    confirmation: 'none',
    async execute(input, context) {
      const src = await loadSourceFile(context, input.fileId as string | undefined, input.documentId as string | undefined);
      const task = getDocument({ data: src.bytes.slice(), useWorkerFetch: false, isEvalSupported: false } as never);
      const doc = await task.promise;
      const indices = parsePageRanges(String(input.pages), doc.numPages).slice(0, 8);
      const baseName = src.name.replace(/\.pdf$/iu, '');
      const { createArtifactPluginFile, toArtifactMeta } = await import('../../application/plugin-file-service.ts');
      const artifacts = [];
      for (const p of indices) {
        const page = await doc.getPage(p);
        const vp1 = page.getViewport({ scale: 1 });
        const scale = Math.min(2.5, Math.sqrt(6_000_000 / (vp1.width * vp1.height)));
        const viewport = page.getViewport({ scale });
        const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
        await page.render({ canvas: null, canvasContext: canvas.getContext('2d') as never, viewport } as never).promise;
        const png = canvas.toBuffer('image/png');
        canvas.width = 0; canvas.height = 0;
        const rec = await createArtifactPluginFile({
          workspaceId: context.workspaceId,
          threadId: context.threadId,
          fileName: `${baseName}-第${p}页.png`,
          mimeType: 'image/png',
          bytes: png,
        });
        artifacts.push(toArtifactMeta(rec));
      }
      await task.destroy().catch(() => {});
      return {
        content: JSON.stringify({ exportedPages: indices, count: artifacts.length, note: 'PNG 图片已作为卡片展示给用户下载。' }),
        summary: `已导出 ${artifacts.length} 页 PDF 为 PNG 图片`,
        artifacts,
      };
    },
  };

  return {
    manifest: {
      id: 'pdf-toolkit',
      name: 'PDF',
      tagline: '审阅与处理 PDF（合并 / 拆分 / 提取）',
      description: '阅读 PDF 正文（含扫描件限量识别）；把多份 PDF 合并成一份、按页码拆分提取指定页面、把页面导出为高清 PNG 图片。',
      icon: 'pdf',
      version: '1.0.0',
      builtin: true,
      toolNames: [readTool.definition.name, mergeTool.definition.name, extractTool.definition.name, exportImagesTool.definition.name],
    },
    tools: [readTool, mergeTool, extractTool, exportImagesTool],
    getPromptHints() {
      return '【PDF 插件】读取 PDF 用 pdf_read；合并 PDF 用 pdf_merge（可按 items[].pages 只拼特定页）；提取部分页另存新 PDF 用 pdf_extract_pages；导出页面图片用 pdf_export_images。';
    },
  };
}
