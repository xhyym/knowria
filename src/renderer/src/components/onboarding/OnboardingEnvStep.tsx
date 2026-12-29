import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Code2, FileText, FolderOpen, HardDrive, KeyRound, Loader2, MinusCircle, RefreshCw, ShieldCheck } from 'lucide-react';
import type { OnboardingEnvironmentSnapshot } from '../../../../shared/contracts';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';

interface OnboardingEnvStepProps {
  onStorageWarning: (hasWarning: boolean) => void;
}

export function OnboardingEnvStep({ onStorageWarning }: OnboardingEnvStepProps) {
  const [snapshot, setSnapshot] = useState<OnboardingEnvironmentSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getOnboardingEnvironment({ silent: true });
      setSnapshot(data);
      onStorageWarning(!data.storage.writable);
    } catch (err) {
      setError(err instanceof Error ? err.message : '环境检测失败，请稍后重试');
    } finally {
      setLoading(false);
    }
  }, [onStorageWarning]);

  useEffect(() => { void load(); }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-body-sm text-muted">以下检查均在你的电脑上本地完成，不会向外部发送任何信息。</p>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="mc-btn mc-btn-secondary mc-btn-sm"
        >
          <RefreshCw size={13} className={cn(loading && 'animate-spin')} />
          <span>重新检测</span>
        </button>
      </div>

      {loading && !snapshot ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-line bg-surface py-14 text-body-sm text-muted">
          <Loader2 size={18} className="animate-spin text-brand-fg" />
          <span>正在检查本机运行环境…</span>
        </div>
      ) : error ? (
        <div className="flex items-center justify-between rounded-2xl border border-danger/30 bg-danger-soft/40 p-4">
          <p className="text-body-sm text-danger">{error}</p>
          <button type="button" onClick={() => void load()} className="mc-btn mc-btn-secondary mc-btn-sm">重试</button>
        </div>
      ) : snapshot ? (
        <div className="overflow-hidden rounded-2xl border border-line bg-surface divide-y divide-line">
          {/* 1. 本地存储 */}
          <div className="flex items-start gap-3.5 p-4">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-subtle text-secondary">
              <HardDrive size={17} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-body font-medium text-ink">本地文件存储</span>
                <StatusBadge ok={snapshot.storage.writable} label={snapshot.storage.writable ? '读写正常' : '不可写'} />
              </div>
              <p className="mt-1 break-all font-mono text-[12px] text-secondary">{snapshot.storage.pathOrBucket}</p>
              <p className="mt-1 text-caption text-muted">
                {snapshot.storage.message}
                {snapshot.storage.fileCount !== undefined ? ` · 已存 ${snapshot.storage.fileCount} 个文件` : ''}
                {!snapshot.storage.writable ? ' · 请在下一步「数据位置」中更换目录' : ''}
              </p>
            </div>
          </div>

          {/* 2. 密钥安全保护 */}
          <div className="flex items-start gap-3.5 p-4">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-subtle text-secondary">
              <KeyRound size={17} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-body font-medium text-ink">密钥安全保护</span>
                <StatusBadge ok label={snapshot.credential.label} />
              </div>
              <p className="mt-1 text-body-sm text-muted">{snapshot.credential.detail}</p>
            </div>
          </div>

          {/* 3. 代码沙箱 */}
          <div className="flex items-start gap-3.5 p-4">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-subtle text-secondary">
              <ShieldCheck size={17} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-body font-medium text-ink">代码执行沙箱</span>
                <StatusBadge ok={snapshot.sandbox.osSandboxAvailable} warn={!snapshot.sandbox.osSandboxAvailable} label={snapshot.sandbox.label} />
              </div>
              <p className="mt-1 text-body-sm text-muted">{snapshot.sandbox.detail}</p>
            </div>
          </div>

          {/* 4. Python（可选） */}
          <div className="flex items-start gap-3.5 p-4">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-subtle text-secondary">
              <Code2 size={17} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-body font-medium text-ink">Python 脚本扩展</span>
                {snapshot.sandbox.pythonAvailable ? (
                  <StatusBadge ok label={`Python ${snapshot.sandbox.pythonVersion || ''} 可用`} />
                ) : (
                  <StatusBadge optional label="未安装 · 可跳过" />
                )}
              </div>
              <p className="mt-1 text-body-sm text-muted">
                {snapshot.sandbox.pythonAvailable ? '沙箱可运行 JavaScript 和 Python 两种脚本' : '未安装也不影响使用 · 内置 JavaScript 沙箱与全部 Office 功能照常可用'}
              </p>
            </div>
          </div>

          {/* 5. FFmpeg（可选） */}
          <div className="flex items-start gap-3.5 p-4">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-subtle text-secondary">
              <FolderOpen size={17} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-body font-medium text-ink">视频解析支持（FFmpeg）</span>
                {snapshot.ffmpeg.available ? <StatusBadge ok label="已就绪" /> : <StatusBadge optional label="未安装 · 可选" />}
              </div>
              <p className="mt-1 text-body-sm text-muted">{snapshot.ffmpeg.detail}</p>
            </div>
          </div>

          {/* 6. LibreOffice（可选） */}
          <div className="flex items-start gap-3.5 p-4">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-subtle text-secondary">
              <FileText size={17} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-body font-medium text-ink">Office 排版增强（LibreOffice）</span>
                {snapshot.libreOffice.available ? <StatusBadge ok label="已安装" /> : <StatusBadge optional label="未安装 · 无需安装" />}
              </div>
              <p className="mt-1 text-body-sm text-muted">{snapshot.libreOffice.detail}</p>
            </div>
          </div>
        </div>
      ) : null}

      <div className="flex items-start gap-2.5 rounded-xl bg-brand-soft/45 px-4 py-3 text-body-sm text-secondary">
        <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-brand-fg" />
        <p className="leading-relaxed">只有存储可写、密钥加密和对话模型是顺畅使用的必要条件；标有「可选」的项目缺任何一个都不影响核心功能，之后随时可以补装。</p>
      </div>
    </div>
  );
}

function StatusBadge({ ok = false, warn = false, optional = false, label }: { ok?: boolean; warn?: boolean; optional?: boolean; label: string }) {
  if (optional) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-subtle px-2 py-0.5 text-caption text-muted">
        <MinusCircle size={11} />
        <span>{label}</span>
      </span>
    );
  }
  if (ok) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-success-soft px-2 py-0.5 text-caption font-medium text-success">
        <CheckCircle2 size={12} />
        <span>{label}</span>
      </span>
    );
  }
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-caption font-medium', warn ? 'bg-warning-soft text-warning' : 'bg-danger-soft text-danger')}>
      <AlertTriangle size={12} />
      <span>{label}</span>
    </span>
  );
}
