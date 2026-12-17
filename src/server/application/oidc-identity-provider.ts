import type { IncomingMessage } from 'node:http';
import { createRemoteJWKSet, customFetch, errors, jwtVerify, type FetchImplementation, type RemoteJWKSet } from 'jose';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { AccessControlError } from './access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { RequestIdentity, RequestIdentityProvider } from './access-control-service.ts';

const MAX_ACCESS_TOKEN_LENGTH = 16 * 1024;
const MAX_JWKS_RESPONSE_BYTES = 1024 * 1024;

export interface OidcIdentityProviderConfig {
  issuer: string;
  audience: string[];
  jwksUrl: string;
  instanceAdminSubjects: string[];
}

class IdentityKeyServiceError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'IdentityKeyServiceError';
  }
}

/** 限制远端 JWKS 响应大小，避免认证服务返回异常大的密钥集占用内存。 */
const boundedJwksFetch: FetchImplementation = async (url, options) => {
  let response: Response;
  try {
    response = await fetch(url, options);
  } catch (error) {
    throw new IdentityKeyServiceError('获取 OIDC 公钥失败', { cause: error });
  }
  if (!response.ok) throw new IdentityKeyServiceError(`OIDC 公钥服务返回 HTTP ${response.status}`);
  if (!response.body) return new Response(null, { status: response.status, statusText: response.statusText });

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let byteLength = 0;
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      byteLength += result.value.byteLength;
      if (byteLength > MAX_JWKS_RESPONSE_BYTES) {
        await reader.cancel('JWKS 响应超过安全大小限制').catch(() => undefined);
        throw new IdentityKeyServiceError('OIDC 公钥响应超过 1 MiB 限制');
      }
      chunks.push(result.value);
    }
  } catch (error) {
    await reader.cancel(error).catch(() => undefined);
    if (error instanceof IdentityKeyServiceError) throw error;
    throw new IdentityKeyServiceError('读取 OIDC 公钥响应失败', { cause: error });
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(byteLength);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: { 'content-type': response.headers.get('content-type') ?? 'application/json' },
  });
};

function validateProviderConfig(config: OidcIdentityProviderConfig): { issuer: string; jwksUrl: URL; audience: string[]; adminSubjects: Set<string> } {
  if (!config.issuer.trim() || config.audience.length === 0 || config.audience.some(value => !value.trim())) {
    throw new Error('OIDC 身份提供器必须配置签发者和至少一个 audience');
  }
  let issuerUrl: URL;
  let jwksUrl: URL;
  try {
    issuerUrl = new URL(config.issuer);
    jwksUrl = new URL(config.jwksUrl);
  } catch (error) {
    throw new Error('OIDC issuer 或 JWKS URL 格式无效', { cause: error });
  }
  const isLocalHttp = (url: URL): boolean => url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((issuerUrl.protocol !== 'https:' && !isLocalHttp(issuerUrl)) || issuerUrl.username || issuerUrl.password || issuerUrl.search || issuerUrl.hash) {
    throw new Error('OIDC issuer 必须使用 HTTPS，且不能包含凭据、查询参数或片段');
  }
  if ((jwksUrl.protocol !== 'https:' && !isLocalHttp(jwksUrl)) || jwksUrl.username || jwksUrl.password || jwksUrl.hash) {
    throw new Error('OIDC JWKS URL 必须使用 HTTPS，且不能包含凭据或片段');
  }
  return {
    issuer: config.issuer,
    jwksUrl,
    audience: config.audience,
    adminSubjects: new Set(config.instanceAdminSubjects),
  };
}

function readBearerToken(request: IncomingMessage): string | undefined {
  const value = request.headers.authorization;
  if (typeof value !== 'string') return undefined;
  const match = /^Bearer ([A-Za-z0-9._~-]+)$/iu.exec(value.trim());
  if (!match) return undefined;
  const token = match[1]!;
  if (token.length > MAX_ACCESS_TOKEN_LENGTH) return undefined;
  return token;
}

/** 仅接受验证过签名、issuer、audience、subject 和有效期的 OIDC JWT。 */
export function createOidcIdentityProvider(config: OidcIdentityProviderConfig): RequestIdentityProvider {
  const validated = validateProviderConfig(config);
  const jwks: RemoteJWKSet = createRemoteJWKSet(validated.jwksUrl, {
    timeoutDuration: 5_000,
    cooldownDuration: 30_000,
    cacheMaxAge: 5 * 60_000,
    [customFetch]: boundedJwksFetch,
  });

  return async (request): Promise<RequestIdentity | undefined> => {
    const token = readBearerToken(request);
    if (!token) return undefined;
    try {
      const { payload, protectedHeader } = await jwtVerify(token, jwks, {
        issuer: validated.issuer,
        audience: validated.audience,
        algorithms: ['RS256', 'PS256', 'ES256'],
        requiredClaims: ['exp', 'sub'],
        clockTolerance: 30,
      });
      if (protectedHeader.typ && protectedHeader.typ !== 'JWT' && protectedHeader.typ !== 'at+jwt') return undefined;
      if (typeof payload.sub !== 'string' || !payload.sub.trim()) return undefined;
      const name = typeof payload.name === 'string' ? payload.name
        : typeof payload.preferred_username === 'string' ? payload.preferred_username
          : undefined;
      return {
        userId: payload.sub,
        ...(name ? { displayName: name } : {}),
        isInstanceAdmin: validated.adminSubjects.has(payload.sub),
      };
    } catch (error) {
      if (error instanceof IdentityKeyServiceError || (error instanceof errors.JOSEError && error.code === 'ERR_JWKS_TIMEOUT')) {
        throw new AccessControlError('认证公钥服务暂时不可用', 503, { cause: error });
      }
      return undefined;
    }
  };
}
