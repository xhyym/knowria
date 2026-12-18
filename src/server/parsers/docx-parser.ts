import mammoth from 'mammoth';
import yauzl from 'yauzl';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ContentParser, ContentParserInput, ExtractedDocumentImage, ParsedContent } from './types.ts';

const DOCX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const MAX_DOCX_TEXT_CHARACTERS = 10_000_000;
const MAX_DOCX_ARCHIVE_ENTRIES = 10_000;
const MAX_DOCX_ENTRY_BYTES = 50 * 1024 * 1024;
const MAX_DOCX_EXPANDED_BYTES = 100 * 1024 * 1024;
const MIN_EXTRACTED_IMAGE_BYTES = 3 * 1024;
const MAX_SINGLE_EXTRACTED_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_TOTAL_EXTRACTED_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_EXTRACTED_IMAGES_PER_DOC = 24;

function resolveMediaImageMime(fileName: string): 'image/png' | 'image/jpeg' | 'image/webp' | undefined {
  const lower = fileName.toLowerCase();
  if (!lower.startsWith('word/media/')) return undefined;
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  return undefined;
}

/** 校验 ZIP 结构防止压缩炸弹，同时安全提取 word/media/ 中的内嵌插图。 */
function validateAndExtractDocxMedia(bytes: Uint8Array): Promise<ExtractedDocumentImage[]> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(Buffer.from(bytes), { lazyEntries: true, autoClose: true, validateEntrySizes: true }, (openError, archive) => {
      if (openError || !archive) {
        reject(new Error('DOCX 压缩包结构无效', { cause: openError }));
        return;
      }
      let entryCount = 0;
      let expandedBytes = 0;
      let hasContentTypes = false;
      let hasMainDocument = false;
      let extractedBytesTotal = 0;
      const rawImages: Array<{ fileName: string; mimeType: 'image/png' | 'image/jpeg' | 'image/webp'; bytes: Uint8Array }> = [];
      let settled = false;
      const fail = (error: Error): void => {
        if (settled) return;
        settled = true;
        archive.close();
        reject(error);
      };
      archive.on('error', error => fail(new Error('读取 DOCX 压缩包失败', { cause: error })));
      archive.on('entry', entry => {
        entryCount += 1;
        expandedBytes += entry.uncompressedSize;
        if (entryCount > MAX_DOCX_ARCHIVE_ENTRIES) {
          fail(new Error(`DOCX 文件条目超过 ${MAX_DOCX_ARCHIVE_ENTRIES} 项限制`));
          return;
        }
        if (entry.uncompressedSize > MAX_DOCX_ENTRY_BYTES || expandedBytes > MAX_DOCX_EXPANDED_BYTES) {
          fail(new Error('DOCX 解压后内容超过安全大小限制'));
          return;
        }
        hasContentTypes ||= entry.fileName === '[Content_Types].xml';
        hasMainDocument ||= entry.fileName === 'word/document.xml';

        const imageMime = resolveMediaImageMime(entry.fileName);
        const shouldExtract =
          imageMime !== undefined
          && rawImages.length < MAX_EXTRACTED_IMAGES_PER_DOC
          && entry.uncompressedSize >= MIN_EXTRACTED_IMAGE_BYTES
          && entry.uncompressedSize <= MAX_SINGLE_EXTRACTED_IMAGE_BYTES
          && extractedBytesTotal + entry.uncompressedSize <= MAX_TOTAL_EXTRACTED_IMAGE_BYTES;

        if (!shouldExtract) {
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
          readStream.on('data', (chunk: Buffer) => {
            byteCount += chunk.byteLength;
            if (byteCount <= MAX_SINGLE_EXTRACTED_IMAGE_BYTES) {
              chunks.push(chunk);
            }
          });
          readStream.on('error', () => {
            archive.readEntry();
          });
          readStream.on('end', () => {
            if (byteCount >= MIN_EXTRACTED_IMAGE_BYTES && byteCount <= MAX_SINGLE_EXTRACTED_IMAGE_BYTES) {
              const merged = Buffer.concat(chunks);
              extractedBytesTotal += merged.byteLength;
              rawImages.push({
                fileName: entry.fileName,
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
        if (!hasContentTypes || !hasMainDocument) {
          reject(new Error('压缩包缺少 DOCX 主文档结构'));
          return;
        }
        rawImages.sort((a, b) => a.fileName.localeCompare(b.fileName, undefined, { numeric: true }));
        resolve(
          rawImages.map((img, idx) => ({
            bytes: img.bytes,
            mimeType: img.mimeType,
            imageIndex: idx + 1,
          })),
        );
      });
      archive.readEntry();
    });
  });
}

/** 从 DOCX 容器提取纯文本，并自动提取内嵌图片汇入知识库画廊。 */
export class DocxParser implements ContentParser {
  readonly id = 'mammoth-docx-text-images-v2';

  supports(mimeType: string): boolean {
    return mimeType === DOCX_MIME_TYPE;
  }

  async parse(input: ContentParserInput): Promise<ParsedContent> {
    if (!input.bytes || input.bytes.byteLength < 4) throw new Error('DOCX 文件内容为空或缺失');
    if (input.bytes[0] !== 0x50 || input.bytes[1] !== 0x4b) throw new Error('文件内容与 DOCX 类型不匹配');
    try {
      const extractedImages = await validateAndExtractDocxMedia(input.bytes);
      const result = await mammoth.extractRawText({ buffer: Buffer.from(input.bytes) });
      const content = result.value.replace(/\r\n?/gu, '\n').trim();
      if (!content && extractedImages.length === 0) throw new Error('DOCX 文件没有可提取的文本或图片');
      if (content.length > MAX_DOCX_TEXT_CHARACTERS) throw new Error(`DOCX 提取文本超过 ${MAX_DOCX_TEXT_CHARACTERS} 个字符限制`);
      return {
        parserId: this.id,
        content: content || `包含 ${extractedImages.length} 张内嵌图片的 Word 文档`,
        mimeType: 'text/plain',
        ...(extractedImages.length > 0 ? { extractedImages } : {}),
      };
    } catch (error) {
      throw new Error('DOCX 文档解析失败', { cause: error });
    }
  }
}
