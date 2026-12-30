import type { IncomingMessage, ServerResponse } from 'node:http';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { AgentBehaviorSettings, CustomChatModelEntry, ListProfileModelsRequest, TestModelRoleEndpointRequest, UpdateModelConfigurationRequest } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { authorizeWorkspaceAction, type RequestContext } from '../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import {
  getModelConfigSourceKind,
  listProfileModels,
  readPublicModelConfiguration,
  saveModelConfiguration,
  testModelRoleEndpoint,
  readAgentBehaviorSettings,
  saveAgentBehaviorSettings,
  saveCustomChatModels,
} from '../application/model-config-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { HttpInputError, objectBody, readBody, sendJson } from '../http.ts';

/**
 * 统一模型配置服务路由：
 * - 读取：所有工作区成员可读（不含密钥明文），保证前端聊天页、模型选择器能拿到统一模型列表；
 * - 写入与连通测试：实例管理员可操作（后续支持空间作用域覆盖时再放开 workspace scope 到空间管理员）。
 */
export async function handleModelConfigRoute(
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  context: RequestContext,
): Promise<boolean> {
  if (!pathname.startsWith('/api/model-config')) return false;

  if (request.method === 'PUT' && pathname === '/api/model-config/custom-chat-models') {
    authorizeWorkspaceAction(context, 'manage-instance');
    const body = objectBody(await readBody(request));
    if (!Array.isArray(body.entries)) throw new HttpInputError('模型条目列表格式无效', 400);
    try {
      const saved = await saveCustomChatModels(body.entries as CustomChatModelEntry[]);
      sendJson(response, 200, { entries: saved });
    } catch (error) {
      throw new HttpInputError(error instanceof Error ? error.message : '保存模型列表失败', 400, { cause: error });
    }
    return true;
  }

  if (request.method === 'GET' && pathname === '/api/model-config/behavior') {
    authorizeWorkspaceAction(context, 'read');
    sendJson(response, 200, await readAgentBehaviorSettings());
    return true;
  }

  if (request.method === 'PUT' && pathname === '/api/model-config/behavior') {
    authorizeWorkspaceAction(context, 'manage-instance');
    const body = objectBody(await readBody(request)) as Partial<AgentBehaviorSettings>;
    try {
      const saved = await saveAgentBehaviorSettings(body);
      sendJson(response, 200, saved);
    } catch (error) {
      throw new HttpInputError(error instanceof Error ? error.message : '保存行为偏好失败', 400, { cause: error });
    }
    return true;
  }

  if (request.method === 'GET' && pathname === '/api/model-config') {
    authorizeWorkspaceAction(context, 'read');
    const config = await readPublicModelConfiguration();
    sendJson(response, 200, { ...config, source: getModelConfigSourceKind() });
    return true;
  }

  if (request.method === 'PUT' && pathname === '/api/model-config') {
    authorizeWorkspaceAction(context, 'manage-instance');
    const body = objectBody(await readBody(request, 1024 * 1024)) as unknown as UpdateModelConfigurationRequest;
    try {
      const saved = await saveModelConfiguration(body);
      sendJson(response, 200, saved);
    } catch (error) {
      throw new HttpInputError(error instanceof Error ? error.message : '模型配置保存失败', 400, { cause: error });
    }
    return true;
  }

  if (request.method === 'POST' && pathname === '/api/model-config/models/list') {
    authorizeWorkspaceAction(context, 'manage-instance');
    const body = objectBody(await readBody(request)) as unknown as ListProfileModelsRequest;
    try {
      const result = await listProfileModels(body);
      sendJson(response, 200, result);
    } catch (error) {
      throw new HttpInputError(error instanceof Error ? error.message : '拉取模型列表失败', 400, { cause: error });
    }
    return true;
  }

  if (request.method === 'POST' && pathname === '/api/model-config/test') {
    authorizeWorkspaceAction(context, 'manage-instance');
    const body = objectBody(await readBody(request)) as unknown as TestModelRoleEndpointRequest;
    try {
      const result = await testModelRoleEndpoint(body);
      sendJson(response, 200, result);
    } catch (error) {
      throw new HttpInputError(error instanceof Error ? error.message : '模型连接测试失败', 400, { cause: error });
    }
    return true;
  }

  return false;
}
