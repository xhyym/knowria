import { Activity, AlertCircle, CheckCircle2, Clock3, Loader2, Play, RefreshCw, RotateCcw, XCircle } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import type { HarnessRun, HarnessRunDetail, HarnessRunEvent } from '../../types/workspace';

interface HarnessRunsViewProps {
  onRunAction: (runId: string, action: 'resume' | 'retry') => Promise<void>;
}

/** 展示 Harness 执行轨迹，并提供经过服务端校验的安全续跑入口。 */
export function HarnessRunsView({ onRunAction }: HarnessRunsViewProps) {
  const [runs, setRuns] = useState<HarnessRun[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<HarnessRunDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<'resume' | 'retry' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadRuns = useCallback(async (preferredId?: string) => {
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
  }, [selectedId]);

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
      <header className="flex shrink-0 items-center justify-between border-b border-line px-6 py-4">
        <div>
          <h1 className="text-[18px] font-semibold tracking-[-0.02em] text-ink">Harness 运行记录</h1>
          <p className="mt-1 text-[12px] text-muted">查看模型路由、检索、工具调用和恢复状态。</p>
        </div>
        <button
          type="button"
          onClick={() => void loadRuns(selectedId ?? undefined)}
          disabled={isLoading}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-2.5 text-[12px] text-secondary transition-colors hover:bg-hover hover:text-ink disabled:opacity-50"
        >
          {isLoading ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
          刷新
        </button>
      </header>

      {error && <p role="alert" className="mx-6 mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">{error}</p>}

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <aside className="max-h-60 shrink-0 overflow-y-auto border-b border-line p-3 lg:max-h-none lg:w-[300px] lg:border-r lg:border-b-0">
          {runs.length === 0 && !isLoading ? (
            <div className="flex h-full min-h-32 flex-col items-center justify-center px-5 text-center">
              <Activity size={22} className="text-muted/70" />
              <p className="mt-2 text-[13px] text-secondary">还没有运行记录</p>
              <p className="mt-1 text-[11.5px] text-muted">发起一轮对话后，这里会显示完整执行轨迹。</p>
            </div>
          ) : runs.map((run) => (
            <button
              key={run.id}
              type="button"
              onClick={() => void selectRun(run.id)}
              className={`mb-1 w-full rounded-xl px-3 py-2.5 text-left transition-colors ${selectedId === run.id ? 'bg-active' : 'hover:bg-hover'}`}
            >
              <div className="flex items-center gap-2">
                <RunStatusIcon status={run.status} />
                <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-ink">{run.query || '未命名运行'}</span>
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2 pl-[22px] text-[10.5px] text-muted">
                <span className="truncate">{run.currentStep}</span>
                <time className="shrink-0">{formatDate(run.updatedAt)}</time>
              </div>
            </button>
          ))}
        </aside>

        <main className="min-h-0 min-w-0 flex-1 overflow-y-auto px-5 py-5 lg:px-8">
          {!detail ? (
            <div className="flex h-full min-h-40 items-center justify-center text-[12px] text-muted">
              {isLoading ? '正在读取运行记录…' : '选择一条运行记录查看详情'}
            </div>
          ) : (
            <div className="mx-auto max-w-[820px]">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <RunStatusIcon status={detail.run.status} />
                    <span className="text-[11px] font-medium text-secondary">{statusLabel(detail.run.status)}</span>
                    <span className="text-[11px] text-muted">· {detail.run.currentStep}</span>
                    <span className="rounded-full bg-subtle px-2 py-0.5 text-[10px] text-secondary">{taskModeLabel(detail.run.taskMode)}</span>
                  </div>
                  <h2 className="mt-2 break-words text-[17px] font-semibold leading-6 text-ink">{detail.run.query}</h2>
                  <p className="mt-1 text-[11px] text-muted">开始于 {new Date(detail.run.createdAt).toLocaleString('zh-CN')}</p>
                </div>
                <div className="flex shrink-0 gap-2">
                  {detail.actions.canResume && (
                    <button type="button" disabled={busyAction !== null} onClick={() => void runAction('resume')} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-ink px-3 text-[12px] font-medium text-canvas hover:opacity-85 disabled:opacity-50">
                      {busyAction === 'resume' ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
                      从检查点继续
                    </button>
                  )}
                  {detail.actions.canRetry && (
                    <button type="button" disabled={busyAction !== null} onClick={() => void runAction('retry')} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong px-3 text-[12px] font-medium text-secondary hover:bg-hover disabled:opacity-50">
                      {busyAction === 'retry' ? <Loader2 size={13} className="animate-spin" /> : <RotateCcw size={13} />}
                      重新执行
                    </button>
                  )}
                </div>
              </div>

              {detail.run.errorMessage && (
                <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-[12px] leading-5 text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">
                  {detail.run.errorMessage}
                </div>
              )}

              {['failed', 'cancelled'].includes(detail.run.status) && !detail.actions.canResume && !detail.actions.canRetry && (
                <p className="mt-3 rounded-xl border border-line bg-subtle px-3.5 py-3 text-[11.5px] leading-5 text-secondary">
                  此运行没有安全的自动恢复入口。若轨迹中出现已开始的写入，请先检查工作区，再新发起一轮对话。
                </p>
              )}

              <div className="mt-6">
                <h3 className="mb-3 text-[12px] font-semibold text-secondary">执行过程 <span className="font-normal text-muted">{detail.events.length} 个事件</span></h3>
                {detail.events.length === 0 ? (
                  <p className="rounded-xl border border-line px-4 py-6 text-center text-[12px] text-muted">暂时没有可展示的事件。</p>
                ) : (
                  <ol className="space-y-2">
                    {detail.events.map((item, index) => <EventRow key={item.id} item={item} isLast={index === detail.events.length - 1} />)}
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
  if (status === 'running') return <Loader2 size={14} className="shrink-0 animate-spin text-secondary" />;
  if (status === 'succeeded') return <CheckCircle2 size={14} className="shrink-0 text-status" />;
  if (status === 'cancelled') return <XCircle size={14} className="shrink-0 text-muted" />;
  return <AlertCircle size={14} className="shrink-0 text-amber-600" />;
}

function statusLabel(status: HarnessRun['status']): string {
  return status === 'running' ? '进行中' : status === 'succeeded' ? '已完成' : status === 'cancelled' ? '已取消' : '失败';
}

function taskModeLabel(mode: HarnessRun['taskMode']): string {
  if (mode === 'research') return '研究';
  if (mode === 'summary') return '摘要';
  return '回答';
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '时间未知' : date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function describeEvent(event: HarnessRunEvent['event']): { title: string; detail?: string; isError?: boolean } {
  switch (event.type) {
    case 'meta': return { title: '运行已创建', detail: `模型 ${event.model}` };
    case 'model_route': return { title: event.phase === 'fallback' ? '切换备用模型' : event.phase === 'retry' ? '重试模型请求' : '请求模型', detail: `${event.task === 'tool_selection' ? '工具决策' : '回答'} · ${event.model} · 第 ${event.attempt} 次${event.reason ? ` · ${event.reason}` : ''}` };
    case 'retrieval_trace': return { title: '完成知识检索', detail: `${event.retrievalMode} · ${event.stages.map((stage) => `${stage.name} ${stage.candidateCount}`).join('，')} · ${event.timingMs} ms` };
    case 'tool_execution': return { title: `${event.toolName} · ${toolStatus(event.status)}`, detail: event.message ?? event.confirmationSummary, isError: event.status === 'failed' || event.status === 'denied' };
    case 'citations': return { title: '整理引用', detail: `${event.citations.length} 条来源` };
    case 'citation_validation': return { title: event.validation.valid ? '引用校验通过' : '引用校验发现问题', detail: `检查 ${event.validation.checkedReferenceCount} 个编号${event.validation.invalidIndexes.length ? ` · 无效编号 ${event.validation.invalidIndexes.join('、')}` : ''}`, isError: !event.validation.valid };
    case 'done': return { title: '回答已保存' };
    case 'error': return { title: '运行失败', detail: event.message, isError: true };
    case 'reasoning': return { title: '生成思考过程' };
    case 'delta': return { title: '生成回答' };
  }
}

function toolStatus(status: Extract<HarnessRunEvent['event'], { type: 'tool_execution' }>['status']): string {
  if (status === 'started') return '开始';
  if (status === 'awaiting_confirmation') return '等待确认';
  if (status === 'succeeded') return '完成';
  return status === 'denied' ? '已拒绝' : '失败';
}

function EventRow({ item, isLast }: { item: HarnessRunEvent; isLast: boolean }) {
  const description = describeEvent(item.event);
  return (
    <li className="relative flex gap-3">
      <div className="flex w-4 shrink-0 flex-col items-center">
        <span className={`mt-1.5 h-2 w-2 rounded-full ${description.isError ? 'bg-red-500' : item.event.type === 'done' ? 'bg-status' : 'bg-line-strong'}`} />
        {!isLast && <span className="mt-1 w-px flex-1 bg-line" />}
      </div>
      <div className="mb-2 min-w-0 flex-1 rounded-xl border border-line bg-surface px-3.5 py-2.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <p className={`text-[12px] font-medium ${description.isError ? 'text-red-700 dark:text-red-300' : 'text-ink'}`}>{description.title}</p>
          <time className="inline-flex items-center gap-1 text-[10px] text-muted"><Clock3 size={10} />{formatDate(item.createdAt)}</time>
        </div>
        {description.detail && <p className="mt-1 break-words text-[11px] leading-4 text-secondary">{description.detail}</p>}
      </div>
    </li>
  );
}
