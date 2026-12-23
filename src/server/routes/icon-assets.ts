import type { IncomingMessage, ServerResponse } from 'node:http';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type {
  CreateIconAssetRequest,
  GenerateIconSvgRequest,
  IconAssetCategory,
  IconAssetSource,
  IconSvgStyle,
  UpdateIconAssetRequest,
} from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { authorizeWorkspaceAction, type RequestContext } from '../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import {
  createWorkspaceIconAsset,
  deleteWorkspaceIconAsset,
  generateIconSvgWithAi,
  listWorkspaceIconAssets,
  resetWorkspaceIconSlot,
  updateWorkspaceIconAsset,
} from '../application/icon-asset-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { objectBody, optionalString, readBody, sendJson, stringValue } from '../http.ts';

/** 处理管理后台「资源中心」图标资产的 CRUD、系统槽位热替换与 AI SVG 生成接口。 */
export async function handleIconAssetRoute(
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  context: RequestContext,
): Promise<boolean> {
  if (!pathname.startsWith('/api/icon-assets')) return false;

  if (pathname === '/api/icon-assets' && request.method === 'GET') {
    authorizeWorkspaceAction(context, 'read');
    sendJson(response, 200, await listWorkspaceIconAssets(context.workspaceId));
    return true;
  }

  if (pathname === '/api/icon-assets' && request.method === 'POST') {
    authorizeWorkspaceAction(context, 'write');
    const body = objectBody(await readBody(request));
    const input: CreateIconAssetRequest = {
      name: stringValue(body.name, ''),
      category: stringValue(body.category, 'custom') as IconAssetCategory,
      slotKey: body.slotKey === null ? null : optionalString(body.slotKey),
      svgContent: stringValue(body.svgContent, ''),
      prompt: optionalString(body.prompt),
      modelUsed: optionalString(body.modelUsed),
      source: optionalString(body.source) as IconAssetSource | undefined,
    };
    const created = await createWorkspaceIconAsset(context.workspaceId, input);
    sendJson(response, 201, created);
    return true;
  }

  if (pathname === '/api/icon-assets/generate' && request.method === 'POST') {
    authorizeWorkspaceAction(context, 'write');
    const body = objectBody(await readBody(request));
    const endpointRaw = optionalString(body.endpoint);
    const input: GenerateIconSvgRequest = {
      prompt: stringValue(body.prompt, ''),
      style: optionalString(body.style) as IconSvgStyle | undefined,
      primaryColor: optionalString(body.primaryColor),
      model: optionalString(body.model),
      endpoint:
        endpointRaw === 'chat' || endpointRaw === 'chatFallback' || endpointRaw === 'toolSelection'
          ? endpointRaw
          : undefined,
      previousSvg: optionalString(body.previousSvg),
      refinement: optionalString(body.refinement),
    };
    const controller = new AbortController();
    response.once('close', () => {
      if (!response.writableEnded) controller.abort();
    });
    const result = await generateIconSvgWithAi(input, controller.signal);
    sendJson(response, 200, result);
    return true;
  }

  const slotMatch = /^\/api\/icon-assets\/slots\/([^/]+)$/u.exec(pathname);
  if (slotMatch && request.method === 'DELETE') {
    authorizeWorkspaceAction(context, 'write');
    const slotKey = decodeURIComponent(slotMatch[1]!);
    const removed = await resetWorkspaceIconSlot(context.workspaceId, slotKey);
    sendJson(response, 200, { reset: removed, slotKey });
    return true;
  }

  const itemMatch = /^\/api\/icon-assets\/([^/]+)$/u.exec(pathname);
  if (itemMatch) {
    const id = decodeURIComponent(itemMatch[1]!);
    if (request.method === 'PATCH') {
      authorizeWorkspaceAction(context, 'write');
      const body = objectBody(await readBody(request));
      const input: UpdateIconAssetRequest = {
        ...(body.name !== undefined ? { name: stringValue(body.name, '') } : {}),
        ...(body.category !== undefined ? { category: stringValue(body.category, 'custom') as IconAssetCategory } : {}),
        ...(body.slotKey !== undefined ? { slotKey: body.slotKey === null ? null : stringValue(body.slotKey, '') } : {}),
        ...(body.svgContent !== undefined ? { svgContent: stringValue(body.svgContent, '') } : {}),
        ...(body.prompt !== undefined ? { prompt: body.prompt === null ? null : stringValue(body.prompt, '') } : {}),
        ...(body.modelUsed !== undefined ? { modelUsed: body.modelUsed === null ? null : stringValue(body.modelUsed, '') } : {}),
      };
      const updated = await updateWorkspaceIconAsset(context.workspaceId, id, input);
      sendJson(response, 200, updated);
      return true;
    }
    if (request.method === 'DELETE') {
      authorizeWorkspaceAction(context, 'write');
      const deleted = await deleteWorkspaceIconAsset(context.workspaceId, id);
      if (!deleted) {
        sendJson(response, 404, { error: '图标资源不存在' });
        return true;
      }
      sendJson(response, 200, { deleted: true });
      return true;
    }
  }

  return false;
}
