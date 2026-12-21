import {
  AlertCircle,
  CheckCircle2,
  Clock3,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Tag } from 'tdesign-react';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import type { HarnessRun, HarnessRunDetail, HarnessRunEvent } from '../../types/workspace';
import { AdminMiniIcon, AdminModuleIcon, type AdminIconKind } from '../icons/AdminIcons';

interface HarnessRunsViewProps {
  onRunAction: (runId: string, action: 'resume' | 'retry') => Promise<void>;
}

export function HarnessRunsView({ onRunAction }: HarnessRunsViewProps) {
  const [runs, setRuns] = useState<HarnessRun[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<HarnessRunDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<'resume' | 'retry' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadRuns = useCallback(
    async (preferredId?: string) => {
      setIsLoading(true);
      setError(null);
      try {
        const nextRuns = await api.listHarnessRuns();
        setRuns(nextRuns);
        const nextId = preferredId ?? selectedId ?? nextRuns[0]?.id ?? null;
        setSelectedId(nextId);
        if (nextId && nextRuns.some((run) => run.id === nextId)) {
          setDetail(await api.getHarnessRun(nextId));
        } else {
          setDetail(null);
        }
      } catch (loadError) {
        setError(loadError instanceof Error ? loadError.message : '读取运行记录失败');
      } finally {
        setIsLoading(false);
      }
    },
    [selectedId],
  );

  useEffect(() => {
    void loadRuns();
  }, [loadRuns]);

  useEffect(() => {
    if (detail?.run.status !== 'running') return undefined;
    const runId = detail.run.id;
    const timer = window.setInterval(() => {
      void Promise.all([api.listHarnessRuns(), api.getHarnessRun(runId)])
        .then(([nextRuns, nextDetail]) => {
          setRuns(nextRuns);
          setDetail(nextDetail);
        })
        .catch((loadError: unknown) => {
          setError(loadError instanceof Error ? loadError.message : '刷新运行状态失败');
        });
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
      setError(actionError instanceof Error ? actionError.message : '无法继续此运行');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <header className="flex shrink-0 items-center justify-between border-b border-line px-6 py-5">
        <div className="flex items-center gap-3">
          <AdminModuleIcon kind="harness" size={40} />
          <div>
            <h1 className="text-heading font-semibold text-ink">运行审计</h1>
            <p className="mt-0.5 text-body text-secondary">
              查看每次对话的模型路由、检索轨迹、工具调用和检查点恢复状态。
            </p>
          </div>
        </div>
        <Button
          variant="outline"
          size="small"
          loading={isLoading}
          onClick={() => void loadRuns(selectedId ?? undefined)}
          icon={<RefreshCw size={14} />}
        >
          刷新
        </Button>
      </header>

      {error && (
        <div className="mx-6 mt-4 sm:mx-8">
          <Alert theme="error" message={error} close onClose={() => setError(null)} />
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <aside className="max-h-60 shrink-0 overflow-y-auto border-b border-line bg-sidebar/35 p-3 lg:max-h-none lg:w-[310px] lg:border-r lg:border-b-0">
          {runs.length === 0 && !isLoading ? (
            <div className="flex h-full min-h-36 flex-col items-center justify-center px-5 text-center">
              <AdminModuleIcon kind="harness" size={42} />
              <p className="mt-3 text-body font-medium text-ink">还没有运行记录</p>
              <p className="mt-1 text-body-sm text-muted">
                发起一轮对话后，完整执行轨迹会展示在这里。
              </p>
            </div>
          ) : (
            runs.map((run) => (
              <button
                key={run.id}
                type="button"
                onClick={() => void selectRun(run.id)}
                className={cn(
                  'mb-1.5 w-full rounded-xl px-3.5 py-3 text-left transition-colors',
                  selectedId === run.id
                    ? 'bg-active text-ink'
                    : 'hover:bg-hover text-secondary',
                )}
              >
                <div className="flex items-center gap-2">
                  <RunStatusIcon status={run.status} />
                  <span className="min-w-0 flex-1 truncate text-body font-medium text-ink">
                    {run.query || '未命名运行'}
                  </span>
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-2 pl-6 text-label text-muted">
                  <span className="truncate">{run.currentStep}</span>
                  <time className="shrink-0">{formatDate(run.updatedAt)}</time>
                </div>
              </button>
            ))
          )}
        </aside>

        <main className="min-h-0 min-w-0 flex-1 overflow-y-auto px-6 py-5">
          {!detail ? (
            <div className="flex h-full min-h-40 items-center justify-center text-body text-muted">
              {isLoading ? '正在读取运行记录…' : '选择一条运行记录查看详情'}
            </div>
          ) : (
            <div className="w-full max-w-[920px]">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <RunStatusIcon status={detail.run.status} />
                    <Tag size="small" variant="light" theme={statusTheme(detail.run.status)}>
                      {statusLabel(detail.run.status)}
                    </Tag>
                    <Tag size="small" variant="light" theme="primary">
                      {taskModeLabel(detail.run.taskMode)}
                    </Tag>
                    <span className="text-body-sm text-muted">{detail.run.currentStep}</span>
                  </div>
                  <h2 className="mt-2.5 break-words text-heading-md font-semibold leading-snug text-ink">
                    {detail.run.query}
                  </h2>
                  <p className="mt-1 text-body-sm text-muted">
                    开始于 {new Date(detail.run.createdAt).toLocaleString('zh-CN')}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  {detail.actions.canResume && (
                    <Button
                      theme="primary"
                      size="small"
                      disabled={busyAction !== null}
                      loading={busyAction === 'resume'}
                      onClick={() => void runAction('resume')}
                      icon={<Play size={13.5} />}
                    >
                      从检查点继续
                    </Button>
                  )}
                  {detail.actions.canRetry && (
                    <Button
                      variant="outline"
                      size="small"
                      disabled={busyAction !== null}
                      loading={busyAction === 'retry'}
                      onClick={() => void runAction('retry')}
                      icon={<RotateCcw size={13.5} />}
                    >
                      重新执行
                    </Button>
                  )}
                </div>
              </div>

              {detail.run.errorMessage && (
                <div className="mt-4">
                  <Alert theme="error" message={detail.run.errorMessage} />
                </div>
              )}

              {['failed', 'cancelled'].includes(detail.run.status) &&
                !detail.actions.canResume &&
                !detail.actions.canRetry && (
                  <p className="mt-3 rounded-xl border border-line bg-subtle px-4 py-3 text-body-sm leading-relaxed text-secondary">
                    此运行没有安全的自动恢复入口。若轨迹中出现已开始的写入，请先检查工作区，再新发起一轮对话。
                  </p>
                )}

              <div className="mt-6">
                <h3 className="mb-3 text-body font-semibold text-ink">
                  执行过程{' '}
                  <span className="font-normal text-muted">
                    ({detail.events.length} 个事件)
                  </span>
                </h3>
                {detail.events.length === 0 ? (
                  <p className="rounded-xl border border-line px-4 py-6 text-center text-body-sm text-muted">
                    暂时没有可展示的事件。
                  </p>
                ) : (
                  <ol className="space-y-2">
                    {detail.events.map((item, index) => (
                      <EventRow
                        key={item.id}
                        item={item}
                        isLast={index === detail.events.length - 1}
                      />
                    ))}
                  </ol>
                )}
              </div>
            </div>
          )}
        </main>
      </div>
    </section>
  );
}

function RunStatusIcon({ status }: { status: HarnessRun['status'] }) {
  if (status === 'running')
    return <Loader2 size={15} className="shrink-0 animate-spin text-brand" />;
  if (status === 'succeeded')
    return <CheckCircle2 size={15} className="shrink-0 text-status" />;
  if (status === 'cancelled') return <XCircle size={15} className="shrink-0 text-muted" />;
  return <AlertCircle size={15} className="shrink-0 text-red-500" />;
}

function statusTheme(
  status: HarnessRun['status'],
): 'default' | 'primary' | 'success' | 'danger' {
  if (status === 'running') return 'primary';
  if (status === 'succeeded') return 'success';
  if (status === 'cancelled') return 'default';
  return 'danger';
}

function statusLabel(status: HarnessRun['status']): string {
  return status === 'running'
    ? '进行中'
    : status === 'succeeded'
      ? '已完成'
      : status === 'cancelled'
        ? '已取消'
        : '失败';
}

function taskModeLabel(mode: HarnessRun['taskMode']): string {
  if (mode === 'research') return '深度研究';
  if (mode === 'summary') return '资料摘要';
  return '智能问答';
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '时间未知'
    : date.toLocaleString('zh-CN', {
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
}

const HARNESS_TOOL_LABELS: Record<string, string> = {
  list_knowledge_bases: '列出工作区知识库',
  list_documents: '浏览知识库文档',
  read_document_overview: '精读文档内容',
  search_knowledge_base: '知识库混合检索',
  search_notes: '搜索工作区笔记',
  create_note: '新建工作区笔记',
};

function eventIconKind(event: HarnessRunEvent['event']): AdminIconKind {
  switch (event.type) {
    case 'meta':
    case 'model_route':
    case 'reasoning':
    case 'delta':
      return 'chat-model';
    case 'retrieval_trace':
      return 'knowledge';
    case 'tool_execution':
      return 'webhook';
    case 'citations':
      return 'notes';
    case 'citation_validation':
      return 'shield';
    case 'done':
      return 'tasks';
    case 'error':
      return 'harness';
  }
}

function describeEvent(
  event: HarnessRunEvent['event'],
): { title: string; detail?: string; isError?: boolean } {
  switch (event.type) {
    case 'meta':
      return { title: '运行已创建', detail: `模型 ${event.model}` };
    case 'model_route':
      return {
        title:
          event.phase === 'fallback'
            ? '切换备用模型'
            : event.phase === 'retry'
              ? '重试模型请求'
              : '请求模型',
        detail: `${event.task === 'tool_selection' ? '工具决策' : '回答'} · ${event.model} · 第 ${event.attempt} 次${event.reason ? ` · ${event.reason}` : ''}`,
      };
    case 'retrieval_trace':
      return {
        title: '完成知识检索',
        detail: `${event.retrievalMode} · ${event.stages.map((stage) => `${stage.name} ${stage.candidateCount}`).join('，')} · ${event.timingMs} ms`,
      };
    case 'tool_execution':
      return {
        title: `${HARNESS_TOOL_LABELS[event.toolName] ?? event.toolName} · ${toolStatus(event.status)}`,
        detail: event.message ?? event.confirmationSummary,
        isError: event.status === 'failed' || event.status === 'denied',
      };
    case 'citations':
      return { title: '整理引用', detail: `${event.citations.length} 条来源` };
    case 'citation_validation':
      return {
        title: event.validation.valid ? '引用校验通过' : '引用校验发现问题',
        detail: `检查 ${event.validation.checkedReferenceCount} 个编号${event.validation.invalidIndexes.length ? ` · 无效编号 ${event.validation.invalidIndexes.join('、')}` : ''}`,
        isError: !event.validation.valid,
      };
    case 'done':
      return { title: '回答已保存' };
    case 'error':
      return { title: '运行失败', detail: event.message, isError: true };
    case 'reasoning':
      return { title: '生成思考过程' };
    case 'delta':
      return { title: '生成回答' };
  }
}

function toolStatus(
  status: Extract<HarnessRunEvent['event'], { type: 'tool_execution' }>['status'],
): string {
  if (status === 'started') return '开始';
  if (status === 'awaiting_confirmation') return '等待确认';
  if (status === 'succeeded') return '完成';
  return status === 'denied' ? '已拒绝' : '失败';
}

function EventRow({ item, isLast }: { item: HarnessRunEvent; isLast: boolean }) {
  const description = describeEvent(item.event);
  return (
    <li className="relative flex gap-3">
      <div className="flex w-6 shrink-0 flex-col items-center">
        <AdminMiniIcon kind={eventIconKind(item.event)} size={22} className="mt-1.5" />
        {!isLast && <span className="mt-1.5 w-px flex-1 bg-line" />}
      </div>
      <div className="mb-2 min-w-0 flex-1 rounded-xl border border-line bg-surface px-4 py-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <p
            className={`text-body font-medium ${
              description.isError ? 'text-red-600' : 'text-ink'
            }`}
          >
            {description.title}
          </p>
          <time className="inline-flex items-center gap-1 text-label text-muted">
            <Clock3 size={11.5} />
            {formatDate(item.createdAt)}
          </time>
        </div>
        {description.detail && (
          <p className="mt-1 break-words text-body-sm leading-5 text-secondary">
            {description.detail}
          </p>
        )}
      </div>
    </li>
  );
}
