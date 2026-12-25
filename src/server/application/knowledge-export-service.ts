import { once } from 'node:events';
import type { ServerResponse } from 'node:http';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { documentRepository, knowledgeBaseRepository, knowledgeEnrichmentRepository, storageObjectRepository } from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { readDocumentSource, readDocumentSourceBytes } from '../storage/service.ts';

interface ZipFileEntry {
  name: string;
  read: () => Promise<Uint8Array>;
}

interface KnowledgeExportManifest {
  formatVersion: 1;
  knowledgeBase: {
    id: string;
    name: string;
    description: string;
    createdAt: string;
    updatedAt: string;
  };
  exportedAt: string;
  documents: Array<{
    id: string;
    title: string;
    sourceType: string;
    sourceUrl?: string;
    mimeType: string;
    sizeBytes: number;
    status: string;
    summary: string;
    keywords: string[];
    folderPath: string;
    tags: string[];
    createdAt: string;
    updatedAt: string;
    originalFileStatus: 'available' | 'unavailable';
    originalFile?: string;
    parsedMarkdown: string;
    chunksFile: string;
    documentMindMap?: string;
  }>;
}

const MAX_ZIP_ENTRIES = 65_535;
const MAX_ZIP_ENTRY_BYTES = 0xffff_ffff;
const UTF8_ZIP_FLAG = 0x0800;
const DATA_DESCRIPTOR_ZIP_FLAG = 0x0008;
const ZIP_CRC32_TABLE = new Uint32Array(256).map((_, tableIndex) => {
  let value = tableIndex;
  for (let bit = 0; bit < 8; bit += 1) value = (value & 1) === 1 ? 0xedb8_8320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function safeArchiveSegment(value: string, fallback: string): string {
  const safe = value
    .normalize('NFKC')
    .replace(/[<>:"|?*\\/\u0000-\u001f\u007f]/gu, '_')
    .replace(/^\.+$/u, '_')
    .trim()
    .slice(0, 160);
  return safe || fallback;
}

function safeArchiveFolder(value: string): string {
  return value.split(/[\\/]/u)
    .filter(segment => segment && segment !== '.' && segment !== '..')
    .map(segment => safeArchiveSegment(segment, '未命名文件夹'))
    .join('/');
}

function parsedMarkdownName(title: string): string {
  const safeTitle = safeArchiveSegment(title, '未命名资料');
  const baseName = safeTitle.replace(/\.[^.]+$/u, '');
  return `${baseName || '未命名资料'}.md`;
}

function crc32(bytes: Uint8Array): number {
  let value = 0xffff_ffff;
  for (const byte of bytes) value = ZIP_CRC32_TABLE[(value ^ byte) & 0xff]! ^ (value >>> 8);
  return (value ^ 0xffff_ffff) >>> 0;
}

function zipTimestamp(): { dosTime: number; dosDate: number } {
  const now = new Date();
  const year = Math.max(1980, now.getFullYear());
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2);
  const dosDate = ((year - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  return { dosTime, dosDate };
}

function createLocalFileHeader(fileName: Buffer, timestamp: { dosTime: number; dosDate: number }): Buffer {
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x0403_4b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(UTF8_ZIP_FLAG | DATA_DESCRIPTOR_ZIP_FLAG, 6);
  header.writeUInt16LE(0, 8);
  header.writeUInt16LE(timestamp.dosTime, 10);
  header.writeUInt16LE(timestamp.dosDate, 12);
  header.writeUInt32LE(0, 14);
  header.writeUInt32LE(0, 18);
  header.writeUInt32LE(0, 22);
  header.writeUInt16LE(fileName.byteLength, 26);
  header.writeUInt16LE(0, 28);
  return header;
}

function createDataDescriptor(checksum: number, byteLength: number): Buffer {
  const descriptor = Buffer.alloc(16);
  descriptor.writeUInt32LE(0x0807_4b50, 0);
  descriptor.writeUInt32LE(checksum, 4);
  descriptor.writeUInt32LE(byteLength, 8);
  descriptor.writeUInt32LE(byteLength, 12);
  return descriptor;
}

function createCentralDirectoryEntry(
  fileName: Buffer,
  checksum: number,
  byteLength: number,
  localOffset: number,
  timestamp: { dosTime: number; dosDate: number },
): Buffer {
  const header = Buffer.alloc(46);
  header.writeUInt32LE(0x0201_4b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(20, 6);
  header.writeUInt16LE(UTF8_ZIP_FLAG | DATA_DESCRIPTOR_ZIP_FLAG, 8);
  header.writeUInt16LE(0, 10);
  header.writeUInt16LE(timestamp.dosTime, 12);
  header.writeUInt16LE(timestamp.dosDate, 14);
  header.writeUInt32LE(checksum, 16);
  header.writeUInt32LE(byteLength, 20);
  header.writeUInt32LE(byteLength, 24);
  header.writeUInt16LE(fileName.byteLength, 28);
  header.writeUInt16LE(0, 30);
  header.writeUInt16LE(0, 32);
  header.writeUInt16LE(0, 34);
  header.writeUInt16LE(0, 36);
  header.writeUInt32LE(0, 38);
  header.writeUInt32LE(localOffset, 42);
  return Buffer.concat([header, fileName]);
}

async function* encodeZip(entries: ZipFileEntry[]): AsyncGenerator<Uint8Array> {
  if (entries.length > MAX_ZIP_ENTRIES) throw new Error(`知识库文件数量超过 ZIP 格式上限：${entries.length}`);
  const centralDirectory: Buffer[] = [];
  const timestamp = zipTimestamp();
  let offset = 0;
  for (const entry of entries) {
    const fileName = Buffer.from(entry.name, 'utf8');
    const bytes = await entry.read();
    if (bytes.byteLength > MAX_ZIP_ENTRY_BYTES) throw new Error(`导出文件超过 ZIP 单文件上限：${entry.name}`);
    const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const checksum = crc32(data);
    const localHeader = createLocalFileHeader(fileName, timestamp);
    const descriptor = createDataDescriptor(checksum, data.byteLength);
    const localOffset = offset;
    yield localHeader;
    yield fileName;
    yield data;
    yield descriptor;
    offset += localHeader.byteLength + fileName.byteLength + data.byteLength + descriptor.byteLength;
    if (offset > MAX_ZIP_ENTRY_BYTES) throw new Error('知识库导出文件总大小超过 ZIP 格式上限');
    centralDirectory.push(createCentralDirectoryEntry(fileName, checksum, data.byteLength, localOffset, timestamp));
  }
  const centralDirectoryOffset = offset;
  for (const entry of centralDirectory) {
    yield entry;
    offset += entry.byteLength;
  }
  const centralDirectorySize = offset - centralDirectoryOffset;
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x0605_4b50, 0);
  endRecord.writeUInt16LE(0, 4);
  endRecord.writeUInt16LE(0, 6);
  endRecord.writeUInt16LE(entries.length, 8);
  endRecord.writeUInt16LE(entries.length, 10);
  endRecord.writeUInt32LE(centralDirectorySize, 12);
  endRecord.writeUInt32LE(centralDirectoryOffset, 16);
  endRecord.writeUInt16LE(0, 20);
  yield endRecord;
}

async function writeResponseChunk(response: ServerResponse, bytes: Uint8Array): Promise<void> {
  if (response.writableEnded || response.destroyed) throw new Error('知识库导出连接已关闭');
  if (!response.write(bytes)) await once(response, 'drain');
}

/** 将原件、解析文本、人工切片状态和已有导图打包为可移植 ZIP 文件。 */
export async function exportKnowledgeBaseArchive(knowledgeBaseId: string, response: ServerResponse): Promise<void> {
  const knowledgeBase = await knowledgeBaseRepository.findById(knowledgeBaseId);
  if (!knowledgeBase) throw new Error(`导出时找不到知识库：${knowledgeBaseId}`);
  const documents = await documentRepository.listByKnowledgeBase(knowledgeBaseId);
  const knowledgeBaseMindMap = await knowledgeEnrichmentRepository.getMindMap(knowledgeBaseId);
  const manifest: KnowledgeExportManifest = {
    formatVersion: 1,
    knowledgeBase: {
      id: knowledgeBase.id,
      name: knowledgeBase.name,
      description: knowledgeBase.description,
      createdAt: knowledgeBase.createdAt,
      updatedAt: knowledgeBase.updatedAt,
    },
    exportedAt: new Date().toISOString(),
    documents: [],
  };
  const files: ZipFileEntry[] = [];
  for (const document of documents) {
    const folder = safeArchiveFolder(document.folderPath);
    const folderPrefix = folder ? `${folder}/` : '';
    const uniquePrefix = `${safeArchiveSegment(document.id, 'document')}-`;
    const originalName = safeArchiveSegment(document.title, '未命名资料');
    const originalFile = `原件/${folderPrefix}${uniquePrefix}${originalName}`;
    const sourceObject = await storageObjectRepository.findByDocument(document.id);
    const originalFileAvailable = sourceObject?.status === 'ready';
    const parsedMarkdown = `解析内容/${folderPrefix}${uniquePrefix}${parsedMarkdownName(document.title)}`;
    const chunksFile = `切片/${uniquePrefix}${parsedMarkdownName(document.title)}.json`;
    const documentMindMap = await knowledgeEnrichmentRepository.getDocumentMindMap(document.id);
    const mindMapFile = documentMindMap ? `导图/文档/${uniquePrefix}${parsedMarkdownName(document.title)}.json` : undefined;
    manifest.documents.push({
      id: document.id,
      title: document.title,
      sourceType: document.sourceType,
      ...(document.sourceUrl ? { sourceUrl: document.sourceUrl } : {}),
      mimeType: document.mimeType,
      sizeBytes: document.sizeBytes,
      status: document.status,
      summary: document.summary ?? '',
      keywords: document.keywords ?? [],
      folderPath: document.folderPath ?? '',
      tags: document.tags ?? [],
      createdAt: document.createdAt,
      updatedAt: document.updatedAt,
      originalFileStatus: originalFileAvailable ? 'available' : 'unavailable',
      ...(originalFileAvailable ? { originalFile } : {}),
      parsedMarkdown,
      chunksFile,
      ...(mindMapFile ? { documentMindMap: mindMapFile } : {}),
    });
    if (originalFileAvailable) files.push({
      name: originalFile,
      async read() {
        const source = await readDocumentSourceBytes(document.id, { includeLegacyContent: false });
        if (!source) throw new Error(`知识库导出时原件不可用：${document.id}`);
        return source.bytes;
      },
    });
    files.push({
      name: parsedMarkdown,
      async read() {
        const parsed = await documentRepository.readContent(document.id)
          ?? await readDocumentSource(document.id).catch(() => undefined)
          ?? '';
        return new TextEncoder().encode(parsed);
      },
    });
    files.push({
      name: chunksFile,
      async read() {
        return new TextEncoder().encode(JSON.stringify(await documentRepository.listChunks(document.id), null, 2));
      },
    });
    if (documentMindMap && mindMapFile) {
      files.push({ name: mindMapFile, read: async () => new TextEncoder().encode(JSON.stringify(documentMindMap, null, 2)) });
    }
  }
  if (knowledgeBaseMindMap) {
    files.push({
      name: '导图/知识库.json',
      read: async () => new TextEncoder().encode(JSON.stringify(knowledgeBaseMindMap, null, 2)),
    });
  }
  files.unshift({ name: 'manifest.json', read: async () => new TextEncoder().encode(JSON.stringify(manifest, null, 2)) });
  if (files.length > MAX_ZIP_ENTRIES) throw new Error(`知识库内文件数量超过 ZIP 格式上限：${files.length}`);

  const safeBaseName = safeArchiveSegment(knowledgeBase.name, '知识库');
  response.writeHead(200, {
    'Content-Type': 'application/zip',
    'Content-Disposition': `attachment; filename="knowria-export.zip"; filename*=UTF-8''${encodeURIComponent(`${safeBaseName}.zip`)}`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  try {
    for await (const bytes of encodeZip(files)) await writeResponseChunk(response, bytes);
    response.end();
  } catch (error) {
    response.destroy(error instanceof Error ? error : new Error(String(error)));
  }
}
