import PptxGenJS from 'pptxgenjs';

export interface PptxSlideSpec {
  layout: 'cover' | 'toc' | 'titleContent' | 'twoColumn' | 'table' | 'quote' | 'imageFull' | 'imageSide' | 'end';
  title?: string;
  subtitle?: string;
  bullets?: Array<string | { text: string; level?: number }>;
  leftTitle?: string;
  rightTitle?: string;
  leftBullets?: Array<string | { text: string; level?: number }>;
  rightBullets?: Array<string | { text: string; level?: number }>;
  tableHeaders?: string[];
  tableRows?: Array<Array<string | number>>;
  quote?: string;
  notes?: string;
  imageDataBase64?: string;
  imageMimeType?: string;
  imageFormat?: 'png' | 'jpeg';
  imageWidth?: number;
  imageHeight?: number;
  imageCaption?: string;
}

const PPT_THEMES: Record<string, { primary: string; secondary: string; bg: string; cardBg: string; text: string; muted: string; accentBg: string }> = {
  violet: { primary: '5B4CE6', secondary: '8B7AFF', bg: 'FAFAFE', cardBg: 'F1EFFC', text: '1D1D29', muted: '66667A', accentBg: 'EEEBFF' },
  ocean: { primary: '0F6CBD', secondary: '38BDF8', bg: 'F8FBFE', cardBg: 'EBF4FC', text: '13263D', muted: '54677D', accentBg: 'E3F1FE' },
  warm: { primary: 'C05621', secondary: 'F59E0B', bg: 'FEFCF9', cardBg: 'FDF2E7', text: '2C221E', muted: '756358', accentBg: 'FCEBD9' },
};

function normalizeBullets(items?: Array<string | { text: string; level?: number }>) {
  return (items ?? []).map(item => typeof item === 'string' ? { text: item, level: 0 } : { text: String(item.text || ''), level: Math.min(2, Math.max(0, item.level ?? 0)) }).filter(i => i.text.trim());
}

export async function generatePptxBuffer(title: string, slides: PptxSlideSpec[], themeInput?: string): Promise<Uint8Array> {
  const pptx = new PptxGenJS();
  // 本文件所有 x/y/w/h 坐标均按 13.333×7.5 英寸排版（pptxgenjs 的 16:9 宽屏标准是 LAYOUT_WIDE，LAYOUT_16x9 只有 10×5.625 会裁掉右下内容）
  pptx.layout = 'LAYOUT_WIDE';
  pptx.title = title;
  pptx.author = 'Knowria';
  pptx.company = 'Knowria';

  const theme = PPT_THEMES[themeInput || 'violet'] || PPT_THEMES['violet'];
  const FONT = 'Microsoft YaHei';

  const list = slides.length > 0 ? slides.slice(0, 40) : [{ layout: 'titleContent' as const, title, bullets: [title] }];
  list.forEach((spec, index) => {
    const slide = pptx.addSlide();
    slide.background = { color: theme.bg };
    if (spec.notes) slide.addNotes(String(spec.notes));

    const layout = spec.layout || 'titleContent';

    if (layout === 'cover') {
      slide.background = { color: theme.primary };
      slide.addShape(pptx.ShapeType.rect, { x: 0, y: 6.3, w: 13.33, h: 1.2, fill: { color: theme.secondary, transparency: 35 } });
      slide.addText(spec.title || title || '', {
        x: 0.9, y: 2.0, w: (spec.imageDataBase64 ? 6.8 : 11.5), h: 1.5, fontFace: FONT, fontSize: 38, bold: true, color: 'FFFFFF', valign: 'middle', fit: 'shrink',
      });
      if (spec.imageDataBase64) {
        slide.addImage({ data: `data:${spec.imageMimeType || (spec.imageFormat === 'jpeg' ? 'image/jpeg' : 'image/png')};base64,${spec.imageDataBase64}`, x: 8.2, y: 1.6, w: 4.2, h: 3.5, sizing: { type: 'contain', w: 4.2, h: 3.5 } } as never);
      }
      if (spec.subtitle) {
        slide.addText(String(spec.subtitle), {
          x: 0.9, y: 3.65, w: spec.imageDataBase64 ? 6.8 : 11.0, h: 0.8, fontFace: FONT, fontSize: 20, color: 'EEEAFF', valign: 'middle', fit: 'shrink',
        });
      }
      slide.addText('Knowria 生成', {
        x: 0.9, y: 5.2, w: 4, h: 0.4, fontFace: FONT, fontSize: 12, color: 'D5CEFF',
      });
      return;
    }

    if (layout === 'end') {
      slide.background = { color: theme.primary };
      slide.addText(spec.title || '谢谢观看', {
        x: 1, y: 2.6, w: 11.3, h: 1.2, fontFace: FONT, fontSize: 40, bold: true, color: 'FFFFFF', align: 'center', valign: 'middle',
      });
      if (spec.subtitle) {
        slide.addText(String(spec.subtitle), {
          x: 1, y: 3.9, w: 11.3, h: 0.6, fontFace: FONT, fontSize: 18, color: 'EEEAFF', align: 'center',
        });
      }
      return;
    }

    // 通用顶栏：色条 + 标题 + 细线
    slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.18, h: 7.5, fill: { color: theme.primary } });
    slide.addText(String(spec.title || title), {
      x: 0.55, y: 0.35, w: 12.0, h: 0.7, fontFace: FONT, fontSize: 26, bold: true, color: theme.text, valign: 'middle', fit: 'shrink',
    });
    slide.addShape(pptx.ShapeType.line, { x: 0.55, y: 1.18, w: 12.1, h: 0, line: { color: 'E2E2EE', width: 1 } });

    if (layout === 'imageFull') {
      const cap = spec.imageCaption ? `图源：${spec.imageCaption}` : '';
      if (spec.imageDataBase64) {
        slide.addImage({ data: `data:${spec.imageMimeType || (spec.imageFormat === 'jpeg' ? 'image/jpeg' : 'image/png')};base64,${spec.imageDataBase64}`, x: 0.55, y: 1.4, w: 12.2, h: 4.95, sizing: { type: 'contain', w: 12.2, h: 4.95 } } as never);
      }
      if (cap) slide.addText(cap, { x: 0.55, y: 6.5, w: 12.2, h: 0.35, fontFace: FONT, fontSize: 11, color: theme.muted, align: 'right' });
    } else if (layout === 'imageSide') {
      if (spec.imageDataBase64) {
        slide.addImage({ data: `data:${spec.imageMimeType || (spec.imageFormat === 'jpeg' ? 'image/jpeg' : 'image/png')};base64,${spec.imageDataBase64}`, x: 7.0, y: 1.45, w: 5.7, h: 4.85, sizing: { type: 'contain', w: 5.7, h: 4.85 } } as never);
      }
      if (spec.imageCaption) slide.addText(spec.imageCaption.slice(0, 120), { x: 7.0, y: 6.35, w: 5.7, h: 0.35, fontFace: FONT, fontSize: 10, color: theme.muted });
      const items = normalizeBullets(spec.bullets);
      slide.addText(items.map(it => ({
        text: it.text,
        options: { fontFace: FONT, fontSize: it.level > 0 ? 16 : 19, color: it.level > 0 ? theme.muted : theme.text, bullet: { code: '2022' }, indentLevel: it.level, breakLine: true, paraSpaceAfter: 12 },
      })), { x: 0.75, y: 1.5, w: 6.0, h: 5.0, valign: 'top' });
    } else if (layout === 'toc') {
      const items = normalizeBullets(spec.bullets);
      items.slice(0, 6).forEach((item, i) => {
        const col = i % 2;
        const row = Math.floor(i / 2);
        const x = 0.7 + col * 6.1;
        const y = 1.65 + row * 1.6;
        slide.addShape(pptx.ShapeType.roundRect, { x, y, w: 5.8, h: 1.2, rectRadius: 0.08, fill: { color: theme.cardBg } });
        slide.addText(String(i + 1).padStart(2, '0'), { x: x + 0.2, y: y + 0.2, w: 0.9, h: 0.8, fontFace: FONT, fontSize: 26, bold: true, color: theme.primary, valign: 'middle' });
        slide.addText(item.text, { x: x + 1.15, y: y + 0.2, w: 4.4, h: 0.8, fontFace: FONT, fontSize: 18, color: theme.text, valign: 'middle' });
      });
    } else if (layout === 'twoColumn') {
      const cards: Array<{ title?: string; items?: Array<string | { text: string; level?: number }>; x: number }> = [
        { title: spec.leftTitle || '', items: spec.leftBullets?.length ? spec.leftBullets : spec.bullets, x: 0.55 },
        { title: spec.rightTitle || '', items: spec.rightBullets, x: 6.75 },
      ];
      for (const card of cards) {
        slide.addShape(pptx.ShapeType.roundRect, { x: card.x, y: 1.45, w: 5.85, h: 5.1, rectRadius: 0.1, fill: { color: theme.cardBg } });
        if (card.title) {
          slide.addText(String(card.title), { x: card.x + 0.3, y: 1.65, w: 5.25, h: 0.5, fontFace: FONT, fontSize: 18, bold: true, color: theme.primary });
        }
        const items = normalizeBullets(card.items);
        const top = card.title ? 2.35 : 1.75;
        slide.addText(items.map(it => ({
          text: it.text,
          options: { fontFace: FONT, fontSize: it.level > 0 ? 15 : 17, color: it.level > 0 ? theme.muted : theme.text, bullet: { code: '2022' }, indentLevel: it.level, breakLine: true, paraSpaceAfter: 10 },
        })), { x: card.x + 0.3, y: top, w: 5.25, h: 3.9, valign: 'top' });
      }
    } else if (layout === 'table') {
      const headers = (spec.tableHeaders ?? []).map(h => String(h));
      const rows = (spec.tableRows ?? []).map(r => r.map(c => String(c ?? '')));
      const tableData: Array<Array<{ text: string; options?: Record<string, unknown> }>> = [];
      const colCount = Math.max(headers.length, ...rows.map(r => r.length), 1);
      if (headers.length > 0) {
        tableData.push(Array.from({ length: colCount }, (_, i) => ({
          text: headers[i] ?? '',
          options: { fill: { color: theme.primary }, color: 'FFFFFF', bold: true, align: 'center', fontSize: 14 },
        })));
      }
      rows.slice(0, 20).forEach((r, ri) => {
        tableData.push(Array.from({ length: colCount }, (_, i) => ({
          text: r[i] ?? '',
          options: { fill: { color: ri % 2 === 0 ? 'FFFFFF' : theme.cardBg }, color: theme.text, fontSize: 12 },
        })));
      });
      slide.addTable(tableData as never, {
        x: 0.55, y: 1.45, w: 12.2, fontFace: FONT, border: { pt: 0.5, color: 'E0E0EE' }, valign: 'middle', autoPage: true,
      });
    } else if (layout === 'quote') {
      slide.addShape(pptx.ShapeType.roundRect, { x: 1.2, y: 2.0, w: 10.8, h: 3.4, rectRadius: 0.15, fill: { color: theme.accentBg } });
      slide.addText(`“${spec.quote || spec.title || ''}”`, {
        x: 1.7, y: 2.5, w: 9.8, h: 1.8, fontFace: FONT, fontSize: 26, italic: true, bold: true, color: theme.primary, align: 'center', valign: 'middle',
      });
      if (spec.subtitle) {
        slide.addText(`— ${spec.subtitle}`, { x: 1.7, y: 4.4, w: 9.8, h: 0.5, fontFace: FONT, fontSize: 16, color: theme.muted, align: 'right' });
      }
    } else {
      // titleContent
      const items = normalizeBullets(spec.bullets);
      slide.addText(items.map(it => ({
        text: it.text,
        options: {
          fontFace: FONT,
          fontSize: it.level > 0 ? 17 : 20,
          color: it.level > 0 ? theme.muted : theme.text,
          bullet: { code: it.level > 0 ? '25E6' : '2022' },
          indentLevel: it.level,
          breakLine: true,
          paraSpaceAfter: it.level > 0 ? 8 : 14,
        },
      })), { x: 0.8, y: 1.55, w: 11.7, h: 4.9, valign: 'top' });
    }

    slide.addText(String(index + 1), {
      x: 12.1, y: 7.0, w: 0.8, h: 0.3, fontFace: FONT, fontSize: 11, color: theme.muted, align: 'right',
    });
  });

  const data = await pptx.write({ outputType: 'nodebuffer' });
  return new Uint8Array(data as Buffer);
}
