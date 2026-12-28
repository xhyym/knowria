import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  PageNumber,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  ImageRun,
} from 'docx';

export interface DocxBlock {
  type: 'title' | 'subtitle' | 'heading' | 'paragraph' | 'bullets' | 'numbered' | 'table' | 'quote' | 'callout' | 'pageBreak' | 'image';
  level?: number;
  text?: string;
  items?: string[];
  headers?: string[];
  rows?: Array<Array<string | number>>;
  imageBytes?: Uint8Array;
  imageFormat?: 'png' | 'jpeg';
  imageWidth?: number;
  imageHeight?: number;
  caption?: string;
}

export type DocxTheme = 'business' | 'official' | 'academic';

const THEMES: Record<DocxTheme, {
  accentHex: string;
  headerFill: string;
  headerTextHex: string;
  softFill: string;
  titleFont: string;
  bodyFont: string;
  asciiFont: string;
  titleSizePt: number;
  bodySizePt: number;
  lineSpacing: number;
}> = {
  business: {
    accentHex: '5B4CE6',
    headerFill: '5B4CE6',
    headerTextHex: 'FFFFFF',
    softFill: 'F4F2FF',
    titleFont: '微软雅黑',
    bodyFont: '等线',
    asciiFont: 'Calibri',
    titleSizePt: 22,
    bodySizePt: 11,
    lineSpacing: 336,
  },
  official: {
    accentHex: 'C00000',
    headerFill: 'C00000',
    headerTextHex: 'FFFFFF',
    softFill: 'FDF3F3',
    titleFont: '方正小标宋简体',
    bodyFont: '仿宋',
    asciiFont: 'Times New Roman',
    titleSizePt: 22,
    bodySizePt: 12,
    lineSpacing: 360,
  },
  academic: {
    accentHex: '222222',
    headerFill: '333333',
    headerTextHex: 'FFFFFF',
    softFill: 'F5F5F5',
    titleFont: '宋体',
    bodyFont: '宋体',
    asciiFont: 'Times New Roman',
    titleSizePt: 20,
    bodySizePt: 11,
    lineSpacing: 360,
  },
};

function fontTuple(cjk: string, ascii: string) {
  return { ascii, hAnsi: ascii, eastAsia: cjk, cs: ascii };
}

/** 支持简单的 **加粗** 行内标记解析 */
function parseInlineRuns(text: string, cjkFont: string, asciiFont: string, sizeHalfPt: number, baseColor?: string): TextRun[] {
  const runs: TextRun[] = [];
  const parts = String(text).split(/(\*\*[^*]+\*\*)/gu);
  for (const part of parts) {
    if (!part) continue;
    const isBold = part.startsWith('**') && part.endsWith('**') && part.length > 4;
    const clean = isBold ? part.slice(2, -2) : part;
    runs.push(new TextRun({
      text: clean,
      bold: isBold || undefined,
      size: sizeHalfPt,
      font: fontTuple(cjkFont, asciiFont),
      ...(baseColor ? { color: baseColor } : {}),
    }));
  }
  return runs.length > 0 ? runs : [new TextRun({ text: '', size: sizeHalfPt, font: fontTuple(cjkFont, asciiFont) })];
}

export async function generateDocxBuffer(title: string, blocks: DocxBlock[], themeInput?: string): Promise<Uint8Array> {
  const themeKey: DocxTheme = themeInput === 'official' || themeInput === 'academic' ? themeInput : 'business';
  const t = THEMES[themeKey];
  const bodyHalfPt = Math.round(t.bodySizePt * 2);

  const children: Array<Paragraph | Table> = [];

  if (blocks.length === 0 || !blocks.some(b => b.type === 'title')) {
    children.push(new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 280 },
      children: [new TextRun({ text: title, bold: true, size: t.titleSizePt * 2, color: t.accentHex, font: fontTuple(t.titleFont, t.asciiFont) })],
    }));
  }

  for (const b of blocks) {
    switch (b.type) {
      case 'title': {
        children.push(new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 120, after: 280 },
          children: [new TextRun({ text: String(b.text || title), bold: true, size: t.titleSizePt * 2, color: t.accentHex, font: fontTuple(t.titleFont, t.asciiFont) })],
        }));
        break;
      }
      case 'subtitle': {
        children.push(new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 320 },
          children: [new TextRun({ text: String(b.text || ''), size: 24, color: '666666', font: fontTuple(t.bodyFont, t.asciiFont) })],
        }));
        break;
      }
      case 'heading': {
        const level = b.level === 2 ? HeadingLevel.HEADING_2 : b.level === 3 ? HeadingLevel.HEADING_3 : HeadingLevel.HEADING_1;
        const size = b.level === 2 ? 28 : b.level === 3 ? 24 : 32;
        children.push(new Paragraph({
          heading: level,
          spacing: { before: 280, after: 140 },
          border: b.level === 1 || !b.level ? { bottom: { style: BorderStyle.SINGLE, size: 6, color: t.accentHex, space: 4 } } : undefined,
          children: [new TextRun({ text: String(b.text || ''), bold: true, size, color: b.level === 3 ? '333333' : t.accentHex, font: fontTuple(t.titleFont, t.asciiFont) })],
        }));
        break;
      }
      case 'paragraph': {
        children.push(new Paragraph({
          spacing: { after: 140, line: t.lineSpacing },
          indent: themeKey === 'official' ? { firstLine: bodyHalfPt * 2 } : undefined,
          children: parseInlineRuns(String(b.text || ''), t.bodyFont, t.asciiFont, bodyHalfPt),
        }));
        break;
      }
      case 'bullets': {
        for (const item of b.items ?? []) {
          children.push(new Paragraph({
            bullet: { level: 0 },
            spacing: { after: 90, line: t.lineSpacing },
            children: parseInlineRuns(String(item), t.bodyFont, t.asciiFont, bodyHalfPt),
          }));
        }
        break;
      }
      case 'numbered': {
        (b.items ?? []).forEach((item, idx) => {
          children.push(new Paragraph({
            indent: { left: 360, hanging: 240 },
            spacing: { after: 90, line: t.lineSpacing },
            children: parseInlineRuns(`${idx + 1}. ${item}`, t.bodyFont, t.asciiFont, bodyHalfPt),
          }));
        });
        break;
      }
      case 'quote':
      case 'callout': {
        children.push(new Paragraph({
          shading: { type: ShadingType.CLEAR, color: 'auto', fill: t.softFill },
          border: { left: { style: BorderStyle.SINGLE, size: 18, color: t.accentHex, space: 10 } },
          indent: { left: 240 },
          spacing: { before: 120, after: 180, line: t.lineSpacing },
          children: parseInlineRuns(String(b.text || ''), t.bodyFont, t.asciiFont, bodyHalfPt, '444444'),
        }));
        break;
      }
      case 'table': {
        const headers = (b.headers ?? []).map(h => String(h));
        const rows = (b.rows ?? []).map(r => r.map(c => String(c ?? '')));
        const colCount = Math.max(headers.length, ...rows.map(r => r.length), 1);
        const border = { style: BorderStyle.SINGLE, size: 4, color: 'D9D9E3' };
        const cellBorders = { top: border, bottom: border, left: border, right: border };
        const buildRow = (cells: string[], isHeader: boolean) => new TableRow({
          tableHeader: isHeader || undefined,
          cantSplit: true,
          children: Array.from({ length: colCount }, (_, idx) => new TableCell({
            width: { size: Math.floor(100 / colCount), type: WidthType.PERCENTAGE },
            borders: cellBorders,
            margins: { top: 90, bottom: 90, left: 120, right: 120 },
            shading: { type: ShadingType.CLEAR, color: 'auto', fill: isHeader ? t.headerFill : 'FFFFFF' },
            children: [new Paragraph({
              children: [new TextRun({
                text: cells[idx] ?? '',
                bold: isHeader || undefined,
                color: isHeader ? t.headerTextHex : '222222',
                size: bodyHalfPt - 2,
                font: fontTuple(isHeader ? t.titleFont : t.bodyFont, t.asciiFont),
              })],
            })],
          })),
        });
        const tableRows: TableRow[] = [];
        if (headers.length > 0) tableRows.push(buildRow(headers, true));
        rows.forEach((r, i) => {
          if (headers.length === 0 && i === 0) tableRows.push(buildRow(r, true));
          else tableRows.push(buildRow(r, false));
        });
        children.push(new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: tableRows,
        }));
        children.push(new Paragraph({ spacing: { after: 120 }, children: [] }));
        break;
      }
      case 'pageBreak': {
        children.push(new Paragraph({ pageBreakBefore: true, children: [] }));
        break;
      }
      case 'image': {
        if (b.imageBytes && b.imageBytes.byteLength > 0) {
          const w = Math.min(580, Math.max(80, Math.round(b.imageWidth || 520)));
          const h = Math.round(w * ((b.imageHeight || 360) / (b.imageWidth || 520)));
          children.push(new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 160, after: 60 },
            children: [new ImageRun({ data: b.imageBytes, type: b.imageFormat === 'jpeg' ? 'jpg' : 'png', transformation: { width: w, height: Math.min(560, h) } } as never)],
          }));
          if (b.caption) {
            children.push(new Paragraph({
              alignment: AlignmentType.CENTER,
              spacing: { after: 200 },
              children: [new TextRun({ text: b.caption, size: 18, color: '777777', font: fontTuple(t.bodyFont, t.asciiFont) })],
            }));
          }
        }
        break;
      }
      default:
        break;
    }
  }

  const doc = new Document({
    creator: 'Knowria',
    title,
    styles: {
      default: {
        document: {
          run: { size: bodyHalfPt, font: fontTuple(t.bodyFont, t.asciiFont) },
        },
      },
    },
    numbering: {
      config: [{
        reference: 'knowria-numbered',
        levels: [{ level: 0, format: 'decimal', text: '%1.', alignment: AlignmentType.LEFT }],
      }],
    },
    sections: [{
      properties: {},
      headers: {
        default: new Header({
          children: [new Paragraph({
            alignment: AlignmentType.RIGHT,
            children: [new TextRun({ text: title.slice(0, 60), size: 18, color: '999999', font: fontTuple(t.bodyFont, t.asciiFont) })],
          })],
        }),
      },
      footers: {
        default: new Footer({
          children: [new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [
              new TextRun({ children: ['第 ', PageNumber.CURRENT, ' 页 / 共 ', PageNumber.TOTAL_PAGES, ' 页'], size: 18, color: '888888', font: fontTuple(t.bodyFont, t.asciiFont) }),
            ],
          })],
        }),
      },
      children,
    }],
  });

  const buf = await Packer.toBuffer(doc);
  return new Uint8Array(buf);
}
