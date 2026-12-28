import { useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import * as XLSX from 'xlsx';
import { cn } from '../../lib/cn';

interface SheetGrid {
  name: string;
  rows: string[][];
  rowCount: number;
  colCount: number;
  merges: Array<{ row: number; col: number; rowSpan: number; colSpan: number }>;
  maxColLetters: string[];
}

function colLetter(idx: number): string {
  let n = idx + 1;
  let label = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    label = String.fromCharCode(65 + rem) + label;
    n = Math.floor((n - 1) / 26);
  }
  return label;
}

function looksLikeNumber(s: string): boolean {
  return /^-?[\d,]+(\.\d+)?%?$/.test(s.trim()) && s.trim().length > 0;
}


// 轻量公式求值：SheetJS 对没有缓存 <v> 的公式单元格返回 t:'z'，不能直接拿 v=0 冒充结果
function evaluateFormulaGrid(ws: Record<string, unknown>): Map<string, string> {
  const out = new Map<string, string>();

  const cellNum = (addr: string, depth: number): number => {
    if (depth > 20) return 0;
    const raw = ws[addr] as { v?: unknown; f?: string; t?: string; w?: string } | undefined;
    if (!raw) return 0;
    if (raw.f && raw.t === 'z') {
      const computed = evalExpr(raw.f, depth + 1);
      return typeof computed === 'number' ? computed : 0;
    }
    if (typeof raw.v === 'number') return raw.v;
    const s = raw.w ?? (raw.v !== undefined && raw.v !== null ? String(raw.v) : '');
    const n = Number(String(s).replace(/[,\s%¥$]/g, ''));
    return Number.isFinite(n) ? n : 0;
  };

  const expandRange = (start: string, end: string): string[] => {
    const s = XLSX.utils.decode_cell(start.replace(/\$/g, ''));
    const e = XLSX.utils.decode_cell(end.replace(/\$/g, ''));
    const addrs: string[] = [];
    for (let r = Math.min(s.r, e.r); r <= Math.max(s.r, e.r) && addrs.length < 10000; r++) {
      for (let c = Math.min(s.c, e.c); c <= Math.max(s.c, e.c) && addrs.length < 10000; c++) {
        addrs.push(XLSX.utils.encode_cell({ r, c }));
      }
    }
    return addrs;
  };

  const evalExpr = (expr: string, depth: number): number | string => {
    if (depth > 20) return 0;
    const src = expr.replace(/^=/, '').replace(/\$/g, '').trim();
    // Tokenize: numbers, cell refs, ranges, function names, operators
    const tokens: string[] = [];
    const re = /"[^"]*"|[A-Z]+\d+:[A-Z]+\d+|[A-Z]+\d+|SUM|AVERAGE|MIN|MAX|COUNT|IF|ROUND|ABS|\d+(?:\.\d+)?|<=|>=|<>|[+\-*/(),%^><=]/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src)) !== null) tokens.push(m[0]);

    let pos = 0;
    const peek = () => tokens[pos];
    const next = () => tokens[pos++];

    const parsePrimary = (): number | string => {
      const t = next();
      if (t === undefined) return 0;
      if (t === '(') { const v = parseCompare(); if (peek() === ')') next(); return v; }
      if (t === '-') { const v = parsePrimary(); return typeof v === 'number' ? -v : 0; }
      if (t === '+') return parsePrimary();
      if (/^"/.test(t)) return t.slice(1, -1);
      const upper = t.toUpperCase();
      if (['SUM', 'AVERAGE', 'MIN', 'MAX', 'COUNT', 'ROUND', 'ABS', 'IF'].includes(upper) && peek() === '(') {
        next(); // (
        const args: Array<number | string | number[]> = [];
        while (peek() && peek() !== ')') {
          // range argument?
          if (/^[A-Z]+\d+:[A-Z]+\d+$/i.test(peek() || '')) {
            const [s1, s2] = next()!.split(':');
            args.push(expandRange(s1!, s2!).map(a => cellNum(a, depth + 1)));
          } else {
            args.push(parseCompare());
          }
          if (peek() === ',') next(); else break;
        }
        if (peek() === ')') next();
        const nums = args.flatMap(a => Array.isArray(a) ? a : [typeof a === 'number' ? a : Number(a) || 0]).map(Number);
        switch (upper) {
          case 'SUM': return nums.reduce((a, b) => a + b, 0);
          case 'AVERAGE': return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;
          case 'MIN': return nums.length ? Math.min(...nums) : 0;
          case 'MAX': return nums.length ? Math.max(...nums) : 0;
          case 'COUNT': return nums.length;
          case 'ABS': return Math.abs(nums[0] ?? 0);
          case 'ROUND': { const f = Math.pow(10, nums[1] ?? 0); return Math.round((nums[0] ?? 0) * f) / f; }
          case 'IF': return Number(args[0]) ? (typeof args[1] === 'number' ? args[1] : 0) : (typeof args[2] === 'number' ? args[2] : 0);
        }
      }
      if (/^[A-Z]+\d+$/i.test(upper)) return cellNum(upper, depth + 1);
      const n = Number(t);
      return Number.isFinite(n) ? n : 0;
    };

    const parsePower = (): number | string => {
      const l = parsePrimary();
      if (peek() === '^') { next(); const r = parsePower(); return Math.pow(Number(l), Number(r)); }
      return l;
    };
    const parseTerm = (): number | string => {
      let l = parsePower();
      while (peek() === '*' || peek() === '/') {
        const op = next(); const r = parsePower();
        l = op === '*' ? Number(l) * Number(r) : (Number(r) !== 0 ? Number(l) / Number(r) : 0);
      }
      return l;
    };
    const parseSum = (): number | string => {
      let l = parseTerm();
      while (peek() === '+' || peek() === '-') {
        const op = next(); const r = parseTerm();
        l = op === '+' ? Number(l) + Number(r) : Number(l) - Number(r);
      }
      return l;
    };
    const parseCompare = (): number | string => {
      const l = parseSum();
      if (peek() && ['>', '<', '>=', '<=', '=', '<>'].includes(peek()!)) {
        const op = next()!; const r = parseSum();
        const a = Number(l), b = Number(r);
        switch (op) {
          case '>': return a > b ? 1 : 0;
          case '<': return a < b ? 1 : 0;
          case '>=': return a >= b ? 1 : 0;
          case '<=': return a <= b ? 1 : 0;
          case '=': return a === b ? 1 : 0;
          case '<>': return a !== b ? 1 : 0;
        }
      }
      return l;
    };

    try { return parseCompare(); } catch { return 0; }
  };

  for (const key of Object.keys(ws)) {
    if (key.startsWith('!')) continue;
    const cell = ws[key] as { f?: string; t?: string; v?: unknown } | undefined;
    if (!cell?.f || cell.t !== 'z') continue;
    const val = evalExpr(cell.f, 0);
    if (typeof val === 'number' && Number.isFinite(val)) {
      out.set(key, Number.isInteger(val) ? String(val) : String(Math.round(val * 10000) / 10000));
    } else if (typeof val === 'string' && val) {
      out.set(key, val);
    }
  }
  return out;
}

export function ExcelWebPreview({ data }: { data: ArrayBuffer }) {
  const [sheets, setSheets] = useState<SheetGrid[]>([]);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [colWidths, setColWidths] = useState<Record<string, number>>({});

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setActive(0);
    setColWidths({});

    (async () => {
      try {
        const wb = XLSX.read(new Uint8Array(data), { type: 'array', cellFormula: true, cellNF: true, sheetStubs: true });
        const result: SheetGrid[] = [];
        for (const name of wb.SheetNames.slice(0, 30)) {
          const ws = wb.Sheets[name];
          if (!ws) continue;
          const ref = ws['!ref'] || 'A1';
          const range = XLSX.utils.decode_range(ref);
          const totalRows = Math.min(2000, range.e.r + 1);
          const totalCols = Math.min(50, range.e.c + 1);

          const computedFormulas = evaluateFormulaGrid(ws as unknown as Record<string, unknown>);
          const rows: string[][] = [];
          for (let r = 0; r < totalRows; r++) {
            const rowCells: string[] = [];
            for (let c = 0; c < totalCols; c++) {
              const addr = XLSX.utils.encode_cell({ r, c });
              const cell = ws[addr] as { w?: string; v?: unknown; f?: string; t?: string } | undefined;
              let text = '';
              if (cell) {
                if (computedFormulas.has(addr)) text = computedFormulas.get(addr)!;
                else if (cell.f && cell.t === 'z') text = '=' + String(cell.f);
                else if (cell.w !== undefined) text = String(cell.w);
                else if (cell.v !== undefined && cell.v !== null && cell.t !== 'z') text = String(cell.v);
              }
              rowCells.push(text);
            }
            rows.push(rowCells);
          }

          const merges: Array<{ row: number; col: number; rowSpan: number; colSpan: number }> = [];
          for (const m of (ws['!merges'] || []).slice(0, 500)) {
            if (m.s.r >= totalRows || m.s.c >= totalCols) continue;
            merges.push({
              row: m.s.r,
              col: m.s.c,
              rowSpan: Math.min(m.e.r - m.s.r + 1, totalRows - m.s.r),
              colSpan: Math.min(m.e.c - m.s.c + 1, totalCols - m.s.c),
            });
          }

          result.push({
            name,
            rows,
            rowCount: range.e.r + 1,
            colCount: range.e.c + 1,
            merges,
            maxColLetters: [],
          });
        }
        if (!cancelled) { setSheets(result); setLoading(false); }
      } catch (err) {
        if (!cancelled) {
          setLoading(false);
          setError(err instanceof Error ? err.message : '表格解析失败');
        }
      }
    })();

    return () => { cancelled = true; };
  }, [data]);

  const sheet = sheets[Math.min(active, Math.max(0, sheets.length - 1))];

  const { mergeMap, covered } = useMemo(() => {
    const mm = new Map<string, { rowSpan: number; colSpan: number }>();
    const cov = new Set<string>();
    for (const m of sheet?.merges ?? []) {
      mm.set(`${m.row}:${m.col}`, { rowSpan: m.rowSpan, colSpan: m.colSpan });
      for (let r = m.row; r < m.row + m.rowSpan; r++) {
        for (let c = m.col; c < m.col + m.colSpan; c++) {
          if (r !== m.row || c !== m.col) cov.add(`${r}:${c}`);
        }
      }
    }
    return { mergeMap: mm, covered: cov };
  }, [sheet]);

  // 估算默认列宽（按前 30 行内容长度自适应）
  const defaultWidths = useMemo(() => {
    if (!sheet) return [];
    const out: number[] = [];
    for (let c = 0; c < Math.min(50, Math.max(1, ...sheet.rows.map(r => r.length))); c++) {
      let maxLen = 6;
      for (let r = 0; r < Math.min(30, sheet.rows.length); r++) {
        const v = sheet.rows[r]?.[c] || '';
        let w = 0;
        for (const ch of v) w += ch.charCodeAt(0) > 255 ? 2 : 1;
        if (w > maxLen) maxLen = Math.min(40, w);
      }
      out.push(Math.max(72, maxLen * 8 + 22));
    }
    return out;
  }, [sheet]);

  if (loading) {
    return <div className="flex h-full items-center justify-center gap-2 bg-white text-body-sm text-muted"><Loader2 size={20} className="animate-spin text-brand" /><span>正在加载…</span></div>;
  }
  if (error) return <div className="flex h-full items-center justify-center p-6 text-body-sm text-danger">{error}</div>;
  if (!sheet) return <div className="flex h-full items-center justify-center bg-white text-body-sm text-muted">工作簿中没有工作表</div>;

  const colCount = defaultWidths.length;

  const startResize = (e: React.MouseEvent, ci: number) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const key = `${sheet.name}-${ci}`;
    const startW = colWidths[key] ?? defaultWidths[ci] ?? 100;
    const onMove = (ev: MouseEvent) => {
      const w = Math.max(56, Math.min(480, startW + (ev.clientX - startX)));
      setColWidths(prev => ({ ...prev, [key]: w }));
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  };

  return (
    <div className="flex h-full flex-col bg-white">
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-zinc-200 bg-[#f8f9fb] px-3 text-[11px] text-zinc-500">
        <span className="font-medium text-zinc-700">{sheet.name}</span>
        <span>{sheet.rowCount} 行 × {sheet.colCount} 列{sheet.rowCount > 2000 ? '（显示前 2000 行）' : ''}</span>
      </div>

      <div className="flex-1 overflow-auto">
        <table className="border-collapse text-[12.5px]" style={{ tableLayout: 'fixed' }}>
          <colgroup>
            <col style={{ width: 44 }} />
            {defaultWidths.map((w, ci) => <col key={ci} style={{ width: colWidths[`${sheet.name}-${ci}`] ?? w }} />)}
          </colgroup>
          <thead className="sticky top-0 z-10">
            <tr>
              <th className="sticky left-0 z-20 h-7 border-r border-b border-zinc-300 bg-[#eef0f4]" />
              {Array.from({ length: colCount }).map((_, ci) => (
                <th key={ci} className="relative h-7 border-r border-b border-zinc-300 bg-[#eef0f4] px-2 text-center font-medium text-zinc-600">
                  <span>{colLetter(ci)}</span>
                  <div
                    onMouseDown={e => startResize(e, ci)}
                    className="absolute inset-y-0 right-0 w-1.5 cursor-col-resize hover:bg-brand/50"
                    title="拖拽调整列宽"
                  />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sheet.rows.map((row, ri) => {
              const isHeader = ri === 0;
              return (
                <tr key={ri} className={cn(!isHeader && ri % 2 === 1 && 'bg-[#fafbfc]')}>
                  <td className="sticky left-0 z-[5] h-7 border-r border-b border-zinc-300 bg-[#eef0f4] text-center text-[11px] text-zinc-500">{ri + 1}</td>
                  {Array.from({ length: colCount }).map((_, ci) => {
                    if (covered.has(`${ri}:${ci}`)) return null;
                    const span = mergeMap.get(`${ri}:${ci}`);
                    const val = row[ci] ?? '';
                    const isNum = !isHeader && looksLikeNumber(val);
                    return (
                      <td
                        key={ci}
                        rowSpan={span?.rowSpan}
                        colSpan={span?.colSpan}
                        className={cn(
                          'truncate border-b border-r border-zinc-200 px-2.5 py-1.5 text-zinc-800',
                          isHeader ? 'bg-[#f1effd] font-semibold text-[#4c3fd1]' : isNum ? 'text-right tabular-nums' : 'text-left',
                        )}
                        title={val}
                      >
                        {val}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {sheets.length > 1 && (
        <div className="flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-t border-zinc-200 bg-[#f4f5f8] px-2">
          {sheets.map((s, i) => (
            <button
              key={s.name}
              type="button"
              onClick={() => setActive(i)}
              className={cn(
                'flex h-7 shrink-0 items-center rounded-t-md border px-3 text-[12px] transition-colors',
                i === active ? 'border-zinc-200 border-b-white bg-white font-medium text-[#4c3fd1]' : 'border-transparent text-zinc-500 hover:bg-white/60',
              )}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
