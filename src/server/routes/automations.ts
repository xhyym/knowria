import type { IncomingMessage, ServerResponse } from 'node:http';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { AutomationDeliveryTarget, AutomationScheduleConfig, AutomationTriggerType } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { authorizeWorkspaceAction, type RequestContext } from '../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import {
  createAutomationRule,
  deleteAutomationRule,
  executeAutomationRule,
  listAutomationRules,
  listAutomationRuns,
  updateAutomationRule,
} from '../application/automation-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { HttpInputError, objectBody, readBody, sendJson, stringValue } from '../http.ts';

/** 后台自动化规则与运行记录路由。 */
export async function handleAutomationsRoute(
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  context: RequestContext,
): Promise<boolean> {
  if (pathname === '/api/automations' && request.method === 'GET') {
    authorizeWorkspaceAction(context, 'read');
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
    const spaceId = url.searchParams.get('spaceId') || undefined;
    sendJson(response, 200, await listAutomationRules(context.workspaceId, spaceId));
    return true;
  }

  if (pathname === '/api/automations' && request.method === 'POST') {
    authorizeWorkspaceAction(context, 'write');
    const body = objectBody(await readBody(request));
    const triggerType: AutomationTriggerType = body.triggerType === 'folder_event' ? 'folder_event' : 'schedule';
    const deliveryTarget: AutomationDeliveryTarget = body.deliveryTarget === 'thread' || body.deliveryTarget === 'local_file'
      ? body.deliveryTarget
      : 'note';
    if (deliveryTarget === 'local_file') {
      authorizeWorkspaceAction(context, 'manage-instance');
    }
    try {
      const rule = await createAutomationRule({
        workspaceId: context.workspaceId,
        createdBy: context.userId,
        name: stringValue(body.name),
        description: typeof body.description === 'string' ? body.description : undefined,
        prompt: stringValue(body.prompt),
        triggerType,
        schedule: body.schedule as AutomationScheduleConfig | undefined,
        folderWatchId: typeof body.folderWatchId === 'string' ? body.folderWatchId : undefined,
        spaceId: typeof body.spaceId === 'string' ? body.spaceId : undefined,
        knowledgeBaseIds: Array.isArray(body.knowledgeBaseIds) ? body.knowledgeBaseIds.filter((v): v is string => typeof v === 'string') : [],
        deliveryTarget,
        localDirectoryId: typeof body.localDirectoryId === 'string' ? body.localDirectoryId : undefined,
        localFilePattern: typeof body.localFilePattern === 'string' ? body.localFilePattern : undefined,
        enabled: body.enabled !== false,
      });
      sendJson(response, 201, rule);
    } catch (error) {
      throw new HttpInputError(error instanceof Error ? error.message : '创建自动化规则失败', 400, { cause: error });
    }
    return true;
  }

  if (pathname === '/api/automations/runs' && request.method === 'GET') {
    authorizeWorkspaceAction(context, 'read');
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
    const automationId = url.searchParams.get('automationId') || undefined;
    const limitParam = url.searchParams.get('limit');
    const limit = limitParam ? Number.parseInt(limitParam, 10) : 30;
    sendJson(response, 200, await listAutomationRuns(context.workspaceId, {
      ...(automationId ? { automationId } : {}),
      ...(Number.isFinite(limit) ? { limit } : {}),
    }));
    return true;
  }

  const runMatch = /^\/api\/automations\/([^/]+)\/run$/u.exec(pathname);
  if (runMatch && request.method === 'POST') {
    authorizeWorkspaceAction(context, 'write');
    const ruleId = decodeURIComponent(runMatch[1]!);
    try {
      const record = await executeAutomationRule(context.workspaceId, ruleId, 'manual', { contextOverride: context });
      sendJson(response, 200, record);
    } catch (error) {
      throw new HttpInputError(error instanceof Error ? error.message : '触发自动化任务失败', 400, { cause: error });
    }
    return true;
  }

  const itemMatch = /^\/api\/automations\/([^/]+)$/u.exec(pathname);
  if (itemMatch && request.method === 'PATCH') {
    authorizeWorkspaceAction(context, 'write');
    const ruleId = decodeURIComponent(itemMatch[1]!);
    const body = objectBody(await readBody(request));
    if (body.deliveryTarget === 'local_file') {
      authorizeWorkspaceAction(context, 'manage-instance');
    }
    const updated = await updateAutomationRule(context.workspaceId, ruleId, body as Parameters<typeof updateAutomationRule>[2]);
    if (!updated) {
      sendJson(response, 404, { error: '自动化规则不存在' });
      return true;
    }
    sendJson(response, 200, updated);
    return true;
  }

  if (itemMatch && request.method === 'DELETE') {
    authorizeWorkspaceAction(context, 'write');
    const ruleId = decodeURIComponent(itemMatch[1]!);
    const deleted = await deleteAutomationRule(context.workspaceId, ruleId);
    sendJson(response, deleted ? 200 : 404, { deleted });
    return true;
  }

  return false;
}
