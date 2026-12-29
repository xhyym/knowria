import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, CheckCircle2, ChevronDown, FilePlus2, FolderOpen, HardDrive, Loader2, Plus, Upload } from 'lucide-react';
import type { KnowledgeBase } from '../../../../shared/contracts';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import { ModelSelect } from '../ui/ModelSelect';

interface OnboardingStorageStepProps {
  canManageInstance: boolean;
  knowledgeBases: KnowledgeBase[];
  onKnowledgeBasesChanged: () => Promise<void>;
}

export function OnboardingStorageStep({ canManageInstance, knowledgeBases, onKnowledgeBasesChanged }: OnboardingStorageStepProps) {
  // 存储目录
  const [storageLabel, setStorageLabel] = useState('正在读取存储位置…');
  const [storagePath, setStoragePath] = useState('');
  const [fileCount, setFileCount] = useState<number | undefined>();
  const [changeOpen, setChangeOpen] = useState(false);
  const [newPath, setNewPath] = useState('');
  const [savingStorage, setSavingStorage] = useState(false);
  const [storageMsg, setStorageMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // 知识库
  const [kbList, setKbList] = useState<KnowledgeBase[]>(knowledgeBases);
  const [newKbName, setNewKbName] = useState('');
  const [creatingKb, setCreatingKb] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [uploadKbId, setUploadKbId] = useState(knowledgeBases[0]?.id || '');
  const [uploads, setUploads] = useState<Array<{ name: string; status: 'uploading' | 'done' | 'error'; note?: string }>>([]);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => { setKbList(knowledgeBases); }, [knowledgeBases]);
  useEffect(() => {
    if (!uploadKbId && kbList[0]) setUploadKbId(kbList[0].id);
  }, [kbList, uploadKbId]);

  const loadStorage = useCallback(async () => {
    try {
      const snap = await api.getOnboardingEnvironment({ silent: true });
      setStorageLabel(snap.storage.providerName);
      setStoragePath(snap.storage.pathOrBucket);
      setFileCount(snap.storage.fileCount);
    } catch { /* ignore */ }
  }, []);

  useEffect(() => { void loadStorage(); }, [loadStorage]);

  const handlePickFolder = async () => {
    if (!window.knowriaDesktop?.selectStorageFolder) return;
    try {
      const res = await window.knowriaDesktop.selectStorageFolder();
      if (!res.canceled && res.path) setNewPath(res.path);
    } catch { /* ignore */ }
  };

  const handleSaveNewStorage = async () => {
    const clean = newPath.trim();
    if (!clean) { setStorageMsg({ ok: false, text: '请填写或选择文件夹路径' }); return; }
    setSavingStorage(true);
    setStorageMsg(null);
    try {
      const name = `本机文件夹-${new Date().toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })}`;
      const saved = await api.createStorageProvider({
        id: `local-${Date.now().toString(36)}`,
        name,
        kind: 'local',
        enabled: true,
        isDefault: false,
        rootPath: clean,
      });
      const health = await api.checkStorageProvider(saved.id);
      if (!health.available) {
        setStorageMsg({ ok: false, text: `目录不可用：${health.message}` });
        return;
      }
      await api.setDefaultStorageProvider(saved.id);
      setStorageMsg({ ok: true, text: '已切换新文件存储位置（原有文件保留在旧位置不受影响）' });
      setChangeOpen(false);
      await loadStorage();
    } catch (err) {
      setStorageMsg({ ok: false, text: err instanceof Error ? err.message : '设置存储目录失败' });
    } finally {
      setSavingStorage(false);
    }
  };

  const handleCreateKb = async () => {
    const name = newKbName.trim();
    if (!name || creatingKb) return;
    setCreatingKb(true);
    try {
      const kb = await api.createKnowledgeBase({ name, description: '' });
      setKbList(prev => [kb, ...prev]);
      setUploadKbId(kb.id);
      setNewKbName('');
      setCreateOpen(false);
      await onKnowledgeBasesChanged();
    } catch (err) {
      setStorageMsg({ ok: false, text: err instanceof Error ? err.message : '创建知识库失败' });
    } finally {
      setCreatingKb(false);
    }
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0 || !uploadKbId) return;
    setUploading(true);
    for (const file of Array.from(files).slice(0, 20)) {
      setUploads(prev => [{ name: file.name, status: 'uploading' }, ...prev]);
      try {
        await api.uploadDocument(uploadKbId, file);
        setUploads(prev => prev.map((u) => (u.name === file.name && u.status === 'uploading' ? { ...u, status: 'done' } : u)));
      } catch (err) {
        setUploads(prev => prev.map((u) => (u.name === file.name && u.status === 'uploading' ? { ...u, status: 'error', note: err instanceof Error ? err.message : '上传失败' } : u)));
      }
    }
    setUploading(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  return (
    <div className="space-y-5">
      {/* 存储位置 */}
      <div className="rounded-2xl border border-line bg-surface p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <HardDrive size={16} className="text-brand-fg" />
            <h3 className="text-body font-medium text-ink">文件存放位置</h3>
          </div>
          {canManageInstance && (
            <button type="button" onClick={() => { setChangeOpen(v => !v); setNewPath(storagePath); }} className="text-caption text-brand-fg hover:underline">
              {changeOpen ? '取消修改' : '更改目录…'}
            </button>
          )}
        </div>

        <div className="mt-3 flex items-start justify-between gap-3 rounded-xl bg-subtle/60 px-3.5 py-3">
          <div className="min-w-0 flex-1">
            <p className="text-body-sm font-medium text-ink">{storageLabel}{fileCount !== undefined ? ` · 已存 ${fileCount} 个文件` : ''}</p>
            <p className="mt-1 break-all font-mono text-[12px] text-muted">{storagePath}</p>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-success-soft px-2 py-0.5 text-caption font-medium text-success">
            <CheckCircle2 size={11} /> 默认位置
          </span>
        </div>

        {changeOpen && canManageInstance && (
          <div className="mt-3 space-y-2.5 rounded-xl border border-line bg-canvas p-3">
            <label className="block text-caption font-medium text-secondary">新的本机文件夹路径</label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={newPath}
                onChange={e => setNewPath(e.target.value)}
                placeholder="/Users/你/Documents/KnowriaFiles"
                className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-surface px-2.5 font-mono text-[12px] text-ink outline-none focus:border-brand/60"
              />
              {window.knowriaDesktop?.selectStorageFolder && (
                <button type="button" onClick={() => void handlePickFolder()} className="mc-btn mc-btn-secondary mc-btn-sm h-9 shrink-0">
                  <FolderOpen size={13} /> 选择
                </button>
              )}
              <button type="button" disabled={savingStorage} onClick={() => void handleSaveNewStorage()} className="mc-btn mc-btn-primary mc-btn-sm h-9 shrink-0">
                {savingStorage ? '检测中…' : '保存并切换'}
              </button>
            </div>
            <p className="text-caption text-muted">仅影响之后新存入的文件；原有文件保留在原目录，需要搬移可在「设置 → 文件存储」做存储迁移。</p>
          </div>
        )}

        {storageMsg && (
          <p className={cn('mt-2.5 text-caption', storageMsg.ok ? 'text-success' : 'text-danger')}>{storageMsg.text}</p>
        )}
        <p className="mt-2.5 text-caption text-muted">默认已为你准备好可写目录，无需修改也可以直接点击「下一步」。</p>
      </div>

      {/* 首个知识库 */}
      <div className="rounded-2xl border border-line bg-surface p-4 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FilePlus2 size={16} className="text-brand-fg" />
            <h3 className="text-body font-medium text-ink">你的知识库与第一批资料</h3>
          </div>
          <button
            type="button"
            onClick={() => setCreateOpen(v => !v)}
            className="flex items-center gap-1 text-caption text-brand-fg hover:underline"
          >
            {createOpen ? <ChevronDown size={12} /> : <Plus size={13} />}
            <span>{createOpen ? '收起' : '新建知识库'}</span>
          </button>
        </div>

        {createOpen && (
          <div className="flex items-center gap-2 rounded-xl bg-subtle/50 p-2.5">
            <input
              value={newKbName}
              onChange={e => setNewKbName(e.target.value)}
              placeholder="输入知识库名称，如「工作资料」"
              className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-surface px-2.5 text-body-sm text-ink outline-none focus:border-brand/60"
              onKeyDown={e => { if (e.key === 'Enter') void handleCreateKb(); }}
            />
            <button type="button" disabled={creatingKb || !newKbName.trim()} onClick={() => void handleCreateKb()} className="mc-btn mc-btn-primary mc-btn-sm shrink-0">
              {creatingKb ? '创建中…' : '创建'}
            </button>
          </div>
        )}

        {kbList.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {kbList.slice(0, 12).map(kb => (
              <span key={kb.id} className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-subtle/40 px-2.5 py-1 text-caption text-secondary">
                <span className="max-w-[180px] truncate">{kb.name}</span>
                {kb.documentCount !== undefined && <span className="text-muted">· {kb.documentCount}</span>}
              </span>
            ))}
          </div>
        ) : (
          <p className="text-body-sm text-muted">还没有知识库，可以先点右上角「新建知识库」创建一个。</p>
        )}

        <div className="rounded-xl border border-dashed border-line-strong bg-canvas/60 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-body-sm font-medium text-ink">导入第一批文件试试（可选）</p>
              <p className="mt-0.5 text-caption text-muted">支持 PDF、Word、Excel、PPT、Markdown、图片等，导入后后台自动解析</p>
            </div>
            <div className="flex items-center gap-2">
              {kbList.length > 0 && (
                <div className="w-36 shrink-0 [&_button]:h-8">
                  <ModelSelect
                    ariaLabel="导入目标知识库"
                    value={uploadKbId}
                    onChange={setUploadKbId}
                    options={kbList.map(kb => ({ value: kb.id, label: kb.name }))}
                  />
                </div>
              )}
              <button
                type="button"
                disabled={!uploadKbId || uploading}
                onClick={() => fileInputRef.current?.click()}
                className="mc-btn mc-btn-secondary mc-btn-sm h-8 shrink-0"
              >
                <Upload size={12} />
                <span>{uploading ? '上传中…' : '选择文件'}</span>
              </button>
            </div>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".pdf,.docx,.xlsx,.pptx,.txt,.md,.markdown,.csv,.json,.png,.jpg,.jpeg"
            className="hidden"
            onChange={e => void handleUploadFiles(e.target.files)}
          />

          {uploads.length > 0 && (
            <ul className="mt-3 space-y-1 border-t border-line pt-2.5">
              {uploads.slice(0, 8).map((u, idx) => (
                <li key={`${u.name}-${idx}`} className="flex items-center justify-between text-caption">
                  <span className="max-w-[260px] truncate text-secondary">{u.name}</span>
                  {u.status === 'uploading' ? (
                    <span className="inline-flex items-center gap-1 text-muted"><Loader2 size={11} className="animate-spin" /> 上传中</span>
                  ) : u.status === 'done' ? (
                    <span className="inline-flex items-center gap-1 text-success"><Check size={11} /> 已提交解析</span>
                  ) : (
                    <span className="max-w-[180px] truncate text-danger" title={u.note}>{u.note || '失败'}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
