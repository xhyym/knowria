import type { IncomingMessage, ServerResponse } from 'node:http';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { authorizeWorkspaceAction, type RequestContext } from '../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import {
  createUploadedPluginFile,
  markPluginFileSaved,
  readPluginFileBytes,
  readPluginFilePreview,
  requireOwnedPluginFile,
  savePluginFileToKnowledgeBase,
  toArtifactMeta,
} from '../application/plugin-file-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { HttpInputError, objectBody, readBinaryBody, readBody, sendJson, stringValue } from '../http.ts';
import { pluginFileRepository } from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名
import { readOfficeRenderedPage, readOfficeRenderedPageText, renderOfficeFilePages } from '../application/office-render-service.ts';

function handleError(response: ServerResponse, error: unknown, fallback: string): void {
  const status = error instanceof HttpInputError ? error.statusCode : (error as { statusCode?: number })?.statusCode;
  const code = status === 400 || status === 404 || status === 409 || status === 413 ? status : 400;
  sendJson(response, code, { error: error instanceof Error ? error.message : fallback });
}

const ACTIVE_CONTENT_MIME_RE = /^(?:text\/html|application\/xhtml\+xml|image\/svg\+xml|application\/javascript|text\/javascript|application\/ecmascript)/iu;

function writeFileResponse(response: ServerResponse, bytes: Uint8Array, contentType: string, fileName: string, inline: boolean): void {
  const safeName = fileName.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/gu, '_').slice(0, 180) || 'file';
  const normalizedMime = (contentType || 'application/octet-stream').trim();
  const isActiveContent = ACTIVE_CONTENT_MIME_RE.test(normalizedMime) || /\.(?:html?|xhtml|svg|js|mjs)$/iu.test(safeName);
  // 禁止 HTML / SVG / 脚本文件在 API 同源下直接 inline 渲染，防存储型 XSS
  const disposition = inline && !isActiveContent ? 'inline' : 'attachment';
  response.writeHead(200, {
    'Content-Type': normalizedMime,
    'Content-Length': String(bytes.byteLength),
    'Content-Disposition': `${disposition}; filename="download"; filename*=UTF-8''${encodeURIComponent(safeName)}`,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "sandbox; default-src 'none'; script-src 'none'",
    'Cache-Control': 'private, no-store',
  });
  response.end(Buffer.from(bytes));
}

export async function handlePluginFilesRoute(
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  context: RequestContext,
): Promise<boolean> {
  if (!pathname.startsWith('/api/plugin-files')) return false;

  if (request.method === 'GET' && pathname === '/api/plugin-files') {
    authorizeWorkspaceAction(context, 'read');
    try {
      const url = new URL(request.url || '/', 'http://127.0.0.1');
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 40)));
      const rows = await pluginFileRepository.listByWorkspace(context.workspaceId);
      sendJson(response, 200, { items: rows.slice(0, limit).map(toArtifactMeta) });
    } catch (error) {
      handleError(response, error, '读取文件列表失败');
    }
    return true;
  }

  if (request.method === 'POST' && pathname === '/api/plugin-files') {
    authorizeWorkspaceAction(context, 'write');
    try {
      const url = new URL(request.url || '/', 'http://127.0.0.1');
      const fileName = url.searchParams.get('filename') || '';
      const mimeType = url.searchParams.get('mimeType') || request.headers['content-type']?.split(';')[0] || '';
      const raw = await readBinaryBody(request, 26 * 1024 * 1024);
      const record = await createUploadedPluginFile({
        workspaceId: context.workspaceId,
        fileName,
        mimeType,
        bytes: new Uint8Array(raw),
      });
      sendJson(response, 200, toArtifactMeta(record));
    } catch (error) {
      handleError(response, error, '上传文件失败');
    }
    return true;
  }

  const downloadMatch = /^\/api\/plugin-files\/([^/]+)\/(download|raw)$/u.exec(pathname);
  if (downloadMatch && request.method === 'GET') {
    authorizeWorkspaceAction(context, 'read');
    try {
      const record = await requireOwnedPluginFile(context, downloadMatch[1]!);
      const bytes = await readPluginFileBytes(record);
      writeFileResponse(response, bytes, record.mimeType, record.fileName, downloadMatch[2] === 'raw');
    } catch (error) {
      handleError(response, error, '下载文件失败');
    }
    return true;
  }

  const officeInfoMatch = /^\/api\/plugin-files\/([^/]+)\/office-preview$/u.exec(pathname);
  if (officeInfoMatch && request.method === 'GET') {
    authorizeWorkspaceAction(context, 'read');
    try {
      const record = await requireOwnedPluginFile(context, officeInfoMatch[1]!);
      const info = await renderOfficeFilePages(record);
      sendJson(response, 200, info);
    } catch (error) {
      sendJson(response, 200, { available: false, pageCount: 0, reason: error instanceof Error ? error.message : '预览转换失败' });
    }
    return true;
  }

  const officePageMatch = /^\/api\/plugin-files\/([^/]+)\/office-preview\/page$/u.exec(pathname);
  if (officePageMatch && request.method === 'GET') {
    authorizeWorkspaceAction(context, 'read');
    try {
      const url = new URL(request.url || '/', 'http://127.0.0.1');
      const n = Math.max(1, Math.floor(Number(url.searchParams.get('n') || '1')));
      const record = await requireOwnedPluginFile(context, officePageMatch[1]!);
      const bytes = await readOfficeRenderedPage(record, n);
      response.writeHead(200, {
        'Content-Type': 'image/png',
        'Content-Length': String(bytes.byteLength),
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      });
      response.end(Buffer.from(bytes));
    } catch (error) {
      sendJson(response, 404, { error: error instanceof Error ? error.message : '读取页面图片失败' });
    }
    return true;
  }

  const officePageTextMatch = /^\/api\/plugin-files\/([^/]+)\/office-preview\/page-text$/u.exec(pathname);
  if (officePageTextMatch && request.method === 'GET') {
    authorizeWorkspaceAction(context, 'read');
    try {
      const url = new URL(request.url || '/', 'http://127.0.0.1');
      const n = Math.max(1, Math.floor(Number(url.searchParams.get('n') || '1')));
      const record = await requireOwnedPluginFile(context, officePageTextMatch[1]!);
      const text = await readOfficeRenderedPageText(record, n);
      sendJson(response, 200, { page: n, text });
    } catch (error) {
      sendJson(response, 200, { page: 0, text: '', error: error instanceof Error ? error.message : '提取失败' });
    }
    return true;
  }

  const previewMatch = /^\/api\/plugin-files\/([^/]+)\/preview$/u.exec(pathname);
  if (previewMatch && request.method === 'GET') {
    authorizeWorkspaceAction(context, 'read');
    try {
      const record = await requireOwnedPluginFile(context, previewMatch[1]!);
      const preview = await readPluginFilePreview(record);
      sendJson(response, 200, preview);
    } catch (error) {
      handleError(response, error, '生成预览失败');
    }
    return true;
  }

  const saveMatch = /^\/api\/plugin-files\/([^/]+)\/save-to-kb$/u.exec(pathname);
  if (saveMatch && request.method === 'POST') {
    authorizeWorkspaceAction(context, 'write');
    try {
      const body = objectBody(await readBody(request));
      const kbId = stringValue(body.knowledgeBaseId, '');
      const targetDocId = typeof body.targetDocumentId === 'string' && body.targetDocumentId ? body.targetDocumentId : undefined;
      const result = await savePluginFileToKnowledgeBase(context, saveMatch[1]!, kbId, targetDocId);
      sendJson(response, 202, result);
    } catch (error) {
      handleError(response, error, '存入知识库失败');
    }
    return true;
  }

  const markMatch = /^\/api\/plugin-files\/([^/]+)\/mark-saved$/u.exec(pathname);
  if (markMatch && request.method === 'POST') {
    authorizeWorkspaceAction(context, 'write');
    try {
      const body = objectBody(await readBody(request));
      const documentId = stringValue(body.documentId, '');
      if (!documentId) throw new HttpInputError('缺少知识库文档 ID', 400);
      const artifact = await markPluginFileSaved(context, markMatch[1]!, documentId);
      sendJson(response, 200, { artifact });
    } catch (error) {
      handleError(response, error, '更新入库状态失败');
    }
    return true;
  }

  return false;
}
