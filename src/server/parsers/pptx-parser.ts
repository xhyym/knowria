import { posix } from 'node:path';
import yauzl from 'yauzl';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ContentParser, ContentParserInput, ExtractedDocumentImage, ParsedContent } from './types.ts';

const PPTX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const MAX_PPTX_ARCHIVE_ENTRIES = 10_000;
const MAX_PPTX_ENTRY_BYTES = 50 * 1024 * 1024;
const MAX_PPTX_EXPANDED_BYTES = 120 * 1024 * 1024;
const MAX_SLIDES = 300;
const MAX_EXTRACTED_CHARACTERS = 10_000_000;
const MIN_EXTRACTED_IMAGE_BYTES = 2 * 1024;
const MAX_SINGLE_EXTRACTED_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_TOTAL_EXTRACTED_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_EXTRACTED_IMAGES_PER_DOC = 24;
const MAX_PREVIEW_INLINE_IMAGES_TOTAL_BYTES = 12 * 1024 * 1024;

export interface PptxPreviewParagraph {
  text: string;
  level: number;
}

export interface PptxPreviewSlide {
  slideNumber: number;
  title: string;
  paragraphs: PptxPreviewParagraph[];
  tables: string[][][];
  notes: string;
  images: Array<{ mimeType: string; dataUrl: string }>;
}

export interface PptxPreviewResult {
  slides: PptxPreviewSlide[];
}

interface RawPptxArchive {
  xmlFiles: Map<string, string>;
  mediaFiles: Map<string, { mimeType: 'image/png' | 'image/jpeg' | 'image/webp'; bytes: Uint8Array }>;
}

function resolveMediaImageMime(fileName: string): 'image/png' | 'image/jpeg' | 'image/webp' | undefined {
  const lower = fileName.toLowerCase();
  if (!lower.startsWith('ppt/media/')) return undefined;
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  return undefined;
}

function isRelevantXmlEntry(fileName: string): boolean {
  return (
    fileName === 'ppt/presentation.xml'
    || fileName === 'ppt/_rels/presentation.xml.rels'
    || /^ppt\/slides\/slide\d+\.xml$/iu.test(fileName)
    || /^ppt\/slides\/_rels\/slide\d+\.xml\.rels$/iu.test(fileName)
    || /^ppt\/notesSlides\/notesSlide\d+\.xml$/iu.test(fileName)
  );
}

/** 校验 PPTX ZIP 结构并一次性安全读取所有幻灯片 XML、关系表、备注与内嵌图片。 */
function readPptxArchive(bytes: Uint8Array): Promise<RawPptxArchive> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(Buffer.from(bytes), { lazyEntries: true, autoClose: true, validateEntrySizes: true }, (openError, archive) => {
      if (openError || !archive) {
        reject(new Error('PowerPoint (.pptx) 压缩包结构无效', { cause: openError }));
        return;
      }

      let entryCount = 0;
      let expandedBytes = 0;
      let hasContentTypes = false;
      let hasPresentation = false;
      let extractedMediaTotal = 0;
      const xmlFiles = new Map<string, string>();
      const mediaFiles = new Map<string, { mimeType: 'image/png' | 'image/jpeg' | 'image/webp'; bytes: Uint8Array }>();
      let settled = false;

      const fail = (error: Error): void => {
        if (settled) return;
        settled = true;
        archive.close();
        reject(error);
      };

      archive.on('error', error => fail(new Error('读取 PPTX 压缩包失败', { cause: error })));
      archive.on('entry', entry => {
        entryCount += 1;
        expandedBytes += entry.uncompressedSize;
        if (entryCount > MAX_PPTX_ARCHIVE_ENTRIES) {
          fail(new Error(`PPTX 文件条目超过 ${MAX_PPTX_ARCHIVE_ENTRIES} 项限制`));
          return;
        }
        if (entry.uncompressedSize > MAX_PPTX_ENTRY_BYTES || expandedBytes > MAX_PPTX_EXPANDED_BYTES) {
          fail(new Error('PPTX 解压后内容超过安全大小限制'));
          return;
        }

        const fileName = entry.fileName.replace(/\\/gu, '/');
        hasContentTypes ||= fileName === '[Content_Types].xml';
        hasPresentation ||= fileName === 'ppt/presentation.xml';

        const wantsXml = isRelevantXmlEntry(fileName) && entry.uncompressedSize <= 10 * 1024 * 1024;
        const imageMime = resolveMediaImageMime(fileName);
        const wantsMedia =
          imageMime !== undefined
          && mediaFiles.size < MAX_EXTRACTED_IMAGES_PER_DOC * 2
          && entry.uncompressedSize >= MIN_EXTRACTED_IMAGE_BYTES
          && entry.uncompressedSize <= MAX_SINGLE_EXTRACTED_IMAGE_BYTES
          && extractedMediaTotal + entry.uncompressedSize <= MAX_TOTAL_EXTRACTED_IMAGE_BYTES;

        if (!wantsXml && !wantsMedia) {
          archive.readEntry();
          return;
        }

        archive.openReadStream(entry, (streamError, readStream) => {
          if (streamError || !readStream) {
            archive.readEntry();
            return;
          }
          const chunks: Buffer[] = [];
          let byteCount = 0;
          const limit = wantsXml ? 10 * 1024 * 1024 : MAX_SINGLE_EXTRACTED_IMAGE_BYTES;
          readStream.on('data', (chunk: Buffer) => {
            byteCount += chunk.byteLength;
            if (byteCount <= limit) chunks.push(chunk);
          });
          readStream.on('error', () => archive.readEntry());
          readStream.on('end', () => {
            const merged = Buffer.concat(chunks);
            if (wantsXml) {
              xmlFiles.set(fileName, merged.toString('utf8'));
            } else if (wantsMedia && imageMime && byteCount >= MIN_EXTRACTED_IMAGE_BYTES) {
              extractedMediaTotal += merged.byteLength;
              mediaFiles.set(fileName, {
                mimeType: imageMime,
                bytes: new Uint8Array(merged.buffer, merged.byteOffset, merged.byteLength),
              });
            }
            archive.readEntry();
          });
        });
      });

      archive.on('end', () => {
        if (settled) return;
        settled = true;
        if (!hasContentTypes || !hasPresentation) {
          reject(new Error('PPTX 文件缺少必需的演示文稿结构（ppt/presentation.xml）'));
          return;
        }
        resolve({ xmlFiles, mediaFiles });
      });

      archive.readEntry();
    });
  });
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/gu, '&')
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>')
    .replace(/&quot;/gu, '"')
    .replace(/&apos;/gu, "'")
    .replace(/&#x([0-9a-fA-F]+);/gu, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/gu, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function cleanText(raw: string): string {
  return decodeXmlEntities(raw)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function parseXmlAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([a-zA-Z0-9_:-]+)\s*=\s*"([^"]*)"/gu;
  let match: RegExpExecArray | null = attrRegex.exec(tag);
  while (match !== null) {
    attrs[match[1]!] = decodeXmlEntities(match[2]!);
    match = attrRegex.exec(tag);
  }
  return attrs;
}

function parseRelsMap(relsXml: string | undefined, baseDir: string): Map<string, { type: string; target: string }> {
  const map = new Map<string, { type: string; target: string }>();
  if (!relsXml) return map;
  const relRegex = /<Relationship\b[^>]*\/?>/giu;
  let match: RegExpExecArray | null = relRegex.exec(relsXml);
  while (match !== null) {
    const attrs = parseXmlAttributes(match[0]);
    const id = attrs.Id;
    const rawTarget = attrs.Target;
    if (id && rawTarget && !/^https?:\/\//iu.test(rawTarget)) {
      const resolved = rawTarget.startsWith('/')
        ? rawTarget.slice(1)
        : posix.normalize(posix.join(baseDir, rawTarget));
      map.set(id, { type: attrs.Type ?? '', target: resolved });
    }
    match = relRegex.exec(relsXml);
  }
  return map;
}

/** 解析演示文稿真实放映顺序（避免 slide10 排在 slide2 前面）。 */
function resolveOrderedSlidePaths(xmlFiles: Map<string, string>): string[] {
  const presentationXml = xmlFiles.get('ppt/presentation.xml') ?? '';
  const relsMap = parseRelsMap(xmlFiles.get('ppt/_rels/presentation.xml.rels'), 'ppt');
  const ordered: string[] = [];
  const seen = new Set<string>();

  const sldIdRegex = /<p:sldId\b[^>]*\/?>/gu;
  let match: RegExpExecArray | null = sldIdRegex.exec(presentationXml);
  while (match !== null) {
    const attrs = parseXmlAttributes(match[0]);
    const rId = attrs['r:id'];
    const target = rId ? relsMap.get(rId)?.target : undefined;
    if (target && xmlFiles.has(target) && !seen.has(target)) {
      seen.add(target);
      ordered.push(target);
    }
    match = sldIdRegex.exec(presentationXml);
  }

  // 兜底：若 presentation.xml 未列出，则按自然数字顺序收集所有 slideN.xml
  const remaining = [...xmlFiles.keys()]
    .filter(name => /^ppt\/slides\/slide\d+\.xml$/iu.test(name) && !seen.has(name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  return [...ordered, ...remaining].slice(0, MAX_SLIDES);
}

function extractParagraphsFromXml(xmlFragment: string): PptxPreviewParagraph[] {
  const paragraphs: PptxPreviewParagraph[] = [];
  const pRegex = /<a:p\b[^>]*>([\s\S]*?)<\/a:p>/gu;
  let pMatch: RegExpExecArray | null = pRegex.exec(xmlFragment);
  while (pMatch !== null) {
    const body = pMatch[1] ?? '';
    const pPrMatch = /<a:pPr\b[^>]*>/u.exec(body);
    const lvlAttr = pPrMatch ? parseXmlAttributes(pPrMatch[0]).lvl : undefined;
    const level = lvlAttr ? Math.max(0, Math.min(4, Number.parseInt(lvlAttr, 10) || 0)) : 0;

    const runs: string[] = [];
    const tRegex = /<a:t\b[^>]*>([\s\S]*?)<\/a:t>|<a:br\b[^>]*\/>/gu;
    let tMatch: RegExpExecArray | null = tRegex.exec(body);
    while (tMatch !== null) {
      if (tMatch[0].startsWith('<a:br')) {
        runs.push(' ');
      } else if (tMatch[1] !== undefined) {
        runs.push(tMatch[1]);
      }
      tMatch = tRegex.exec(body);
    }
    const text = cleanText(runs.join(''));
    if (text) paragraphs.push({ text, level });
    pMatch = pRegex.exec(xmlFragment);
  }
  return paragraphs;
}

function extractTablesFromSlideXml(slideXml: string): string[][][] {
  const tables: string[][][] = [];
  const tblRegex = /<a:tbl\b[^>]*>([\s\S]*?)<\/a:tbl>/gu;
  let tblMatch: RegExpExecArray | null = tblRegex.exec(slideXml);
  while (tblMatch !== null) {
    const rows: string[][] = [];
    const trRegex = /<a:tr\b[^>]*>([\s\S]*?)<\/a:tr>/gu;
    let trMatch: RegExpExecArray | null = trRegex.exec(tblMatch[1] ?? '');
    while (trMatch !== null) {
      const cells: string[] = [];
      const tcRegex = /<a:tc\b[^>]*>([\s\S]*?)<\/a:tc>/gu;
      let tcMatch: RegExpExecArray | null = tcRegex.exec(trMatch[1] ?? '');
      while (tcMatch !== null) {
        const cellParagraphs = extractParagraphsFromXml(tcMatch[1] ?? '');
        cells.push(cellParagraphs.map(p => p.text).join(' ').trim());
        tcMatch = tcRegex.exec(trMatch[1] ?? '');
      }
      if (cells.some(Boolean)) rows.push(cells);
      trMatch = trRegex.exec(tblMatch[1] ?? '');
    }
    if (rows.length > 0) tables.push(rows);
    tblMatch = tblRegex.exec(slideXml);
  }
  return tables;
}

function extractNotesText(notesXml: string | undefined): string {
  if (!notesXml) return '';
  const blocks: string[] = [];
  const spRegex = /<p:sp\b[^>]*>([\s\S]*?)<\/p:sp>/gu;
  let spMatch: RegExpExecArray | null = spRegex.exec(notesXml);
  while (spMatch !== null) {
    const spBody = spMatch[1] ?? '';
    const phMatch = /<p:ph\b[^>]*>/u.exec(spBody);
    const phType = phMatch ? parseXmlAttributes(phMatch[0]).type : undefined;
    // 跳过页码占位符
    if (phType === 'sldNum' || phType === 'hdr' || phType === 'ftr' || phType === 'dt') {
      spMatch = spRegex.exec(notesXml);
      continue;
    }
    const paragraphs = extractParagraphsFromXml(spBody);
    for (const p of paragraphs) {
      if (p.text) blocks.push(p.text);
    }
    spMatch = spRegex.exec(notesXml);
  }
  return blocks.join('\n').trim();
}

interface ParsedSlideData {
  slideNumber: number;
  title: string;
  paragraphs: PptxPreviewParagraph[];
  tables: string[][][];
  notes: string;
  mediaPaths: string[];
}

function parseAllSlides(archive: RawPptxArchive): ParsedSlideData[] {
  const slidePaths = resolveOrderedSlidePaths(archive.xmlFiles);
  const slides: ParsedSlideData[] = [];

  for (let i = 0; i < slidePaths.length; i += 1) {
    const slidePath = slidePaths[i]!;
    const slideXml = archive.xmlFiles.get(slidePath) ?? '';
    const slideBaseName = posix.basename(slidePath);
    const slideRelsPath = `ppt/slides/_rels/${slideBaseName}.rels`;
    const slideRels = parseRelsMap(archive.xmlFiles.get(slideRelsPath), 'ppt/slides');

    let title = '';
    const paragraphs: PptxPreviewParagraph[] = [];

    // 遍历所有文本框形状（<p:sp>），区分标题占位符、忽略页脚/页码
    const spRegex = /<p:sp\b[^>]*>([\s\S]*?)<\/p:sp>/gu;
    let spMatch: RegExpExecArray | null = spRegex.exec(slideXml);
    while (spMatch !== null) {
      const spBody = spMatch[1] ?? '';
      const phMatch = /<p:ph\b[^>]*>/u.exec(spBody);
      const phType = phMatch ? parseXmlAttributes(phMatch[0]).type : undefined;
      if (phType === 'sldNum' || phType === 'ftr' || phType === 'dt') {
        spMatch = spRegex.exec(slideXml);
        continue;
      }
      const spParagraphs = extractParagraphsFromXml(spBody);
      if ((phType === 'title' || phType === 'ctrTitle') && !title && spParagraphs.length > 0) {
        title = spParagraphs.map(p => p.text).join(' ').trim();
      } else {
        paragraphs.push(...spParagraphs);
      }
      spMatch = spRegex.exec(slideXml);
    }

    // 若未声明标准 title 占位符，将第一条较短文本提为本页标题
    if (!title && paragraphs.length > 0 && paragraphs[0]!.text.length <= 60) {
      title = paragraphs.shift()!.text;
    }

    const tables = extractTablesFromSlideXml(slideXml);

    // 关联本页的演讲者备注与本页引用的内嵌图片
    let notes = '';
    const mediaPaths: string[] = [];
    const seenMedia = new Set<string>();
    for (const rel of slideRels.values()) {
      if (rel.type.includes('notesSlide') && archive.xmlFiles.has(rel.target)) {
        notes = extractNotesText(archive.xmlFiles.get(rel.target));
      } else if (archive.mediaFiles.has(rel.target) && !seenMedia.has(rel.target)) {
        seenMedia.add(rel.target);
        mediaPaths.push(rel.target);
      }
    }

    slides.push({
      slideNumber: i + 1,
      title,
      paragraphs,
      tables,
      notes,
      mediaPaths,
    });
  }

  return slides;
}

function escapeMarkdownCell(value: string): string {
  return value.replace(/\|/gu, '\\|').replace(/\r?\n/gu, ' ');
}

function renderTableMarkdown(rows: string[][]): string {
  if (rows.length === 0) return '';
  const colCount = Math.max(...rows.map(r => r.length));
  if (colCount === 0) return '';
  const header = rows[0]!;
  const headerLine = `| ${Array.from({ length: colCount }, (_, idx) => escapeMarkdownCell(header[idx] ?? '')).join(' | ')} |`;
  const dividerLine = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`;
  const bodyLines = rows.slice(1).map(
    row => `| ${Array.from({ length: colCount }, (_, idx) => escapeMarkdownCell(row[idx] ?? '')).join(' | ')} |`,
  );
  return [headerLine, dividerLine, ...bodyLines].join('\n');
}

/** 按页码提取 PPT 内嵌图片原始字节（供 PPT 修订保留原配图使用，不受预览大小截断限制）。 */
export async function extractPptxSlideRawImages(bytes: Uint8Array): Promise<Map<number, Array<{ bytes: Uint8Array; mimeType: string }>>> {
  const archive = await readPptxArchive(bytes);
  const parsedSlides = parseAllSlides(archive);
  const out = new Map<number, Array<{ bytes: Uint8Array; mimeType: string }>>();
  for (const slide of parsedSlides) {
    const list: Array<{ bytes: Uint8Array; mimeType: string }> = [];
    for (const mp of slide.mediaPaths) {
      const m = archive.mediaFiles.get(mp);
      if (m) list.push({ bytes: m.bytes, mimeType: m.mimeType });
    }
    if (list.length > 0) out.set(slide.slideNumber, list);
  }
  return out;
}

/** 生成用于前端幻灯片卡片预览的结构化数据（保留每页标题、要点、表格、备注与本页图片）。 */
export async function extractPptxPreview(bytes: Uint8Array): Promise<PptxPreviewResult> {
  const archive = await readPptxArchive(bytes);
  const parsedSlides = parseAllSlides(archive);
  let inlineBytesTotal = 0;

  const slides: PptxPreviewSlide[] = parsedSlides.map((slide) => {
    const images: Array<{ mimeType: string; dataUrl: string }> = [];
    for (const mediaPath of slide.mediaPaths) {
      const media = archive.mediaFiles.get(mediaPath);
      if (!media) continue;
      if (inlineBytesTotal + media.bytes.byteLength > MAX_PREVIEW_INLINE_IMAGES_TOTAL_BYTES) continue;
      inlineBytesTotal += media.bytes.byteLength;
      images.push({
        mimeType: media.mimeType,
        dataUrl: `data:${media.mimeType};base64,${Buffer.from(media.bytes).toString('base64')}`,
      });
    }
    return {
      slideNumber: slide.slideNumber,
      title: slide.title,
      paragraphs: slide.paragraphs.filter(p => p.text.trim() !== String(slide.slideNumber)),
      tables: slide.tables,
      notes: slide.notes,
      images,
    };
  });

  return { slides };
}

/** PowerPoint (.pptx) 解析器：按放映顺序提取幻灯片标题、多级要点、表格、演讲者备注及每页内嵌插图。 */
export class PptxParser implements ContentParser {
  readonly id = 'ooxml-pptx-slide-v1';

  supports(mimeType: string): boolean {
    return mimeType === PPTX_MIME_TYPE;
  }

  async parse(input: ContentParserInput): Promise<ParsedContent> {
    if (!input.bytes || input.bytes.byteLength < 4) throw new Error('PPTX 文件内容为空或缺失');
    const archive = await readPptxArchive(input.bytes);
    const slides = parseAllSlides(archive);

    const extractedImages: ExtractedDocumentImage[] = [];
    const extractedMediaKeys = new Set<string>();
    const sections: string[] = [];
    let totalChars = 0;

    for (const slide of slides) {
      const slideLines: string[] = [];
      const heading = slide.title
        ? `## 第 ${slide.slideNumber} 页：${slide.title}`
        : `## 第 ${slide.slideNumber} 页`;
      slideLines.push(heading);

      if (slide.paragraphs.length > 0) {
        const bullets = slide.paragraphs.map((p) => {
          const indent = '  '.repeat(p.level);
          return `${indent}- ${p.text}`;
        });
        slideLines.push(bullets.join('\n'));
      }

      for (const table of slide.tables) {
        const mdTable = renderTableMarkdown(table);
        if (mdTable) slideLines.push(mdTable);
      }

      // 收集本页引用的内嵌图，并在 Markdown 中插入 `[图片 #N]` 方便正文预览原位还原
      for (const mediaPath of slide.mediaPaths) {
        if (extractedImages.length >= MAX_EXTRACTED_IMAGES_PER_DOC) break;
        if (extractedMediaKeys.has(mediaPath)) continue;
        const media = archive.mediaFiles.get(mediaPath);
        if (!media) continue;
        extractedMediaKeys.add(mediaPath);
        const imageIndex = extractedImages.length + 1;
        const caption = slide.title ? `第 ${slide.slideNumber} 页 · ${slide.title}` : `第 ${slide.slideNumber} 页插图`;
        extractedImages.push({
          bytes: media.bytes,
          mimeType: media.mimeType,
          imageIndex,
          pageNumber: slide.slideNumber,
          caption,
        });
        slideLines.push(`[图片 #${imageIndex}：${caption}]`);
      }

      if (slide.notes) {
        slideLines.push(`> 演讲者备注：${slide.notes.replace(/\r?\n/gu, ' ')}`);
      }

      if (slideLines.length > 1 || slide.title) {
        const block = slideLines.join('\n\n');
        totalChars += block.length;
        if (totalChars > MAX_EXTRACTED_CHARACTERS) {
          throw new Error(`PPTX 提取内容超过 ${MAX_EXTRACTED_CHARACTERS} 字符限制`);
        }
        sections.push(block);
      }
    }

    // 兜底：若 ppt/media/ 里有未被 slide rels 直接引用的图片也安全补收
    if (extractedImages.length < MAX_EXTRACTED_IMAGES_PER_DOC) {
      const restMedia = [...archive.mediaFiles.entries()]
        .filter(([key]) => !extractedMediaKeys.has(key))
        .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
      for (const [, media] of restMedia) {
        if (extractedImages.length >= MAX_EXTRACTED_IMAGES_PER_DOC) break;
        extractedImages.push({
          bytes: media.bytes,
          mimeType: media.mimeType,
          imageIndex: extractedImages.length + 1,
        });
      }
    }

    const content = sections.join('\n\n---\n\n').trim();
    if (!content && extractedImages.length === 0) {
      throw new Error('PPTX 演示文稿中未提取到有效文本或图片');
    }

    return {
      parserId: this.id,
      content: content || `包含 ${extractedImages.length} 张内嵌图片的 PowerPoint 演示文稿`,
      mimeType: 'text/markdown',
      ...(extractedImages.length > 0 ? { extractedImages } : {}),
    };
  }
}
