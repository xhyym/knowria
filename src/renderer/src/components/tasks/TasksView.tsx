import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Clock3, Loader2, RefreshCw, RotateCcw, XCircle } from 'lucide-react';
import { api } from '../../lib/api';
import type { BackgroundTask, BackgroundTaskType } from '../../types/workspace';

interface TasksViewProps {
  canWrite: boolean;
  canManageInstance: boolean;
}

const TASK_LABELS: Record<BackgroundTaskType, string> = {
  'document-import': '资料导入',
  'knowledge-base-reindex': '重建索引',
  'legacy-source-migration': '正文迁移',
  'storage-migration': '存储迁移',
};

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '时间未知' : date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function statusLabel(task: BackgroundTask): string {
  if (task.status === 'queued') return '排队中';
  if (task.status === 'running') return '处理中';
  if (task.status === 'succeeded') return '已完成';
  if (task.status === 'cancelled') return '已取消';
  return '失败';
}

function TaskStatusIcon({ task }: { task: BackgroundTask }) {
  if (task.status === 'queued') return <Clock3 size={16} className="shrink-0 text-muted" />;
  if (task.status === 'running') return <Loader2 size={16} className="shrink-0 animate-spin text-secondary" />;
  if (task.status === 'succeeded') return <CheckCircle2 size={16} className="shrink-0 text-status" />;
  if (task.status === 'cancelled') return <XCircle size={16} className="shrink-0 text-muted" />;
  return <AlertCircle size={16} className="shrink-0 text-amber-600" />;
}

/** 展示当前工作区的持久化任务，活动任务轮询状态并保留服务端取消和重试边界。 */
export function TasksView({ canWrite, canManageInstance }: TasksViewProps) {
  const [tasks, setTasks] = useState<BackgroundTask[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hasActiveTasks = useMemo(() => tasks.some((task) => task.status === 'queued' || task.status === 'running'), [tasks]);

  const loadTasks = useCallback(async (): Promise<void> => {
    setIsLoading(true);
    setError(null);
    try {
      setTasks(await api.listTasks());
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : '读取后台任务失败');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  useEffect(() => {
    if (!hasActiveTasks) return undefined;
    const timer = window.setInterval(() => {
      void api.listTasks()
        .then((nextTasks) => setTasks(nextTasks))
        .catch((loadError: unknown) => setError(loadError instanceof Error ? loadError.message : '刷新后台任务状态失败'));
    }, 2000);
    return () => window.clearInterval(timer);
  }, [hasActiveTasks]);

  const handleCancel = async (task: BackgroundTask): Promise<void> => {
    if (!canWrite || busyTaskId) return;
    if (!window.confirm(`取消“${TASK_LABELS[task.type]}”任务？`)) return;
    setBusyTaskId(task.id);
    setError(null);
    try {
      const updated = await api.cancelTask(task.id);
      setTasks((current) => current.map((item) => item.id === updated.id ? updated : item));
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : '取消任务失败');
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleRetry = async (task: BackgroundTask): Promise<void> => {
    if (!canWrite || busyTaskId) return;
    setBusyTaskId(task.id);
    setError(null);
    try {
      const updated = await api.retryTask(task.id);
      setTasks((current) => current.map((item) => item.id === updated.id ? updated : item));
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : '重试任务失败');
    } finally {
      setBusyTaskId(null);
    }
  };

  const visibleTasks = useMemo(() => [...tasks].sort((left, right) => {
    const leftActive = left.status === 'queued' || left.status === 'running' ? 1 : 0;
    const rightActive = right.status === 'queued' || right.status === 'running' ? 1 : 0;
    return rightActive - leftActive || right.updatedAt.localeCompare(left.updatedAt);
  }), [tasks]);

  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <header className="flex shrink-0 flex-wrap items-end justify-between gap-3 border-b border-line px-5 py-5 sm:px-8">
        <div>
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted">后台处理</p>
          <h1 className="mt-1 text-[20px] font-semibold tracking-[-0.025em] text-ink">任务中心</h1>
          <p className="mt-1 text-[12px] text-muted">导入与索引任务会在后台继续运行，服务重启后也可以查看和恢复。</p>
        </div>
        <button type="button" onClick={() => void loadTasks()} disabled={isLoading} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-2.5 text-[11.5px] text-secondary transition-colors hover:bg-hover hover:text-ink disabled:opacity-50">
          {isLoading ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
          刷新
        </button>
      </header>

      {error && <div role="alert" className="mx-5 mt-4 flex items-start justify-between gap-3 rounded-xl border border-red-500/20 bg-red-500/[0.06] px-3.5 py-2.5 text-[12px] leading-5 text-red-600 sm:mx-8"><span>{error}</span><button type="button" onClick={() => setError(null)} className="shrink-0 font-medium">关闭</button></div>}

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-8">
        <div className="mx-auto max-w-[900px]">
          <div className="mb-3 flex items-center justify-between text-[11px] text-muted">
            <span>{visibleTasks.length} 条任务</span>
            {hasActiveTasks && <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-status" />正在自动更新</span>}
          </div>
          {visibleTasks.length === 0 && !isLoading ? (
            <div className="flex min-h-[250px] flex-col items-center justify-center rounded-2xl border border-dashed border-line-strong bg-surface px-5 text-center">
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-subtle text-secondary"><Clock3 size={19} /></span>
              <h2 className="mt-3 text-[13px] font-medium text-ink">这里还没有任务</h2>
              <p className="mt-1 max-w-[360px] text-[11.5px] leading-5 text-muted">导入文档、重建索引或迁移文件时，执行状态会出现在这里。</p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-2xl border border-line bg-surface">
              <ol className="divide-y divide-line">
                {visibleTasks.map((task) => {
                  const progress = Math.max(0, Math.min(100, Math.floor(task.progress)));
                  const isInstanceTask = task.type === 'legacy-source-migration' || task.type === 'storage-migration';
                  const canManageTask = isInstanceTask ? canManageInstance : canWrite;
                  const canCancel = canManageTask && (task.status === 'queued' || task.status === 'running');
                  const canRetry = canManageTask && (task.status === 'failed' || task.status === 'cancelled') && task.retryable !== false;
                  return (
                    <li key={task.id} className="px-4 py-4 sm:px-5">
                      <div className="flex flex-wrap items-start gap-3">
                        <span className="mt-0.5"><TaskStatusIcon task={task} /></span>
                        <div className="min-w-[180px] flex-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <h2 className="text-[12.5px] font-semibold text-ink">{TASK_LABELS[task.type]}</h2>
                            <span className={`rounded-full px-2 py-0.5 text-[10px] ${task.status === 'failed' ? 'bg-amber-500/10 text-amber-700' : task.status === 'succeeded' ? 'bg-emerald-500/10 text-emerald-700' : 'bg-subtle text-secondary'}`}>{statusLabel(task)}</span>
                          </div>
                          <p className="mt-1 break-words text-[11.5px] leading-5 text-secondary">{task.message || (task.status === 'failed' ? task.errorMessage : '') || '等待后台处理'}</p>
                          {task.status === 'running' && <div className="mt-2.5 flex items-center gap-2"><div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} className="flex h-1.5 flex-1 gap-0.5 overflow-hidden"><>{Array.from({ length: 20 }, (_, index) => <span key={index} className={`h-full flex-1 rounded-sm ${index < Math.ceil(progress / 5) ? 'bg-accent' : 'bg-subtle'}`} />)}</></div><span className="w-8 text-right text-[10px] tabular-nums text-muted">{progress}%</span></div>}
                          <p className="mt-2 text-[10px] text-muted">最近更新于 {formatDate(task.updatedAt)}</p>
                          {task.status === 'failed' && task.errorMessage && <p className="mt-2 rounded-lg bg-red-500/[0.06] px-2.5 py-2 text-[10.5px] leading-5 text-red-700">{task.errorMessage}</p>}
                          {task.retryBlockedReason && <p className="mt-2 rounded-lg bg-amber-500/[0.08] px-2.5 py-2 text-[10.5px] leading-5 text-amber-800">{task.retryBlockedReason}</p>}
                        </div>
                        {(canCancel || canRetry) && <div className="ml-auto flex shrink-0 items-center gap-1">
                          {canCancel && <button type="button" onClick={() => void handleCancel(task)} disabled={busyTaskId === task.id} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-2.5 text-[10.5px] text-secondary hover:bg-hover hover:text-ink disabled:opacity-40">{busyTaskId === task.id ? <Loader2 size={12} className="animate-spin" /> : <XCircle size={12} />}取消</button>}
                          {canRetry && <button type="button" onClick={() => void handleRetry(task)} disabled={busyTaskId === task.id} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-subtle px-2.5 text-[10.5px] font-medium text-ink hover:opacity-80 disabled:opacity-40">{busyTaskId === task.id ? <Loader2 size={12} className="animate-spin" /> : <RotateCcw size={12} />}重试</button>}
                        </div>}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}
          {!canWrite && visibleTasks.some((task) => task.type === 'document-import' || task.type === 'knowledge-base-reindex') && <p className="mt-3 text-[10.5px] text-muted">当前空间为只读角色，你可以查看工作区任务状态。</p>}
        </div>
      </div>
    </section>
  );
}
