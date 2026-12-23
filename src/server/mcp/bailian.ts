// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type {
  BailianMcpConfigStatus,
  BailianMcpListResponse,
  BailianMcpServerItem,
  ImportBailianMcpServerRequest,
  McpDomainCategory,
  McpServerRecord,
  McpServerTestResult,
  SaveBailianMcpConfigRequest,
} from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { createWorkspaceMcpServer, testWorkspaceMcpServer } from '../application/mcp-integration-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { deleteCredential, getCredential, setCredential } from '../credential-store.ts';

const BAILIAN_TIMEOUT_MS = 15_000;
const DEFAULT_BAILIAN_REGION = 'cn-beijing';

interface StoredBailianConfig {
  workspaceId: string;
  region: string;
  apiKey: string;
}

function bailianConfigCredentialKey(knowriaWorkspaceId: string): string {
  return `mcp:bailian:${knowriaWorkspaceId}:config`;
}

function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 8) return '••••';
  return `${trimmed.slice(0, 5)}••••${trimmed.slice(-4)}`;
}

function readStoredBailianConfig(knowriaWorkspaceId: string): StoredBailianConfig | null {
  const raw = getCredential(bailianConfigCredentialKey(knowriaWorkspaceId));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredBailianConfig>;
    if (!parsed.workspaceId || !parsed.apiKey) return null;
    return {
      workspaceId: parsed.workspaceId.trim(),
      region: parsed.region?.trim() || DEFAULT_BAILIAN_REGION,
      apiKey: parsed.apiKey.trim(),
    };
  } catch {
    return null;
  }
}

function inferKnowriaCategory(classification?: string, name?: string, description?: string): McpDomainCategory {
  const text = `${classification ?? ''} ${name ?? ''} ${description ?? ''}`.toLowerCase();
  if (/(搜索|网页|新闻|浏览器|爬虫|search|fetch|crawl|bing|tavily)/u.test(text)) return 'search';
  if (/(财务|金融|支付|支付宝|股票|证券|发票|财报|税务|finance|alipay)/u.test(text)) return 'finance';
  if (/(法务|法律|合规|合同|工商|企查|天眼查|风控|征信|legal)/u.test(text)) return 'legal';
  if (/(教育|学术|论文|科研|百科|翻译|arxiv|pubmed)/u.test(text)) return 'education';
  if (/(办公|协作|钉钉|飞书|文档|日程|邮件|笔记|效率|office|dingtalk|feishu)/u.test(text)) return 'office';
  if (/(研发|开发|代码|数据|地图|高德|云|运维|数据库|github|sql|amap)/u.test(text)) return 'engineering';
  return 'custom';
}

export function getBailianMcpConfigStatus(knowriaWorkspaceId: string): BailianMcpConfigStatus {
  const stored = readStoredBailianConfig(knowriaWorkspaceId);
  if (!stored) {
    return {
      configured: false,
      workspaceId: '',
      region: DEFAULT_BAILIAN_REGION,
      hasApiKey: false,
    };
  }
  return {
    configured: true,
    workspaceId: stored.workspaceId,
    region: stored.region,
    hasApiKey: true,
    apiKeyHint: maskApiKey(stored.apiKey),
  };
}

export function saveBailianMcpConfig(
  knowriaWorkspaceId: string,
  input: SaveBailianMcpConfigRequest,
): BailianMcpConfigStatus {
  const existing = readStoredBailianConfig(knowriaWorkspaceId);
  const workspaceId = input.workspaceId?.trim();
  if (!workspaceId || !/^[A-Za-z0-9_-]{3,80}$/u.test(workspaceId)) {
    throw new Error('请填写有效的阿里云百炼业务空间 ID（如 llm-xxxxxxxxxx）');
  }
  const region = (input.region?.trim() || existing?.region || DEFAULT_BAILIAN_REGION).toLowerCase();
  if (!/^[a-z0-9-]{3,40}$/u.test(region)) {
    throw new Error('百炼地域标识格式不正确（如 cn-beijing）');
  }
  const apiKey = input.apiKey?.trim() || existing?.apiKey || '';
  if (!apiKey) {
    throw new Error('请填写阿里云百炼 API Key（DASHSCOPE_API_KEY）');
  }

  const next: StoredBailianConfig = { workspaceId, region, apiKey };
  setCredential(bailianConfigCredentialKey(knowriaWorkspaceId), JSON.stringify(next));
  return {
    configured: true,
    workspaceId,
    region,
    hasApiKey: true,
    apiKeyHint: maskApiKey(apiKey),
  };
}

export function clearBailianMcpConfig(knowriaWorkspaceId: string): void {
  deleteCredential(bailianConfigCredentialKey(knowriaWorkspaceId));
}

interface RawBailianListItem {
  mcp_code?: string;
  server_name?: string;
  description?: string;
  type?: string;
  server_type?: string;
  server_status?: string;
  server_status_text?: string;
  dashscope_endpoint?: string;
  meta_info?: {
    console_detail_url?: string;
    classification?: string;
    activate_user_count?: number;
    call_total_count?: number;
    call_success_rate?: number;
  };
}

/** 分页查询阿里云百炼 MCP 广场的官方及工作空间自定义 MCP 服务列表。 */
export async function listBailianMcpServers(
  knowriaWorkspaceId: string,
  params: {
    type?: 'OFFICIAL' | 'CUSTOMER' | '';
    keywords?: string;
    classification?: string;
    pageNo?: number;
    pageSize?: number;
  },
): Promise<BailianMcpListResponse> {
  const cfg = readStoredBailianConfig(knowriaWorkspaceId);
  if (!cfg) {
    throw new Error('尚未配置阿里云百炼业务空间 ID 与 API Key');
  }

  const pageNo = Math.max(1, Math.trunc(params.pageNo ?? 1));
  const pageSize = Math.max(1, Math.min(100, Math.trunc(params.pageSize ?? 20)));
  const url = new URL(`https://${cfg.workspaceId}.${cfg.region}.maas.aliyuncs.com/api/v1/mcp/servers/list`);
  if (params.type === 'OFFICIAL' || params.type === 'CUSTOMER') {
    url.searchParams.set('type', params.type);
  }
  if (params.keywords?.trim()) {
    url.searchParams.set('keywords', params.keywords.trim());
  }
  if (params.classification?.trim() && params.classification.trim() !== 'ALL') {
    url.searchParams.set('classification', params.classification.trim());
  }
  url.searchParams.set('pageNo', String(pageNo));
  url.searchParams.set('pageSize', String(pageSize));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BAILIAN_TIMEOUT_MS);
  try {
    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        Accept: 'application/json',
        'User-Agent': 'Knowria-Bailian-MCP/1.0',
      },
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new Error(`阿里云百炼鉴权失败（HTTP ${response.status}），请检查 API Key 与业务空间 ID 是否匹配`);
      }
      throw new Error(`查询阿里云百炼 MCP 广场失败（HTTP ${response.status}）：${text.slice(0, 220)}`);
    }
    const payload = JSON.parse(text) as {
      success?: boolean;
      error_code?: string | null;
      error_msg?: string | null;
      data?: {
        items?: RawBailianListItem[];
        total?: number;
        page_no?: number;
        page_size?: number;
      };
    };
    if (payload.success === false) {
      throw new Error(payload.error_msg || payload.error_code || '百炼 MCP 广场返回错误');
    }

    const items: BailianMcpServerItem[] = (payload.data?.items ?? [])
      .filter((raw) => Boolean(raw.mcp_code || raw.server_name))
      .map((raw) => ({
        mcpCode: raw.mcp_code?.trim() || raw.server_name?.trim() || '',
        serverName: raw.server_name?.trim() || raw.mcp_code?.trim() || '百炼 MCP 服务',
        description: (raw.description ?? '').trim() || '来自阿里云百炼 MCP 广场的托管服务',
        type: raw.type === 'CUSTOMER' ? 'CUSTOMER' : 'OFFICIAL',
        serverType: (raw.server_type ?? 'HTTP').toUpperCase(),
        serverStatus: (raw.server_status ?? '').toUpperCase(),
        serverStatusText: raw.server_status_text?.trim() || (raw.server_status === 'ACTIVATED' ? '已启用' : '未开通'),
        ...(raw.dashscope_endpoint?.trim() ? { endpointUrl: raw.dashscope_endpoint.trim() } : {}),
        ...(raw.meta_info?.classification?.trim() ? { classification: raw.meta_info.classification.trim() } : {}),
        ...(raw.meta_info?.console_detail_url?.trim() ? { consoleDetailUrl: raw.meta_info.console_detail_url.trim() } : {}),
        ...(typeof raw.meta_info?.activate_user_count === 'number' ? { activateUserCount: raw.meta_info.activate_user_count } : {}),
        ...(typeof raw.meta_info?.call_total_count === 'number' ? { callTotalCount: raw.meta_info.call_total_count } : {}),
        ...(typeof raw.meta_info?.call_success_rate === 'number' ? { callSuccessRate: raw.meta_info.call_success_rate } : {}),
      }));

    return {
      items,
      total: Number(payload.data?.total ?? items.length),
      pageNo: Number(payload.data?.page_no ?? pageNo),
      pageSize: Number(payload.data?.page_size ?? pageSize),
    };
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('请求阿里云百炼 MCP 广场超时，请稍后重试');
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** 一键导入百炼广场的指定 MCP：自动复用已保存的 DASHSCOPE_API_KEY 并立即探测可用工具。 */
export async function importBailianMcpServer(
  knowriaWorkspaceId: string,
  input: ImportBailianMcpServerRequest,
): Promise<{ server: McpServerRecord; testResult: McpServerTestResult }> {
  const cfg = readStoredBailianConfig(knowriaWorkspaceId);
  if (!cfg) {
    throw new Error('请先配置阿里云百炼业务空间 ID 与 API Key');
  }
  const endpointUrl = input.endpointUrl?.trim();
  if (!endpointUrl || !/^https?:\/\//iu.test(endpointUrl)) {
    throw new Error('该百炼服务尚未返回可用的远程接入地址，请先在百炼控制台点击开通');
  }

  const category = input.category ?? inferKnowriaCategory(input.classification, input.serverName, input.description);
  const created = await createWorkspaceMcpServer(knowriaWorkspaceId, {
    name: input.serverName.trim().slice(0, 80),
    description: (input.description ?? '').trim().slice(0, 400),
    category,
    transport: 'http',
    authType: 'token',
    endpointUrl,
    headers: {
      Authorization: `Bearer ${cfg.apiKey}`,
    },
    boundKnowledgeBaseIds: input.boundKnowledgeBaseIds ?? [],
    requireConfirmation: input.requireConfirmation !== false,
  });

  const testResult = await testWorkspaceMcpServer(knowriaWorkspaceId, created.id);
  return { server: created, testResult };
}
