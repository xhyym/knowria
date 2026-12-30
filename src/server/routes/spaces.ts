import type { IncomingMessage, ServerResponse } from 'node:http';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { HarnessTaskMode, SpaceAccentTone } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { authorizeWorkspaceAction, type RequestContext } from '../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import {
  createSpace,
  createSpaceFromPlaybook,
  deleteSpace,
  getSpaceById,
  listSpacePlaybookTemplates,
  listSpaces,
  updateSpace,
} from '../application/space-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { HttpInputError, objectBody, readBody, sendJson, stringValue } from '../http.ts';

/** 个人场景空间（Spaces）与场景模板路由。 */
export async function handleSpacesRoute(
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  context: RequestContext,
): Promise<boolean> {
  if (pathname === '/api/spaces/templates' && request.method === 'GET') {
    authorizeWorkspaceAction(context, 'read');
    sendJson(response, 200, listSpacePlaybookTemplates());
    return true;
  }

  if (pathname === '/api/spaces' && request.method === 'GET') {
    authorizeWorkspaceAction(context, 'read');
    sendJson(response, 200, await listSpaces(context.workspaceId));
    return true;
  }

  if (pathname === '/api/spaces' && request.method === 'POST') {
    authorizeWorkspaceAction(context, 'write');
    const body = objectBody(await readBody(request));
    try {
      const created = await createSpace({
        workspaceId: context.workspaceId,
        createdBy: context.userId,
        name: stringValue(body.name),
        description: typeof body.description === 'string' ? body.description : '',
        tone: body.tone as SpaceAccentTone | undefined,
        instructions: typeof body.instructions === 'string' ? body.instructions : '',
        knowledgeBaseIds: Array.isArray(body.knowledgeBaseIds) ? body.knowledgeBaseIds.filter((v): v is string => typeof v === 'string') : [],
        folderWatchIds: Array.isArray(body.folderWatchIds) ? body.folderWatchIds.filter((v): v is string => typeof v === 'string') : [],
        authorizedDirectoryIds: Array.isArray(body.authorizedDirectoryIds) ? body.authorizedDirectoryIds.filter((v): v is string => typeof v === 'string') : [],
        mcpServerIds: Array.isArray(body.mcpServerIds) ? body.mcpServerIds.filter((v): v is string => typeof v === 'string') : [],
        pinnedNoteIds: Array.isArray(body.pinnedNoteIds) ? body.pinnedNoteIds.filter((v): v is string => typeof v === 'string') : [],
        defaultModel: typeof body.defaultModel === 'string' ? body.defaultModel : undefined,
        defaultTaskMode: body.defaultTaskMode as HarnessTaskMode | undefined,
      });
      sendJson(response, 201, created);
    } catch (error) {
      throw new HttpInputError(error instanceof Error ? error.message : '创建空间失败', 400, { cause: error });
    }
    return true;
  }

  if (pathname === '/api/spaces/from-template' && request.method === 'POST') {
    authorizeWorkspaceAction(context, 'write');
    const body = objectBody(await readBody(request));
    try {
      const result = await createSpaceFromPlaybook({
        workspaceId: context.workspaceId,
        createdBy: context.userId,
        templateId: stringValue(body.templateId),
        customName: typeof body.customName === 'string' ? body.customName : undefined,
        knowledgeBaseIds: Array.isArray(body.knowledgeBaseIds) ? body.knowledgeBaseIds.filter((v): v is string => typeof v === 'string') : [],
        createSuggestedAutomation: body.createSuggestedAutomation === true,
      });
      sendJson(response, 201, result);
    } catch (error) {
      throw new HttpInputError(error instanceof Error ? error.message : '从模板创建空间失败', 400, { cause: error });
    }
    return true;
  }

  if (pathname === '/api/spaces/import' && request.method === 'POST') {
    authorizeWorkspaceAction(context, 'write');
    const body = objectBody(await readBody(request));
    try {
      const created = await createSpace({
        workspaceId: context.workspaceId,
        createdBy: context.userId,
        name: stringValue(body.name),
        description: typeof body.description === 'string' ? body.description : '',
        tone: body.tone as SpaceAccentTone | undefined,
        instructions: typeof body.instructions === 'string' ? body.instructions : '',
        defaultTaskMode: body.defaultTaskMode as HarnessTaskMode | undefined,
      });
      sendJson(response, 201, created);
    } catch (error) {
      throw new HttpInputError(error instanceof Error ? error.message : '导入空间模板失败', 400, { cause: error });
    }
    return true;
  }

  const spaceItemMatch = /^\/api\/spaces\/([^/]+)$/u.exec(pathname);
  if (spaceItemMatch && request.method === 'GET') {
    authorizeWorkspaceAction(context, 'read');
    const space = await getSpaceById(context.workspaceId, decodeURIComponent(spaceItemMatch[1]!));
    if (!space) {
      sendJson(response, 404, { error: '空间不存在' });
      return true;
    }
    sendJson(response, 200, space);
    return true;
  }

  if (spaceItemMatch && request.method === 'PATCH') {
    authorizeWorkspaceAction(context, 'write');
    const spaceId = decodeURIComponent(spaceItemMatch[1]!);
    const body = objectBody(await readBody(request));
    const updated = await updateSpace(context.workspaceId, spaceId, body as Parameters<typeof updateSpace>[2]);
    if (!updated) {
      sendJson(response, 404, { error: '空间不存在' });
      return true;
    }
    sendJson(response, 200, updated);
    return true;
  }

  if (spaceItemMatch && request.method === 'DELETE') {
    authorizeWorkspaceAction(context, 'write');
    const deleted = await deleteSpace(context.workspaceId, decodeURIComponent(spaceItemMatch[1]!));
    sendJson(response, deleted ? 200 : 404, { deleted });
    return true;
  }

  return false;
}
