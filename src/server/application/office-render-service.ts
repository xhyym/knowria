import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import ExcelJS from 'exceljs';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { loadEnvConfig } from '../env.ts';
import type { PluginFileRecord } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { readPluginFileBytes } from './plugin-file-service.ts';

export interface OfficeRenderManifest {
  available: boolean;
  pageCount: number;
  engine: 'libreoffice';
  sourceKind: 'pptx' | 'docx' | 'xlsx';
  reason?: string;
}

let sofficePathCache: string | null | undefined;
let pdftoppmPathCache: string | null | undefined;

function findExecutable(candidates: Array<string | undefined>, probeArgs: string[], pattern?: RegExp): string | null {
  for (const cmd of candidates) {
    if (!cmd) continue;
    try {
      const r = spawnSync(cmd, probeArgs, { timeout: 5000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      const out = `${r.stdout || ''}\n${r.stderr || ''}`;
      if (r.status === 0 && (!pattern || pattern.test(out))) return cmd;
    } catch { /* try next */ }
  }
  return null;
}

export function findSofficeExecutable(): string | null {
  if (sofficePathCache !== undefined) return sofficePathCache;
  sofficePathCache = findExecutable([
    process.env.KNOWRIA_SOFFICE_PATH,
    '/Applications/LibreOffice.app/Contents/MacOS/soffice',
    '/opt/homebrew/bin/soffice',
    '/usr/local/bin/soffice',
    '/usr/bin/soffice',
    'soffice',
    'libreoffice',
    process.env['ProgramFiles'] ? `${process.env['ProgramFiles']}\\LibreOffice\\program\\soffice.exe` : undefined,
  ], ['--version'], /LibreOffice/iu);
  return sofficePathCache;
}

function findPdfToPpmExecutable(): string | null {
  if (pdftoppmPathCache !== undefined) return pdftoppmPathCache;
  pdftoppmPathCache = findExecutable([
    process.env.KNOWRIA_PDFTOPPM_PATH,
    `${homedir()}/.zcode/preinstalled-tools/production/bin/pdftoppm`,
    '/opt/homebrew/bin/pdftoppm',
    '/usr/local/bin/pdftoppm',
    '/usr/bin/pdftoppm',
    'pdftoppm',
  ], ['-v']);
  return pdftoppmPathCache;
}

function runProcess(cmd: string, args: string[], timeoutMs: number, env?: Record<string, string>): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(cmd, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: env || { PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin', HOME: homedir() },
      windowsHide: true,
    });
    let out = '';
    let err = '';
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      rejectPromise(new Error(`转换进程超时（${Math.round(timeoutMs / 1000)} 秒）`));
    }, timeoutMs);

    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (c: string) => { if (out.length < 20_000) out += c; });
    child.stderr?.on('data', (c: string) => { if (err.length < 20_000) err += c; });
    child.on('error', (e) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      rejectPromise(e);
    });
    child.on('close', (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolvePromise({ code, stdout: out, stderr: err });
    });
  });
}

/** 渲染 PDF 为每页 PNG（优先 pdftoppm 速度最快画质最好；缺失时用 pdfjs-dist + @napi-rs/canvas 兜底） */
async function renderPdfToPngPages(pdfPath: string, outDir: string): Promise<number> {
  const pdftoppm = findPdfToPpmExecutable();
  if (pdftoppm) {
    const prefix = join(outDir, 'page');
    const r = await runProcess(pdftoppm, ['-png', '-r', '144', pdfPath, prefix], 60_000);
    if (r.code !== 0) throw new Error(`PDF 页面渲染失败：${r.stderr.slice(0, 200)}`);
    // pdftoppm 输出形如 page-1.png 或 page-01.png，统一重命名为 page-1.png 规范命名
    const files = readdirSync(outDir).filter(f => /^page-(\d+)\.png$/u.test(f));
    const map = new Map<number, string>();
    for (const f of files) {
      const num = Number(/-(\d+)\.png$/u.exec(f)?.[1]);
      map.set(num, f);
    }
    const sorted = [...map.entries()].sort((a, b) => a[0] - b[0]);
    for (let i = 0; i < sorted.length; i++) {
      const target = `page-${i + 1}.png`;
      if (sorted[i]![1] !== target) {
        // 先写到临时名再统一改
        const src = join(outDir, sorted[i]![1]);
        const tmp = join(outDir, `.tmp-page-${i + 1}.png`);
        const { renameSync } = await import('node:fs');
        renameSync(src, tmp);
        renameSync(tmp, join(outDir, target));
      }
    }
    return sorted.length;
  }

  // Fallback: pdfjs-dist
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const { createCanvas } = await import('@napi-rs/canvas');
  const raw = readFileSync(pdfPath);
  const data = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength).slice();
  const task = getDocument({ data, useWorkerFetch: false, isEvalSupported: false } as never);
  const doc = await task.promise;
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const vp = page.getViewport({ scale: 2 });
      const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
      await page.render({ canvas: null, canvasContext: canvas.getContext('2d') as never, viewport: vp } as never).promise;
      writeFileSync(join(outDir, `page-${p}.png`), canvas.toBuffer('image/png'));
      canvas.width = 0; canvas.height = 0;
    }
    return doc.numPages;
  } finally {
    await task.destroy().catch(() => {});
  }
}

/** 为宽表 Excel 预生成适合 PDF 打印的横向铺满页宽副本（不改原文件，仅调整预览副本的页面设置） */
async function prepareSpreadsheetForPdf(bytes: Uint8Array, outPath: string): Promise<void> {
  try {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(bytes) as never);
    for (const ws of wb.worksheets) {
      ws.pageSetup = {
        orientation: (ws.columnCount || 1) > 5 ? 'landscape' : 'portrait',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        paperSize: 9, // A4
        margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 },
      };
      if (ws.rowCount > 20) (ws as unknown as { printTitlesRow?: string }).printTitlesRow = '1:1';
    }
    const buf = await wb.xlsx.writeBuffer();
    writeFileSync(outPath, new Uint8Array(buf));
  } catch {
    writeFileSync(outPath, bytes);
  }
}

function getCacheRoot(): string {
  const storageRoot = resolve(process.cwd(), loadEnvConfig().storageRoot);
  return join(storageRoot, '.office-preview-cache');
}

function checksumOf(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

const inFlightRenders = new Map<string, Promise<{ cacheDir: string; pageCount: number }>>();

async function doRenderToCache(bytes: Uint8Array, sourceKind: 'pptx' | 'docx' | 'xlsx', hash: string): Promise<{ cacheDir: string; pageCount: number }> {
  const soffice = findSofficeExecutable();
  if (!soffice) throw new Error('未检测到 LibreOffice（可安装 LibreOffice 后自动获得高保真 Office 预览）');

  const cacheRoot = getCacheRoot();
  mkdirSync(cacheRoot, { recursive: true });
  const cacheDir = join(cacheRoot, hash);
  mkdirSync(cacheDir, { recursive: true });
  const metaPath = join(cacheDir, 'manifest.json');

  // 缓存目录如已有完整页图，直接返回
  if (existsSync(metaPath)) {
    try {
      const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as { pageCount: number };
      if (meta.pageCount > 0 && existsSync(join(cacheDir, `page-${meta.pageCount}.png`))) {
        return { cacheDir, pageCount: meta.pageCount };
      }
    } catch { /* rebuild */ }
  }

  // 临时工作目录与独立 LibreOffice 用户配置（绝不污染用户默认 LibreOffice 配置）
  const workRoot = join(dirname(cacheRoot), '.office-preview-work', `${hash}-${randomUUID().slice(0, 8)}`);
  mkdirSync(workRoot, { recursive: true });
  const profileDir = join(workRoot, 'profile');
  mkdirSync(profileDir, { recursive: true });

  try {
    const inputFileName = `input.${sourceKind}`;
    const inputPath = join(workRoot, inputFileName);
    if (sourceKind === 'xlsx') {
      await prepareSpreadsheetForPdf(bytes, inputPath);
    } else {
      writeFileSync(inputPath, bytes);
    }

    // macOS 设置 LC_ALL 避免非 ASCII 路径问题；profile 用 file:// URL
    const profileUrl = pathToFileURL(profileDir).href;
    const res = await runProcess(soffice, [
      `-env:UserInstallation=${profileUrl}`,
      '--headless',
      '--norestore',
      '--nolockcheck',
      '--nodefault',
      '--nofirststartwizard',
      '--convert-to', 'pdf',
      '--outdir', workRoot,
      inputPath,
    ], 45_000, {
      PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin',
      HOME: workRoot,
      TMPDIR: workRoot,
      LANG: 'zh_CN.UTF-8',
      LC_ALL: 'zh_CN.UTF-8',
    });

    const pdfPath = join(workRoot, `input.pdf`);
    if (!existsSync(pdfPath) || statSync(pdfPath).size === 0) {
      throw new Error(`LibreOffice 转换 PDF 失败：${(res.stderr || res.stdout || '未知原因').slice(0, 200)}`);
    }

    // 先渲染到 workRoot/pages 再原子写入缓存目录
    const pagesOutDir = join(workRoot, 'pages');
    mkdirSync(pagesOutDir, { recursive: true });
    const pageCount = await renderPdfToPngPages(pdfPath, pagesOutDir);
    if (pageCount <= 0) throw new Error('转换后 PDF 页数为 0');

    for (let p = 1; p <= pageCount; p++) {
      const src = join(pagesOutDir, `page-${p}.png`);
      writeFileSync(join(cacheDir, `page-${p}.png`), readFileSync(src));
    }
    writeFileSync(join(cacheDir, 'document.pdf'), readFileSync(pdfPath));
    writeFileSync(metaPath, JSON.stringify({ pageCount, createdAt: new Date().toISOString() }), 'utf8');
    return { cacheDir, pageCount };
  } finally {
    // 清理临时转换目录，避免堆积
    try { rmSync(workRoot, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

export async function renderOfficeFilePages(record: PluginFileRecord): Promise<OfficeRenderManifest> {
  const sourceKind: 'pptx' | 'docx' | 'xlsx' =
    record.fileName.toLowerCase().endsWith('.pptx') ? 'pptx'
      : record.fileName.toLowerCase().endsWith('.xlsx') ? 'xlsx'
        : record.fileName.toLowerCase().endsWith('.docx') ? 'docx' : (() => { throw new Error('仅支持 Word/Excel/PPT 的 LibreOffice 高保真预览'); })();

  const bytes = await readPluginFileBytes(record);
  const hash = checksumOf(bytes);
  const cacheDir = join(getCacheRoot(), hash);
  const metaPath = join(cacheDir, 'manifest.json');
  if (existsSync(metaPath)) {
    try {
      const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as { pageCount: number };
      if (meta.pageCount > 0 && existsSync(join(cacheDir, `page-${meta.pageCount}.png`))) {
        return { available: true, pageCount: meta.pageCount, engine: 'libreoffice', sourceKind };
      }
    } catch { /* fall through */ }
  }

  if (!findSofficeExecutable()) {
    return { available: false, pageCount: 0, engine: 'libreoffice', sourceKind, reason: '本机未检测到 LibreOffice，已自动使用内置兼容预览（安装 LibreOffice 可获得原样 Office 排版效果）' };
  }

  let promise = inFlightRenders.get(hash);
  if (!promise) {
    promise = doRenderToCache(bytes, sourceKind, hash).finally(() => inFlightRenders.delete(hash));
    inFlightRenders.set(hash, promise);
  }
  const done = await promise;
  return { available: true, pageCount: done.pageCount, engine: 'libreoffice', sourceKind };
}

export async function readOfficeRenderedPage(record: PluginFileRecord, pageNum: number): Promise<Uint8Array> {
  const bytes = await readPluginFileBytes(record);
  const hash = checksumOf(bytes);
  const cacheDir = join(getCacheRoot(), hash);
  const filePath = join(cacheDir, `page-${pageNum}.png`);
  if (!existsSync(filePath)) throw new Error('页面图片不存在或尚未渲染完成');
  return new Uint8Array(readFileSync(filePath));
}

/** 从已渲染好的缓存 PDF 中提取指定页文本（供「引用此页到对话」带上精确页原文，避免 Word 分页漂移） */
export async function readOfficeRenderedPageText(record: PluginFileRecord, pageNum: number): Promise<string> {
  const bytes = await readPluginFileBytes(record);
  const hash = checksumOf(bytes);
  const pdfPath = join(getCacheRoot(), hash, 'document.pdf');
  if (!existsSync(pdfPath)) return '';
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const raw = readFileSync(pdfPath);
  const data = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength).slice();
  const task = getDocument({ data, useWorkerFetch: false, isEvalSupported: false } as never);
  const doc = await task.promise;
  try {
    if (pageNum < 1 || pageNum > doc.numPages) return '';
    const page = await doc.getPage(pageNum);
    const tc = await page.getTextContent();
    return tc.items.map((it: unknown) => ('str' in (it as Record<string, unknown>) ? String((it as Record<string, string>).str) : '')).join(' ').replace(/\s+/gu, ' ').trim().slice(0, 1200);
  } finally {
    await task.destroy().catch(() => {});
  }
}
