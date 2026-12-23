import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  Minus,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { cn } from '../../lib/cn';
import {
  clearAllFrontendErrors,
  dismissErrorEntry,
  expandErrorPanel,
  formatAllErrorsForCopy,
  formatErrorEntryForCopy,
  getFrontendErrorsSnapshot,
  minimizeErrorPanel,
  subscribeFrontendErrors,
  type FrontendErrorEntry,
  type FrontendErrorSource,
} from '../../lib/error-reporter';
import { EASE_OUT_EXPO } from '../../lib/motion';

const SOURCE_META: Record<
  FrontendErrorSource,
  { label: string; badgeClass: string }
> = {
  api: {
    label: '接口报错',
    badgeClass:
      'bg-amber-500/12 text-amber-700 border-amber-500/25 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-400/25',
  },
  render: {
    label: '渲染崩溃',
    badgeClass:
      'bg-rose-500/12 text-rose-700 border-rose-500/25 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-400/25',
  },
  runtime: {
    label: '运行时',
    badgeClass:
      'bg-rose-500/12 text-rose-700 border-rose-500/25 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-400/25',
  },
  promise: {
    label: '异步异常',
    badgeClass:
      'bg-orange-500/12 text-orange-700 border-orange-500/25 dark:bg-orange-500/15 dark:text-orange-300 dark:border-orange-400/25',
  },
  app: {
    label: '应用异常',
    badgeClass:
      'bg-rose-500/12 text-rose-700 border-rose-500/25 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-400/25',
  },
};

function formatTime(timestamp: number): string {
  const date = new Date(timestamp);
  return date.toLocaleTimeString('zh-CN', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

/**
 * 全局右下角前端报错诊断面板：
 * - 无报错时完全隐藏，零视觉打扰；
 * - 发生接口、运行时、异步或组件渲染错误时自动浮现，不自动消失；
 * - 支持展开查看完整堆栈与请求上下文、单条/一键复制诊断信息、折叠为右下角小胶囊或清空。
 */
export function ErrorInspectorPanel() {
  const { entries, panelMode, unreadCount } = useSyncExternalStore(
    subscribeFrontendErrors,
    getFrontendErrorsSnapshot,
    getFrontendErrorsSnapshot,
  );

  const [sourceFilter, setSourceFilter] = useState<'all' | FrontendErrorSource>('all');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const latestId = entries[0]?.id;

  // 新错误到来且当前展开时，自动展开最新一条的详细信息，方便第一时间定位
  useEffect(() => {
    if (!latestId) return;
    setExpandedIds((prev) => {
      if (Object.prototype.hasOwnProperty.call(prev, latestId)) return prev;
      return { [latestId]: true };
    });
  }, [latestId]);

  // 过滤项如果因为删空而失效，回到全部
  const availableSources = useMemo(() => {
    const set = new Set<FrontendErrorSource>();
    for (const item of entries) set.add(item.source);
    return Array.from(set);
  }, [entries]);

  useEffect(() => {
    if (sourceFilter !== 'all' && !availableSources.includes(sourceFilter)) {
      setSourceFilter('all');
    }
  }, [availableSources, sourceFilter]);

  const visibleEntries = useMemo(() => {
    if (sourceFilter === 'all') return entries;
    return entries.filter((item) => item.source === sourceFilter);
  }, [entries, sourceFilter]);

  const handleCopy = async (key: string, text: string) => {
    const ok = await copyText(text);
    if (!ok) return;
    setCopiedId(key);
    window.setTimeout(() => {
      setCopiedId((current) => (current === key ? null : current));
    }, 1800);
  };

  const toggleItemExpanded = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const totalCount = entries.reduce((sum, item) => sum + item.count, 0);
  const latestEntry: FrontendErrorEntry | undefined = entries[0];

  if (entries.length === 0 || panelMode === 'hidden') {
    return null;
  }

  return (
    <div
      className="pointer-events-none fixed right-4 bottom-4 z-[95] flex flex-col items-end"
      role="region"
      aria-label="系统报错诊断面板"
    >
      <AnimatePresence mode="wait" initial={false}>
        {panelMode === 'minimized' ? (
          <motion.button
            key="error-panel-minimized"
            type="button"
            onClick={expandErrorPanel}
            initial={{ opacity: 0, y: 12, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.94 }}
            transition={{ duration: 0.18, ease: EASE_OUT_EXPO }}
            className="pointer-events-auto group flex max-w-[320px] items-center gap-2 rounded-full border border-rose-500/30 bg-elevated/95 py-2 pr-3 pl-3 text-left shadow-[0_12px_32px_rgba(0,0,0,0.16)] backdrop-blur-md transition-colors hover:border-rose-500/50 dark:shadow-[0_12px_32px_rgba(0,0,0,0.45)]"
            title="点击展开报错面板"
          >
            <span className="relative flex h-2.5 w-2.5 shrink-0">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-60" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-rose-500" />
            </span>
            <span className="shrink-0 text-[12px] font-semibold text-rose-600 dark:text-rose-400">
              {entries.length} 条报错
            </span>
            {unreadCount > 0 && (
              <span className="shrink-0 rounded-full bg-rose-500 px-1.5 py-0.2 text-[10px] font-semibold text-white">
                +{unreadCount}
              </span>
            )}
            {latestEntry && (
              <span className="min-w-0 flex-1 truncate text-[12px] text-secondary">
                {latestEntry.message}
              </span>
            )}
            <ChevronUp
              size={14}
              strokeWidth={2}
              className="shrink-0 text-muted transition-transform group-hover:-translate-y-0.5 group-hover:text-ink"
            />
          </motion.button>
        ) : (
          <motion.section
            key="error-panel-expanded"
            initial={{ opacity: 0, y: 16, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.97 }}
            transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
            className="pointer-events-auto flex w-[430px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border border-line-strong bg-elevated/98 text-ink shadow-[0_20px_56px_rgba(0,0,0,0.18)] backdrop-blur-md dark:shadow-[0_20px_56px_rgba(0,0,0,0.55)]"
          >
            {/* 顶部标题栏 */}
            <header className="flex items-center justify-between gap-2 border-b border-line bg-rose-500/[0.045] px-3.5 py-2.5 dark:bg-rose-500/[0.08]">
              <div className="flex min-w-0 items-center gap-2">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-rose-500/12 text-rose-600 dark:text-rose-400">
                  <AlertCircle size={14} strokeWidth={2} />
                </span>
                <div className="flex min-w-0 items-center gap-1.5">
                  <h2 className="text-[13px] font-semibold tracking-[-0.01em] text-ink">
                    报错诊断面板
                  </h2>
                  <span className="rounded-full bg-rose-500/12 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-rose-700 dark:text-rose-300">
                    {entries.length}
                    {totalCount > entries.length ? ` (${totalCount}次)` : ''}
                  </span>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => void handleCopy('__all__', formatAllErrorsForCopy(visibleEntries))}
                  className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[11.5px] font-medium text-secondary transition-colors hover:bg-hover hover:text-ink"
                  title="复制当前全部报错详情"
                >
                  {copiedId === '__all__' ? (
                    <>
                      <Check size={12} strokeWidth={2.2} className="text-emerald-600 dark:text-emerald-400" />
                      <span className="text-emerald-600 dark:text-emerald-400">已复制</span>
                    </>
                  ) : (
                    <>
                      <Copy size={12} strokeWidth={1.8} />
                      <span>复制</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={clearAllFrontendErrors}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-rose-600 dark:hover:text-rose-400"
                  title="清空全部报错"
                  aria-label="清空全部报错"
                >
                  <Trash2 size={13} strokeWidth={1.8} />
                </button>
                <button
                  type="button"
                  onClick={minimizeErrorPanel}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink"
                  title="收起为右下角胶囊"
                  aria-label="收起报错面板"
                >
                  <Minus size={14} strokeWidth={2} />
                </button>
              </div>
            </header>

            {/* 多来源筛选条（仅当存在多种错误来源时显示） */}
            {availableSources.length > 1 && (
              <div className="flex items-center gap-1 border-b border-line/70 bg-surface/60 px-3 py-1.5">
                <button
                  type="button"
                  onClick={() => setSourceFilter('all')}
                  className={cn(
                    'rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors',
                    sourceFilter === 'all'
                      ? 'bg-brand text-white'
                      : 'text-secondary hover:bg-hover hover:text-ink',
                  )}
                >
                  全部 ({entries.length})
                </button>
                {availableSources.map((src) => {
                  const count = entries.filter((item) => item.source === src).length;
                  return (
                    <button
                      key={src}
                      type="button"
                      onClick={() => setSourceFilter(src)}
                      className={cn(
                        'rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors',
                        sourceFilter === src
                          ? 'bg-brand text-white'
                          : 'text-secondary hover:bg-hover hover:text-ink',
                      )}
                    >
                      {SOURCE_META[src].label} ({count})
                    </button>
                  );
                })}
              </div>
            )}

            {/* 错误条目列表 */}
            <div className="max-h-[360px] divide-y divide-line/70 overflow-y-auto overscroll-contain">
              {visibleEntries.map((entry) => {
                const meta = SOURCE_META[entry.source];
                const hasMoreDetails = Boolean(entry.detail || entry.stack);
                const isExpanded = Boolean(expandedIds[entry.id]);

                return (
                  <article key={entry.id} className="px-3.5 py-2.5 transition-colors hover:bg-hover/40">
                    {/* 顶部元信息 */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span
                          className={cn(
                            'inline-flex shrink-0 items-center rounded-md border px-1.5 py-0.2 text-[10.5px] font-medium leading-4',
                            meta.badgeClass,
                          )}
                        >
                          {entry.source === 'api' && entry.statusCode
                            ? `HTTP ${entry.statusCode}`
                            : meta.label}
                        </span>
                        {entry.count > 1 && (
                          <span className="inline-flex shrink-0 items-center rounded-md bg-rose-500/10 px-1.5 py-0.2 text-[10.5px] font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                            ×{entry.count}
                          </span>
                        )}
                        <span className="truncate text-[11px] font-medium text-secondary">
                          {entry.title}
                        </span>
                      </div>

                      <div className="flex shrink-0 items-center gap-0.5">
                        <span className="mr-1 font-mono text-[10.5px] tabular-nums text-muted">
                          {formatTime(entry.timestamp)}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopy(entry.id, formatErrorEntryForCopy(entry))}
                          className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-ink"
                          title="复制此条报错"
                          aria-label="复制此条报错"
                        >
                          {copiedId === entry.id ? (
                            <Check size={12} strokeWidth={2.2} className="text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <Copy size={12} strokeWidth={1.8} />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => dismissErrorEntry(entry.id)}
                          className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-ink"
                          title="移除此条记录"
                          aria-label="移除此条记录"
                        >
                          <X size={12} strokeWidth={2} />
                        </button>
                      </div>
                    </div>

                    {/* 主错误信息 */}
                    <p className="mt-1.5 text-[12.5px] font-medium leading-[1.45] text-ink break-words select-text">
                      {entry.message}
                    </p>

                    {/* 接口地址行 */}
                    {(entry.method || entry.url) && (
                      <div className="mt-1 flex items-center gap-1.5 font-mono text-[11px] text-muted">
                        {entry.method && (
                          <span className="rounded bg-surface px-1 py-0.2 text-[10px] font-semibold text-secondary">
                            {entry.method}
                          </span>
                        )}
                        {entry.url && (
                          <span className="min-w-0 flex-1 truncate select-text" title={entry.url}>
                            {entry.url}
                          </span>
                        )}
                      </div>
                    )}

                    {/* 堆栈 / 详情折叠区 */}
                    {hasMoreDetails && (
                      <div className="mt-2">
                        <button
                          type="button"
                          onClick={() => toggleItemExpanded(entry.id)}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-muted transition-colors hover:text-ink"
                        >
                          {isExpanded ? (
                            <ChevronDown size={12} strokeWidth={2} />
                          ) : (
                            <ChevronRight size={12} strokeWidth={2} />
                          )}
                          <span>{isExpanded ? '收起具体详情' : '展开详情与堆栈'}</span>
                        </button>

                        {isExpanded && (
                          <div className="mt-1.5 space-y-1.5">
                            {entry.detail && (
                              <pre className="max-h-[120px] overflow-auto rounded-lg border border-line/80 bg-canvas px-2.5 py-2 font-mono text-[11px] leading-[1.5] text-secondary whitespace-pre-wrap break-all select-text">
                                {entry.detail}
                              </pre>
                            )}
                            {entry.stack && (
                              <pre className="max-h-[150px] overflow-auto rounded-lg border border-line/80 bg-canvas px-2.5 py-2 font-mono text-[10.5px] leading-[1.5] text-muted whitespace-pre-wrap break-all select-text">
                                {entry.stack}
                              </pre>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </motion.section>
        )}
      </AnimatePresence>
    </div>
  );
}
