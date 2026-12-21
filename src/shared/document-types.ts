/** 文件限制在上传入口和原生选择器中必须一致，避免暂存层收到不可处理的大文件。 */
export const MAX_DOCUMENT_UPLOAD_BYTES = 25 * 1024 * 1024;
export const MAX_AUDIO_TRANSCRIPTION_BYTES = 24_000_000;

export const DOCUMENT_MIME_TYPES_BY_EXTENSION: Readonly<Record<string, readonly string[]>> = Object.freeze({
  pdf: ['application/pdf'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  pptx: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  png: ['image/png'],
  jpg: ['image/jpeg'],
  jpeg: ['image/jpeg'],
  aac: ['audio/aac'],
  flac: ['audio/flac'],
  m4a: ['audio/mp4', 'audio/x-m4a', 'audio/m4a'],
  mp3: ['audio/mpeg'],
  mpga: ['audio/mpga'],
  oga: ['audio/ogg'],
  ogg: ['audio/ogg', 'video/ogg'],
  wav: ['audio/wav', 'audio/x-wav'],
  mp4: ['video/mp4', 'audio/mp4'],
  mpeg: ['video/mpeg'],
  mpg: ['video/mpeg'],
  ogv: ['video/ogg'],
  mov: ['video/quicktime'],
  webm: ['audio/webm', 'video/webm'],
  mkv: ['video/x-matroska'],
  avi: ['video/x-msvideo'],
  txt: ['text/plain'],
  md: ['text/markdown', 'text/x-markdown'],
  markdown: ['text/markdown', 'text/x-markdown'],
  csv: ['text/csv'],
  json: ['application/json'],
});

export const SUPPORTED_DOCUMENT_EXTENSIONS = Object.keys(DOCUMENT_MIME_TYPES_BY_EXTENSION);

/** 保留浏览器或操作系统提供的 MIME 类型，只在它与扩展名匹配时使用。 */
export function getDocumentMimeType(fileName: string, preferredMimeType = ''): string | undefined {
  const extension = fileName.toLowerCase().split('.').at(-1) ?? '';
  const supportedMimeTypes = DOCUMENT_MIME_TYPES_BY_EXTENSION[extension];
  if (!supportedMimeTypes) return undefined;
  const normalizedPreferredType = preferredMimeType.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  return supportedMimeTypes.includes(normalizedPreferredType) ? normalizedPreferredType : supportedMimeTypes[0];
}

export function isSupportedDocumentMimeType(fileName: string, mimeType: string): boolean {
  const extension = fileName.toLowerCase().split('.').at(-1) ?? '';
  return DOCUMENT_MIME_TYPES_BY_EXTENSION[extension]?.includes(mimeType.toLowerCase()) ?? false;
}
