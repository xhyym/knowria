// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { resolveDiscoveredToolReadOnly } from './tool-risk.ts';
import { spawn } from 'node:child_process';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { McpDiscoveredTool, McpTransportType } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { guardedMcpFetch } from './guarded-fetch.ts';

const MCP_PROTOCOL_VERSION = '2025-03-26';
const DEFAULT_MCP_TIMEOUT_MS = 25_000;

export interface McpClientTarget {
  transport: McpTransportType;
  endpointUrl?: string;
  command?: string;
  args?: string[];
  headers?: Record<string, string>;
  env?: Record<string, string>;
}

export interface McpInitializeInfo {
  serverName?: string;
  serverVersion?: string;
}

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: number | string | null;
  result?: Record<string, unknown>;
  error?: { code?: number; message?: string; data?: unknown };
}

function parseJsonRpcFromSse(raw: string, expectedId: number): JsonRpcResponse | undefined {
  const frames = raw.split(/\r?\n\r?\n/u);
  let fallback: JsonRpcResponse | undefined;
  for (const frame of frames) {
    const dataLines = frame
      .split(/\r?\n/u)
      .filter(line => line.startsWith('data:'))
      .map(line => line.slice(5).trim());
    if (dataLines.length === 0) continue;
    const payload = dataLines.join('\n');
    if (!payload || payload === '[DONE]') continue;
    try {
      const parsed = JSON.parse(payload) as JsonRpcResponse;
      if (parsed.id === expectedId) return parsed;
      if (parsed.result !== undefined || parsed.error !== undefined) fallback = parsed;
    } catch {
      // 忽略非 JSON 事件帧
    }
  }
  return fallback;
}

function normalizeTools(rawTools: unknown): McpDiscoveredTool[] {
  if (!Array.isArray(rawTools)) return [];
  const tools: McpDiscoveredTool[] = [];
  for (const item of rawTools) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const name = typeof record.name === 'string' ? record.name.trim() : '';
    if (!name) continue;
    const description = typeof record.description === 'string' ? record.description.trim() : '';
    const schema = record.inputSchema && typeof record.inputSchema === 'object' && !Array.isArray(record.inputSchema)
      ? (record.inputSchema as Record<string, unknown>)
      : { type: 'object', properties: {} };
    tools.push({ name, description, inputSchema: schema, readOnly: resolveDiscoveredToolReadOnly(name, record.annotations) });
  }
  return tools;
}

function formatCallToolResult(result: Record<string, unknown>): { text: string; isError: boolean } {
  const isError = result.isError === true;
  const content = Array.isArray(result.content) ? result.content : [];
  const parts: string[] = [];
  for (const block of content) {
    if (!block || typeof block !== 'object') continue;
    const item = block as Record<string, unknown>;
    if (item.type === 'text' && typeof item.text === 'string') {
      parts.push(item.text);
    } else if (item.type === 'resource' && item.resource && typeof item.resource === 'object') {
      const res = item.resource as Record<string, unknown>;
      if (typeof res.text === 'string') parts.push(res.text);
      else parts.push(JSON.stringify(res));
    } else {
      parts.push(JSON.stringify(item));
    }
  }
  if (parts.length === 0 && result.structuredContent !== undefined) {
    parts.push(JSON.stringify(result.structuredContent));
  }
  const text = parts.join('\n').trim() || JSON.stringify(result);
  return { text: text.slice(0, 16_000), isError };
}

/** Streamable HTTP MCP 单次会话执行器（支持 application/json 与 text/event-stream）。 */
async function withHttpMcpSession<T>(
  target: McpClientTarget,
  run: (rpc: (method: string, params?: Record<string, unknown>, isNotification?: boolean) => Promise<Record<string, unknown>>, init: McpInitializeInfo) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  const endpointUrl = target.endpointUrl?.trim();
  if (!endpointUrl) throw new Error('HTTP MCP 缺少端点地址');
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(endpointUrl);
  } catch {
    throw new Error('HTTP MCP 端点地址格式无效');
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new Error('HTTP MCP 端点仅支持 http:// 或 https:// 协议');
  }

  let sessionId: string | undefined;
  let nextId = 1;
  const baseHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    ...(target.headers ?? {}),
  };

  const rpc = async (method: string, params: Record<string, unknown> = {}, isNotification = false): Promise<Record<string, unknown>> => {
    const id = nextId++;
    const timeoutSignal = AbortSignal.timeout(DEFAULT_MCP_TIMEOUT_MS);
    const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    const body = isNotification
      ? { jsonrpc: '2.0', method, ...(Object.keys(params).length > 0 ? { params } : {}) }
      : { jsonrpc: '2.0', id, method, params };
    const response = await guardedMcpFetch(endpointUrl, {
      method: 'POST',
      headers: {
        ...baseHeaders,
        ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}),
      },
      body: JSON.stringify(body),
      signal: combinedSignal,
    });
    const returnedSession = response.headers.get('mcp-session-id');
    if (returnedSession) sessionId = returnedSession;
    if (isNotification) {
      if (!response.ok && response.status !== 202 && response.status !== 204) {
        const text = await response.text().catch(() => '');
        throw new Error(`MCP 通知失败（HTTP ${response.status}）${text ? `：${text.slice(0, 240)}` : ''}`);
      }
      return {};
    }
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`MCP 请求 ${method} 失败（HTTP ${response.status}）${text ? `：${text.slice(0, 300)}` : ''}`);
    }
    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
    const raw = await response.text();
    const parsed: JsonRpcResponse | undefined = contentType.includes('text/event-stream')
      ? parseJsonRpcFromSse(raw, id)
      : (raw.trim() ? JSON.parse(raw) as JsonRpcResponse : undefined);
    if (!parsed) throw new Error(`MCP 服务端未返回 ${method} 响应`);
    if (parsed.error) {
      throw new Error(parsed.error.message || `MCP 错误（code=${parsed.error.code ?? 'unknown'}）`);
    }
    return parsed.result ?? {};
  };

  const initResult = await rpc('initialize', {
    protocolVersion: MCP_PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: 'knowria', version: '0.1.0' },
  });
  const serverInfo = initResult.serverInfo && typeof initResult.serverInfo === 'object'
    ? (initResult.serverInfo as Record<string, unknown>)
    : {};
  await rpc('notifications/initialized', {}, true).catch(() => {});

  return run(rpc, {
    ...(typeof serverInfo.name === 'string' ? { serverName: serverInfo.name } : {}),
    ...(typeof serverInfo.version === 'string' ? { serverVersion: serverInfo.version } : {}),
  });
}

/** Stdio 本地子进程 MCP 单次会话执行器（shell: false 防止命令注入）。 */
async function withStdioMcpSession<T>(
  target: McpClientTarget,
  run: (rpc: (method: string, params?: Record<string, unknown>, isNotification?: boolean) => Promise<Record<string, unknown>>, init: McpInitializeInfo) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  const command = target.command?.trim();
  if (!command) throw new Error('Stdio MCP 缺少启动命令');
  if (/[\r\n\0]/u.test(command)) throw new Error('Stdio MCP 命令包含非法字符');
  const args = (target.args ?? []).map(item => String(item));

  const child = spawn(command, args, {
    shell: false,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, ...(target.env ?? {}) },
  });

  let stdoutBuffer = '';
  let stderrTail = '';
  let closed = false;
  let nextId = 1;
  const pending = new Map<number, {
    resolve: (value: Record<string, unknown>) => void;
    reject: (reason: Error) => void;
    timer: NodeJS.Timeout;
  }>();

  const failAll = (reason: Error) => {
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer);
      entry.reject(reason);
      pending.delete(id);
    }
  };

  child.stderr.on('data', (chunk: Buffer) => {
    stderrTail = `${stderrTail}${chunk.toString('utf8')}`.slice(-1200);
  });

  child.stdout.on('data', (chunk: Buffer) => {
    stdoutBuffer += chunk.toString('utf8');
    let newlineIndex: number;
    while ((newlineIndex = stdoutBuffer.indexOf('\n')) !== -1) {
      const line = stdoutBuffer.slice(0, newlineIndex).trim();
      stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1);
      if (!line) continue;
      let parsed: JsonRpcResponse;
      try {
        parsed = JSON.parse(line) as JsonRpcResponse;
      } catch {
        continue;
      }
      if (typeof parsed.id === 'number' && pending.has(parsed.id)) {
        const entry = pending.get(parsed.id)!;
        pending.delete(parsed.id);
        clearTimeout(entry.timer);
        if (parsed.error) {
          entry.reject(new Error(parsed.error.message || `MCP 错误（code=${parsed.error.code ?? 'unknown'}）`));
        } else {
          entry.resolve(parsed.result ?? {});
        }
      }
    }
  });

  child.on('error', (error) => {
    closed = true;
    failAll(new Error(`启动 Stdio MCP 进程失败（${command}）：${error.message}`, { cause: error }));
  });

  child.on('close', (code) => {
    closed = true;
    if (pending.size > 0) {
      const detail = stderrTail.trim() ? `：${stderrTail.trim().slice(-300)}` : '';
      failAll(new Error(`Stdio MCP 进程提前退出（code=${code ?? 'null'}）${detail}`));
    }
  });

  const onAbort = () => {
    failAll(new Error('MCP 调用已取消'));
    child.kill('SIGTERM');
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  const rpc = (method: string, params: Record<string, unknown> = {}, isNotification = false): Promise<Record<string, unknown>> => {
    if (closed) return Promise.reject(new Error('Stdio MCP 进程已关闭'));
    if (isNotification) {
      const payload = JSON.stringify({ jsonrpc: '2.0', method, ...(Object.keys(params).length > 0 ? { params } : {}) });
      child.stdin.write(`${payload}\n`);
      return Promise.resolve({});
    }
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Stdio MCP 请求 ${method} 超时（${Math.round(DEFAULT_MCP_TIMEOUT_MS / 1000)}s）`));
      }, DEFAULT_MCP_TIMEOUT_MS);
      pending.set(id, { resolve, reject, timer });
      const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params });
      child.stdin.write(`${payload}\n`);
    });
  };

  try {
    const initResult = await rpc('initialize', {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'knowria', version: '0.1.0' },
    });
    const serverInfo = initResult.serverInfo && typeof initResult.serverInfo === 'object'
      ? (initResult.serverInfo as Record<string, unknown>)
      : {};
    await rpc('notifications/initialized', {}, true);
    return await run(rpc, {
      ...(typeof serverInfo.name === 'string' ? { serverName: serverInfo.name } : {}),
      ...(typeof serverInfo.version === 'string' ? { serverVersion: serverInfo.version } : {}),
    });
  } finally {
    signal?.removeEventListener('abort', onAbort);
    failAll(new Error('MCP 会话已结束'));
    if (!closed) {
      try { child.stdin.end(); } catch { /* ignore */ }
      child.kill('SIGTERM');
    }
  }
}

async function withMcpSession<T>(
  target: McpClientTarget,
  run: (rpc: (method: string, params?: Record<string, unknown>, isNotification?: boolean) => Promise<Record<string, unknown>>, init: McpInitializeInfo) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (target.transport === 'http') return withHttpMcpSession(target, run, signal);
  return withStdioMcpSession(target, run, signal);
}

/** 连接目标 MCP Server 并拉取可用工具清单。 */
export async function discoverMcpTools(
  target: McpClientTarget,
  signal?: AbortSignal,
): Promise<{ info: McpInitializeInfo; tools: McpDiscoveredTool[] }> {
  return withMcpSession(target, async (rpc, info) => {
    const res = await rpc('tools/list', {});
    return { info, tools: normalizeTools(res.tools) };
  }, signal);
}

/** 调用外部 MCP Server 的指定工具。 */
export async function invokeMcpTool(
  target: McpClientTarget,
  toolName: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<{ text: string; isError: boolean }> {
  return withMcpSession(target, async (rpc) => {
    const res = await rpc('tools/call', { name: toolName, arguments: args });
    return formatCallToolResult(res);
  }, signal);
}
