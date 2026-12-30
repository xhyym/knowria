import type { IncomingMessage, ServerResponse } from 'node:http';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { FestivalThemeDefinition, FestivalThemeSettings } from '../../shared/festival-themes.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { authorizeWorkspaceAction, type RequestContext } from '../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import {
  generateFestivalThemeWithAi,
  readFestivalThemeSettings,
  saveFestivalThemeSettings,
} from '../application/festival-theme-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { HttpInputError, objectBody, optionalString, readBody, sendJson, stringValue } from '../http.ts';

export async function handleFestivalThemeRoute(
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  context: RequestContext,
): Promise<boolean> {
  if (!pathname.startsWith('/api/festival-themes')) return false;

  if (request.method === 'GET' && pathname === '/api/festival-themes') {
    authorizeWorkspaceAction(context, 'read');
    sendJson(response, 200, await readFestivalThemeSettings());
    return true;
  }

  if (request.method === 'PUT' && pathname === '/api/festival-themes') {
    authorizeWorkspaceAction(context, 'manage-instance');
    try {
      const body = objectBody(await readBody(request)) as Partial<FestivalThemeSettings>;
      const saved = await saveFestivalThemeSettings(body);
      sendJson(response, 200, saved);
    } catch (error) {
      throw new HttpInputError(error instanceof Error ? error.message : '保存节日主题失败', 400);
    }
    return true;
  }

  if (request.method === 'POST' && pathname === '/api/festival-themes/generate') {
    authorizeWorkspaceAction(context, 'write');
    try {
      const body = objectBody(await readBody(request));
      const generated = await generateFestivalThemeWithAi({
        prompt: stringValue(body.prompt, ''),
        refinement: optionalString(body.refinement),
        previousTheme: (body.previousTheme as FestivalThemeDefinition | null | undefined) ?? null,
      });
      sendJson(response, 200, generated);
    } catch (error) {
      if (error instanceof HttpInputError) throw error;
      throw new HttpInputError(error instanceof Error ? error.message : 'AI 生成节日主题失败', 400);
    }
    return true;
  }

  return false;
}
