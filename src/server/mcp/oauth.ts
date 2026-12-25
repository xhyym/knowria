import { createHash, randomBytes } from 'node:crypto';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { guardedMcpFetch } from './guarded-fetch.ts';

export interface StoredMcpOAuthTokens {
  accessToken: string;
  refreshToken?: string;
  tokenType: string;
  expiresAt?: string;
  scope?: string;
  tokenEndpoint?: string;
  tokenEndpointAuthMethod?: string;
  clientId?: string;
  clientSecret?: string;
  resource?: string;
}

interface ProtectedResourceMetadata {
  resource?: string;
  authorization_servers?: string[];
  scopes_supported?: string[];
}

interface AuthorizationServerMetadata {
  issuer?: string;
  authorization_endpoint?: string;
  token_endpoint?: string;
  registration_endpoint?: string;
  scopes_supported?: string[];
  code_challenge_methods_supported?: string[];
  token_endpoint_auth_methods_supported?: string[];
}

interface PendingOAuthSession {
  state: string;
  serverId: string;
  workspaceId: string;
  endpointUrl: string;
  resource: string;
  redirectUri: string;
  codeVerifier: string;
  tokenEndpoint: string;
  tokenEndpointAuthMethod: string;
  clientId: string;
  clientSecret?: string;
  scope?: string;
  createdAt: number;
}

const OAUTH_SESSION_TTL_MS = 10 * 60 * 1000;
const OAUTH_FETCH_TIMEOUT_MS = 15_000;
const pendingSessions = new Map<string, PendingOAuthSession>();

function pruneExpiredSessions(): void {
  const cutoff = Date.now() - OAUTH_SESSION_TTL_MS;
  for (const [key, session] of pendingSessions.entries()) {
    if (session.createdAt < cutoff) pendingSessions.delete(key);
  }
}

function base64Url(buffer: Buffer): string {
  return buffer.toString('base64').replace(/\+/gu, '-').replace(/\//gu, '_').replace(/=+$/gu, '');
}

function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = base64Url(randomBytes(32));
  const codeChallenge = base64Url(createHash('sha256').update(codeVerifier).digest());
  return { codeVerifier, codeChallenge };
}

async function fetchJsonSafe<T>(url: string, init?: RequestInit): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OAUTH_FETCH_TIMEOUT_MS);
  try {
    const response = await guardedMcpFetch(url, {
      ...init,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Knowria-MCP-OAuth/1.0',
        ...(init?.headers ?? {}),
      },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const data = (await response.json()) as unknown;
    return data && typeof data === 'object' ? (data as T) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function parseResourceMetadataHeader(headerValue: string | null): { resourceMetadataUrl?: string; scope?: string } {
  if (!headerValue) return {};
  const rmMatch = /resource_metadata\s*=\s*"([^"]+)"/iu.exec(headerValue)
    ?? /resource_metadata\s*=\s*([^\s,]+)/iu.exec(headerValue);
  const scopeMatch = /scope\s*=\s*"([^"]+)"/iu.exec(headerValue);
  return {
    ...(rmMatch?.[1]?.trim() ? { resourceMetadataUrl: rmMatch[1].trim() } : {}),
    ...(scopeMatch?.[1]?.trim() ? { scope: scopeMatch[1].trim() } : {}),
  };
}

function chooseTokenEndpointAuthMethod(supported?: string[]): string {
  if (!supported || supported.length === 0) return 'none';
  if (supported.includes('none')) return 'none';
  if (supported.includes('client_secret_post')) return 'client_secret_post';
  if (supported.includes('client_secret_basic')) return 'client_secret_basic';
  return supported[0]!;
}

/**
 * 按照 MCP Authorization Spec (RFC 9728 + RFC 8414) 自动发现远程 MCP Server 的 OAuth 授权端点。
 */
async function discoverOAuthMetadata(endpointUrl: string): Promise<{
  resource: string;
  authorizationServer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  tokenEndpointAuthMethod: string;
  registrationEndpoint?: string;
  scopesSupported?: string[];
  headerScope?: string;
}> {
  const parsed = new URL(endpointUrl);
  const origin = parsed.origin;
  const normalizedPath = parsed.pathname.replace(/\/+$/u, '');
  const candidateResourceUrls: string[] = [];
  let headerScope: string | undefined;

  // 1) 先探测一次 MCP 端点，读取标准 401 WWW-Authenticate 中的 resource_metadata URL
  const probeController = new AbortController();
  const probeTimer = setTimeout(() => probeController.abort(), 8_000);
  try {
    const probeResp = await guardedMcpFetch(endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'Knowria', version: '0.1.0' },
        },
      }),
      signal: probeController.signal,
    });
    const parsedHeader = parseResourceMetadataHeader(probeResp.headers.get('www-authenticate'));
    if (parsedHeader.resourceMetadataUrl) candidateResourceUrls.push(parsedHeader.resourceMetadataUrl);
    if (parsedHeader.scope) headerScope = parsedHeader.scope;
  } catch {
    // 忽略探测网络异常，继续尝试标准 well-known 路径
  } finally {
    clearTimeout(probeTimer);
  }

  if (normalizedPath && normalizedPath !== '/') {
    candidateResourceUrls.push(`${origin}/.well-known/oauth-protected-resource${normalizedPath}`);
  }
  candidateResourceUrls.push(`${origin}/.well-known/oauth-protected-resource`);

  let protectedResource: ProtectedResourceMetadata | null = null;
  for (const url of new Set(candidateResourceUrls)) {
    protectedResource = await fetchJsonSafe<ProtectedResourceMetadata>(url);
    if (protectedResource?.authorization_servers?.length) break;
  }

  const authorizationServer = protectedResource?.authorization_servers?.[0]?.replace(/\/+$/u, '') || origin;
  const asParsed = new URL(authorizationServer);
  const asPath = asParsed.pathname.replace(/\/+$/u, '');
  const asCandidates: string[] = [];
  if (asPath && asPath !== '/') {
    asCandidates.push(`${asParsed.origin}/.well-known/oauth-authorization-server${asPath}`);
    asCandidates.push(`${asParsed.origin}/.well-known/openid-configuration${asPath}`);
    asCandidates.push(`${authorizationServer}/.well-known/openid-configuration`);
  }
  asCandidates.push(`${asParsed.origin}/.well-known/oauth-authorization-server`);
  asCandidates.push(`${asParsed.origin}/.well-known/openid-configuration`);

  let asMeta: AuthorizationServerMetadata | null = null;
  for (const url of new Set(asCandidates)) {
    asMeta = await fetchJsonSafe<AuthorizationServerMetadata>(url);
    if (asMeta?.authorization_endpoint && asMeta?.token_endpoint) break;
  }

  if (!asMeta?.authorization_endpoint || !asMeta?.token_endpoint) {
    throw new Error(`未能从 ${origin} 发现标准的 MCP OAuth 2.1 授权端点（请检查服务地址是否正确或网络是否可达）`);
  }

  return {
    resource: protectedResource?.resource || endpointUrl,
    authorizationServer,
    authorizationEndpoint: asMeta.authorization_endpoint,
    tokenEndpoint: asMeta.token_endpoint,
    tokenEndpointAuthMethod: chooseTokenEndpointAuthMethod(asMeta.token_endpoint_auth_methods_supported),
    ...(asMeta.registration_endpoint ? { registrationEndpoint: asMeta.registration_endpoint } : {}),
    ...(asMeta.scopes_supported || protectedResource?.scopes_supported
      ? { scopesSupported: asMeta.scopes_supported ?? protectedResource?.scopes_supported }
      : {}),
    ...(headerScope ? { headerScope } : {}),
  };
}

/** RFC 7591 动态客户端注册，让用户无需去厂商后台手动建 OAuth App。 */
async function registerDynamicOAuthClient(
  registrationEndpoint: string,
  redirectUri: string,
  tokenEndpointAuthMethod: string,
): Promise<{ clientId: string; clientSecret?: string; tokenEndpointAuthMethod: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OAUTH_FETCH_TIMEOUT_MS);
  try {
    const response = await guardedMcpFetch(registrationEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'Knowria-MCP-OAuth/1.0',
      },
      body: JSON.stringify({
        client_name: 'Knowria',
        redirect_uris: [redirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: tokenEndpointAuthMethod,
      }),
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok) {
      if (response.status === 403) {
        throw new Error('该服务商的远程 OAuth 仅对白名单客户端开放自动注册（HTTP 403），请改用 API Token / 本机插件方式，或在「高级选项」填入自有 OAuth Client ID');
      }
      throw new Error(`动态注册客户端失败（HTTP ${response.status}）：${text.slice(0, 200)}`);
    }
    const parsed = JSON.parse(text) as {
      client_id?: string;
      client_secret?: string;
      token_endpoint_auth_method?: string;
    };
    if (!parsed.client_id) {
      throw new Error('OAuth 动态注册响应缺少 client_id');
    }
    return {
      clientId: parsed.client_id,
      ...(parsed.client_secret ? { clientSecret: parsed.client_secret } : {}),
      tokenEndpointAuthMethod: parsed.token_endpoint_auth_method || tokenEndpointAuthMethod,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function beginMcpOAuthFlow(params: {
  serverId: string;
  workspaceId: string;
  endpointUrl: string;
  redirectUri: string;
  savedClientId?: string | null;
  savedClientSecret?: string | null;
  requestedScope?: string | null;
}): Promise<{
  authorizationUrl: string;
  state: string;
  redirectUri: string;
  authorizationServer: string;
  clientId: string;
  clientSecret?: string;
}> {
  pruneExpiredSessions();
  const meta = await discoverOAuthMetadata(params.endpointUrl);

  let clientId = params.savedClientId?.trim() || '';
  let clientSecret = params.savedClientSecret?.trim() || undefined;
  let tokenEndpointAuthMethod = meta.tokenEndpointAuthMethod;

  if (!clientId) {
    if (!meta.registrationEndpoint) {
      throw new Error('该服务未开启自动客户端注册，请在「高级选项」中填写 OAuth Client ID 后重试');
    }
    const registered = await registerDynamicOAuthClient(
      meta.registrationEndpoint,
      params.redirectUri,
      tokenEndpointAuthMethod,
    );
    clientId = registered.clientId;
    clientSecret = registered.clientSecret;
    tokenEndpointAuthMethod = registered.tokenEndpointAuthMethod;
  }

  const { codeVerifier, codeChallenge } = generatePkcePair();
  const state = base64Url(randomBytes(24));
  const scope = params.requestedScope?.trim() || meta.headerScope || meta.scopesSupported?.join(' ') || undefined;

  const authUrl = new URL(meta.authorizationEndpoint);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', params.redirectUri);
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  authUrl.searchParams.set('resource', meta.resource);
  if (scope) authUrl.searchParams.set('scope', scope);

  pendingSessions.set(state, {
    state,
    serverId: params.serverId,
    workspaceId: params.workspaceId,
    endpointUrl: params.endpointUrl,
    resource: meta.resource,
    redirectUri: params.redirectUri,
    codeVerifier,
    tokenEndpoint: meta.tokenEndpoint,
    tokenEndpointAuthMethod,
    clientId,
    ...(clientSecret ? { clientSecret } : {}),
    ...(scope ? { scope } : {}),
    createdAt: Date.now(),
  });

  return {
    authorizationUrl: authUrl.toString(),
    state,
    redirectUri: params.redirectUri,
    authorizationServer: meta.authorizationServer,
    clientId,
    ...(clientSecret ? { clientSecret } : {}),
  };
}

export async function exchangeMcpOAuthCallback(query: URLSearchParams): Promise<{
  serverId: string;
  workspaceId: string;
  tokens: StoredMcpOAuthTokens;
}> {
  pruneExpiredSessions();
  const error = query.get('error');
  const errorDescription = query.get('error_description');
  const state = query.get('state')?.trim() ?? '';
  const code = query.get('code')?.trim() ?? '';

  const session = state ? pendingSessions.get(state) : undefined;
  if (state) pendingSessions.delete(state);

  if (error) {
    throw new Error(errorDescription ? `${error}：${errorDescription}` : `授权被取消或拒绝：${error}`);
  }
  if (!session) {
    throw new Error('授权会话已过期或无效，请回到 Knowria 重新点击「授权登录」');
  }
  if (!code) {
    throw new Error('回调参数缺少授权码 (code)');
  }

  const form = new URLSearchParams();
  form.set('grant_type', 'authorization_code');
  form.set('code', code);
  form.set('redirect_uri', session.redirectUri);
  form.set('code_verifier', session.codeVerifier);
  form.set('resource', session.resource);

  const tokenHeaders: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded',
    Accept: 'application/json',
    'User-Agent': 'Knowria-MCP-OAuth/1.0',
  };
  if (session.tokenEndpointAuthMethod === 'client_secret_basic' && session.clientSecret) {
    const basic = Buffer.from(`${session.clientId}:${session.clientSecret}`, 'utf8').toString('base64');
    tokenHeaders.Authorization = `Basic ${basic}`;
  } else {
    form.set('client_id', session.clientId);
    if (session.clientSecret) form.set('client_secret', session.clientSecret);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OAUTH_FETCH_TIMEOUT_MS);
  try {
    const response = await guardedMcpFetch(session.tokenEndpoint, {
      method: 'POST',
      headers: tokenHeaders,
      body: form.toString(),
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`换取访问令牌失败（HTTP ${response.status}）：${text.slice(0, 260)}`);
    }
    const data = JSON.parse(text) as {
      access_token?: string;
      refresh_token?: string;
      token_type?: string;
      expires_in?: number;
      scope?: string;
    };
    if (!data.access_token) {
      throw new Error('授权服务器未返回 access_token');
    }
    const expiresAt = typeof data.expires_in === 'number' && data.expires_in > 0
      ? new Date(Date.now() + data.expires_in * 1000).toISOString()
      : undefined;

    return {
      serverId: session.serverId,
      workspaceId: session.workspaceId,
      tokens: {
        accessToken: data.access_token,
        ...(data.refresh_token ? { refreshToken: data.refresh_token } : {}),
        tokenType: data.token_type || 'Bearer',
        ...(expiresAt ? { expiresAt } : {}),
        ...(data.scope || session.scope ? { scope: data.scope || session.scope } : {}),
        tokenEndpoint: session.tokenEndpoint,
        tokenEndpointAuthMethod: session.tokenEndpointAuthMethod,
        clientId: session.clientId,
        ...(session.clientSecret ? { clientSecret: session.clientSecret } : {}),
        resource: session.resource,
      },
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function refreshMcpOAuthTokens(tokens: StoredMcpOAuthTokens): Promise<StoredMcpOAuthTokens> {
  if (!tokens.refreshToken || !tokens.tokenEndpoint || !tokens.clientId) {
    throw new Error('缺少 refresh_token，请重新授权登录');
  }
  const form = new URLSearchParams();
  form.set('grant_type', 'refresh_token');
  form.set('refresh_token', tokens.refreshToken);
  if (tokens.resource) form.set('resource', tokens.resource);

  const tokenHeaders: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded',
    Accept: 'application/json',
    'User-Agent': 'Knowria-MCP-OAuth/1.0',
  };
  if (tokens.tokenEndpointAuthMethod === 'client_secret_basic' && tokens.clientSecret) {
    const basic = Buffer.from(`${tokens.clientId}:${tokens.clientSecret}`, 'utf8').toString('base64');
    tokenHeaders.Authorization = `Basic ${basic}`;
  } else {
    form.set('client_id', tokens.clientId);
    if (tokens.clientSecret) form.set('client_secret', tokens.clientSecret);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OAUTH_FETCH_TIMEOUT_MS);
  try {
    const response = await guardedMcpFetch(tokens.tokenEndpoint, {
      method: 'POST',
      headers: tokenHeaders,
      body: form.toString(),
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`刷新授权令牌失败（HTTP ${response.status}）：${text.slice(0, 200)}`);
    }
    const data = JSON.parse(text) as {
      access_token?: string;
      refresh_token?: string;
      token_type?: string;
      expires_in?: number;
      scope?: string;
    };
    if (!data.access_token) throw new Error('刷新响应缺少 access_token');
    const expiresAt = typeof data.expires_in === 'number' && data.expires_in > 0
      ? new Date(Date.now() + data.expires_in * 1000).toISOString()
      : undefined;

    return {
      ...tokens,
      accessToken: data.access_token,
      refreshToken: data.refresh_token || tokens.refreshToken,
      tokenType: data.token_type || tokens.tokenType || 'Bearer',
      ...(expiresAt ? { expiresAt } : {}),
      ...(data.scope ? { scope: data.scope } : {}),
    };
  } finally {
    clearTimeout(timer);
  }
}
