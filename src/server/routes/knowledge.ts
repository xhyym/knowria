import type { IncomingMessage, ServerResponse } from 'node:http';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { isSupportedDocumentMimeType, MAX_DOCUMENT_UPLOAD_BYTES } from '../../shared/document-types.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { IngestDocumentRequest, RetrieveRequest } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { createKnowledgeBaseFromInput, listKnowledgeBaseSummaries, removeKnowledgeBase, updateKnowledgeBaseFromInput } from '../application/knowledge-base-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { listDocumentChunks, listKnowledgeBaseDocumentsPage, removeDocument } from '../application/document-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import {
  generateDocumentMindMap,
  generateKnowledgeBaseMindMap,
  getDocumentMindMap,
  getKnowledgeBaseMindMap,
  listKnowledgeBaseDocumentMindMapStatuses,
  listKnowledgeBaseGalleryPage,
  readExtractedGalleryImage,
} from '../application/knowledge-enrichment-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { readDocumentSourceBytes } from '../storage/service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { documentRepository } from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { retrieveKnowledgeBase } from '../application/retrieval-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { ModelEndpointConfigurationError, testKnowledgeBaseModelEndpoint } from '../application/model-endpoint-test-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { assertDocumentImportTarget, cancelTask, enqueueDocumentImport, enqueueKnowledgeBaseReindex, enqueueLegacySourceMigration, readLegacySourceMigrationPreview, readMigrationEvents, readTask, readTasks, retryTask } from '../application/task-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { HttpInputError, objectBody, readBody, sendJson, stringValue } from '../http.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { deleteStagedUpload, stageUploadedFile, UploadStagingInputError } from '../application/upload-staging-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { assertDocumentAccess, assertKnowledgeBaseAccess, authorizeWorkspaceAction } from '../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { RequestContext } from '../application/access-control-service.ts';

/** 分发知识库、文档、检索和持久化任务接口。 */
export async function handleKnowledgeRoute(request: IncomingMessage, response: ServerResponse, pathname: string, context: RequestContext): Promise<boolean> {
  authorizeWorkspaceAction(context, 'read');
  if (request.method === 'GET' && pathname === '/api/knowledge-bases') { sendJson(response, 200, await listKnowledgeBaseSummaries(context.workspaceId)); return true; }
  if (request.method === 'POST' && pathname === '/api/knowledge-bases') { authorizeWorkspaceAction(context, 'write'); sendJson(response, 201, await createKnowledgeBaseFromInput(await readBody(request), context)); return true; }
  const kbMatch = /^\/api\/knowledge-bases\/([^/]+)$/u.exec(pathname);
  if (kbMatch && request.method === 'PATCH') {
    await assertKnowledgeBaseAccess(context, kbMatch[1]!, 'write');
    const updated = await updateKnowledgeBaseFromInput(kbMatch[1]!, await readBody(request), context);
    if (!updated) sendJson(response, 404, { error: '知识库不存在' });
    else sendJson(response, 200, updated);
    return true;
  }
  if (kbMatch && request.method === 'DELETE') {
    await assertKnowledgeBaseAccess(context, kbMatch[1]!, 'manage-workspace');
    const result = await removeKnowledgeBase(kbMatch[1]!, context);
    if (!result.deleted) sendJson(response, 404, { error: '知识库不存在' });
    else sendJson(response, 200, { ok: true, cleanupPending: result.cleanupPending });
    return true;
  }
  const modelTestMatch = /^\/api\/knowledge-bases\/([^/]+)\/model-config\/test$/u.exec(pathname);
  if (modelTestMatch && request.method === 'POST') {
    const knowledgeBaseId = modelTestMatch[1]!;
    await assertKnowledgeBaseAccess(context, knowledgeBaseId, 'write');
    try {
      const result = await testKnowledgeBaseModelEndpoint({
        knowledgeBaseId,
        workspaceId: context.workspaceId,
        endpoint: await readBody(request),
      });
      sendJson(response, 200, result);
    } catch (error) {
      if (error instanceof ModelEndpointConfigurationError) throw new HttpInputError(error.message, 400, { cause: error });
      throw error;
    }
    return true;
  }
  const documentsMatch = /^\/api\/knowledge-bases\/([^/]+)\/documents$/u.exec(pathname);
  if (documentsMatch && request.method === 'GET') {
    await assertKnowledgeBaseAccess(context, documentsMatch[1]!);
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
    const readInteger = (key: string, fallback: number, minimum: number, maximum: number): number => {
      const value = url.searchParams.get(key);
      if (value === null) return fallback;
      if (!/^(0|[1-9]\d*)$/u.test(value)) throw new HttpInputError(`${key} 必须是非负整数`, 400);
      const parsed = Number(value);
      if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) throw new HttpInputError(`${key} 超出允许范围`, 400);
      return parsed;
    };
    const query = url.searchParams.get('q') ?? '';
    if (query.length > 200 || /[\u0000-\u001f\u007f]/u.test(query)) throw new HttpInputError('资料搜索词无效或超过 200 个字符', 400);
    sendJson(response, 200, await listKnowledgeBaseDocumentsPage(documentsMatch[1]!, {
      offset: readInteger('offset', 0, 0, Number.MAX_SAFE_INTEGER),
      limit: readInteger('limit', 30, 1, 100),
      query,
    }));
    return true;
  }
  const uploadMatch = /^\/api\/knowledge-bases\/([^/]+)\/documents\/upload$/u.exec(pathname);
  if (uploadMatch && request.method === 'POST') {
    const knowledgeBaseId = uploadMatch[1]!;
    await assertKnowledgeBaseAccess(context, knowledgeBaseId, 'write');
    await assertDocumentImportTarget(knowledgeBaseId, context);
    const contentLengthHeader = request.headers['content-length'];
    if (contentLengthHeader !== undefined) {
      const contentLength = Number(contentLengthHeader);
      if (!Number.isSafeInteger(contentLength) || contentLength < 0) throw new HttpInputError('Content-Length 请求头无效', 400);
      if (contentLength > MAX_DOCUMENT_UPLOAD_BYTES) throw new HttpInputError('文件超过 25 MiB 限制', 413);
    }
    const contentType = (request.headers['content-type'] ?? '').split(';', 1)[0]?.trim().toLowerCase() ?? '';
    if (!contentType) throw new HttpInputError('上传文件缺少 Content-Type', 400);
    const encodedFileName = request.headers['x-file-name'];
    if (typeof encodedFileName !== 'string' || !encodedFileName.trim()) throw new HttpInputError('上传文件缺少 X-File-Name 请求头', 400);
    let fileName: string;
    try { fileName = decodeURIComponent(encodedFileName); } catch (error) { throw new HttpInputError('文件名编码无效', 400, { cause: error }); }
    fileName = fileName.replaceAll('\\', '/').split('/').at(-1)?.trim() ?? '';
    if (!fileName || fileName.length > 200 || /[\u0000-\u001f\u007f]/u.test(fileName)) throw new HttpInputError('文件名无效或超过 200 个字符', 400);
    if (!isSupportedDocumentMimeType(fileName, contentType)) throw new HttpInputError(`文件扩展名与 Content-Type 不匹配：${fileName}（${contentType}）`, 400);
    let staged: { id: string; sizeBytes: number };
    try { staged = await stageUploadedFile(request); }
    catch (error) {
      if (error instanceof UploadStagingInputError) throw new HttpInputError(error.message, error.statusCode, { cause: error });
      throw error;
    }
    try {
      const task = await enqueueDocumentImport({ knowledgeBaseId, title: fileName, fileName, stagingFileId: staged.id, sourceType: 'file', mimeType: contentType }, context);
      sendJson(response, 202, { ...task, upload: { fileName, sizeBytes: staged.sizeBytes } });
    } catch (error) {
      await deleteStagedUpload(staged.id);
      throw error;
    }
    return true;
  }
  if (documentsMatch && request.method === 'POST') {
    await assertKnowledgeBaseAccess(context, documentsMatch[1]!, 'write');
    const body = objectBody(await readBody(request)) as unknown as IngestDocumentRequest;
    const kbId = documentsMatch[1]!;
    if (body.url !== undefined && typeof body.url !== 'string') throw new Error('网址格式无效');
    const content = stringValue(body.content);
    const title = stringValue(body.title, '未命名文档');
    const sourceType = body.url ? 'url' : body.sourceType ?? 'text';
    const mimeType = stringValue(body.mimeType, 'text/plain');
    sendJson(response, 202, await enqueueDocumentImport({ knowledgeBaseId: kbId, title, ...(body.url ? { url: body.url } : { content }), sourceType: String(sourceType), mimeType }, context));
    return true;
  }
  const galleryMatch = /^\/api\/knowledge-bases\/([^/]+)\/gallery$/u.exec(pathname);
  if (galleryMatch && request.method === 'GET') {
    await assertKnowledgeBaseAccess(context, galleryMatch[1]!);
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
    const offsetParam = url.searchParams.get('offset');
    const limitParam = url.searchParams.get('limit');
    const offset = offsetParam !== null ? Number.parseInt(offsetParam, 10) : 0;
    const limit = limitParam !== null ? Number.parseInt(limitParam, 10) : 24;
    sendJson(
      response,
      200,
      await listKnowledgeBaseGalleryPage(galleryMatch[1]!, {
        offset: Number.isFinite(offset) ? offset : 0,
        limit: Number.isFinite(limit) ? limit : 24,
      }),
    );
    return true;
  }
  const gallerySourceMatch = /^\/api\/gallery-images\/([^/]+)\/source$/u.exec(pathname);
  if (gallerySourceMatch && request.method === 'GET') {
    const found = await readExtractedGalleryImage(gallerySourceMatch[1]!);
    if (!found) { sendJson(response, 404, { error: '画廊图片不存在' }); return true; }
    await assertKnowledgeBaseAccess(context, found.record.knowledgeBaseId);
    response.writeHead(200, {
      'Content-Type': found.record.mimeType,
      'Content-Length': found.bytes.byteLength,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=3600',
    });
    response.end(Buffer.from(found.bytes));
    return true;
  }
  const mindMapMatch = /^\/api\/knowledge-bases\/([^/]+)\/mindmap$/u.exec(pathname);
  if (mindMapMatch && request.method === 'GET') {
    await assertKnowledgeBaseAccess(context, mindMapMatch[1]!);
    sendJson(response, 200, { mindMap: await getKnowledgeBaseMindMap(mindMapMatch[1]!) });
    return true;
  }
  const mindMapGenerateMatch = /^\/api\/knowledge-bases\/([^/]+)\/mindmap\/generate$/u.exec(pathname);
  if (mindMapGenerateMatch && request.method === 'POST') {
    await assertKnowledgeBaseAccess(context, mindMapGenerateMatch[1]!, 'write');
    const abortController = new AbortController();
    request.on('close', () => abortController.abort());
    const wantsStream = (request.headers.accept ?? '').includes('text/event-stream');
    if (wantsStream) {
      request.socket?.setNoDelay(true);
      response.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      response.flushHeaders();
      try {
        const mindMap = await generateKnowledgeBaseMindMap(mindMapGenerateMatch[1]!, {
          signal: abortController.signal,
          onProgress: (progress) => {
            if (!response.writableEnded) {
              response.write(`data: ${JSON.stringify({ type: 'progress', progress })}\n\n`);
            }
          },
        });
        if (!response.writableEnded) {
          response.write(`data: ${JSON.stringify({ type: 'done', mindMap })}\n\n`);
        }
      } catch (error) {
        if (!response.writableEnded) {
          const message = error instanceof Error ? error.message : '生成整库导图失败';
          response.write(`data: ${JSON.stringify({ type: 'error', message })}\n\n`);
        }
      }
      response.end();
      return true;
    }
    const mindMap = await generateKnowledgeBaseMindMap(mindMapGenerateMatch[1]!, { signal: abortController.signal });
    sendJson(response, 200, { mindMap });
    return true;
  }
  const docMindMapStatusesMatch = /^\/api\/knowledge-bases\/([^/]+)\/document-mindmaps$/u.exec(pathname);
  if (docMindMapStatusesMatch && request.method === 'GET') {
    await assertKnowledgeBaseAccess(context, docMindMapStatusesMatch[1]!);
    sendJson(response, 200, await listKnowledgeBaseDocumentMindMapStatuses(docMindMapStatusesMatch[1]!));
    return true;
  }
  const reindexMatch = /^\/api\/knowledge-bases\/([^/]+)\/reindex$/u.exec(pathname);
  if (reindexMatch && request.method === 'POST') { await assertKnowledgeBaseAccess(context, reindexMatch[1]!, 'write'); sendJson(response, 202, await enqueueKnowledgeBaseReindex(reindexMatch[1]!, context)); return true; }
  if (request.method === 'POST') {
    const retrieveMatch = /^\/api\/knowledge-bases\/([^/]+)\/retrieve$/u.exec(pathname);
    if (retrieveMatch) {
      await assertKnowledgeBaseAccess(context, retrieveMatch[1]!);
      const body = objectBody(await readBody(request)) as unknown as RetrieveRequest;
      sendJson(response, 200, await retrieveKnowledgeBase(retrieveMatch[1]!, {
        query: stringValue(body.query),
        topK: typeof body.topK === 'number' ? body.topK : undefined,
        useReranker: typeof body.useReranker === 'boolean' ? body.useReranker : undefined,
        retrievalMode: body.retrievalMode,
      }));
      return true;
    }
  }
  if (request.method === 'GET' && pathname === '/api/tasks') { sendJson(response, 200, await readTasks(context)); return true; }
  if (request.method === 'GET' && pathname === '/api/migrations/legacy-sources') { authorizeWorkspaceAction(context, 'manage-instance'); sendJson(response, 200, await readLegacySourceMigrationPreview()); return true; }
  if (request.method === 'POST' && pathname === '/api/migrations/legacy-sources') {
    authorizeWorkspaceAction(context, 'manage-instance');
    const task = await enqueueLegacySourceMigration();
    if (!task) sendJson(response, 200, { count: 0, message: '没有待迁移的 SQLite 正文' });
    else sendJson(response, 202, task);
    return true;
  }
  const taskEventsMatch = /^\/api\/tasks\/([^/]+)\/migration-events$/u.exec(pathname);
  if (taskEventsMatch && request.method === 'GET') {
    const events = await readMigrationEvents(taskEventsMatch[1]!, context);
    if (!events) sendJson(response, 404, { error: '正文迁移任务不存在' });
    else sendJson(response, 200, events);
    return true;
  }
  const retryMatch = /^\/api\/tasks\/([^/]+)\/retry$/u.exec(pathname);
  if (retryMatch && request.method === 'POST') {
    const task = await retryTask(retryMatch[1]!, context);
    if (!task) sendJson(response, 409, { error: '任务不存在或当前状态不可重试' });
    else sendJson(response, 202, task);
    return true;
  }
  const taskMatch = /^\/api\/tasks\/([^/]+)$/u.exec(pathname);
  if (taskMatch && request.method === 'GET') {
    const task = await readTask(taskMatch[1]!, context);
    if (!task) sendJson(response, 404, { error: '后台任务不存在' });
    else sendJson(response, 200, task);
    return true;
  }
  if (taskMatch && request.method === 'DELETE') {
    const task = await cancelTask(taskMatch[1]!, context);
    if (!task) sendJson(response, 409, { error: '任务不存在或已结束' });
    else sendJson(response, 200, task);
    return true;
  }
  const documentMatch = /^\/api\/documents\/([^/]+)$/u.exec(pathname);
  if (documentMatch && request.method === 'DELETE') {
    await assertDocumentAccess(context, documentMatch[1]!, 'write');
    const result = await removeDocument(documentMatch[1]!);
    if (!result.deleted) sendJson(response, 404, { error: '文档不存在' });
    else sendJson(response, 200, { ok: true, cleanupPending: result.cleanupPending });
    return true;
  }
  const chunksMatch = /^\/api\/documents\/([^/]+)\/chunks$/u.exec(pathname);
  if (chunksMatch && request.method === 'GET') { await assertDocumentAccess(context, chunksMatch[1]!); sendJson(response, 200, await listDocumentChunks(chunksMatch[1]!)); return true; }
  const docMindMapMatch = /^\/api\/documents\/([^/]+)\/mindmap$/u.exec(pathname);
  if (docMindMapMatch && request.method === 'GET') {
    await assertDocumentAccess(context, docMindMapMatch[1]!);
    sendJson(response, 200, { mindMap: await getDocumentMindMap(docMindMapMatch[1]!) });
    return true;
  }
  const docMindMapGenerateMatch = /^\/api\/documents\/([^/]+)\/mindmap\/generate$/u.exec(pathname);
  if (docMindMapGenerateMatch && request.method === 'POST') {
    await assertDocumentAccess(context, docMindMapGenerateMatch[1]!, 'write');
    const abortController = new AbortController();
    request.on('close', () => abortController.abort());
    const wantsStream = (request.headers.accept ?? '').includes('text/event-stream');
    if (wantsStream) {
      request.socket?.setNoDelay(true);
      response.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      response.flushHeaders();
      try {
        const mindMap = await generateDocumentMindMap(docMindMapGenerateMatch[1]!, {
          signal: abortController.signal,
          onProgress: (progress) => {
            if (!response.writableEnded) {
              response.write(`data: ${JSON.stringify({ type: 'progress', progress })}\n\n`);
            }
          },
        });
        if (!response.writableEnded) {
          response.write(`data: ${JSON.stringify({ type: 'done', mindMap })}\n\n`);
        }
      } catch (error) {
        if (!response.writableEnded) {
          const message = error instanceof Error ? error.message : '生成文档导图失败';
          response.write(`data: ${JSON.stringify({ type: 'error', message })}\n\n`);
        }
      }
      response.end();
      return true;
    }
    const mindMap = await generateDocumentMindMap(docMindMapGenerateMatch[1]!, { signal: abortController.signal });
    sendJson(response, 200, { mindMap });
    return true;
  }
  const sourceMatch = /^\/api\/documents\/([^/]+)\/source$/u.exec(pathname);
  if (sourceMatch && request.method === 'GET') {
    await assertDocumentAccess(context, sourceMatch[1]!);
    const source = await readDocumentSourceBytes(sourceMatch[1]!, { includeLegacyContent: false });
    if (!source) { sendJson(response, 404, { error: '原始文件不存在' }); return true; }
    const document = await documentRepository.findById(sourceMatch[1]!);
    if (!document) { sendJson(response, 404, { error: '原始文件不存在' }); return true; }
    const safeFileName = document.title.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/gu, '_').trim().slice(0, 180) || 'knowria-document';
    response.writeHead(200, {
      'Content-Type': source.contentType,
      'Content-Length': source.sizeBytes,
      'Content-Disposition': `attachment; filename="download"; filename*=UTF-8''${encodeURIComponent(safeFileName)}`,
      'X-Content-Type-Options': 'nosniff',
      'ETag': `"${source.checksum}"`,
      'Cache-Control': 'private, no-store',
    });
    response.end(Buffer.from(source.bytes));
    return true;
  }
  return false;
}
