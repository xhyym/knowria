import {
  BookOpen,
  Check,
  Cpu,
  ExternalLink,
  FileCheck2,
  ListTodo,
  Loader2,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Wrench,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import type { ChatStreamEvent, HarnessRun, HarnessRunDetail, HarnessRunEvent } from '../../types/workspace';

interface HarnessRunsViewProps {
  onRunAction: (runId: string, action: 'resume' | 'retry') => Promise<void>;
}

type RunFilter = 'all' | 'attention';

const HARNESS_TOOL_LABELS: Record<string, string> = {
  list_knowledge_bases: '列出知识库',
  list_documents: '浏览资料列表',
  read_document_overview: '精读资料',
  search_knowledge_base: '检索知识库',
  search_notes: '搜索笔记',
  create_note: '创建笔记',
  office_read: '读取办公文档',
  office_generate: '生成办公文档',
  sandbox_run: '运行沙箱脚本',
  word_read: '读取 Word', word_create: '创建 Word', word_revise: '修订 Word',
  sheet_read: '读取 Excel', sheet_create: '创建 Excel', sheet_edit: '编辑 Excel',
  slide_read: '读取 PPT', slide_create: '创建 PPT', slide_revise: '修订 PPT',
  pdf_read: '读取 PDF', pdf_merge: '合并 PDF', pdf_extract_pages: '拆分 PDF', pdf_export_images: '导出 PDF 图片',
  image_search: '搜索配图', image_download: '下载图片', chart_render: '生成交互图表',
  web_read_url: '读取网页', web_save_to_kb: '剪藏网页', knowria_guide: '查阅使用指南', list_recent_files: '查找最近文件',
};

const STAGE_NAME_LABELS: Record<string, string> = {
  vector: '语义向量召回',
  keyword: '关键词匹配',
  fusion: '合并去重',
  rerank: '结果精排',
  rrf: '多路合并',
};

function humanizeToolName(raw: string, message?: string): string {
  if (HARNESS_TOOL_LABELS[raw]) return HARNESS_TOOL_LABELS[raw];
  if (!raw.startsWith('mcp_')) return raw.replace(/_/g, ' ');

  // 服务端 message 形如「已调用「Notion · notion-search」」，可直接拿到可信的服务名与工具名
  const msgMatch = message?.match(/已调用「([^」·]+)\s*·\s*([^」]+)」/u);
  const serverLabel = msgMatch ? msgMatch[1]!.trim() : '外部扩展';
  const rawToolSlug = msgMatch
    ? msgMatch[2]!.trim().replace(/-/g, '_')
    : (raw.match(/^mcp_[^_]+_(.+)$/u)?.[1] ?? '').replace(/_\d{1,2}$/u, '');
  const normalized = rawToolSlug.toLowerCase().replace(/[_\s]+/g, '_');

  const exactMap: Record<string, string> = {
    notion_search: '在 Notion 中搜索',
    notion_list_pages: '列出 Notion 页面',
    notion_fetch: '读取 Notion 页面内容',
    notion_create_pages: '新建 Notion 页面',
    notion_update_page: '更新 Notion 页面',
    notion_move_pages: '移动 Notion 页面',
    notion_create_database: '新建 Notion 数据库',
    notion_update_database: '更新 Notion 数据库',
    notion_create_comment: '评论 Notion 页面',
    notion_get_comments: '读取 Notion 评论',
    notion_duplicate_page: '复制 Notion 页面',
    notion_get_users: '查询 Notion 成员',
    notion_get_user: '查询 Notion 用户信息',
    notion_get_teams: '查询 Notion 团队',
    notion_get_team: '查询 Notion 团队详情',
    notion_query_database: '查询 Notion 数据库',
    search: '搜索内容',
    list_pages: '列出页面',
  };
  if (exactMap[normalized]) return exactMap[normalized];

  // 通用动词翻译（去掉动词后的英文名词首字母大写拼接）
  const verbPatterns: Array<[RegExp, string]> = [
    [/^search[_\s]/, '搜索'], [/^find[_\s]/, '查找'], [/^query[_\s]/, '查询'],
    [/^list[_\s]/, '列出'], [/^get[_\s]/, '读取'], [/^fetch[_\s]/, '获取'], [/^read[_\s]/, '读取'],
    [/^create[_\s]/, '新建'], [/^add[_\s]/, '添加'], [/^insert[_\s]/, '插入'],
    [/^update[_\s]/, '更新'], [/^edit[_\s]/, '编辑'], [/^modify[_\s]/, '修改'], [/^patch[_\s]/, '修改'],
    [/^delete[_\s]/, '删除'], [/^remove[_\s]/, '移除'], [/^archive[_\s]/, '归档'],
    [/^move[_\s]/, '移动'], [/^comment[_\s]/, '评论'],
  ];
  for (const [re, verb] of verbPatterns) {
    if (re.test(normalized)) {
      const rest = normalized.replace(re, '').replace(/_/g, ' ').trim();
      const restLabel = rest.replace(/\b\w/g, ch => ch.toUpperCase());
      return restLabel ? `${verb}${restLabel}（${serverLabel}）` : `${verb}（${serverLabel}）`;
    }
  }
  const prettySlug = rawToolSlug.replace(/[_-]+/g, ' ').replace(/\b\w/g, ch => ch.toUpperCase());
  return `${serverLabel} · ${prettySlug}`;
}

function formatDuration(ms?: number): string {
  if (ms === undefined || !Number.isFinite(ms)) return '';
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;
}

function formatTime(value: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  return d.toLocaleTimeString('zh-CN', sameDay
    ? { hour: '2-digit', minute: '2-digit' }
    : { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function taskModeLabel(mode: HarnessRun['taskMode']): string {
  if (mode === 'research') return '深度研究';
  if (mode === 'summary') return '资料摘要';
  return '智能问答';
}

function runStatusMeta(status: HarnessRun['status']): { label: string; cls: string } {
  if (status === 'running') return { label: '进行中', cls: 'bg-brand-soft text-brand-fg' };
  if (status === 'succeeded') return { label: '已完成', cls: 'bg-success-soft text-success' };
  if (status === 'cancelled') return { label: '已取消', cls: 'bg-subtle text-muted' };
  return { label: '未完成', cls: 'bg-danger-soft text-danger' };
}

export function HarnessRunsView({ onRunAction }: HarnessRunsViewProps) {
  const [runs, setRuns] = useState<HarnessRun[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<HarnessRunDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<'resume' | 'retry' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<RunFilter>('all');

  const loadRuns = useCallback(
    async (preferredId?: string | null, silent = false) => {
      if (!silent) setIsLoading(true);
      if (!silent) setError(null);
      try {
        const nextRuns = await api.listHarnessRuns();
        setRuns(nextRuns);
        const wanted = preferredId !== undefined ? preferredId : selectedId;
        const nextId = wanted && nextRuns.some(r => r.id === wanted) ? wanted : nextRuns[0]?.id ?? null;
        setSelectedId(nextId);
        if (nextId) {
          setDetail(await api.getHarnessRun(nextId));
        } else {
          setDetail(null);
        }
      } catch (loadError) {
        setError(loadError instanceof Error ? loadError.message : '读取运行记录失败');
      } finally {
        if (!silent) setIsLoading(false);
      }
    },
    [selectedId],
  );

  useEffect(() => {
    void loadRuns();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (detail?.run.status !== 'running') return undefined;
    const runId = detail.run.id;
    const timer = window.setInterval(() => {
      void Promise.all([api.listHarnessRuns(), api.getHarnessRun(runId)])
        .then(([nextRuns, nextDetail]) => {
          setRuns(nextRuns);
          setDetail(nextDetail);
        })
        .catch(() => {});
    }, 2000);
    return () => window.clearInterval(timer);
  }, [detail?.run.id, detail?.run.status]);

  const selectRun = async (runId: string): Promise<void> => {
    setSelectedId(runId);
    setError(null);
    try {
      setDetail(await api.getHarnessRun(runId));
    } catch (loadError) {
      setDetail(null);
      setError(loadError instanceof Error ? loadError.message : '读取运行详情失败');
    }
  };

  const runAction = async (action: 'resume' | 'retry'): Promise<void> => {
    if (!detail || busyAction) return;
    setBusyAction(action);
    setError(null);
    try {
      await onRunAction(detail.run.id, action);
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : '无法继续这次对话');
    } finally {
      setBusyAction(null);
    }
  };

  const filteredRuns = useMemo(
    () => filter === 'all' ? runs : runs.filter(r => r.status === 'failed' || r.status === 'running'),
    [filter, runs],
  );

  const timelineItems = useMemo(() => buildTimeline(detail?.events ?? []), [detail?.events]);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-canvas">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line px-6 py-4">
        <div>
          <h2 className="text-heading-sm font-semibold text-ink">AI 运行记录</h2>
          <p className="mt-1 text-body-sm text-muted">回看每次回答调用了哪些模型、检索了什么资料、执行了哪些工具。</p>
        </div>
        <button type="button" onClick={() => void loadRuns(selectedId)} className="mc-btn mc-btn-secondary mc-btn-sm">
          <RefreshCw size={13} className={isLoading ? 'animate-spin' : ''} />
          <span>刷新</span>
        </button>
      </header>

      {error && (
        <div className="mx-6 mt-3 flex items-center justify-between gap-3 rounded-xl bg-danger-soft px-3.5 py-2.5 text-body-sm text-danger">
          <span className="break-all">{error}</span>
          <button type="button" onClick={() => setError(null)} className="shrink-0 font-medium hover:underline">关闭</button>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        {/* 左列：运行列表 */}
        <aside className="flex max-h-56 shrink-0 flex-col border-b border-line bg-sidebar/40 md:max-h-none md:w-[264px] md:border-r md:border-b-0">
          <div className="flex items-center justify-between px-3.5 pt-3 pb-2">
            <div className="flex items-center gap-1 rounded-lg bg-subtle p-0.5">
              <button
                type="button"
                onClick={() => setFilter('all')}
                className={cn('rounded-md px-2.5 py-1 text-caption font-medium transition-colors', filter === 'all' ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink')}
              >
                全部 ({runs.length})
              </button>
              <button
                type="button"
                onClick={() => setFilter('attention')}
                className={cn('rounded-md px-2.5 py-1 text-caption font-medium transition-colors', filter === 'attention' ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink')}
              >
                进行中/异常
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2.5 pb-3">
            {filteredRuns.length === 0 && !isLoading ? (
              <div className="flex flex-col items-center px-4 py-10 text-center">
                <MessageSquare size={22} className="text-muted" />
                <p className="mt-2.5 text-body-sm font-medium text-ink">
                  {filter === 'all' ? '还没有对话记录' : '没有进行中或异常的运行'}
                </p>
              </div>
            ) : (
              filteredRuns.map((run) => {
                const selected = selectedId === run.id;
                const meta = runStatusMeta(run.status);
                return (
                  <button
                    key={run.id}
                    type="button"
                    onClick={() => void selectRun(run.id)}
                    className={cn(
                      'w-full rounded-xl px-3 py-2.5 text-left transition-colors',
                      selected ? 'bg-brand-soft/80 text-ink' : 'text-secondary hover:bg-hover',
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className={cn('line-clamp-2 text-body-sm font-medium leading-snug', selected ? 'text-brand-fg' : 'text-ink')}>
                        {run.query || '未命名对话'}
                      </span>
                      <span className="shrink-0 text-caption text-muted">{formatTime(run.createdAt)}</span>
                    </div>
                    <div className="mt-1.5 flex items-center gap-2 text-caption">
                      <span className={cn('rounded-full px-1.5 py-0.5', meta.cls)}>{meta.label}</span>
                      <span className="truncate text-muted">{taskModeLabel(run.taskMode)}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* 右列：详情时间线 */}
        <main className="min-h-0 min-w-0 flex-1 overflow-y-auto px-6 py-5">
          {!detail ? (
            <div className="flex h-full min-h-40 items-center justify-center text-body-sm text-muted">
              {isLoading ? '正在读取记录…' : '从左侧选择一次对话查看它的执行过程'}
            </div>
          ) : (
            <div className="mx-auto w-full max-w-[640px]">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-caption">
                    <span className={cn('rounded-full px-2 py-0.5 font-medium', runStatusMeta(detail.run.status).cls)}>
                      {runStatusMeta(detail.run.status).label}
                    </span>
                    <span className="text-muted">{taskModeLabel(detail.run.taskMode)}</span>
                    {detail.run.model && <span className="font-mono text-muted">· {detail.run.model}</span>}
                  </div>
                  <h3 className="mt-2 break-words text-[16px] font-semibold leading-snug text-ink">{detail.run.query}</h3>
                  <p className="mt-1 text-caption text-muted">
                    开始于 {new Date(detail.run.createdAt).toLocaleString('zh-CN')}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {detail.actions.canResume && (
                    <button type="button" disabled={busyAction !== null} onClick={() => void runAction('resume')} className="mc-btn mc-btn-primary mc-btn-sm">
                      {busyAction === 'resume' ? <Loader2 size={13} className="animate-spin" /> : <ExternalLink size={13} />}
                      <span>继续对话</span>
                    </button>
                  )}
                  {detail.actions.canRetry && (
                    <button type="button" disabled={busyAction !== null} onClick={() => void runAction('retry')} className="mc-btn mc-btn-secondary mc-btn-sm">
                      {busyAction === 'retry' ? <Loader2 size={13} className="animate-spin" /> : <RotateCcw size={13} />}
                      <span>重新执行</span>
                    </button>
                  )}
                </div>
              </div>

              {detail.run.errorMessage && (
                <div className="mt-4 rounded-xl bg-danger-soft px-3.5 py-2.5 text-body-sm leading-relaxed text-danger">
                  {detail.run.errorMessage}
                </div>
              )}

              <div className="mt-6">
                <h4 className="mb-3 text-body font-semibold text-ink">
                  执行过程 <span className="ml-1 font-normal text-muted">{timelineItems.length} 个步骤</span>
                </h4>
                {timelineItems.length === 0 ? (
                  <p className="rounded-xl border border-line px-4 py-6 text-center text-body-sm text-muted">暂时没有可展示的步骤。</p>
                ) : (
                  <ol className="space-y-2.5">
                    {timelineItems.map((entry, index) => (
                      <TimelineCard key={entry.key} entry={entry} isLast={index === timelineItems.length - 1} />
                    ))}
                  </ol>
                )}
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

type ToolEvent = Extract<ChatStreamEvent, { type: 'tool_execution' }>;

type TimelineEntry = {
  key: string;
  createdAt: string;
  icon: 'cpu' | 'search' | 'tool' | 'cite' | 'check' | 'done' | 'error' | 'text';
  title: string;
  detail?: string;
  subDetail?: string;
  status: 'ok' | 'running' | 'waiting' | 'error' | 'muted';
};

function buildTimeline(events: HarnessRunEvent[]): TimelineEntry[] {
  const out: TimelineEntry[] = [];
  // 按 toolCallId 合并同一工具调用的 started / awaiting / succeeded 多段状态
  const toolIndexByCallId = new Map<string, number>();
  const toolEventsByCallId = new Map<string, ToolEvent[]>();

  // 同一轮多次「生成回答」碎片 delta/reasoning 合并为一条
  let streamedAnswerChars = 0;
  let firstDeltaAt: string | null = null;

  const flushStream = () => {
    if (streamedAnswerChars > 0) {
      out.push({
        key: `stream-${firstDeltaAt}`,
        createdAt: firstDeltaAt!,
        icon: 'text',
        title: '生成回答内容',
        detail: `输出约 ${streamedAnswerChars} 字`,
        status: 'ok',
      });
      streamedAnswerChars = 0;
      firstDeltaAt = null;
    }
  };

  for (const item of events) {
    const ev = item.event;
    if (ev.type === 'delta' || ev.type === 'reasoning') {
      streamedAnswerChars += ev.delta.length;
      if (!firstDeltaAt) firstDeltaAt = item.createdAt;
      continue;
    }
    flushStream();

    if (ev.type === 'tool_execution') {
      const existingIdx = toolIndexByCallId.get(ev.toolCallId);
      const list = toolEventsByCallId.get(ev.toolCallId) ?? [];
      list.push(ev);
      toolEventsByCallId.set(ev.toolCallId, list);
      const last = list[list.length - 1]!;
      const entry: TimelineEntry = {
        key: `tool-${ev.toolCallId}-${list.length}`,
        createdAt: item.createdAt,
        icon: ev.toolName.startsWith('mcp_') ? 'tool' : 'search',
        ...describeToolLifecycle(ev.toolName, list, last),
      };
      if (existingIdx !== undefined) {
        out[existingIdx] = entry;
      } else {
        toolIndexByCallId.set(ev.toolCallId, out.length);
        out.push(entry);
      }
      continue;
    }

    if (ev.type === 'retrieval_trace') {
      const stagesText = ev.stages
        .map(s => `${STAGE_NAME_LABELS[s.name] ?? s.name} ${s.candidateCount} 条`)
        .join(' · ');
      out.push({
        key: item.id,
        createdAt: item.createdAt,
        icon: 'search',
        title: '检索知识库',
        detail: ev.query ? `检索词：${ev.query}` : undefined,
        subDetail: `${stagesText}（耗时 ${formatDuration(ev.timingMs)}）`,
        status: 'ok',
      });
      continue;
    }

    switch (ev.type) {
      case 'meta':
        out.push({ key: item.id, createdAt: item.createdAt, icon: 'text', title: '开始处理', detail: `使用模型 ${ev.model}`, status: 'muted' });
        break;
      case 'model_route':
        out.push({
          key: item.id,
          createdAt: item.createdAt,
          icon: 'cpu',
          title: ev.phase === 'fallback' ? '主模型不可用，切换备用模型' : ev.phase === 'retry' ? '模型请求重试' : '调用模型',
          detail: `${ev.model} · 第 ${ev.attempt} 次尝试${ev.task === 'tool_selection' ? '（决定下一步操作）' : ''}${ev.reason ? ` · ${ev.reason}` : ''}`,
          status: ev.phase === 'attempt' ? 'ok' : 'waiting',
        });
        break;
      case 'citations':
        out.push({ key: item.id, createdAt: item.createdAt, icon: 'cite', title: '整理引用来源', detail: `共引用 ${ev.citations.length} 条资料片段`, status: 'ok' });
        break;
      case 'citation_validation':
        out.push({
          key: item.id,
          createdAt: item.createdAt,
          icon: ev.validation.valid ? 'check' : 'error',
          title: ev.validation.valid ? '引用编号核对无误' : '部分引用编号有误',
          detail: ev.validation.invalidIndexes.length ? `编号 ${ev.validation.invalidIndexes.join('、')} 未找到对应原文` : `已核对 ${ev.validation.checkedReferenceCount} 处引用`,
          status: ev.validation.valid ? 'ok' : 'error',
        });
        break;
      case 'done':
        out.push({ key: item.id, createdAt: item.createdAt, icon: 'done', title: '回答完成并已保存', status: 'ok' });
        break;
      case 'error':
        out.push({ key: item.id, createdAt: item.createdAt, icon: 'error', title: '运行中断', detail: ev.message, status: 'error' });
        break;
      default:
        break;
    }
  }
  flushStream();
  return out;
}

function describeToolLifecycle(
  toolName: string,
  list: ToolEvent[],
  last: ToolEvent,
): { title: string; detail?: string; subDetail?: string; status: TimelineEntry['status'] } {
  const anyMessage = list.map(x => x.message).find(m => m && m.startsWith('已调用「')) ?? [...list].reverse().map(x => x.message).find(Boolean) ?? last.confirmationSummary;
  const label = humanizeToolName(toolName, anyMessage);
  const wasAwaiting = list.some(t => t.status === 'awaiting_confirmation');
  if (last.status === 'started') {
    return { title: label, detail: '正在执行…', status: 'running' };
  }
  if (last.status === 'awaiting_confirmation') {
    return { title: label, detail: last.confirmationSummary || '等待你确认是否允许执行', status: 'waiting' };
  }
  if (last.status === 'denied') {
    return { title: label, detail: '你拒绝了这次操作，已跳过', status: 'error' };
  }
  if (last.status === 'failed') {
    return { title: label, detail: last.message || '执行失败', status: 'error' };
  }
  // succeeded
  const detailText = last.message && !last.message.startsWith('已调用「')
    ? last.message
    : (wasAwaiting ? '确认后已执行完成' : '执行成功');
  return {
    title: label,
    detail: detailText,
    subDetail: last.durationMs ? `耗时 ${formatDuration(last.durationMs)}` : undefined,
    status: 'ok',
  };
}

function TimelineCard({ entry, isLast }: { entry: TimelineEntry; isLast: boolean }) {
  const iconNode = (() => {
    switch (entry.icon) {
      case 'cpu': return <Cpu size={14} />;
      case 'search': return <BookOpen size={14} />;
      case 'tool': return <Wrench size={14} />;
      case 'cite': return <FileCheck2 size={14} />;
      case 'check': return <Check size={15} />;
      case 'done': return <ListTodo size={14} />;
      case 'error': return <XCircle size={14} />;
      case 'text': return <MessageSquare size={14} />;
      default: return <Sparkles size={14} />;
    }
  })();

  const ringCls = entry.status === 'error'
    ? 'bg-danger-soft text-danger'
    : entry.status === 'running'
      ? 'bg-brand-soft text-brand-fg'
      : entry.status === 'waiting'
        ? 'bg-warning-soft text-warning'
        : entry.status === 'muted'
          ? 'bg-subtle text-muted'
          : 'bg-subtle text-secondary';

  return (
    <li className="flex gap-3">
      <div className="flex w-7 shrink-0 flex-col items-center">
        <span className={cn('flex h-7 w-7 items-center justify-center rounded-lg', ringCls)}>
          {entry.status === 'running' ? <Loader2 size={13} className="animate-spin" /> : iconNode}
        </span>
        {!isLast && <span className="mt-1 w-px flex-1 bg-line" />}
      </div>
      <div className="mb-1 min-w-0 flex-1 rounded-xl border border-line bg-surface px-3.5 py-2.5">
        <div className="flex items-center justify-between gap-3">
          <span className={cn('text-body-sm font-medium', entry.status === 'error' ? 'text-danger' : 'text-ink')}>
            {entry.title}
          </span>
          <time className="shrink-0 text-caption tabular-nums text-muted">{formatTime(entry.createdAt)}</time>
        </div>
        {entry.detail && <p className="mt-1 break-words text-caption leading-relaxed text-secondary">{entry.detail}</p>}
        {entry.subDetail && <p className="mt-0.5 break-words text-caption text-muted">{entry.subDetail}</p>}
      </div>
    </li>
  );
}
