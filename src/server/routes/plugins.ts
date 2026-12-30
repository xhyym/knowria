import type { IncomingMessage, ServerResponse } from 'node:http';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { authorizeWorkspaceAction, type RequestContext } from '../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { HttpInputError, objectBody, readBody, sendJson } from '../http.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { listPluginsForClient, updatePluginSettingsFromInput } from '../plugins/registry.ts';

export async function handlePluginsRoute(
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  context: RequestContext,
): Promise<boolean> {
  if (!pathname.startsWith('/api/plugins')) return false;

  if (request.method === 'GET' && pathname === '/api/plugins') {
    authorizeWorkspaceAction(context, 'read');
    sendJson(response, 200, await listPluginsForClient());
    return true;
  }

  if (request.method === 'PUT' && pathname === '/api/plugins/settings') {
    authorizeWorkspaceAction(context, 'manage-instance');
    try {
      const body = objectBody(await readBody(request));
      const result = await updatePluginSettingsFromInput(body);
      sendJson(response, 200, result);
    } catch (error) {
      sendJson(response, error instanceof HttpInputError ? error.statusCode : 400, { error: error instanceof Error ? error.message : '保存插件设置失败' });
    }
    return true;
  }

  return false;
}
