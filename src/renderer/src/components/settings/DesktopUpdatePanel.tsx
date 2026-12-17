import { Check, Download, Loader2, RefreshCw, RotateCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { DesktopUpdateState } from '../../../../shared/contracts';

function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '0 MB';
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

export function DesktopUpdatePanel() {
  const [state, setState] = useState<DesktopUpdateState | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const desktop = window.knowriaDesktop;

  useEffect(() => {
    if (!desktop?.getUpdateState || !desktop.onUpdateState) return;
    let isMounted = true;
    const unsubscribe = desktop.onUpdateState(nextState => {
      if (isMounted) setState(nextState);
    });
    void desktop.getUpdateState().then(nextState => {
      if (isMounted) setState(nextState);
    }).catch((error: unknown) => {
      if (isMounted) setFeedback(error instanceof Error ? error.message : '读取更新状态失败');
    });
    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, [desktop]);

  if (!desktop) return null;

  const runUpdateAction = async (action: 'checkForUpdates' | 'downloadUpdate' | 'installUpdate') => {
    const execute = desktop[action];
    if (!execute) return;
    setBusy(true);
    setFeedback(null);
    try {
      await execute();
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : '更新操作失败');
    } finally {
      setBusy(false);
    }
  };

  const status = state?.status ?? 'idle';
  const isWorking = busy || status === 'checking' || status === 'downloading';
  const button = status === 'available'
    ? { label: '下载更新', action: 'downloadUpdate' as const, icon: Download }
    : status === 'downloaded'
      ? { label: '重启并安装', action: 'installUpdate' as const, icon: RotateCw }
      : { label: '检查更新', action: 'checkForUpdates' as const, icon: RefreshCw };
  const canRunAction = status !== 'unsupported' && status !== 'checking' && status !== 'downloading';

  return (
    <section className="space-y-3 rounded-xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-[14px] font-medium text-ink">桌面应用更新</h2>
          <p className="mt-0.5 text-[12px] text-muted">
            当前版本 {state?.currentVersion ?? desktop.version}
            {state?.version ? ` · 可用版本 ${state.version}` : ''}
          </p>
        </div>
        {canRunAction && (
          <button
            type="button"
            disabled={isWorking}
            onClick={() => void runUpdateAction(button.action)}
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-accent px-3 text-[12px] font-medium text-accent-fg transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {isWorking ? <Loader2 size={13} className="animate-spin" /> : <button.icon size={13} />}
            <span>{button.label}</span>
          </button>
        )}
      </div>

      <p role="status" className="text-[12px] text-secondary">
        {feedback ?? state?.message ?? '正在读取更新状态'}
      </p>

      {status === 'downloading' && state?.percent !== undefined && (
        <div className="space-y-1.5" aria-label="更新下载进度">
          <progress value={Math.max(0, Math.min(100, state.percent))} max={100} className="h-1.5 w-full overflow-hidden rounded-full accent-accent" />
          <p className="text-[11px] text-muted">
            {state.percent.toFixed(0)}% · {formatBytes(state.transferredBytes ?? 0)} / {formatBytes(state.totalBytes ?? 0)}
          </p>
        </div>
      )}

      {status === 'downloaded' && (
        <div className="flex items-center gap-1.5 text-[11px] text-secondary">
          <Check size={13} />
          <span>安装前会关闭并重新打开 Knowria</span>
        </div>
      )}
    </section>
  );
}
