// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ApiKeyRecord, ApiKeyScope, McpAuthType, McpDiscoveredTool, McpDomainCategory, McpOAuthStatus, McpServerRecord, McpTransportType } from '../../shared/contracts.ts';

export interface StoredApiKey extends ApiKeyRecord {
  keyHash: string;
}

export interface UpsertMcpServerInput {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  category: McpDomainCategory;
  transport: McpTransportType;
  authType: McpAuthType;
  oauthStatus: McpOAuthStatus;
  oauthExpiresAt?: string | null;
  oauthScope?: string | null;
  oauthClientId?: string | null;
  enabled: boolean;
  endpointUrl?: string | null;
  command?: string | null;
  args: string[];
  headerNames: string[];
  envKeys: string[];
  boundKnowledgeBaseIds: string[];
  enabledTools: string[];
  requireConfirmation: boolean;
  discoveredTools: McpDiscoveredTool[];
  lastConnectedAt?: string | null;
  lastError?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateStoredApiKeyInput {
  id: string;
  workspaceId: string;
  name: string;
  keyPrefix: string;
  keyHash: string;
  scope: ApiKeyScope;
  allowedKnowledgeBaseIds: string[];
  createdBy: string;
  createdAt: string;
  expiresAt?: string | null;
}

export interface McpIntegrationRepository {
  listMcpServers(workspaceId: string): Promise<McpServerRecord[]>;
  findMcpServer(workspaceId: string, id: string): Promise<McpServerRecord | undefined>;
  saveMcpServer(input: UpsertMcpServerInput): Promise<McpServerRecord>;
  deleteMcpServer(workspaceId: string, id: string): Promise<boolean>;

  listApiKeys(workspaceId: string): Promise<ApiKeyRecord[]>;
  findApiKeyByHash(keyHash: string): Promise<StoredApiKey | undefined>;
  createApiKey(input: CreateStoredApiKeyInput): Promise<ApiKeyRecord>;
  revokeApiKey(workspaceId: string, id: string, revokedAt: string): Promise<boolean>;
  touchApiKeyLastUsed(id: string, usedAt: string): Promise<void>;
}
