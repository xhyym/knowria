import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ClipboardPaste,
  Clock,
  FilePlus2,
  Inbox,
  Loader2,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {
  AutomationRunRecord,
  KnowledgeBase,
  NoteItem,
  PendingApprovalSummary,
} from '../../types/workspace';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import { MarkdownRenderer } from '../ui/MarkdownRenderer';

type CompanionTab = 'inbox' | 'briefings' | 'approvals';

function formatShortTime(iso?: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ts));
}

function defaultNoteTitle(content: string): string {
  const first = content
    .split(/\r?\n/u)
    .map((line) => line.replace(/^#+\s*/u, '').trim())
    .find(Boolean);
  if (first && first.length >= 2) return first.slice(0, 44);
  const now = new Date();
  return `随身收集 · ${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

/** 随身伴侣模式（适合手机 / 平板 PWA 安装）：收集箱、后台简报阅读与操作审批确认。 */
export function CompanionView() {
  const [tab, setTab] = useState<CompanionTab>('inbox');
  const [knowledgeBases, setKnowledgeBases] = useState<KnowledgeBase[]>([]);
  const [runs, setRuns] = useState<AutomationRunRecord[]>([]);
  const [approvals, setApprovals] = useState<PendingApprovalSummary[]>([]);
  const [loading, setLoading] = useState(true);

  // 收集箱
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [targetKbId, setTargetKbId] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  // 简报正文阅读
  const [openedNote, setOpenedNote] = useState<NoteItem | null>(null);
  const [loadingNote, setLoadingNote] = useState(false);

  // 审批处理态
  const [resolvingApprovalId, setResolvingApprovalId] = useState<string | null>(null);

  useEffect(() => {
    const saved = window.localStorage.getItem('knowria-theme');
    const isDark = saved === 'dark' || (saved === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
    document.documentElement.setAttribute('theme-mode', isDark ? 'dark' : 'light');
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      const [kbs, runList, pendingList] = await Promise.all([
        api.listKnowledgeBases().catch(() => []),
        api.listAutomationRuns({ limit: 30, silent: true }).catch(() => []),
        api.listPendingApprovals({ silent: true }).catch(() => []),
      ]);
      setKnowledgeBases(kbs);
      setRuns(runList);
      setApprovals(pendingList);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAll();
    const timer = window.setInterval(() => {
      void api.listPendingApprovals({ silent: true }).then(setApprovals).catch(() => undefined);
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [refreshAll]);

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) return;
      setContent((prev) => (prev.trim() ? `${prev}\n${text}` : text));
      setErrorText(null);
      setNotice(null);
    } catch {
      setErrorText('无法自动读取剪贴板，请长按输入框手动粘贴');
    }
  };

  const handleSaveInbox = async () => {
    if (!content.trim() || saving) return;
    setSaving(true);
    setErrorText(null);
    setNotice(null);
    try {
      const note = await api.createNote({
        title: title.trim() || defaultNoteTitle(content),
        content: content.trim(),
      });
      if (targetKbId) {
        await api.ingestNote(note.id, targetKbId).catch(() => undefined);
      }
      setTitle('');
      setContent('');
      setNotice(targetKbId ? '已保存到笔记，并同步入库到所选知识库' : '已保存到工作区笔记');
    } catch (error) {
      setErrorText(error instanceof Error ? error.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleOpenBriefingNote = async (noteId: string) => {
    setLoadingNote(true);
    try {
      const note = await api.getNote(noteId);
      setOpenedNote(note);
    } catch (error) {
      setErrorText(error instanceof Error ? error.message : '读取简报正文失败');
    } finally {
      setLoadingNote(false);
    }
  };

  const handleResolveApproval = async (item: PendingApprovalSummary, decision: 'approved' | 'denied') => {
    setResolvingApprovalId(item.approvalId);
    try {
      await api.decideHarnessApproval(item.runId, item.approvalId, decision, false);
      setApprovals((prev) => prev.filter((a) => a.approvalId !== item.approvalId));
    } catch (error) {
      setErrorText(error instanceof Error ? error.message : '提交确认决定失败');
    } finally {
      setResolvingApprovalId(null);
    }
  };

  return (
    <div className="flex min-h-full w-full flex-col bg-canvas text-ink">
      {/* 顶部栏 */}
      <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-line bg-canvas/95 px-4 backdrop-blur">
        <div className="flex items-center gap-2.5">
          <img src="/knowria-app-icon.svg" alt="Knowria" className="h-6 w-6 rounded-md" />
          <span className="text-body-lg font-semibold text-ink">Knowria 随身伴侣</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void refreshAll()}
            aria-label="刷新"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-secondary hover:bg-hover hover:text-ink"
          >
            <RefreshCw size={15} />
          </button>
          <a
            href="/"
            className="inline-flex h-8 items-center rounded-lg border border-line bg-surface px-2.5 text-caption text-secondary hover:text-ink"
          >
            完整工作台
          </a>
        </div>
      </header>

      {/* 导航三标签 */}
      <nav className="border-b border-line bg-surface/50 px-4 py-2">
        <div className="mx-auto grid max-w-[640px] grid-cols-3 gap-1.5 rounded-xl bg-subtle p-1">
          {(
            [
              { id: 'inbox', label: '收集', icon: Inbox },
              { id: 'briefings', label: '简报', icon: Clock },
              { id: 'approvals', label: '待确认', icon: ShieldCheck, badge: approvals.length },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setOpenedNote(null);
                }}
                className={cn(
                  'relative flex h-9 items-center justify-center gap-1.5 rounded-lg text-body-sm transition-colors',
                  active ? 'bg-canvas font-medium text-ink shadow-xs' : 'text-secondary hover:text-ink',
                )}
              >
                <Icon size={14.5} />
                <span>{item.label}</span>
                {'badge' in item && item.badge > 0 && (
                  <span className="rounded-full bg-brand px-1.5 py-0.2 text-[11px] font-medium text-white tabular-nums">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {/* 内容区 */}
      <main className="mx-auto w-full max-w-[640px] flex-1 px-4 py-5">
        {errorText && (
          <div className="mb-4 flex items-center justify-between gap-2 rounded-xl border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-body-sm text-danger">
            <span>{errorText}</span>
            <button type="button" onClick={() => setErrorText(null)} aria-label="关闭提示">
              <X size={14} />
            </button>
          </div>
        )}

        {/* Tab 1：收集箱 */}
        {tab === 'inbox' && (
          <div className="space-y-3.5">
            <div className="space-y-3 rounded-2xl border border-line bg-surface p-4">
              <input
                type="text"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setNotice(null);
                }}
                placeholder="标题（留空自动取首行）"
                className="w-full bg-transparent text-body font-medium text-ink placeholder:text-muted outline-none"
              />
              <textarea
                rows={7}
                value={content}
                onChange={(e) => {
                  setContent(e.target.value);
                  setNotice(null);
                }}
                placeholder="记录灵感、会议片段、网页摘录或待办事项…"
                className="w-full resize-none bg-transparent text-body-sm leading-relaxed text-ink placeholder:text-muted outline-none"
              />
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handlePaste()}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-canvas px-2.5 text-caption text-secondary hover:text-ink"
                  >
                    <ClipboardPaste size={13} />
                    <span>粘贴</span>
                  </button>
                  {knowledgeBases.length > 0 && (
                    <select
                      aria-label="同时同步到知识库"
                      value={targetKbId}
                      onChange={(e) => setTargetKbId(e.target.value)}
                      className="h-8 max-w-[180px] rounded-lg border border-line bg-canvas px-2 py-0 text-caption leading-none text-secondary outline-none"
                    >
                      <option value="">仅存为笔记</option>
                      {knowledgeBases.map((kb) => (
                        <option key={kb.id} value={kb.id}>
                          同步入库：{kb.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <button
                  type="button"
                  disabled={!content.trim() || saving}
                  onClick={() => void handleSaveInbox()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-4 text-body-sm font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-45"
                >
                  {saving ? <Loader2 size={14} className="animate-spin" /> : <FilePlus2 size={14} />}
                  <span>存入笔记</span>
                </button>
              </div>
            </div>

            {notice && (
              <div className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3.5 py-2.5 text-body-sm text-ink">
                <Check size={14} className="text-success" />
                <span>{notice}</span>
              </div>
            )}
          </div>
        )}

        {/* Tab 2：简报 */}
        {tab === 'briefings' && (
          openedNote ? (
            <div className="space-y-4">
              <button
                type="button"
                onClick={() => setOpenedNote(null)}
                className="inline-flex items-center gap-1.5 text-body-sm text-secondary hover:text-ink"
              >
                <ArrowLeft size={14} />
                <span>返回简报列表</span>
              </button>
              <article className="rounded-2xl border border-line bg-surface p-5">
                <h2 className="text-title-sm font-semibold text-ink">{openedNote.title}</h2>
                <div className="mt-1 text-caption text-muted">{formatShortTime(openedNote.updatedAt)}</div>
                <div className="mt-4 border-t border-line/70 pt-4 text-body-sm leading-relaxed">
                  <MarkdownRenderer content={openedNote.content} />
                </div>
              </article>
            </div>
          ) : (
            <div className="space-y-2.5">
              {loading || loadingNote ? (
                <div className="flex items-center justify-center gap-2 py-12 text-body-sm text-muted">
                  <Loader2 size={15} className="animate-spin" />
                  <span>正在加载…</span>
                </div>
              ) : runs.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-line px-6 py-12 text-center text-body-sm text-muted">
                  暂无后台自动化简报。配置定时或目录触发任务后，最新产出会自动出现在这里。
                </div>
              ) : (
                runs.map((run) => (
                  <div key={run.id} className="rounded-2xl border border-line bg-surface p-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={cn(
                            'h-1.5 w-1.5 rounded-full',
                            run.status === 'succeeded' ? 'bg-emerald-500' : run.status === 'failed' ? 'bg-danger' : 'bg-brand animate-pulse',
                          )}
                        />
                        <span className="text-body-sm font-semibold text-ink">{run.automationName}</span>
                      </div>
                      <span className="text-caption text-muted">{formatShortTime(run.startedAt)}</span>
                    </div>
                    {run.summary && <p className="mt-2 line-clamp-3 text-body-sm leading-relaxed text-secondary">{run.summary}</p>}
                    {run.error && <p className="mt-2 text-caption text-danger">{run.error}</p>}
                    {run.outputNoteId && (
                      <div className="mt-3 flex justify-end">
                        <button
                          type="button"
                          onClick={() => void handleOpenBriefingNote(run.outputNoteId!)}
                          className="h-8 rounded-lg border border-line bg-canvas px-3 text-caption font-medium text-brand-fg hover:bg-hover"
                        >
                          阅读完整简报
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )
        )}

        {/* Tab 3：待确认操作审批 */}
        {tab === 'approvals' && (
          <div className="space-y-3">
            {approvals.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-line px-6 py-12 text-center text-body-sm text-muted">
                当前没有等待你确认的操作。涉及写入本地文件、保存笔记或外部写入工具时，审批卡片会实时同步到这里。
              </div>
            ) : (
              approvals.map((item) => {
                const isBusy = resolvingApprovalId === item.approvalId;
                return (
                  <div key={item.approvalId} className="space-y-3 rounded-2xl border border-line bg-surface p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded bg-subtle px-2 py-0.5 font-mono text-caption text-ink">
                        {item.toolName}
                      </span>
                      <span className="text-caption text-muted">{formatShortTime(item.createdAt)}</span>
                    </div>
                    <div className="text-caption text-muted">来自任务：{item.query}</div>
                    <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-xl border border-line/70 bg-canvas p-3 text-caption leading-relaxed text-ink">
                      {item.summary}
                    </pre>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleResolveApproval(item, 'denied')}
                        className="h-9 rounded-lg border border-line bg-canvas px-4 text-body-sm text-secondary hover:bg-hover hover:text-ink disabled:opacity-45"
                      >
                        拒绝
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleResolveApproval(item, 'approved')}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-4 text-body-sm font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-45"
                      >
                        {isBusy && <Loader2 size={13.5} className="animate-spin" />}
                        <span>批准执行</span>
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </main>
    </div>
  );
}
