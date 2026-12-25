import { useRef, useState } from 'react';
import {
  ArchiveRestore,
  CheckCircle2,
  CloudUpload,
  Download,
  FileArchive,
  HardDriveDownload,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import type { BackupManifest, CloudBackupFile, RestoreMode, RestoreSummary } from '../../../../shared/workspace-backup';
import type { StorageProviderConfig } from '../../../../shared/contracts';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import { notifyError, notifySuccess } from '../../lib/notify';
import { confirmAction } from '../ui/ConfirmDialogHost';
import { ModelSelect } from '../ui/ModelSelect';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 100 || idx === 0 ? Math.round(val) : val.toFixed(1)} ${units[idx]}`;
}

function formatTime(value?: string): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d);
}

interface WorkspaceBackupPanelProps {
  providers: StorageProviderConfig[];
  onRestored: (summary: RestoreSummary) => Promise<void>;
}

export function WorkspaceBackupPanel({ providers, onRestored }: WorkspaceBackupPanelProps) {
  const [downloading, setDownloading] = useState(false);
  const [cloudProviderId, setCloudProviderId] = useState<string>(() => providers.find(p => !p.isDefault)?.id || providers[0]?.id || '');
  const [backingUpCloud, setBackingUpCloud] = useState(false);

  // 本地恢复状态
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [localFile, setLocalFile] = useState<File | null>(null);
  const [localManifest, setLocalManifest] = useState<BackupManifest | null>(null);
  const [localWarnings, setLocalWarnings] = useState<string[]>([]);
  const [inspectingLocal, setInspectingLocal] = useState(false);
  const [restoreMode, setRestoreMode] = useState<RestoreMode>('into_new_workspace');
  const [restoring, setRestoring] = useState(false);

  // 云存储备份恢复状态
  const [cloudFiles, setCloudFiles] = useState<CloudBackupFile[] | null>(null);
  const [loadingCloudFiles, setLoadingCloudFiles] = useState(false);
  const [selectedCloudKey, setSelectedCloudKey] = useState<string | null>(null);
  const [cloudManifest, setCloudManifest] = useState<BackupManifest | null>(null);
  const [cloudRestoreMode, setCloudRestoreMode] = useState<RestoreMode>('into_new_workspace');
  const [restoringCloud, setRestoringCloud] = useState(false);

  const handleDownloadLocal = async () => {
    if (downloading) return;
    setDownloading(true);
    try {
      const { blob, filename } = await api.downloadWorkspaceBackupBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      notifySuccess(`备份包已下载（${formatBytes(blob.size)}），请妥善保存这个 .zip 文件`);
    } catch (e) {
      notifyError(e instanceof Error ? e.message : '下载备份包失败');
    } finally {
      setDownloading(false);
    }
  };

  const handleBackupToCloud = async () => {
    if (!cloudProviderId || backingUpCloud) return;
    setBackingUpCloud(true);
    try {
      const res = await api.backupWorkspaceToCloud(cloudProviderId);
      notifySuccess(`全量备份已上传到云存储（${formatBytes(res.sizeBytes)}）`);
      if (cloudFiles !== null) void refreshCloudList();
    } catch (e) {
      notifyError(e instanceof Error ? e.message : '备份到云存储失败');
    } finally {
      setBackingUpCloud(false);
    }
  };

  const refreshCloudList = async () => {
    if (!cloudProviderId || loadingCloudFiles) return;
    setLoadingCloudFiles(true);
    try {
      const res = await api.listCloudBackups(cloudProviderId, { silent: true });
      setCloudFiles(res.files);
      if (res.files.length === 0) notifySuccess('这个存储位置下还没有全量备份包');
    } catch (e) {
      notifyError(e instanceof Error ? e.message : '读取云端备份列表失败');
    } finally {
      setLoadingCloudFiles(false);
    }
  };

  const handlePickLocalFile = async (file: File | undefined) => {
    if (!file) return;
    setLocalFile(file);
    setLocalManifest(null);
    setLocalWarnings([]);
    setInspectingLocal(true);
    try {
      const res = await api.inspectLocalBackupFile(file);
      setLocalManifest(res.manifest);
      setLocalWarnings(res.validation.warnings || []);
    } catch (e) {
      setLocalFile(null);
      notifyError(e instanceof Error ? e.message : '这不是有效的 Knowria 备份包');
    } finally {
      setInspectingLocal(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const executeLocalRestore = async () => {
    if (!localFile || !localManifest || restoring) return;
    const targetDesc = restoreMode === 'into_new_workspace'
      ? `会为你新建一个空间「${localManifest.workspaceName}（恢复…）」，不会改动你现在工作区里的任何数据。`
      : '会合并到当前工作区：知识库、笔记和资料都会以新条目写入，不会删除或覆盖你现有的内容。';
    const ok = await confirmAction({
      title: `从备份包恢复 ${localManifest.counts.knowledgeBases} 个知识库、${localManifest.counts.notes} 篇笔记？`,
      description: `${targetDesc}恢复的资料会自动建立全文索引，可随时补建语义向量。`,
      confirmText: '确认开始恢复',
      danger: false,
    });
    if (!ok) return;

    setRestoring(true);
    try {
      const summary = await api.restoreLocalBackupFile(localFile, restoreMode);
      await onRestored(summary);
      setLocalFile(null);
      setLocalManifest(null);
      if (summary.warnings.length === 0) {
        notifySuccess(`恢复完成：已恢复 ${summary.restored.knowledgeBases} 个知识库、${summary.restored.documents} 篇资料、${summary.restored.notes} 篇笔记`);
      } else {
        notifySuccess(`恢复完成（部分条目提示：${summary.warnings[0]}）`);
      }
    } catch (e) {
      notifyError(e instanceof Error ? e.message : '恢复备份失败');
    } finally {
      setRestoring(false);
    }
  };

  const selectCloudBackup = async (key: string) => {
    setSelectedCloudKey(key);
    setCloudManifest(null);
    try {
      const res = await api.inspectCloudBackup(cloudProviderId, key);
      setCloudManifest(res.manifest);
    } catch (e) {
      setSelectedCloudKey(null);
      notifyError(e instanceof Error ? e.message : '读取备份清单失败');
    }
  };

  const executeCloudRestore = async () => {
    if (!selectedCloudKey || !cloudManifest || restoringCloud) return;
    const ok = await confirmAction({
      title: `从云端备份恢复「${cloudManifest.workspaceName}」？`,
      description: cloudRestoreMode === 'into_new_workspace'
        ? `会为你新建一个独立空间「${cloudManifest.workspaceName}（恢复…）」，不影响现有任何资料。`
        : '会合并到当前工作区（全部以新条目写入，不覆盖现有资料）。',
      confirmText: '确认恢复',
      danger: false,
    });
    if (!ok) return;
    setRestoringCloud(true);
    try {
      const summary = await api.restoreCloudBackup(cloudProviderId, selectedCloudKey, cloudRestoreMode);
      await onRestored(summary);
      setSelectedCloudKey(null);
      setCloudManifest(null);
      notifySuccess(`恢复完成：${summary.restored.knowledgeBases} 个知识库、${summary.restored.documents} 篇资料、${summary.restored.notes} 篇笔记`);
    } catch (e) {
      notifyError(e instanceof Error ? e.message : '从云端恢复失败');
    } finally {
      setRestoringCloud(false);
    }
  };

  const enabledProviders = providers.filter(p => p.enabled);
  const providerOptions = enabledProviders.map(p => ({ value: p.id, label: p.isDefault ? `${p.name}（默认存储）` : p.name }));

  return (
    <section className="rounded-2xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand-fg">
            <ShieldCheck size={20} />
          </span>
          <div>
            <h2 className="text-body-lg font-semibold text-ink">全量备份与恢复</h2>
            <p className="mt-1 text-body-sm leading-relaxed text-muted">
              把整个工作空间的知识库（含原始文件和索引文本）、笔记和对话打包成单个 <code className="font-mono text-[12px]">.zip</code> 备份包。换电脑、重装前留一份在手，随时能完整恢复。
            </p>
          </div>
        </div>
      </div>

      {/* 双卡片：本地备份 vs 云存储备份 */}
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col justify-between rounded-2xl border border-line bg-canvas p-4">
          <div>
            <div className="flex items-center gap-2 text-body font-semibold text-ink">
              <HardDriveDownload size={16} className="text-brand-fg" />
              下载到电脑本地
            </div>
            <p className="mt-1.5 text-caption leading-relaxed text-muted">
              生成一个完整备份 zip 保存到你指定的地方（如移动硬盘、U 盘或自己的网盘），离线最安心。
            </p>
          </div>
          <button type="button" disabled={downloading} onClick={() => void handleDownloadLocal()} className="mc-btn mc-btn-primary mt-3.5 w-full sm:w-auto self-start">
            {downloading ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
            <span>{downloading ? '正在打包资料与原件…' : '下载全量备份包（.zip）'}</span>
          </button>
        </div>

        <div className="flex flex-col justify-between rounded-2xl border border-line bg-canvas p-4">
          <div>
            <div className="flex items-center gap-2 text-body font-semibold text-ink">
              <CloudUpload size={16} className="text-brand-fg" />
              备份到已连接的云存储
            </div>
            <p className="mt-1.5 text-caption leading-relaxed text-muted">
              直接上传到你在上方配置好的对象存储（如 OSS / R2）的 <code className="font-mono">knowria-backups/</code> 文件夹。
            </p>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <div className="min-w-[160px] flex-1">
              <ModelSelect value={cloudProviderId} options={providerOptions} onChange={(v) => { setCloudProviderId(v); setCloudFiles(null); setSelectedCloudKey(null); setCloudManifest(null); }} placeholder="选择存储位置" ariaLabel="备份目标存储" />
            </div>
            <button type="button" disabled={!cloudProviderId || backingUpCloud} onClick={() => void handleBackupToCloud()} className="mc-btn mc-btn-secondary">
              {backingUpCloud ? <Loader2 size={14} className="animate-spin" /> : <CloudUpload size={14} />}
              <span>{backingUpCloud ? '上传中…' : '立即备份'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* 恢复区 */}
      <div className="mt-5 border-t border-line pt-4">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-body font-semibold text-ink">
            <ArchiveRestore size={16} className="text-brand-fg" />
            从备份包恢复
          </h3>
          <span className="text-caption text-muted">恢复默认新建独立空间，绝不覆盖现有数据</span>
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {/* 本地文件恢复 */}
          <div className="rounded-xl border border-line bg-canvas p-4">
            <input
              ref={fileInputRef}
              type="file"
              accept=".zip,application/zip"
              className="hidden"
              onChange={(e) => void handlePickLocalFile(e.target.files?.[0])}
            />
            {!localManifest ? (
              <div className="text-center">
                <FileArchive size={28} className="mx-auto text-muted" />
                <p className="mt-2 text-body-sm font-medium text-ink">选择电脑上的备份 .zip 文件</p>
                <p className="mt-1 text-caption text-muted">支持本机下载或云存储下载回来的备份包</p>
                <button type="button" disabled={inspectingLocal} onClick={() => fileInputRef.current?.click()} className="mc-btn mc-btn-secondary mc-btn-sm mt-3">
                  {inspectingLocal ? <Loader2 size={12} className="animate-spin" /> : <Upload size={12} />}
                  <span>{inspectingLocal ? '正在检查备份包…' : '选择备份文件'}</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between rounded-lg bg-success-soft px-3 py-2 text-body-sm text-success">
                  <span className="flex items-center gap-1.5"><CheckCircle2 size={14} /> 备份包校验通过</span>
                  <span className="text-caption">{formatTime(localManifest.createdAt)}</span>
                </div>
                <div className="text-body-sm text-ink">
                  备份空间：<strong>{localManifest.workspaceName}</strong>
                </div>
                <div className="text-caption text-muted">
                  {localManifest.counts.knowledgeBases} 个知识库 · {localManifest.counts.documents} 篇资料（{localManifest.counts.binaryFiles} 个原件）· {localManifest.counts.notes} 篇笔记 · {localManifest.counts.threads} 段对话
                </div>
                {localWarnings.map((w, i) => <p key={i} className="text-caption text-warning">{w}</p>)}
                <ModeSelector value={restoreMode} onChange={setRestoreMode} />
                <div className="flex items-center justify-between pt-1">
                  <button type="button" onClick={() => { setLocalFile(null); setLocalManifest(null); }} disabled={restoring} className="text-caption text-muted hover:text-ink">重新选择</button>
                  <button type="button" disabled={restoring} onClick={() => void executeLocalRestore()} className="mc-btn mc-btn-primary mc-btn-sm">
                    {restoring ? <Loader2 size={12} className="animate-spin" /> : <ArchiveRestore size={12} />}
                    <span>{restoring ? '正在恢复…' : '开始恢复'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 云端备份列表恢复 */}
          <div className="rounded-xl border border-line bg-canvas p-4">
            <div className="flex items-center justify-between">
              <span className="text-body-sm font-medium text-ink">从云存储的备份列表恢复</span>
              <button type="button" disabled={loadingCloudFiles || !cloudProviderId} onClick={() => void refreshCloudList()} className="mc-btn mc-btn-secondary mc-btn-sm">
                <RefreshCw size={12} className={cn(loadingCloudFiles && 'animate-spin')} />
                <span>{loadingCloudFiles ? '读取中…' : cloudFiles === null ? '查看云端备份' : '刷新'}</span>
              </button>
            </div>

            {cloudFiles === null && !cloudManifest && (
              <div className="mt-3 rounded-lg bg-subtle/50 px-3 py-5 text-center">
                <p className="text-caption leading-relaxed text-muted">点右上角「查看云端备份」列出 <code className="font-mono">knowria-backups/</code> 下的备份包，选中预览后再恢复。</p>
              </div>
            )}

            {cloudFiles !== null && (
              <div className="mt-2.5 space-y-1.5">
                {cloudFiles.length === 0 ? (
                  <p className="rounded-lg bg-subtle/60 px-3 py-4 text-center text-caption text-muted">这个存储下还没有备份包。可先点上方「立即备份」上传一份。</p>
                ) : (
                  <div className="max-h-36 space-y-1 overflow-y-auto">
                    {cloudFiles.slice(0, 20).map(f => (
                      <button
                        key={f.key}
                        type="button"
                        onClick={() => void selectCloudBackup(f.key)}
                        className={cn(
                          'flex w-full items-center justify-between rounded-lg border px-2.5 py-2 text-left transition-colors',
                          selectedCloudKey === f.key ? 'border-brand/40 bg-brand-soft/30' : 'border-line hover:bg-hover',
                        )}
                      >
                        <span className="max-w-[210px] truncate text-caption font-medium text-ink" title={f.key}>{f.key.split('/').pop()}</span>
                        <span className="shrink-0 text-[11px] text-muted">{formatBytes(f.sizeBytes)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {cloudManifest && selectedCloudKey && (
              <div className="mt-3 space-y-2.5 border-t border-line pt-3">
                <div className="text-caption text-secondary">
                  备份含 <strong className="text-ink">{cloudManifest.counts.knowledgeBases}</strong> 库 / <strong className="text-ink">{cloudManifest.counts.documents}</strong> 资料 / <strong className="text-ink">{cloudManifest.counts.notes}</strong> 笔记 / <strong className="text-ink">{cloudManifest.counts.threads}</strong> 对话（{formatTime(cloudManifest.createdAt)}）
                </div>
                <ModeSelector value={cloudRestoreMode} onChange={setCloudRestoreMode} />
                <div className="flex justify-end">
                  <button type="button" disabled={restoringCloud} onClick={() => void executeCloudRestore()} className="mc-btn mc-btn-primary mc-btn-sm">
                    {restoringCloud ? <Loader2 size={12} className="animate-spin" /> : <ArchiveRestore size={12} />}
                    <span>{restoringCloud ? '正在从云端恢复…' : '恢复此备份'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

function ModeSelector({ value, onChange }: { value: RestoreMode; onChange: (v: RestoreMode) => void }) {
  return (
    <div className="space-y-1.5 rounded-lg bg-subtle/50 p-2.5 text-caption">
      <label className="flex cursor-pointer items-start gap-2">
        <input type="radio" checked={value === 'into_new_workspace'} onChange={() => onChange('into_new_workspace')} style={{ accentColor: 'var(--brand-primary)' }} className="mt-0.5" />
        <span><strong className="text-ink">恢复为新空间（推荐）</strong>：新建独立空间存放，现有空间完全不动</span>
      </label>
      <label className="flex cursor-pointer items-start gap-2">
        <input type="radio" checked={value === 'merge_current_workspace'} onChange={() => onChange('merge_current_workspace')} style={{ accentColor: 'var(--brand-primary)' }} className="mt-0.5" />
        <span><strong className="text-ink">合并到当前空间</strong>：以新条目合并写入，不覆盖已有资料</span>
      </label>
    </div>
  );
}
