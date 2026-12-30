import type { IncomingMessage, ServerResponse } from 'node:http';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { LocalDirectoryAccessMode } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { authorizeWorkspaceAction, type RequestContext } from '../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import {
  createAuthorizedLocalDirectory,
  deleteAuthorizedLocalDirectory,
  listAuthorizedLocalDirectories,
  updateAuthorizedLocalDirectory,
} from '../application/local-directory-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { HttpInputError, objectBody, readBody, sendJson, stringValue } from '../http.ts';

/** 受控本地目录授权路由（本机文件系统授权仅限实例管理员配置）。 */
export async function handleLocalDirectoriesRoute(
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  context: RequestContext,
): Promise<boolean> {
  if (pathname === '/api/local-directories' && request.method === 'GET') {
    authorizeWorkspaceAction(context, 'read');
    sendJson(response, 200, await listAuthorizedLocalDirectories(context.workspaceId));
    return true;
  }

  if (pathname === '/api/local-directories' && request.method === 'POST') {
    authorizeWorkspaceAction(context, 'manage-instance');
    const body = objectBody(await readBody(request));
    const folderPath = stringValue(body.folderPath);
    if (!folderPath) throw new HttpInputError('请提供要授权的本地目录路径', 400);
    const label = typeof body.label === 'string' ? body.label.trim() : undefined;
    const accessMode: LocalDirectoryAccessMode = body.accessMode === 'read_write' ? 'read_write' : 'read';
    try {
      const created = await createAuthorizedLocalDirectory({
        workspaceId: context.workspaceId,
        folderPath,
        ...(label ? { label } : {}),
        accessMode,
      });
      sendJson(response, 201, created);
    } catch (error) {
      throw new HttpInputError(error instanceof Error ? error.message : '授权本地目录失败', 400, { cause: error });
    }
    return true;
  }

  const itemMatch = /^\/api\/local-directories\/([^/]+)$/u.exec(pathname);
  if (itemMatch && request.method === 'PATCH') {
    authorizeWorkspaceAction(context, 'manage-instance');
    const id = decodeURIComponent(itemMatch[1]!);
    const body = objectBody(await readBody(request));
    const patch: { label?: string; accessMode?: LocalDirectoryAccessMode; enabled?: boolean } = {};
    if (typeof body.label === 'string') patch.label = body.label;
    if (body.accessMode === 'read' || body.accessMode === 'read_write') patch.accessMode = body.accessMode;
    if (typeof body.enabled === 'boolean') patch.enabled = body.enabled;
    const updated = await updateAuthorizedLocalDirectory(context.workspaceId, id, patch);
    if (!updated) {
      sendJson(response, 404, { error: '授权目录不存在' });
      return true;
    }
    sendJson(response, 200, updated);
    return true;
  }

  if (itemMatch && request.method === 'DELETE') {
    authorizeWorkspaceAction(context, 'manage-instance');
    const id = decodeURIComponent(itemMatch[1]!);
    const deleted = await deleteAuthorizedLocalDirectory(context.workspaceId, id);
    sendJson(response, deleted ? 200 : 404, { deleted });
    return true;
  }

  return false;
}
