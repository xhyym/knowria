import type { IncomingMessage, ServerResponse } from 'node:http';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { authorizeWorkspaceAction, type RequestContext } from '../application/access-control-service.ts';
// @ts-ignore
import { collectEnvironmentSnapshot, readOnboardingStatus, saveOnboardingStatus } from '../application/onboarding-service.ts';
// @ts-ignore
import { HttpInputError, objectBody, readBody, sendJson } from '../http.ts';

export async function handleOnboardingRoute(
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  context: RequestContext,
): Promise<boolean> {
  if (!pathname.startsWith('/api/onboarding')) return false;

  if (request.method === 'GET' && pathname === '/api/onboarding/status') {
    authorizeWorkspaceAction(context, 'read');
    sendJson(response, 200, await readOnboardingStatus(context.userId));
    return true;
  }

  if (request.method === 'PUT' && pathname === '/api/onboarding/status') {
    authorizeWorkspaceAction(context, 'write');
    try {
      const body = objectBody(await readBody(request));
      const patch: { completed?: boolean; skipped?: boolean } = {};
      if (typeof body.completed === 'boolean') patch.completed = body.completed;
      if (typeof body.skipped === 'boolean') patch.skipped = body.skipped;
      sendJson(response, 200, await saveOnboardingStatus(context.userId, patch));
    } catch (error) {
      throw new HttpInputError(error instanceof Error ? error.message : '保存引导状态失败', 400);
    }
    return true;
  }

  if (request.method === 'GET' && pathname === '/api/onboarding/environment') {
    authorizeWorkspaceAction(context, 'read');
    sendJson(response, 200, await collectEnvironmentSnapshot(context));
    return true;
  }

  return false;
}
