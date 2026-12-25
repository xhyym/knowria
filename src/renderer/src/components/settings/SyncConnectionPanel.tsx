import { CheckCircle2, Cloud, Loader2, RefreshCw, ShieldAlert, UploadCloud, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Switch } from 'tdesign-react';
import type { WorkspaceRole } from '../../types/workspace';
import {
  inspectSyncConnection,
  isWorkspaceSyncInProgress,
  normalizeSyncRemoteBaseUrl,
  readSyncClientSettings,
  saveSyncClientSettings,
  synchronizeWorkspaceWithRemote,
  trustCurrentRemoteSyncDevice,
  type SyncClientProgress,
  type SyncClientResult,
  type SyncConnectionStatus,
} from '../../lib/sync-client';
import { cn } from '../../lib/cn';
import { notifyError, notifySuccess } from '../../lib/notify';

interface SyncConnectionPanelProps {
  workspaceId: string;
  workspaceRole: WorkspaceRole;
}

function getDeviceStatusLabel(status: SyncConnectionStatus['localDeviceStatus']): string {
  if (status === 'trusted') return '已信任';
  if (status === 'revoked') return '已撤销';
  if (status === 'pending') return '待确认';
  return '未登记';
}

function formatSyncResult(result: SyncClientResult): string {
  const details = [
    `上传 ${result.uploadedChanges} 条变更`,
    `拉取 ${result.downloadedChanges} 条变更`,
    `传输 ${result.uploadedDocuments + result.downloadedDocuments} 个文件`,
  ];
  if (result.conflicts > 0) details.push(`${result.conflicts} 条内容待手动合并`);
  if (result.morePending) details.push('还有部分变更待下次同步');
  return `同步完成：${details.join('，')}`;
}

export function SyncConnectionPanel({ workspaceId, workspaceRole }: SyncConnectionPanelProps) {
  const initialSettings = readSyncClientSettings();
  const [draftBaseUrl, setDraftBaseUrl] = useState(initialSettings.remoteBaseUrl);
  const [savedBaseUrl, setSavedBaseUrl] = useState(initialSettings.remoteBaseUrl);
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(initialSettings.autoSyncEnabled);
  const [connection, setConnection] = useState<SyncConnectionStatus | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isTrusting, setIsTrusting] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [feedbackIsError, setFeedbackIsError] = useState(false);
  const [progress, setProgress] = useState<SyncClientProgress | null>(null);
  const [editingAddress, setEditingAddress] = useState(!initialSettings.remoteBaseUrl);
  const abortControllerRef = useRef<AbortController | null>(null);
  const connectionRequestRef = useRef(0);
  const canWrite = workspaceRole !== 'viewer';

  const refreshConnection = useCallback(async (): Promise<void> => {
    const requestId = ++connectionRequestRef.current;
    if (!savedBaseUrl) {
      setConnection(null);
      setIsChecking(false);
      return;
    }
    setIsChecking(true);
    try {
      const status = await inspectSyncConnection(savedBaseUrl, workspaceId);
      if (requestId === connectionRequestRef.current) setConnection(status);
    } catch (error) {
      if (requestId === connectionRequestRef.current) {
        setConnection(null);
        setFeedbackIsError(true);
        setFeedback(error instanceof Error ? error.message : '检查云端连接失败');
      }
    } finally {
      if (requestId === connectionRequestRef.current) setIsChecking(false);
    }
  }, [savedBaseUrl, workspaceId]);

  useEffect(() => {
    void refreshConnection();
    return () => { connectionRequestRef.current += 1; };
  }, [refreshConnection]);

  useEffect(() => () => abortControllerRef.current?.abort(), [workspaceId]);

  const saveRemoteAddress = async (): Promise<void> => {
    setIsSaving(true);
    setFeedback(null);
    setFeedbackIsError(false);
    try {
      const normalizedBaseUrl = draftBaseUrl.trim() ? normalizeSyncRemoteBaseUrl(draftBaseUrl) : '';
      const saved = saveSyncClientSettings({ remoteBaseUrl: normalizedBaseUrl, autoSyncEnabled: autoSyncEnabled && Boolean(normalizedBaseUrl) });
      setDraftBaseUrl(saved.remoteBaseUrl);
      setSavedBaseUrl(saved.remoteBaseUrl);
      setAutoSyncEnabled(saved.autoSyncEnabled);
      setEditingAddress(!saved.remoteBaseUrl);
      notifySuccess(saved.remoteBaseUrl ? '云端地址已保存' : '已清除云端地址');
    } catch (error) {
      setFeedbackIsError(true);
      setFeedback(error instanceof Error ? error.message : '保存云端地址失败');
    } finally {
      setIsSaving(false);
    }
  };

  const changeAutoSync = (enabled: boolean): void => {
    try {
      const saved = saveSyncClientSettings({ remoteBaseUrl: savedBaseUrl, autoSyncEnabled: enabled });
      setAutoSyncEnabled(saved.autoSyncEnabled);
      notifySuccess(saved.autoSyncEnabled ? '已开启自动同步' : '已关闭自动同步');
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '更新自动同步设置失败');
    }
  };

  const trustRemoteDevice = async (): Promise<void> => {
    if (!savedBaseUrl) return;
    setIsTrusting(true);
    setFeedback(null);
    try {
      await trustCurrentRemoteSyncDevice(savedBaseUrl, workspaceId);
      await refreshConnection();
      notifySuccess('本机已获得云端信任，可以开始同步');
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '确认云端信任失败');
    } finally {
      setIsTrusting(false);
    }
  };

  const startSync = async (): Promise<void> => {
    if (!savedBaseUrl || !canWrite || isSyncing) return;
    if (isWorkspaceSyncInProgress(savedBaseUrl, workspaceId)) {
      setFeedbackIsError(false);
      setFeedback('当前已有同步任务正在运行，请等它完成后再试。');
      return;
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsSyncing(true);
    setProgress({ phase: 'connecting', message: '正在连接云端…' });
    setFeedback(null);
    setFeedbackIsError(false);
    try {
      const result = await synchronizeWorkspaceWithRemote({
        remoteBaseUrl: savedBaseUrl,
        workspaceId,
        workspaceRole,
        signal: controller.signal,
        onProgress: setProgress,
      });
      await refreshConnection();
      if (result.conflicts > 0) {
        setFeedback(formatSyncResult(result));
      } else {
        notifySuccess(formatSyncResult(result));
      }
    } catch (error) {
      const isCancelled = error instanceof DOMException && error.name === 'AbortError';
      if (isCancelled) {
        setFeedbackIsError(false);
        setFeedback('已取消本次同步，已经上传到云端的文件不会受影响。');
      } else {
        const msg = error instanceof Error ? error.message : '同步失败，请检查云端地址与网络';
        setFeedbackIsError(true);
        setFeedback(msg);
        notifyError(msg);
      }
    } finally {
      abortControllerRef.current = null;
      setProgress(null);
      setIsSyncing(false);
    }
  };

  const remoteDeviceTrusted = connection?.remoteDeviceStatus === 'trusted';
  const localDeviceTrusted = connection?.localDeviceStatus === 'trusted';
  const bothTrusted = Boolean(localDeviceTrusted && remoteDeviceTrusted);
  const canInitializeRemoteTrust = connection?.remoteDeviceStatus === 'pending' && connection.remoteTrustedDeviceCount === 0;

  return (
    <section className="rounded-2xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-body-lg font-semibold text-ink">云端同步</h2>
            {savedBaseUrl && (
              <span className={cn(
                'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-caption font-medium',
                isSyncing ? 'bg-brand-soft text-brand-fg' : bothTrusted ? 'bg-success-soft text-success' : 'bg-subtle text-muted',
              )}>
                {isSyncing ? '正在同步' : bothTrusted ? <><CheckCircle2 size={11} /> 已就绪</> : '未就绪'}
              </span>
            )}
          </div>
          <p className="mt-1 text-body-sm text-muted">把你自己的另一台 Knowria 设为云端，双向同步当前空间的知识库、笔记、对话和文件原件。</p>
        </div>
        {savedBaseUrl && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label="刷新云端状态"
              title="刷新连接状态"
              disabled={isChecking || isSyncing}
              onClick={() => void refreshConnection()}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-ink disabled:opacity-50"
            >
              <RefreshCw size={14} className={isChecking ? 'animate-spin' : undefined} />
            </button>
            {!editingAddress && (
              <button type="button" onClick={() => setEditingAddress(true)} className="mc-btn mc-btn-secondary mc-btn-sm">
                更换地址
              </button>
            )}
          </div>
        )}
      </div>

      {editingAddress || !savedBaseUrl ? (
        <div className="mt-4 space-y-2.5">
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              value={draftBaseUrl}
              onChange={event => setDraftBaseUrl(event.target.value)}
              maxLength={500}
              inputMode="url"
              autoComplete="url"
              placeholder="输入另一台 Knowria 的地址，例如 https://knowria.example.com"
              aria-label="云端 Knowria 地址"
              className="h-9 min-w-0 flex-1 rounded-[10px] border border-line bg-canvas px-3 font-mono text-[13px] text-ink outline-none transition-colors placeholder:font-sans placeholder:text-muted focus:border-brand"
            />
            <button type="button" disabled={isSaving || isSyncing} onClick={() => void saveRemoteAddress()} className="mc-btn mc-btn-secondary shrink-0">
              {isSaving ? <Loader2 size={14} className="animate-spin" /> : null}
              <span>{savedBaseUrl ? '保存并检查' : '保存地址'}</span>
            </button>
          </div>
          <p className="text-caption leading-5 text-muted">
            地址只保存在这台设备上。首次连接后需要在双方设备确认信任才能开始同步。
          </p>
          <details className="text-caption text-muted">
            <summary className="cursor-pointer select-none hover:text-secondary">自建服务部署说明</summary>
            <p className="mt-1.5 rounded-lg bg-subtle/50 px-3 py-2 leading-relaxed">
              自建两台服务对接时，两端需使用同一套 OIDC 登录体系与相同的工作区 ID；云端实例的环境变量 <code className="font-mono">KNOWRIA_ALLOWED_ORIGINS</code> 需包含当前页面的访问来源（不要指向公共或不可信的服务器，同步会携带你的登录凭证）。
            </p>
          </details>
        </div>
      ) : (
        <div className="mt-4 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-canvas px-3.5 py-3">
            <div className="flex min-w-0 items-center gap-2.5 text-body-sm">
              <Cloud size={15} className="shrink-0 text-muted" />
              <span className="max-w-[340px] truncate font-mono text-[12.5px] text-secondary" title={savedBaseUrl}>{savedBaseUrl}</span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption">
              <span className={cn('inline-flex items-center gap-1', localDeviceTrusted ? 'text-success' : 'text-muted')}>
                {localDeviceTrusted ? <CheckCircle2 size={12} /> : <ShieldAlert size={12} />}
                本机{connection ? getDeviceStatusLabel(connection.localDeviceStatus) : isChecking ? '检查中' : '未知'}
              </span>
              <span className={cn('inline-flex items-center gap-1', remoteDeviceTrusted ? 'text-success' : 'text-muted')}>
                {remoteDeviceTrusted ? <CheckCircle2 size={12} /> : <ShieldAlert size={12} />}
                云端{connection ? getDeviceStatusLabel(connection.remoteDeviceStatus) : isChecking ? '检查中' : '未连接'}
              </span>
            </div>
          </div>

          {canInitializeRemoteTrust && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-brand-soft/40 px-3.5 py-2.5 text-body-sm text-secondary">
              <span>这是第一台连接这台云端的设备，确认后本机即可与它同步。</span>
              <button type="button" disabled={isTrusting || isChecking} onClick={() => void trustRemoteDevice()} className="mc-btn mc-btn-primary mc-btn-sm">
                {isTrusting ? <Loader2 size={13} className="animate-spin" /> : null}
                <span>允许本机同步</span>
              </button>
            </div>
          )}
          {savedBaseUrl && connection?.remoteDeviceStatus === 'pending' && connection.remoteTrustedDeviceCount > 0 && (
            <p className="rounded-lg bg-subtle/60 px-3 py-2 text-caption text-secondary">
              云端已经有其他受信任的设备了，请到那台已信任的设备上打开「同步设备」确认这台机器后再刷新状态。
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3.5">
            <div className="flex items-center gap-2.5 text-body-sm text-secondary">
              <Switch
                size="small"
                value={autoSyncEnabled}
                disabled={!canWrite || !bothTrusted || isSyncing || isChecking}
                onChange={(value) => changeAutoSync(Boolean(value))}
                label={['', '']}
                aria-label="自动同步"
              />
              <span>自动同步<span className="ml-1.5 text-caption text-muted">（应用打开期间每分钟检查）</span></span>
            </div>
            <div className="flex items-center gap-2">
              {isSyncing && (
                <button type="button" onClick={() => abortControllerRef.current?.abort()} className="mc-btn mc-btn-secondary mc-btn-sm">
                  <X size={13} />
                  <span>取消</span>
                </button>
              )}
              <button
                type="button"
                disabled={!canWrite || !bothTrusted || isSyncing || isChecking}
                onClick={() => void startSync()}
                className="mc-btn mc-btn-primary mc-btn-sm"
              >
                {isSyncing ? <Loader2 size={13} className="animate-spin" /> : <UploadCloud size={13} />}
                <span>{isSyncing ? '正在同步…' : '立即同步'}</span>
              </button>
            </div>
          </div>

          {!canWrite && <p className="text-caption text-muted">当前空间为只读权限，只能查看同步状态，不能执行同步。</p>}
          {progress && (
            <p role="status" className="flex items-center gap-2 text-body-sm text-brand-fg">
              <Loader2 size={13} className="animate-spin" />
              {progress.message}
            </p>
          )}
        </div>
      )}

      {feedback && (
        <p role="status" className={cn('mt-3 rounded-xl px-3 py-2 text-body-sm leading-relaxed', feedbackIsError ? 'bg-danger-soft text-danger' : 'bg-subtle text-secondary')}>
          {feedback}
        </p>
      )}
    </section>
  );
}
