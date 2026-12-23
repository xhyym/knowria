import {
  Check,
  ChevronLeft,
  ChevronRight,
  Cloud,
  ExternalLink,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Unlink,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import type {
  BailianMcpConfigStatus,
  BailianMcpServerItem,
  McpServerRecord,
} from '../../types/workspace';
import { AdminModuleIcon } from '../icons/AdminIcons';
import { confirmAction } from '../ui/ConfirmDialogHost';

interface McpBailianPlazaProps {
  connectedServers: McpServerRecord[];
  canWrite?: boolean;
  onImported: () => Promise<void> | void;
  onManageExisting: (server: McpServerRecord) => void;
  onNotify?: (message: string) => void;
}

const BAILIAN_REGIONS: Array<{ id: string; label: string }> = [
  { id: 'cn-beijing', label: '华北2（北京）cn-beijing' },
  { id: 'cn-shanghai', label: '华东2（上海）cn-shanghai' },
  { id: 'ap-southeast-1', label: '新加坡 ap-southeast-1' },
];

const HOT_KEYWORDS: Array<{ label: string; value: string }> = [
  { label: '高德地图', value: '高德' },
  { label: '钉钉', value: '钉钉' },
  { label: '支付宝', value: '支付宝' },
  { label: '联网搜索', value: '搜索' },
  { label: '天气', value: '天气' },
  { label: '金融财经', value: '金融' },
  { label: '文档处理', value: '文档' },
  { label: '数据库', value: '数据' },
];

export function McpBailianPlaza({
  connectedServers,
  canWrite = true,
  onImported,
  onManageExisting,
  onNotify,
}: McpBailianPlazaProps) {
  const [config, setConfig] = useState<BailianMcpConfigStatus | null>(null);
  const [configLoading, setConfigLoading] = useState(true);
  const [editingConfig, setEditingConfig] = useState(false);

  // 配置表单状态
  const [workspaceIdInput, setWorkspaceIdInput] = useState('');
  const [regionInput, setRegionInput] = useState('cn-beijing');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [savingConfig, setSavingConfig] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);

  // 广场搜索状态
  const [typeFilter, setTypeFilter] = useState<'' | 'OFFICIAL' | 'CUSTOMER'>('');
  const [keywordInput, setKeywordInput] = useState('');
  const [activeKeywords, setActiveKeywords] = useState('');
  const [pageNo, setPageNo] = useState(1);
  const pageSize = 18;

  const [items, setItems] = useState<BailianMcpServerItem[]>([]);
  const [total, setTotal] = useState(0);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [importingCode, setImportingCode] = useState<string | null>(null);

  const loadConfig = useCallback(async () => {
    setConfigLoading(true);
    try {
      const status = await api.getBailianMcpConfig();
      setConfig(status);
      setWorkspaceIdInput(status.workspaceId || '');
      setRegionInput(status.region || 'cn-beijing');
      setEditingConfig(!status.configured);
    } catch (error) {
      setConfigError(error instanceof Error ? error.message : '读取百炼广场配置失败');
    } finally {
      setConfigLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const loadServers = useCallback(async () => {
    if (!config?.configured) return;
    setListLoading(true);
    setListError(null);
    try {
      const res = await api.listBailianMcpServers({
        type: typeFilter,
        keywords: activeKeywords,
        pageNo,
        pageSize,
      });
      setItems(res.items);
      setTotal(res.total);
    } catch (error) {
      setListError(error instanceof Error ? error.message : '查询百炼 MCP 广场失败');
    } finally {
      setListLoading(false);
    }
  }, [activeKeywords, config?.configured, pageNo, typeFilter]);

  useEffect(() => {
    if (config?.configured && !editingConfig) {
      void loadServers();
    }
  }, [config?.configured, editingConfig, loadServers]);

  const connectedByEndpoint = useMemo(() => {
    const map = new Map<string, McpServerRecord>();
    for (const s of connectedServers) {
      if (s.endpointUrl) map.set(s.endpointUrl.trim().toLowerCase(), s);
    }
    return map;
  }, [connectedServers]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setConfigError(null);
    if (!workspaceIdInput.trim()) {
      setConfigError('请填写阿里云百炼业务空间 ID（如 llm-xxxxxxxxxx）');
      return;
    }
    if (!config?.hasApiKey && !apiKeyInput.trim()) {
      setConfigError('请填写百炼 API Key（DASHSCOPE_API_KEY）');
      return;
    }
    setSavingConfig(true);
    try {
      const saved = await api.saveBailianMcpConfig({
        workspaceId: workspaceIdInput.trim(),
        region: regionInput.trim() || 'cn-beijing',
        ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {}),
      });
      setConfig(saved);
      setApiKeyInput('');
      setEditingConfig(false);
      setPageNo(1);
      onNotify?.('已保存阿里云百炼 MCP 广场配置');
    } catch (error) {
      setConfigError(error instanceof Error ? error.message : '保存配置失败');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleDisconnectConfig = async () => {
    const confirmed = await confirmAction({
      title: '断开阿里云百炼广场连接？',
      description: '将清除本地加密保存的百炼空间 ID 与 API Key（已导入到工作区的单个 MCP 扩展不会受影响）。',
      confirmText: '确认断开',
      danger: true,
    });
    if (!confirmed) return;
    try {
      await api.clearBailianMcpConfig();
      setConfig({ configured: false, workspaceId: '', region: 'cn-beijing', hasApiKey: false });
      setWorkspaceIdInput('');
      setApiKeyInput('');
      setItems([]);
      setTotal(0);
      setEditingConfig(true);
      onNotify?.('已断开阿里云百炼广场');
    } catch (error) {
      onNotify?.(error instanceof Error ? error.message : '断开失败');
    }
  };

  const handleOneClickImport = async (item: BailianMcpServerItem) => {
    if (!item.endpointUrl) {
      if (item.consoleDetailUrl) {
        window.open(item.consoleDetailUrl, '_blank', 'noopener,noreferrer');
      }
      onNotify?.(`「${item.serverName}」尚未在百炼控制台开通，已为你打开详情页`);
      return;
    }
    setImportingCode(item.mcpCode);
    try {
      const res = await api.importBailianMcpServer({
        mcpCode: item.mcpCode,
        serverName: item.serverName,
        description: item.description,
        endpointUrl: item.endpointUrl,
        classification: item.classification,
      });
      await onImported();
      if (res.testResult.ok) {
        onNotify?.(`已一键接入「${item.serverName}」，发现 ${res.testResult.tools.length} 项能力`);
      } else {
        onNotify?.(`已导入「${item.serverName}」，但连通测试未通过：${res.testResult.error || '请确认服务已在百炼开通'}`);
      }
    } catch (error) {
      onNotify?.(error instanceof Error ? error.message : '一键接入失败');
    } finally {
      setImportingCode(null);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  if (configLoading) {
    return (
      <div className="flex items-center justify-center gap-2 py-14 text-body-sm text-muted">
        <Loader2 size={16} className="animate-spin" />
        <span>正在读取阿里云百炼广场配置…</span>
      </div>
    );
  }

  /* ===================== 首次配置 / 修改百炼凭证界面 ===================== */
  if (!config?.configured || editingConfig) {
    return (
      <div className="w-full rounded-2xl border border-line bg-surface p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <AdminModuleIcon kind="channels" size={40} />
            <div>
              <h2 className="text-body-lg font-semibold text-ink">连接阿里云百炼 MCP 广场</h2>
              <p className="mt-0.5 text-caption text-secondary">
                填一次百炼业务空间 ID 与 API Key，即可在线检索国内官方托管 MCP 并支持 One-Key 一键接入
              </p>
            </div>
          </div>
          <a
            href="https://bailian.console.aliyun.com/"
            target="_blank"
            rel="noreferrer"
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-micro font-medium text-secondary hover:text-ink"
          >
            <span>百炼控制台</span>
            <ExternalLink size={11} />
          </a>
        </div>

        <form onSubmit={(e) => void handleSaveConfig(e)} className="mt-5 space-y-4">
          {configError && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/8 px-3.5 py-2.5 text-caption text-rose-700 dark:text-rose-300">
              {configError}
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <label className="block space-y-1.5">
              <span className="text-caption font-medium text-secondary">百炼业务空间 ID（Workspace ID）</span>
              <input
                value={workspaceIdInput}
                onChange={(e) => setWorkspaceIdInput(e.target.value)}
                placeholder="例如：llm-xxxxxxxxxxxx（在百炼控制台右上角业务空间查看）"
                className="h-9.5 w-full rounded-lg border border-line bg-canvas px-3 font-mono text-body-sm text-ink outline-none focus:border-brand"
              />
            </label>

            <label className="block space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-caption font-medium text-secondary">百炼 API Key（DASHSCOPE_API_KEY）</span>
                {config?.hasApiKey && (
                  <span className="text-micro text-emerald-600 dark:text-emerald-400">
                    已加密保存 {config.apiKeyHint}（留空保持不变）
                  </span>
                )}
              </div>
              <input
                type="password"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder={config?.hasApiKey ? '已加密保存，如需更换请输入新密钥' : 'sk-xxxxxxxxxxxxxxxxxxxxxxxx'}
                className="h-9.5 w-full rounded-lg border border-line bg-canvas px-3 font-mono text-body-sm text-ink outline-none focus:border-brand"
              />
            </label>
          </div>

          <div className="space-y-1.5">
            <span className="text-caption font-medium text-secondary">服务地域</span>
            <div className="flex flex-wrap gap-1.5">
              {BAILIAN_REGIONS.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setRegionInput(r.id)}
                  className={cn(
                    'rounded-lg border px-2.5 py-1.5 text-caption font-medium transition-colors',
                    regionInput === r.id
                      ? 'border-brand bg-brand-soft text-brand'
                      : 'border-line bg-canvas text-secondary hover:text-ink',
                  )}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-4">
            <span className="inline-flex items-center gap-1 text-micro text-muted">
              <KeyRound size={12} />
              <span>密钥仅通过系统安全凭据库加密存于本机</span>
            </span>
            <div className="flex items-center gap-2">
              {config?.configured && (
                <button
                  type="button"
                  onClick={() => setEditingConfig(false)}
                  className="h-9 rounded-lg border border-line bg-canvas px-3.5 text-label text-secondary hover:text-ink"
                >
                  取消
                </button>
              )}
              {canWrite && (
                <button
                  type="submit"
                  disabled={savingConfig}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-label font-medium text-accent-fg transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {savingConfig && <Loader2 size={13.5} className="animate-spin" />}
                  <span>保存并进入百炼广场</span>
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    );
  }

  /* ===================== 已连接：阿里云百炼 MCP 广场检索视图 ===================== */
  return (
    <div className="space-y-4">
      {/* 顶部连接状态条 + 搜索筛选 */}
      <div className="space-y-3 rounded-2xl border border-line bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/70 pb-3">
          <div className="flex flex-wrap items-center gap-2 text-caption">
            <span className="inline-flex items-center gap-1.5 font-medium text-ink">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              <Cloud size={14} className="text-secondary" />
              <span>阿里云百炼 MCP 广场</span>
            </span>
            <code className="rounded bg-canvas px-1.5 py-0.5 font-mono text-micro text-secondary">
              {config.workspaceId}
            </code>
            <span className="text-micro text-muted">{config.region}</span>
            {config.apiKeyHint && <span className="text-micro text-muted">· {config.apiKeyHint}</span>}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void loadServers()}
              className="inline-flex h-7.5 items-center gap-1 rounded-lg border border-line bg-canvas px-2.5 text-micro text-secondary hover:text-ink"
            >
              <RefreshCw size={11.5} className={listLoading ? 'animate-spin' : ''} />
              <span>刷新</span>
            </button>
            {canWrite && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setConfigError(null);
                    setEditingConfig(true);
                  }}
                  className="inline-flex h-7.5 items-center gap-1 rounded-lg border border-line bg-canvas px-2.5 text-micro text-secondary hover:text-ink"
                >
                  <Settings2 size={11.5} />
                  <span>修改凭证</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDisconnectConfig()}
                  className="inline-flex h-7.5 items-center gap-1 rounded-lg border border-line bg-canvas px-2.5 text-micro text-secondary hover:border-rose-500/40 hover:text-rose-600"
                >
                  <Unlink size={11.5} />
                  <span>断开</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* 搜索框 + 归属类型切换 */}
        <div className="flex flex-wrap items-center gap-2">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setPageNo(1);
              setActiveKeywords(keywordInput.trim());
            }}
            className="flex min-w-[220px] flex-1 items-center gap-2"
          >
            <div className="relative flex-1">
              <Search size={14} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
              <input
                value={keywordInput}
                onChange={(e) => setKeywordInput(e.target.value)}
                placeholder="搜索百炼广场中文 MCP，如：高德、钉钉、支付宝、金融、文档…"
                className="h-9.5 w-full rounded-lg border border-line bg-canvas pr-3 pl-9 text-body-sm text-ink outline-none placeholder:text-muted focus:border-brand"
              />
            </div>
            <button
              type="submit"
              disabled={listLoading}
              className="inline-flex h-9.5 items-center gap-1.5 rounded-lg bg-accent px-4 text-label font-medium text-accent-fg hover:opacity-90 disabled:opacity-50"
            >
              {listLoading ? <Loader2 size={13.5} className="animate-spin" /> : <Search size={13.5} />}
              <span>搜索</span>
            </button>
          </form>

          <div className="inline-flex items-center gap-1 rounded-lg border border-line bg-subtle p-1">
            {(
              [
                { id: '', label: '全部' },
                { id: 'OFFICIAL', label: '官方托管' },
                { id: 'CUSTOMER', label: '我的自建' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id || 'all'}
                type="button"
                onClick={() => {
                  setTypeFilter(opt.id);
                  setPageNo(1);
                }}
                className={cn(
                  'rounded-md px-2.5 py-1 text-micro transition-all',
                  typeFilter === opt.id
                    ? 'border border-line/80 bg-surface font-semibold text-ink shadow-[0_1px_2px_rgba(0,0,0,0.07)]'
                    : 'border border-transparent font-medium text-muted hover:text-ink',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* 热门中文关键词 */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-micro text-muted">快捷检索：</span>
          {HOT_KEYWORDS.map((chip) => {
            const active = activeKeywords === chip.value;
            return (
              <button
                key={chip.value}
                type="button"
                onClick={() => {
                  setKeywordInput(chip.value);
                  setActiveKeywords(chip.value);
                  setPageNo(1);
                }}
                className={cn(
                  'rounded-md border px-2 py-0.5 text-micro font-medium transition-colors',
                  active
                    ? 'border-brand bg-brand-soft text-brand'
                    : 'border-line bg-canvas text-secondary hover:border-line-strong hover:text-ink',
                )}
              >
                {chip.label}
              </button>
            );
          })}
          {activeKeywords && (
            <button
              type="button"
              onClick={() => {
                setKeywordInput('');
                setActiveKeywords('');
                setPageNo(1);
              }}
              className="ml-1 text-micro text-muted underline-offset-2 hover:text-ink hover:underline"
            >
              清空
            </button>
          )}
        </div>
      </div>

      {listError && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/8 px-4 py-3 text-caption leading-5 text-rose-700 dark:text-rose-300">
          {listError}
        </div>
      )}

      {listLoading ? (
        <div className="flex items-center justify-center gap-2 py-14 text-body-sm text-muted">
          <Loader2 size={16} className="animate-spin" />
          <span>正在从阿里云百炼加载 MCP 服务…</span>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line py-12 text-center text-body-sm text-muted">
          未找到匹配的百炼 MCP 服务，可清空关键词或切换「全部 / 官方托管 / 我的自建」查看。
        </div>
      ) : (
        <>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-3.5">
            {items.map((item) => {
              const existing = item.endpointUrl
                ? connectedByEndpoint.get(item.endpointUrl.toLowerCase())
                : undefined;
              const isActivated = item.serverStatus === 'ACTIVATED';
              const isImporting = importingCode === item.mcpCode;

              return (
                <div
                  key={item.mcpCode}
                  className={cn(
                    'group flex flex-col justify-between rounded-2xl border bg-surface p-5 text-left transition-all hover:border-line-strong hover:shadow-[0_6px_20px_rgba(15,23,42,0.05)]',
                    existing ? 'border-line-strong' : 'border-line',
                  )}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2.5">
                      <AdminModuleIcon kind={item.type === 'OFFICIAL' ? 'channels' : 'webhook'} size={38} />
                      {existing ? (
                        <button
                          type="button"
                          onClick={() => onManageExisting(existing)}
                          className="inline-flex h-7.5 items-center gap-1.5 rounded-lg border border-line bg-canvas px-2.5 text-caption font-medium text-ink hover:bg-hover"
                        >
                          <Check size={12} className="text-emerald-600" />
                          <span>已接入</span>
                        </button>
                      ) : canWrite ? (
                        <button
                          type="button"
                          disabled={isImporting}
                          onClick={() => void handleOneClickImport(item)}
                          className="inline-flex h-7.5 items-center gap-1 rounded-lg border border-line bg-canvas px-2.5 text-caption font-medium text-ink transition-colors hover:border-brand hover:bg-brand hover:text-white disabled:opacity-50"
                        >
                          {isImporting ? (
                            <Loader2 size={12} className="animate-spin" />
                          ) : item.endpointUrl ? (
                            <Plus size={12} strokeWidth={2} />
                          ) : (
                            <ExternalLink size={11.5} />
                          )}
                          <span>{item.endpointUrl ? '一键接入' : '去百炼开通'}</span>
                        </button>
                      ) : null}
                    </div>

                    <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
                      <h3 className="truncate text-body font-semibold text-ink">{item.serverName}</h3>
                      <span
                        className={cn(
                          'rounded-md px-1.5 py-0.5 text-micro font-medium',
                          item.type === 'OFFICIAL'
                            ? 'bg-sky-500/10 text-sky-700 dark:text-sky-300'
                            : 'bg-hover text-secondary',
                        )}
                      >
                        {item.type === 'OFFICIAL' ? '百炼官方' : '我的自建'}
                      </span>
                      {item.classification && (
                        <span className="rounded-md bg-active px-1.5 py-0.5 text-micro text-secondary">
                          {item.classification}
                        </span>
                      )}
                    </div>

                    <p className="mt-1.5 line-clamp-2 text-body-sm leading-relaxed text-secondary">
                      {item.description}
                    </p>
                  </div>

                  <div className="mt-4 flex items-center justify-between gap-2 border-t border-line/60 pt-3 text-micro text-muted">
                    <span className="inline-flex items-center gap-1.5 truncate">
                      <span
                        className={cn(
                          'h-1.5 w-1.5 rounded-full',
                          isActivated ? 'bg-emerald-500' : 'bg-amber-400',
                        )}
                      />
                      <span>{item.serverStatusText}</span>
                      {typeof item.callSuccessRate === 'number' && (
                        <span>· 成功率 {Math.round(item.callSuccessRate * 100)}%</span>
                      )}
                    </span>
                    {item.consoleDetailUrl && (
                      <a
                        href={item.consoleDetailUrl}
                        target="_blank"
                        rel="noreferrer"
                        title="在百炼控制台查看详情"
                        className="shrink-0 text-muted hover:text-ink"
                      >
                        <ExternalLink size={12} />
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between pt-2 text-caption text-secondary">
              <span>共 {total} 个百炼 MCP 服务</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={pageNo <= 1 || listLoading}
                  onClick={() => setPageNo((p) => Math.max(1, p - 1))}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-caption text-ink hover:bg-hover disabled:opacity-45"
                >
                  <ChevronLeft size={13} />
                  <span>上一页</span>
                </button>
                <span className="tabular-nums">
                  {pageNo} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={pageNo >= totalPages || listLoading}
                  onClick={() => setPageNo((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-caption text-ink hover:bg-hover disabled:opacity-45"
                >
                  <span>下一页</span>
                  <ChevronRight size={13} />
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
