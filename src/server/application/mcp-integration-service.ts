import { createHash, randomBytes, randomUUID } from 'node:crypto';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type {
  ApiKeyRecord,
  ApiKeyScope,
  CreateApiKeyRequest,
  CreatedApiKeyResult,
  CreateMcpServerRequest,
  McpAuthType,
  McpDiscoveredTool,
  McpDomainCategory,
  McpOAuthStartResult,
  McpOAuthStatus,
  McpServerRecord,
  McpServerTestResult,
  UpdateMcpServerRequest,
} from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { AccessControlError } from './access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { deleteCredential, getCredential, setCredential } from '../credential-store.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { discoverMcpTools, invokeMcpTool, type McpClientTarget } from '../mcp/client.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import {
  beginMcpOAuthFlow,
  exchangeMcpOAuthCallback,
  refreshMcpOAuthTokens,
  type StoredMcpOAuthTokens,
} from '../mcp/oauth.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { mcpIntegrationRepository } from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { StoredApiKey } from '../repositories/mcp-integration-repository.ts';

const VALID_CATEGORIES = new Set<McpDomainCategory>(['office', 'search', 'finance', 'legal', 'education', 'engineering', 'custom']);
const VALID_AUTH_TYPES = new Set<McpAuthType>(['none', 'token', 'oauth']);

function headersCredentialKey(serverId: string): string {
  return `mcp:server:${serverId}:headers`;
}

function envCredentialKey(serverId: string): string {
  return `mcp:server:${serverId}:env`;
}

function oauthTokensCredentialKey(serverId: string): string {
  return `mcp:server:${serverId}:oauth_tokens`;
}

function oauthClientSecretCredentialKey(serverId: string): string {
  return `mcp:server:${serverId}:oauth_client_secret`;
}

function readStoredOAuthTokens(serverId: string): StoredMcpOAuthTokens | null {
  const raw = getCredential(oauthTokensCredentialKey(serverId));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredMcpOAuthTokens;
    return parsed?.accessToken ? parsed : null;
  } catch {
    return null;
  }
}

function writeStoredOAuthTokens(serverId: string, tokens: StoredMcpOAuthTokens | null): void {
  if (!tokens) {
    deleteCredential(oauthTokensCredentialKey(serverId));
    return;
  }
  setCredential(oauthTokensCredentialKey(serverId), JSON.stringify(tokens));
}

function normalizeStringMap(raw: Record<string, string> | undefined): Record<string, string> {
  if (!raw || typeof raw !== 'object') return {};
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    const k = key.trim();
    const v = typeof value === 'string' ? value.trim() : '';
    if (!k || !v) continue;
    result[k] = v;
  }
  return result;
}

function readSecretMap(credentialKey: string): Record<string, string> {
  const raw = getCredential(credentialKey);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? normalizeStringMap(parsed as Record<string, string>)
      : {};
  } catch {
    return {};
  }
}

function writeSecretMap(credentialKey: string, map: Record<string, string>): void {
  if (Object.keys(map).length === 0) {
    deleteCredential(credentialKey);
    return;
  }
  setCredential(credentialKey, JSON.stringify(map));
}

function normalizeStringList(items: unknown, maxItems = 100): string[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= maxItems) break;
  }
  return out;
}

function validateServerTarget(transport: 'http' | 'stdio', endpointUrl?: string, command?: string): void {
  if (transport === 'http') {
    const url = endpointUrl?.trim();
    if (!url) throw new Error('HTTP 类型 MCP 扩展必须填写端点 URL');
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new Error('MCP 端点 URL 格式不正确');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('MCP 端点仅支持 http:// 或 https://');
    }
  } else {
    const cmd = command?.trim();
    if (!cmd) throw new Error('Stdio 类型 MCP 扩展必须填写启动命令（如 npx / node / python）');
    if (/[\r\n\0]/u.test(cmd)) throw new Error('启动命令包含非法字符');
  }
}

export interface McpManageOptions {
  /** Stdio 扩展会在服务端启动进程，只有实例管理员可以配置或测试。 */
  allowStdio: boolean;
}

function assertStdioAllowed(options: McpManageOptions, ...transports: string[]): void {
  if (!options.allowStdio && transports.some(transport => transport !== 'http')) {
    throw new AccessControlError('本地命令（Stdio）类型的 MCP 扩展会在服务端执行程序，仅实例管理员可以配置或测试', 403);
  }
}

async function buildClientTargetAsync(server: McpServerRecord): Promise<McpClientTarget> {
  const headers = readSecretMap(headersCredentialKey(server.id));

  if (server.transport === 'http' && server.authType === 'oauth') {
    let tokens = readStoredOAuthTokens(server.id);
    if (!tokens?.accessToken) {
      throw new Error('该扩展尚未完成账号授权登录，请先点击「授权登录」');
    }
    const expiresAtMs = tokens.expiresAt ? Date.parse(tokens.expiresAt) : Number.NaN;
    const isNearExpiry = Number.isFinite(expiresAtMs) && expiresAtMs - Date.now() <= 60_000;
    if (isNearExpiry) {
      if (tokens.refreshToken) {
        try {
          tokens = await refreshMcpOAuthTokens(tokens);
          writeStoredOAuthTokens(server.id, tokens);
          await mcpIntegrationRepository.saveMcpServer({
            ...server,
            endpointUrl: server.endpointUrl ?? null,
            command: server.command ?? null,
            oauthStatus: 'authorized',
            oauthExpiresAt: tokens.expiresAt ?? null,
            oauthScope: tokens.scope ?? server.oauthScope ?? null,
            updatedAt: new Date().toISOString(),
          });
        } catch (error) {
          await mcpIntegrationRepository.saveMcpServer({
            ...server,
            endpointUrl: server.endpointUrl ?? null,
            command: server.command ?? null,
            oauthStatus: 'expired',
            lastError: error instanceof Error ? error.message.slice(0, 500) : '授权令牌刷新失败',
            updatedAt: new Date().toISOString(),
          });
          throw new Error('账号授权已过期且自动续期失败，请重新点击「授权登录」');
        }
      } else {
        await mcpIntegrationRepository.saveMcpServer({
          ...server,
          endpointUrl: server.endpointUrl ?? null,
          command: server.command ?? null,
          oauthStatus: 'expired',
          updatedAt: new Date().toISOString(),
        });
        throw new Error('账号授权已过期，请重新点击「授权登录」');
      }
    }
    headers.Authorization = `${tokens.tokenType || 'Bearer'} ${tokens.accessToken}`;
  }

  return {
    transport: server.transport,
    ...(server.endpointUrl ? { endpointUrl: server.endpointUrl } : {}),
    ...(server.command ? { command: server.command } : {}),
    args: server.args,
    headers,
    env: readSecretMap(envCredentialKey(server.id)),
  };
}

export async function listWorkspaceMcpServers(workspaceId: string): Promise<McpServerRecord[]> {
  return mcpIntegrationRepository.listMcpServers(workspaceId);
}

export async function createWorkspaceMcpServer(workspaceId: string, input: CreateMcpServerRequest, options: McpManageOptions): Promise<McpServerRecord> {
  const name = input.name?.trim();
  if (!name || name.length > 80) throw new Error('MCP 扩展名称不能为空且不超过 80 字');
  const category: McpDomainCategory = VALID_CATEGORIES.has(input.category) ? input.category : 'custom';
  const transport = input.transport === 'stdio' ? 'stdio' : 'http';
  assertStdioAllowed(options, transport);
  validateServerTarget(transport, input.endpointUrl, input.command);

  const id = randomUUID();
  const now = new Date().toISOString();
  const headers = normalizeStringMap(input.headers);
  const env = normalizeStringMap(input.env);
  const inferredAuthType: McpAuthType =
    input.authType && VALID_AUTH_TYPES.has(input.authType)
      ? (transport === 'stdio' && input.authType === 'oauth' ? 'token' : input.authType)
      : (Object.keys(headers).length > 0 || Object.keys(env).length > 0 ? 'token' : 'none');

  if (Object.keys(headers).length > 0) writeSecretMap(headersCredentialKey(id), headers);
  if (Object.keys(env).length > 0) writeSecretMap(envCredentialKey(id), env);
  if (input.oauthClientSecret?.trim()) {
    setCredential(oauthClientSecretCredentialKey(id), input.oauthClientSecret.trim());
  }

  return mcpIntegrationRepository.saveMcpServer({
    id,
    workspaceId,
    name,
    description: (input.description ?? '').trim().slice(0, 400),
    category,
    transport,
    authType: inferredAuthType,
    oauthStatus: 'unauthenticated',
    oauthExpiresAt: null,
    oauthScope: input.oauthScope?.trim() || null,
    oauthClientId: input.oauthClientId?.trim() || null,
    enabled: input.enabled !== false,
    endpointUrl: transport === 'http' ? input.endpointUrl?.trim() : null,
    command: transport === 'stdio' ? input.command?.trim() : null,
    args: transport === 'stdio' ? normalizeStringList(input.args, 40) : [],
    headerNames: Object.keys(headers),
    envKeys: Object.keys(env),
    boundKnowledgeBaseIds: normalizeStringList(input.boundKnowledgeBaseIds, 50),
    enabledTools: normalizeStringList(input.enabledTools, 200),
    requireConfirmation: input.requireConfirmation !== false,
    discoveredTools: [],
    lastConnectedAt: null,
    lastError: null,
    createdAt: now,
    updatedAt: now,
  });
}

export async function updateWorkspaceMcpServer(
  workspaceId: string,
  id: string,
  input: UpdateMcpServerRequest,
  options: McpManageOptions,
): Promise<McpServerRecord | undefined> {
  const existing = await mcpIntegrationRepository.findMcpServer(workspaceId, id);
  if (!existing) return undefined;

  const name = input.name !== undefined ? input.name.trim() : existing.name;
  if (!name || name.length > 80) throw new Error('MCP 扩展名称不能为空且不超过 80 字');
  const category: McpDomainCategory = input.category && VALID_CATEGORIES.has(input.category) ? input.category : existing.category;
  const transport = input.transport === undefined ? existing.transport : input.transport === 'stdio' ? 'stdio' : 'http';
  assertStdioAllowed(options, existing.transport, transport);
  const endpointUrl = input.endpointUrl !== undefined ? input.endpointUrl.trim() : existing.endpointUrl;
  const command = input.command !== undefined ? input.command.trim() : existing.command;
  validateServerTarget(transport, endpointUrl, command);

  const authType: McpAuthType =
    input.authType && VALID_AUTH_TYPES.has(input.authType)
      ? (transport === 'stdio' && input.authType === 'oauth' ? 'token' : input.authType)
      : existing.authType;

  let headerNames = existing.headerNames;
  if (input.headers !== undefined) {
    const nextHeaders = normalizeStringMap(input.headers);
    writeSecretMap(headersCredentialKey(id), nextHeaders);
    headerNames = Object.keys(nextHeaders);
  }
  let envKeys = existing.envKeys;
  if (input.env !== undefined) {
    const nextEnv = normalizeStringMap(input.env);
    writeSecretMap(envCredentialKey(id), nextEnv);
    envKeys = Object.keys(nextEnv);
  }
  if (input.oauthClientSecret !== undefined) {
    const trimmed = input.oauthClientSecret.trim();
    if (trimmed) setCredential(oauthClientSecretCredentialKey(id), trimmed);
    else deleteCredential(oauthClientSecretCredentialKey(id));
  }

  let oauthStatus: McpOAuthStatus = existing.oauthStatus;
  let oauthExpiresAt = existing.oauthExpiresAt ?? null;
  if (authType !== 'oauth' && existing.authType === 'oauth') {
    writeStoredOAuthTokens(id, null);
    oauthStatus = 'unauthenticated';
    oauthExpiresAt = null;
  }

  return mcpIntegrationRepository.saveMcpServer({
    id: existing.id,
    workspaceId: existing.workspaceId,
    name,
    description: input.description !== undefined ? input.description.trim().slice(0, 400) : existing.description,
    category,
    transport,
    authType,
    oauthStatus,
    oauthExpiresAt,
    oauthScope: input.oauthScope !== undefined ? (input.oauthScope.trim() || null) : (existing.oauthScope ?? null),
    oauthClientId: input.oauthClientId !== undefined ? (input.oauthClientId.trim() || null) : (existing.oauthClientId ?? null),
    enabled: input.enabled !== undefined ? Boolean(input.enabled) : existing.enabled,
    endpointUrl: transport === 'http' ? (endpointUrl || null) : null,
    command: transport === 'stdio' ? (command || null) : null,
    args: transport === 'stdio'
      ? (input.args !== undefined ? normalizeStringList(input.args, 40) : existing.args)
      : [],
    headerNames,
    envKeys,
    boundKnowledgeBaseIds: input.boundKnowledgeBaseIds !== undefined
      ? normalizeStringList(input.boundKnowledgeBaseIds, 50)
      : existing.boundKnowledgeBaseIds,
    enabledTools: input.enabledTools !== undefined
      ? normalizeStringList(input.enabledTools, 200)
      : existing.enabledTools,
    requireConfirmation: input.requireConfirmation !== undefined
      ? Boolean(input.requireConfirmation)
      : existing.requireConfirmation,
    discoveredTools: existing.discoveredTools,
    lastConnectedAt: existing.lastConnectedAt ?? null,
    lastError: existing.lastError ?? null,
    createdAt: existing.createdAt,
    updatedAt: new Date().toISOString(),
  });
}

export async function deleteWorkspaceMcpServer(workspaceId: string, id: string): Promise<boolean> {
  const deleted = await mcpIntegrationRepository.deleteMcpServer(workspaceId, id);
  if (deleted) {
    deleteCredential(headersCredentialKey(id));
    deleteCredential(envCredentialKey(id));
    deleteCredential(oauthTokensCredentialKey(id));
    deleteCredential(oauthClientSecretCredentialKey(id));
  }
  return deleted;
}

/** 发起标准 MCP OAuth 2.1 (PKCE + 动态客户端注册) 授权登录，返回跳转 URL。 */
export async function startWorkspaceMcpOAuth(
  workspaceId: string,
  id: string,
  redirectUri: string,
): Promise<McpOAuthStartResult> {
  const server = await mcpIntegrationRepository.findMcpServer(workspaceId, id);
  if (!server) throw new Error('MCP 扩展不存在');
  if (server.transport !== 'http' || !server.endpointUrl) {
    throw new Error('仅远程 HTTP MCP 扩展支持账号授权登录 (OAuth 2.1)');
  }

  const savedClientSecret = getCredential(oauthClientSecretCredentialKey(id));
  const started = await beginMcpOAuthFlow({
    serverId: server.id,
    workspaceId: server.workspaceId,
    endpointUrl: server.endpointUrl,
    redirectUri,
    savedClientId: server.oauthClientId,
    savedClientSecret,
    requestedScope: server.oauthScope,
  });

  if (started.clientId && started.clientId !== server.oauthClientId) {
    await mcpIntegrationRepository.saveMcpServer({
      ...server,
      authType: 'oauth',
      oauthClientId: started.clientId,
      endpointUrl: server.endpointUrl ?? null,
      command: server.command ?? null,
      updatedAt: new Date().toISOString(),
    });
  }
  if (started.clientSecret && started.clientSecret !== savedClientSecret) {
    setCredential(oauthClientSecretCredentialKey(id), started.clientSecret);
  }

  return {
    authorizationUrl: started.authorizationUrl,
    state: started.state,
    redirectUri: started.redirectUri,
    authorizationServer: started.authorizationServer,
  };
}

/** 处理第三方 OAuth 回调：换取令牌、加密落盘并立即探测 MCP 工具列表。 */
export async function completeWorkspaceMcpOAuthCallback(query: URLSearchParams): Promise<{
  serverId: string;
  serverName: string;
  toolCount: number;
}> {
  const { serverId, workspaceId, tokens } = await exchangeMcpOAuthCallback(query);
  const server = await mcpIntegrationRepository.findMcpServer(workspaceId, serverId);
  if (!server) throw new Error('关联的 MCP 扩展已不存在');

  writeStoredOAuthTokens(serverId, tokens);
  const now = new Date().toISOString();
  await mcpIntegrationRepository.saveMcpServer({
    ...server,
    authType: 'oauth',
    oauthStatus: 'authorized',
    oauthExpiresAt: tokens.expiresAt ?? null,
    oauthScope: tokens.scope ?? server.oauthScope ?? null,
    oauthClientId: tokens.clientId ?? server.oauthClientId ?? null,
    endpointUrl: server.endpointUrl ?? null,
    command: server.command ?? null,
    lastError: null,
    updatedAt: now,
  });

  // 授权成功后顺手拉取一次可用工具列表（即便暂未连通也不影响令牌已保存）
  let toolCount = server.discoveredTools.length;
  try {
    const testResult = await testWorkspaceMcpServer(workspaceId, serverId, { allowStdio: false });
    toolCount = testResult.tools.length;
  } catch {
    // 忽略自动测试失败，用户可在面板中重试检测
  }

  return { serverId, serverName: server.name, toolCount };
}

/** 退出当前扩展的 OAuth 账号登录并清除加密令牌。 */
export async function disconnectWorkspaceMcpOAuth(workspaceId: string, id: string): Promise<McpServerRecord | undefined> {
  const server = await mcpIntegrationRepository.findMcpServer(workspaceId, id);
  if (!server) return undefined;
  writeStoredOAuthTokens(id, null);
  return mcpIntegrationRepository.saveMcpServer({
    ...server,
    endpointUrl: server.endpointUrl ?? null,
    command: server.command ?? null,
    oauthStatus: 'unauthenticated',
    oauthExpiresAt: null,
    updatedAt: new Date().toISOString(),
  });
}

/** 测试连通性并刷新已发现的工具列表，写入数据库供 Harness 和前端白名单勾选使用。 */
export async function testWorkspaceMcpServer(workspaceId: string, id: string, options: McpManageOptions, signal?: AbortSignal): Promise<McpServerTestResult> {
  const server = await mcpIntegrationRepository.findMcpServer(workspaceId, id);
  if (!server) throw new Error('MCP 扩展不存在');
  assertStdioAllowed(options, server.transport);
  const startedAt = performance.now();
  try {
    const target = await buildClientTargetAsync(server);
    const { info, tools } = await discoverMcpTools(target, signal);
    const now = new Date().toISOString();
    await mcpIntegrationRepository.saveMcpServer({
      ...server,
      endpointUrl: server.endpointUrl ?? null,
      command: server.command ?? null,
      discoveredTools: tools,
      lastConnectedAt: now,
      lastError: null,
      updatedAt: now,
    });
    return {
      ok: true,
      ...(info.serverName ? { serverName: info.serverName } : {}),
      ...(info.serverVersion ? { serverVersion: info.serverVersion } : {}),
      tools,
      durationMs: Math.round(performance.now() - startedAt),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await mcpIntegrationRepository.saveMcpServer({
      ...server,
      endpointUrl: server.endpointUrl ?? null,
      command: server.command ?? null,
      lastError: message.slice(0, 500),
      updatedAt: new Date().toISOString(),
    });
    return {
      ok: false,
      tools: server.discoveredTools,
      durationMs: Math.round(performance.now() - startedAt),
      error: message,
    };
  }
}

/** 解析当前对话/知识库作用域下实际可注入 Harness 的外部 MCP 工具。 */
export interface ScopedExternalMcpTool {
  /** 暴露给大模型的唯一工具名（mcp__<serverSlug>__<toolName>） */
  qualifiedName: string;
  serverId: string;
  serverName: string;
  category: McpDomainCategory;
  tool: McpDiscoveredTool;
  requireConfirmation: boolean;
}

function sanitizeIdentifierSegment(value: string, maxLen = 20): string {
  const ascii = value.toLowerCase().replace(/[^a-z0-9]+/gu, '_').replace(/^_+|_+$/gu, '');
  return (ascii || 'ext').slice(0, maxLen);
}

export async function listScopedExternalMcpTools(
  workspaceId: string,
  knowledgeBaseId?: string,
): Promise<ScopedExternalMcpTool[]> {
  const servers = await mcpIntegrationRepository.listMcpServers(workspaceId);
  const resolved: ScopedExternalMcpTool[] = [];
  const usedNames = new Set<string>();

  for (const server of servers) {
    if (!server.enabled || server.discoveredTools.length === 0) continue;
    // 作用域匹配：未绑定知识库则工作区全局生效；绑定了指定知识库则仅在挂载对应知识库时生效
    if (server.boundKnowledgeBaseIds.length > 0) {
      if (!knowledgeBaseId || !server.boundKnowledgeBaseIds.includes(knowledgeBaseId)) continue;
    }
    const allowlist = server.enabledTools.length > 0 ? new Set(server.enabledTools) : null;
    const serverPrefix = `mcp_${sanitizeIdentifierSegment(server.id, 8)}`;

    for (const tool of server.discoveredTools) {
      if (allowlist && !allowlist.has(tool.name)) continue;
      const toolSlug = sanitizeIdentifierSegment(tool.name, 36);
      let qualifiedName = `${serverPrefix}_${toolSlug}`;
      let suffix = 2;
      while (usedNames.has(qualifiedName)) {
        qualifiedName = `${serverPrefix}_${toolSlug}_${suffix++}`;
      }
      usedNames.add(qualifiedName);
      resolved.push({
        qualifiedName,
        serverId: server.id,
        serverName: server.name,
        category: server.category,
        tool,
        requireConfirmation: server.requireConfirmation,
      });
    }
  }
  return resolved;
}

export async function executeScopedExternalMcpTool(
  workspaceId: string,
  serverId: string,
  toolName: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<{ text: string; isError: boolean }> {
  const server = await mcpIntegrationRepository.findMcpServer(workspaceId, serverId);
  if (!server || !server.enabled) throw new Error('外部 MCP 扩展已禁用或不存在');
  const target = await buildClientTargetAsync(server);
  return invokeMcpTool(target, toolName, args, signal);
}

/* =========================== 对外开放 API Key 管理 =========================== */

function hashApiKey(secretKey: string): string {
  return createHash('sha256').update(secretKey, 'utf8').digest('hex');
}

export async function listWorkspaceApiKeys(workspaceId: string): Promise<ApiKeyRecord[]> {
  return mcpIntegrationRepository.listApiKeys(workspaceId);
}

export async function createWorkspaceApiKey(
  workspaceId: string,
  userId: string,
  input: CreateApiKeyRequest,
): Promise<CreatedApiKeyResult> {
  const name = input.name?.trim();
  if (!name || name.length > 80) throw new Error('API Key 名称不能为空且不超过 80 字');
  const scope: ApiKeyScope = input.scope === 'read_write' ? 'read_write' : 'read';
  const allowedKnowledgeBaseIds = normalizeStringList(input.allowedKnowledgeBaseIds, 50);

  const rawToken = randomBytes(24).toString('base64url');
  const secretKey = `knw_${rawToken}`;
  const keyPrefix = secretKey.slice(0, 12);
  const now = new Date();
  const expiresAt = typeof input.expiresInDays === 'number' && Number.isFinite(input.expiresInDays) && input.expiresInDays > 0
    ? new Date(now.getTime() + Math.min(3650, Math.floor(input.expiresInDays)) * 86_400_000).toISOString()
    : null;

  const apiKey = await mcpIntegrationRepository.createApiKey({
    id: randomUUID(),
    workspaceId,
    name,
    keyPrefix,
    keyHash: hashApiKey(secretKey),
    scope,
    allowedKnowledgeBaseIds,
    createdBy: userId,
    createdAt: now.toISOString(),
    expiresAt,
  });

  return { apiKey, secretKey };
}

export async function revokeWorkspaceApiKey(workspaceId: string, id: string): Promise<boolean> {
  return mcpIntegrationRepository.revokeApiKey(workspaceId, id, new Date().toISOString());
}

/** 校验对外请求头中的 Bearer knw_... 密钥，返回关联工作区、权限和允许访问的知识库白名单。 */
export async function authenticateApiKey(authorizationHeader: string | undefined): Promise<StoredApiKey | undefined> {
  if (!authorizationHeader) return undefined;
  const match = /^Bearer\s+(.+)$/iu.exec(authorizationHeader.trim());
  const token = match?.[1]?.trim();
  if (!token || !token.startsWith('knw_')) return undefined;
  const record = await mcpIntegrationRepository.findApiKeyByHash(hashApiKey(token));
  if (!record || record.revokedAt) return undefined;
  if (record.expiresAt && Date.parse(record.expiresAt) < Date.now()) return undefined;
  void mcpIntegrationRepository.touchApiKeyLastUsed(record.id, new Date().toISOString()).catch(() => {});
  return record;
}
