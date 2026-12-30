import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Download, Eye, FolderPlus, Loader2, X } from 'lucide-react';
import type { ChatMessageArtifact, KnowledgeBase } from '../../../../shared/contracts';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import { notifyError, notifySuccess } from '../../lib/notify';
import { FileTypeIcon } from '../icons/FileTypeIcon';

export function formatArtifactSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

interface ChatArtifactCardProps {
  artifact: ChatMessageArtifact;
  knowledgeBases: KnowledgeBase[];
  onPreview?: (artifact: ChatMessageArtifact) => void;
  onSaved?: (artifactId: string, documentId: string) => void;
}

export function ChatArtifactCard({ artifact, knowledgeBases, onPreview, onSaved }: ChatArtifactCardProps) {
  const [downloading, setDownloading] = useState(false);
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [selectedKbId, setSelectedKbId] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [savedDocId, setSavedDocId] = useState<string | undefined>(artifact.savedDocumentId);
  const unmountedRef = useRef(false);
  const pollTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    unmountedRef.current = true;
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const handleDownload = async () => {
    if (downloading) return;
    setDownloading(true);
    try {
      const blob = await api.downloadPluginFile(artifact.id);
      triggerBlobDownload(blob, artifact.name);
      notifySuccess(`已开始下载《${artifact.name}》`);
    } catch (e) {
      notifyError(e instanceof Error ? e.message : '下载文件失败', e);
    } finally {
      setDownloading(false);
    }
  };

  const handleSaveToKb = async () => {
    if (!selectedKbId || saving) return;
    setSaving(true);
    try {
      const res = await api.savePluginFileToKb(artifact.id, selectedKbId);
      notifySuccess('已提交入库解析，正在存入知识库…');
      // 轮询任务完成拿 documentId
      const start = Date.now();
      const poll = async (): Promise<void> => {
        if (unmountedRef.current) return;
        try {
          const task = await api.getTask(res.taskId);
          if (unmountedRef.current) return;
          if (task.status === 'succeeded' && task.resultId) {
            const docId = task.resultId;
            await api.markPluginFileSaved(artifact.id, docId);
            if (unmountedRef.current) return;
            setSavedDocId(docId);
            onSaved?.(artifact.id, docId);
            notifySuccess(`《${artifact.name}》已存入知识库`);
            return;
          }
          if (task.status === 'failed') {
            notifyError(`存入知识库失败：${task.errorMessage || task.message || '解析失败'}`, undefined);
            return;
          }
          if (Date.now() - start < 120_000) {
            pollTimerRef.current = window.setTimeout(() => void poll(), 1500);
          }
        } catch {
          // 网络波动时安静重试一次
          if (!unmountedRef.current && Date.now() - start < 60_000) {
            pollTimerRef.current = window.setTimeout(() => void poll(), 3000);
          }
        }
      };
      void poll();
      setSaveDialogOpen(false);
    } catch (e) {
      notifyError(e instanceof Error ? e.message : '存入知识库失败', e);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="flex w-full max-w-[460px] items-center gap-3 rounded-xl border border-line bg-surface px-3.5 py-2.5 shadow-xs transition-colors hover:border-brand/35">
        <div className="shrink-0">
          <FileTypeIcon title={artifact.name} mimeType={artifact.mimeType} size={34} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-body-sm font-medium text-ink" title={artifact.name}>{artifact.name}</p>
          <p className="mt-0.5 text-caption text-muted">
            {formatArtifactSize(artifact.sizeBytes)}
            {savedDocId ? ' · 已存入知识库' : ''}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {onPreview && (
            <button
              type="button"
              title="预览文件"
              onClick={() => onPreview(artifact)}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-hover hover:text-ink"
            >
              <Eye size={15} />
            </button>
          )}
          <button
            type="button"
            title="下载到电脑"
            disabled={downloading}
            onClick={() => void handleDownload()}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-hover hover:text-ink disabled:opacity-50"
          >
            {downloading ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
          </button>
          {savedDocId ? (
            <span className="inline-flex h-8 items-center gap-1 rounded-lg bg-success-soft px-2 text-caption text-success" title="已存入知识库">
              <Check size={13} />
            </span>
          ) : (
            <button
              type="button"
              disabled={knowledgeBases.length === 0}
              onClick={() => {
                setSelectedKbId(knowledgeBases[0]?.id || '');
                setSaveDialogOpen(true);
              }}
              className={cn(
                'inline-flex h-8 items-center gap-1 rounded-lg px-2 text-caption transition-colors',
                'text-brand-fg hover:bg-brand-soft disabled:cursor-not-allowed disabled:opacity-50',
              )}
              title={knowledgeBases.length === 0 ? '请先创建一个知识库' : '把这份文件存入知识库，方便以后检索提问'}
            >
              <FolderPlus size={14} />
              <span className="hidden sm:inline">存知识库</span>
            </button>
          )}
        </div>
      </div>

      {saveDialogOpen && createPortal(
        <div
          className="fixed inset-0 z-[3200] flex items-center justify-center bg-black/30 p-4 backdrop-blur-[2px]"
          onClick={() => !saving && setSaveDialogOpen(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-line bg-elevated p-5 shadow-xl"
            onClick={e => e.stopPropagation()}
            role="dialog"
            aria-label="存入知识库"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-body-lg font-semibold text-ink">存入知识库</h3>
                <p className="mt-1 text-body-sm text-muted">选择一个知识库，入库后即可在对话中检索提问。</p>
              </div>
              <button type="button" onClick={() => setSaveDialogOpen(false)} className="rounded-lg p-1 text-muted hover:bg-hover hover:text-ink">
                <X size={16} />
              </button>
            </div>
            <p className="mt-3 truncate rounded-lg bg-subtle px-3 py-2 text-caption text-secondary">文件：{artifact.name}</p>
            <div className="mt-3 max-h-56 space-y-1 overflow-y-auto">
              {knowledgeBases.map(kb => (
                <button
                  key={kb.id}
                  type="button"
                  onClick={() => setSelectedKbId(kb.id)}
                  className={cn(
                    'flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-body-sm transition-colors',
                    selectedKbId === kb.id ? 'border-brand/40 bg-brand-soft text-brand-fg' : 'border-line text-ink hover:bg-hover',
                  )}
                >
                  <span className="truncate">{kb.name}</span>
                  {selectedKbId === kb.id && <Check size={14} />}
                </button>
              ))}
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setSaveDialogOpen(false)} disabled={saving} className="mc-btn mc-btn-secondary mc-btn-sm">取消</button>
              <button type="button" onClick={() => void handleSaveToKb()} disabled={!selectedKbId || saving} className="mc-btn mc-btn-primary mc-btn-sm">
                {saving ? <Loader2 size={13} className="animate-spin" /> : <FolderPlus size={13} />}
                <span>{saving ? '正在提交…' : '确认存入'}</span>
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
