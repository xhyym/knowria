import type { IncomingMessage, ServerResponse } from 'node:http';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { readPublicSettings, updateSettings } from '../application/settings-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { checkStorageProviderHealth, chooseDefaultStorageProvider, createStorageProviderFromInput, listPublicStorageProviders, removeStorageProvider, StorageConflictError, updateStorageProviderFromInput } from '../application/storage-provider-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { listAvailableModelProviders, listConfiguredRemoteModels } from '../application/model-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { ModelEndpointConfigurationError, testGlobalModelEndpoint } from '../application/model-endpoint-test-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { HttpInputError, objectBody, readBody, sendJson, stringValue } from '../http.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { enqueueStorageMigration } from '../application/storage-migration-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { CreateStorageMigrationRequest } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { authorizeWorkspaceAction } from '../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { RequestContext } from '../application/access-control-service.ts';

/** 分发设置、存储驱动和模型目录接口。 */
export async function handleAdminRoute(request: IncomingMessage, response: ServerResponse, pathname: string, context: RequestContext): Promise<boolean> {
  if (pathname === '/api/models/providers' && request.method === 'GET') {
    authorizeWorkspaceAction(context, 'read');
    sendJson(response, 200, listAvailableModelProviders());
    return true;
  }
  if (pathname === '/api/models/list' && request.method === 'POST') {
    // 防止普通成员传入任意内网 baseUrl 发起 SSRF 探测，与 /api/model-config/models/list 保持一致
    authorizeWorkspaceAction(context, 'manage-instance');
    sendJson(response, 200, await listConfiguredRemoteModels(await readBody(request)));
    return true;
  }
  const isInstanceRoute = pathname === '/api/settings'
    || pathname === '/api/models/test'
    || pathname === '/api/storage/providers'
    || pathname === '/api/storage/migrations'
    || pathname === '/api/storage/default'
    || /^\/api\/storage\/providers\/[^/]+(?:\/health)?$/u.test(pathname);
  if (!isInstanceRoute) return false;
  if (request.method === 'GET' && pathname === '/api/settings') {
    authorizeWorkspaceAction(context, 'read');
    sendJson(response, 200, await readPublicSettings());
    return true;
  }
  authorizeWorkspaceAction(context, 'manage-instance');
  if (request.method === 'PUT' && pathname === '/api/settings') { sendJson(response, 200, await updateSettings(await readBody(request))); return true; }
  if (request.method === 'POST' && pathname === '/api/models/test') {
    try {
      sendJson(response, 200, await testGlobalModelEndpoint(await readBody(request)));
    } catch (error) {
      if (error instanceof ModelEndpointConfigurationError) throw new HttpInputError(error.message, 400, { cause: error });
      throw error;
    }
    return true;
  }
  if (request.method === 'GET' && pathname === '/api/storage/providers') { sendJson(response, 200, await listPublicStorageProviders()); return true; }
  if (request.method === 'POST' && pathname === '/api/storage/providers') {
    sendJson(response, 201, await createStorageProviderFromInput(await readBody(request)));
    return true;
  }
  if (request.method === 'POST' && pathname === '/api/storage/migrations') {
    const body = objectBody(await readBody(request));
    const input: CreateStorageMigrationRequest = {
      sourceProviderId: stringValue(body.sourceProviderId),
      targetProviderId: stringValue(body.targetProviderId),
    };
    const result = await enqueueStorageMigration(input);
    if (!result.task) sendJson(response, 200, { objectCount: 0, message: '源存储没有需要迁移的文件' });
    else sendJson(response, 202, { task: result.task, objectCount: result.objectCount });
    return true;
  }
  if (request.method === 'PUT' && pathname === '/api/storage/default') {
    const body = objectBody(await readBody(request));
    const provider = await chooseDefaultStorageProvider(stringValue(body.providerId));
    if (!provider) sendJson(response, 404, { error: '可用的存储驱动不存在' });
    else sendJson(response, 200, provider);
    return true;
  }
  const providerMatch = /^\/api\/storage\/providers\/([^/]+)$/u.exec(pathname);
  if (providerMatch && request.method === 'PATCH') {
    const provider = await updateStorageProviderFromInput(providerMatch[1]!, await readBody(request));
    if (!provider) sendJson(response, 404, { error: '存储驱动不存在' });
    else sendJson(response, 200, provider);
    return true;
  }
  if (providerMatch && request.method === 'DELETE') {
    try {
      const deleted = await removeStorageProvider(providerMatch[1]!);
      if (!deleted) sendJson(response, 400, { error: '默认存储位置不能直接移除，请先把另一个存储设为默认，并迁移其中的文件' });
      else sendJson(response, 200, { deleted });
    } catch (error) {
      if (error instanceof StorageConflictError) {
        sendJson(response, 409, { error: error.message });
        return true;
      }
      throw error;
    }
    return true;
  }
  const healthMatch = /^\/api\/storage\/providers\/([^/]+)\/health$/u.exec(pathname);
  if (healthMatch && request.method === 'POST') {
    const health = await checkStorageProviderHealth(healthMatch[1]!);
    if (!health) sendJson(response, 404, { error: '存储驱动不存在' });
    else sendJson(response, 200, health);
    return true;
  }
  return false;
}
