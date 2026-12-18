export interface ExtractedDocumentImage {
  bytes: Uint8Array;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  imageIndex: number;
  pageNumber?: number;
  width?: number;
  height?: number;
  caption?: string;
}

export interface ParsedContent {
  parserId: string;
  title?: string;
  content: string;
  mimeType: string;
  extractedImages?: ExtractedDocumentImage[];
}

export interface ContentParserInput {
  source: string;
  mimeType: string;
  bytes?: Uint8Array;
  services: ContentParserServices;
}

/** 解析器只通过任务运行时提供的能力回调访问第三方媒体服务。 */
export interface ContentParserServices {
  signal?: AbortSignal;
  understandImage?: (bytes: Uint8Array, mimeType: string) => Promise<string>;
  transcribeAudio?: (bytes: Uint8Array, mimeType: string, fileName: string) => Promise<string>;
  extractVideoMedia?: (bytes: Uint8Array, options: { includeAudio: boolean; includeFrames: boolean }) => Promise<{
    durationSeconds: number;
    audioBytes?: Uint8Array;
    frames: Array<{ timestampSeconds: number; bytes: Uint8Array }>;
  }>;
  shouldCancel?: () => boolean;
}

/** 文档解析器通过 MIME 类型选择，可按需增加独立实现。 */
export interface ContentParser {
  readonly id: string;
  supports(mimeType: string): boolean;
  parse(input: ContentParserInput): Promise<ParsedContent>;
}
