import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock3,
  FileUp,
  FolderSync,
  HardDriveDownload,
  Layers,
  Loader2,
  RefreshCw,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import { confirmAction } from '../ui/ConfirmDialogHost';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import { notifySuccess } from '../../lib/notify';
import type { BackgroundTask, BackgroundTaskType } from '../../types/workspace';

interface TasksViewProps {
  canWrite: boolean;
  canManageInstance: boolean;
}

const TASK_LABELS: Record<BackgroundTaskType, string> = {
  'document-import': '导入资料',
  'knowledge-base-reindex': '重建索引',
  'legacy-source-migration': '正文迁移',
  'storage-migration': '存储迁移',
};

const TASK_ICONS: Record<BackgroundTaskType, typeof FileUp> = {
  'document-import': FileUp,
  'knowledge-base-reindex': Layers,
  'legacy-source-migration': FolderSync,
  'storage-migration': HardDriveDownload,
};

function formatTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  return date.toLocaleString('zh-CN', sameDay
    ? { hour: '2-digit', minute: '2-digit' }
    : { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function statusBadgeMeta(task: BackgroundTask): { label: string; cls: string; dot: string } {
  if (task.status === 'queued') return { label: '排队中', cls: 'bg-subtle text-muted', dot: 'bg-muted' };
  if (task.status === 'running') return { label: '进行中', cls: 'bg-brand-soft text-brand-fg', dot: 'bg-brand-fg animate-pulse' };
  if (task.status === 'succeeded') return { label: '已完成', cls: 'bg-success-soft text-success', dot: 'bg-success' };
  if (task.status === 'cancelled') return { label: '已取消', cls: 'bg-subtle text-muted', dot: 'bg-muted' };
  return { label: '失败', cls: 'bg-danger-soft text-danger', dot: 'bg-danger' };
}

export function TasksView({ canWrite, canManageInstance }: TasksViewProps) {
  const [tasks, setTasks] = useState<BackgroundTask[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'active' | 'all'>('active');

  const hasActiveTasks = useMemo(
    () => tasks.some((task) => task.status === 'queued' || task.status === 'running'),
    [tasks],
  );
  const activeCount = useMemo(
    () => tasks.filter(t => t.status === 'queued' || t.status === 'running').length,
    [tasks],
  );

  const loadTasks = useCallback(async (silent = false): Promise<void> => {
    if (!silent) setIsLoading(true);
    if (!silent) setError(null);
    try {
      setTasks(await api.listTasks());
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : '读取后台任务失败');
    } finally {
      if (!silent) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  useEffect(() => {
    if (!hasActiveTasks) return undefined;
    const timer = window.setInterval(() => {
      void loadTasks(true);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [hasActiveTasks, loadTasks]);

  const handleCancel = async (task: BackgroundTask): Promise<void> => {
    if (!canWrite || busyTaskId) return;
    const confirmed = await confirmAction({
      title: `停止这条「${TASK_LABELS[task.type]}」任务？`,
      description: '正在处理的进度会停下，之后可以重新发起。',
      confirmText: '停止任务',
      cancelText: '继续执行',
      danger: false,
    });
    if (!confirmed) return;
    setBusyTaskId(task.id);
    setError(null);
    try {
      const updated = await api.cancelTask(task.id);
      setTasks((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      notifySuccess('任务已停止');
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : '停止任务失败');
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
      setTasks((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      setFilter('active');
      notifySuccess('已重新加入后台队列');
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : '重试任务失败');
    } finally {
      setBusyTaskId(null);
    }
  };

  const visibleTasks = useMemo(() => {
    const sorted = [...tasks].sort((left, right) => {
      const leftActive = left.status === 'queued' || left.status === 'running' ? 1 : 0;
      const rightActive = right.status === 'queued' || right.status === 'running' ? 1 : 0;
      return rightActive - leftActive || right.updatedAt.localeCompare(left.updatedAt);
    });
    return filter === 'active'
      ? sorted.filter(t => t.status === 'queued' || t.status === 'running' || t.status === 'failed')
      : sorted;
  }, [filter, tasks]);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-canvas">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line px-6 py-4">
        <div>
          <h2 className="text-heading-sm font-semibold text-ink">后台任务</h2>
          <p className="mt-1 text-body-sm text-muted">导入资料、重建索引和文件迁移会在后台执行，关掉弹窗也会继续跑。</p>
        </div>
        <button type="button" onClick={() => void loadTasks()} className="mc-btn mc-btn-secondary mc-btn-sm">
          <RefreshCw size={13} className={isLoading ? 'animate-spin' : ''} />
          <span>刷新</span>
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        {error && (
          <div className="mb-4 flex items-center justify-between gap-3 rounded-xl bg-danger-soft px-3.5 py-2.5 text-body-sm text-danger">
            <span className="break-all">{error}</span>
            <button type="button" onClick={() => setError(null)} className="shrink-0 font-medium hover:underline">关闭</button>
          </div>
        )}

        <div className="mb-3.5 flex items-center justify-between">
          <div className="flex items-center gap-1 rounded-xl bg-subtle p-1">
            {([
              { id: 'active' as const, label: '进行中与异常' },
              { id: 'all' as const, label: `全部任务（${tasks.length}）` },
            ]).map(item => (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilter(item.id)}
                className={cn(
                  'rounded-lg px-3 py-1.5 text-body-sm transition-colors',
                  filter === item.id ? 'bg-surface font-medium text-ink shadow-[0_1px_2px_rgba(0,0,0,0.06)]' : 'text-muted hover:text-ink',
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
          {activeCount > 0 && (
            <span className="inline-flex items-center gap-1.5 text-caption text-brand-fg">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-brand-fg" />
              {activeCount} 个任务正在运行，每 2 秒更新进度
            </span>
          )}
        </div>

        {visibleTasks.length === 0 && !isLoading ? (
          <div className="flex min-h-[240px] flex-col items-center justify-center rounded-2xl border border-dashed border-line-strong px-6 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-soft text-brand-fg">
              {filter === 'active' ? <CheckCircle2 size={20} /> : <Clock3 size={20} />}
            </span>
            <h3 className="mt-3 text-body font-semibold text-ink">
              {filter === 'active' ? '当前没有正在执行或失败的任务' : '还没有后台任务记录'}
            </h3>
            <p className="mt-1 text-body-sm text-muted">上传文件到知识库或迁移存储位置时，进度会显示在这里。</p>
          </div>
        ) : (
          <div className="space-y-2">
            {visibleTasks.map((task) => {
              const progress = Math.max(0, Math.min(100, Math.round(task.progress)));
              const isInstanceTask = task.type === 'legacy-source-migration' || task.type === 'storage-migration';
              const canManageTask = isInstanceTask ? canManageInstance : canWrite;
              const canCancel = canManageTask && (task.status === 'queued' || task.status === 'running');
              const canRetry = canManageTask && (task.status === 'failed' || task.status === 'cancelled') && task.retryable !== false;
              const badge = statusBadgeMeta(task);
              const TypeIcon = TASK_ICONS[task.type] ?? Layers;
              const isActive = task.status === 'running' || task.status === 'queued';

              return (
                <div
                  key={task.id}
                  className={cn(
                    'rounded-2xl border px-4 py-3.5 transition-colors',
                    isActive ? 'border-brand/25 bg-surface' : 'border-line bg-surface',
                  )}
                >
                  <div className="flex items-center gap-3">
                    <span className={cn(
                      'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl',
                      isActive ? 'bg-brand-soft text-brand-fg' : 'bg-subtle text-secondary',
                    )}>
                      <TypeIcon size={17} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-body font-medium text-ink">{TASK_LABELS[task.type] ?? task.type}</span>
                        <span className={cn('rounded-full px-2 py-0.5 text-caption font-medium', badge.cls)}>{badge.label}</span>
                        <span className="text-caption text-muted">{formatTime(task.updatedAt)}</span>
                      </div>
                      <p className={cn('mt-1 truncate text-body-sm', task.status === 'failed' ? 'text-danger' : 'text-muted')} title={task.message || task.errorMessage || ''}>
                        {task.status === 'failed'
                          ? (task.errorMessage || task.message || '任务执行失败')
                          : (task.message || (task.status === 'succeeded' ? '已完成' : '等待处理'))}
                      </p>
                    </div>
                    {(canCancel || canRetry) && (
                      <div className="flex shrink-0 items-center gap-2">
                        {canCancel && (
                          <button type="button" disabled={busyTaskId === task.id} onClick={() => void handleCancel(task)} className="mc-btn mc-btn-secondary mc-btn-sm">
                            {busyTaskId === task.id ? <Loader2 size={12} className="animate-spin" /> : <XCircle size={12} />}
                            <span>停止</span>
                          </button>
                        )}
                        {canRetry && (
                          <button type="button" disabled={busyTaskId === task.id} onClick={() => void handleRetry(task)} className="mc-btn mc-btn-secondary mc-btn-sm">
                            {busyTaskId === task.id ? <Loader2 size={12} className="animate-spin" /> : <RotateCcw size={12} />}
                            <span>重试</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {isActive && (
                    <div className="mt-3 flex items-center gap-3 pl-12">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-subtle">
                        <div className="h-full rounded-full bg-accent transition-all duration-500" style={{ width: `${Math.max(task.status === 'queued' ? 3 : 2, progress)}%` }} />
                      </div>
                      <span className="w-9 text-right text-caption tabular-nums font-medium text-brand-fg">{progress}%</span>
                    </div>
                  )}

                  {task.status === 'failed' && task.retryBlockedReason && (
                    <p className="mt-2 ml-12 text-caption text-warning">{task.retryBlockedReason}</p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
