import { useCallback, useEffect, useState } from 'react';
import { FolderOpen, FolderSync, Loader2, Pause, Play, RefreshCw, Trash2, X } from 'lucide-react';
import { Switch } from 'tdesign-react';
import type { FolderWatchBinding } from '../../../../shared/contracts';
import type { KnowledgeBase } from '../../types/workspace';
import { api } from '../../lib/api';
import { confirmAction } from '../ui/ConfirmDialogHost';
import { notifyError, notifyInfo, notifySuccess } from '../../lib/notify';
import { cn } from '../../lib/cn';

interface FolderWatchDrawerProps {
  visible: boolean;
  knowledgeBase: KnowledgeBase;
  canWrite: boolean;
  onClose: () => void;
  onWatchesChanged?: (watches: FolderWatchBinding[]) => void;
  onSynced?: () => void;
}

function formatSyncTime(iso?: string): string {
  if (!iso) return '尚未完成首次扫描';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '刚刚';
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ts));
}

function statusMeta(binding: FolderWatchBinding): { label: string; dotClass: string } {
  if (!binding.enabled || binding.status === 'paused') {
    return { label: '已暂停', dotClass: 'bg-muted/50' };
  }
  if (binding.status === 'syncing') {
    return { label: '同步中', dotClass: 'bg-brand animate-pulse' };
  }
  if (binding.status === 'error') {
    return { label: '路径异常', dotClass: 'bg-danger' };
  }
  return { label: '监听中', dotClass: 'bg-emerald-500' };
}

export function FolderWatchDrawer({
  visible,
  knowledgeBase,
  canWrite,
  onClose,
  onWatchesChanged,
  onSynced,
}: FolderWatchDrawerProps) {
  const [watches, setWatches] = useState<FolderWatchBinding[]>([]);
  const [loading, setLoading] = useState(false);
  const [folderPathInput, setFolderPathInput] = useState('');
  const [recursive, setRecursive] = useState(true);
  const [syncDeletes, setSyncDeletes] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const isDesktopPickerAvailable = Boolean(window.knowriaDesktop?.selectStorageFolder);

  const loadWatches = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.listFolderWatches(knowledgeBase.id, { silent: true });
      setWatches(list);
      onWatchesChanged?.(list);
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '读取目录监听配置失败');
    } finally {
      setLoading(false);
    }
  }, [knowledgeBase.id, onWatchesChanged]);

  useEffect(() => {
    if (!visible) return;
    void loadWatches();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visible, loadWatches, onClose]);

  const handlePickNativeFolder = async () => {
    if (!window.knowriaDesktop?.selectStorageFolder) return;
    try {
      const result = await window.knowriaDesktop.selectStorageFolder();
      if (!result.canceled && result.path) {
        setFolderPathInput(result.path);
      }
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '打开系统目录选择器失败');
    }
  };

  const handleAddWatch = async () => {
    const cleanPath = folderPathInput.trim();
    if (!cleanPath || submitting) return;
    setSubmitting(true);
    try {
      const created = await api.createFolderWatch(knowledgeBase.id, {
        folderPath: cleanPath,
        recursive,
        syncDeletes,
      });
      const nextList = [created, ...watches];
      setWatches(nextList);
      onWatchesChanged?.(nextList);
      setFolderPathInput('');
      notifySuccess('已绑定目录，正在后台扫描现有文件');
      window.setTimeout(() => {
        void loadWatches();
        onSynced?.();
      }, 1800);
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '绑定目录失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSyncNow = async (binding: FolderWatchBinding) => {
    setBusyId(binding.id);
    try {
      const summary = await api.syncFolderWatchNow(binding.id);
      const nextList = watches.map((item) => (item.id === binding.id ? summary.binding : item));
      setWatches(nextList);
      onWatchesChanged?.(nextList);
      const changes = summary.addedCount + summary.updatedCount + summary.deletedCount;
      if (changes > 0) {
        notifySuccess(
          `同步已入队：新增 ${summary.addedCount}、更新 ${summary.updatedCount}${summary.deletedCount > 0 ? `、移除 ${summary.deletedCount}` : ''}`,
        );
        onSynced?.();
      } else {
        notifyInfo('目录已是最新状态，没有发现文件变化');
      }
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '手动同步失败');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleEnabled = async (binding: FolderWatchBinding) => {
    setBusyId(binding.id);
    try {
      const updated = await api.updateFolderWatch(binding.id, { enabled: !binding.enabled });
      const nextList = watches.map((item) => (item.id === binding.id ? updated : item));
      setWatches(nextList);
      onWatchesChanged?.(nextList);
      notifySuccess(updated.enabled ? '已恢复目录监听' : '已暂停目录监听');
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '切换监听状态失败');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleSyncDeletes = async (binding: FolderWatchBinding, nextValue: boolean) => {
    setBusyId(binding.id);
    try {
      const updated = await api.updateFolderWatch(binding.id, { syncDeletes: nextValue });
      const nextList = watches.map((item) => (item.id === binding.id ? updated : item));
      setWatches(nextList);
      onWatchesChanged?.(nextList);
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '更新同步删除选项失败');
    } finally {
      setBusyId(null);
    }
  };

  const handleRemoveWatch = async (binding: FolderWatchBinding) => {
    const confirmed = await confirmAction({
      title: '解除目录同步？',
      description: `将停止监听「${binding.folderPath}」。已经导入知识库的资料会被保留，不会被删除。`,
      confirmText: '解除绑定',
      danger: true,
    });
    if (!confirmed) return;
    setBusyId(binding.id);
    try {
      await api.deleteFolderWatch(binding.id);
      const nextList = watches.filter((item) => item.id !== binding.id);
      setWatches(nextList);
      onWatchesChanged?.(nextList);
      notifySuccess('已解除目录绑定');
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '解除绑定失败');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className={cn(
        'fixed inset-0 z-[70] transition-opacity',
        visible ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0',
      )}
      aria-hidden={!visible}
    >
      <button
        type="button"
        tabIndex={visible ? 0 : -1}
        aria-label="关闭本地目录同步"
        onClick={onClose}
        className="absolute inset-0 bg-black/20"
      />
      <aside
        className={cn(
          'absolute inset-y-0 right-0 flex w-full max-w-[520px] flex-col border-l border-line bg-canvas shadow-2xl transition-transform duration-200',
          visible ? 'translate-x-0' : 'translate-x-full',
        )}
      >
        <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div className="flex min-w-0 items-center gap-2">
            <FolderSync size={17} className="shrink-0 text-brand-fg" />
            <div className="min-w-0">
              <h2 className="truncate text-body-lg font-semibold text-ink">本地目录同步</h2>
              <p className="mt-0.5 truncate text-label text-muted">{knowledgeBase.name}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-hover hover:text-ink"
          >
            <X size={16} />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
        <p className="text-body-sm leading-relaxed text-secondary">
          将电脑上的文件夹绑定到「{knowledgeBase.name}」。目录内新增或修改的文档会自动增量入库，保留原有子目录层级，并自动跳过隐藏文件和临时锁文件。
        </p>

        {canWrite && (
          <section className="space-y-3 rounded-2xl border border-line bg-surface p-4">
            <div className="text-body-sm font-medium text-ink">添加本地目录</div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={folderPathInput}
                onChange={(event) => setFolderPathInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    void handleAddWatch();
                  }
                }}
                placeholder={isDesktopPickerAvailable ? '点击右侧选择文件夹，或粘贴绝对路径' : '输入本机绝对路径，如 /Users/name/Documents/研究资料'}
                className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-canvas px-3 text-body-sm text-ink placeholder:text-muted outline-none transition-colors focus:border-brand"
              />
              {isDesktopPickerAvailable && (
                <button
                  type="button"
                  onClick={() => void handlePickNativeFolder()}
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-line bg-canvas px-3 text-body-sm text-ink transition-colors hover:bg-hover"
                >
                  <FolderOpen size={14} className="text-secondary" />
                  <span>选择</span>
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-4 text-label text-secondary">
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <Switch
                    size="small"
                    value={recursive}
                    onChange={(value) => setRecursive(Boolean(value))}
                    label={['', '']}
                  />
                  <span>包含子目录</span>
                </label>
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <Switch
                    size="small"
                    value={syncDeletes}
                    onChange={(value) => setSyncDeletes(Boolean(value))}
                    label={['', '']}
                  />
                  <span>本地删除时同步移除</span>
                </label>
              </div>

              <button
                type="button"
                disabled={!folderPathInput.trim() || submitting}
                onClick={() => void handleAddWatch()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-brand px-3.5 text-body-sm font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {submitting && <Loader2 size={13} className="animate-spin" />}
                <span>开始监听</span>
              </button>
            </div>
          </section>
        )}

        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-body-sm font-medium text-ink">已绑定目录（{watches.length}）</span>
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadWatches()}
              className="inline-flex items-center gap-1 text-label text-secondary transition-colors hover:text-ink disabled:opacity-50"
            >
              <RefreshCw size={12} className={cn(loading && 'animate-spin')} />
              <span>刷新状态</span>
            </button>
          </div>

          {loading && watches.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-10 text-body-sm text-muted">
              <Loader2 size={15} className="animate-spin" />
              <span>读取中…</span>
            </div>
          ) : watches.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line px-4 py-9 text-center text-body-sm text-muted">
              当前知识库还没有绑定本地目录。绑定后无需再手动上传文件。
            </div>
          ) : (
            <div className="space-y-2.5">
              {watches.map((binding) => {
                const meta = statusMeta(binding);
                const isBusy = busyId === binding.id;
                return (
                  <div
                    key={binding.id}
                    className="rounded-2xl border border-line bg-surface p-3.5 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div
                          className="truncate font-mono text-body-sm font-medium text-ink"
                          title={binding.folderPath}
                        >
                          {binding.folderPath}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-caption text-muted">
                          <span className="inline-flex items-center gap-1.5 font-medium text-secondary">
                            <span className={cn('h-1.5 w-1.5 rounded-full', meta.dotClass)} />
                            {meta.label}
                          </span>
                          <span>·</span>
                          <span className="tabular-nums">已跟踪 {binding.trackedFileCount} 个文件</span>
                          <span>·</span>
                          <span>{binding.recursive ? '含子目录' : '仅顶层'}</span>
                        </div>
                        <div className="mt-1 text-caption text-muted">
                          最近同步：{formatSyncTime(binding.lastSyncedAt)}
                        </div>
                        {binding.lastError && (
                          <div className="mt-2 rounded-lg bg-danger/8 px-2.5 py-1.5 text-caption text-danger">
                            {binding.lastError}
                          </div>
                        )}
                      </div>

                      {canWrite && (
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleSyncNow(binding)}
                            title="立即增量扫描"
                            aria-label="立即增量扫描"
                            className="flex h-7 w-7 items-center justify-center rounded-md text-secondary transition-colors hover:bg-hover hover:text-ink disabled:opacity-45"
                          >
                            <RefreshCw size={13.5} className={cn(isBusy && 'animate-spin')} />
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleToggleEnabled(binding)}
                            title={binding.enabled ? '暂停监听' : '恢复监听'}
                            aria-label={binding.enabled ? '暂停监听' : '恢复监听'}
                            className="flex h-7 w-7 items-center justify-center rounded-md text-secondary transition-colors hover:bg-hover hover:text-ink disabled:opacity-45"
                          >
                            {binding.enabled ? <Pause size={13.5} /> : <Play size={13.5} />}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleRemoveWatch(binding)}
                            title="解除绑定"
                            aria-label="解除绑定"
                            className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-danger disabled:opacity-45"
                          >
                            <Trash2 size={13.5} />
                          </button>
                        </div>
                      )}
                    </div>

                    {canWrite && (
                      <div className="mt-3 flex items-center justify-between border-t border-line/60 pt-2.5 text-caption text-secondary">
                        <span>本地删除文件时同步移出知识库</span>
                        <Switch
                          size="small"
                          value={binding.syncDeletes}
                          disabled={isBusy}
                          onChange={(value) => void handleToggleSyncDeletes(binding, Boolean(value))}
                          label={['', '']}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
        </div>
      </aside>
    </div>
  );
}
