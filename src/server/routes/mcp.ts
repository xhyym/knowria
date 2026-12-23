import type { IncomingMessage, ServerResponse } from 'node:http';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type {
  CreateApiKeyRequest,
  CreateMcpServerRequest,
  ImportBailianMcpServerRequest,
  SaveBailianMcpConfigRequest,
  UpdateMcpServerRequest,
} from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { authorizeWorkspaceAction, type RequestContext } from '../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import {
  completeWorkspaceMcpOAuthCallback,
  createWorkspaceApiKey,
  createWorkspaceMcpServer,
  deleteWorkspaceMcpServer,
  disconnectWorkspaceMcpOAuth,
  listWorkspaceApiKeys,
  listWorkspaceMcpServers,
  revokeWorkspaceApiKey,
  startWorkspaceMcpOAuth,
  testWorkspaceMcpServer,
  updateWorkspaceMcpServer,
} from '../application/mcp-integration-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import {
  clearBailianMcpConfig,
  getBailianMcpConfigStatus,
  importBailianMcpServer,
  listBailianMcpServers,
  saveBailianMcpConfig,
} from '../mcp/bailian.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { objectBody, readBody, sendJson } from '../http.ts';

function escapeHtml(value: string): string {
  return value
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;');
}

function renderOAuthCallbackHtml(payload: {
  ok: boolean;
  serverId?: string;
  serverName?: string;
  toolCount?: number;
  error?: string;
}): string {
  const title = payload.ok ? '授权登录成功' : '授权登录未完成';
  const subtitle = payload.ok
    ? `已连接 ${payload.serverName || 'MCP 扩展'}${typeof payload.toolCount === 'number' ? `（已发现 ${payload.toolCount} 项能力）` : ''}，此窗口将自动关闭。`
    : (payload.error || '请返回 Knowria 重试授权登录。');
  const serialized = JSON.stringify({ type: 'knowria:mcp-oauth-result', ...payload }).replace(/</gu, '\\u003c');
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(title)} · Knowria</title>
  <style>
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif; background: #f7f7f5; color: #232322; display: flex; min-height: 100vh; align-items: center; justify-content: center; padding: 24px; }
    .card { max-width: 400px; width: 100%; background: #ffffff; border: 1px solid #e6e5e2; border-radius: 16px; padding: 28px; box-shadow: 0 16px 40px rgba(0,0,0,0.06); text-align: center; }
    .badge { width: 44px; height: 44px; border-radius: 12px; display: inline-flex; align-items: center; justify-content: center; font-size: 20px; margin-bottom: 14px; background: ${payload.ok ? '#ecfdf5' : '#fff1f2'}; color: ${payload.ok ? '#059669' : '#e11d48'}; }
    h1 { font-size: 17px; margin: 0 0 8px; font-weight: 600; }
    p { font-size: 13px; line-height: 1.6; color: #6b6a67; margin: 0 0 18px; word-break: break-word; }
    button { height: 36px; padding: 0 16px; border-radius: 9px; border: 1px solid #d7d6d2; background: #232322; color: #fff; font-size: 13px; font-weight: 500; cursor: pointer; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">${payload.ok ? '✓' : '!'}</div>
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(subtitle)}</p>
    <button type="button" onclick="window.close()">返回 Knowria</button>
  </div>
  <script>
    (function () {
      var data = ${serialized};
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(data, '*');
        }
      } catch (e) {}
      if (data.ok) {
        setTimeout(function () { try { window.close(); } catch (e) {} }, 900);
      }
    })();
  </script>
</body>
</html>`;
}

/** 处理公开的 OAuth 2.1 回调（浏览器重定向回本地 Knowria 服务，无需携带用户 OIDC Token）。 */
export async function handlePublicMcpOAuthCallback(
  request: IncomingMessage,
  response: ServerResponse,
  requestUrl: URL,
): Promise<boolean> {
  if (request.method !== 'GET' || requestUrl.pathname !== '/api/integrations/mcp-servers/oauth/callback') {
    return false;
  }
  try {
    const result = await completeWorkspaceMcpOAuthCallback(requestUrl.searchParams);
    const html = renderOAuthCallbackHtml({
      ok: true,
      serverId: result.serverId,
      serverName: result.serverName,
      toolCount: result.toolCount,
    });
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(html);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const html = renderOAuthCallbackHtml({ ok: false, error: message });
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(html);
  }
  return true;
}

function resolveOAuthRedirectUri(request: IncomingMessage, bodyOrigin?: unknown): string {
  if (typeof bodyOrigin === 'string' && /^https?:\/\/[^/\s]+$/iu.test(bodyOrigin.trim())) {
    return `${bodyOrigin.trim().replace(/\/+$/u, '')}/api/integrations/mcp-servers/oauth/callback`;
  }
  const originHeader = request.headers.origin;
  if (originHeader && /^https?:\/\/[^/\s]+$/iu.test(originHeader)) {
    return `${originHeader.replace(/\/+$/u, '')}/api/integrations/mcp-servers/oauth/callback`;
  }
  const host = request.headers.host || '127.0.0.1:4879';
  return `http://${host}/api/integrations/mcp-servers/oauth/callback`;
}

/** 处理工作区 MCP 扩展中心与对外 API Key 的后台管理路由。 */
export async function handleMcpIntegrationRoute(
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  context: RequestContext,
): Promise<boolean> {
  if (!pathname.startsWith('/api/integrations/')) return false;

  if (pathname === '/api/integrations/bailian/config') {
    if (request.method === 'GET') {
      authorizeWorkspaceAction(context, 'read');
      sendJson(response, 200, getBailianMcpConfigStatus(context.workspaceId));
      return true;
    }
    if (request.method === 'PUT') {
      authorizeWorkspaceAction(context, 'write');
      const body = objectBody(await readBody(request)) as unknown as SaveBailianMcpConfigRequest;
      sendJson(response, 200, saveBailianMcpConfig(context.workspaceId, body));
      return true;
    }
    if (request.method === 'DELETE') {
      authorizeWorkspaceAction(context, 'write');
      clearBailianMcpConfig(context.workspaceId);
      sendJson(response, 200, { cleared: true });
      return true;
    }
  }

  if (pathname === '/api/integrations/bailian/servers' && request.method === 'GET') {
    authorizeWorkspaceAction(context, 'read');
    const requestUrl = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
    const typeParam = requestUrl.searchParams.get('type') ?? '';
    const keywords = requestUrl.searchParams.get('keywords') ?? '';
    const classification = requestUrl.searchParams.get('classification') ?? '';
    const pageNo = Number(requestUrl.searchParams.get('pageNo') ?? '1');
    const pageSize = Number(requestUrl.searchParams.get('pageSize') ?? '20');
    const result = await listBailianMcpServers(context.workspaceId, {
      type: typeParam === 'OFFICIAL' || typeParam === 'CUSTOMER' ? typeParam : '',
      keywords,
      classification,
      pageNo: Number.isFinite(pageNo) ? pageNo : 1,
      pageSize: Number.isFinite(pageSize) ? pageSize : 20,
    });
    sendJson(response, 200, result);
    return true;
  }

  if (pathname === '/api/integrations/bailian/import' && request.method === 'POST') {
    authorizeWorkspaceAction(context, 'write');
    const body = objectBody(await readBody(request)) as unknown as ImportBailianMcpServerRequest;
    const result = await importBailianMcpServer(context.workspaceId, body);
    sendJson(response, 201, result);
    return true;
  }

  if (pathname === '/api/integrations/mcp-servers') {
    if (request.method === 'GET') {
      authorizeWorkspaceAction(context, 'read');
      sendJson(response, 200, await listWorkspaceMcpServers(context.workspaceId));
      return true;
    }
    if (request.method === 'POST') {
      authorizeWorkspaceAction(context, 'write');
      const body = objectBody(await readBody(request)) as unknown as CreateMcpServerRequest;
      const created = await createWorkspaceMcpServer(context.workspaceId, body);
      sendJson(response, 201, created);
      return true;
    }
  }

  const oauthStartMatch = /^\/api\/integrations\/mcp-servers\/([^/]+)\/oauth\/start$/u.exec(pathname);
  if (oauthStartMatch && request.method === 'POST') {
    authorizeWorkspaceAction(context, 'write');
    let body: Record<string, unknown> = {};
    try {
      body = objectBody(await readBody(request));
    } catch {
      body = {};
    }
    const redirectUri = resolveOAuthRedirectUri(request, body.redirectOrigin);
    const result = await startWorkspaceMcpOAuth(
      context.workspaceId,
      decodeURIComponent(oauthStartMatch[1]!),
      redirectUri,
    );
    sendJson(response, 200, result);
    return true;
  }

  const oauthDisconnectMatch = /^\/api\/integrations\/mcp-servers\/([^/]+)\/oauth\/disconnect$/u.exec(pathname);
  if (oauthDisconnectMatch && request.method === 'POST') {
    authorizeWorkspaceAction(context, 'write');
    const updated = await disconnectWorkspaceMcpOAuth(context.workspaceId, decodeURIComponent(oauthDisconnectMatch[1]!));
    if (!updated) sendJson(response, 404, { error: 'MCP 扩展不存在' });
    else sendJson(response, 200, updated);
    return true;
  }

  const testMatch = /^\/api\/integrations\/mcp-servers\/([^/]+)\/test$/u.exec(pathname);
  if (testMatch && request.method === 'POST') {
    authorizeWorkspaceAction(context, 'write');
    const result = await testWorkspaceMcpServer(context.workspaceId, decodeURIComponent(testMatch[1]!));
    sendJson(response, 200, result);
    return true;
  }

  const serverMatch = /^\/api\/integrations\/mcp-servers\/([^/]+)$/u.exec(pathname);
  if (serverMatch) {
    const serverId = decodeURIComponent(serverMatch[1]!);
    if (request.method === 'PATCH') {
      authorizeWorkspaceAction(context, 'write');
      const body = objectBody(await readBody(request)) as unknown as UpdateMcpServerRequest;
      const updated = await updateWorkspaceMcpServer(context.workspaceId, serverId, body);
      if (!updated) sendJson(response, 404, { error: 'MCP 扩展不存在' });
      else sendJson(response, 200, updated);
      return true;
    }
    if (request.method === 'DELETE') {
      authorizeWorkspaceAction(context, 'write');
      const deleted = await deleteWorkspaceMcpServer(context.workspaceId, serverId);
      sendJson(response, deleted ? 200 : 404, deleted ? { deleted: true } : { error: 'MCP 扩展不存在' });
      return true;
    }
  }

  if (pathname === '/api/integrations/api-keys') {
    if (request.method === 'GET') {
      authorizeWorkspaceAction(context, 'read');
      sendJson(response, 200, await listWorkspaceApiKeys(context.workspaceId));
      return true;
    }
    if (request.method === 'POST') {
      authorizeWorkspaceAction(context, 'write');
      const body = objectBody(await readBody(request)) as unknown as CreateApiKeyRequest;
      const created = await createWorkspaceApiKey(context.workspaceId, context.userId, body);
      sendJson(response, 201, created);
      return true;
    }
  }

  const apiKeyMatch = /^\/api\/integrations\/api-keys\/([^/]+)$/u.exec(pathname);
  if (apiKeyMatch && request.method === 'DELETE') {
    authorizeWorkspaceAction(context, 'write');
    const revoked = await revokeWorkspaceApiKey(context.workspaceId, decodeURIComponent(apiKeyMatch[1]!));
    sendJson(response, revoked ? 200 : 404, revoked ? { revoked: true } : { error: 'API Key 不存在' });
    return true;
  }

  return false;
}
