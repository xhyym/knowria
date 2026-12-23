import type { IncomingMessage, ServerResponse } from 'node:http';

export const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8' };

/** 表示请求格式或大小不符合 HTTP API 约定的客户端错误。 */
export class HttpInputError extends Error {
  constructor(message: string, readonly statusCode: 400 | 413, options?: ErrorOptions) {
    super(message, options);
    this.name = 'HttpInputError';
  }
}

const ALLOWED_ORIGINS = new Set([
  'http://127.0.0.1:5173',
  'http://localhost:5173',
  'http://127.0.0.1:5188',
  'http://localhost:5188',
]);

/** 启动时按部署配置替换跨域来源列表，保留默认本机开发地址。 */
export function configureAllowedOrigins(origins: string[]): void {
  if (!Array.isArray(origins) || origins.some(origin => typeof origin !== 'string' || !origin.trim())) {
    throw new Error('跨域来源配置无效');
  }
  ALLOWED_ORIGINS.clear();
  for (const origin of origins) ALLOWED_ORIGINS.add(origin);
}

export function isAllowedOrigin(origin: string | undefined): boolean {
  return !origin || ALLOWED_ORIGINS.has(origin);
}

export function applyCors(request: IncomingMessage, response: ServerResponse): void {
  const origin = request.headers.origin;
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Vary', 'Origin');
  }
  response.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  response.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,Content-Range,X-Content-SHA256,X-File-Name,X-Workspace-Id,X-Sync-Device-Id,X-Sync-Device-Name');
}

export function sendJson(response: ServerResponse, status: number, payload: unknown): void {
  response.writeHead(status, JSON_HEADERS);
  response.end(JSON.stringify(payload));
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function readBody(request: IncomingMessage, maximumBytes = 2 * 1024 * 1024): Promise<unknown> {
  const chunks: Buffer[] = [];
  let bodySize = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bodySize += buffer.byteLength;
    if (bodySize > maximumBytes) throw new HttpInputError(`请求体超过 ${Math.floor(maximumBytes / (1024 * 1024))} MiB 限制`, 413);
    chunks.push(buffer);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch (error) {
    throw new HttpInputError('请求体不是有效 JSON', 400, { cause: error });
  }
}

/** 限量读取媒体二进制内容，避免语音转写请求无限占用内存。 */
export async function readBinaryBody(request: IncomingMessage, maximumBytes: number): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  let bodySize = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bodySize += buffer.byteLength;
    if (bodySize > maximumBytes) throw new HttpInputError(`媒体文件超过 ${maximumBytes} 字节限制`, 413);
    chunks.push(buffer);
  }
  if (bodySize === 0) throw new HttpInputError('媒体文件不能为空', 400);
  return new Uint8Array(Buffer.concat(chunks, bodySize));
}

export function objectBody(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function stringValue(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

export function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}
