import type { IncomingMessage, ServerResponse } from 'node:http';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { UserMemoryCategory } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { authorizeWorkspaceAction, type RequestContext } from '../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import {
  addUserMemoryItem,
  clearUserMemoryItems,
  deleteUserMemoryItem,
  readUserMemoryStore,
  updateUserMemoryItem,
  updateUserMemorySettings,
} from '../application/user-memory-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { HttpInputError, objectBody, readBody, sendJson, stringValue } from '../http.ts';

const ALLOWED_CATEGORIES = new Set<UserMemoryCategory>(['preference', 'profile', 'project', 'rule']);

function parseOptionalCategory(value: unknown): UserMemoryCategory | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !ALLOWED_CATEGORIES.has(value as UserMemoryCategory)) {
    throw new HttpInputError('记忆分类无效，必须是 preference、profile、project 或 rule', 400);
  }
  return value as UserMemoryCategory;
}

/** 个人长期记忆路由：严格按登录用户 userId 隔离，不跨账号共享。 */
export async function handleUserMemoryRoute(
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  context: RequestContext,
): Promise<boolean> {
  if (pathname === '/api/memory' && request.method === 'GET') {
    authorizeWorkspaceAction(context, 'read');
    sendJson(response, 200, await readUserMemoryStore(context.userId));
    return true;
  }

  if (pathname === '/api/memory/settings' && request.method === 'PUT') {
    authorizeWorkspaceAction(context, 'read');
    const body = objectBody(await readBody(request));
    if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
      throw new HttpInputError('enabled 必须是布尔值', 400);
    }
    if (body.autoExtract !== undefined && typeof body.autoExtract !== 'boolean') {
      throw new HttpInputError('autoExtract 必须是布尔值', 400);
    }
    const store = await updateUserMemorySettings(context.userId, {
      ...(typeof body.enabled === 'boolean' ? { enabled: body.enabled } : {}),
      ...(typeof body.autoExtract === 'boolean' ? { autoExtract: body.autoExtract } : {}),
    });
    sendJson(response, 200, store);
    return true;
  }

  if (pathname === '/api/memory/items' && request.method === 'POST') {
    authorizeWorkspaceAction(context, 'read');
    const body = objectBody(await readBody(request));
    const content = stringValue(body.content);
    const category = parseOptionalCategory(body.category) ?? 'preference';
    try {
      const result = await addUserMemoryItem(context.userId, { content, category, source: 'manual' });
      sendJson(response, 201, result);
    } catch (error) {
      throw new HttpInputError(error instanceof Error ? error.message : '新增个人记忆失败', 400, { cause: error });
    }
    return true;
  }

  if (pathname === '/api/memory/items' && request.method === 'DELETE') {
    authorizeWorkspaceAction(context, 'read');
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
    const sourceParam = url.searchParams.get('source');
    if (sourceParam && sourceParam !== 'auto' && sourceParam !== 'manual') {
      throw new HttpInputError('source 参数必须是 auto 或 manual', 400);
    }
    const sourceFilter: 'auto' | 'manual' | undefined = sourceParam === 'auto' || sourceParam === 'manual' ? sourceParam : undefined;
    const store = await clearUserMemoryItems(context.userId, sourceFilter ? { source: sourceFilter } : {});
    sendJson(response, 200, store);
    return true;
  }

  const itemMatch = /^\/api\/memory\/items\/([^/]+)$/u.exec(pathname);
  if (itemMatch && request.method === 'PATCH') {
    authorizeWorkspaceAction(context, 'read');
    const itemId = decodeURIComponent(itemMatch[1]!);
    const body = objectBody(await readBody(request));
    const category = parseOptionalCategory(body.category);
    if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
      throw new HttpInputError('enabled 必须是布尔值', 400);
    }
    if (body.content !== undefined && typeof body.content !== 'string') {
      throw new HttpInputError('content 必须是字符串', 400);
    }
    try {
      const result = await updateUserMemoryItem(context.userId, itemId, {
        ...(typeof body.content === 'string' ? { content: body.content } : {}),
        ...(category !== undefined ? { category } : {}),
        ...(typeof body.enabled === 'boolean' ? { enabled: body.enabled } : {}),
      });
      if (!result.item) {
        sendJson(response, 404, { error: '记忆记录不存在' });
        return true;
      }
      sendJson(response, 200, result);
    } catch (error) {
      throw new HttpInputError(error instanceof Error ? error.message : '更新个人记忆失败', 400, { cause: error });
    }
    return true;
  }

  if (itemMatch && request.method === 'DELETE') {
    authorizeWorkspaceAction(context, 'read');
    const itemId = decodeURIComponent(itemMatch[1]!);
    const result = await deleteUserMemoryItem(context.userId, itemId);
    if (!result.deleted) {
      sendJson(response, 404, { error: '记忆记录不存在' });
      return true;
    }
    sendJson(response, 200, result);
    return true;
  }

  return false;
}
