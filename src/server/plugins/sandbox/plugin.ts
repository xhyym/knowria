import type { ChatMessageArtifact } from '../../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { createArtifactPluginFile, readPluginFileBytes, requireOwnedPluginFile, toArtifactMeta } from '../../application/plugin-file-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { RequestContext } from '../../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { runInSandbox, sanitizeSandboxFileName, type SandboxInputFile } from '../../sandbox/runner.ts';
import type { HarnessToolContext, HarnessToolRegistration } from '../../harness/tools.ts';
import type { KnowriaPluginDefinition } from '../types.ts';
import { readPluginSettings } from '../settings.ts';

const MIME_BY_EXT: Record<string, string> = {
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.pdf': 'application/pdf',
  '.csv': 'text/csv',
  '.tsv': 'text/tab-separated-values',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.zip': 'application/zip',
  '.html': 'text/html',
};

function extOf(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx).toLowerCase() : '';
}

async function collectSandboxInputFiles(context: HarnessToolContext, inputFileIds?: unknown): Promise<SandboxInputFile[]> {
  const ids = new Set<string>();
  if (Array.isArray(inputFileIds)) {
    for (const id of inputFileIds.slice(0, 20)) {
      if (typeof id === 'string' && id.trim()) ids.add(id.trim());
    }
  }
  const out: SandboxInputFile[] = [];
  for (const id of ids) {
    try {
      const rec = await requireOwnedPluginFile(toRequestContext(context), id);
      if (rec.sizeBytes > 25 * 1024 * 1024) continue;
      const bytes = await readPluginFileBytes(rec);
      out.push({ fileName: sanitizeSandboxFileName(rec.fileName), bytes });
    } catch { /* 跳过已删除文件 */ }
  }
  return out;
}

function toRequestContext(context: HarnessToolContext): RequestContext {
  return {
    userId: context.userId,
    workspaceId: context.workspaceId,
    role: context.role,
    isInstanceAdmin: Boolean(context.isInstanceAdmin),
  };
}

export function createSandboxPlugin(): KnowriaPluginDefinition {
  const hasStrongOsSandbox = process.platform === 'darwin';
  const sandboxRunTool: HarnessToolRegistration = {
    definition: {
      name: 'sandbox_run',
      description: '在隔离沙箱中运行一段 JavaScript 或 Python 脚本来处理复杂数据清洗、多表合并计算、批量文件加工或自定义文件生成。沙箱无法联网，当前目录为沙箱根目录：读取通过 inputFileIds 放入的 inputs/ 下文件，交付文件写入 outputs/ 子目录（自动作为文件卡片交付）。JS 中预置了 knowria.docx（docx 库）、knowria.PptxGenJS（PPT 库）、knowria.readExcel/writeExcel 与 fs/path 标准库，禁止用 require/import 加载沙箱外的 docx/pptxgenjs 包（会被权限模型拒绝）。修改已有 Word 请优先用 word_revise（保留原样式，不会重排换色）。计算统计数字时让脚本在 stdout 打印结果（如 TOTAL=xxx），回复数字必须引用脚本计算结果，不要自行心算。',
      parameters: {
        type: 'object',
        properties: {
          language: { type: 'string', enum: ['js', 'python'], description: '脚本语言：js 始终可用，python 仅在沙箱环境支持时可用' },
          code: { type: 'string', description: '完整可运行的脚本代码。JS 支持顶层 await 与 require("fs")/require("path")；Office 库统一用全局 knowria.docx、knowria.PptxGenJS（不要 require("docx")）。示例：const fs = require("fs"); const { Document, Packer, Paragraph } = knowria.docx; const buf = await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph("你好")] }] })); fs.writeFileSync("outputs/文档.docx", buf); 或 Excel：const s = await knowria.readExcel("inputs/数据.xlsx"); await knowria.writeExcel("outputs/结果.xlsx", [{name:"汇总", rows:s[0].rows}]); 交付文件务必写入当前目录下的 outputs/ 目录' },
          inputFileIds: { type: 'array', items: { type: 'string' }, description: '需要放入沙箱 inputs/ 目录供脚本读取的附件 fileId 列表（来自附件清单或历史文件清单）' },
          timeoutSeconds: { type: 'integer', minimum: 5, maximum: 120, description: '超时时间（秒），默认使用用户设置的超时' },
        },
        required: ['language', 'code'],
        additionalProperties: false,
      },
    },
    permission: 'write',
    scope: 'workspace',
    confirmation: hasStrongOsSandbox ? 'none' : 'required',
    previewConfirmation(input) {
      const code = String(input.code || '').slice(0, 800);
      return `在隔离沙箱中运行脚本（仅可操作本会话沙箱目录，不能读写其他资料）\n语言：${input.language}\n代码预览：\n${code}`;
    },
    maxArgumentChars: 64_000,
    async execute(input, context) {
      if (!context.canWriteWorkspace) throw new Error('当前账户没有在此工作区运行沙箱脚本的权限');
      const language = input.language === 'python' ? 'python' : 'js';
      const code = typeof input.code === 'string' ? input.code : '';
      if (!code.trim()) throw new Error('脚本代码不能为空');
      const settings = await readPluginSettings();
      const inputFiles = await collectSandboxInputFiles(context, input.inputFileIds);
      const result = await runInSandbox({
        workspaceId: context.workspaceId,
        threadId: context.threadId,
        language,
        code,
        timeoutSeconds: typeof input.timeoutSeconds === 'number' ? input.timeoutSeconds : settings.sandboxTimeoutSeconds,
        inputFiles,
        ...(context.signal ? { signal: context.signal } : {}),
      });

      const artifacts: ChatMessageArtifact[] = [];
      const savedFiles: Array<{ name: string; sizeBytes: number }> = [];
      for (const out of result.outputs) {
        const mimeType = MIME_BY_EXT[extOf(out.fileName)] || 'application/octet-stream';
        try {
          const rec = await createArtifactPluginFile({
            workspaceId: context.workspaceId,
            threadId: context.threadId,
            fileName: out.fileName,
            mimeType,
            bytes: out.bytes,
          });
          artifacts.push(toArtifactMeta(rec));
          savedFiles.push({ name: rec.fileName, sizeBytes: rec.sizeBytes });
        } catch { /* 单文件入库失败不影响其他交付 */ }
      }

      return {
        content: JSON.stringify({
          exitCode: result.exitCode,
          timedOut: result.timedOut,
          durationMs: result.durationMs,
          stdout: result.stdout,
          stderr: result.stderr,
          outputFilesDelivered: savedFiles,
          ...(result.skippedOutputs.length ? { skippedOutputs: result.skippedOutputs } : {}),
          ...(savedFiles.length > 0 ? { note: 'outputFilesDelivered 中的文件已作为下载卡片展示给用户，请勿编造下载链接。' } : {}),
        }),
        summary: savedFiles.length > 0
          ? `沙箱脚本执行完成，交付 ${savedFiles.length} 个文件`
          : (result.exitCode === 0 ? '沙箱脚本执行完成' : `沙箱脚本退出码 ${result.exitCode ?? '异常终止'}`),
        ...(artifacts.length > 0 ? { artifacts } : {}),
      };
    },
  };

  const listRecentFilesTool: HarnessToolRegistration = {
    definition: {
      name: 'list_recent_files',
      description: '列出当前工作区最近生成或上传过的文件（Excel/Word/PPT/PDF/CSV 等插件文件），返回每个文件的 fileId、文件名与生成时间。当用户说「把上次/之前生成的那张表或那份文档改一下」而当前对话历史里没有该文件时，先用本工具查到 fileId，再交给 sheet_edit / word_revise / slide_revise / pdf_merge 等工具处理。',
      parameters: {
        type: 'object',
        properties: { limit: { type: 'integer', minimum: 1, maximum: 40, description: '最多返回条数（默认 15）' } },
        additionalProperties: false,
      },
    },
    permission: 'read',
    scope: 'workspace',
    confirmation: 'none',
    async execute(input, context) {
      // @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名
      const { pluginFileRepository } = await import('../../repositories/index.ts');
      const limit = Math.min(40, Math.max(1, Math.floor(Number(input.limit || 15))));
      const rows = await pluginFileRepository.listByWorkspace(context.workspaceId);
      const files = rows.slice(0, limit).map(r => ({ fileId: r.id, name: r.fileName, kind: r.kind, sizeBytes: r.sizeBytes, createdAt: r.createdAt }));
      return {
        content: JSON.stringify({ count: files.length, files, note: '找到目标文件后直接用其 fileId 调用 sheet_edit / word_revise / slide_revise 等修改工具（若需先看内容可先用对应 *_read 工具传 fileId）。' }),
        summary: `列出最近 ${files.length} 个文件`,
      };
    },
  };

  return {
    manifest: {
      id: 'sandbox-runner',
      name: '本机代码沙箱',
      tagline: '让 AI 用脚本处理复杂数据与批量文件',
      description: '在独立的本地沙箱子进程中运行 AI 编写的脚本：断网运行、隔离文件目录、禁止访问数据库与密钥、超时自动终止，安全处理复杂表格统计与多文件批量加工。附带查找最近生成文件的工具，方便跨对话继续修改。',
      icon: 'terminal',
      version: '1.0.0',
      builtin: true,
      toolNames: [sandboxRunTool.definition.name, listRecentFilesTool.definition.name],
    },
    tools: [sandboxRunTool, listRecentFilesTool],
    getPromptHints(ctx) {
      return `你已安装「本机代码沙箱」插件，可用工具 sandbox_run（沙箱内运行脚本）与 list_recent_files（查找本空间最近生成或上传的文件 fileId）。\n- 脚本运行的当前目录（cwd）就是沙箱根目录：读取附件用相对路径 inputs/<文件名>（通过 inputFileIds 传入附件 fileId），交付文件写入 outputs/<文件名>（例如 await knowria.writeExcel('outputs/结果.xlsx', ...) 或 fs.writeFileSync('outputs/报告.txt', ...)，注意不要写成 ../outputs）。\n- 当前沙箱环境：JavaScript 始终可用。JS 里预置了 Office 库 knowria.docx（docx 库全套导出，含 Document/Packer/Paragraph/TextRun/Table 等）与 knowria.PptxGenJS（PptxGenJS 构造函数，用法 const p = new knowria.PptxGenJS()），以及 knowria.readExcel/writeExcel（自动保留数值与公式、带中性边框列宽）和 fs/path 标准库。严禁使用 require('docx') 或 import pptxgenjs（沙箱外 node_modules 无读取权限会报错）。修改已有 Word 文档内容请优先调用 word_revise（在原文件上直接改字、保留原字体颜色样式），只有批量或复杂逻辑才进沙箱，且沙箱里输出文档默认颜色用黑色/深灰（#000000/#333333），不要主动写品牌紫；${ctx.pythonAvailable ? 'Python 3 也可用（language 选 python）' : '当前未检测到本机 Python，请只用 JavaScript（language 选 js）'}。\n- 沙箱完全断网，禁止尝试访问外网或其他本地目录；计算统计数字时请让脚本打印精确结果并引用结果，不要自行心算；交付文件放到 outputs/ 后会自动生成卡片，不要编造下载链接。`;
    },
  };
}
