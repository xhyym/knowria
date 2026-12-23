import { AnimatePresence, motion } from 'framer-motion';
import {
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Cloud,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Share2,
  ShieldCheck,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Switch } from 'tdesign-react';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import {
  COLLAPSE_VARIANTS,
  DRAWER_RIGHT_VARIANTS,
  MODAL_BACKDROP_VARIANTS,
  NAV_PILL_SPRING,
} from '../../lib/motion';
import type {
  ApiKeyRecord,
  ApiKeyScope,
  CreatedApiKeyResult,
  CreateMcpServerRequest,
  KnowledgeBase,
  McpAuthType,
  McpDomainCategory,
  McpServerRecord,
  McpTransportType,
} from '../../types/workspace';
import { AdminModuleIcon } from '../icons/AdminIcons';
import { McpApiIcon } from '../icons/BrandIcons';
import { ConnectorBrandIcon } from '../icons/ConnectorBrandIcons';
import { KnowledgeBaseIcon } from '../icons/KnowledgeBaseIcon';
import { confirmAction } from '../ui/ConfirmDialogHost';
import type { ParsedImportedMcpServer } from './mcp-config-importer';
import {
  CONNECTOR_CATALOG,
  DOMAIN_CATEGORIES,
  DOMAIN_MAP,
  type CatalogConnector,
} from './mcp-connector-catalog';
import { McpBailianPlaza } from './McpBailianPlaza';
import { McpImportDrawer } from './McpImportDrawer';

interface ChannelIntegrationsViewProps {
  knowledgeBases: KnowledgeBase[];
  canWrite?: boolean;
  onNotify?: (message: string) => void;
  onServersChanged?: (servers: McpServerRecord[]) => void;
}

interface DrawerFormState {
  editingId: string | null;
  catalogId: string | null;
  name: string;
  description: string;
  category: McpDomainCategory;
  transport: McpTransportType;
  authType: McpAuthType;
  endpointUrl: string;
  command: string;
  argsText: string;
  credentialValues: Record<string, string>;
  extraHeadersText: string;
  extraEnvText: string;
  oauthClientId: string;
  oauthClientSecret: string;
  oauthScope: string;
  kbScopeMode: 'all' | 'selected';
  boundKnowledgeBaseIds: string[];
  requireConfirmation: boolean;
  enabledTools: string[];
}

function createEmptyDrawerForm(): DrawerFormState {
  return {
    editingId: null,
    catalogId: null,
    name: '',
    description: '',
    category: 'custom',
    transport: 'http',
    authType: 'oauth',
    endpointUrl: '',
    command: 'npx',
    argsText: '',
    credentialValues: {},
    extraHeadersText: '',
    extraEnvText: '',
    oauthClientId: '',
    oauthClientSecret: '',
    oauthScope: '',
    kbScopeMode: 'all',
    boundKnowledgeBaseIds: [],
    requireConfirmation: true,
    enabledTools: [],
  };
}

function parseKeyValueLines(raw: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    const colonIndex = trimmed.indexOf(':');
    const sepIndex = eqIndex !== -1 && (colonIndex === -1 || eqIndex < colonIndex) ? eqIndex : colonIndex;
    if (sepIndex <= 0) continue;
    const key = trimmed.slice(0, sepIndex).trim();
    const val = trimmed.slice(sepIndex + 1).trim();
    if (key && val) result[key] = val;
  }
  return result;
}

function formatDateTime(value?: string | null): string {
  if (!value) return '尚未连接';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function matchCatalogForServer(server: McpServerRecord): CatalogConnector | undefined {
  const lowerName = server.name.toLowerCase();
  const lowerUrl = (server.endpointUrl ?? '').toLowerCase();
  const lowerCmd = [server.command ?? '', ...server.args].join(' ').toLowerCase();
  return CONNECTOR_CATALOG.find((item) => {
    if (item.endpointUrl && lowerUrl && lowerUrl.startsWith(item.endpointUrl.toLowerCase().replace(/\/+$/u, ''))) {
      return true;
    }
    if (item.args?.length && lowerCmd && item.args.some((arg) => arg.length > 5 && lowerCmd.includes(arg.toLowerCase()))) {
      return true;
    }
    return lowerName === item.name.toLowerCase();
  });
}

function authBadgeLabel(authType: McpAuthType): { label: string; className: string } {
  if (authType === 'oauth') {
    return {
      label: '账号登录',
      className: 'bg-sky-500/10 text-sky-700 dark:text-sky-300',
    };
  }
  if (authType === 'none') {
    return {
      label: '免密直连',
      className: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    };
  }
  return {
    label: '密钥接入',
    className: 'bg-hover text-secondary',
  };
}

export function ChannelIntegrationsView({
  knowledgeBases,
  canWrite = true,
  onNotify,
  onServersChanged,
}: ChannelIntegrationsViewProps) {
  const [storeTab, setStoreTab] = useState<'catalog' | 'bailian'>('catalog');
  const [categoryFilter, setCategoryFilter] = useState<'all' | McpDomainCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [servers, setServers] = useState<McpServerRecord[]>([]);
  const [apiKeys, setApiKeys] = useState<ApiKeyRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [authorizingId, setAuthorizingId] = useState<string | null>(null);
  const [pendingAuthUrl, setPendingAuthUrl] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [importDrawerOpen, setImportDrawerOpen] = useState(false);

  // 右侧连接/管理抽屉
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerForm, setDrawerForm] = useState<DrawerFormState>(createEmptyDrawerForm);
  const [showAdvancedProtocol, setShowAdvancedProtocol] = useState(false);
  const [isSavingServer, setIsSavingServer] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  // 右侧「开放给外部 AI」抽屉
  const [exposeDrawerOpen, setExposeDrawerOpen] = useState(false);
  const [showCreateKeyForm, setShowCreateKeyForm] = useState(false);
  const [keyName, setKeyName] = useState('');
  const [keyScope, setKeyScope] = useState<ApiKeyScope>('read');
  const [keyKbScopeMode, setKeyKbScopeMode] = useState<'all' | 'selected'>('all');
  const [keyAllowedKbIds, setKeyAllowedKbIds] = useState<string[]>([]);
  const [isCreatingKey, setIsCreatingKey] = useState(false);
  const [newlyCreatedKey, setNewlyCreatedKey] = useState<CreatedApiKeyResult | null>(null);

  const kbNameMap = useMemo(
    () => new Map(knowledgeBases.map((kb) => [kb.id, kb.name])),
    [knowledgeBases],
  );

  const notify = useCallback((message: string) => {
    onNotify?.(message);
  }, [onNotify]);

  const loadAll = useCallback(async () => {
    setIsLoading(true);
    try {
      const [serverList, keyList] = await Promise.all([
        api.listMcpServers(),
        api.listApiKeys(),
      ]);
      setServers(serverList);
      setApiKeys(keyList);
      onServersChanged?.(serverList);
    } catch (error) {
      notify(error instanceof Error ? error.message : '加载连接与扩展失败');
    } finally {
      setIsLoading(false);
    }
  }, [notify, onServersChanged]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // 监听 OAuth 授权弹窗回传的 postMessage，实时同步登录状态与已发现工具
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const data = event.data as
        | { type?: string; ok?: boolean; serverId?: string; serverName?: string; toolCount?: number; error?: string }
        | null;
      if (!data || data.type !== 'knowria:mcp-oauth-result') return;
      setAuthorizingId(null);
      setPendingAuthUrl(null);
      if (data.ok) {
        setDrawerError(null);
        notify(
          `${data.serverName || '扩展'} 授权登录成功${typeof data.toolCount === 'number' && data.toolCount > 0 ? `，已发现 ${data.toolCount} 项能力` : ''}`,
        );
        void loadAll();
      } else {
        const msg = data.error || '账号授权未完成，请重试';
        setDrawerError(msg);
        notify(msg);
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [loadAll, notify]);

  const activeEditingServer = useMemo(
    () => (drawerForm.editingId ? servers.find((item) => item.id === drawerForm.editingId) ?? null : null),
    [drawerForm.editingId, servers],
  );

  const activeCatalogItem = useMemo(
    () => (drawerForm.catalogId ? CONNECTOR_CATALOG.find((item) => item.id === drawerForm.catalogId) ?? null : null),
    [drawerForm.catalogId],
  );

  const serverByCatalogId = useMemo(() => {
    const map = new Map<string, McpServerRecord>();
    for (const server of servers) {
      const matched = matchCatalogForServer(server);
      if (matched && !map.has(matched.id)) {
        map.set(matched.id, server);
      }
    }
    return map;
  }, [servers]);

  const copyText = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      notify('复制失败，请手动选中复制');
    }
  };

  const openCatalogConnector = (item: CatalogConnector) => {
    const existing = serverByCatalogId.get(item.id);
    setDrawerError(null);
    setPendingAuthUrl(null);
    setShowAdvancedProtocol(false);
    if (existing) {
      setDrawerForm({
        editingId: existing.id,
        catalogId: item.id,
        name: existing.name,
        description: existing.description,
        category: existing.category,
        transport: existing.transport,
        authType: existing.authType,
        endpointUrl: existing.endpointUrl ?? item.endpointUrl ?? '',
        command: existing.command ?? item.command ?? 'npx',
        argsText: (existing.args.length > 0 ? existing.args : item.args ?? []).join('\n'),
        credentialValues: {},
        extraHeadersText: '',
        extraEnvText: '',
        oauthClientId: existing.oauthClientId ?? '',
        oauthClientSecret: '',
        oauthScope: existing.oauthScope ?? '',
        kbScopeMode: existing.boundKnowledgeBaseIds.length === 0 ? 'all' : 'selected',
        boundKnowledgeBaseIds: existing.boundKnowledgeBaseIds,
        requireConfirmation: existing.requireConfirmation,
        enabledTools: existing.enabledTools,
      });
    } else {
      setDrawerForm({
        editingId: null,
        catalogId: item.id,
        name: item.name,
        description: item.tagline,
        category: item.category,
        transport: item.transport,
        authType: item.authType,
        endpointUrl: item.endpointUrl ?? '',
        command: item.command ?? 'npx',
        argsText: (item.args ?? []).join('\n'),
        credentialValues: {},
        extraHeadersText: '',
        extraEnvText: '',
        oauthClientId: '',
        oauthClientSecret: '',
        oauthScope: '',
        kbScopeMode: 'all',
        boundKnowledgeBaseIds: [],
        requireConfirmation: true,
        enabledTools: [],
      });
    }
    setDrawerOpen(true);
  };

  const openCustomConnector = () => {
    setDrawerError(null);
    setPendingAuthUrl(null);
    setShowAdvancedProtocol(true);
    setDrawerForm(createEmptyDrawerForm());
    setDrawerOpen(true);
  };

  const openImportedConnector = (parsed: ParsedImportedMcpServer) => {
    setDrawerError(null);
    setPendingAuthUrl(null);
    setShowAdvancedProtocol(true);
    setDrawerForm({
      editingId: null,
      catalogId: null,
      name: parsed.name,
      description: parsed.description,
      category: parsed.category,
      transport: parsed.transport,
      authType: parsed.authType,
      endpointUrl: parsed.endpointUrl ?? '',
      command: parsed.command ?? 'npx',
      argsText: parsed.args.join('\n'),
      credentialValues: {},
      extraHeadersText: Object.entries(parsed.headers).map(([k, v]) => `${k}: ${v}`).join('\n'),
      extraEnvText: Object.entries(parsed.env).map(([k, v]) => `${k}=${v}`).join('\n'),
      oauthClientId: '',
      oauthClientSecret: '',
      oauthScope: '',
      kbScopeMode: 'all',
      boundKnowledgeBaseIds: [],
      requireConfirmation: true,
      enabledTools: [],
    });
    setDrawerOpen(true);
  };

  const openExistingServer = (server: McpServerRecord) => {
    const catalog = matchCatalogForServer(server);
    setDrawerError(null);
    setPendingAuthUrl(null);
    setShowAdvancedProtocol(!catalog);
    setDrawerForm({
      editingId: server.id,
      catalogId: catalog?.id ?? null,
      name: server.name,
      description: server.description,
      category: server.category,
      transport: server.transport,
      authType: server.authType,
      endpointUrl: server.endpointUrl ?? '',
      command: server.command ?? 'npx',
      argsText: server.args.join('\n'),
      credentialValues: {},
      extraHeadersText: '',
      extraEnvText: '',
      oauthClientId: server.oauthClientId ?? '',
      oauthClientSecret: '',
      oauthScope: server.oauthScope ?? '',
      kbScopeMode: server.boundKnowledgeBaseIds.length === 0 ? 'all' : 'selected',
      boundKnowledgeBaseIds: server.boundKnowledgeBaseIds,
      requireConfirmation: server.requireConfirmation,
      enabledTools: server.enabledTools,
    });
    setDrawerOpen(true);
  };

  const buildServerPayload = (): CreateMcpServerRequest => {
    const headers: Record<string, string> = parseKeyValueLines(drawerForm.extraHeadersText);
    const env: Record<string, string> = parseKeyValueLines(drawerForm.extraEnvText);
    if (activeCatalogItem && drawerForm.authType === 'token') {
      for (const field of activeCatalogItem.credentialFields) {
        const rawVal = drawerForm.credentialValues[field.key]?.trim();
        if (!rawVal) continue;
        const formatted = field.prefix && !rawVal.toLowerCase().startsWith(field.prefix.toLowerCase())
          ? `${field.prefix}${rawVal}`
          : rawVal;
        if (field.target === 'header') headers[field.key] = formatted;
        else env[field.key] = formatted;
      }
    }

    const args = drawerForm.argsText
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter(Boolean);

    const payload: CreateMcpServerRequest = {
      name: drawerForm.name.trim(),
      description: drawerForm.description.trim(),
      category: drawerForm.category,
      transport: drawerForm.transport,
      authType: drawerForm.transport === 'stdio' && drawerForm.authType === 'oauth' ? 'token' : drawerForm.authType,
      endpointUrl: drawerForm.transport === 'http' ? drawerForm.endpointUrl.trim() : undefined,
      command: drawerForm.transport === 'stdio' ? drawerForm.command.trim() : undefined,
      args: drawerForm.transport === 'stdio' ? args : undefined,
      boundKnowledgeBaseIds: drawerForm.kbScopeMode === 'all' ? [] : drawerForm.boundKnowledgeBaseIds,
      requireConfirmation: drawerForm.requireConfirmation,
      enabledTools: drawerForm.enabledTools,
    };
    if (drawerForm.oauthClientId.trim()) payload.oauthClientId = drawerForm.oauthClientId.trim();
    if (drawerForm.oauthClientSecret.trim()) payload.oauthClientSecret = drawerForm.oauthClientSecret.trim();
    if (drawerForm.oauthScope.trim()) payload.oauthScope = drawerForm.oauthScope.trim();
    if (Object.keys(headers).length > 0) payload.headers = headers;
    if (Object.keys(env).length > 0) payload.env = env;
    return payload;
  };

  const persistDrawerServer = async (): Promise<McpServerRecord | null> => {
    if (!drawerForm.name.trim()) {
      setDrawerError('请先填写连接名称');
      return null;
    }
    if (drawerForm.transport === 'http' && !drawerForm.endpointUrl.trim()) {
      setDrawerError('请填写远程 MCP 服务地址');
      return null;
    }
    if (drawerForm.transport === 'stdio' && !drawerForm.command.trim()) {
      setDrawerError('请填写本地插件启动命令（如 npx / uvx）');
      return null;
    }

    const payload = buildServerPayload();
    if (drawerForm.editingId) {
      const updated = await api.updateMcpServer(drawerForm.editingId, payload);
      setServers((prev) => {
        const next = prev.map((item) => (item.id === updated.id ? updated : item));
        onServersChanged?.(next);
        return next;
      });
      return updated;
    }

    const created = await api.createMcpServer(payload);
    setDrawerForm((prev) => ({ ...prev, editingId: created.id }));
    setServers((prev) => {
      const next = [created, ...prev];
      onServersChanged?.(next);
      return next;
    });
    return created;
  };

  const handleSaveServer = async (runTestAfterSave: boolean) => {
    setDrawerError(null);
    setIsSavingServer(true);
    try {
      const saved = await persistDrawerServer();
      if (!saved) return;

      if (runTestAfterSave) {
        setTestingId(saved.id);
        try {
          const testResult = await api.testMcpServer(saved.id);
          await loadAll();
          if (testResult.ok) {
            notify(`「${saved.name}」连接成功，已发现 ${testResult.tools.length} 项可用能力`);
          } else {
            setDrawerError(testResult.error || '连接检测未通过，请检查凭证或网络');
          }
        } finally {
          setTestingId(null);
        }
      } else {
        notify(`已保存「${saved.name}」配置`);
        setDrawerOpen(false);
      }
    } catch (error) {
      setDrawerError(error instanceof Error ? error.message : '保存连接失败');
    } finally {
      setIsSavingServer(false);
    }
  };

  /** 一键保存并发起标准 MCP OAuth 2.1 浏览器账号授权登录（同步预开弹窗，避免异步后被浏览器拦截） */
  const handleStartOAuthLogin = async () => {
    setDrawerError(null);
    setPendingAuthUrl(null);
    const width = 560;
    const height = 700;
    const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
    const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));

    // 在点击事件的同步调用栈内先打开空白授权窗，防止 await 网络请求后被 Chrome/Safari 拦截弹窗
    const popup = window.open(
      'about:blank',
      'knowria-mcp-oauth',
      `width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`,
    );
    if (popup) {
      try {
        popup.document.title = `正在前往 ${drawerForm.name || '服务'} 授权登录 · Knowria`;
        popup.document.body.innerHTML = `<div style="font-family:-apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif;height:100vh;margin:0;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#f7f7f5;color:#232322;text-align:center;padding:24px;"><div style="font-size:15px;font-weight:600;margin-bottom:8px;">正在连接官方授权服务…</div><div style="font-size:13px;color:#6b6a67;">请稍候，马上跳转到 ${drawerForm.name || '第三方'} 登录页面</div></div>`;
      } catch {
        // 忽略跨源文档写入限制
      }
    }

    setIsSavingServer(true);
    try {
      const saved = await persistDrawerServer();
      if (!saved) {
        popup?.close();
        return;
      }

      setAuthorizingId(saved.id);
      const started = await api.startMcpServerOAuth(saved.id, window.location.origin);
      setPendingAuthUrl(started.authorizationUrl);

      if (popup && !popup.closed) {
        popup.location.replace(started.authorizationUrl);
        popup.focus();
      } else {
        setAuthorizingId(null);
        setDrawerError('浏览器拦截了授权登录弹窗，请点击下方「直接打开授权页面」完成登录');
        return;
      }
      notify(`已打开 ${saved.name} 授权页面，请在弹窗中完成登录确认`);

      const closeWatcher = window.setInterval(() => {
        if (popup.closed) {
          window.clearInterval(closeWatcher);
          setAuthorizingId((current) => (current === saved.id ? null : current));
        }
      }, 600);
    } catch (error) {
      popup?.close();
      setAuthorizingId(null);
      setDrawerError(error instanceof Error ? error.message : '发起账号授权登录失败');
    } finally {
      setIsSavingServer(false);
    }
  };

  const handleDisconnectOAuth = async (server: McpServerRecord) => {
    const confirmed = await confirmAction({
      title: `退出「${server.name}」账号登录？`,
      description: '将清除本地加密保存的授权令牌，之后可随时重新授权登录。',
      confirmText: '退出登录',
      danger: true,
    });
    if (!confirmed) return;
    try {
      const updated = await api.disconnectMcpServerOAuth(server.id);
      setServers((prev) => {
        const next = prev.map((item) => (item.id === updated.id ? updated : item));
        onServersChanged?.(next);
        return next;
      });
      notify(`已退出「${server.name}」账号授权`);
    } catch (error) {
      setDrawerError(error instanceof Error ? error.message : '退出授权失败');
    }
  };

  const handleToggleServerEnabled = async (server: McpServerRecord, enabled: boolean) => {
    try {
      const updated = await api.updateMcpServer(server.id, { enabled });
      setServers((prev) => {
        const next = prev.map((item) => (item.id === updated.id ? updated : item));
        onServersChanged?.(next);
        return next;
      });
    } catch (error) {
      notify(error instanceof Error ? error.message : '切换扩展状态失败');
    }
  };

  const handleDeleteServer = async (server: McpServerRecord) => {
    const confirmed = await confirmAction({
      title: `断开并移除「${server.name}」？`,
      description: '将同时清除本地加密保存的访问密钥或授权令牌，后续可随时重新连接。',
      confirmText: '断开连接',
      danger: true,
    });
    if (!confirmed) return;
    try {
      await api.deleteMcpServer(server.id);
      setServers((prev) => {
        const next = prev.filter((item) => item.id !== server.id);
        onServersChanged?.(next);
        return next;
      });
      if (drawerForm.editingId === server.id) setDrawerOpen(false);
      notify(`已断开「${server.name}」`);
    } catch (error) {
      notify(error instanceof Error ? error.message : '移除连接失败');
    }
  };

  const handleToggleToolInDrawer = async (toolName: string) => {
    if (!activeEditingServer) return;
    const allNames = activeEditingServer.discoveredTools.map((tool) => tool.name);
    const currentSet = new Set(
      drawerForm.enabledTools.length === 0 ? allNames : drawerForm.enabledTools,
    );
    if (currentSet.has(toolName)) currentSet.delete(toolName);
    else currentSet.add(toolName);
    const nextEnabled = currentSet.size === allNames.length ? [] : Array.from(currentSet);
    setDrawerForm((prev) => ({ ...prev, enabledTools: nextEnabled }));
    try {
      const updated = await api.updateMcpServer(activeEditingServer.id, { enabledTools: nextEnabled });
      setServers((prev) => {
        const next = prev.map((item) => (item.id === updated.id ? updated : item));
        onServersChanged?.(next);
        return next;
      });
    } catch (error) {
      notify(error instanceof Error ? error.message : '更新工具开关失败');
    }
  };

  const handleCreateApiKey = async () => {
    if (!keyName.trim()) {
      notify('请填写密钥名称');
      return;
    }
    setIsCreatingKey(true);
    try {
      const result = await api.createApiKey({
        name: keyName.trim(),
        scope: keyScope,
        allowedKnowledgeBaseIds: keyKbScopeMode === 'all' ? [] : keyAllowedKbIds,
      });
      setNewlyCreatedKey(result);
      setApiKeys((prev) => [result.apiKey, ...prev]);
      setKeyName('');
      setKeyAllowedKbIds([]);
      setKeyKbScopeMode('all');
      setShowCreateKeyForm(false);
      notify(`已创建访问密钥「${result.apiKey.name}」`);
    } catch (error) {
      notify(error instanceof Error ? error.message : '创建密钥失败');
    } finally {
      setIsCreatingKey(false);
    }
  };

  const handleRevokeApiKey = async (record: ApiKeyRecord) => {
    const confirmed = await confirmAction({
      title: `停用密钥「${record.name}」？`,
      description: '停用后使用该密钥的外部 AI 工具将立即失去访问权限。',
      confirmText: '确认停用',
      danger: true,
    });
    if (!confirmed) return;
    try {
      await api.revokeApiKey(record.id);
      await loadAll();
      notify(`已停用密钥「${record.name}」`);
    } catch (error) {
      notify(error instanceof Error ? error.message : '停用密钥失败');
    }
  };

  // 自定义添加且不在官方预设目录中的扩展
  const customOnlyServers = useMemo(() => {
    const matchedIds = new Set(Array.from(serverByCatalogId.values()).map((s) => s.id));
    return servers.filter((s) => !matchedIds.has(s.id));
  }, [serverByCatalogId, servers]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const visibleCatalog = useMemo(() => {
    return CONNECTOR_CATALOG.filter((item) => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (!normalizedQuery) return true;
      return (
        item.name.toLowerCase().includes(normalizedQuery) ||
        item.tagline.toLowerCase().includes(normalizedQuery) ||
        item.pairingHint.toLowerCase().includes(normalizedQuery) ||
        DOMAIN_MAP[item.category].label.includes(normalizedQuery)
      );
    });
  }, [categoryFilter, normalizedQuery]);

  const visibleCustomServers = useMemo(() => {
    return customOnlyServers.filter((server) => {
      if (categoryFilter !== 'all' && server.category !== categoryFilter) return false;
      if (!normalizedQuery) return true;
      return (
        server.name.toLowerCase().includes(normalizedQuery) ||
        server.description.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [categoryFilter, customOnlyServers, normalizedQuery]);

  const origin = typeof window !== 'undefined' && window.location.protocol !== 'file:'
    ? window.location.origin
    : 'http://127.0.0.1:4879';
  const mcpEndpointUrl = `${origin}/api/mcp`;

  const clientConfigSnippet = useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            knowria: {
              url: mcpEndpointUrl,
              headers: {
                Authorization: `Bearer ${newlyCreatedKey?.secretKey || 'knw_粘贴你的访问密钥'}`,
              },
            },
          },
        },
        null,
        2,
      ),
    [mcpEndpointUrl, newlyCreatedKey?.secretKey],
  );

  const activeKeyCount = apiKeys.filter((k) => !k.revokedAt).length;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-canvas px-6 py-5">
      <div className="flex w-full flex-col gap-6">
        {/* 顶部标题区 */}
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-heading-lg font-semibold tracking-tight text-ink">连接与扩展</h1>
            <p className="mt-1 text-body-sm text-secondary">
              直连各行业现成 MCP 服务——支持账号一键授权登录、密钥接入与免密直连，并可按知识库自动联动
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setExposeDrawerOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3.5 text-label font-medium text-ink transition-colors hover:bg-hover"
            >
              <Share2 size={14} strokeWidth={1.75} className="text-secondary" />
              <span>开放给外部 AI</span>
              {activeKeyCount > 0 && (
                <span className="rounded-full bg-active px-1.5 py-0.5 text-micro font-medium text-ink">
                  {activeKeyCount}
                </span>
              )}
            </button>
            {canWrite && (
              <>
                <button
                  type="button"
                  onClick={() => setImportDrawerOpen(true)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3.5 text-label font-medium text-ink transition-colors hover:bg-hover"
                >
                  <ClipboardPaste size={14} strokeWidth={1.75} className="text-secondary" />
                  <span>粘贴导入</span>
                </button>
                <button
                  type="button"
                  onClick={openCustomConnector}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-label font-medium text-accent-fg transition-opacity hover:opacity-90"
                >
                  <Plus size={14} strokeWidth={2} />
                  <span>自定义连接</span>
                </button>
              </>
            )}
          </div>
        </header>

        {/* 已连接状态行 */}
        {servers.length > 0 && (
          <section className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <span className="text-caption font-medium text-secondary">
                已连接（{servers.length}）
              </span>
              <button
                type="button"
                onClick={() => void loadAll()}
                className="inline-flex items-center gap-1 text-caption text-muted transition-colors hover:text-ink"
              >
                <RefreshCw size={12} className={isLoading ? 'animate-spin' : ''} />
                <span>刷新状态</span>
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {servers.map((server) => {
                const catalog = matchCatalogForServer(server);
                const needsLogin = server.authType === 'oauth' && server.oauthStatus !== 'authorized';
                const healthy = server.enabled && !needsLogin && !server.lastError && server.discoveredTools.length > 0;
                const scopeLabel = server.boundKnowledgeBaseIds.length === 0
                  ? '全部对话'
                  : server.boundKnowledgeBaseIds
                      .slice(0, 1)
                      .map((id) => kbNameMap.get(id) ?? '指定库')
                      .join('') + (server.boundKnowledgeBaseIds.length > 1 ? ` +${server.boundKnowledgeBaseIds.length - 1}` : '');
                return (
                  <div
                    key={server.id}
                    className={cn(
                      'group flex items-center gap-2.5 rounded-xl border border-line bg-surface py-2 pr-2.5 pl-3 transition-colors hover:border-line-strong',
                      !server.enabled && 'opacity-60',
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => openExistingServer(server)}
                      className="flex items-center gap-2.5 text-left"
                    >
                      {catalog ? (
                        <ConnectorBrandIcon brand={catalog.brand} size={26} />
                      ) : (
                        <AdminModuleIcon kind={DOMAIN_MAP[server.category].iconKind} size={26} />
                      )}
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span
                            className={cn(
                              'h-1.5 w-1.5 rounded-full',
                              healthy
                                ? 'bg-emerald-500'
                                : needsLogin
                                  ? 'bg-sky-500'
                                  : server.lastError
                                    ? 'bg-rose-500'
                                    : 'bg-amber-400',
                            )}
                          />
                          <span className="text-label font-medium text-ink">{server.name}</span>
                        </div>
                        <div className="text-micro text-muted">
                          {needsLogin
                            ? '待账号授权登录'
                            : server.discoveredTools.length > 0
                              ? `${server.discoveredTools.length} 项能力 · ${scopeLabel}`
                              : scopeLabel}
                        </div>
                      </div>
                    </button>
                    {canWrite && (
                      <div className="ml-1 flex items-center border-l border-line pl-2">
                        <Switch
                          size="small"
                          value={server.enabled}
                          onChange={(value) => void handleToggleServerEnabled(server, Boolean(value))}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* 视图切换：精选服务 vs 阿里云百炼 MCP 广场 */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3.5">
          <div className="inline-flex items-center gap-1 rounded-xl border border-line bg-subtle p-1">
            <button
              type="button"
              onClick={() => setStoreTab('catalog')}
              className={cn(
                'relative rounded-lg px-4 py-1.5 text-label transition-colors',
                storeTab === 'catalog'
                  ? 'font-semibold text-ink'
                  : 'font-medium text-muted hover:text-ink',
              )}
            >
              {storeTab === 'catalog' && (
                <motion.span
                  layoutId="mcp-store-tab-pill"
                  transition={NAV_PILL_SPRING}
                  className="absolute inset-0 rounded-lg border border-line/80 bg-surface shadow-[0_1px_3px_rgba(0,0,0,0.08)]"
                />
              )}
              <span className="relative z-10">精选服务 ({CONNECTOR_CATALOG.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setStoreTab('bailian')}
              className={cn(
                'relative inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-label transition-colors',
                storeTab === 'bailian'
                  ? 'font-semibold text-ink'
                  : 'font-medium text-muted hover:text-ink',
              )}
            >
              {storeTab === 'bailian' && (
                <motion.span
                  layoutId="mcp-store-tab-pill"
                  transition={NAV_PILL_SPRING}
                  className="absolute inset-0 rounded-lg border border-line/80 bg-surface shadow-[0_1px_3px_rgba(0,0,0,0.08)]"
                />
              )}
              <Cloud size={14} className="relative z-10" />
              <span className="relative z-10">百炼广场</span>
            </button>
          </div>
          <span className="hidden text-caption text-muted sm:inline">
            {storeTab === 'catalog'
              ? '已验证的常用行业与日常生产力 MCP 服务'
              : '直连阿里云百炼 MCP 广场，支持中文检索与 One-Key 一键接入'}
          </span>
        </div>

        {storeTab === 'bailian' ? (
          <McpBailianPlaza
            connectedServers={servers}
            canWrite={canWrite}
            onImported={loadAll}
            onManageExisting={openExistingServer}
            onNotify={notify}
          />
        ) : (
        <>
        {/* 搜索框 + 行业场景分类筛选 */}
        <section className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setCategoryFilter('all')}
              className={cn(
                'relative rounded-lg px-3 py-1.5 text-label font-medium transition-colors',
                categoryFilter === 'all' ? 'text-brand' : 'text-secondary hover:text-ink',
              )}
            >
              {categoryFilter === 'all' && (
                <motion.span
                  layoutId="connector-category-pill"
                  transition={NAV_PILL_SPRING}
                  className="absolute inset-0 rounded-lg bg-brand-soft"
                />
              )}
              <span className="relative z-10">全部 ({CONNECTOR_CATALOG.length})</span>
            </button>
            {DOMAIN_CATEGORIES.map((cat) => {
              const active = categoryFilter === cat.id;
              const count =
                CONNECTOR_CATALOG.filter((item) => item.category === cat.id).length +
                customOnlyServers.filter((s) => s.category === cat.id).length;
              if (cat.id === 'custom' && count === 0) return null;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategoryFilter(cat.id)}
                  className={cn(
                    'relative rounded-lg px-3 py-1.5 text-label font-medium transition-colors',
                    active ? 'text-brand' : 'text-secondary hover:text-ink',
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="connector-category-pill"
                      transition={NAV_PILL_SPRING}
                      className="absolute inset-0 rounded-lg bg-brand-soft"
                    />
                  )}
                  <span className="relative z-10">{cat.label}</span>
                </button>
              );
            })}
          </div>

          <div className="relative w-full sm:w-[230px]">
            <Search size={14} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索服务，如 Notion、天眼查、arXiv…"
              className="h-9 w-full rounded-lg border border-line bg-surface pr-3 pl-8.5 text-body-sm text-ink outline-none transition-colors placeholder:text-muted focus:border-brand"
            />
          </div>
        </section>

        {/* 真实 MCP 连接器商店卡片网格 */}
        <section className="grid grid-cols-[repeat(auto-fill,minmax(290px,1fr))] gap-3.5">
          {visibleCatalog.map((item) => {
            const connected = serverByCatalogId.get(item.id);
            const authMeta = authBadgeLabel(connected?.authType ?? item.authType);
            const isOAuthWaiting = connected?.authType === 'oauth' && connected.oauthStatus !== 'authorized';
            const boundNames = connected
              ? connected.boundKnowledgeBaseIds.map((id) => kbNameMap.get(id)).filter(Boolean)
              : [];

            return (
              <div
                key={item.id}
                onClick={() => openCatalogConnector(item)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openCatalogConnector(item);
                  }
                }}
                className={cn(
                  'group flex cursor-pointer flex-col justify-between rounded-2xl border bg-surface p-5 text-left transition-all hover:border-line-strong hover:shadow-[0_6px_20px_rgba(15,23,42,0.05)]',
                  connected ? 'border-line-strong' : 'border-line',
                )}
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <ConnectorBrandIcon brand={item.brand} size={40} />
                    {connected ? (
                      <span
                        className={cn(
                          'inline-flex h-7.5 items-center gap-1.5 rounded-lg border px-2.5 text-caption font-medium transition-colors',
                          isOAuthWaiting
                            ? 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                            : 'border-line bg-canvas text-ink group-hover:bg-hover',
                        )}
                      >
                        <span
                          className={cn(
                            'h-1.5 w-1.5 rounded-full',
                            isOAuthWaiting
                              ? 'bg-sky-500'
                              : connected.enabled
                                ? 'bg-emerald-500'
                                : 'bg-muted',
                          )}
                        />
                        {isOAuthWaiting ? '待授权' : connected.enabled ? '已连接' : '已暂停'}
                      </span>
                    ) : (
                      <span className="inline-flex h-7.5 items-center gap-1 rounded-lg border border-line bg-canvas px-2.5 text-caption font-medium text-ink transition-colors group-hover:border-brand group-hover:bg-brand group-hover:text-white">
                        {item.authType === 'oauth' ? (
                          <>
                            <LogIn size={12} strokeWidth={2} />
                            <span>登录连接</span>
                          </>
                        ) : item.authType === 'none' ? (
                          <>
                            <Zap size={12} strokeWidth={2} />
                            <span>一键连接</span>
                          </>
                        ) : (
                          <span>连接</span>
                        )}
                      </span>
                    )}
                  </div>

                  <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
                    <h3 className="text-body font-semibold text-ink">{item.name}</h3>
                    <span className={cn('rounded-md px-1.5 py-0.5 text-micro font-medium', authMeta.className)}>
                      {authMeta.label}
                    </span>
                  </div>
                  <p className="mt-1.5 line-clamp-2 text-body-sm leading-relaxed text-secondary">
                    {item.tagline}
                  </p>
                </div>

                <div className="mt-4 flex items-center justify-between gap-2 border-t border-line/60 pt-3 text-micro text-muted">
                  <span className="truncate">
                    {connected
                      ? boundNames.length > 0
                        ? `已绑定：${boundNames.join('、')}`
                        : connected.discoveredTools.length > 0
                          ? `全局生效 · ${connected.discoveredTools.length} 项能力`
                          : isOAuthWaiting
                            ? '点击前往官方账号授权登录'
                            : '已保存 · 点击检测能力'
                      : `${item.providerBadge} · ${item.pairingHint.replace(/^适合搭配：/u, '')}`}
                  </span>
                  <ChevronRight size={13} className="shrink-0 opacity-0 transition-opacity group-hover:opacity-100" />
                </div>
              </div>
            );
          })}

          {/* 用户自定义的 MCP 连接卡片 */}
          {visibleCustomServers.map((server) => {
            const authMeta = authBadgeLabel(server.authType);
            const boundNames = server.boundKnowledgeBaseIds.map((id) => kbNameMap.get(id)).filter(Boolean);
            return (
              <div
                key={server.id}
                onClick={() => openExistingServer(server)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openExistingServer(server);
                  }
                }}
                className="group flex cursor-pointer flex-col justify-between rounded-2xl border border-line-strong bg-surface p-5 text-left transition-all hover:shadow-[0_6px_20px_rgba(15,23,42,0.05)]"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <AdminModuleIcon kind={DOMAIN_MAP[server.category].iconKind} size={40} />
                    <span className="inline-flex h-7.5 items-center gap-1.5 rounded-lg border border-line bg-canvas px-2.5 text-caption font-medium text-ink">
                      <span className={cn('h-1.5 w-1.5 rounded-full', server.enabled ? 'bg-emerald-500' : 'bg-muted')} />
                      {server.enabled ? '已连接' : '已暂停'}
                    </span>
                  </div>
                  <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
                    <h3 className="text-body font-semibold text-ink">{server.name}</h3>
                    <span className={cn('rounded-md px-1.5 py-0.5 text-micro font-medium', authMeta.className)}>
                      {authMeta.label}
                    </span>
                  </div>
                  <p className="mt-1.5 line-clamp-2 text-body-sm leading-relaxed text-secondary">
                    {server.description || '自定义 MCP 外部服务连接'}
                  </p>
                </div>
                <div className="mt-4 flex items-center justify-between border-t border-line/60 pt-3 text-micro text-muted">
                  <span className="truncate">
                    {boundNames.length > 0
                      ? `已绑定：${boundNames.join('、')}`
                      : server.discoveredTools.length > 0
                        ? `全局生效 · ${server.discoveredTools.length} 项能力`
                        : '点击管理与检测'}
                  </span>
                  <ChevronRight size={13} className="shrink-0 opacity-0 transition-opacity group-hover:opacity-100" />
                </div>
              </div>
            );
          })}

          {/* 末尾轻量「添加自定义连接」引导卡片 */}
          {canWrite && (
            <button
              type="button"
              onClick={openCustomConnector}
              className="group flex min-h-[196px] flex-col items-center justify-center rounded-2xl border border-dashed border-line bg-surface/40 p-5 text-center transition-colors hover:border-line-strong hover:bg-surface"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-line bg-canvas text-secondary transition-colors group-hover:text-ink">
                <Plus size={18} strokeWidth={1.75} />
              </div>
              <div className="mt-3 text-label font-medium text-ink">连接其他 MCP 服务</div>
              <p className="mt-1 max-w-[230px] text-micro leading-relaxed text-muted">
                填入任意远程 MCP 地址（支持 OAuth 登录或 Token）或本机插件命令
              </p>
            </button>
          )}
        </section>

        {visibleCatalog.length === 0 && visibleCustomServers.length === 0 && (
          <div className="rounded-2xl border border-dashed border-line py-12 text-center text-body-sm text-muted">
            没有找到匹配「{searchQuery}」的服务，可以切换到上方「百炼广场」检索更多国内服务，或点击右上角「粘贴导入」接入任意 MCP。
          </div>
        )}
        </>
        )}
      </div>

      {/* ========================= 右侧滑出抽屉 0：粘贴 JSON / 命令导入 ========================= */}
      <McpImportDrawer
        open={importDrawerOpen}
        onClose={() => setImportDrawerOpen(false)}
        onEditSingle={openImportedConnector}
        onImported={(created) => {
          setServers((prev) => {
            const next = [...created, ...prev];
            onServersChanged?.(next);
            return next;
          });
        }}
        onNotify={notify}
      />

      {/* ========================= 右侧滑出抽屉 1：连接与管理 ========================= */}
      {typeof window !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {drawerOpen && (
              <motion.div
                key="connector-drawer-backdrop"
                variants={MODAL_BACKDROP_VARIANTS}
                initial="hidden"
                animate="visible"
                exit="exit"
                className="fixed inset-0 z-[90] flex justify-end bg-black/30 backdrop-blur-[2px]"
                onClick={() => setDrawerOpen(false)}
              >
                <motion.aside
                  variants={DRAWER_RIGHT_VARIANTS}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  role="dialog"
                  aria-modal="true"
                  aria-label="连接配置"
                  onClick={(e) => e.stopPropagation()}
                  className="flex h-full w-full max-w-[476px] flex-col border-l border-line bg-canvas shadow-2xl"
                >
                  {/* 抽屉头部 */}
                  <header className="flex items-center justify-between gap-3 border-b border-line bg-surface px-5 py-4">
                    <div className="flex min-w-0 items-center gap-3">
                      {activeCatalogItem ? (
                        <ConnectorBrandIcon brand={activeCatalogItem.brand} size={36} />
                      ) : (
                        <AdminModuleIcon kind={DOMAIN_MAP[drawerForm.category].iconKind} size={36} />
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h2 className="truncate text-body-lg font-semibold text-ink">
                            {drawerForm.editingId
                              ? drawerForm.name || '管理连接'
                              : `连接 ${drawerForm.name || '自定义扩展'}`}
                          </h2>
                          {activeCatalogItem && (
                            <a
                              href={activeCatalogItem.docsUrl}
                              target="_blank"
                              rel="noreferrer"
                              title="查看官方文档"
                              className="inline-flex items-center gap-0.5 text-micro text-muted hover:text-ink"
                            >
                              <span>文档</span>
                              <ExternalLink size={10.5} />
                            </a>
                          )}
                        </div>
                        <p className="mt-0.5 truncate text-caption text-muted">
                          {drawerForm.description || '接入外部能力，让对话与知识库联动'}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDrawerOpen(false)}
                      aria-label="关闭抽屉"
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-secondary hover:bg-hover hover:text-ink"
                    >
                      <X size={16} />
                    </button>
                  </header>

                  {/* 抽屉内容 */}
                  <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5">
                    {drawerError && (
                      <div className="rounded-xl border border-rose-500/30 bg-rose-500/8 px-3.5 py-2.5 text-caption leading-5 text-rose-700 dark:text-rose-300">
                        {drawerError}
                      </div>
                    )}

                    {/* 第一步：身份认证与接入 */}
                    <section className="space-y-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-label font-semibold text-ink">1. 身份授权与接入</h3>
                        {activeEditingServer?.lastConnectedAt && (
                          <span className="text-micro text-muted">
                            最近连通：{formatDateTime(activeEditingServer.lastConnectedAt)}
                          </span>
                        )}
                      </div>

                      {/* 名称（自定义或改名） */}
                      {(!activeCatalogItem || showAdvancedProtocol) && (
                        <label className="block space-y-1.5">
                          <span className="text-caption font-medium text-secondary">显示名称</span>
                          <input
                            value={drawerForm.name}
                            onChange={(e) => setDrawerForm((prev) => ({ ...prev, name: e.target.value }))}
                            placeholder="例如：公司内部财务系统 / 自建 ERP"
                            className="h-9.5 w-full rounded-lg border border-line bg-surface px-3 text-body-sm text-ink outline-none focus:border-brand"
                          />
                        </label>
                      )}

                      {/* 认证方式切换（自定义服务 或 支持 OAuth+Token 双模式的服务） */}
                      {(!activeCatalogItem || activeCatalogItem.supportsTokenFallback) && drawerForm.transport === 'http' && (
                        <div className="space-y-1.5">
                          <span className="text-caption font-medium text-secondary">认证方式</span>
                          <div className="grid grid-cols-3 gap-1.5">
                            {(
                              [
                                { id: 'oauth', label: '账号授权登录' },
                                { id: 'token', label: '密钥 / Token' },
                                { id: 'none', label: '免密直连' },
                              ] as Array<{ id: McpAuthType; label: string }>
                            ).map((mode) => (
                              <button
                                key={mode.id}
                                type="button"
                                onClick={() => setDrawerForm((prev) => ({ ...prev, authType: mode.id }))}
                                className={cn(
                                  'h-8.5 rounded-lg border text-caption font-medium transition-colors',
                                  drawerForm.authType === mode.id
                                    ? 'border-brand bg-brand-soft text-brand'
                                    : 'border-line bg-surface text-secondary hover:text-ink',
                                )}
                              >
                                {mode.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* 模式 A：OAuth 2.1 账号授权登录卡片 */}
                      {drawerForm.transport === 'http' && drawerForm.authType === 'oauth' && (
                        <div className="rounded-xl border border-line bg-surface p-4">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span
                                  className={cn(
                                    'h-2 w-2 rounded-full',
                                    activeEditingServer?.oauthStatus === 'authorized'
                                      ? 'bg-emerald-500'
                                      : activeEditingServer?.oauthStatus === 'expired'
                                        ? 'bg-amber-500'
                                        : 'bg-sky-500',
                                  )}
                                />
                                <span className="text-label font-semibold text-ink">
                                  {activeEditingServer?.oauthStatus === 'authorized'
                                    ? '已通过官方账号授权登录'
                                    : activeEditingServer?.oauthStatus === 'expired'
                                      ? '账号授权已过期，请重新登录'
                                      : `使用 ${drawerForm.name || '服务'} 账号登录`}
                                </span>
                              </div>
                              <p className="mt-1 text-caption leading-relaxed text-secondary">
                                {activeEditingServer?.oauthStatus === 'authorized'
                                  ? activeEditingServer.oauthExpiresAt
                                    ? `令牌有效期至 ${formatDateTime(activeEditingServer.oauthExpiresAt)}（过期自动续期）`
                                    : '授权令牌已加密保存在本地安全凭据库中。'
                                  : activeCatalogItem?.authHelperText ||
                                    '采用标准 MCP OAuth 2.1 + PKCE 协议，弹出官方登录页完成授权，无需手动复制 Token。'}
                              </p>
                            </div>
                          </div>

                          <div className="mt-3.5 flex flex-wrap items-center gap-2">
                            {canWrite && (
                              <button
                                type="button"
                                disabled={isSavingServer || authorizingId !== null}
                                onClick={() => void handleStartOAuthLogin()}
                                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-label font-medium text-accent-fg transition-opacity hover:opacity-90 disabled:opacity-50"
                              >
                                {authorizingId ? (
                                  <Loader2 size={14} className="animate-spin" />
                                ) : (
                                  <LogIn size={14} strokeWidth={1.9} />
                                )}
                                <span>
                                  {authorizingId
                                    ? '等待浏览器完成授权…'
                                    : activeEditingServer?.oauthStatus === 'authorized'
                                      ? '重新授权登录'
                                      : `前往 ${drawerForm.name || '服务'} 授权登录`}
                                </span>
                              </button>
                            )}
                            {canWrite && activeEditingServer?.oauthStatus === 'authorized' && (
                              <button
                                type="button"
                                onClick={() => void handleDisconnectOAuth(activeEditingServer)}
                                className="inline-flex h-9 items-center gap-1 rounded-lg border border-line bg-canvas px-3 text-caption font-medium text-secondary hover:border-rose-500/40 hover:text-rose-600"
                              >
                                <LogOut size={13} />
                                <span>退出登录</span>
                              </button>
                            )}
                          </div>

                          {pendingAuthUrl && (
                            <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-line bg-canvas px-3 py-2 text-micro text-secondary">
                              <span>如果没有自动弹出授权窗？</span>
                              <a
                                href={pendingAuthUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex shrink-0 items-center gap-1 font-medium text-ink underline underline-offset-2 hover:opacity-80"
                              >
                                <span>直接打开授权页</span>
                                <ExternalLink size={11} />
                              </a>
                            </div>
                          )}
                        </div>
                      )}

                      {/* 模式 B：免密直连提示 */}
                      {drawerForm.authType === 'none' && (
                        <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.05] px-3.5 py-3 text-caption leading-5 text-secondary">
                          <span className="font-medium text-emerald-700 dark:text-emerald-300">免密直连：</span>
                          {activeCatalogItem?.authHelperText || '该服务无需账号或密钥，点击下方「保存并连接」即可拉取可用能力。'}
                        </div>
                      )}

                      {/* 模式 C：密钥 / 应用凭证输入 */}
                      {drawerForm.authType === 'token' && activeCatalogItem && activeCatalogItem.credentialFields.length > 0 && (
                        <div className="space-y-3">
                          {activeCatalogItem.credentialFields.map((field) => {
                            const hasSaved = Boolean(
                              activeEditingServer &&
                                (field.target === 'header'
                                  ? activeEditingServer.headerNames.includes(field.key)
                                  : activeEditingServer.envKeys.includes(field.key)),
                            );
                            return (
                              <label key={field.key} className="block space-y-1.5">
                                <div className="flex items-center justify-between">
                                  <span className="text-caption font-medium text-secondary">{field.label}</span>
                                  {hasSaved && (
                                    <span className="text-micro text-emerald-600 dark:text-emerald-400">
                                      已加密保存（留空保留原值）
                                    </span>
                                  )}
                                </div>
                                <input
                                  type={field.secret ? 'password' : 'text'}
                                  value={drawerForm.credentialValues[field.key] ?? ''}
                                  onChange={(e) =>
                                    setDrawerForm((prev) => ({
                                      ...prev,
                                      credentialValues: {
                                        ...prev.credentialValues,
                                        [field.key]: e.target.value,
                                      },
                                    }))
                                  }
                                  placeholder={hasSaved ? '已保存，如需更换请输入新值' : field.placeholder}
                                  className="h-9.5 w-full rounded-lg border border-line bg-surface px-3 text-body-sm text-ink outline-none focus:border-brand"
                                />
                              </label>
                            );
                          })}
                        </div>
                      )}

                      {/* 自定义连接且选 HTTP 时直接展示服务地址 */}
                      {!activeCatalogItem && drawerForm.transport === 'http' && (
                        <label className="block space-y-1.5">
                          <span className="text-caption font-medium text-secondary">远程 MCP 服务地址</span>
                          <input
                            value={drawerForm.endpointUrl}
                            onChange={(e) => setDrawerForm((prev) => ({ ...prev, endpointUrl: e.target.value }))}
                            placeholder="https://mcp.example.com/mcp"
                            className="h-9.5 w-full rounded-lg border border-line bg-surface px-3 font-mono text-body-sm text-ink outline-none focus:border-brand"
                          />
                        </label>
                      )}

                      {/* 折叠的高级选项（地址/命令/自定义 OAuth Client ID/请求头/环境变量） */}
                      <div className="rounded-xl border border-line bg-surface/60">
                        <button
                          type="button"
                          onClick={() => setShowAdvancedProtocol((v) => !v)}
                          className="flex w-full items-center justify-between px-3.5 py-2.5 text-caption font-medium text-secondary hover:text-ink"
                        >
                          <span>高级选项（服务地址 / 协议 / 自定义凭证）</span>
                          {showAdvancedProtocol ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                        </button>
                        <AnimatePresence initial={false}>
                          {showAdvancedProtocol && (
                            <motion.div
                              variants={COLLAPSE_VARIANTS}
                              initial="hidden"
                              animate="visible"
                              exit="exit"
                              className="overflow-hidden"
                            >
                              <div className="space-y-3 border-t border-line px-3.5 py-3.5">
                                <div className="grid grid-cols-2 gap-1.5">
                                  {(['http', 'stdio'] as McpTransportType[]).map((mode) => (
                                    <button
                                      key={mode}
                                      type="button"
                                      onClick={() =>
                                        setDrawerForm((prev) => ({
                                          ...prev,
                                          transport: mode,
                                          authType: mode === 'stdio' && prev.authType === 'oauth' ? 'token' : prev.authType,
                                        }))
                                      }
                                      className={cn(
                                        'h-8 rounded-lg border text-caption font-medium',
                                        drawerForm.transport === mode
                                          ? 'border-brand bg-brand-soft text-brand'
                                          : 'border-line bg-canvas text-secondary',
                                      )}
                                    >
                                      {mode === 'http' ? '远程服务 (HTTP)' : '本机插件 (命令)'}
                                    </button>
                                  ))}
                                </div>

                                <div className="space-y-1.5">
                                  <span className="text-micro text-muted">所属场景</span>
                                  <div className="flex flex-wrap gap-1.5">
                                    {DOMAIN_CATEGORIES.map((cat) => (
                                      <button
                                        key={cat.id}
                                        type="button"
                                        onClick={() => setDrawerForm((prev) => ({ ...prev, category: cat.id }))}
                                        className={cn(
                                          'rounded-md border px-2 py-1 text-micro font-medium',
                                          drawerForm.category === cat.id
                                            ? 'border-brand bg-brand-soft text-brand'
                                            : 'border-line bg-canvas text-secondary',
                                        )}
                                      >
                                        {cat.label}
                                      </button>
                                    ))}
                                  </div>
                                </div>

                                {drawerForm.transport === 'http' ? (
                                  <>
                                    <label className="block space-y-1">
                                      <span className="text-micro text-muted">MCP 端点地址</span>
                                      <input
                                        value={drawerForm.endpointUrl}
                                        onChange={(e) => setDrawerForm((prev) => ({ ...prev, endpointUrl: e.target.value }))}
                                        placeholder="https://mcp.example.com/mcp"
                                        className="h-9 w-full rounded-lg border border-line bg-canvas px-3 font-mono text-caption text-ink outline-none focus:border-brand"
                                      />
                                    </label>
                                    {drawerForm.authType === 'oauth' ? (
                                      <div className="space-y-2.5 rounded-lg border border-line/80 bg-canvas/70 p-2.5">
                                        <div className="text-micro text-muted">
                                          标准 MCP OAuth 2.1 支持自动注册客户端；仅当服务商要求手动填写时再配置以下字段：
                                        </div>
                                        <input
                                          value={drawerForm.oauthClientId}
                                          onChange={(e) => setDrawerForm((prev) => ({ ...prev, oauthClientId: e.target.value }))}
                                          placeholder="自定义 OAuth Client ID（可选）"
                                          className="h-8.5 w-full rounded-md border border-line bg-canvas px-2.5 font-mono text-caption text-ink outline-none focus:border-brand"
                                        />
                                        <input
                                          type="password"
                                          value={drawerForm.oauthClientSecret}
                                          onChange={(e) => setDrawerForm((prev) => ({ ...prev, oauthClientSecret: e.target.value }))}
                                          placeholder="自定义 OAuth Client Secret（可选，加密保存）"
                                          className="h-8.5 w-full rounded-md border border-line bg-canvas px-2.5 font-mono text-caption text-ink outline-none focus:border-brand"
                                        />
                                        <input
                                          value={drawerForm.oauthScope}
                                          onChange={(e) => setDrawerForm((prev) => ({ ...prev, oauthScope: e.target.value }))}
                                          placeholder="自定义 Scope（可选，空格分隔）"
                                          className="h-8.5 w-full rounded-md border border-line bg-canvas px-2.5 font-mono text-caption text-ink outline-none focus:border-brand"
                                        />
                                      </div>
                                    ) : (
                                      <label className="block space-y-1">
                                        <span className="text-micro text-muted">请求头（每行 Key: Value，加密保存）</span>
                                        <textarea
                                          rows={2}
                                          value={drawerForm.extraHeadersText}
                                          onChange={(e) => setDrawerForm((prev) => ({ ...prev, extraHeadersText: e.target.value }))}
                                          placeholder="Authorization: Bearer your_token"
                                          className="w-full rounded-lg border border-line bg-canvas p-2.5 font-mono text-caption text-ink outline-none focus:border-brand"
                                        />
                                      </label>
                                    )}
                                  </>
                                ) : (
                                  <>
                                    <div className="grid grid-cols-3 gap-2">
                                      <label className="col-span-1 block space-y-1">
                                        <span className="text-micro text-muted">命令</span>
                                        <input
                                          value={drawerForm.command}
                                          onChange={(e) => setDrawerForm((prev) => ({ ...prev, command: e.target.value }))}
                                          placeholder="npx / uvx"
                                          className="h-9 w-full rounded-lg border border-line bg-canvas px-2.5 font-mono text-caption text-ink outline-none focus:border-brand"
                                        />
                                      </label>
                                      <label className="col-span-2 block space-y-1">
                                        <span className="text-micro text-muted">参数（每行一个）</span>
                                        <textarea
                                          rows={2}
                                          value={drawerForm.argsText}
                                          onChange={(e) => setDrawerForm((prev) => ({ ...prev, argsText: e.target.value }))}
                                          className="w-full rounded-lg border border-line bg-canvas p-2 font-mono text-caption text-ink outline-none focus:border-brand"
                                        />
                                      </label>
                                    </div>
                                    <label className="block space-y-1">
                                      <span className="text-micro text-muted">附加环境变量（每行 KEY=VALUE，加密保存）</span>
                                      <textarea
                                        rows={2}
                                        value={drawerForm.extraEnvText}
                                        onChange={(e) => setDrawerForm((prev) => ({ ...prev, extraEnvText: e.target.value }))}
                                        placeholder="API_KEY=..."
                                        className="w-full rounded-lg border border-line bg-canvas p-2.5 font-mono text-caption text-ink outline-none focus:border-brand"
                                      />
                                    </label>
                                  </>
                                )}
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    </section>

                    {/* 第二步：知识库联动 */}
                    <section className="space-y-3">
                      <div>
                        <h3 className="text-label font-semibold text-ink">2. 在哪些知识库生效</h3>
                        <p className="mt-0.5 text-caption text-muted">
                          绑定专属知识库后，只在对话挂载该知识库时自动启用此扩展
                        </p>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setDrawerForm((prev) => ({ ...prev, kbScopeMode: 'all', boundKnowledgeBaseIds: [] }))}
                          className={cn(
                            'rounded-xl border px-3 py-2.5 text-left transition-colors',
                            drawerForm.kbScopeMode === 'all'
                              ? 'border-brand bg-brand-soft text-brand'
                              : 'border-line bg-surface text-secondary hover:text-ink',
                          )}
                        >
                          <div className="text-label font-medium">所有对话可用</div>
                          <div className="mt-0.5 text-micro text-muted">工作区全局生效</div>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDrawerForm((prev) => ({ ...prev, kbScopeMode: 'selected' }))}
                          className={cn(
                            'rounded-xl border px-3 py-2.5 text-left transition-colors',
                            drawerForm.kbScopeMode === 'selected'
                              ? 'border-brand bg-brand-soft text-brand'
                              : 'border-line bg-surface text-secondary hover:text-ink',
                          )}
                        >
                          <div className="text-label font-medium">绑定专属知识库</div>
                          <div className="mt-0.5 text-micro text-muted">按场景自动加载</div>
                        </button>
                      </div>

                      {drawerForm.kbScopeMode === 'selected' && (
                        <div className="grid max-h-40 gap-1.5 overflow-y-auto pt-1 sm:grid-cols-2">
                          {knowledgeBases.length === 0 ? (
                            <p className="col-span-2 text-caption text-muted">当前工作区还没有知识库</p>
                          ) : (
                            knowledgeBases.map((kb) => {
                              const selected = drawerForm.boundKnowledgeBaseIds.includes(kb.id);
                              return (
                                <button
                                  key={kb.id}
                                  type="button"
                                  onClick={() =>
                                    setDrawerForm((prev) => ({
                                      ...prev,
                                      boundKnowledgeBaseIds: selected
                                        ? prev.boundKnowledgeBaseIds.filter((id) => id !== kb.id)
                                        : [...prev.boundKnowledgeBaseIds, kb.id],
                                    }))
                                  }
                                  className={cn(
                                    'flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-caption transition-colors',
                                    selected
                                      ? 'border-brand bg-brand-soft font-medium text-brand'
                                      : 'border-line bg-surface text-secondary hover:text-ink',
                                  )}
                                >
                                  <KnowledgeBaseIcon name={kb.name} icon={kb.icon} size="sm" />
                                  <span className="min-w-0 flex-1 truncate">{kb.name}</span>
                                  {selected && <Check size={13} className="shrink-0 text-ink" />}
                                </button>
                              );
                            })
                          )}
                        </div>
                      )}
                    </section>

                    {/* 第三步：权限与安全 */}
                    <section className="space-y-3">
                      <h3 className="text-label font-semibold text-ink">3. 权限与安全</h3>
                      <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface px-3.5 py-3">
                        <div className="flex items-start gap-2.5">
                          <ShieldCheck size={16} strokeWidth={1.75} className="mt-0.5 shrink-0 text-secondary" />
                          <div>
                            <div className="text-label font-medium text-ink">执行前先征得我同意</div>
                            <p className="mt-0.5 text-micro text-muted">
                              AI 调用此服务前会在对话里弹出确认卡片，避免误操作
                            </p>
                          </div>
                        </div>
                        <Switch
                          value={drawerForm.requireConfirmation}
                          onChange={(value) => setDrawerForm((prev) => ({ ...prev, requireConfirmation: Boolean(value) }))}
                        />
                      </div>

                      {activeEditingServer && activeEditingServer.discoveredTools.length > 0 && (
                        <div className="space-y-2 pt-1">
                          <div className="flex items-center justify-between">
                            <span className="text-caption font-medium text-secondary">
                              可用能力（{activeEditingServer.discoveredTools.length} 项）
                            </span>
                            <span className="text-micro text-muted">按需关闭不需要的工具</span>
                          </div>
                          <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
                            {activeEditingServer.discoveredTools.map((tool) => {
                              const enabled =
                                drawerForm.enabledTools.length === 0 ||
                                drawerForm.enabledTools.includes(tool.name);
                              return (
                                <div
                                  key={tool.name}
                                  className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                                >
                                  <div className="min-w-0">
                                    <div className="truncate font-mono text-caption font-medium text-ink">
                                      {tool.name}
                                    </div>
                                    {tool.description && (
                                      <p className="mt-0.5 line-clamp-1 text-micro text-muted">
                                        {tool.description}
                                      </p>
                                    )}
                                  </div>
                                  <Switch
                                    size="small"
                                    value={enabled}
                                    onChange={() => void handleToggleToolInDrawer(tool.name)}
                                  />
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </section>
                  </div>

                  {/* 抽屉底部操作栏 */}
                  <footer className="flex items-center justify-between gap-2 border-t border-line bg-surface px-5 py-3.5">
                    <div>
                      {canWrite && activeEditingServer && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteServer(activeEditingServer)}
                          className="inline-flex h-9 items-center gap-1 rounded-lg px-2.5 text-caption text-rose-600 transition-colors hover:bg-rose-500/10"
                        >
                          <Trash2 size={13.5} />
                          <span>断开连接</span>
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {canWrite && (
                        <>
                          <button
                            type="button"
                            disabled={isSavingServer || testingId !== null || authorizingId !== null}
                            onClick={() => void handleSaveServer(true)}
                            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-canvas px-3.5 text-label font-medium text-ink transition-colors hover:bg-hover disabled:opacity-50"
                          >
                            {testingId ? <Loader2 size={13.5} className="animate-spin" /> : <RefreshCw size={13.5} />}
                            <span>{drawerForm.authType === 'none' ? '保存并连接' : '检测连通'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={isSavingServer || authorizingId !== null}
                            onClick={() => void handleSaveServer(false)}
                            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-label font-medium text-accent-fg transition-opacity hover:opacity-90 disabled:opacity-50"
                          >
                            {isSavingServer && !testingId && <Loader2 size={13.5} className="animate-spin" />}
                            <span>完成</span>
                          </button>
                        </>
                      )}
                    </div>
                  </footer>
                </motion.aside>
              </motion.div>
            )}
          </AnimatePresence>,
          window.document.body,
        )}

      {/* ========================= 右侧滑出抽屉 2：开放给外部 AI ========================= */}
      {typeof window !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {exposeDrawerOpen && (
              <motion.div
                key="expose-drawer-backdrop"
                variants={MODAL_BACKDROP_VARIANTS}
                initial="hidden"
                animate="visible"
                exit="exit"
                className="fixed inset-0 z-[90] flex justify-end bg-black/30 backdrop-blur-[2px]"
                onClick={() => setExposeDrawerOpen(false)}
              >
                <motion.aside
                  variants={DRAWER_RIGHT_VARIANTS}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  role="dialog"
                  aria-modal="true"
                  aria-label="开放给外部 AI"
                  onClick={(e) => e.stopPropagation()}
                  className="flex h-full w-full max-w-[480px] flex-col border-l border-line bg-canvas shadow-2xl"
                >
                  <header className="flex items-center justify-between gap-3 border-b border-line bg-surface px-5 py-4">
                    <div className="flex items-center gap-3">
                      <McpApiIcon size={36} />
                      <div>
                        <h2 className="text-body-lg font-semibold text-ink">开放给外部 AI</h2>
                        <p className="mt-0.5 text-caption text-muted">
                          让 Cursor、Claude、飞书/钉钉 AI 或内部系统安全检索你的知识库
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setExposeDrawerOpen(false)}
                      aria-label="关闭抽屉"
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-secondary hover:bg-hover hover:text-ink"
                    >
                      <X size={16} />
                    </button>
                  </header>

                  <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5">
                    <section className="rounded-xl border border-line bg-surface p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-label font-medium text-ink">Knowria 服务地址</span>
                        <button
                          type="button"
                          onClick={() => void copyText('expose-url', mcpEndpointUrl)}
                          className="inline-flex h-6.5 items-center gap-1 rounded-md border border-line bg-canvas px-2 text-micro text-secondary hover:text-ink"
                        >
                          {copiedId === 'expose-url' ? <Check size={11.5} className="text-emerald-600" /> : <Copy size={11.5} />}
                          <span>{copiedId === 'expose-url' ? '已复制' : '复制地址'}</span>
                        </button>
                      </div>
                      <code className="mt-2 block truncate rounded-lg bg-canvas px-2.5 py-2 font-mono text-caption text-secondary">
                        {mcpEndpointUrl}
                      </code>
                    </section>

                    <AnimatePresence>
                      {newlyCreatedKey && (
                        <motion.section
                          initial={{ opacity: 0, y: 6 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          className="rounded-xl border border-emerald-500/35 bg-emerald-500/[0.06] p-3.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="text-label font-semibold text-emerald-800 dark:text-emerald-300">
                                密钥「{newlyCreatedKey.apiKey.name}」已创建
                              </div>
                              <p className="mt-0.5 text-micro text-secondary">
                                仅展示这一次，请立即复制保存。
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setNewlyCreatedKey(null)}
                              className="rounded p-1 text-secondary hover:text-ink"
                            >
                              <X size={14} />
                            </button>
                          </div>
                          <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-canvas px-2.5 py-2">
                            <code className="min-w-0 flex-1 break-all font-mono text-caption text-ink">
                              {newlyCreatedKey.secretKey}
                            </code>
                            <button
                              type="button"
                              onClick={() => void copyText('secret-key', newlyCreatedKey.secretKey)}
                              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-accent px-2.5 text-micro font-medium text-accent-fg"
                            >
                              {copiedId === 'secret-key' ? <Check size={11.5} /> : <Copy size={11.5} />}
                              <span>{copiedId === 'secret-key' ? '已复制' : '复制'}</span>
                            </button>
                          </div>
                        </motion.section>
                      )}
                    </AnimatePresence>

                    <section className="space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="text-label font-semibold text-ink">访问密钥</h3>
                        {canWrite && !showCreateKeyForm && (
                          <button
                            type="button"
                            onClick={() => setShowCreateKeyForm(true)}
                            className="inline-flex h-7.5 items-center gap-1 rounded-lg bg-accent px-2.5 text-caption font-medium text-accent-fg hover:opacity-90"
                          >
                            <KeyRound size={12.5} />
                            <span>新建密钥</span>
                          </button>
                        )}
                      </div>

                      <AnimatePresence initial={false}>
                        {showCreateKeyForm && (
                          <motion.div
                            variants={COLLAPSE_VARIANTS}
                            initial="hidden"
                            animate="visible"
                            exit="exit"
                            className="overflow-hidden"
                          >
                            <div className="space-y-3 rounded-xl border border-line-strong bg-surface p-3.5">
                              <input
                                value={keyName}
                                onChange={(e) => setKeyName(e.target.value)}
                                placeholder="给密钥起个名字（如：Cursor / 飞书助理）"
                                className="h-9 w-full rounded-lg border border-line bg-canvas px-3 text-body-sm text-ink outline-none focus:border-brand"
                              />
                              <div className="grid grid-cols-2 gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setKeyScope('read')}
                                  className={cn(
                                    'h-8 rounded-lg border text-caption font-medium',
                                    keyScope === 'read' ? 'border-brand bg-brand-soft text-brand' : 'border-line bg-canvas text-secondary',
                                  )}
                                >
                                  仅查资料（推荐）
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setKeyScope('read_write')}
                                  className={cn(
                                    'h-8 rounded-lg border text-caption font-medium',
                                    keyScope === 'read_write' ? 'border-brand bg-brand-soft text-brand' : 'border-line bg-canvas text-secondary',
                                  )}
                                >
                                  查资料 + 写笔记
                                </button>
                              </div>
                              <div className="flex gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setKeyKbScopeMode('all')}
                                  className={cn(
                                    'h-7.5 rounded-lg border px-2.5 text-micro font-medium',
                                    keyKbScopeMode === 'all' ? 'border-brand bg-brand-soft text-brand' : 'border-line bg-canvas text-secondary',
                                  )}
                                >
                                  全部知识库
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setKeyKbScopeMode('selected')}
                                  className={cn(
                                    'h-7.5 rounded-lg border px-2.5 text-micro font-medium',
                                    keyKbScopeMode === 'selected' ? 'border-brand bg-brand-soft text-brand' : 'border-line bg-canvas text-secondary',
                                  )}
                                >
                                  指定知识库
                                </button>
                              </div>
                              {keyKbScopeMode === 'selected' && (
                                <div className="grid max-h-32 gap-1.5 overflow-y-auto sm:grid-cols-2">
                                  {knowledgeBases.map((kb) => {
                                    const selected = keyAllowedKbIds.includes(kb.id);
                                    return (
                                      <button
                                        key={kb.id}
                                        type="button"
                                        onClick={() =>
                                          setKeyAllowedKbIds((prev) =>
                                            selected ? prev.filter((id) => id !== kb.id) : [...prev, kb.id],
                                          )
                                        }
                                        className={cn(
                                          'flex items-center gap-1.5 rounded-lg border px-2 py-1.5 text-left text-caption',
                                          selected ? 'border-brand bg-brand-soft font-medium text-brand' : 'border-line bg-canvas text-secondary',
                                        )}
                                      >
                                        <span className="min-w-0 flex-1 truncate">{kb.name}</span>
                                        {selected && <Check size={12} />}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setShowCreateKeyForm(false)}
                                  className="h-8 rounded-lg border border-line bg-canvas px-3 text-caption text-secondary hover:text-ink"
                                >
                                  取消
                                </button>
                                <button
                                  type="button"
                                  disabled={isCreatingKey}
                                  onClick={() => void handleCreateApiKey()}
                                  className="inline-flex h-8 items-center gap-1 rounded-lg bg-accent px-3 text-caption font-medium text-accent-fg disabled:opacity-50"
                                >
                                  {isCreatingKey && <Loader2 size={12} className="animate-spin" />}
                                  <span>生成密钥</span>
                                </button>
                              </div>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>

                      {apiKeys.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-line bg-surface/50 px-4 py-7 text-center text-caption text-muted">
                          还没有创建密钥，点击「新建密钥」即可让外部 AI 安全读取你的知识库。
                        </div>
                      ) : (
                        <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
                          {apiKeys.map((item) => {
                            const revoked = Boolean(item.revokedAt);
                            return (
                              <div
                                key={item.id}
                                className={cn('flex items-center justify-between gap-3 px-3.5 py-3', revoked && 'opacity-50')}
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="truncate text-label font-medium text-ink">{item.name}</span>
                                    <code className="text-micro text-muted">{item.keyPrefix}•••</code>
                                  </div>
                                  <div className="mt-0.5 text-micro text-muted">
                                    {item.scope === 'read_write' ? '读写' : '只读'} ·{' '}
                                    {item.allowedKnowledgeBaseIds.length === 0
                                      ? '全部知识库'
                                      : `${item.allowedKnowledgeBaseIds.length} 个知识库`}{' '}
                                    · {revoked ? '已停用' : formatDateTime(item.lastUsedAt)}
                                  </div>
                                </div>
                                {canWrite && !revoked && (
                                  <button
                                    type="button"
                                    onClick={() => void handleRevokeApiKey(item)}
                                    className="shrink-0 rounded-md px-2 py-1 text-micro text-secondary hover:bg-rose-500/10 hover:text-rose-600"
                                  >
                                    停用
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </section>

                    <section className="rounded-xl border border-line bg-surface p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-label font-medium text-ink">粘贴到 Cursor / Claude 配置</span>
                        <button
                          type="button"
                          onClick={() => void copyText('client-json', clientConfigSnippet)}
                          className="inline-flex h-6.5 items-center gap-1 rounded-md border border-line bg-canvas px-2 text-micro text-secondary hover:text-ink"
                        >
                          {copiedId === 'client-json' ? <Check size={11.5} className="text-emerald-600" /> : <Copy size={11.5} />}
                          <span>{copiedId === 'client-json' ? '已复制' : '复制配置'}</span>
                        </button>
                      </div>
                      <pre className="mt-2 overflow-x-auto rounded-lg bg-canvas p-2.5 font-mono text-micro leading-5 text-secondary">
                        {clientConfigSnippet}
                      </pre>
                    </section>
                  </div>
                </motion.aside>
              </motion.div>
            )}
          </AnimatePresence>,
          window.document.body,
        )}
    </div>
  );
}
