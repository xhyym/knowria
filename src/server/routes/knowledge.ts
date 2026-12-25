import type { IncomingMessage, ServerResponse } from 'node:http';
import mammoth from 'mammoth';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { isSupportedDocumentMimeType, MAX_DOCUMENT_UPLOAD_BYTES } from '../../shared/document-types.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { DuplicateDocumentConflict, IngestDocumentRequest, KnowledgeBasePermission, KnowledgeDocumentCategory, KnowledgeDocumentFilters, RetrieveRequest } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { clearKnowledgeBaseMemberPermission, createKnowledgeBaseFromInput, listKnowledgeBaseMemberPermissions, listKnowledgeBaseSummaries, removeKnowledgeBase, setKnowledgeBaseMemberPermission, updateKnowledgeBaseFromInput } from '../application/knowledge-base-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { addDocumentQuestionAnswerChunk, listDocumentChunks, listKnowledgeBaseDocumentsPage, moveDocumentToKnowledgeBase, moveDocumentsToKnowledgeBase, readDocumentForReader, removeDocument, removeDocuments, searchKnowledgeBaseDocumentContent, setDocumentChunkEnabled, shouldReindexAfterMovingDocuments, updateDocumentChunkContent, updateDocumentOrganization } from '../application/document-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import {
  generateDocumentMindMap,
  generateKnowledgeBaseMindMap,
  getDocumentMindMap,
  getKnowledgeBaseMindMap,
  listDocumentGalleryImages,
  listKnowledgeBaseDocumentMindMapStatuses,
  listKnowledgeBaseGalleryPage,
  readExtractedGalleryImage,
} from '../application/knowledge-enrichment-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { readDocumentSourceBytes } from '../storage/service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { extractXlsxPreview } from '../parsers/xlsx-parser.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { extractPptxPreview } from '../parsers/pptx-parser.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { exportKnowledgeBaseArchive } from '../application/knowledge-export-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { documentRepository, storageObjectRepository } from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { retrieveKnowledgeBase } from '../application/retrieval-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { ModelEndpointConfigurationError, testKnowledgeBaseModelEndpoint } from '../application/model-endpoint-test-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { assertDocumentImportTarget, cancelTask, enqueueDocumentImport, enqueueKnowledgeBaseReindex, enqueueLegacySourceMigration, readLegacySourceMigrationPreview, readMigrationEvents, readTask, readTasks, refreshUrlDocument, retryDocumentImport, retryTask, saveDocumentAsNote } from '../application/task-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { HttpInputError, objectBody, readBody, sendJson, stringValue } from '../http.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { checksumStagedUpload, deleteStagedUpload, stageUploadedFile, UploadStagingInputError } from '../application/upload-staging-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { assertDocumentAccess, assertKnowledgeBaseAccess, authorizeWorkspaceAction } from '../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { RequestContext } from '../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { createKnowledgeBaseShareLink, listKnowledgeBaseShareLinks, revokeKnowledgeBaseShareLink } from '../application/knowledge-base-sharing-service.ts';

function readDocumentFilters(url: URL): KnowledgeDocumentFilters {
  const categoryValue = url.searchParams.get('category');
  let category: KnowledgeDocumentCategory | undefined;
  if (categoryValue) {
    if (!['document', 'image', 'media', 'web_note'].includes(categoryValue)) throw new HttpInputError('资料类型筛选值无效', 400);
    category = categoryValue as KnowledgeDocumentCategory;
  }
  const folderPath = url.searchParams.get('folder')?.trim() ?? '';
  const tag = url.searchParams.get('tag')?.trim().toLocaleLowerCase() ?? '';
  if (folderPath.length > 500 || /[\u0000-\u001f\u007f]/u.test(folderPath)) throw new HttpInputError('文件夹筛选值无效或超过 500 个字符', 400);
  if (tag.length > 50 || /[\u0000-\u001f\u007f]/u.test(tag)) throw new HttpInputError('标签筛选值无效或超过 50 个字符', 400);
  return {
    ...(category ? { category } : {}),
    ...(folderPath ? { folderPath } : {}),
    ...(tag ? { tag } : {}),
  };
}

function makeDocumentCopyTitle(fileName: string, suffixNumber: number): string {
  const extensionIndex = fileName.lastIndexOf('.');
  const hasExtension = extensionIndex > 0;
  const baseName = hasExtension ? fileName.slice(0, extensionIndex) : fileName;
  const extension = hasExtension ? fileName.slice(extensionIndex) : '';
  const suffix = suffixNumber === 1 ? '（副本）' : `（副本 ${suffixNumber}）`;
  const availableBaseLength = Math.max(1, 200 - suffix.length - extension.length);
  return `${baseName.slice(0, availableBaseLength)}${suffix}${extension}`;
}

async function findAvailableDocumentCopyTitle(knowledgeBaseId: string, fileName: string): Promise<string> {
  for (let suffixNumber = 1; suffixNumber <= 10_000; suffixNumber += 1) {
    const candidate = makeDocumentCopyTitle(fileName, suffixNumber);
    if (!await documentRepository.findByKnowledgeBaseAndTitle(knowledgeBaseId, candidate)) return candidate;
  }
  throw new Error(`无法为副本生成唯一资料名称：${fileName}`);
}

function sendDuplicateConflict(response: ServerResponse, duplicate: { id: string; title: string }, reason: DuplicateDocumentConflict['reason']): void {
  const message = reason === 'same_name'
    ? `当前知识库已有同名资料「${duplicate.title}」`
    : `当前知识库已有相同内容「${duplicate.title}」`;
  const conflict: DuplicateDocumentConflict = {
    code: 'DUPLICATE_DOCUMENT',
    documentId: duplicate.id,
    documentTitle: duplicate.title,
    reason,
    message,
  };
  sendJson(response, 409, conflict);
}

/** 分发知识库、文档、检索和持久化任务接口。 */
export async function handleKnowledgeRoute(request: IncomingMessage, response: ServerResponse, pathname: string, context: RequestContext): Promise<boolean> {
  authorizeWorkspaceAction(context, 'read');
  if (request.method === 'GET' && pathname === '/api/knowledge-bases') { sendJson(response, 200, await listKnowledgeBaseSummaries(context)); return true; }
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
  const kbPermissionsMatch = /^\/api\/knowledge-bases\/([^/]+)\/permissions$/u.exec(pathname);
  if (kbPermissionsMatch && request.method === 'GET') {
    authorizeWorkspaceAction(context, 'manage-members');
    await assertKnowledgeBaseAccess(context, kbPermissionsMatch[1]!, 'read');
    sendJson(response, 200, await listKnowledgeBaseMemberPermissions(kbPermissionsMatch[1]!, context));
    return true;
  }
  const kbMemberPermissionMatch = /^\/api\/knowledge-bases\/([^/]+)\/permissions\/([^/]+)$/u.exec(pathname);
  if (kbMemberPermissionMatch && request.method === 'PUT') {
    authorizeWorkspaceAction(context, 'manage-members');
    await assertKnowledgeBaseAccess(context, kbMemberPermissionMatch[1]!, 'read');
    const body = objectBody(await readBody(request));
    const permission = stringValue(body.permission);
    if (!['viewer', 'editor', 'blocked'].includes(permission)) throw new HttpInputError('知识库权限必须是 viewer、editor 或 blocked', 400);
    sendJson(response, 200, await setKnowledgeBaseMemberPermission(
      kbMemberPermissionMatch[1]!,
      decodeURIComponent(kbMemberPermissionMatch[2]!),
      permission as KnowledgeBasePermission,
      context,
    ));
    return true;
  }
  if (kbMemberPermissionMatch && request.method === 'DELETE') {
    authorizeWorkspaceAction(context, 'manage-members');
    await assertKnowledgeBaseAccess(context, kbMemberPermissionMatch[1]!, 'read');
    const deleted = await clearKnowledgeBaseMemberPermission(
      kbMemberPermissionMatch[1]!,
      decodeURIComponent(kbMemberPermissionMatch[2]!),
      context,
    );
    sendJson(response, deleted ? 200 : 404, { deleted });
    return true;
  }
  const kbSharesMatch = /^\/api\/knowledge-bases\/([^/]+)\/shares$/u.exec(pathname);
  if (kbSharesMatch && request.method === 'GET') {
    await assertKnowledgeBaseAccess(context, kbSharesMatch[1]!, 'write');
    sendJson(response, 200, await listKnowledgeBaseShareLinks(kbSharesMatch[1]!, context));
    return true;
  }
  if (kbSharesMatch && request.method === 'POST') {
    await assertKnowledgeBaseAccess(context, kbSharesMatch[1]!, 'write');
    const body = objectBody(await readBody(request));
    const expiresInDays = body.expiresInDays === undefined ? 30 : body.expiresInDays;
    if (typeof expiresInDays !== 'number' || !Number.isInteger(expiresInDays) || expiresInDays < 0 || expiresInDays > 365) {
      throw new HttpInputError('分享链接有效期必须是 0 到 365 天之间的整数', 400);
    }
    sendJson(response, 201, await createKnowledgeBaseShareLink(kbSharesMatch[1]!, { expiresInDays }, context));
    return true;
  }
  const kbShareMatch = /^\/api\/knowledge-bases\/([^/]+)\/shares\/([^/]+)$/u.exec(pathname);
  if (kbShareMatch && request.method === 'DELETE') {
    await assertKnowledgeBaseAccess(context, kbShareMatch[1]!, 'write');
    const revoked = await revokeKnowledgeBaseShareLink(kbShareMatch[1]!, kbShareMatch[2]!, context);
    if (!revoked) sendJson(response, 404, { error: '分享链接不存在' });
    else sendJson(response, 200, { revoked });
    return true;
  }
  const knowledgeBaseExportMatch = /^\/api\/knowledge-bases\/([^/]+)\/export$/u.exec(pathname);
  if (knowledgeBaseExportMatch && request.method === 'GET') {
    const knowledgeBaseId = knowledgeBaseExportMatch[1]!;
    await assertKnowledgeBaseAccess(context, knowledgeBaseId, 'read');
    await exportKnowledgeBaseArchive(knowledgeBaseId, response);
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
      ...readDocumentFilters(url),
    }));
    return true;
  }
  const documentContentSearchMatch = /^\/api\/knowledge-bases\/([^/]+)\/documents\/content-search$/u.exec(pathname);
  if (documentContentSearchMatch && request.method === 'GET') {
    const knowledgeBaseId = documentContentSearchMatch[1]!;
    await assertKnowledgeBaseAccess(context, knowledgeBaseId);
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
    const query = url.searchParams.get('q') ?? '';
    if (query.length > 200 || /[\u0000-\u001f\u007f]/u.test(query)) throw new HttpInputError('正文搜索词无效或超过 200 个字符', 400);
    const readInteger = (key: string, fallback: number, minimum: number, maximum: number): number => {
      const value = url.searchParams.get(key);
      if (value === null) return fallback;
      if (!/^(0|[1-9]\d*)$/u.test(value)) throw new HttpInputError(`${key} 必须是非负整数`, 400);
      const parsed = Number(value);
      if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) throw new HttpInputError(`${key} 超出允许范围`, 400);
      return parsed;
    };
    sendJson(response, 200, await searchKnowledgeBaseDocumentContent(knowledgeBaseId, {
      query,
      offset: readInteger('offset', 0, 0, Number.MAX_SAFE_INTEGER),
      limit: readInteger('limit', 30, 1, 100),
      ...readDocumentFilters(url),
    }));
    return true;
  }
  const documentBatchDeleteMatch = /^\/api\/knowledge-bases\/([^/]+)\/documents\/batch-delete$/u.exec(pathname);
  if (documentBatchDeleteMatch && request.method === 'POST') {
    const knowledgeBaseId = documentBatchDeleteMatch[1]!;
    await assertKnowledgeBaseAccess(context, knowledgeBaseId, 'write');
    const body = objectBody(await readBody(request));
    if (!Array.isArray(body.ids) || body.ids.length < 1 || body.ids.length > 100
      || body.ids.some(id => typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(id))) {
      throw new HttpInputError('批量删除需要提供 1 到 100 个有效文档标识', 400);
    }
    const documentIds = [...new Set(body.ids as string[])];
    const documents = await Promise.all(documentIds.map(id => documentRepository.findById(id)));
    if (documents.some(document => !document || document.knowledgeBaseId !== knowledgeBaseId)) {
      sendJson(response, 404, { error: '部分资料不存在或不属于当前知识库' });
      return true;
    }
    sendJson(response, 200, await removeDocuments(documentIds));
    return true;
  }
  const documentBatchMoveMatch = /^\/api\/knowledge-bases\/([^/]+)\/documents\/batch-move$/u.exec(pathname);
  if (documentBatchMoveMatch && request.method === 'POST') {
    const sourceKnowledgeBaseId = documentBatchMoveMatch[1]!;
    await assertKnowledgeBaseAccess(context, sourceKnowledgeBaseId, 'write');
    const body = objectBody(await readBody(request));
    if (typeof body.targetKnowledgeBaseId !== 'string' || !body.targetKnowledgeBaseId.trim()) {
      throw new HttpInputError('目标知识库标识无效', 400);
    }
    const targetKnowledgeBaseId = body.targetKnowledgeBaseId.trim();
    if (targetKnowledgeBaseId === sourceKnowledgeBaseId) throw new HttpInputError('目标知识库不能是当前知识库', 400);
    await assertKnowledgeBaseAccess(context, targetKnowledgeBaseId, 'write');
    if (!Array.isArray(body.ids) || body.ids.length < 1 || body.ids.length > 100
      || body.ids.some(id => typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(id))) {
      throw new HttpInputError('批量移动需要提供 1 到 100 个有效文档标识', 400);
    }
    const documentIds = [...new Set(body.ids as string[])];
    const result = await moveDocumentsToKnowledgeBase(documentIds, sourceKnowledgeBaseId, targetKnowledgeBaseId);
    let reindexTask: Awaited<ReturnType<typeof enqueueKnowledgeBaseReindex>> | undefined;
    let reindexWarning: string | undefined;
    if (result.movedIds.length > 0 && await shouldReindexAfterMovingDocuments(sourceKnowledgeBaseId, targetKnowledgeBaseId, result.movedIds)) {
      try {
        reindexTask = await enqueueKnowledgeBaseReindex(targetKnowledgeBaseId, context);
      } catch (error) {
        reindexWarning = error instanceof Error ? error.message : '目标知识库索引任务未能排队';
      }
    }
    sendJson(response, 200, {
      ...result,
      ...(reindexTask ? { reindexTask } : {}),
      ...(reindexWarning ? { reindexWarning } : {}),
    });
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
    const encodedFolderPath = request.headers['x-folder-path'];
    let folderPath: string | undefined;
    if (encodedFolderPath !== undefined) {
      if (typeof encodedFolderPath !== 'string') throw new HttpInputError('文件夹路径请求头格式无效', 400);
      let decodedFolderPath: string;
      try { decodedFolderPath = decodeURIComponent(encodedFolderPath); } catch (error) { throw new HttpInputError('文件夹路径编码无效', 400, { cause: error }); }
      const normalizedFolderPath = decodedFolderPath.replaceAll('\\', '/');
      if (normalizedFolderPath.startsWith('/') || /^[a-z]:/iu.test(normalizedFolderPath)) throw new HttpInputError('导入文件夹路径必须是相对路径', 400);
      const segments = normalizedFolderPath.split('/').filter(Boolean);
      if (segments.some(segment => segment === '.' || segment === '..' || /[\u0000-\u001f\u007f]/u.test(segment))) {
        throw new HttpInputError('导入文件夹路径包含无效片段', 400);
      }
      const safeFolderPath = segments.join('/');
      if (safeFolderPath.length > 500) throw new HttpInputError('导入文件夹路径不能超过 500 个字符', 400);
      if (safeFolderPath) folderPath = safeFolderPath;
    }
    const duplicateActionHeader = request.headers['x-duplicate-action'];
    if (duplicateActionHeader !== undefined && duplicateActionHeader !== 'replace' && duplicateActionHeader !== 'copy') {
      throw new HttpInputError('重复资料处理方式无效', 400);
    }
    const duplicateAction = duplicateActionHeader as 'replace' | 'copy' | undefined;
    const duplicateDocumentId = request.headers['x-duplicate-document-id'];
    if (duplicateDocumentId !== undefined && (typeof duplicateDocumentId !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(duplicateDocumentId))) {
      throw new HttpInputError('重复资料目标标识无效', 400);
    }
    if (duplicateAction === 'replace' && typeof duplicateDocumentId !== 'string') {
      throw new HttpInputError('覆盖更新缺少目标资料标识', 400);
    }
    let staged: { id: string; sizeBytes: number };
    try { staged = await stageUploadedFile(request); }
    catch (error) {
      if (error instanceof UploadStagingInputError) throw new HttpInputError(error.message, error.statusCode, { cause: error });
      throw error;
    }
    try {
      const checksum = await checksumStagedUpload(staged.id);
      const sameNameDocument = await documentRepository.findByKnowledgeBaseAndTitle(knowledgeBaseId, fileName);
      const duplicateObject = await storageObjectRepository.findByChecksum(knowledgeBaseId, checksum);
      const sameContentDocument = duplicateObject ? await documentRepository.findById(duplicateObject.documentId) : undefined;
      const duplicateDocument = sameNameDocument ?? sameContentDocument;
      const duplicateReason: DuplicateDocumentConflict['reason'] = sameNameDocument ? 'same_name' : 'same_content';
      if (duplicateDocument) {
        if (duplicateAction === 'replace' && duplicateDocumentId !== duplicateDocument.id) {
          await deleteStagedUpload(staged.id);
          sendDuplicateConflict(response, duplicateDocument, duplicateReason);
          return true;
        }
        if (!duplicateAction) {
          await deleteStagedUpload(staged.id);
          sendDuplicateConflict(response, duplicateDocument, duplicateReason);
          return true;
        }
        const title = duplicateAction === 'replace'
          ? fileName
          : await findAvailableDocumentCopyTitle(knowledgeBaseId, fileName);
        const task = await enqueueDocumentImport({
          knowledgeBaseId,
          title: duplicateAction === 'replace' ? duplicateDocument.title : title,
          fileName,
          expectedChecksum: checksum,
          ...(folderPath ? { folderPath } : {}),
          stagingFileId: staged.id,
          sourceType: 'file',
          mimeType: contentType,
          ...(duplicateAction === 'replace'
            ? { documentId: duplicateDocument.id, replaceExisting: true }
            : {}),
        }, context);
        sendJson(response, 202, { ...task, upload: { fileName, sizeBytes: staged.sizeBytes } });
        return true;
      }
      if (duplicateAction === 'replace' && duplicateDocumentId) {
        await deleteStagedUpload(staged.id);
        sendJson(response, 404, { error: '重复资料已变化，请刷新资料列表后重试', code: 'DUPLICATE_TARGET_CHANGED' });
        return true;
      }
      const task = await enqueueDocumentImport({ knowledgeBaseId, title: fileName, fileName, expectedChecksum: checksum, ...(folderPath ? { folderPath } : {}), stagingFileId: staged.id, sourceType: 'file', mimeType: contentType }, context);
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
  if (reindexMatch && request.method === 'POST') {
    await assertKnowledgeBaseAccess(context, reindexMatch[1]!, 'write');
    const body = await readBody(request).catch(() => ({}));
    const mode = body && typeof body === 'object' && (body as { mode?: unknown }).mode === 'embed-missing' ? 'embed-missing' : 'full';
    const docIds = body && typeof body === 'object' && Array.isArray((body as { documentIds?: unknown }).documentIds)
      ? ((body as { documentIds: unknown[] }).documentIds.filter((v): v is string => typeof v === 'string'))
      : undefined;
    sendJson(response, 202, await enqueueKnowledgeBaseReindex(reindexMatch[1]!, context, mode === 'embed-missing' || docIds?.length ? { embedMissingOnly: mode === 'embed-missing', ...(docIds?.length ? { documentIds: docIds } : {}) } : undefined));
    return true;
  }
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
  const documentContentMatch = /^\/api\/documents\/([^/]+)\/content$/u.exec(pathname);
  if (documentContentMatch && request.method === 'GET') {
    await assertDocumentAccess(context, documentContentMatch[1]!);
    const result = await readDocumentForReader(documentContentMatch[1]!);
    if (!result) sendJson(response, 404, { error: '文档不存在' });
    else sendJson(response, 200, result);
    return true;
  }
  const documentOrganizationMatch = /^\/api\/documents\/([^/]+)\/organization$/u.exec(pathname);
  if (documentOrganizationMatch && request.method === 'PATCH') {
    await assertDocumentAccess(context, documentOrganizationMatch[1]!, 'write');
    const body = objectBody(await readBody(request));
    if (body.folderPath !== undefined && typeof body.folderPath !== 'string') throw new HttpInputError('文件夹路径格式无效', 400);
    if (body.tags !== undefined && (!Array.isArray(body.tags) || body.tags.some(tag => typeof tag !== 'string'))) throw new HttpInputError('标签格式无效', 400);
    const updated = await updateDocumentOrganization(documentOrganizationMatch[1]!, {
      ...(typeof body.folderPath === 'string' ? { folderPath: body.folderPath } : {}),
      ...(Array.isArray(body.tags) ? { tags: body.tags as string[] } : {}),
    });
    if (!updated) sendJson(response, 404, { error: '文档不存在' });
    else sendJson(response, 200, updated);
    return true;
  }
  const documentMoveMatch = /^\/api\/documents\/([^/]+)\/move$/u.exec(pathname);
  if (documentMoveMatch && request.method === 'POST') {
    await assertDocumentAccess(context, documentMoveMatch[1]!, 'write');
    const body = objectBody(await readBody(request));
    if (typeof body.targetKnowledgeBaseId !== 'string' || !body.targetKnowledgeBaseId.trim()) throw new HttpInputError('目标知识库标识无效', 400);
    await assertKnowledgeBaseAccess(context, body.targetKnowledgeBaseId, 'write');
    const sourceDocument = await documentRepository.findById(documentMoveMatch[1]!);
    const sourceKnowledgeBaseId = sourceDocument?.knowledgeBaseId;
    if (sourceKnowledgeBaseId === body.targetKnowledgeBaseId) throw new HttpInputError('目标知识库不能是当前知识库', 400);
    const targetDuplicate = sourceDocument
      ? await documentRepository.findByKnowledgeBaseAndTitle(body.targetKnowledgeBaseId, sourceDocument.title)
      : undefined;
    if (targetDuplicate) {
      sendJson(response, 409, { error: `目标知识库已有同名资料「${targetDuplicate.title}」` });
      return true;
    }
    const moved = await moveDocumentToKnowledgeBase(documentMoveMatch[1]!, body.targetKnowledgeBaseId, sourceKnowledgeBaseId);
    if (!moved) sendJson(response, 409, { error: '文档不存在，或目标知识库不属于当前工作区' });
    else {
      let reindexTask: Awaited<ReturnType<typeof enqueueKnowledgeBaseReindex>> | undefined;
      let reindexWarning: string | undefined;
      if (sourceKnowledgeBaseId && await shouldReindexAfterMovingDocuments(sourceKnowledgeBaseId, body.targetKnowledgeBaseId, [moved.id])) {
        try {
          reindexTask = await enqueueKnowledgeBaseReindex(body.targetKnowledgeBaseId, context);
        } catch (error) {
          reindexWarning = error instanceof Error ? error.message : '目标知识库索引任务未能排队';
        }
      }
      sendJson(response, 200, {
        document: moved,
        ...(reindexTask ? { reindexTask } : {}),
        ...(reindexWarning ? { reindexWarning } : {}),
      });
    }
    return true;
  }
  const saveAsNoteMatch = /^\/api\/documents\/([^/]+)\/save-as-note$/u.exec(pathname);
  if (saveAsNoteMatch && request.method === 'POST') {
    await assertDocumentAccess(context, saveAsNoteMatch[1]!, 'read');
    const note = await saveDocumentAsNote(saveAsNoteMatch[1]!, context);
    sendJson(response, 201, note);
    return true;
  }
  const documentRetryMatch = /^\/api\/documents\/([^/]+)\/retry$/u.exec(pathname);
  if (documentRetryMatch && request.method === 'POST') {
    await assertDocumentAccess(context, documentRetryMatch[1]!, 'write');
    const result = await retryDocumentImport(documentRetryMatch[1]!, context);
    if (!result.task) sendJson(response, 409, { error: result.blockedReason ?? '文档当前无法重试' });
    else sendJson(response, 202, result.task);
    return true;
  }
  const documentRefreshMatch = /^\/api\/documents\/([^/]+)\/refresh$/u.exec(pathname);
  if (documentRefreshMatch && request.method === 'POST') {
    const documentId = documentRefreshMatch[1]!;
    await assertDocumentAccess(context, documentId, 'write');
    const document = await documentRepository.findById(documentId);
    if (!document) {
      sendJson(response, 404, { error: '文档不存在' });
      return true;
    }
    if (document.sourceType !== 'url' || !document.sourceUrl) {
      sendJson(response, 409, { error: '这份资料没有可用的原始网页地址，无法重新抓取' });
      return true;
    }
    const task = await refreshUrlDocument(documentId, context);
    if (!task) sendJson(response, 404, { error: '文档不存在或不属于当前工作区' });
    else sendJson(response, 202, task);
    return true;
  }
  const documentChunkEditMatch = /^\/api\/documents\/([^/]+)\/chunks\/([^/]+)$/u.exec(pathname);
  if (documentChunkEditMatch && request.method === 'PATCH') {
    const documentId = documentChunkEditMatch[1]!;
    const chunkId = documentChunkEditMatch[2]!;
    await assertDocumentAccess(context, documentId, 'write');
    const body = objectBody(await readBody(request));
    if (typeof body.content === 'string' && typeof body.enabled === 'boolean') throw new HttpInputError('一次只能编辑切片正文或切换启用状态', 400);
    if (typeof body.content === 'string') {
      const content = body.content.trim();
      if (!content || content.length > 20_000 || /[\u0000\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(content)) {
        throw new HttpInputError('切片内容不能为空、不能超过 20000 个字符或包含控制字符', 400);
      }
      const chunks = await updateDocumentChunkContent(documentId, chunkId, content);
      if (!chunks) sendJson(response, 404, { error: '切片不存在或不属于该资料' });
      else sendJson(response, 200, chunks);
      return true;
    }
    if (typeof body.enabled === 'boolean') {
      const chunk = await setDocumentChunkEnabled(documentId, chunkId, body.enabled);
      if (!chunk) sendJson(response, 404, { error: '切片不存在或不属于该资料' });
      else sendJson(response, 200, chunk);
      return true;
    }
    throw new HttpInputError('需要提供切片正文或启用状态', 400);
  }
  const documentChunkCreateMatch = /^\/api\/documents\/([^/]+)\/chunks$/u.exec(pathname);
  if (documentChunkCreateMatch && request.method === 'POST') {
    const documentId = documentChunkCreateMatch[1]!;
    await assertDocumentAccess(context, documentId, 'write');
    const body = objectBody(await readBody(request));
    if (typeof body.question !== 'string' || typeof body.answer !== 'string') throw new HttpInputError('问答切片必须同时提供问题与答案', 400);
    const question = body.question.trim();
    const answer = body.answer.trim();
    if (!question || question.length > 2_000 || /[\u0000-\u001f\u007f]/u.test(question)) throw new HttpInputError('问题不能为空、不能超过 2000 个字符或包含控制字符', 400);
    if (!answer || answer.length > 16_000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(answer)) throw new HttpInputError('答案不能为空、不能超过 16000 个字符或包含控制字符', 400);
    sendJson(response, 201, await addDocumentQuestionAnswerChunk(documentId, { question, answer }));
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
  const documentImagesMatch = /^\/api\/documents\/([^/]+)\/images$/u.exec(pathname);
  if (documentImagesMatch && request.method === 'GET') {
    await assertDocumentAccess(context, documentImagesMatch[1]!);
    const images = await listDocumentGalleryImages(documentImagesMatch[1]!);
    sendJson(response, 200, { images });
    return true;
  }
  const docxPreviewMatch = /^\/api\/documents\/([^/]+)\/docx-preview$/u.exec(pathname);
  if (docxPreviewMatch && request.method === 'GET') {
    await assertDocumentAccess(context, docxPreviewMatch[1]!);
    const source = await readDocumentSourceBytes(docxPreviewMatch[1]!, { includeLegacyContent: false });
    if (!source) { sendJson(response, 404, { error: '原始 Word 文件不存在' }); return true; }
    try {
      const converted = await mammoth.convertToHtml({ buffer: Buffer.from(source.bytes) });
      const sanitizedHtml = converted.value
        .replace(/<(script|iframe|object|embed|style|link|meta|base)\b[^>]*>[\s\S]*?<\/\1>/giu, '')
        .replace(/<(script|iframe|object|embed|style|link|meta|base)\b[^>]*\/?>/giu, '')
        .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/giu, '')
        .replace(/(href|src)\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*')/giu, '$1="#"');
      sendJson(response, 200, { html: sanitizedHtml });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Word 预览转换失败';
      sendJson(response, 422, { error: `Word 原件预览转换失败：${message}` });
    }
    return true;
  }
  const xlsxPreviewMatch = /^\/api\/documents\/([^/]+)\/xlsx-preview$/u.exec(pathname);
  if (xlsxPreviewMatch && request.method === 'GET') {
    await assertDocumentAccess(context, xlsxPreviewMatch[1]!);
    const source = await readDocumentSourceBytes(xlsxPreviewMatch[1]!, { includeLegacyContent: false });
    if (!source) { sendJson(response, 404, { error: '原始 Excel 文件不存在' }); return true; }
    try {
      const preview = await extractXlsxPreview(source.bytes);
      sendJson(response, 200, preview);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Excel 预览解析失败';
      sendJson(response, 422, { error: `Excel 预览解析失败：${message}` });
    }
    return true;
  }
  const pptxPreviewMatch = /^\/api\/documents\/([^/]+)\/pptx-preview$/u.exec(pathname);
  if (pptxPreviewMatch && request.method === 'GET') {
    await assertDocumentAccess(context, pptxPreviewMatch[1]!);
    const source = await readDocumentSourceBytes(pptxPreviewMatch[1]!, { includeLegacyContent: false });
    if (!source) { sendJson(response, 404, { error: '原始 PPT 文件不存在' }); return true; }
    try {
      const preview = await extractPptxPreview(source.bytes);
      sendJson(response, 200, preview);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'PPT 预览解析失败';
      sendJson(response, 422, { error: `PPT 预览解析失败：${message}` });
    }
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
