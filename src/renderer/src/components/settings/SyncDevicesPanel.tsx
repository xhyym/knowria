import { Loader2, Monitor, RefreshCw, ShieldAlert, ShieldCheck, Smartphone, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { confirmAction } from '../ui/ConfirmDialogHost';
import { api, getCurrentSyncDeviceId, resetCurrentSyncDeviceId } from '../../lib/api';
import type { SyncDeviceRecord } from '../../types/workspace';

function formatDeviceTime(value: string | undefined): string {
  if (!value) return '尚未确认游标';
  const timestamp = new Date(value);
  if (Number.isNaN(timestamp.getTime())) return '时间信息无效';
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(timestamp);
}

/** 展示当前账号的同步设备信任状态，并提供明确的确认、撤销和重新登记入口。 */
export function SyncDevicesPanel({ workspaceId }: { workspaceId?: string }) {
  const [devices, setDevices] = useState<SyncDeviceRecord[]>([]);
  const [currentDeviceId, setCurrentDeviceId] = useState(getCurrentSyncDeviceId());
  const [busyDeviceId, setBusyDeviceId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const hasTrustedDevice = devices.some((device) => device.status === 'trusted');
  const currentDeviceIsTrusted = devices.some((device) => device.id === currentDeviceId && device.status === 'trusted');

  const refreshDevices = useCallback(async () => {
    setDevices(await api.listSyncDevices(workspaceId));
    setCurrentDeviceId(getCurrentSyncDeviceId());
  }, [workspaceId]);

  useEffect(() => {
    void refreshDevices().catch((error: unknown) => {
      setFeedback(error instanceof Error ? error.message : '读取同步设备失败');
    });
  }, [refreshDevices]);

  const trustDevice = async (deviceId: string) => {
    setBusyDeviceId(deviceId);
    setFeedback(null);
    try {
      await api.trustSyncDevice(deviceId);
      await refreshDevices();
      setFeedback('设备已获信任，可以使用同步接口');
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : '确认同步设备失败');
    } finally {
      setBusyDeviceId(null);
    }
  };

  const revokeDevice = async (device: SyncDeviceRecord) => {
    const confirmed = await confirmAction({
      title: device.id === currentDeviceId ? '撤销本机同步权限？' : `撤销设备「${device.name}」？`,
      description: device.id === currentDeviceId
        ? '撤销后本机将无法继续同步，但仍可正常使用本地资料。'
        : `撤销「${device.name}」后，该设备将无法继续同步此工作区。`,
      confirmText: '确认撤销',
      danger: true,
    });
    if (!confirmed) return;
    setBusyDeviceId(device.id);
    setFeedback(null);
    try {
      await api.revokeSyncDevice(device.id);
      await refreshDevices();
      setFeedback('设备同步权限已撤销');
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : '撤销同步设备失败');
    } finally {
      setBusyDeviceId(null);
    }
  };

  const reregisterCurrentDevice = async () => {
    setBusyDeviceId(currentDeviceId);
    setFeedback(null);
    resetCurrentSyncDeviceId();
    try {
      await refreshDevices();
      setFeedback('新设备已登记为待确认状态，请确认后再使用同步功能');
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : '重新登记本机失败');
    } finally {
      setBusyDeviceId(null);
    }
  };

  return (
    <section className="space-y-3.5 rounded-xl border border-line bg-surface p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-body font-medium text-ink">同步设备</h2>
          <p className="mt-1 text-label leading-5 text-muted">
            首台设备完成初始化信任后，新增设备需由已信任设备确认。撤销会立即阻断同步接口访问，本机资料不受影响。
          </p>
        </div>
        <button
          type="button"
          aria-label="刷新同步设备"
          disabled={busyDeviceId !== null}
          onClick={() => void refreshDevices().catch((error: unknown) => setFeedback(error instanceof Error ? error.message : '刷新同步设备失败'))}
          className="rounded-md p-2 text-secondary hover:bg-hover disabled:opacity-50"
        >
          <RefreshCw size={14} />
        </button>
      </div>

      {feedback && <div role="status" className="rounded-lg bg-subtle px-3 py-2 text-label text-secondary">{feedback}</div>}

      <div className="divide-y divide-line rounded-lg border border-line">
        {devices.map((device) => {
          const isCurrentDevice = device.id === currentDeviceId;
          const isBusy = busyDeviceId === device.id;
          const status = device.status === 'trusted'
            ? { label: '已信任', className: 'bg-accent/10 text-accent', icon: <ShieldCheck size={12} /> }
            : device.status === 'pending'
              ? { label: '待确认', className: 'bg-subtle text-secondary', icon: <ShieldAlert size={12} /> }
              : { label: '已撤销', className: 'bg-subtle text-muted', icon: <ShieldAlert size={12} /> };
          return (
            <div key={`${device.id}:${device.createdAt}`} className="flex flex-wrap items-center justify-between gap-3 px-3 py-3">
              <div className="flex min-w-0 items-start gap-2.5">
                {device.name.includes('桌面') ? <Monitor size={16} className="mt-0.5 shrink-0 text-secondary" /> : <Smartphone size={16} className="mt-0.5 shrink-0 text-secondary" />}
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-body-sm font-medium text-ink">
                    <span className="max-w-[240px] truncate">{device.name}</span>
                    {isCurrentDevice && <span className="rounded-full bg-subtle px-2 py-0.5 text-micro text-secondary">本机</span>}
                    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-micro ${status.className}`}>
                      {status.icon}{status.label}
                    </span>
                  </div>
                  <p className="mt-1 text-caption text-muted">最近连接 {formatDeviceTime(device.lastSeenAt)}</p>
                  {device.status === 'trusted' && <p className="mt-0.5 text-caption text-muted">最近确认游标 {formatDeviceTime(device.lastAcknowledgedAt)}</p>}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {device.status === 'pending' && (
                  <button type="button" disabled={isBusy || (hasTrustedDevice && !currentDeviceIsTrusted)} onClick={() => void trustDevice(device.id)} className="rounded-md bg-accent px-2.5 py-1.5 text-caption font-medium text-accent-fg disabled:opacity-50">
                    {isBusy ? <Loader2 size={12} className="animate-spin" /> : '信任设备'}
                  </button>
                )}
                {device.status !== 'revoked' && (
                  <button type="button" disabled={isBusy} aria-label={`撤销${device.name}`} onClick={() => void revokeDevice(device)} className="rounded-md p-1.5 text-secondary hover:bg-hover disabled:opacity-50">
                    {isBusy ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
                  </button>
                )}
                {isCurrentDevice && device.status === 'revoked' && (
                  <button type="button" disabled={isBusy} onClick={() => void reregisterCurrentDevice()} className="rounded-md border border-line-strong px-2.5 py-1.5 text-caption text-secondary hover:bg-hover disabled:opacity-50">
                    重新登记本机
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {devices.length === 0 && <p className="px-3 py-4 text-label text-muted">当前账号还没有登记同步设备。</p>}
      </div>
    </section>
  );
}
