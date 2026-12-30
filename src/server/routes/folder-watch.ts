import type { IncomingMessage, ServerResponse } from 'node:http';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { assertKnowledgeBaseAccess, authorizeWorkspaceAction, type RequestContext } from '../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import {
  createFolderWatch,
  deleteFolderWatch,
  findFolderWatchById,
  listFolderWatches,
  reconcileFolderWatch,
  updateFolderWatch,
} from '../application/folder-watch-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { HttpInputError, objectBody, readBody, sendJson, stringValue } from '../http.ts';

/** 本地目录自动监听路由（操作本机文件系统需具备实例管理与知识库写权限）。 */
export async function handleFolderWatchRoute(
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  context: RequestContext,
): Promise<boolean> {
  if (pathname === '/api/folder-watches' && request.method === 'GET') {
    authorizeWorkspaceAction(context, 'read');
    sendJson(response, 200, await listFolderWatches(context.workspaceId));
    return true;
  }

  const kbWatchesMatch = /^\/api\/knowledge-bases\/([^/]+)\/folder-watches$/u.exec(pathname);
  if (kbWatchesMatch && request.method === 'GET') {
    const kbId = kbWatchesMatch[1]!;
    await assertKnowledgeBaseAccess(context, kbId, 'read');
    sendJson(response, 200, await listFolderWatches(context.workspaceId, kbId));
    return true;
  }

  if (kbWatchesMatch && request.method === 'POST') {
    const kbId = kbWatchesMatch[1]!;
    authorizeWorkspaceAction(context, 'manage-instance');
    await assertKnowledgeBaseAccess(context, kbId, 'write');
    const body = objectBody(await readBody(request));
    const folderPath = stringValue(body.folderPath);
    if (!folderPath) throw new HttpInputError('请提供要监听的本地目录路径', 400);
    if (body.recursive !== undefined && typeof body.recursive !== 'boolean') {
      throw new HttpInputError('recursive 必须是布尔值', 400);
    }
    if (body.syncDeletes !== undefined && typeof body.syncDeletes !== 'boolean') {
      throw new HttpInputError('syncDeletes 必须是布尔值', 400);
    }
    try {
      const binding = await createFolderWatch({
        workspaceId: context.workspaceId,
        knowledgeBaseId: kbId,
        folderPath,
        recursive: body.recursive !== false,
        syncDeletes: body.syncDeletes === true,
        createdBy: context.userId,
      });
      sendJson(response, 201, binding);
    } catch (error) {
      throw new HttpInputError(error instanceof Error ? error.message : '绑定本地目录失败', 400, { cause: error });
    }
    return true;
  }

  const watchSyncMatch = /^\/api\/folder-watches\/([^/]+)\/sync$/u.exec(pathname);
  if (watchSyncMatch && request.method === 'POST') {
    const watchId = decodeURIComponent(watchSyncMatch[1]!);
    authorizeWorkspaceAction(context, 'manage-instance');
    const existing = await findFolderWatchById(watchId);
    if (!existing || existing.workspaceId !== context.workspaceId) {
      sendJson(response, 404, { error: '目录监听配置不存在' });
      return true;
    }
    await assertKnowledgeBaseAccess(context, existing.knowledgeBaseId, 'write');
    const summary = await reconcileFolderWatch(watchId);
    sendJson(response, 200, summary);
    return true;
  }

  const watchItemMatch = /^\/api\/folder-watches\/([^/]+)$/u.exec(pathname);
  if (watchItemMatch && request.method === 'PATCH') {
    const watchId = decodeURIComponent(watchItemMatch[1]!);
    authorizeWorkspaceAction(context, 'manage-instance');
    const existing = await findFolderWatchById(watchId);
    if (!existing || existing.workspaceId !== context.workspaceId) {
      sendJson(response, 404, { error: '目录监听配置不存在' });
      return true;
    }
    await assertKnowledgeBaseAccess(context, existing.knowledgeBaseId, 'write');
    const body = objectBody(await readBody(request));
    if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
      throw new HttpInputError('enabled 必须是布尔值', 400);
    }
    if (body.recursive !== undefined && typeof body.recursive !== 'boolean') {
      throw new HttpInputError('recursive 必须是布尔值', 400);
    }
    if (body.syncDeletes !== undefined && typeof body.syncDeletes !== 'boolean') {
      throw new HttpInputError('syncDeletes 必须是布尔值', 400);
    }
    const updated = await updateFolderWatch(watchId, {
      ...(typeof body.enabled === 'boolean' ? { enabled: body.enabled } : {}),
      ...(typeof body.recursive === 'boolean' ? { recursive: body.recursive } : {}),
      ...(typeof body.syncDeletes === 'boolean' ? { syncDeletes: body.syncDeletes } : {}),
    });
    if (!updated) {
      sendJson(response, 404, { error: '目录监听配置不存在' });
      return true;
    }
    sendJson(response, 200, updated);
    return true;
  }

  if (watchItemMatch && request.method === 'DELETE') {
    const watchId = decodeURIComponent(watchItemMatch[1]!);
    authorizeWorkspaceAction(context, 'manage-instance');
    const existing = await findFolderWatchById(watchId);
    if (!existing || existing.workspaceId !== context.workspaceId) {
      sendJson(response, 404, { error: '目录监听配置不存在' });
      return true;
    }
    await assertKnowledgeBaseAccess(context, existing.knowledgeBaseId, 'write');
    const deleted = await deleteFolderWatch(watchId);
    sendJson(response, deleted ? 200 : 404, { deleted });
    return true;
  }

  return false;
}
