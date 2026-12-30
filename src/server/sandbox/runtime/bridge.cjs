/* Knowria 沙箱预加载桥（CommonJS，通过 node --require 在用户脚本之前加载，先于 --permission 限制检查）。
 * 职责：
 * 1. 拦截所有网络、子进程、Worker、调试器模块的导入（ESM import 与 CJS require 均走 registerHooks）；
 * 2. 清除全局网络 API 与 process.env；
 * 3. 挂载全局 knowria 对象（内置 ExcelJS 读写辅助，供脚本处理复杂表格使用）。
 */
'use strict';

const { registerHooks } = require('node:module');
const path = require('node:path');

// 拦截策略：允许模块被 import（很多库如 pptxgenjs 会预加载 https/fs 做特性检测，并不真正联网），
// 但返回的模块导出全部是「调用即抛错」的安全桩函数；外层 macOS sandbox-exec (deny network*) 作为最终内核级兜底。
const STUB_MODULES = new Map([
  ['http', 'network'], ['node:http', 'network'],
  ['https', 'network'], ['node:https', 'network'],
  ['http2', 'network'], ['node:http2', 'network'],
  ['net', 'net'], ['node:net', 'net'],
  ['tls', 'net'], ['node:tls', 'net'],
  ['dgram', 'net'], ['node:dgram', 'net'],
  ['dns', 'dns'], ['node:dns', 'dns'], ['dns/promises', 'dns'], ['node:dns/promises', 'dns'],
  ['child_process', 'child_process'], ['node:child_process', 'child_process'],
  ['cluster', 'child_process'], ['node:cluster', 'child_process'],
  ['worker_threads', 'worker'], ['node:worker_threads', 'worker'],
]);

const STUB_SOURCES = {
  network: `
    function blocked() { throw new Error('沙箱内禁止网络访问（HTTP/HTTPS 已被禁用）'); }
    class Agent { constructor() { throw new Error('沙箱内禁止创建网络 Agent'); } }
    export { blocked as get, blocked as request, blocked as createServer, Agent };
    export default { get: blocked, request: blocked, createServer: blocked, Agent };
  `,
  net: `
    class Socket { constructor() { throw new Error('沙箱内禁止创建网络 Socket'); } connect() { throw new Error('沙箱内禁止网络连接'); } }
    class Server { listen() { throw new Error('沙箱内禁止监听网络端口'); } }
    function blocked() { throw new Error('沙箱内禁止网络 Socket/连接'); }
    export { Socket, Server, blocked as connect, blocked as createConnection, blocked as createServer, blocked as createSocket };
    export default { Socket, Server, connect: blocked, createConnection: blocked, createServer: blocked, createSocket: blocked };
  `,
  dns: `
    function blocked() { throw new Error('沙箱内禁止 DNS 解析与网络探测'); }
    class Resolver { constructor() { throw new Error('沙箱内禁止 DNS 解析'); } }
    export { blocked as lookup, blocked as resolve, blocked as resolve4, blocked as resolve6, Resolver };
    export default { lookup: blocked, resolve: blocked, resolve4: blocked, resolve6: blocked, Resolver };
  `,
  child_process: `
    function blocked() { throw new Error('沙箱内禁止创建子进程'); }
    export { blocked as exec, blocked as execSync, blocked as execFile, blocked as execFileSync, blocked as spawn, blocked as spawnSync, blocked as fork };
    export default { exec: blocked, execSync: blocked, execFile: blocked, execFileSync: blocked, spawn: blocked, spawnSync: blocked, fork: blocked };
  `,
  worker: `
    class Worker { constructor() { throw new Error('沙箱内禁止创建 Worker 线程'); } }
    export const isMainThread = true;
    export const threadId = 0;
    export default { Worker, isMainThread: true, threadId: 0 };
  `,
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    const clean = String(specifier || '');
    const kind = STUB_MODULES.get(clean);
    if (kind) {
      return { url: `knowria-sandbox-stub:${kind}`, shortCircuit: true };
    }
    if (clean === 'inspector' || clean === 'node:inspector' || clean === 'inspector/promises' || clean === 'node:inspector/promises') {
      throw new Error(`沙箱内禁止加载调试器模块：${clean}`);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (String(url).startsWith('knowria-sandbox-stub:')) {
      const kind = String(url).slice('knowria-sandbox-stub:'.length);
      return { format: 'module', shortCircuit: true, source: STUB_SOURCES[kind] || STUB_SOURCES.network };
    }
    return nextLoad(url, context);
  },
});

try { globalThis.fetch = undefined; } catch { /* ignore */ }
try { globalThis.WebSocket = undefined; } catch { /* ignore */ }
try { globalThis.EventSource = undefined; } catch { /* ignore */ }

// 封堵 Node 22/24 的 process.getBuiltinModule / process.binding 绕过 registerHooks 直接拿网络/子进程模块
try {
  const origGetBuiltin = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule.bind(process) : null;
  if (origGetBuiltin) {
    const blockedGetBuiltin = (id) => {
      const clean = String(id || '');
      if (STUB_MODULES.has(clean) || clean === 'inspector' || clean === 'node:inspector' || clean === 'inspector/promises' || clean === 'node:inspector/promises') {
        throw new Error(`沙箱内禁止通过 getBuiltinModule 加载受限模块：${clean}`);
      }
      return origGetBuiltin(id);
    };
    Object.defineProperty(process, 'getBuiltinModule', {
      value: blockedGetBuiltin,
      writable: false,
      configurable: false,
    });
  }
} catch { /* ignore */ }
for (const unsafeProp of ['binding', '_linkedBinding', 'dlopen']) {
  try {
    if (unsafeProp in process) {
      Object.defineProperty(process, unsafeProp, {
        value: () => { throw new Error(`沙箱内禁止调用 process.${unsafeProp}`); },
        writable: false,
        configurable: false,
      });
    }
  } catch { /* ignore */ }
}

// 隐藏环境变量（外层 spawn 已做最小化清洗，这里再封一层防读取）
try {
  Object.defineProperty(process, 'env', {
    value: Object.freeze({}),
    writable: false,
    configurable: false,
    enumerable: true,
  });
} catch { /* ignore */ }

const runtimeLibPath = path.join(__dirname, 'sandbox-libs.cjs');
let cachedLibs = null;
function getLibs() {
  if (!cachedLibs) cachedLibs = require(runtimeLibPath);
  return cachedLibs;
}

// 把 ExcelJS 的单元格值转成 JSON 友好的值（公式优先返回计算结果，同时保留公式文本字段避免丢公式）
function normalizeCellValue(v) {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString();
  if (typeof v !== 'object') return v;
  if (Array.isArray(v.richText)) return v.richText.map(p => p.text || '').join('');
  if (v.result !== undefined && v.result !== null) return normalizeCellValue(v.result);
  if (typeof v.formula === 'string') return { formula: '=' + v.formula };
  if (typeof v.text === 'string') return v.text;
  if (v.error) return String(v.error);
  return String(v);
}

globalThis.knowria = {
  /**
   * 预置的 docx 与 pptxgenjs 库（已打包进沙箱运行时，无需 require 外部 node_modules）。
   * 用法示例：
   *   const { Document, Packer, Paragraph, TextRun } = knowria.docx;
   *   const doc = new Document({ sections: [{ children: [new Paragraph('你好')] }] });
   *   await Packer.toBuffer(doc).then(b => require('fs').writeFileSync('outputs/a.docx', b));
   * 或：
   *   const pptx = new knowria.PptxGenJS(); pptx.addSlide().addText('标题', {x:1,y:1,w:8,h:1});
   *   await pptx.writeFile({ fileName: 'outputs/a.pptx' });
   */
  get docx() { return getLibs().docx; },
  get PptxGenJS() { return getLibs().PptxGenJS; },

  /**
   * 读取 Excel 文件，返回 [{ name, rows, sheet }]，rows 为二维值数组：
   * - 普通单元格返回字符串/数字；公式单元格有缓存结果时返回结果值，未缓存时返回 { formula: '=SUM(...)' } 明确对象（避免 [object Object]）。
   */
  async readExcel(filePath) {
    const ExcelJS = getLibs().ExcelJS;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(String(filePath));
    return wb.worksheets.map(ws => {
      const rows = [];
      for (let r = 1; r <= ws.rowCount; r++) {
        const row = [];
        const rawRow = ws.getRow(r);
        for (let c = 1; c <= ws.columnCount; c++) {
          row.push(normalizeCellValue(rawRow.getCell(c).value));
        }
        rows.push(row);
      }
      return { name: ws.name, sheet: ws.name, rows };
    });
  },

  /**
   * 写出 Excel 文件：sheets 为 [{ name, rows, columns?, widths? }]
   * - rows 第一行默认按表头加粗 + 中性浅灰底（不染主题紫）+ 细边框；
   * - 字符串以 '=' 开头自动写成公式；自动按内容长度估算列宽并冻结首行。
   */
  async writeExcel(filePath, sheets, options) {
    const ExcelJS = getLibs().ExcelJS;
    const opts = options && typeof options === 'object' ? options : {};
    const styleHeader = opts.headerStyle !== false;
    const wb = new ExcelJS.Workbook();
    for (const s of (Array.isArray(sheets) ? sheets : [])) {
      const ws = wb.addWorksheet(String(s?.name || 'Sheet1').slice(0, 31));
      const rows = Array.isArray(s?.rows) ? s.rows : [];
      for (const r of rows) {
        const normalizedRow = Array.isArray(r) ? r.map(v => {
          if (typeof v === 'string' && v.startsWith('=') && v.length > 1) return { formula: v.slice(1) };
          return v;
        }) : [];
        const added = ws.addRow(normalizedRow);
        added.eachCell({ includeEmpty: true }, (cell) => {
          cell.border = {
            top: { style: 'thin', color: { argb: 'FFD9D9D9' } },
            left: { style: 'thin', color: { argb: 'FFD9D9D9' } },
            bottom: { style: 'thin', color: { argb: 'FFD9D9D9' } },
            right: { style: 'thin', color: { argb: 'FFD9D9D9' } },
          };
          cell.alignment = { vertical: 'middle' };
        });
      }
      if (styleHeader && rows.length > 0) {
        const hr = ws.getRow(1);
        hr.font = { bold: true };
        hr.eachCell({ includeEmpty: true }, (cell) => {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } };
        });
        ws.views = [{ state: 'frozen', ySplit: 1 }];
      }
      const colCount = rows.reduce((m, r) => Math.max(m, Array.isArray(r) ? r.length : 0), 0);
      for (let c = 1; c <= colCount; c++) {
        let maxLen = 10;
        for (let r = 0; r < Math.min(50, rows.length); r++) {
          const val = rows[r]?.[c - 1];
          const text = val === null || val === undefined ? '' : typeof val === 'object' ? (val.formula || '') : String(val);
          let w = 0;
          for (const ch of text) w += ch.charCodeAt(0) > 255 ? 2 : 1;
          if (w > maxLen) maxLen = w;
        }
        ws.getColumn(c).width = Math.min(48, Math.max(10, maxLen + 4));
      }
    }
    await wb.xlsx.writeFile(String(filePath));
    return true;
  },

  /** 内置 csv 解析（支持双引号包裹与转义），返回二维字符串数组 */
  parseCsv(text) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    const str = String(text || '');
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (inQuotes) {
        if (ch === '"' && str[i + 1] === '"') { field += '"'; i++; }
        else if (ch === '"') inQuotes = false;
        else field += ch;
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field); field = '';
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && str[i + 1] === '\n') i++;
        row.push(field); field = '';
        rows.push(row); row = [];
      } else {
        field += ch;
      }
    }
    if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }
    return rows;
  },
};
