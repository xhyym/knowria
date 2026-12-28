import { posix } from 'node:path';
import yauzl from 'yauzl';

export interface PptxTextRunStyle {
  text: string;
  bold?: boolean;
  italic?: boolean;
  color?: string;
  sizePt?: number;
}

export interface PptxParagraphItem {
  level: number;
  align?: 'left' | 'center' | 'right';
  runs: PptxTextRunStyle[];
  spaceAfterPt?: number;
  bulletChar?: string;
}

export type PptxVisualElement =
  | {
      kind: 'text';
      x: number; y: number; w: number; h: number; // 0–100 百分比坐标
      shape: 'rect' | 'roundRect' | 'ellipse' | 'line' | 'none';
      fillColor?: string;
      lineColor?: string;
      valign?: 'top' | 'middle' | 'bottom';
      paragraphs: PptxParagraphItem[];
    }
  | {
      kind: 'image';
      x: number; y: number; w: number; h: number;
      dataUrl: string;
    }
  | {
      kind: 'table';
      x: number; y: number; w: number; h: number;
      rows: Array<Array<{ text: string; fillColor?: string; color?: string; bold?: boolean; sizePt?: number }>>;
    };

export interface PptxLayoutSlide {
  slideNumber: number;
  backgroundColor: string;
  elements: PptxVisualElement[];
  notes?: string;
}

export interface PptxLayoutResult {
  widthIn: number;
  heightIn: number;
  slides: PptxLayoutSlide[];
}

function decodeXml(s: string): string {
  return s
    .replace(/&amp;/gu, '&')
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>')
    .replace(/&quot;/gu, '"')
    .replace(/&apos;/gu, "'")
    .replace(/&#x([0-9a-fA-F]+);/gu, (_, h: string) => String.fromCodePoint(Number.parseInt(h, 16)))
    .replace(/&#(\d+);/gu, (_, d: string) => String.fromCodePoint(Number(d)));
}

function cleanInlineText(raw: string): string {
  return decodeXml(raw)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/gu, '')
    .replace(/[ \t]+/gu, ' ');
}

function readZipEntries(buf: Uint8Array): Promise<{ xml: Map<string, string>; media: Map<string, { mime: string; b64: string }> }> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(Buffer.from(buf), { lazyEntries: true, decodeStrings: true }, (err, archive) => {
      if (err || !archive) { reject(err || new Error('无效的 PPTX zip')); return; }
      const xml = new Map<string, string>();
      const media = new Map<string, { mime: string; b64: string }>();
      archive.readEntry();
      archive.on('entry', (entry) => {
        const name = entry.fileName;
        const isXml = /\.(xml|rels)$/iu.test(name);
        const isMedia = /^ppt\/media\/[^/]+$/iu.test(name);
        if (!isXml && !isMedia) { archive.readEntry(); return; }
        if (entry.uncompressedSize > 20 * 1024 * 1024) { archive.readEntry(); return; }
        archive.openReadStream(entry, (e2, stream) => {
          if (e2 || !stream) { archive.readEntry(); return; }
          const chunks: Buffer[] = [];
          let total = 0;
          stream.on('data', (c: Buffer) => {
            total += c.length;
            if (total <= 20 * 1024 * 1024) chunks.push(c);
          });
          stream.on('end', () => {
            const full = Buffer.concat(chunks);
            if (isXml) {
              xml.set(name, full.toString('utf8'));
            } else {
              const ext = name.split('.').pop()?.toLowerCase();
              const mime = ext === 'png' ? 'image/png' : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : 'image/png';
              media.set(name, { mime, b64: full.toString('base64') });
            }
            archive.readEntry();
          });
          stream.on('error', () => archive.readEntry());
        });
      });
      archive.on('end', () => resolve({ xml, media }));
      archive.on('error', reject);
    });
  });
}

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([a-zA-Z0-9_:-]+)\s*=\s*"([^"]*)"/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tag)) !== null) out[m[1]!] = decodeXml(m[2]!);
  return out;
}

/** 从 solidFill 片段中提取 srgbClr 颜色（带 #），支持 schemeClr 基础映射 */
function extractSolidColor(xmlFragment: string | undefined): string | undefined {
  if (!xmlFragment) return undefined;
  const solid = /<a:solidFill\b[^>]*>([\s\S]*?)<\/a:solidFill>/u.exec(xmlFragment)?.[1];
  if (!solid) return undefined;
  const srgb = /<a:srgbClr\b[^>]*\bval="([0-9a-fA-F]{6})"/u.exec(solid)?.[1];
  if (srgb) return `#${srgb}`;
  const scheme = /<a:schemeClr\b[^>]*\bval="([^"]+)"/u.exec(solid)?.[1];
  const schemeMap: Record<string, string> = {
    bg1: '#ffffff', lt1: '#ffffff', tx1: '#1f2328', dk1: '#1f2328',
    bg2: '#f5f5f7', lt2: '#f5f5f7', tx2: '#444444', dk2: '#444444',
    accent1: '#5b4ce6', accent2: '#8b7aff', accent3: '#10b981', accent4: '#f59e0b',
    txBg1: '#ffffff', bgTx1: '#1f2328',
  };
  return scheme ? schemeMap[scheme] : undefined;
}

function parseRels(relsXml: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (!relsXml) return out;
  const re = /<Relationship\b[^>]*\/?>/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(relsXml)) !== null) {
    const a = attrs(m[0]);
    const t = a.Target;
    const id = a.Id;
    if (!id || !t || /^https?:\/\//iu.test(t)) continue;
    out.set(id, t.startsWith('/') ? t.slice(1) : posix.normalize(posix.join('ppt/slides', t)));
  }
  return out;
}

function extractXfrm(frag: string, parentTag: 'p:spPr' | 'p:xfrm'): { x: number; y: number; cx: number; cy: number } | null {
  const block = parentTag === 'p:spPr'
    ? (/<p:spPr\b[^>]*>([\s\S]*?)<\/p:spPr>/u.exec(frag)?.[1] ?? '')
    : frag;
  const xfrm = /<a:xfrm\b[^>]*>([\s\S]*?)<\/a:xfrm>/u.exec(block)?.[1];
  if (!xfrm) return null;
  const offTag = /<a:off\b[^>]*>/u.exec(xfrm)?.[0];
  const extTag = /<a:ext\b[^>]*>/u.exec(xfrm)?.[0];
  if (!offTag || !extTag) return null;
  const o = attrs(offTag), e = attrs(extTag);
  return { x: Number(o.x || 0), y: Number(o.y || 0), cx: Number(e.cx || 0), cy: Number(e.cy || 0) };
}

function parseParagraphs(txBodyXml: string, defaultFontPt?: number, defaultColor?: string): PptxParagraphItem[] {
  const out: PptxParagraphItem[] = [];
  const pRe = /<a:p\b[^>]*>([\s\S]*?)<\/a:p>/gu;
  let pm: RegExpExecArray | null;
  while ((pm = pRe.exec(txBodyXml)) !== null) {
    const pXml = pm[1]!;
    const pPrTag = /<a:pPr\b[^>]*>/u.exec(pXml)?.[0] || '';
    const pPrAttrs = attrs(pPrTag);
    const align = pPrAttrs.algn === 'ctr' ? 'center' : pPrAttrs.algn === 'r' ? 'right' : undefined;
    const level = pPrAttrs.lvl ? Number(pPrAttrs.lvl) : 0;
    const buCharMatch = /<a:buChar\b[^>]*char="([^"]*)"/u.exec(pXml);
    const buChar = buCharMatch ? decodeXml(buCharMatch[1]!) : undefined;
    const spcAftMatch = /<a:spcAft>[\s\S]*?<a:spcPts\b[^>]*val="(\d+)"/u.exec(pXml);
    const spaceAfterPt = spcAftMatch ? Number(spcAftMatch[1]) / 100 : undefined;

    const runs: PptxTextRunStyle[] = [];
    // Collect runs and breaks in order
    const tokenRe = /<a:r\b[^>]*>([\s\S]*?)<\/a:r>|<a:br\s*\/?>/gu;
    let rm: RegExpExecArray | null;
    let lastEnd = 0;
    while ((rm = tokenRe.exec(pXml)) !== null) {
      // 字段或段首无 r 包裹的文本
      if (rm.index > lastEnd) {
        // ignore whitespace tags
      }
      lastEnd = tokenRe.lastIndex;
      if (rm[0].startsWith('<a:br')) {
        runs.push({ text: '\n' });
        continue;
      }
      const rInner = rm[1] || '';
      const rPrFull = /(<a:rPr\b[^>]*\/>|<a:rPr\b[^>]*>[\s\S]*?<\/a:rPr>)/u.exec(rInner)?.[1] || '';
      const rPrOpenTag = /<a:rPr\b[^>]*>/u.exec(rInner)?.[0] || '';
      const rPr = attrs(rPrOpenTag);
      const tTag = /<a:t\b[^>]*>([\s\S]*?)<\/a:t>/u.exec(rInner)?.[1];
      const text = tTag !== undefined ? cleanInlineText(tTag) : '';
      if (!text && runs.length > 0 && runs[runs.length - 1]?.text !== '\n') continue;
      if (!text) continue;
      const sizePt = rPr.sz ? Number(rPr.sz) / 100 : undefined;
      const color = extractSolidColor(rPrFull);
      runs.push({
        text,
        ...(rPr.b === '1' ? { bold: true } : {}),
        ...(rPr.i === '1' ? { italic: true } : {}),
        ...((color || defaultColor) ? { color: color || defaultColor } : {}),
        ...((sizePt || defaultFontPt) ? { sizePt: sizePt || defaultFontPt } : {}),
      });
    }

    // 兼容 <a:fld> 字段（如页码）
    if (runs.length === 0) {
      const fldText = /<a:fld\b[^>]*>[\s\S]*?<a:t\b[^>]*>([\s\S]*?)<\/a:t>[\s\S]*?<\/a:fld>/u.exec(pXml)?.[1];
      if (fldText) runs.push({ text: cleanInlineText(fldText), ...(defaultFontPt ? { sizePt: defaultFontPt } : {}) });
    }

    if (runs.some(r => r.text.trim().length > 0)) {
      out.push({
        level: Number.isFinite(level) ? level : 0,
        ...(align ? { align } : {}),
        ...(buChar ? { bulletChar: buChar } : {}),
        ...(spaceAfterPt !== undefined ? { spaceAfterPt } : {}),
        runs,
      });
    }
  }
  return out;
}

function parseTable(frameXml: string, slideWEmu: number, slideHEmu: number): PptxVisualElement | null {
  const off = /<a:off\b[^>]*>/u.exec(frameXml)?.[0];
  const ext = /<a:ext\b[^>]*>/u.exec(frameXml)?.[0];
  if (!off || !ext) return null;
  const o = attrs(off), e = attrs(ext);
  const tblXml = /<a:tbl\b[^>]*>([\s\S]*?)<\/a:tbl>/u.exec(frameXml)?.[1];
  if (!tblXml) return null;

  const rows: Array<Array<{ text: string; fillColor?: string; color?: string; bold?: boolean; sizePt?: number }>> = [];
  const trRe = /<a:tr\b[^>]*>([\s\S]*?)<\/a:tr>/gu;
  let tr: RegExpExecArray | null;
  while ((tr = trRe.exec(tblXml)) !== null) {
    const rowCells: Array<{ text: string; fillColor?: string; color?: string; bold?: boolean; sizePt?: number }> = [];
    const tcRe = /<a:tc\b[^>]*>([\s\S]*?)<\/a:tc>/gu;
    let tc: RegExpExecArray | null;
    while ((tc = tcRe.exec(tr[1]!)) !== null) {
      const tcXml = tc[1]!;
      const txBody = /<p:txBody\b[^>]*>([\s\S]*?)<\/p:txBody>/u.exec(tcXml)?.[1] || '';
      const paras = parseParagraphs(txBody);
      const text = paras.map(p => p.runs.map(r => r.text).join('')).join(' ').trim();
      const fillColor = extractSolidColor(/<a:tcPr\b[^>]*>([\s\S]*?)<\/a:tcPr>/u.exec(tcXml)?.[1]);
      const firstRun = paras[0]?.runs.find(r => r.text.trim());
      rowCells.push({
        text,
        ...(fillColor ? { fillColor } : {}),
        ...(firstRun?.color ? { color: firstRun.color } : {}),
        ...(firstRun?.bold ? { bold: true } : {}),
        ...(firstRun?.sizePt ? { sizePt: firstRun.sizePt } : {}),
      });
    }
    if (rowCells.length > 0) rows.push(rowCells);
  }
  if (rows.length === 0) return null;
  return {
    kind: 'table',
    x: (Number(o.x) / slideWEmu) * 100,
    y: (Number(o.y) / slideHEmu) * 100,
    w: (Number(e.cx) / slideWEmu) * 100,
    h: (Number(e.cy) / slideHEmu) * 100,
    rows,
  };
}

function parseNotes(xml: string): string {
  const blocks: string[] = [];
  const re = /<p:sp\b[^>]*>([\s\S]*?)<\/p:sp>/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const ph = /<p:ph\b[^>]*>/u.exec(m[1]!)?.[0];
    const t = ph ? attrs(ph).type : undefined;
    if (t === 'sldNum' || t === 'hdr' || t === 'ftr' || t === 'body' && false) continue;
    if (t === 'body' || !t) {
      const paras = parseParagraphs(/<p:txBody\b[^>]*>([\s\S]*?)<\/p:txBody>/u.exec(m[1]!)?.[1] || '');
      for (const p of paras) {
        const s = p.runs.map(r => r.text).join('').trim();
        if (s) blocks.push(s);
      }
    }
  }
  return blocks.join('\n').trim();
}

export async function extractPptxLayout(bytes: Uint8Array): Promise<PptxLayoutResult> {
  const { xml, media } = await readZipEntries(bytes);
  const presXml = xml.get('ppt/presentation.xml') || '';
  const sldSzTag = /<p:sldSz\b[^>]*>/u.exec(presXml)?.[0];
  const sldSz = sldSzTag ? attrs(sldSzTag) : {};
  const slideWEmu = Number(sldSz.cx || 12192000);
  const slideHEmu = Number(sldSz.cy || 6858000);
  const widthIn = slideWEmu / 914400;
  const heightIn = slideHEmu / 914400;

  // 放映顺序
  const ordered: string[] = [];
  const presRelsXml = xml.get('ppt/_rels/presentation.xml.rels') || '';
  const relMap = new Map<string, string>();
  {
    const re = /<Relationship\b[^>]*\/?>/gu;
    let m: RegExpExecArray | null;
    while ((m = re.exec(presRelsXml)) !== null) {
      const a = attrs(m[0]);
      if (a.Id && a.Target) relMap.set(a.Id, posix.normalize(posix.join('ppt', a.Target)));
    }
    const sldIdRe = /<p:sldId\b[^>]*>/gu;
    const seen = new Set<string>();
    while ((m = sldIdRe.exec(presXml)) !== null) {
      const rid = attrs(m[0])['r:id'];
      const target = rid ? relMap.get(rid) : undefined;
      if (target && xml.has(target) && !seen.has(target)) { seen.add(target); ordered.push(target); }
    }
  }

  // 全局累计图片体积，防止超大图片撑爆预览响应（超过 14MB 后仅省略后续图片）
  let imageBudget = 14 * 1024 * 1024;
  const slides: PptxLayoutSlide[] = [];

  for (let i = 0; i < ordered.length; i++) {
    const slidePath = ordered[i]!;
    const slideXml = xml.get(slidePath) || '';
    const relsPath = posix.join(posix.dirname(slidePath), '_rels', `${posix.basename(slidePath)}.rels`);
    const slideRels = parseRels(xml.get(relsPath));
    const elements: PptxVisualElement[] = [];

    // 背景颜色：优先 slide bg，其次 slideLayout bg
    let bgColor = '#FFFFFF';
    const slideBg = extractSolidColor(/<p:bg\b[^>]*>([\s\S]*?)<\/p:bg>/u.exec(slideXml)?.[1]);

    // 解析 slideLayout 中的背景与非占位装饰形状（比如母版/版式里的色块）
    let layoutBg: string | undefined;
    const relEntries = [...slideRels.values()];
    // notes rels
    const relsFullXml = xml.get(relsPath) || '';
    let layoutPath = '';
    let notesXmlPath = '';
    {
      const re = /<Relationship\b[^>]*\/?>/gu;
      let m: RegExpExecArray | null;
      while ((m = re.exec(relsFullXml)) !== null) {
        const a = attrs(m[0]);
        const resolved = a.Target && !/^https?:\/\//iu.test(a.Target) ? posix.normalize(posix.join(posix.dirname(slidePath), a.Target)) : '';
        if (a.Type?.includes('slideLayout') && xml.has(resolved)) layoutPath = resolved;
        if (a.Type?.includes('notesSlide') && xml.has(resolved)) notesXmlPath = resolved;
      }
    }
    void relEntries;

    const collectShapesFromXml = (targetXml: string, isLayoutOrMaster: boolean) => {
      // 提取 <p:bg> 中的背景色
      const bg = extractSolidColor(/<p:bg\b[^>]*>([\s\S]*?)<\/p:bg>/u.exec(targetXml)?.[1]);
      if (bg) layoutBg = bg;

      // 仅处理 <p:spTree> 直接子节点：按开标签位置逐个解析
      const spTreeMatch = /<p:spTree\b[^>]*>([\s\S]*?)<\/p:spTree>/u.exec(targetXml);
      if (!spTreeMatch) return;
      const treeInner = spTreeMatch[1]!;

      // 匹配 <p:sp> / <p:pic> / <p:graphicFrame> 块（非嵌套）
      const tokenRe = /<(p:sp|p:pic|p:graphicFrame)\b[^>]*>[\s\S]*?<\/\1>/gu;
      let t: RegExpExecArray | null;
      while ((t = tokenRe.exec(treeInner)) !== null) {
        const tag = t[1]!;
        const frag = t[0];

        if (tag === 'p:pic') {
          const xfrm = extractXfrm(frag, 'p:spPr');
          if (!xfrm) continue;
          const rid = /<a:blip\b[^>]*\br:embed="([^"]+)"/u.exec(frag)?.[1];
          const mediaPath = rid ? slideRels.get(rid) ?? (isLayoutOrMaster ? '' : '') : '';
          // 若来自 layout/master，其 rels 不同，简单跳过布局图片避免错链；本页 pic 直接用本页 rels
          const targetMedia = mediaPath || '';
          const mObj = targetMedia ? media.get(targetMedia) : undefined;
          if (mObj && imageBudget > 0) {
            const sizeBytes = Math.round((mObj.b64.length * 3) / 4);
            if (sizeBytes <= imageBudget) {
              imageBudget -= sizeBytes;
              elements.push({
                kind: 'image',
                x: (xfrm.x / slideWEmu) * 100,
                y: (xfrm.y / slideHEmu) * 100,
                w: (xfrm.cx / slideWEmu) * 100,
                h: (xfrm.cy / slideHEmu) * 100,
                dataUrl: `data:${mObj.mime};base64,${mObj.b64}`,
              });
            }
          }
          continue;
        }

        if (tag === 'p:graphicFrame') {
          const tblFrag = parseTable(frag, slideWEmu, slideHEmu);
          if (!tblFrag) continue;
          elements.push(tblFrag);
          continue;
        }

        // p:sp shape
        const nvPr = /<p:nvSpPr\b[^>]*>([\s\S]*?)<\/p:nvSpPr>/u.exec(frag)?.[1] || '';
        const phTag = /<p:ph\b[^>]*>/u.exec(nvPr)?.[0];
        const phType = phTag ? attrs(phTag).type : undefined;
        // 跳过页码/页眉页脚占位符
        if (phType === 'sldNum' || phType === 'ftr' || phType === 'hdr' || phType === 'dt') continue;

        const xfrm = extractXfrm(frag, 'p:spPr');
        const spPrXml = /<p:spPr\b[^>]*>([\s\S]*?)<\/p:spPr>/u.exec(frag)?.[1] || '';
        const geomTag = /<a:prstGeom\b[^>]*>/u.exec(spPrXml)?.[0] || '';
        const prst = attrs(geomTag).prst || '';
        const fillColor = extractSolidColor(spPrXml);
        // 显式无填充判断
        const noFill = /<a:noFill\s*\/?>/u.test(spPrXml);
        const effectiveFill = noFill ? undefined : fillColor;
        const lnXml = /<a:ln\b[^>]*>([\s\S]*?)<\/a:ln>/u.exec(spPrXml)?.[1];
        const lineColor = extractSolidColor(lnXml);

        const txBodyXml = /<p:txBody\b[^>]*>([\s\S]*?)<\/p:txBody>/u.exec(frag)?.[1] || '';
        const bodyPrTag = /<a:bodyPr\b[^>]*>/u.exec(txBodyXml)?.[0] || '';
        const anchor = attrs(bodyPrTag).anchor;
        const valign = anchor === 'ctr' ? 'middle' : anchor === 'b' ? 'bottom' : 'top';
        const paragraphs = parseParagraphs(txBodyXml);

        const hasText = paragraphs.some(p => p.runs.some(r => r.text.trim()));
        if (!hasText && !effectiveFill && prst !== 'line') continue;

        // 若位置缺失（来自占位符继承），给个默认顶部标题位置兜底
        const x = xfrm ? (xfrm.x / slideWEmu) * 100 : 4;
        const y = xfrm ? (xfrm.y / slideHEmu) * 100 : (phType === 'title' || phType === 'ctrTitle' ? 5 : 20);
        const w = xfrm ? (xfrm.cx / slideWEmu) * 100 : 92;
        const h = xfrm ? (xfrm.cy / slideHEmu) * 100 : 10;

        const shapeKind: 'rect' | 'roundRect' | 'ellipse' | 'line' | 'none' = prst === 'roundRect' ? 'roundRect' : prst === 'ellipse' ? 'ellipse' : (prst === 'line' || prst === 'straightConnector1' || (xfrm && xfrm.cy < 20000)) ? 'line' : (effectiveFill ? 'rect' : 'none');

        elements.push({
          kind: 'text',
          x, y, w: Math.max(0.5, w), h: shapeKind === 'line' ? Math.max(0.2, h) : Math.max(1, h),
          shape: shapeKind,
          ...(effectiveFill && shapeKind !== 'line' ? { fillColor: effectiveFill } : {}),
          ...(lineColor ? { lineColor } : {}),
          ...(hasText ? { valign } : {}),
          paragraphs,
        });
      }
    };

    // 先画版式里的纯装饰形状（不带文字的色块），再画本页元素；版式带文字的不画（避免把「单击此处添加标题」画出来）
    if (layoutPath) {
      const layoutXml = xml.get(layoutPath)!;
      // 为 layout 单独简化解析（layout rels 不同，所以只画非文本色块）
      const treeInner = /<p:spTree\b[^>]*>([\s\S]*?)<\/p:spTree>/u.exec(layoutXml)?.[1] || '';
      const reSp = /<p:sp\b[^>]*>[\s\S]*?<\/p:sp>/gu;
      let sm: RegExpExecArray | null;
      while ((sm = reSp.exec(treeInner)) !== null) {
        const frag = sm[0];
        const txBody = /<p:txBody\b[^>]*>([\s\S]*?)<\/p:txBody>/u.exec(frag)?.[1] || '';
        const paras = parseParagraphs(txBody);
        if (paras.some(p => p.runs.some(r => r.text.trim()))) continue;
        const spPr = /<p:spPr\b[^>]*>([\s\S]*?)<\/p:spPr>/u.exec(frag)?.[1] || '';
        if (/<a:noFill\s*\/?>/u.test(spPr)) continue;
        const fill = extractSolidColor(spPr);
        const xfrm = extractXfrm(frag, 'p:spPr');
        if (!fill || !xfrm) continue;
        const geom = attrs(/<a:prstGeom\b[^>]*>/u.exec(spPr)?.[0] || '').prst;
        elements.push({
          kind: 'text',
          x: (xfrm.x / slideWEmu) * 100,
          y: (xfrm.y / slideHEmu) * 100,
          w: (xfrm.cx / slideWEmu) * 100,
          h: (xfrm.cy / slideHEmu) * 100,
          shape: geom === 'ellipse' ? 'ellipse' : geom === 'roundRect' ? 'roundRect' : 'rect',
          fillColor: fill,
          paragraphs: [],
        });
      }
      layoutBg = extractSolidColor(/<p:bg\b[^>]*>([\s\S]*?)<\/p:bg>/u.exec(layoutXml)?.[1]) || layoutBg;
    }

    collectShapesFromXml(slideXml, false);
    // slideRels 用于本页图片解析，补一下 collectShapesFromXml 闭包中对本页 slideRels 的访问
    bgColor = slideBg || layoutBg || '#FFFFFF';

    const notes = notesXmlPath ? parseNotes(xml.get(notesXmlPath) || '') : '';

    slides.push({
      slideNumber: i + 1,
      backgroundColor: bgColor,
      elements,
      ...(notes ? { notes } : {}),
    });
  }

  return { widthIn, heightIn, slides };
}
