import mammoth from 'mammoth';
import yauzl from 'yauzl';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ContentParser, ContentParserInput, ParsedContent } from './types.ts';

const DOCX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const MAX_DOCX_TEXT_CHARACTERS = 10_000_000;
const MAX_DOCX_ARCHIVE_ENTRIES = 10_000;
const MAX_DOCX_ENTRY_BYTES = 50 * 1024 * 1024;
const MAX_DOCX_EXPANDED_BYTES = 100 * 1024 * 1024;

/** 先按 ZIP 中央目录的声明大小拒绝压缩炸弹，再交给文档解析器读取 XML。 */
function validateDocxArchive(bytes: Uint8Array): Promise<void> {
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
        archive.readEntry();
      });
      archive.on('end', () => {
        if (settled) return;
        settled = true;
        if (!hasContentTypes || !hasMainDocument) {
          reject(new Error('压缩包缺少 DOCX 主文档结构'));
          return;
        }
        resolve();
      });
      archive.readEntry();
    });
  });
}

/** 从 DOCX 容器提取纯文本，不转换或渲染其中的 HTML 与链接。 */
export class DocxParser implements ContentParser {
  readonly id = 'mammoth-docx-text-v1';

  supports(mimeType: string): boolean {
    return mimeType === DOCX_MIME_TYPE;
  }

  async parse(input: ContentParserInput): Promise<ParsedContent> {
    if (!input.bytes || input.bytes.byteLength < 4) throw new Error('DOCX 文件内容为空或缺失');
    if (input.bytes[0] !== 0x50 || input.bytes[1] !== 0x4b) throw new Error('文件内容与 DOCX 类型不匹配');
    try {
      await validateDocxArchive(input.bytes);
      const result = await mammoth.extractRawText({ buffer: Buffer.from(input.bytes) });
      const content = result.value.replace(/\r\n?/gu, '\n').trim();
      if (!content) throw new Error('DOCX 文件没有可提取的文本');
      if (content.length > MAX_DOCX_TEXT_CHARACTERS) throw new Error(`DOCX 提取文本超过 ${MAX_DOCX_TEXT_CHARACTERS} 个字符限制`);
      return { parserId: this.id, content, mimeType: 'text/plain' };
    } catch (error) {
      throw new Error('DOCX 文档解析失败', { cause: error });
    }
  }
}
