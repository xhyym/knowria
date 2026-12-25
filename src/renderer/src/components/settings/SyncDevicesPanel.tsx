import { ChevronDown, Loader2, Monitor, RefreshCw, Smartphone } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { confirmAction } from '../ui/ConfirmDialogHost';
import { api, getCurrentSyncDeviceId, resetCurrentSyncDeviceId } from '../../lib/api';
import { cn } from '../../lib/cn';
import { notifyError, notifySuccess } from '../../lib/notify';
import type { SyncDeviceRecord } from '../../types/workspace';

function formatDeviceTime(value: string | undefined): string {
  if (!value) return '—';
  const timestamp = new Date(value);
  if (Number.isNaN(timestamp.getTime())) return '—';
  return new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(timestamp);
}

/** 已登记的同步设备（默认折叠，保持设置页干净）。 */
export function SyncDevicesPanel({ workspaceId, syncEnabled = false }: { workspaceId?: string; syncEnabled?: boolean }) {
  const [devices, setDevices] = useState<SyncDeviceRecord[]>([]);
  const [currentDeviceId, setCurrentDeviceId] = useState(getCurrentSyncDeviceId());
  const [busyDeviceId, setBusyDeviceId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const hasTrustedDevice = devices.some((device) => device.status === 'trusted');
  const currentDeviceIsTrusted = devices.some((device) => device.id === currentDeviceId && device.status === 'trusted');
  // 未配置云端同步地址时，同步设备信任机制尚未启用，不展示「待确认」黄标或自动展开提醒
  const pendingCount = syncEnabled ? devices.filter(d => d.status === 'pending').length : 0;

  const refreshDevices = useCallback(async () => {
    setDevices(await api.listSyncDevices(workspaceId));
    setCurrentDeviceId(getCurrentSyncDeviceId());
  }, [workspaceId]);

  useEffect(() => {
    void refreshDevices().catch((error: unknown) => {
      notifyError(error instanceof Error ? error.message : '读取同步设备失败');
    });
  }, [refreshDevices]);

  useEffect(() => {
    if (pendingCount > 0) setOpen(true);
  }, [pendingCount]);

  const trustDevice = async (deviceId: string) => {
    setBusyDeviceId(deviceId);
    try {
      await api.trustSyncDevice(deviceId);
      await refreshDevices();
      notifySuccess('已允许该设备同步');
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '允许设备同步失败');
    } finally {
      setBusyDeviceId(null);
    }
  };

  const revokeDevice = async (device: SyncDeviceRecord) => {
    const confirmed = await confirmAction({
      title: device.id === currentDeviceId ? '关闭本机同步？' : `撤销「${device.name}」的同步权限？`,
      description: device.id === currentDeviceId
        ? '本机上的资料会保留，但不再和其他设备同步。'
        : '这台设备上已有的文件会保留，之后无法再从空间拉取或上传更新。',
      confirmText: device.id === currentDeviceId ? '关闭同步' : '撤销权限',
      danger: false,
    });
    if (!confirmed) return;
    setBusyDeviceId(device.id);
    try {
      await api.revokeSyncDevice(device.id);
      await refreshDevices();
      notifySuccess('已撤销该设备的同步权限');
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '撤销同步权限失败');
    } finally {
      setBusyDeviceId(null);
    }
  };

  const reregisterCurrentDevice = async () => {
    setBusyDeviceId(currentDeviceId);
    resetCurrentSyncDeviceId();
    try {
      await refreshDevices();
      notifySuccess('已重新登记本机，确认后即可同步');
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '重新登记本机失败');
    } finally {
      setBusyDeviceId(null);
    }
  };

  return (
    <section className="rounded-2xl border border-line bg-surface">
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left"
      >
        <div>
          <div className="flex items-center gap-2">
            <span className="text-body-lg font-semibold text-ink">同步设备</span>
            {pendingCount > 0 && (
              <span className="rounded-full bg-warning-soft px-2 py-0.5 text-caption font-medium text-warning">{pendingCount} 台待确认</span>
            )}
          </div>
          <p className="mt-0.5 text-body-sm text-muted">
            {syncEnabled ? '管理允许和这台空间同步的电脑与浏览器。' : '配置上方云端同步地址后，这里会列出参与同步的设备。'}
          </p>
        </div>
        <ChevronDown size={16} className={cn('text-muted transition-transform', open && 'rotate-180')} />
      </button>

      {open && (
        <div className="border-t border-line px-5 pt-3 pb-4">
          <div className="mb-2.5 flex items-center justify-between gap-3">
            <span className="text-caption text-muted">同一浏览器或桌面客户端算一台设备。新加入的设备需由已信任的设备允许后才能同步。</span>
            <button
              type="button"
              aria-label="刷新同步设备"
              title="刷新"
              disabled={busyDeviceId !== null}
              onClick={() => void refreshDevices().catch((error: unknown) => notifyError(error instanceof Error ? error.message : '刷新同步设备失败'))}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-ink disabled:opacity-50"
            >
              <RefreshCw size={13} />
            </button>
          </div>

          <div className="divide-y divide-line rounded-xl border border-line">
            {devices.map((device) => {
              const isCurrentDevice = device.id === currentDeviceId;
              const isBusy = busyDeviceId === device.id;
              const statusBadge = device.status === 'trusted'
                ? { label: '已信任', className: 'bg-success-soft text-success' }
                : device.status === 'pending'
                  ? { label: '待确认', className: 'bg-warning-soft text-warning' }
                  : { label: '已撤销', className: 'bg-subtle text-muted' };
              return (
                <div key={`${device.id}:${device.createdAt}`} className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    {/Desktop|Web|Mac|Windows|PC|电脑|桌面/iu.test(device.name) ? <Monitor size={16} className="shrink-0 text-muted" /> : <Smartphone size={16} className="shrink-0 text-muted" />}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-body-sm font-medium text-ink">
                        <span className="max-w-[240px] truncate">{device.name}</span>
                        {isCurrentDevice && <span className="rounded bg-subtle px-1.5 py-0.5 text-caption font-normal text-muted">本机</span>}
                        <span className={cn('rounded-full px-2 py-0.5 text-caption font-medium', !syncEnabled && device.status === 'pending' ? 'bg-subtle text-muted' : statusBadge.className)}>
                          {!syncEnabled && device.status === 'pending' ? '未参与同步' : statusBadge.label}
                        </span>
                      </div>
                      <p className="mt-0.5 text-caption text-muted">最近连接 {formatDeviceTime(device.lastSeenAt)}</p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {syncEnabled && device.status === 'pending' && (
                      <button type="button" disabled={isBusy || (hasTrustedDevice && !currentDeviceIsTrusted)} onClick={() => void trustDevice(device.id)} className="mc-btn mc-btn-primary mc-btn-sm">
                        {isBusy ? <Loader2 size={12} className="animate-spin" /> : null}
                        <span>允许同步</span>
                      </button>
                    )}
                    {device.status !== 'revoked' && (
                      <button type="button" disabled={isBusy} onClick={() => void revokeDevice(device)} className="mc-btn mc-btn-secondary mc-btn-sm">
                        撤销权限
                      </button>
                    )}
                    {isCurrentDevice && device.status === 'revoked' && (
                      <button type="button" disabled={isBusy} onClick={() => void reregisterCurrentDevice()} className="mc-btn mc-btn-secondary mc-btn-sm">
                        重新登记本机
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {devices.length === 0 && (
              <p className="px-3.5 py-5 text-center text-body-sm text-muted">
                还没有设备登记同步。在上方填写云端地址保存后，本机会自动登记在这里。
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
