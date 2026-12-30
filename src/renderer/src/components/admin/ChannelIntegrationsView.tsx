import { AnimatePresence, motion } from 'framer-motion';
import {
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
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
  SlidersHorizontal,
  X,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Switch } from 'tdesign-react';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import {
  DRAWER_RIGHT_VARIANTS,
  MODAL_BACKDROP_VARIANTS,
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
import { confirmAction } from '../ui/ConfirmDialogHost';
import { ModelSelect } from '../ui/ModelSelect';
import type { ParsedImportedMcpServer } from './mcp-config-importer';
import {
  CONNECTOR_CATALOG,
  DOMAIN_CATEGORIES,
  DOMAIN_MAP,
  type CatalogConnector,
} from './mcp-connector-catalog';
import { McpImportDrawer } from './McpImportDrawer';

interface ChannelIntegrationsViewProps {
  knowledgeBases: KnowledgeBase[];
  canWrite?: boolean;
  onNotify?: (message: string, variant?: 'success' | 'error' | 'info') => void;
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

function formatShortDate(value?: string | null): string {
  if (!value) return '尚未连接';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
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

function isReadOnlyToolName(name: string): boolean {
  const tokens = name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const ro = new Set(['search', 'get', 'fetch', 'read', 'list', 'query', 'find', 'download', 'retrieve', 'describe', 'view', 'lookup', 'check']);
  const rw = new Set(['create', 'update', 'delete', 'remove', 'move', 'upload', 'write', 'set', 'post', 'send', 'add']);
  const idx = tokens.findIndex(t => ro.has(t) || rw.has(t));
  if (idx < 0) return false;
  if (rw.has(tokens[idx]!)) return false;
  return !tokens.slice(idx + 1).some(t => rw.has(t));
}

export function ChannelIntegrationsView({
  knowledgeBases,
  canWrite = true,
  onNotify,
  onServersChanged,
}: ChannelIntegrationsViewProps) {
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

  // 连接/管理抽屉
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerForm, setDrawerForm] = useState<DrawerFormState>(createEmptyDrawerForm);
  const [showAdvancedProtocol, setShowAdvancedProtocol] = useState(false);
  const [showTokenFallback, setShowTokenFallback] = useState(false);
  const [toolsExpanded, setToolsExpanded] = useState(false);
  const [toolFilter, setToolFilter] = useState<'all' | 'read' | 'write'>('all');
  const [isSavingServer, setIsSavingServer] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  // 「开放给外部 AI」抽屉
  const [exposeDrawerOpen, setExposeDrawerOpen] = useState(false);
  const [showCreateKeyForm, setShowCreateKeyForm] = useState(false);
  const [keyName, setKeyName] = useState('');
  const [keyScope, setKeyScope] = useState<ApiKeyScope>('read');
  const [keyKbScopeMode, setKeyKbScopeMode] = useState<'all' | 'selected'>('all');
  const [keyAllowedKbIds, setKeyAllowedKbIds] = useState<string[]>([]);
  const [isCreatingKey, setIsCreatingKey] = useState(false);
  const [newlyCreatedKey, setNewlyCreatedKey] = useState<CreatedApiKeyResult | null>(null);

  const notify = useCallback((message: string, variant?: 'success' | 'error' | 'info') => {
    onNotify?.(message, variant);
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
      notify(error instanceof Error ? error.message : '加载连接与扩展失败', 'error');
    } finally {
      setIsLoading(false);
    }
  }, [notify, onServersChanged]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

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
        notify(`${data.serverName || '扩展'} 登录成功${typeof data.toolCount === 'number' && data.toolCount > 0 ? `，已发现 ${data.toolCount} 项能力` : ''}`);
        void loadAll();
      } else {
        const msg = data.error || '账号授权未完成，请重试';
        setDrawerError(msg);
        notify(msg, 'error');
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
      if (matched && !map.has(matched.id)) map.set(matched.id, server);
    }
    return map;
  }, [servers]);


  const fillFormFromServer = (server: McpServerRecord, catalog?: CatalogConnector) => {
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
  };

  const openCatalogConnector = (item: CatalogConnector) => {
    const existing = serverByCatalogId.get(item.id);
    setDrawerError(null);
    setPendingAuthUrl(null);
    setShowAdvancedProtocol(false);
    setShowTokenFallback(item.supportsTokenFallback ? false : item.authType === 'token' && false);
    setToolsExpanded(false);
    setToolFilter('all');
    if (existing) {
      fillFormFromServer(existing, item);
      setShowTokenFallback(existing.authType === 'token');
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
    setShowAdvancedProtocol(false);
    setShowTokenFallback(true);
    setToolsExpanded(false);
    setToolFilter('all');
    setDrawerForm({ ...createEmptyDrawerForm(), authType: 'token' });
    setDrawerOpen(true);
  };

  const openImportedConnector = (parsed: ParsedImportedMcpServer) => {
    setDrawerError(null);
    setPendingAuthUrl(null);
    setShowAdvancedProtocol(true);
    setShowTokenFallback(true);
    setToolsExpanded(false);
    setDrawerForm({
      editingId: null,
      catalogId: null,
      name: parsed.name,
      description: parsed.description,
      category: parsed.category,
      transport: parsed.transport,
      authType: parsed.authType === 'oauth' ? 'token' : parsed.authType,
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
    setShowTokenFallback(server.authType !== 'oauth');
    setToolsExpanded(false);
    setToolFilter('all');
    fillFormFromServer(server, catalog);
    setDrawerOpen(true);
  };

  const copyText = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      notify('复制失败，请手动选中复制', 'error');
    }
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

    const args = drawerForm.argsText.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);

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
      setDrawerError('请先填写名称');
      return null;
    }
    if (drawerForm.transport === 'http' && !drawerForm.endpointUrl.trim()) {
      setDrawerError('请填写服务地址');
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

  const handleSaveServer = async (closeOnSuccess: boolean) => {
    setDrawerError(null);
    setIsSavingServer(true);
    try {
      const saved = await persistDrawerServer();
      if (!saved) return;

      setTestingId(saved.id);
      try {
        const testResult = await api.testMcpServer(saved.id);
        await loadAll();
        if (testResult.ok) {
          notify(`「${saved.name}」连接成功，已发现 ${testResult.tools.length} 项可用能力`);
          if (closeOnSuccess) setDrawerOpen(false);
        } else {
          setDrawerError(testResult.error || '连接检测未通过，请检查密钥或网络');
        }
      } finally {
        setTestingId(null);
      }
    } catch (error) {
      setDrawerError(error instanceof Error ? error.message : '保存连接失败');
    } finally {
      setIsSavingServer(false);
    }
  };

  const handleStartOAuthLogin = async () => {
    setDrawerError(null);
    setPendingAuthUrl(null);
    const width = 560;
    const height = 700;
    const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
    const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));

    const popup = window.open('about:blank', 'knowria-mcp-oauth', `width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`);
    if (popup) {
      try {
        const safeName = drawerForm.name?.trim() || '第三方';
        popup.document.title = `正在前往 ${safeName} 授权登录 · Knowria`;
        const doc = popup.document;
        doc.body.textContent = '';
        doc.body.style.margin = '0';
        const wrap = doc.createElement('div');
        wrap.setAttribute(
          'style',
          "font-family:-apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif;height:100vh;margin:0;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#faf9fc;color:#1c1c24;text-align:center;padding:24px;",
        );
        const heading = doc.createElement('div');
        heading.setAttribute('style', 'font-size:15px;font-weight:600;margin-bottom:8px;');
        heading.textContent = '正在前往官方授权登录…';
        const desc = doc.createElement('div');
        desc.setAttribute('style', 'font-size:13px;color:#646570;');
        desc.textContent = `马上跳转到 ${safeName} 登录页面`;
        wrap.append(heading, desc);
        doc.body.appendChild(wrap);
      } catch {
        // 跨源限制忽略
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
        setDrawerError('浏览器拦截了授权弹窗，请点击下方「打开授权页面」完成登录');
        return;
      }
      notify(`已打开 ${saved.name} 授权页面，请在弹出的窗口中完成登录`);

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
      title: `退出「${server.name}」登录？`,
      description: '本机保存的登录状态会被清除，下次使用需要重新登录。',
      confirmText: '退出登录',
      danger: false,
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
      notify(error instanceof Error ? error.message : '切换扩展状态失败', 'error');
    }
  };

  const handleTestExistingServer = async (server: McpServerRecord) => {
    setTestingId(server.id);
    try {
      const result = await api.testMcpServer(server.id);
      await loadAll();
      if (result.ok) notify(`「${server.name}」连接正常，共 ${result.tools.length} 项工具`);
      else notify(result.error || '连接失败', 'error');
    } catch (error) {
      notify(error instanceof Error ? error.message : '连接测试失败', 'error');
    } finally {
      setTestingId(null);
    }
  };

  const handleDeleteServer = async (server: McpServerRecord) => {
    const confirmed = await confirmAction({
      title: `断开「${server.name}」？`,
      description: '会从扩展列表中移除它，并删除本机保存的密钥或登录令牌。对方服务里的文件（如 Notion 页面）不受影响。',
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
      notify(error instanceof Error ? error.message : '断开连接失败', 'error');
    }
  };

  const handleToggleToolInDrawer = async (toolName: string) => {
    if (!activeEditingServer) return;
    const allNames = activeEditingServer.discoveredTools.map((tool) => tool.name);
    const currentSet = new Set(drawerForm.enabledTools.length === 0 ? allNames : drawerForm.enabledTools);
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
      notify(error instanceof Error ? error.message : '更新工具开关失败', 'error');
    }
  };

  const handleBulkEnableTools = async (mode: 'all' | 'readonly') => {
    if (!activeEditingServer) return;
    const allTools = activeEditingServer.discoveredTools;
    const nextEnabled = mode === 'all' ? [] : allTools.filter(t => isReadOnlyToolName(t.name)).map(t => t.name);
    setDrawerForm((prev) => ({ ...prev, enabledTools: nextEnabled }));
    try {
      const updated = await api.updateMcpServer(activeEditingServer.id, { enabledTools: nextEnabled });
      setServers((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      notify(mode === 'all' ? '已启用全部工具' : '已仅保留只读工具开启');
    } catch (error) {
      notify(error instanceof Error ? error.message : '批量更新工具失败', 'error');
    }
  };

  const handleCreateApiKey = async () => {
    if (!keyName.trim()) { notify('请填写密钥名称', 'error'); return; }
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
      notify(error instanceof Error ? error.message : '创建密钥失败', 'error');
    } finally {
      setIsCreatingKey(false);
    }
  };

  const handleRevokeApiKey = async (record: ApiKeyRecord) => {
    const confirmed = await confirmAction({
      title: `停用密钥「${record.name}」？`,
      description: '正在用这个密钥连接的外部工具会立即无法访问。',
      confirmText: '停用',
      danger: true,
    });
    if (!confirmed) return;
    try {
      await api.revokeApiKey(record.id);
      await loadAll();
      notify(`已停用密钥「${record.name}」`);
    } catch (error) {
      notify(error instanceof Error ? error.message : '停用密钥失败', 'error');
    }
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();

  // 商店区：未连接的官方目录扩展（已连接的集中在上方「我的扩展」展示，避免重复出现两遍）
  const visibleCatalog = useMemo(() => {
    return CONNECTOR_CATALOG.filter((item) => {
      if (serverByCatalogId.has(item.id)) return false;
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (!normalizedQuery) return true;
      return (
        item.name.toLowerCase().includes(normalizedQuery) ||
        item.tagline.toLowerCase().includes(normalizedQuery) ||
        item.pairingHint.toLowerCase().includes(normalizedQuery) ||
        DOMAIN_MAP[item.category].label.includes(normalizedQuery)
      );
    });
  }, [serverByCatalogId, categoryFilter, normalizedQuery]);

  const origin = typeof window !== 'undefined' && window.location.protocol !== 'file:' ? window.location.origin : 'http://127.0.0.1:4879';
  const mcpEndpointUrl = `${origin}/api/mcp`;

  const clientConfigSnippet = useMemo(
    () => JSON.stringify({ mcpServers: { knowria: { url: mcpEndpointUrl, headers: { Authorization: `Bearer ${newlyCreatedKey?.secretKey || 'knw_粘贴你的访问密钥'}` } } } }, null, 2),
    [mcpEndpointUrl, newlyCreatedKey?.secretKey],
  );

  const activeKeyCount = apiKeys.filter((k) => !k.revokedAt).length;
  const kbSelectOptions = knowledgeBases.map(kb => ({ label: kb.name, value: kb.id }));
  const kbSelectedValues = drawerForm.boundKnowledgeBaseIds.map(id => kbNameMapSafe(knowledgeBases, id));

  function kbNameMapSafe(list: KnowledgeBase[], id: string): string {
    return list.find(k => k.id === id)?.name ?? id;
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-canvas px-6 py-5">
      <div className="mx-auto w-full max-w-[840px] space-y-6">

        {/* 顶部标题与操作行 */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-heading-sm font-semibold text-ink">扩展与工具</h2>
            <p className="mt-1 text-body-sm text-muted">
              让 AI 在对话中调用飞书、Notion、网页搜索等外部工具。只读操作默认自动执行，写入操作按设置确认。
            </p>
          </div>
          <div className="flex items-center gap-2">
            {canWrite && (
              <button type="button" onClick={() => setImportDrawerOpen(true)} className="mc-btn mc-btn-secondary">
                <ClipboardPaste size={14} />
                <span>粘贴配置</span>
              </button>
            )}
            {canWrite && (
              <button type="button" onClick={openCustomConnector} className="mc-btn mc-btn-primary">
                <Plus size={14} />
                <span>自定义连接</span>
              </button>
            )}
          </div>
        </div>

        {/* 我的扩展（已连接） */}
        <section className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
            <div className="flex items-center gap-2">
              <h3 className="text-body font-semibold text-ink">已连接的扩展</h3>
              <span className="rounded-md bg-subtle px-1.5 py-0.5 text-caption font-medium tabular-nums text-muted">{servers.length}</span>
            </div>
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => setExposeDrawerOpen(true)} className="inline-flex items-center gap-1 text-body-sm text-secondary transition-colors hover:text-brand-fg">
                <Share2 size={13} />
                <span>开放给外部 AI</span>
                {activeKeyCount > 0 && <span className="text-caption text-muted">({activeKeyCount})</span>}
              </button>
              <button type="button" onClick={() => void loadAll()} className="inline-flex items-center gap-1 text-body-sm text-muted hover:text-ink">
                <RefreshCw size={13} className={isLoading ? 'animate-spin' : ''} />
                <span>刷新状态</span>
              </button>
            </div>
          </div>

          {isLoading && servers.length === 0 ? (
            <div className="rounded-2xl border border-line bg-surface py-10 text-center text-body-sm text-muted">正在加载扩展…</div>
          ) : servers.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-line-strong bg-surface/60 px-5 py-6">
              <div>
                <div className="text-body font-semibold text-ink">还没有连接任何扩展</div>
                <p className="mt-0.5 text-body-sm text-muted">从下方「发现更多扩展」挑一个常用的（如 Notion、飞书），1 分钟即可接入。</p>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {servers.map(server => {
                const catalog = matchCatalogForServer(server);
                const brandItem = catalog;
                const oauthOk = server.authType === 'oauth' && server.oauthStatus === 'authorized';
                const isToken = server.authType !== 'oauth';
                const toolCount = server.discoveredTools.length;
                return (
                  <div
                    key={server.id}
                    className={cn(
                      'rounded-2xl border p-4 transition-colors',
                      server.enabled ? 'border-line bg-surface' : 'border-line/70 bg-surface/60',
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="shrink-0">
                          {brandItem ? (
                            <ConnectorBrandIcon brand={brandItem.brand} size={38} />
                          ) : (
                            <AdminModuleIcon kind={DOMAIN_MAP[server.category]?.iconKind ?? 'channels'} size={38} />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-body-lg font-semibold text-ink">{server.name}</span>
                            <span className={cn('inline-flex items-center gap-1 text-caption', server.enabled ? 'text-success' : 'text-muted')}>
                              <span className={cn('h-1.5 w-1.5 rounded-full', server.enabled ? 'bg-success' : 'bg-muted/50')} />
                              {server.enabled ? '已启用' : '已停用'}
                            </span>
                            {oauthOk && <span className="text-caption text-success">· 已登录</span>}
                            {isToken && server.enabled && <span className="text-caption text-muted">· 密钥已配置</span>}
                          </div>
                          <p className="mt-0.5 text-body-sm text-muted">
                            {server.boundKnowledgeBaseIds.length === 0
                              ? '所有对话可用'
                              : `绑定 ${server.boundKnowledgeBaseIds.length} 个知识库`}
                            {' · '}
                            {toolCount > 0 ? `${toolCount} 项工具` : '尚未拉取工具列表'}
                            {server.lastConnectedAt ? ` · 最近连通 ${formatShortDate(server.lastConnectedAt)}` : ''}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Switch
                          size="small"
                          value={server.enabled}
                          disabled={!canWrite}
                          onChange={(checked) => void handleToggleServerEnabled(server, Boolean(checked))}
                          aria-label={`启用${server.name}`}
                        />
                        <button
                          type="button"
                          disabled={testingId === server.id}
                          onClick={() => void handleTestExistingServer(server)}
                          className="mc-btn mc-btn-secondary mc-btn-sm"
                        >
                          {testingId === server.id ? <Loader2 size={12} className="animate-spin" /> : <Zap size={12} />}
                          <span>测试</span>
                        </button>
                        <button type="button" onClick={() => openExistingServer(server)} className="mc-btn mc-btn-secondary mc-btn-sm">
                          管理配置
                        </button>
                      </div>
                    </div>
                    {server.lastError && (
                      <p className="mt-2.5 rounded-lg bg-danger-soft px-3 py-1.5 text-caption text-danger">最近连接报错：{server.lastError}</p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* 发现更多扩展（商店：不重复展示已连接的） */}
        <section className="space-y-3.5 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-body font-semibold text-ink">发现更多扩展</h3>
            <div className="relative">
              <Search size={14} className="pointer-events-none absolute top-2.5 left-3 text-muted" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索服务，如 飞书、高德、GitHub…"
                className="h-9 w-60 rounded-[10px] border border-line bg-surface pr-3 pl-8 text-[13px] text-ink outline-none transition-colors placeholder:text-muted focus:border-brand"
              />
            </div>
          </div>

          {/* 分类筛选胶囊 */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCategoryFilter('all')}
              className={cn(
                'rounded-full px-3 py-1 text-body-sm transition-colors',
                categoryFilter === 'all' ? 'bg-active font-medium text-ink' : 'text-secondary hover:bg-hover hover:text-ink',
              )}
            >
              全部
            </button>
            {DOMAIN_CATEGORIES.map(cat => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategoryFilter(cat.id)}
                className={cn(
                  'rounded-full px-3 py-1 text-body-sm transition-colors',
                  categoryFilter === cat.id ? 'bg-active font-medium text-ink' : 'text-secondary hover:bg-hover hover:text-ink',
                )}
              >
                {cat.label}
              </button>
            ))}
          </div>

          {visibleCatalog.length > 0 ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {visibleCatalog.map(item => (
                <div
                  key={item.id}
                  onClick={() => openCatalogConnector(item)}
                  className="group flex cursor-pointer flex-col justify-between rounded-2xl border border-line bg-surface p-4 transition-all hover:border-brand/35 hover:shadow-[0_6px_24px_-12px_rgba(20,18,45,0.1)]"
                >
                  <div className="flex items-start gap-3">
                    <ConnectorBrandIcon brand={item.brand} size={38} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-body-lg font-semibold text-ink">{item.name}</span>
                        <span className="rounded bg-subtle px-1.5 py-0.5 text-caption text-muted">
                          {item.authType === 'oauth' ? '账号登录' : item.authType === 'none' ? '免密直连' : '密钥接入'}
                        </span>
                      </div>
                      <p className="mt-1.5 line-clamp-2 text-body-sm leading-relaxed text-muted">{item.tagline}</p>
                    </div>
                  </div>
                  <div className="mt-4 flex items-center justify-between border-t border-line/60 pt-3">
                    <span className="text-caption text-muted">{item.providerBadge}</span>
                    <span className="inline-flex items-center gap-1 text-body-sm font-medium text-brand-fg">
                      {item.authType === 'oauth' && item.supportsTokenFallback === false ? <LogIn size={13} /> : null}
                      <span>连接</span>
                      <ChevronRight size={14} className="transition-transform group-hover:translate-x-0.5" />
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-line py-10 text-center text-body-sm text-muted">
              {normalizedQuery ? '没有匹配到你搜索的扩展，可以试试「自定义连接」手动添加。' : '该分类下的扩展都已连接啦！'}
            </div>
          )}
        </section>
      </div>

      {/* 粘贴配置导入抽屉 */}
      <McpImportDrawer
        open={importDrawerOpen}
        onClose={() => setImportDrawerOpen(false)}
        onEditSingle={(parsed) => { setImportDrawerOpen(false); openImportedConnector(parsed); }}
        onImported={() => { void loadAll(); }}
        onNotify={notify}
      />

      {/* ========================= 抽屉 1：连接与管理（分层展开） ========================= */}
      {typeof window !== 'undefined' && createPortal(
        <AnimatePresence>
          {drawerOpen && (
            <motion.div
              key="connector-drawer-backdrop"
              variants={MODAL_BACKDROP_VARIANTS}
              initial="hidden" animate="visible" exit="exit"
              className="fixed inset-0 z-[2800] flex justify-end bg-black/35 backdrop-blur-[2px]"
              onClick={() => { if (!isSavingServer) setDrawerOpen(false); }}
            >
              <motion.aside
                variants={DRAWER_RIGHT_VARIANTS}
                initial="hidden" animate="visible" exit="exit"
                role="dialog" aria-modal="true" aria-label="连接配置"
                onClick={(e) => e.stopPropagation()}
                className="flex h-full w-full max-w-[480px] flex-col border-l border-line bg-canvas shadow-2xl"
              >
                <header className="flex items-center justify-between gap-3 border-b border-line bg-surface px-5 py-4">
                  <div className="flex min-w-0 items-center gap-3">
                    {activeCatalogItem ? (
                      <ConnectorBrandIcon brand={activeCatalogItem.brand} size={38} />
                    ) : (
                      <AdminModuleIcon kind={DOMAIN_MAP[drawerForm.category]?.iconKind ?? 'channels'} size={38} />
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h2 className="truncate text-body-lg font-semibold text-ink">
                          {drawerForm.editingId ? (drawerForm.name || '管理扩展') : `连接 ${drawerForm.name || '扩展'}`}
                        </h2>
                        {activeCatalogItem?.docsUrl && (
                          <a href={activeCatalogItem.docsUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-caption text-muted hover:text-ink">
                            <span>文档</span><ExternalLink size={11} />
                          </a>
                        )}
                      </div>
                      <p className="mt-0.5 line-clamp-1 text-caption text-muted">{drawerForm.description || '接入外部工具让 AI 调用'}</p>
                    </div>
                  </div>
                  <button type="button" onClick={() => setDrawerOpen(false)} aria-label="关闭抽屉" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-secondary hover:bg-hover hover:text-ink">
                    <X size={16} />
                  </button>
                </header>

                <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5">
                  {drawerError && (
                    <div className="rounded-xl border border-danger/25 bg-danger-soft px-3.5 py-2.5 text-body-sm leading-relaxed text-danger">
                      {drawerError}
                    </div>
                  )}

                  {/* 授权状态大卡（已连接时展示） */}
                  {activeEditingServer && activeEditingServer.authType === 'oauth' && (
                    <div className="rounded-2xl border border-line bg-surface p-4">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className={cn('h-2 w-2 rounded-full', activeEditingServer.oauthStatus === 'authorized' ? 'bg-success' : 'bg-amber-500')} />
                          <span className="text-body-sm font-semibold text-ink">
                            {activeEditingServer.oauthStatus === 'authorized' ? '账号已授权登录' : '尚未登录或授权已过期'}
                          </span>
                        </div>
                        {activeEditingServer.oauthStatus === 'authorized' && (
                          <button type="button" onClick={() => void handleDisconnectOAuth(activeEditingServer)} className="inline-flex items-center gap-1 text-label text-muted hover:text-danger">
                            <LogOut size={12} /> 退出登录
                          </button>
                        )}
                      </div>
                      {activeEditingServer.oauthExpiresAt && (
                        <p className="mt-1.5 text-caption text-muted">令牌有效期至 {formatShortDate(activeEditingServer.oauthExpiresAt)}（到期自动续期）</p>
                      )}
                    </div>
                  )}

                  {/* 名称（自定义或未收录服务才允许改） */}
                  {(!activeCatalogItem || showAdvancedProtocol) && (
                    <div className="space-y-1.5">
                      <span className="block text-label font-medium text-secondary">显示名称</span>
                      <input
                        value={drawerForm.name}
                        onChange={(e) => setDrawerForm((prev) => ({ ...prev, name: e.target.value }))}
                        placeholder="例如：公司内部系统"
                        className="h-9 w-full rounded-[10px] border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-brand"
                      />
                    </div>
                  )}

                  {/* 第一块：授权信息 */}
                  <section className="space-y-3 rounded-2xl border border-line bg-surface p-4">
                    <div className="text-body font-semibold text-ink">连接与授权</div>

                    {activeCatalogItem?.authHelperText && (
                      <p className="text-body-sm leading-relaxed text-muted">{activeCatalogItem.authHelperText}</p>
                    )}

                    {/* OAuth 主路径 */}
                    {drawerForm.transport === 'http' && drawerForm.authType === 'oauth' && !showTokenFallback && (
                      <div className="space-y-2.5">
                        <button
                          type="button"
                          disabled={isSavingServer || authorizingId !== null}
                          onClick={() => void handleStartOAuthLogin()}
                          className="mc-btn mc-btn-primary w-full"
                        >
                          {isSavingServer || authorizingId ? <Loader2 size={14} className="animate-spin" /> : <LogIn size={14} />}
                          <span>{authorizingId ? '等待授权完成…' : `使用 ${drawerForm.name || '服务'} 账号一键登录`}</span>
                        </button>
                        {pendingAuthUrl && (
                          <a href={pendingAuthUrl} target="_blank" rel="noreferrer" className="block text-center text-label text-brand-fg hover:underline">
                            没有弹出窗口？点击这里打开授权页面 →
                          </a>
                        )}
                        {activeCatalogItem?.supportsTokenFallback && (
                          <div className="pt-1 text-center">
                            <button type="button" onClick={() => setShowTokenFallback(true)} className="text-body-sm text-muted hover:text-ink">
                              或使用 API Token 手动连接 →
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Token / 自定义输入区 */}
                    {(drawerForm.authType !== 'oauth' || drawerForm.transport === 'stdio' || showTokenFallback) && (
                      <div className="space-y-3">
                        {activeCatalogItem && activeCatalogItem.credentialFields.length > 0 ? (
                          activeCatalogItem.credentialFields.map(field => (
                            <div key={field.key} className="space-y-1.5">
                              <span className="block text-label font-medium text-secondary">{field.label}</span>
                              <input
                                type={field.secret ? 'password' : 'text'}
                                value={drawerForm.credentialValues[field.key] ?? ''}
                                onChange={(e) => setDrawerForm((prev) => ({
                                  ...prev,
                                  credentialValues: { ...prev.credentialValues, [field.key]: e.target.value },
                                }))}
                                placeholder={activeEditingServer && activeEditingServer.authType === 'token' ? '留空则继续使用已保存密钥' : field.placeholder}
                                className="h-9 w-full rounded-[10px] border border-line bg-canvas px-3 font-mono text-[13px] text-ink outline-none focus:border-brand"
                              />
                            </div>
                          ))
                        ) : (
                          <div className="space-y-1.5">
                            <span className="block text-label font-medium text-secondary">
                              {drawerForm.transport === 'stdio' ? '启动环境变量（在高级连接参数中配置）' : 'API Token / 密钥'}
                            </span>
                            <input
                              type="password"
                              value={drawerForm.credentialValues.__custom_token ?? ''}
                              onChange={(e) => {
                                const raw = e.target.value.trim();
                                setDrawerForm((prev) => ({
                                  ...prev,
                                  credentialValues: { ...prev.credentialValues, __custom_token: raw },
                                  extraHeadersText: raw
                                    ? (raw.toLowerCase().startsWith('bearer ') || raw.toLowerCase().startsWith('authorization:') ? raw.replace(/^Authorization:\s*/i, '') : `Authorization: ${raw.toLowerCase().startsWith('bearer ') ? raw : `Bearer ${raw}`}`)
                                    : '',
                                }));
                              }}
                              placeholder="粘贴 sk-... 或 Token 即可，自动带上 Bearer 前缀"
                              className="h-9 w-full rounded-[10px] border border-line bg-canvas px-3 font-mono text-[13px] text-ink outline-none focus:border-brand"
                            />
                          </div>
                        )}

                        {activeCatalogItem?.supportsTokenFallback && drawerForm.transport === 'http' && (
                          <button type="button" onClick={() => setShowTokenFallback(false)} className="text-label text-brand-fg hover:underline">
                            ← 返回使用账号一键登录
                          </button>
                        )}
                      </div>
                    )}

                    {/* 自定义协议折叠 */}
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => setShowAdvancedProtocol(v => !v)}
                        className="flex items-center gap-1.5 text-body-sm text-muted transition-colors hover:text-ink"
                      >
                        {showAdvancedProtocol ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                        <SlidersHorizontal size={13} />
                        <span>高级连接参数（地址、请求头、启动命令）</span>
                      </button>

                      {showAdvancedProtocol && (
                        <div className="mt-3 space-y-3 border-t border-line/60 pt-3">
                          <div className="grid grid-cols-2 gap-2">
                            {(['http', 'stdio'] as McpTransportType[]).map(mode => (
                              <button
                                key={mode}
                                type="button"
                                onClick={() => setDrawerForm(prev => ({ ...prev, transport: mode, authType: mode === 'stdio' ? 'token' : prev.authType }))}
                                className={cn(
                                  'h-9 rounded-[10px] border text-body-sm font-medium transition-colors',
                                  drawerForm.transport === mode ? 'border-brand bg-brand-soft text-brand-fg' : 'border-line bg-canvas text-secondary',
                                )}
                              >
                                {mode === 'http' ? '远程连接 (HTTP)' : '本地插件 (Stdio)'}
                              </button>
                            ))}
                          </div>

                          {drawerForm.transport === 'http' ? (
                            <>
                              <div className="space-y-1">
                                <span className="text-caption text-muted">MCP 端点地址</span>
                                <input
                                  value={drawerForm.endpointUrl}
                                  onChange={(e) => setDrawerForm((prev) => ({ ...prev, endpointUrl: e.target.value }))}
                                  placeholder="https://mcp.example.com/mcp"
                                  className="h-9 w-full rounded-[10px] border border-line bg-canvas px-3 font-mono text-[13px] text-ink outline-none focus:border-brand"
                                />
                              </div>
                              <div className="space-y-1">
                                <span className="text-caption text-muted">附加请求头（每行 Key: Value）</span>
                                <textarea
                                  rows={2}
                                  value={drawerForm.extraHeadersText}
                                  onChange={(e) => setDrawerForm((prev) => ({ ...prev, extraHeadersText: e.target.value }))}
                                  placeholder="Authorization: Bearer your_token"
                                  className="w-full rounded-[10px] border border-line bg-canvas p-2.5 font-mono text-[12px] text-ink outline-none focus:border-brand"
                                />
                              </div>
                              <div className="grid grid-cols-2 gap-2">
                                <input value={drawerForm.oauthClientId} onChange={(e) => setDrawerForm((prev) => ({ ...prev, oauthClientId: e.target.value }))} placeholder="OAuth Client ID（可选）" className="h-9 rounded-[10px] border border-line bg-canvas px-2.5 font-mono text-[12px] text-ink outline-none" />
                                <input type="password" value={drawerForm.oauthClientSecret} onChange={(e) => setDrawerForm((prev) => ({ ...prev, oauthClientSecret: e.target.value }))} placeholder="OAuth Client Secret（可选）" className="h-9 rounded-[10px] border border-line bg-canvas px-2.5 font-mono text-[12px] text-ink outline-none" />
                              </div>
                            </>
                          ) : (
                            <>
                              <div className="grid grid-cols-3 gap-2">
                                <input value={drawerForm.command} onChange={(e) => setDrawerForm((prev) => ({ ...prev, command: e.target.value }))} placeholder="命令 npx" className="col-span-1 h-9 rounded-[10px] border border-line bg-canvas px-2.5 font-mono text-[13px] text-ink outline-none" />
                                <input value={drawerForm.argsText.replace(/\n/g, ' ')} onChange={(e) => setDrawerForm((prev) => ({ ...prev, argsText: e.target.value.split(/\s+/).filter(Boolean).join('\n') }))} placeholder="参数，如 -y pkg-name" className="col-span-2 h-9 rounded-[10px] border border-line bg-canvas px-2.5 font-mono text-[13px] text-ink outline-none" />
                              </div>
                              <div className="space-y-1">
                                <span className="text-caption text-muted">环境变量（每行 KEY=VALUE）</span>
                                <textarea rows={3} value={drawerForm.extraEnvText} onChange={(e) => setDrawerForm((prev) => ({ ...prev, extraEnvText: e.target.value }))} placeholder="API_KEY=..." className="w-full rounded-[10px] border border-line bg-canvas p-2.5 font-mono text-[12px] text-ink outline-none focus:border-brand" />
                              </div>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </section>

                  {/* 第二块：使用范围 */}
                  <section className="space-y-3 rounded-2xl border border-line bg-surface p-4">
                    <div className="text-body font-semibold text-ink">使用范围</div>
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={() => setDrawerForm(prev => ({ ...prev, kbScopeMode: 'all', boundKnowledgeBaseIds: [] }))}
                        className={cn(
                          'flex w-full items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left text-body-sm transition-colors',
                          drawerForm.kbScopeMode === 'all' ? 'border-brand/40 bg-brand-soft/40 text-ink' : 'border-line text-secondary hover:bg-hover/50',
                        )}
                      >
                        <span className={cn('h-2 w-2 rounded-full', drawerForm.kbScopeMode === 'all' ? 'bg-accent' : 'bg-line-strong')} />
                        <span>所有对话都可以使用</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setDrawerForm(prev => ({ ...prev, kbScopeMode: 'selected' }))}
                        className={cn(
                          'flex w-full items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left text-body-sm transition-colors',
                          drawerForm.kbScopeMode === 'selected' ? 'border-brand/40 bg-brand-soft/40 text-ink' : 'border-line text-secondary hover:bg-hover/50',
                        )}
                      >
                        <span className={cn('h-2 w-2 rounded-full', drawerForm.kbScopeMode === 'selected' ? 'bg-accent' : 'bg-line-strong')} />
                        <span>仅在挂载指定知识库时启用</span>
                      </button>
                    </div>

                    {drawerForm.kbScopeMode === 'selected' && (
                      <div className="space-y-2 pt-1">
                        {kbSelectOptions.length > 0 ? (
                          <ModelSelect
                            value={drawerForm.boundKnowledgeBaseIds[0] ?? ''}
                            options={kbSelectOptions}
                            onChange={(kbId) => {
                              setDrawerForm(prev => ({
                                ...prev,
                                boundKnowledgeBaseIds: prev.boundKnowledgeBaseIds.includes(kbId) ? prev.boundKnowledgeBaseIds : [...prev.boundKnowledgeBaseIds, kbId],
                              }));
                            }}
                            placeholder="选择要绑定的知识库（可多次选择添加多个）"
                          />
                        ) : (
                          <p className="text-body-sm text-muted">暂无知识库</p>
                        )}
                        <div className="flex flex-wrap gap-1.5">
                          {kbSelectedValues.map((label, idx) => (
                            <span key={`${label}-${idx}`} className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2.5 py-1 text-caption text-brand-fg">
                              <span>{label}</span>
                              <button
                                type="button"
                                aria-label={`移除 ${label}`}
                                onClick={() => setDrawerForm(prev => ({ ...prev, boundKnowledgeBaseIds: prev.boundKnowledgeBaseIds.filter(id => kbNameMapSafe(knowledgeBases, id) !== label) }))}
                                className="rounded-full hover:text-danger"
                              >
                                <X size={11} />
                              </button>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </section>

                  {/* 第三块：写入确认与工具列表 */}
                  <section className="space-y-3 rounded-2xl border border-line bg-surface p-4">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-body font-semibold text-ink">写入前确认</div>
                        <p className="mt-1 text-caption leading-relaxed text-muted">只读操作始终自动执行；开启后创建、修改、删除等写入动作会先弹确认卡片。</p>
                      </div>
                      <Switch value={drawerForm.requireConfirmation} onChange={(val) => setDrawerForm(prev => ({ ...prev, requireConfirmation: Boolean(val) }))} />
                    </div>

                    {activeEditingServer && activeEditingServer.discoveredTools.length > 0 && (
                      <div className="border-t border-line/60 pt-3">
                        <button
                          type="button"
                          onClick={() => setToolsExpanded(v => !v)}
                          className="flex w-full items-center justify-between gap-2 text-body-sm text-secondary hover:text-ink"
                        >
                          <span>管理可用工具（已启用 {drawerForm.enabledTools.length === 0 ? activeEditingServer.discoveredTools.length : drawerForm.enabledTools.length}/{activeEditingServer.discoveredTools.length} 项）</span>
                          {toolsExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                        </button>

                        {toolsExpanded && (
                          <div className="mt-3 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-1 rounded-lg bg-subtle/80 p-0.5">
                                {([['all', '全部'], ['read', '只读'], ['write', '写入']] as const).map(([id, label]) => (
                                  <button
                                    key={id}
                                    type="button"
                                    onClick={() => setToolFilter(id)}
                                    className={cn('rounded-md px-2 py-1 text-caption', toolFilter === id ? 'bg-surface font-medium text-ink' : 'text-muted')}
                                  >
                                    {label}
                                  </button>
                                ))}
                              </div>
                              <div className="flex items-center gap-2 text-caption">
                                <button type="button" onClick={() => void handleBulkEnableTools('all')} className="text-brand-fg hover:underline">全启用</button>
                                <button type="button" onClick={() => void handleBulkEnableTools('readonly')} className="text-brand-fg hover:underline">仅启用只读</button>
                              </div>
                            </div>
                            <div className="max-h-52 space-y-1 overflow-y-auto rounded-xl border border-line/70 bg-canvas p-2">
                              {activeEditingServer.discoveredTools
                                .filter(t => {
                                  const isRo = isReadOnlyToolName(t.name);
                                  if (toolFilter === 'read') return isRo;
                                  if (toolFilter === 'write') return !isRo;
                                  return true;
                                })
                                .map(tool => {
                                  const enabled = drawerForm.enabledTools.length === 0 || drawerForm.enabledTools.includes(tool.name);
                                  return (
                                    <label key={tool.name} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-body-sm hover:bg-hover">
                                      <input type="checkbox" checked={enabled} onChange={() => void handleToggleToolInDrawer(tool.name)} className="h-3.5 w-3.5 accent-current" />
                                      <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-ink" title={tool.description}>{tool.name}</span>
                                      <span className={cn('shrink-0 text-[10px]', isReadOnlyToolName(tool.name) ? 'text-success' : 'text-amber-600 dark:text-amber-400')}>
                                        {isReadOnlyToolName(tool.name) ? '只读' : '写入'}
                                      </span>
                                    </label>
                                  );
                                })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </section>

                  {drawerForm.editingId && (
                    <div className="flex flex-col items-center gap-1.5 pt-2">
                      <button type="button" onClick={() => activeEditingServer && void handleDeleteServer(activeEditingServer)} className="inline-flex items-center gap-1.5 text-body-sm text-danger hover:underline">
                        断开连接
                      </button>
                      <p className="text-center text-caption text-muted">
                        会清除保存的配置与密钥；只想暂时停用可在列表里关闭开关。
                      </p>
                    </div>
                  )}
                </div>

                {/* 底部固定操作栏 */}
                <footer className="flex items-center justify-between gap-2 border-t border-line bg-surface px-5 py-3.5">
                  <button type="button" disabled={isSavingServer} onClick={() => void handleSaveServer(false)} className="mc-btn mc-btn-secondary">
                    仅保存设置
                  </button>
                  {!(drawerForm.transport === 'http' && drawerForm.authType === 'oauth' && !showTokenFallback) && (
                    <button type="button" disabled={isSavingServer || testingId !== null} onClick={() => void handleSaveServer(false)} className="mc-btn mc-btn-primary">
                      {isSavingServer ? <Loader2 size={14} className="animate-spin" /> : <Zap size={14} />}
                      <span>保存并测试连接</span>
                    </button>
                  )}
                  {drawerForm.transport === 'http' && drawerForm.authType === 'oauth' && !showTokenFallback && (
                    <button type="button" disabled={isSavingServer || authorizingId !== null} onClick={() => void handleStartOAuthLogin()} className="mc-btn mc-btn-primary">
                      <LogIn size={14} />
                      <span>登录并连接</span>
                    </button>
                  )}
                </footer>
              </motion.aside>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}

      {/* ========================= 抽屉 2：开放给外部 AI ========================= */}
      {typeof window !== 'undefined' && createPortal(
        <AnimatePresence>
          {exposeDrawerOpen && (
            <motion.div
              key="expose-drawer-backdrop"
              variants={MODAL_BACKDROP_VARIANTS}
              initial="hidden" animate="visible" exit="exit"
              className="fixed inset-0 z-[2800] flex justify-end bg-black/35 backdrop-blur-[2px]"
              onClick={() => setExposeDrawerOpen(false)}
            >
              <motion.aside
                variants={DRAWER_RIGHT_VARIANTS}
                initial="hidden" animate="visible" exit="exit"
                role="dialog" aria-modal="true" aria-label="开放给外部 AI"
                onClick={(e) => e.stopPropagation()}
                className="flex h-full w-full max-w-[480px] flex-col border-l border-line bg-canvas shadow-2xl"
              >
                <header className="flex items-center justify-between gap-3 border-b border-line bg-surface px-5 py-4">
                  <div className="flex items-center gap-3">
                    <McpApiIcon size={36} />
                    <div>
                      <h2 className="text-body-lg font-semibold text-ink">开放给外部 AI</h2>
                      <p className="mt-0.5 text-caption text-muted">让 Cursor、Claude 或其他工具安全检索你的 Knowria 知识库</p>
                    </div>
                  </div>
                  <button type="button" onClick={() => setExposeDrawerOpen(false)} aria-label="关闭抽屉" className="flex h-8 w-8 items-center justify-center rounded-lg text-secondary hover:bg-hover hover:text-ink">
                    <X size={16} />
                  </button>
                </header>

                <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5">
                  <section className="rounded-2xl border border-line bg-surface p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-body-sm font-semibold text-ink">Knowria MCP 服务地址</span>
                      <button type="button" onClick={() => void copyText('expose-url', mcpEndpointUrl)} className="mc-btn mc-btn-secondary mc-btn-sm">
                        {copiedId === 'expose-url' ? <Check size={12} /> : <Copy size={12} />}
                        <span>{copiedId === 'expose-url' ? '已复制' : '复制'}</span>
                      </button>
                    </div>
                    <code className="mt-2 block truncate rounded-lg bg-canvas px-2.5 py-2 font-mono text-caption text-secondary">{mcpEndpointUrl}</code>
                  </section>

                  {newlyCreatedKey && (
                    <section className="rounded-2xl border border-success/30 bg-success-soft p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-body-sm font-semibold text-success">密钥「{newlyCreatedKey.apiKey.name}」已创建</div>
                          <p className="mt-0.5 text-caption text-muted">仅展示这一次，请立即复制保存。</p>
                        </div>
                        <button type="button" onClick={() => setNewlyCreatedKey(null)} className="text-muted hover:text-ink"><X size={14} /></button>
                      </div>
                      <div className="mt-2.5 flex items-center gap-2 rounded-xl border border-line bg-canvas px-2.5 py-2">
                        <code className="min-w-0 flex-1 break-all font-mono text-caption text-ink">{newlyCreatedKey.secretKey}</code>
                        <button type="button" onClick={() => void copyText('secret-key', newlyCreatedKey.secretKey)} className="mc-btn mc-btn-primary mc-btn-sm">
                          {copiedId === 'secret-key' ? '已复制' : '复制'}
                        </button>
                      </div>
                      <div className="mt-2.5 flex justify-end">
                        <button type="button" onClick={() => void copyText('snippet', clientConfigSnippet)} className="text-caption text-brand-fg hover:underline">
                          复制完整 mcpServers 配置 JSON
                        </button>
                      </div>
                    </section>
                  )}

                  <section className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-body font-semibold text-ink">访问密钥</h3>
                      {canWrite && !showCreateKeyForm && (
                        <button type="button" onClick={() => setShowCreateKeyForm(true)} className="mc-btn mc-btn-primary mc-btn-sm">
                          <KeyRound size={12} />
                          <span>新建密钥</span>
                        </button>
                      )}
                    </div>

                    {showCreateKeyForm && (
                      <div className="space-y-3 rounded-2xl border border-line bg-surface p-4">
                        <input value={keyName} onChange={(e) => setKeyName(e.target.value)} placeholder="给密钥起个名字（如：Cursor / 飞书助理）" className="h-9 w-full rounded-[10px] border border-line bg-canvas px-3 text-[13px] text-ink outline-none focus:border-brand" />
                        <ModelSelect
                          value={keyScope}
                          onChange={(v) => setKeyScope(v as ApiKeyScope)}
                          options={[{ label: '仅查资料（推荐）', value: 'read' }, { label: '查资料 + 写笔记', value: 'read_write' }]}
                        />
                        <div className="space-y-1.5">
                          <span className="text-label text-muted">允许访问的知识库</span>
                          <ModelSelect
                            value={keyKbScopeMode}
                            onChange={(v) => setKeyKbScopeMode(v as 'all' | 'selected')}
                            options={[{ label: '全部知识库', value: 'all' }, { label: '仅选定的知识库', value: 'selected' }]}
                          />
                          {keyKbScopeMode === 'selected' && (
                            <ModelSelect
                              value=""
                              options={knowledgeBases.map(k => ({ label: k.name, value: k.id }))}
                              onChange={(id) => setKeyAllowedKbIds(prev => prev.includes(id) ? prev : [...prev, id])}
                              placeholder="点击选择要加入的知识库"
                            />
                          )}
                          <div className="flex flex-wrap gap-1">
                            {keyAllowedKbIds.map(id => (
                              <span key={id} className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2 py-0.5 text-caption text-brand-fg">
                                {kbNameMapSafe(knowledgeBases, id)}
                                <button type="button" onClick={() => setKeyAllowedKbIds(prev => prev.filter(x => x !== id))}><X size={10} /></button>
                              </span>
                            ))}
                          </div>
                        </div>
                        <div className="flex justify-end gap-2 pt-1">
                          <button type="button" onClick={() => setShowCreateKeyForm(false)} className="mc-btn mc-btn-secondary mc-btn-sm">取消</button>
                          <button type="button" disabled={isCreatingKey} onClick={() => void handleCreateApiKey()} className="mc-btn mc-btn-primary mc-btn-sm">生成密钥</button>
                        </div>
                      </div>
                    )}

                    <div className="space-y-2">
                      {apiKeys.map(record => (
                        <div key={record.id} className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3.5 py-3">
                          <div className="min-w-0">
                            <div className="text-body-sm font-medium text-ink">{record.name}</div>
                            <div className="text-caption text-muted">
                              {record.scope === 'read' ? '只读' : '读写'} · {record.revokedAt ? '已停用' : '生效中'}
                            </div>
                          </div>
                          {!record.revokedAt && (
                            <button type="button" onClick={() => void handleRevokeApiKey(record)} className="mc-btn mc-btn-secondary mc-btn-sm">停用</button>
                          )}
                        </div>
                      ))}
                      {apiKeys.length === 0 && <p className="py-4 text-center text-body-sm text-muted">还没有创建访问密钥。</p>}
                    </div>
                  </section>
                </div>
              </motion.aside>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </div>
  );
}

