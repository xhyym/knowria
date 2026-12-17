const MAX_TOKEN_LENGTH = 16_384;
const AUTH_PENDING_KEY = 'knowria.oidc.pending';

export interface OidcAuthConfiguration {
  enabled: boolean;
  issuer?: string;
  clientId?: string;
  audience: string[];
}

interface PendingLogin {
  state: string;
  verifier: string;
  redirectUri: string;
  returnUrl: string;
  issuer: string;
  clientId: string;
  audience: string[];
  tokenEndpoint: string;
}

interface AccessTokenRecord {
  value: string;
  expiresAt: number;
  refreshToken?: string;
  issuer: string;
  clientId: string;
  audience: string[];
  tokenEndpoint: string;
}

interface AccessTokenContext {
  issuer: string;
  clientId: string;
  audience: string[];
  tokenEndpoint: string;
  refreshToken?: string;
}

let currentAccessToken: AccessTokenRecord | undefined;
let refreshInFlight: Promise<string | undefined> | undefined;

function encodeBase64Url(value: Uint8Array): string {
  let binary = '';
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

function randomBase64Url(byteLength: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return encodeBase64Url(bytes);
}

function assertTrustedEndpoint(value: string, label: string, options: { allowQuery?: boolean } = {}): URL {
  let url: URL;
  try { url = new URL(value); }
  catch (error) { throw new Error(`${label}地址无效`, { cause: error }); }
  const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !localHttp) || url.username || url.password || (!options.allowQuery && url.search) || url.hash) {
    throw new Error(`${label}必须使用 HTTPS，且不能包含凭据或片段${options.allowQuery ? '' : '，也不能包含查询参数'}`);
  }
  return url;
}

/** 只保留同源的登录返回位置，避免 OIDC 回调形成开放重定向。 */
function getSafeReturnUrl(value: unknown): string {
  if (typeof value !== 'string' || value.length > 4096) return window.location.pathname;
  try {
    const parsed = new URL(value, window.location.origin);
    if (parsed.origin !== window.location.origin) return window.location.pathname;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return window.location.pathname;
  }
}

function getCurrentReturnUrl(): string {
  const currentUrl = new URL(window.location.href);
  for (const key of ['code', 'state', 'error', 'error_description', 'iss', 'session_state']) {
    currentUrl.searchParams.delete(key);
  }
  return getSafeReturnUrl(`${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`);
}

async function readJsonResponse(response: Response, operation: string): Promise<Record<string, unknown>> {
  if (!response.ok) throw new Error(`${operation}失败（HTTP ${response.status}）`);
  let value: unknown;
  try { value = await response.json(); }
  catch (error) { throw new Error(`${operation}返回无效 JSON`, { cause: error }); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${operation}返回格式无效`);
  return value as Record<string, unknown>;
}

async function discoverIssuer(issuer: string): Promise<{ authorizationEndpoint: string; tokenEndpoint: string }> {
  const issuerUrl = assertTrustedEndpoint(issuer, 'OIDC issuer');
  const discoveryUrl = new URL('.well-known/openid-configuration', issuerUrl.href.endsWith('/') ? issuerUrl : `${issuerUrl.href}/`);
  let response: Response;
  try { response = await fetch(discoveryUrl, { signal: AbortSignal.timeout(10_000), credentials: 'omit' }); }
  catch (error) { throw new Error('连接 OIDC 登录服务失败', { cause: error }); }
  const document = await readJsonResponse(response, '读取 OIDC 配置');
  if (document.issuer !== issuer) throw new Error('OIDC 服务返回的 issuer 与配置不一致');
  if (typeof document.authorization_endpoint !== 'string' || typeof document.token_endpoint !== 'string') {
    throw new Error('OIDC 配置缺少授权端点或令牌端点');
  }
  return {
    authorizationEndpoint: assertTrustedEndpoint(document.authorization_endpoint, 'OIDC 授权端点', { allowQuery: true }).href,
    tokenEndpoint: assertTrustedEndpoint(document.token_endpoint, 'OIDC 令牌端点', { allowQuery: true }).href,
  };
}

export async function beginOidcLogin(configuration: OidcAuthConfiguration): Promise<void> {
  if (!configuration.enabled || !configuration.issuer || !configuration.clientId) throw new Error('此 Knowria 实例没有启用 OIDC 登录');
  assertTrustedEndpoint(configuration.issuer, 'OIDC issuer');
  const issuer = configuration.issuer.trim();
  const endpoints = await discoverIssuer(issuer);
  const state = randomBase64Url(32);
  const verifier = randomBase64Url(48);
  const challengeBytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const redirectUri = `${window.location.origin}${window.location.pathname}`;
  const pending: PendingLogin = {
    state,
    verifier,
    redirectUri,
    returnUrl: getCurrentReturnUrl(),
    issuer,
    clientId: configuration.clientId,
    audience: configuration.audience,
    tokenEndpoint: endpoints.tokenEndpoint,
  };
  sessionStorage.setItem(AUTH_PENDING_KEY, JSON.stringify(pending));
  const authorizeUrl = new URL(endpoints.authorizationEndpoint);
  authorizeUrl.searchParams.set('client_id', configuration.clientId);
  authorizeUrl.searchParams.set('redirect_uri', redirectUri);
  authorizeUrl.searchParams.set('response_type', 'code');
  authorizeUrl.searchParams.set('scope', 'openid profile offline_access');
  authorizeUrl.searchParams.set('state', state);
  authorizeUrl.searchParams.set('code_challenge', encodeBase64Url(new Uint8Array(challengeBytes)));
  authorizeUrl.searchParams.set('code_challenge_method', 'S256');
  if (configuration.audience.length === 1) authorizeUrl.searchParams.set('resource', configuration.audience[0]!);
  window.location.assign(authorizeUrl.href);
}

async function exchangeToken(endpoint: string, body: URLSearchParams): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(assertTrustedEndpoint(endpoint, 'OIDC 令牌端点', { allowQuery: true }), {
      method: 'POST',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) { throw new Error('连接 OIDC 令牌服务失败', { cause: error }); }
  if (!response.ok) {
    const details = (await response.text().catch(() => '')).slice(0, 500);
    throw new Error(`OIDC 令牌请求失败（HTTP ${response.status}）${details ? `：${details}` : ''}`);
  }
  try {
    const value: unknown = await response.json();
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('令牌响应必须是对象');
    return value as Record<string, unknown>;
  } catch (error) { throw new Error('OIDC 令牌服务返回了无效 JSON', { cause: error }); }
}

async function saveTokenResponse(response: Record<string, unknown>, context: AccessTokenContext): Promise<void> {
  if (typeof response.access_token !== 'string' || !response.access_token.trim() || response.access_token.length > MAX_TOKEN_LENGTH) throw new Error('OIDC 服务没有返回有效的 access token');
  if (typeof response.token_type !== 'string' || response.token_type.toLowerCase() !== 'bearer') throw new Error('OIDC access token 类型必须是 Bearer');
  const expiresIn = typeof response.expires_in === 'number' && Number.isFinite(response.expires_in)
    ? Math.max(30, Math.min(response.expires_in, 86_400))
    : 3600;
  const refreshToken = typeof response.refresh_token === 'string' && response.refresh_token.length <= MAX_TOKEN_LENGTH
    ? response.refresh_token
    : context.refreshToken;
  currentAccessToken = {
    value: response.access_token,
    expiresAt: Date.now() + expiresIn * 1000,
    ...(refreshToken ? { refreshToken } : {}),
    issuer: context.issuer,
    clientId: context.clientId,
    audience: context.audience,
    tokenEndpoint: context.tokenEndpoint,
  };
}

/** 校验 OAuth state 后使用 PKCE verifier 交换 access token，不持久化 token 到浏览器存储。 */
export async function completeOidcCallback(): Promise<boolean> {
  const callbackUrl = new URL(window.location.href);
  const code = callbackUrl.searchParams.get('code');
  const returnedState = callbackUrl.searchParams.get('state');
  const providerError = callbackUrl.searchParams.get('error');
  if (!code && !returnedState && !providerError) return false;

  const pendingJson = sessionStorage.getItem(AUTH_PENDING_KEY);
  sessionStorage.removeItem(AUTH_PENDING_KEY);
  if (!pendingJson) {
    window.history.replaceState(null, '', `${callbackUrl.pathname}${callbackUrl.hash}`);
    throw new Error('OIDC 登录状态已失效，请重新登录');
  }

  let pending: PendingLogin;
  try { pending = JSON.parse(pendingJson) as PendingLogin; }
  catch (error) {
    window.history.replaceState(null, '', `${callbackUrl.pathname}${callbackUrl.hash}`);
    throw new Error('OIDC 登录状态损坏，请重新登录', { cause: error });
  }
  if (pending.state !== returnedState) {
    window.history.replaceState(null, '', getSafeReturnUrl(pending.returnUrl));
    throw new Error('OIDC state 校验失败，请重新登录');
  }
  const returnUrl = getSafeReturnUrl(pending.returnUrl);
  window.history.replaceState(null, '', returnUrl);
  if (providerError) throw new Error(`OIDC 登录失败：${providerError.slice(0, 160)}`);
  if (!code || !returnedState) throw new Error('OIDC 登录响应缺少必要参数');
  if (code.length > 4096 || !pending.verifier || !pending.tokenEndpoint) throw new Error('OIDC 授权码或登录状态无效');
  const response = await exchangeToken(pending.tokenEndpoint, new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    client_id: pending.clientId,
    redirect_uri: pending.redirectUri,
    code_verifier: pending.verifier,
  }));
  await saveTokenResponse(response, pending);
  return true;
}

export function hasOidcAccessToken(): boolean {
  return Boolean(currentAccessToken && currentAccessToken.expiresAt > Date.now());
}

/** access token 仅保存在内存，失效后使用短时运行内的 refresh token 更新。 */
export async function getOidcAccessToken(): Promise<string | undefined> {
  if (!currentAccessToken) return undefined;
  if (currentAccessToken.expiresAt > Date.now() + 30_000) return currentAccessToken.value;
  const refreshToken = currentAccessToken.refreshToken;
  if (!refreshToken) {
    currentAccessToken = undefined;
    return undefined;
  }
  if (refreshInFlight) return refreshInFlight;
  const record = currentAccessToken;
  const body = new URLSearchParams();
  body.set('grant_type', 'refresh_token');
  body.set('refresh_token', refreshToken);
  body.set('client_id', record.clientId);
  const refreshPromise = (async (): Promise<string | undefined> => {
    const response = await exchangeToken(record.tokenEndpoint, body);
    if (currentAccessToken !== record) return currentAccessToken?.value;
    await saveTokenResponse(response, {
      issuer: record.issuer,
      clientId: record.clientId,
      audience: record.audience,
      tokenEndpoint: record.tokenEndpoint,
      refreshToken,
    });
    return currentAccessToken?.value;
  })();
  refreshInFlight = refreshPromise;
  try {
    return await refreshPromise;
  } catch (error) {
    if (currentAccessToken === record) currentAccessToken = undefined;
    throw new Error('OIDC access token 刷新失败，请重新登录', { cause: error });
  } finally {
    if (refreshInFlight === refreshPromise) refreshInFlight = undefined;
  }
}

export function clearOidcAccessToken(): void {
  currentAccessToken = undefined;
}
