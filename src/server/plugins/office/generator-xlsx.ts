import ExcelJS from 'exceljs';

export interface XlsxSheetSpec {
  name: string;
  columns?: Array<{ header: string; width?: number; numFmt?: string }>;
  rows?: unknown[][];
  formulas?: Record<string, string>;
  freezeHeader?: boolean;
  autoFilter?: boolean;
}

function estimateDisplayWidth(value: unknown): number {
  if (value === null || value === undefined) return 0;
  const str = typeof value === 'object' && 'formula' in (value as Record<string, unknown>) ? String((value as { formula?: string }).formula || '') : String(value);
  let width = 0;
  for (const ch of str) width += ch.charCodeAt(0) > 255 ? 2 : 1;
  return width;
}

export async function generateXlsxBuffer(sheets: XlsxSheetSpec[]): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Knowria';
  wb.created = new Date();

  const usedNames = new Set<string>();
  const sheetSpecs = sheets.length > 0 ? sheets.slice(0, 20) : [{ name: 'Sheet1', rows: [] }];

  for (const spec of sheetSpecs) {
    const baseName = String(spec.name || 'Sheet1').replace(/[\[\]:*?/\\]/gu, '_').slice(0, 28) || 'Sheet1';
    let name = baseName;
    let n = 2;
    while (usedNames.has(name)) name = `${baseName.slice(0, 24)}-${n++}`;
    usedNames.add(name);

    const ws = wb.addWorksheet(name, { views: spec.freezeHeader === false ? [] : [{ state: 'frozen', ySplit: 1 }] });
    const columns = Array.isArray(spec.columns) ? spec.columns : [];
    if (columns.length > 0) {
      ws.columns = columns.map(c => ({
        header: String(c.header || ''),
        key: String(c.header || ''),
        width: typeof c.width === 'number' ? Math.min(60, Math.max(8, c.width)) : 16,
      }));
    }
    const rows = Array.isArray(spec.rows) ? spec.rows : [];
    rows.forEach(r => {
      const rowArr = Array.isArray(r) ? r.map(v => {
        if (typeof v === 'string' && v.startsWith('=') && /^=[A-Z0-9+\-*/(),.:= ]+$/iu.test(v)) return { formula: v.slice(1) } as unknown;
        return v;
      }) : [r];
      ws.addRow(rowArr);
    });

    // 应用显式单元格公式（键为 A1 形式）
    if (spec.formulas && typeof spec.formulas === 'object') {
      for (const [addr, formula] of Object.entries(spec.formulas).slice(0, 500)) {
        if (!/^[A-Z]{1,3}[1-9][0-9]{0,5}$/iu.test(addr) || typeof formula !== 'string' || formula.length > 500) continue;
        ws.getCell(addr.toUpperCase()).value = { formula: formula.replace(/^=/u, '') };
      }
    }

    const colCount = Math.max(columns.length, rows.reduce((m, r) => Math.max(m, Array.isArray(r) ? r.length : 1), 1), 1);
    const headerRow = ws.getRow(1);
    headerRow.height = 24;
    headerRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      if (colNumber > colCount) return;
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11, name: 'Calibri' };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF5B4CE6' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    });

    for (let r = 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        if (colNumber > colCount) return;
        if (r > 1) {
          if (r % 2 === 1) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8F8FC' } };
          }
          cell.font = { size: 11, color: { argb: 'FF222222' } };
          cell.alignment = { vertical: 'middle', wrapText: true };
        }
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFE6E6EF' } },
          bottom: { style: 'thin', color: { argb: 'FFE6E6EF' } },
          left: { style: 'thin', color: { argb: 'FFE6E6EF' } },
          right: { style: 'thin', color: { argb: 'FFE6E6EF' } },
        };
        const customFmt = columns[colNumber - 1]?.numFmt;
        if (customFmt && r > 1) cell.numFmt = customFmt;
      });
    }

    // 自适应列宽（未显式指定 width 时按内容估算）
    for (let c = 1; c <= colCount; c++) {
      const col = ws.getColumn(c);
      const explicitWidth = columns[c - 1]?.width;
      if (typeof explicitWidth === 'number') continue;
      let maxWidth = 8;
      for (let r = 1; r <= Math.min(ws.rowCount, 200); r++) {
        const w = estimateDisplayWidth(ws.getRow(r).getCell(c).value);
        if (w > maxWidth) maxWidth = w;
      }
      col.width = Math.min(50, Math.max(10, maxWidth + 4));
    }

    if (spec.autoFilter !== false && colCount > 1 && ws.rowCount > 1) {
      ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: colCount } };
    }
  }

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return new Uint8Array(arrayBuffer);
}
