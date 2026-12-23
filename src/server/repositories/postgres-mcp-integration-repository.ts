import { and, desc, eq } from 'drizzle-orm';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ApiKeyRecord, ApiKeyScope, McpAuthType, McpDiscoveredTool, McpDomainCategory, McpOAuthStatus, McpServerRecord, McpTransportType } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { PostgresDrizzleDatabase } from '../database/postgres-drizzle.ts';
import { apiKeys, mcpServers } from '../database/schema/postgres.ts';
import type { CreateStoredApiKeyInput, McpIntegrationRepository, StoredApiKey, UpsertMcpServerInput } from './mcp-integration-repository.ts';

function parseJsonArray<T>(raw: string): T[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function mapServer(row: typeof mcpServers.$inferSelect): McpServerRecord {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    description: row.description,
    category: row.category as McpDomainCategory,
    transport: row.transport as McpTransportType,
    authType: (row.authType || 'none') as McpAuthType,
    oauthStatus: (row.oauthStatus || 'unauthenticated') as McpOAuthStatus,
    oauthExpiresAt: row.oauthExpiresAt,
    oauthScope: row.oauthScope,
    oauthClientId: row.oauthClientId,
    enabled: row.enabled !== 0,
    ...(row.endpointUrl ? { endpointUrl: row.endpointUrl } : {}),
    ...(row.command ? { command: row.command } : {}),
    args: parseJsonArray<string>(row.argsJson),
    headerNames: parseJsonArray<string>(row.headerNamesJson),
    envKeys: parseJsonArray<string>(row.envKeysJson),
    boundKnowledgeBaseIds: parseJsonArray<string>(row.boundKnowledgeBaseIdsJson),
    enabledTools: parseJsonArray<string>(row.enabledToolsJson),
    requireConfirmation: row.requireConfirmation !== 0,
    discoveredTools: parseJsonArray<McpDiscoveredTool>(row.discoveredToolsJson),
    lastConnectedAt: row.lastConnectedAt,
    lastError: row.lastError,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapStoredApiKey(row: typeof apiKeys.$inferSelect): StoredApiKey {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    keyPrefix: row.keyPrefix,
    keyHash: row.keyHash,
    scope: row.scope as ApiKeyScope,
    allowedKnowledgeBaseIds: parseJsonArray<string>(row.allowedKnowledgeBaseIdsJson),
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    lastUsedAt: row.lastUsedAt,
  };
}

function toPublicApiKey(stored: StoredApiKey): ApiKeyRecord {
  const { keyHash: _keyHash, ...record } = stored;
  return record;
}

export class PostgresMcpIntegrationRepository implements McpIntegrationRepository {
  constructor(private readonly database: PostgresDrizzleDatabase) {}

  async listMcpServers(workspaceId: string): Promise<McpServerRecord[]> {
    const rows = await this.database.select().from(mcpServers)
      .where(eq(mcpServers.workspaceId, workspaceId))
      .orderBy(desc(mcpServers.updatedAt));
    return rows.map(mapServer);
  }

  async findMcpServer(workspaceId: string, id: string): Promise<McpServerRecord | undefined> {
    const [row] = await this.database.select().from(mcpServers)
      .where(and(eq(mcpServers.workspaceId, workspaceId), eq(mcpServers.id, id)))
      .limit(1);
    return row ? mapServer(row) : undefined;
  }

  async saveMcpServer(input: UpsertMcpServerInput): Promise<McpServerRecord> {
    const values = {
      id: input.id,
      workspaceId: input.workspaceId,
      name: input.name,
      description: input.description,
      category: input.category,
      transport: input.transport,
      authType: input.authType,
      oauthStatus: input.oauthStatus,
      oauthExpiresAt: input.oauthExpiresAt ?? null,
      oauthScope: input.oauthScope ?? null,
      oauthClientId: input.oauthClientId ?? null,
      enabled: input.enabled ? 1 : 0,
      endpointUrl: input.endpointUrl ?? null,
      command: input.command ?? null,
      argsJson: JSON.stringify(input.args),
      headerNamesJson: JSON.stringify(input.headerNames),
      envKeysJson: JSON.stringify(input.envKeys),
      boundKnowledgeBaseIdsJson: JSON.stringify(input.boundKnowledgeBaseIds),
      enabledToolsJson: JSON.stringify(input.enabledTools),
      requireConfirmation: input.requireConfirmation ? 1 : 0,
      discoveredToolsJson: JSON.stringify(input.discoveredTools),
      lastConnectedAt: input.lastConnectedAt ?? null,
      lastError: input.lastError ?? null,
      createdAt: input.createdAt,
      updatedAt: input.updatedAt,
    };
    const [row] = await this.database.insert(mcpServers).values(values).onConflictDoUpdate({
      target: mcpServers.id,
      set: {
        name: values.name,
        description: values.description,
        category: values.category,
        transport: values.transport,
        authType: values.authType,
        oauthStatus: values.oauthStatus,
        oauthExpiresAt: values.oauthExpiresAt,
        oauthScope: values.oauthScope,
        oauthClientId: values.oauthClientId,
        enabled: values.enabled,
        endpointUrl: values.endpointUrl,
        command: values.command,
        argsJson: values.argsJson,
        headerNamesJson: values.headerNamesJson,
        envKeysJson: values.envKeysJson,
        boundKnowledgeBaseIdsJson: values.boundKnowledgeBaseIdsJson,
        enabledToolsJson: values.enabledToolsJson,
        requireConfirmation: values.requireConfirmation,
        discoveredToolsJson: values.discoveredToolsJson,
        lastConnectedAt: values.lastConnectedAt,
        lastError: values.lastError,
        updatedAt: values.updatedAt,
      },
    }).returning();
    if (!row) throw new Error('保存 MCP 扩展失败');
    return mapServer(row);
  }

  async deleteMcpServer(workspaceId: string, id: string): Promise<boolean> {
    const [existing] = await this.database.select({ id: mcpServers.id }).from(mcpServers)
      .where(and(eq(mcpServers.workspaceId, workspaceId), eq(mcpServers.id, id)))
      .limit(1);
    if (!existing) return false;
    await this.database.delete(mcpServers)
      .where(and(eq(mcpServers.workspaceId, workspaceId), eq(mcpServers.id, id)));
    return true;
  }

  async listApiKeys(workspaceId: string): Promise<ApiKeyRecord[]> {
    const rows = await this.database.select().from(apiKeys)
      .where(eq(apiKeys.workspaceId, workspaceId))
      .orderBy(desc(apiKeys.createdAt));
    return rows.map(row => toPublicApiKey(mapStoredApiKey(row)));
  }

  async findApiKeyByHash(keyHash: string): Promise<StoredApiKey | undefined> {
    const [row] = await this.database.select().from(apiKeys)
      .where(eq(apiKeys.keyHash, keyHash))
      .limit(1);
    return row ? mapStoredApiKey(row) : undefined;
  }

  async createApiKey(input: CreateStoredApiKeyInput): Promise<ApiKeyRecord> {
    const [row] = await this.database.insert(apiKeys).values({
      id: input.id,
      workspaceId: input.workspaceId,
      name: input.name,
      keyPrefix: input.keyPrefix,
      keyHash: input.keyHash,
      scope: input.scope,
      allowedKnowledgeBaseIdsJson: JSON.stringify(input.allowedKnowledgeBaseIds),
      createdBy: input.createdBy,
      createdAt: input.createdAt,
      expiresAt: input.expiresAt ?? null,
      revokedAt: null,
      lastUsedAt: null,
    }).returning();
    if (!row) throw new Error('签发 API Key 失败');
    return toPublicApiKey(mapStoredApiKey(row));
  }

  async revokeApiKey(workspaceId: string, id: string, revokedAt: string): Promise<boolean> {
    const [existing] = await this.database.select({ id: apiKeys.id }).from(apiKeys)
      .where(and(eq(apiKeys.workspaceId, workspaceId), eq(apiKeys.id, id)))
      .limit(1);
    if (!existing) return false;
    await this.database.update(apiKeys)
      .set({ revokedAt })
      .where(and(eq(apiKeys.workspaceId, workspaceId), eq(apiKeys.id, id)));
    return true;
  }

  async touchApiKeyLastUsed(id: string, usedAt: string): Promise<void> {
    await this.database.update(apiKeys).set({ lastUsedAt: usedAt }).where(eq(apiKeys.id, id));
  }
}
