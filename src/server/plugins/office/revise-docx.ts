/**
 * 在原 Word（.docx）文件上原位修改文字：不重新生成文档、不更换配色主题。
 * 只修改 word/document.xml 中命中的 <w:t> 文本节点与按需追加的中性段落/表格，
 * 原文件的 styles.xml、theme、字体颜色、字号、表格样式、内嵌图片与页眉页脚全部原字节保留。
 */
import { buildZipBuffer, readZipBuffer } from '../../zip-writer.ts';
import type { DocxBlock } from './generator-docx.ts';

export interface DocxReviseResult {
  bytes: Uint8Array;
  changes: string[];
}

function escapeXmlText(s: string): string {
  return s
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;');
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>')
    .replace(/&quot;/gu, '"')
    .replace(/&apos;/gu, "'")
    .replace(/&#(\d+);/gu, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-fA-F]+);/gu, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/gu, '&');
}

interface ParagraphSpan {
  start: number;
  end: number;
  xml: string;
  inTableCell: boolean;
}

/** 找出 document.xml 里所有顶层段落 <w:p>…</w:p> 的字节区间（含表格单元格内段落） */
function findParagraphSpans(xml: string): ParagraphSpan[] {
  const re = /<(\/?)w:p(?=[\s>/])[^>]*?(\/?)>/g;
  const stack: number[] = [];
  const out: ParagraphSpan[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const isClose = m[1] === '/';
    const selfClose = m[2] === '/';
    if (!isClose && !selfClose) {
      stack.push(m.index);
    } else if (!isClose && selfClose) {
      const openEnd = xml.indexOf('>', m.index) + 1;
      out.push({ start: m.index, end: openEnd, xml: m[0], inTableCell: false });
    } else if (isClose && stack.length > 0) {
      const openIdx = stack.pop()!;
      if (stack.length === 0) {
        const end = re.lastIndex;
        const before = xml.slice(0, openIdx);
        const inTableCell = before.lastIndexOf('<w:tc') > before.lastIndexOf('</w:tc>');
        out.push({ start: openIdx, end, xml: xml.slice(openIdx, end), inTableCell });
      }
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

function paragraphText(pXml: string): string {
  let s = '';
  const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br(?:\s[^>]*)?\/>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(pXml)) !== null) {
    if (m[1] !== undefined) s += decodeXmlEntities(m[1]);
    else if (m[0].startsWith('<w:tab')) s += '\t';
    else s += '\n';
  }
  return s;
}

/** 替换段落文字但保留第一个文字 run 的样式（仅用于用户明确要求改标题文字时） */
function setParagraphPlainText(pXml: string, newText: string): string {
  const tRe = /(<w:t(?:\s[^>]*)?>)([\s\S]*?)(<\/w:t>)/g;
  const matches: Array<{ start: number; end: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = tRe.exec(pXml)) !== null) {
    matches.push({ start: m.index, end: m.index + m[0].length });
  }
  if (matches.length === 0) return pXml;
  let out = '';
  let cursor = 0;
  matches.forEach((mm, i) => {
    out += pXml.slice(cursor, mm.start);
    if (i === 0) out += `<w:t xml:space="preserve">${escapeXmlText(newText)}</w:t>`;
    cursor = mm.end;
  });
  return out + pXml.slice(cursor);
}

/**
 * 跨 run 查找替换，保留每个 run 原有的 <w:rPr>（颜色/字体/字号/加粗）与 <w:pPr>。
 * 命中的字符区间映射到各 <w:t> 节点：新文本写进包含起始位置的那个 <w:t>，其余被覆盖字符从各自节点移除。
 */
export function replaceAcrossRuns(pXml: string, find: string, replace: string): { xml: string; count: number } {
  const tRe = /(<w:t(?:\s[^>]*)?>)([\s\S]*?)(<\/w:t>)/g;
  const nodes: Array<{ contentStart: number; contentEnd: number; text: string }> = [];
  let m: RegExpExecArray | null;
  while ((m = tRe.exec(pXml)) !== null) {
    const contentStart = m.index + m[1].length;
    nodes.push({ contentStart, contentEnd: contentStart + m[2].length, text: decodeXmlEntities(m[2]) });
  }
  if (nodes.length === 0) return { xml: pXml, count: 0 };

  const fullText = nodes.map(n => n.text).join('');
  if (!fullText.includes(find)) return { xml: pXml, count: 0 };

  const nodeStartChar: number[] = [];
  let acc = 0;
  for (const n of nodes) {
    nodeStartChar.push(acc);
    acc += n.text.length;
  }

  const ranges: Array<{ s: number; e: number }> = [];
  let pos = 0;
  while (pos <= fullText.length - find.length) {
    const idx = fullText.indexOf(find, pos);
    if (idx < 0) break;
    ranges.push({ s: idx, e: idx + find.length });
    pos = idx + Math.max(1, find.length);
  }

  const nodeNewText = nodes.map(n => n.text);
  for (let ri = ranges.length - 1; ri >= 0; ri--) {
    const { s, e } = ranges[ri]!;
    for (let ni = 0; ni < nodes.length; ni++) {
      const ns = nodeStartChar[ni]!;
      const ne = ns + nodes[ni]!.text.length;
      if (ne <= s || ns >= e) continue;
      const localS = Math.max(0, s - ns);
      const localE = Math.min(nodes[ni]!.text.length, e - ns);
      const insertHere = s >= ns && s < ne;
      nodeNewText[ni] = nodeNewText[ni]!.slice(0, localS) + (insertHere ? replace : '') + nodeNewText[ni]!.slice(localE);
    }
  }

  let out = '';
  let cursor = 0;
  nodes.forEach((n, ni) => {
    out += pXml.slice(cursor, n.contentStart);
    out += escapeXmlText(nodeNewText[ni]!);
    cursor = n.contentEnd;
  });
  out += pXml.slice(cursor);

  return { xml: out, count: ranges.length };
}

/** 生成不带主题色的追加块 XML：正文不加颜色，标题只用 Heading 样式与加粗（颜色由原文档 styles.xml 决定） */
function renderNeutralAppendXml(blocks: DocxBlock[], mediaFiles: Map<string, Buffer>, rels: Array<{ id: string; target: string }>): string {
  const parts: string[] = [];
  const textPara = (text: string, bold = false, styleVal?: string) =>
    `<w:p>${styleVal ? `<w:pPr><w:pStyle w:val="${styleVal}"/></w:pPr>` : ''}<w:r>${bold ? '<w:rPr><w:b/></w:rPr>' : ''}<w:t xml:space="preserve">${escapeXmlText(text)}</w:t></w:r></w:p>`;

  for (const b of blocks) {
    if (b.type === 'pageBreak') {
      parts.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
      continue;
    }
    if (b.type === 'image' && b.imageBytes && b.imageBytes.byteLength > 0) {
      const ext = b.imageFormat === 'jpeg' ? 'jpeg' : 'png';
      const idx = mediaFiles.size + 1;
      const fileName = `knowria-media-${idx}.${ext}`;
      const rid = `rIdKnowriaMedia${idx}`;
      mediaFiles.set(`word/media/${fileName}`, Buffer.from(b.imageBytes));
      rels.push({ id: rid, target: `media/${fileName}` });
      const wPx = Math.min(560, Math.max(80, Math.round(b.imageWidth || 520)));
      const hPx = Math.min(560, Math.round(wPx * ((b.imageHeight || 360) / (b.imageWidth || 520))));
      const cx = wPx * 9525;
      const cy = hPx * 9525;
      parts.push(`<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${1000 + idx}" name="Picture ${idx}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="0" name="${escapeXmlText(fileName)}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/><a:stretch><a:rect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`);
      if (b.caption) parts.push(textPara(b.caption));
      continue;
    }
    if (b.type === 'table') {
      const rows: string[][] = [];
      if (b.headers?.length) rows.push(b.headers.map(String));
      for (const r of (b.rows || [])) if (Array.isArray(r)) rows.push(r.map(String));
      if (rows.length === 0) continue;
      const colCount = Math.max(...rows.map(r => r.length), 1);
      const colW = Math.floor(9000 / colCount);
      const grid = Array.from({ length: colCount }, () => `<w:gridCol w:w="${colW}"/>`).join('');
      const trXml = rows.map((row, ri) => {
        const isHeader = ri === 0 && Boolean(b.headers?.length);
        const tcs = Array.from({ length: colCount }, (_, ci) => {
          const cellText = escapeXmlText(row[ci] ?? '');
          return `<w:tc><w:tcPr><w:tcW w:w="${colW}" w:type="dxa"/></w:tcPr><w:p><w:r>${isHeader ? '<w:rPr><w:b/></w:rPr>' : ''}<w:t xml:space="preserve">${cellText}</w:t></w:r></w:p></w:tc>`;
        }).join('');
        return `<w:tr>${tcs}</w:tr>`;
      }).join('');
      parts.push(`<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/><w:left w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/><w:right w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/></w:tblBorders></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${trXml}</w:tbl><w:p/>`);
      continue;
    }
    const items = (b.items || []).map(String);
    if (b.type === 'bullets' || b.type === 'numbered') {
      items.forEach((it, idx) => parts.push(textPara((b.type === 'numbered' ? `${idx + 1}. ` : '• ') + it)));
      continue;
    }
    if (b.type === 'heading' || b.type === 'title' || b.type === 'subtitle') {
      const lvl = Math.max(1, Math.min(4, Number(b.level) || 1));
      parts.push(textPara(String(b.text || ''), true, `Heading${lvl}`));
      continue;
    }
    parts.push(textPara(String(b.text || '')));
  }
  return parts.join('');
}

export interface ReviseDocxParams {
  replacements?: Array<{ find: string; replace: string }>;
  removeContaining?: string[];
  title?: string;
  appendBlocks?: DocxBlock[];
}

export async function reviseDocxInPlace(sourceBytes: Uint8Array, params: ReviseDocxParams): Promise<DocxReviseResult> {
  const entries = readZipBuffer(Buffer.from(sourceBytes), 512 * 1024 * 1024);
  const docXmlBuf = entries.get('word/document.xml');
  if (!docXmlBuf) throw new Error('原文件缺少 word/document.xml，无法在原文件上修改');
  let xml = docXmlBuf.toString('utf8');

  const changes: string[] = [];
  const replacements = (params.replacements ?? []).slice(0, 100);
  const removeNeedles = (params.removeContaining ?? []).map(s => String(s)).filter(Boolean).slice(0, 50);
  const newTitle = typeof params.title === 'string' ? params.title.trim() : '';

  const spans = findParagraphSpans(xml);
  const edits: Array<{ start: number; end: number; text: string }> = [];
  const repHits = replacements.map(() => 0);
  let removedCount = 0;
  let titleUpdated = false;

  for (const sp of spans) {
    const oldText = paragraphText(sp.xml);

    if (removeNeedles.length > 0 && removeNeedles.some(n => oldText.includes(n))) {
      edits.push({ start: sp.start, end: sp.end, text: sp.inTableCell ? '<w:p/>' : '' });
      removedCount += 1;
      continue;
    }

    let nextXml = sp.xml;
    let localChanged = false;

    if (newTitle && !titleUpdated && !sp.inTableCell && oldText.trim().length > 0) {
      nextXml = setParagraphPlainText(nextXml, newTitle);
      titleUpdated = true;
      localChanged = true;
      changes.push(`修改首行标题文字为「${newTitle.slice(0, 40)}」（保留原标题样式）`);
    }

    replacements.forEach((rep, idx) => {
      if (!rep || typeof rep !== 'object') return;
      const find = String(rep.find || '').trim();
      const replace = String(rep.replace ?? '').slice(0, 10_000);
      if (!find) return;
      const r = replaceAcrossRuns(nextXml, find, replace);
      if (r.count > 0) {
        nextXml = r.xml;
        repHits[idx] += r.count;
        localChanged = true;
      }
    });

    if (localChanged) {
      edits.push({ start: sp.start, end: sp.end, text: nextXml });
    }
  }

  replacements.forEach((rep, idx) => {
    if (!rep || typeof rep !== 'object') return;
    const find = String(rep.find || '').trim();
    const replace = String(rep.replace ?? '').slice(0, 80);
    if (!find) return;
    changes.push(repHits[idx] > 0 ? `替换「${find.slice(0, 30)}」→「${replace.slice(0, 30)}」（命中 ${repHits[idx]} 处）` : `未找到「${find.slice(0, 30)}」`);
  });
  if (removeNeedles.length > 0) changes.push(`删除含指定关键词的段落 ${removedCount} 处`);

  edits.sort((a, b) => b.start - a.start);
  for (const e of edits) {
    xml = xml.slice(0, e.start) + e.text + xml.slice(e.end);
  }

  const appendBlocks = params.appendBlocks ?? [];
  if (appendBlocks.length > 0) {
    const mediaFiles = new Map<string, Buffer>();
    const newRels: Array<{ id: string; target: string }> = [];
    const appendXml = renderNeutralAppendXml(appendBlocks, mediaFiles, newRels);

    if (newRels.length > 0) {
      const relsPath = 'word/_rels/document.xml.rels';
      const relsEntry = entries.get(relsPath);
      const relsXml = relsEntry
        ? relsEntry.toString('utf8')
        : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
      const addRels = newRels.map(r => `<Relationship Id="${r.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${r.target}"/>`).join('');
      entries.set(relsPath, Buffer.from(relsXml.replace('</Relationships>', `${addRels}</Relationships>`), 'utf8'));
      for (const [k, v] of mediaFiles) entries.set(k, v);
    }

    const ctPath = '[Content_Types].xml';
    const ctEntry = entries.get(ctPath);
    if (ctEntry && mediaFiles.size > 0) {
      let ct = ctEntry.toString('utf8');
      if (!ct.includes('Extension="png"')) ct = ct.replace('</Types>', '<Default Extension="png" ContentType="image/png"/></Types>');
      if (!ct.includes('Extension="jpeg"') && !ct.includes('Extension="jpg"')) {
        ct = ct.replace('</Types>', '<Default Extension="jpeg" ContentType="image/jpeg"/></Types>');
      }
      entries.set(ctPath, Buffer.from(ct, 'utf8'));
    }

    const sectIdx = xml.lastIndexOf('<w:sectPr');
    const bodyCloseIdx = xml.lastIndexOf('</w:body>');
    if (sectIdx >= 0) xml = xml.slice(0, sectIdx) + appendXml + xml.slice(sectIdx);
    else if (bodyCloseIdx >= 0) xml = xml.slice(0, bodyCloseIdx) + appendXml + xml.slice(bodyCloseIdx);
    else xml += appendXml;

    changes.push(`文末追加 ${appendBlocks.length} 个内容块（继承原文档样式，未套用主题色）`);
  }

  entries.set('word/document.xml', Buffer.from(xml, 'utf8'));
  const out = buildZipBuffer(Array.from(entries.entries()).map(([name, data]) => ({ name, data })));
  return { bytes: new Uint8Array(out), changes };
}
