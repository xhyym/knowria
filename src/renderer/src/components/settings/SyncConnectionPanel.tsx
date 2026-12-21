import { Cloud, Loader2, RefreshCw, ShieldAlert, ShieldCheck, UploadCloud, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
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
    `传输 ${result.uploadedDocuments + result.downloadedDocuments} 个原件`,
  ];
  if (result.conflicts > 0) details.push(`${result.conflicts} 条冲突待处理`);
  if (result.morePending) details.push('还有变更待同步');
  return `同步完成，${details.join('，')}`;
}

/** 配置当前工作区的云端地址，查看设备信任状态并启动双向同步。 */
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
  const [progress, setProgress] = useState<SyncClientProgress | null>(null);
  const [lastResult, setLastResult] = useState<SyncClientResult | null>(null);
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
    try {
      const normalizedBaseUrl = draftBaseUrl.trim() ? normalizeSyncRemoteBaseUrl(draftBaseUrl) : '';
      const saved = saveSyncClientSettings({ remoteBaseUrl: normalizedBaseUrl, autoSyncEnabled: autoSyncEnabled && Boolean(normalizedBaseUrl) });
      setDraftBaseUrl(saved.remoteBaseUrl);
      setSavedBaseUrl(saved.remoteBaseUrl);
      setAutoSyncEnabled(saved.autoSyncEnabled);
      setFeedback(saved.remoteBaseUrl ? '云端地址已保存在本机' : '云端地址已清除');
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : '保存云端地址失败');
    } finally {
      setIsSaving(false);
    }
  };

  const changeAutoSync = (enabled: boolean): void => {
    try {
      const saved = saveSyncClientSettings({ remoteBaseUrl: savedBaseUrl, autoSyncEnabled: enabled });
      setAutoSyncEnabled(saved.autoSyncEnabled);
      setFeedback(saved.autoSyncEnabled ? '已开启当前可写工作区的自动同步' : '已关闭自动同步');
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : '更新自动同步设置失败');
    }
  };

  const trustRemoteDevice = async (): Promise<void> => {
    if (!savedBaseUrl) return;
    setIsTrusting(true);
    setFeedback(null);
    try {
      await trustCurrentRemoteSyncDevice(savedBaseUrl, workspaceId);
      await refreshConnection();
      setFeedback('本机已获云端信任');
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : '信任云端设备失败');
    } finally {
      setIsTrusting(false);
    }
  };

  const startSync = async (): Promise<void> => {
    if (!savedBaseUrl || !canWrite || isSyncing) return;
    if (isWorkspaceSyncInProgress(savedBaseUrl, workspaceId)) {
      setFeedback('当前工作区已有自动同步任务正在运行，请等待完成后再手动同步');
      return;
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsSyncing(true);
    setProgress({ phase: 'connecting', message: '正在连接云端…' });
    setFeedback(null);
    setLastResult(null);
    try {
      const result = await synchronizeWorkspaceWithRemote({
        remoteBaseUrl: savedBaseUrl,
        workspaceId,
        workspaceRole,
        signal: controller.signal,
        onProgress: setProgress,
      });
      setLastResult(result);
      await refreshConnection();
      setFeedback(formatSyncResult(result));
    } catch (error) {
      const isCancelled = error instanceof DOMException && error.name === 'AbortError';
      setFeedback(isCancelled ? '已取消同步。已排入云端的导入任务会继续运行' : error instanceof Error ? error.message : '同步失败');
    } finally {
      abortControllerRef.current = null;
      setProgress(null);
      setIsSyncing(false);
    }
  };

  const remoteDeviceTrusted = connection?.remoteDeviceStatus === 'trusted';
  const localDeviceTrusted = connection?.localDeviceStatus === 'trusted';
  const canInitializeRemoteTrust = connection?.remoteDeviceStatus === 'pending' && connection.remoteTrustedDeviceCount === 0;

  return (
    <section className="space-y-4 rounded-xl border border-line bg-surface p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent"><Cloud size={17} /></span>
          <div>
            <h2 className="text-body font-medium text-ink">云端同步</h2>
            <p className="mt-1 text-label leading-5 text-muted">当前工作区双向同步知识库、笔记、对话和原始文件。检索切片与向量会在接收端重新生成。</p>
          </div>
        </div>
        {savedBaseUrl && (
          <button type="button" aria-label="刷新云端状态" title="刷新连接状态" disabled={isChecking || isSyncing} onClick={() => void refreshConnection()} className="rounded-md p-2 text-secondary hover:bg-hover disabled:opacity-50">
            <RefreshCw size={14} className={isChecking ? 'animate-spin' : undefined} />
          </button>
        )}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <label className="min-w-0 flex-1">
          <span className="mb-1.5 block text-caption text-secondary">云端 Knowria 地址</span>
          <input
            value={draftBaseUrl}
            onChange={event => setDraftBaseUrl(event.target.value)}
            maxLength={500}
            inputMode="url"
            autoComplete="url"
            placeholder="https://knowria.example.com"
            aria-label="云端 Knowria 地址"
            className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-label text-ink outline-none focus:border-ink/50"
          />
        </label>
        <button type="button" disabled={isSaving || isSyncing} onClick={() => void saveRemoteAddress()} className="mt-5 inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-canvas px-3 text-label font-medium text-secondary hover:bg-hover disabled:opacity-50">
          {isSaving ? <Loader2 size={13} className="animate-spin" /> : '保存地址'}
        </button>
      </div>

      <p className="text-caption leading-5 text-muted">
        地址和游标只保存在本机浏览器。同步会将当前 OIDC 访问令牌发送到此地址，请只连接你管理或信任的 Knowria 实例。两端需接受同一 OIDC 访问令牌、使用相同账号 ID 与工作区 ID，云端还需将当前页面来源加入 `KNOWRIA_ALLOWED_ORIGINS`。首次连接会在云端创建本机工作区，云端原有工作区会保留。
      </p>

      {savedBaseUrl && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-canvas px-3 py-2.5">
          <div className="space-y-1.5 text-caption">
            <div className="flex items-center gap-2 text-secondary">
              {localDeviceTrusted ? <ShieldCheck size={13} className="text-emerald-600" /> : <ShieldAlert size={13} className="text-amber-600" />}
              <span>本机设备 {connection ? getDeviceStatusLabel(connection.localDeviceStatus) : isChecking ? '正在检查' : '未知'}</span>
            </div>
            <div className="flex items-center gap-2 text-secondary">
              {remoteDeviceTrusted ? <ShieldCheck size={13} className="text-emerald-600" /> : <ShieldAlert size={13} className="text-amber-600" />}
              <span>云端设备 {connection ? getDeviceStatusLabel(connection.remoteDeviceStatus) : isChecking ? '正在检查' : '未连接'}</span>
            </div>
          </div>
          {canInitializeRemoteTrust && (
            <button type="button" disabled={isTrusting || isChecking} onClick={() => void trustRemoteDevice()} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-2.5 text-caption font-medium text-accent-fg disabled:opacity-50">
              {isTrusting ? <Loader2 size={12} className="animate-spin" /> : <ShieldCheck size={12} />}
              初始化云端信任
            </button>
          )}
        </div>
      )}

      {savedBaseUrl && connection?.remoteDeviceStatus === 'pending' && connection.remoteTrustedDeviceCount > 0 && (
        <p className="rounded-lg bg-subtle px-3 py-2 text-caption leading-5 text-secondary">请在一台已信任的云端设备上确认本机，然后刷新此状态。</p>
      )}
      {savedBaseUrl && (!localDeviceTrusted || !remoteDeviceTrusted) && connection && (
        <p className="rounded-lg bg-subtle px-3 py-2 text-caption leading-5 text-secondary">同步前需分别信任本机和云端设备。本机可在下方设备列表中确认。</p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
        <label className="flex items-center gap-2 text-caption text-secondary">
          <input
            type="checkbox"
            checked={autoSyncEnabled}
            disabled={!savedBaseUrl || !canWrite || !localDeviceTrusted || !remoteDeviceTrusted || isSyncing || isChecking}
            onChange={event => changeAutoSync(event.target.checked)}
            className="accent-ink"
          />
          自动同步（应用打开期间每分钟检查当前可写工作区）
        </label>
        <div className="flex items-center gap-2">
          {isSyncing && <button type="button" onClick={() => abortControllerRef.current?.abort()} className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-caption text-secondary hover:bg-hover"><X size={12} />取消</button>}
          <button
            type="button"
            disabled={!savedBaseUrl || !canWrite || !localDeviceTrusted || !remoteDeviceTrusted || isSyncing || isChecking}
            onClick={() => void startSync()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-caption font-medium text-accent-fg disabled:cursor-not-allowed disabled:opacity-45"
          >
            {isSyncing ? <Loader2 size={13} className="animate-spin" /> : <UploadCloud size={13} />}
            {isSyncing ? '正在同步' : '立即同步'}
          </button>
        </div>
      </div>

      {!canWrite && <p className="text-caption text-muted">只读成员可以查看设备状态，当前版本需要可写角色才能同步工作区内容。</p>}
      {progress && <p role="status" className="text-caption text-secondary">{progress.message}</p>}
      {feedback && <p role="status" className="rounded-lg bg-subtle px-3 py-2 text-caption leading-5 text-secondary">{feedback}</p>}
      {lastResult?.conflicts ? <p className="text-caption text-muted">可在工作区页面的同步冲突区域检查并解决冲突。</p> : null}
    </section>
  );
}
