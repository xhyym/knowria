import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock3,
  Loader2,
  RefreshCw,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import { Alert, Button, Progress, Tag } from 'tdesign-react';
import { AdminModuleIcon, type AdminIconKind } from '../icons/AdminIcons';
import { confirmAction } from '../ui/ConfirmDialogHost';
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

const TASK_ICON_KINDS: Record<BackgroundTaskType, AdminIconKind> = {
  'document-import': 'import',
  'knowledge-base-reindex': 'reindex',
  'legacy-source-migration': 'migrate',
  'storage-migration': 'storage',
};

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

function statusMeta(task: BackgroundTask): {
  label: string;
  theme: 'default' | 'primary' | 'success' | 'warning' | 'danger';
} {
  if (task.status === 'queued') return { label: '排队中', theme: 'default' };
  if (task.status === 'running') return { label: '处理中', theme: 'primary' };
  if (task.status === 'succeeded') return { label: '已完成', theme: 'success' };
  if (task.status === 'cancelled') return { label: '已取消', theme: 'default' };
  return { label: '失败', theme: 'danger' };
}

function TaskStatusIcon({ task }: { task: BackgroundTask }) {
  if (task.status === 'queued') return <Clock3 size={17} className="shrink-0 text-muted" />;
  if (task.status === 'running') return <Loader2 size={17} className="shrink-0 animate-spin text-brand" />;
  if (task.status === 'succeeded') return <CheckCircle2 size={17} className="shrink-0 text-status" />;
  if (task.status === 'cancelled') return <XCircle size={17} className="shrink-0 text-muted" />;
  return <AlertCircle size={17} className="shrink-0 text-red-500" />;
}

export function TasksView({ canWrite, canManageInstance }: TasksViewProps) {
  const [tasks, setTasks] = useState<BackgroundTask[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hasActiveTasks = useMemo(
    () => tasks.some((task) => task.status === 'queued' || task.status === 'running'),
    [tasks],
  );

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
      void api
        .listTasks()
        .then((nextTasks) => setTasks(nextTasks))
        .catch((loadError: unknown) =>
          setError(loadError instanceof Error ? loadError.message : '刷新后台任务状态失败'),
        );
    }, 2000);
    return () => window.clearInterval(timer);
  }, [hasActiveTasks]);

  const handleCancel = async (task: BackgroundTask): Promise<void> => {
    if (!canWrite || busyTaskId) return;
    const confirmed = await confirmAction({
      title: `取消「${TASK_LABELS[task.type]}」任务？`,
      description: '取消后正在执行的后台任务会中止，稍后可手动重试。',
      confirmText: '确认取消',
      danger: true,
    });
    if (!confirmed) return;
    setBusyTaskId(task.id);
    setError(null);
    try {
      const updated = await api.cancelTask(task.id);
      setTasks((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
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
      setTasks((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : '重试任务失败');
    } finally {
      setBusyTaskId(null);
    }
  };

  const visibleTasks = useMemo(
    () =>
      [...tasks].sort((left, right) => {
        const leftActive = left.status === 'queued' || left.status === 'running' ? 1 : 0;
        const rightActive =
          right.status === 'queued' || right.status === 'running' ? 1 : 0;
        return rightActive - leftActive || right.updatedAt.localeCompare(left.updatedAt);
      }),
    [tasks],
  );

  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line px-6 py-5">
        <div className="flex items-center gap-3">
          <AdminModuleIcon kind="tasks" size={40} />
          <div>
            <h1 className="text-heading font-semibold text-ink">任务中心</h1>
            <p className="mt-0.5 text-body text-secondary">
              文件导入、知识库重建索引与文件迁移都在后台持久化执行，重启后可自动恢复。
            </p>
          </div>
        </div>
        <Button
          variant="outline"
          size="small"
          loading={isLoading}
          onClick={() => void loadTasks()}
          icon={<RefreshCw size={14} />}
        >
          刷新
        </Button>
      </header>

      {error && (
        <div className="mx-6 mt-4 sm:mx-8">
          <Alert
            theme="error"
            message={error}
            close
            onClose={() => setError(null)}
          />
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <div className="w-full">
          <div className="mb-3 flex items-center justify-between text-body-sm text-muted">
            <span>共 {visibleTasks.length} 条任务</span>
            {hasActiveTasks && (
              <span className="inline-flex items-center gap-2 text-brand">
                <span className="h-2 w-2 animate-pulse rounded-full bg-brand" />
                正在自动同步进度
              </span>
            )}
          </div>

          {visibleTasks.length === 0 && !isLoading ? (
            <div className="flex min-h-[260px] flex-col items-center justify-center rounded-2xl border border-dashed border-line-strong bg-surface px-6 text-center">
              <AdminModuleIcon kind="tasks" size={48} />
              <h2 className="mt-4 text-body-lg font-medium text-ink">暂无后台任务</h2>
              <p className="mt-1.5 max-w-[380px] text-body text-muted">
                导入文档、重建索引或迁移文件时，实时进度与重试记录会出现在这里。
              </p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-2xl border border-line bg-surface">
              <ol className="divide-y divide-line">
                {visibleTasks.map((task) => {
                  const progress = Math.max(0, Math.min(100, Math.floor(task.progress)));
                  const isInstanceTask =
                    task.type === 'legacy-source-migration' ||
                    task.type === 'storage-migration';
                  const canManageTask = isInstanceTask ? canManageInstance : canWrite;
                  const canCancel =
                    canManageTask &&
                    (task.status === 'queued' || task.status === 'running');
                  const canRetry =
                    canManageTask &&
                    (task.status === 'failed' || task.status === 'cancelled') &&
                    task.retryable !== false;
                  const meta = statusMeta(task);

                  return (
                    <li key={task.id} className="px-5 py-4">
                      <div className="flex flex-wrap items-start gap-3.5">
                        <div className="relative mt-0.5 shrink-0">
                          <AdminModuleIcon kind={TASK_ICON_KINDS[task.type]} size={36} />
                          <span className="absolute -right-1 -bottom-1 flex h-4.5 w-4.5 items-center justify-center rounded-full border border-surface bg-surface">
                            <TaskStatusIcon task={task} />
                          </span>
                        </div>
                        <div className="min-w-[200px] flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h2 className="text-body-lg font-medium text-ink">
                              {TASK_LABELS[task.type]}
                            </h2>
                            <Tag size="small" theme={meta.theme} variant="light">
                              {meta.label}
                            </Tag>
                          </div>
                          <p className="mt-1 break-words text-body text-secondary">
                            {task.message ||
                              (task.status === 'failed' ? task.errorMessage : '') ||
                              '等待后台处理'}
                          </p>
                          {task.status === 'running' && (
                            <div className="mt-3 max-w-[420px]">
                              <Progress percentage={progress} size="small" />
                            </div>
                          )}
                          <p className="mt-2 text-label text-muted">
                            最近更新于 {formatDate(task.updatedAt)}
                          </p>
                          {task.status === 'failed' && task.errorMessage && (
                            <p className="mt-2 rounded-xl bg-red-500/8 px-3 py-2 text-body-sm text-red-600">
                              {task.errorMessage}
                            </p>
                          )}
                          {task.retryBlockedReason && (
                            <p className="mt-2 rounded-xl bg-amber-500/10 px-3 py-2 text-body-sm text-amber-700">
                              {task.retryBlockedReason}
                            </p>
                          )}
                        </div>
                        {(canCancel || canRetry) && (
                          <div className="ml-auto flex shrink-0 items-center gap-2">
                            {canCancel && (
                              <Button
                                variant="outline"
                                size="small"
                                loading={busyTaskId === task.id}
                                onClick={() => void handleCancel(task)}
                                icon={<XCircle size={13.5} />}
                              >
                                取消
                              </Button>
                            )}
                            {canRetry && (
                              <Button
                                theme="primary"
                                variant="outline"
                                size="small"
                                loading={busyTaskId === task.id}
                                onClick={() => void handleRetry(task)}
                                icon={<RotateCcw size={13.5} />}
                              >
                                重试
                              </Button>
                            )}
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}
          {!canWrite &&
            visibleTasks.some(
              (task) =>
                task.type === 'document-import' ||
                task.type === 'knowledge-base-reindex',
            ) && (
              <p className="mt-3 text-body-sm text-muted">
                当前空间为只读角色，你可以查看工作区任务状态。
              </p>
            )}
        </div>
      </div>
    </section>
  );
}
