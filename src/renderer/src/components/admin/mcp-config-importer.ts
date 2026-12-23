import type { CreateMcpServerRequest, McpAuthType, McpDomainCategory, McpTransportType } from '../../types/workspace';

export interface ParsedImportedMcpServer {
  name: string;
  description: string;
  category: McpDomainCategory;
  transport: McpTransportType;
  authType: McpAuthType;
  endpointUrl?: string;
  command?: string;
  args: string[];
  headers: Record<string, string>;
  env: Record<string, string>;
}

function tokenizeCommandLine(input: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (quote) {
      if (ch === quote) quote = null;
      else if (ch === '\\' && quote === '"' && i + 1 < input.length) {
        current += input[++i];
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/u.test(ch)) {
      if (current) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current) tokens.push(current);
  return tokens;
}

function inferCategoryFromText(text: string): McpDomainCategory {
  const lower = text.toLowerCase();
  if (/(tavily|exa|firecrawl|brave|fetch|playwright|browser|search|crawl)/u.test(lower)) return 'search';
  if (/(stripe|alipay|tushare|finance|xero|invoice|stock|alpha.?vantage)/u.test(lower)) return 'finance';
  if (/(tianyancha|qichacha|qcc|court|legal|law|contract)/u.test(lower)) return 'legal';
  if (/(arxiv|pubmed|zotero|scholar|wiki|context7|edu)/u.test(lower)) return 'education';
  if (/(notion|feishu|lark|dingtalk|wecom|slack|linear|jira|confluence|obsidian|gmail|calendar|notes)/u.test(lower)) return 'office';
  if (/(github|supabase|sentry|figma|vercel|postgres|mysql|sqlite|dbhub|filesystem|docker|k8s|amap|redis)/u.test(lower)) return 'engineering';
  return 'custom';
}

function toStringRecord(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim();
    const val = typeof v === 'string' ? v.trim() : v !== undefined && v !== null ? String(v) : '';
    if (key && val) out[key] = val;
  }
  return out;
}

function deriveNameFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^(mcp|api|server|www)\./iu, '');
    const base = host.split('.')[0] || host;
    return base.charAt(0).toUpperCase() + base.slice(1);
  } catch {
    return '自定义远程 MCP';
  }
}

function deriveNameFromCommand(command: string, args: string[]): string {
  const pkg = args.find((arg) => !arg.startsWith('-') && !arg.startsWith('/') && !arg.startsWith('.')) ?? command;
  const cleaned = pkg.replace(/^@[^/]+\//u, '').replace(/@[^@]+$/u, '').replace(/^mcp-server-|^server-/iu, '');
  return cleaned || command;
}

function parseSingleServerObject(raw: Record<string, unknown>, fallbackName?: string): ParsedImportedMcpServer | null {
  const urlVal = [raw.url, raw.serverUrl, raw.endpointUrl, raw.httpUrl, raw.sseUrl]
    .find((v): v is string => typeof v === 'string' && /^https?:\/\//iu.test(v.trim()));
  const commandVal = typeof raw.command === 'string' ? raw.command.trim() : '';
  const args = Array.isArray(raw.args) ? raw.args.map((a) => String(a)) : [];
  const headers = toStringRecord(raw.headers);
  const env = toStringRecord(raw.env);

  if (!urlVal && !commandVal) return null;

  const transport: McpTransportType = urlVal ? 'http' : 'stdio';
  const name = (typeof raw.name === 'string' && raw.name.trim())
    || fallbackName?.trim()
    || (urlVal ? deriveNameFromUrl(urlVal) : deriveNameFromCommand(commandVal, args));
  const description = typeof raw.description === 'string' ? raw.description.trim() : '';
  const hasSecret = Object.keys(headers).length > 0 || Object.keys(env).length > 0;
  const authType: McpAuthType = hasSecret ? 'token' : transport === 'http' ? 'oauth' : 'none';
  const hintText = `${name} ${urlVal ?? ''} ${commandVal} ${args.join(' ')}`;

  return {
    name: name.slice(0, 80),
    description: description.slice(0, 300),
    category: inferCategoryFromText(hintText),
    transport,
    authType,
    ...(urlVal ? { endpointUrl: urlVal.trim() } : {}),
    ...(commandVal ? { command: commandVal } : {}),
    args,
    headers,
    env,
  };
}

/**
 * 智能解析用户粘贴的任意 MCP 配置文本：
 * - 支持 Claude Desktop / Cursor / Windsurf 标准 `{ "mcpServers": { ... } }`（可一次批量解析多个）
 * - 支持单个 JSON 对象（`{ "url": ... }` 或 `{ "command": ... }`）
 * - 支持终端命令（`npx -y @playwright/mcp@latest`、`TAVILY_API_KEY=xxx npx -y tavily-mcp`、`uvx mcp-server-fetch`）
 * - 支持直接粘贴远程 MCP URL（`https://mcp.notion.com/mcp`）
 */
export function parsePastedMcpConfig(rawInput: string): ParsedImportedMcpServer[] {
  const trimmed = rawInput.trim();
  if (!trimmed) return [];

  // 去掉用户从教程里顺手复制的 Markdown 代码块围栏
  const unfenced = trimmed
    .replace(/^```(?:json|bash|sh|shell|zsh)?\s*/iu, '')
    .replace(/\s*```$/u, '')
    .trim();

  // 1) 尝试解析 JSON（标准 mcpServers 包装或单对象）
  if (unfenced.startsWith('{') || unfenced.startsWith('[')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(unfenced);
    } catch {
      // 容错：用户可能只复制了 `"my-server": { "command": ... }` 片段，尝试补全大括号
      try {
        parsed = JSON.parse(`{${unfenced.replace(/,\s*$/u, '')}}`);
      } catch {
        throw new Error('JSON 格式不完整，请检查引号或大括号是否成对');
      }
    }

    if (Array.isArray(parsed)) {
      return parsed
        .map((item) => (item && typeof item === 'object' ? parseSingleServerObject(item as Record<string, unknown>) : null))
        .filter((item): item is ParsedImportedMcpServer => Boolean(item));
    }

    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      const nestedMap = (obj.mcpServers ?? obj.servers) as Record<string, unknown> | undefined;
      if (nestedMap && typeof nestedMap === 'object' && !Array.isArray(nestedMap)) {
        const results: ParsedImportedMcpServer[] = [];
        for (const [key, val] of Object.entries(nestedMap)) {
          if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
          const server = parseSingleServerObject(val as Record<string, unknown>, key);
          if (server) results.push(server);
        }
        return results;
      }

      const direct = parseSingleServerObject(obj);
      if (direct) return [direct];

      // 裸映射：{ "tavily": { "command": "npx", ... }, "exa": { "url": "..." } }
      const mapResults: ParsedImportedMcpServer[] = [];
      for (const [key, val] of Object.entries(obj)) {
        if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
        const server = parseSingleServerObject(val as Record<string, unknown>, key);
        if (server) mapResults.push(server);
      }
      if (mapResults.length > 0) return mapResults;
    }
    return [];
  }

  // 2) 直接粘贴远程 MCP URL
  if (/^https?:\/\/\S+$/iu.test(unfenced)) {
    const name = deriveNameFromUrl(unfenced);
    return [
      {
        name,
        description: '',
        category: inferCategoryFromText(`${name} ${unfenced}`),
        transport: 'http',
        authType: 'oauth',
        endpointUrl: unfenced,
        args: [],
        headers: {},
        env: {},
      },
    ];
  }

  // 3) 终端启动命令（支持前导 KEY=VALUE 环境变量）
  const normalizedLine = unfenced.replace(/\\\r?\n/gu, ' ').split(/\r?\n/u)[0]?.trim() ?? '';
  const tokens = tokenizeCommandLine(normalizedLine);
  if (tokens.length === 0) return [];

  const env: Record<string, string> = {};
  let cmdIdx = 0;
  while (cmdIdx < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=.+$/u.test(tokens[cmdIdx]!)) {
    const token = tokens[cmdIdx]!;
    const eq = token.indexOf('=');
    env[token.slice(0, eq)] = token.slice(eq + 1);
    cmdIdx += 1;
  }

  const command = tokens[cmdIdx];
  if (!command) return [];
  const args = tokens.slice(cmdIdx + 1);
  const name = deriveNameFromCommand(command, args);
  return [
    {
      name,
      description: '',
      category: inferCategoryFromText(`${name} ${command} ${args.join(' ')}`),
      transport: 'stdio',
      authType: Object.keys(env).length > 0 ? 'token' : 'none',
      command,
      args,
      headers: {},
      env,
    },
  ];
}

export function toCreateMcpServerRequest(item: ParsedImportedMcpServer): CreateMcpServerRequest {
  return {
    name: item.name,
    description: item.description,
    category: item.category,
    transport: item.transport,
    authType: item.authType,
    ...(item.endpointUrl ? { endpointUrl: item.endpointUrl } : {}),
    ...(item.command ? { command: item.command } : {}),
    ...(item.args.length > 0 ? { args: item.args } : {}),
    ...(Object.keys(item.headers).length > 0 ? { headers: item.headers } : {}),
    ...(Object.keys(item.env).length > 0 ? { env: item.env } : {}),
    requireConfirmation: true,
  };
}
