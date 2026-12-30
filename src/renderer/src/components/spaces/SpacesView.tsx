import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  Clock,
  Download,
  FileText,
  FolderLock,
  FolderSync,
  Layers,
  Loader2,
  MessageSquare,
  Play,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { Dialog } from 'tdesign-react';
import type {
  AuthorizedLocalDirectory,
  AutomationRule,
  FolderWatchBinding,
  KnowledgeBase,
  McpServerRecord,
  SpaceAccentTone,
  SpacePlaybookTemplate,
  SpaceRecord,
} from '../../types/workspace';
import { api } from '../../lib/api';
import { confirmAction } from '../ui/ConfirmDialogHost';
import { notifyError, notifySuccess } from '../../lib/notify';
import { cn } from '../../lib/cn';

const TONE_DOT_CLASS: Record<SpaceAccentTone, string> = {
  blue: 'bg-brand',
  slate: 'bg-slate-500',
  emerald: 'bg-emerald-500',
  amber: 'bg-amber-500',
  rose: 'bg-rose-500',
};

const TONE_OPTIONS: Array<{ value: SpaceAccentTone; label: string }> = [
  { value: 'blue', label: '蓝' },
  { value: 'slate', label: '灰' },
  { value: 'emerald', label: '绿' },
  { value: 'amber', label: '琥珀' },
  { value: 'rose', label: '红' },
];

interface SpacesViewProps {
  knowledgeBases: KnowledgeBase[];
  mcpServers: McpServerRecord[];
  canWrite: boolean;
  onStartChatInSpace: (space: SpaceRecord) => void;
  onOpenKnowledgeBase: (kbId: string) => void;
  onOpenAutomationsSettings: () => void;
  onSpacesCountChange?: (count: number) => void;
}

export function SpacesView({
  knowledgeBases,
  mcpServers,
  canWrite,
  onStartChatInSpace,
  onOpenKnowledgeBase,
  onOpenAutomationsSettings,
  onSpacesCountChange,
}: SpacesViewProps) {
  const [spaces, setSpaces] = useState<SpaceRecord[]>([]);
  const [templates, setTemplates] = useState<SpacePlaybookTemplate[]>([]);
  const [automations, setAutomations] = useState<AutomationRule[]>([]);
  const [folderWatches, setFolderWatches] = useState<FolderWatchBinding[]>([]);
  const [localDirs, setLocalDirs] = useState<AuthorizedLocalDirectory[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedSpaceId, setSelectedSpaceId] = useState<string | null>(null);

  // 新建弹窗
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newTone, setNewTone] = useState<SpaceAccentTone>('blue');
  const [newInstructions, setNewInstructions] = useState('');
  const [newKbIds, setNewKbIds] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);

  // 详情页编辑态
  const [instructionsDraft, setInstructionsDraft] = useState('');
  const [descDraft, setDescDraft] = useState('');
  const [savingDetail, setSavingDetail] = useState(false);
  const [savedFlag, setSavedFlag] = useState(false);
  const [runningAutoId, setRunningAutoId] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [spaceList, templateList, autoList, watchList, dirList] = await Promise.all([
        api.listSpaces({ silent: true }),
        api.listSpaceTemplates({ silent: true }),
        api.listAutomations(undefined, { silent: true }),
        api.listFolderWatches(undefined, { silent: true }),
        api.listLocalDirectories({ silent: true }),
      ]);
      setSpaces(spaceList);
      setTemplates(templateList);
      setAutomations(autoList);
      setFolderWatches(watchList);
      setLocalDirs(dirList);
      onSpacesCountChange?.(spaceList.length);
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '读取场景空间失败');
    } finally {
      setLoading(false);
    }
  }, [onSpacesCountChange]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const activeSpace = useMemo(
    () => spaces.find((s) => s.id === selectedSpaceId) ?? null,
    [spaces, selectedSpaceId],
  );

  useEffect(() => {
    if (!activeSpace) return;
    setInstructionsDraft(activeSpace.instructions);
    setDescDraft(activeSpace.description);
    setSavedFlag(false);
  }, [activeSpace?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const kbMap = useMemo(() => new Map(knowledgeBases.map((kb) => [kb.id, kb])), [knowledgeBases]);

  const handleCreateCustomSpace = async () => {
    if (!newName.trim() || creating) return;
    setCreating(true);
    try {
      const created = await api.createSpace({
        name: newName.trim(),
        description: newDesc.trim(),
        tone: newTone,
        instructions: newInstructions.trim(),
        knowledgeBaseIds: newKbIds,
      });
      const next = [created, ...spaces];
      setSpaces(next);
      onSpacesCountChange?.(next.length);
      setCreateModalOpen(false);
      setNewName('');
      setNewDesc('');
      setNewInstructions('');
      setNewKbIds([]);
      setSelectedSpaceId(created.id);
      notifySuccess(`已创建空间「${created.name}」`);
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '创建空间失败');
    } finally {
      setCreating(false);
    }
  };

  const handleCreateFromTemplate = async (template: SpacePlaybookTemplate) => {
    try {
      const result = await api.createSpaceFromTemplate({
        templateId: template.id,
        createSuggestedAutomation: Boolean(template.suggestedAutomation),
      });
      await loadAll();
      setSelectedSpaceId(result.space.id);
      notifySuccess(
        result.automationCreated
          ? `已创建「${result.space.name}」并附带默认定时任务`
          : `已从模板创建「${result.space.name}」`,
      );
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '从模板创建失败');
    }
  };

  const handleExportTemplate = (space: SpaceRecord) => {
    const payload = {
      name: space.name,
      description: space.description,
      tone: space.tone,
      instructions: space.instructions,
      defaultTaskMode: space.defaultTaskMode ?? 'answer',
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${space.name.replace(/[\\/:*?"<>|]/gu, '-')}-space.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleImportTemplateFile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      if (typeof parsed.name !== 'string' || !parsed.name.trim()) {
        throw new Error('模板文件缺少有效的 name 字段');
      }
      const created = await api.importSpaceTemplate({
        name: parsed.name.trim(),
        description: typeof parsed.description === 'string' ? parsed.description : '',
        tone: (parsed.tone as SpaceAccentTone) ?? 'blue',
        instructions: typeof parsed.instructions === 'string' ? parsed.instructions : '',
        defaultTaskMode: parsed.defaultTaskMode === 'research' || parsed.defaultTaskMode === 'summary' ? parsed.defaultTaskMode : 'answer',
      });
      const next = [created, ...spaces];
      setSpaces(next);
      onSpacesCountChange?.(next.length);
      setSelectedSpaceId(created.id);
      notifySuccess(`已导入空间模板「${created.name}」`);
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '导入模板失败');
    }
  };

  const patchActiveSpace = async (patch: Record<string, unknown>, showSaved = false) => {
    if (!activeSpace) return;
    setSavingDetail(true);
    try {
      const updated = await api.updateSpace(activeSpace.id, patch);
      setSpaces((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      if (showSaved) {
        setSavedFlag(true);
        window.setTimeout(() => setSavedFlag(false), 1800);
      }
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '保存空间配置失败');
    } finally {
      setSavingDetail(false);
    }
  };

  const handleDeleteSpace = async (space: SpaceRecord) => {
    const ok = await confirmAction({
      title: `删除空间「${space.name}」？`,
      description: '仅移除该空间组织壳，绑定的知识库、笔记与本地文件均会完整保留。',
      confirmText: '删除空间',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.deleteSpace(space.id);
      const next = spaces.filter((s) => s.id !== space.id);
      setSpaces(next);
      onSpacesCountChange?.(next.length);
      if (selectedSpaceId === space.id) setSelectedSpaceId(null);
      notifySuccess('已删除空间');
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '删除失败');
    }
  };

  const handleRunSpaceAutomation = async (rule: AutomationRule) => {
    if (runningAutoId) return;
    setRunningAutoId(rule.id);
    try {
      const res = await api.runAutomationNow(rule.id);
      if (res.status === 'succeeded') notifySuccess(`「${rule.name}」执行完成`);
      else notifyError(res.error || '执行失败');
      await loadAll();
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '触发失败');
    } finally {
      setRunningAutoId(null);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 py-20 text-body-sm text-muted">
        <Loader2 size={16} className="animate-spin" />
        <span>正在读取场景空间…</span>
      </div>
    );
  }

  // ── 单个空间详情页 ──
  if (activeSpace) {
    const spaceAutomations = automations.filter((a) => a.spaceId === activeSpace.id);
    const spaceWatches = folderWatches.filter((w) => activeSpace.knowledgeBaseIds.includes(w.knowledgeBaseId));

    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* 顶栏 */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-6 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setSelectedSpaceId(null)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-body-sm text-secondary transition-colors hover:bg-hover hover:text-ink"
            >
              <ArrowLeft size={14} />
              <span>全部空间</span>
            </button>
            <div className="flex min-w-0 items-center gap-2">
              <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', TONE_DOT_CLASS[activeSpace.tone])} />
              <h2 className="truncate text-title-sm font-semibold text-ink">{activeSpace.name}</h2>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onStartChatInSpace(activeSpace)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-brand px-3.5 text-body-sm font-medium text-white transition-opacity hover:opacity-90"
            >
              <MessageSquare size={13.5} />
              <span>在此空间对话</span>
            </button>
            <button
              type="button"
              onClick={() => handleExportTemplate(activeSpace)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-body-sm text-secondary transition-colors hover:bg-hover hover:text-ink"
            >
              <Download size={13.5} />
              <span>导出模板</span>
            </button>
            {canWrite && (
              <button
                type="button"
                onClick={() => void handleDeleteSpace(activeSpace)}
                aria-label="删除空间"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-muted transition-colors hover:bg-hover hover:text-danger"
              >
                <Trash2 size={14} />
              </button>
            )}
          </div>
        </div>

        {/* 主体两列 */}
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <div className="mx-auto grid max-w-[1040px] gap-5 lg:grid-cols-3">
            {/* 左 2 列：专属指令 + 关联知识库 + 本空间自动化 */}
            <div className="space-y-5 lg:col-span-2">
              <section className="space-y-3 rounded-2xl border border-line bg-surface p-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-body font-medium text-ink">空间定位与专属指令</div>
                  {canWrite && (
                    <button
                      type="button"
                      disabled={savingDetail}
                      onClick={() =>
                        void patchActiveSpace(
                          { description: descDraft.trim(), instructions: instructionsDraft.trim() },
                          true,
                        )
                      }
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-canvas px-2.5 text-caption font-medium text-ink transition-colors hover:bg-hover disabled:opacity-50"
                    >
                      {savedFlag ? <Check size={12} className="text-success" /> : null}
                      <span>{savingDetail ? '保存中…' : savedFlag ? '已保存' : '保存更改'}</span>
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  disabled={!canWrite}
                  value={descDraft}
                  onChange={(e) => setDescDraft(e.target.value)}
                  placeholder="一句话说明这个空间用来推进什么事"
                  className="h-9 w-full rounded-lg border border-line bg-canvas px-3 text-body-sm text-ink outline-none focus:border-brand disabled:opacity-70"
                />
                <textarea
                  rows={5}
                  disabled={!canWrite}
                  value={instructionsDraft}
                  onChange={(e) => setInstructionsDraft(e.target.value)}
                  placeholder="写下在这个空间里对话和自动执行时希望固定遵守的工作方式、输出口径与注意事项…"
                  className="w-full rounded-lg border border-line bg-canvas p-3 text-body-sm leading-relaxed text-ink placeholder:text-muted outline-none focus:border-brand disabled:opacity-70"
                />
              </section>

              <section className="space-y-3 rounded-2xl border border-line bg-surface p-5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-body font-medium text-ink">
                    <BookOpen size={15} className="text-secondary" />
                    <span>绑定知识库（{activeSpace.knowledgeBaseIds.length} / 5）</span>
                  </div>
                  <span className="text-caption text-muted">进入该空间对话时自动挂载</span>
                </div>
                {knowledgeBases.length === 0 ? (
                  <p className="text-body-sm text-muted">当前工作区还没有知识库。</p>
                ) : (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {knowledgeBases.map((kb) => {
                      const bound = activeSpace.knowledgeBaseIds.includes(kb.id);
                      return (
                        <div
                          key={kb.id}
                          className={cn(
                            'flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 transition-colors',
                            bound ? 'border-brand/50 bg-brand-soft/40' : 'border-line bg-canvas',
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => onOpenKnowledgeBase(kb.id)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="truncate text-body-sm font-medium text-ink hover:underline">{kb.name}</div>
                            <div className="text-caption text-muted">{kb.documentCount} 篇资料</div>
                          </button>
                          {canWrite && (
                            <button
                              type="button"
                              onClick={() => {
                                const nextIds = bound
                                  ? activeSpace.knowledgeBaseIds.filter((id) => id !== kb.id)
                                  : [...activeSpace.knowledgeBaseIds, kb.id].slice(0, 5);
                                void patchActiveSpace({ knowledgeBaseIds: nextIds });
                              }}
                              className={cn(
                                'h-7 shrink-0 rounded-md px-2.5 text-caption font-medium transition-colors',
                                bound
                                  ? 'bg-brand text-white'
                                  : 'border border-line bg-surface text-secondary hover:text-ink',
                              )}
                            >
                              {bound ? '已绑定' : '绑定'}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              <section className="space-y-3 rounded-2xl border border-line bg-surface p-5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-body font-medium text-ink">
                    <Clock size={15} className="text-secondary" />
                    <span>本空间自动化（{spaceAutomations.length}）</span>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenAutomationsSettings}
                    className="text-caption font-medium text-brand-fg hover:underline"
                  >
                    管理全部自动化
                  </button>
                </div>
                {spaceAutomations.length === 0 ? (
                  <p className="text-body-sm text-muted">
                    暂无绑定到此空间的定时或目录触发任务，可在「设置 → 自动化」中创建并关联。
                  </p>
                ) : (
                  <div className="space-y-2">
                    {spaceAutomations.map((rule) => (
                      <div key={rule.id} className="flex items-center justify-between gap-3 rounded-xl border border-line bg-canvas px-3.5 py-2.5">
                        <div className="min-w-0">
                          <div className="truncate text-body-sm font-medium text-ink">{rule.name}</div>
                          <div className="text-caption text-muted">已执行 {rule.runCount} 次</div>
                        </div>
                        <button
                          type="button"
                          disabled={Boolean(runningAutoId)}
                          onClick={() => void handleRunSpaceAutomation(rule)}
                          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-line bg-surface px-2.5 text-caption text-ink hover:bg-hover disabled:opacity-45"
                        >
                          {runningAutoId === rule.id ? <Loader2 size={12} className="animate-spin" /> : <Play size={11.5} />}
                          <span>立即运行</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>

            {/* 右 1 列：关联本地目录同步、授权本地目录、MCP */}
            <div className="space-y-5">
              <section className="space-y-2.5 rounded-2xl border border-line bg-surface p-4">
                <div className="flex items-center gap-2 text-body-sm font-medium text-ink">
                  <FolderSync size={14.5} className="text-secondary" />
                  <span>关联本地目录同步</span>
                </div>
                {spaceWatches.length === 0 ? (
                  <p className="text-caption leading-relaxed text-muted">
                    所绑定知识库暂未开启本地目录监听。可在知识库顶栏点击「目录同步」绑定本机文件夹。
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {spaceWatches.map((w) => (
                      <li key={w.id} className="rounded-lg border border-line bg-canvas px-3 py-2">
                        <div className="truncate font-mono text-caption text-ink" title={w.folderPath}>
                          {w.folderPath}
                        </div>
                        <div className="mt-0.5 text-caption text-muted">
                          {kbMap.get(w.knowledgeBaseId)?.name ?? '知识库'} · {w.trackedFileCount} 个文件
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="space-y-2.5 rounded-2xl border border-line bg-surface p-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-body-sm font-medium text-ink">
                    <FolderLock size={14.5} className="text-secondary" />
                    <span>本机目录权限</span>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenAutomationsSettings}
                    className="text-caption text-brand-fg hover:underline"
                  >
                    配置
                  </button>
                </div>
                {localDirs.length === 0 ? (
                  <p className="text-caption leading-relaxed text-muted">
                    尚未授权本地读写目录。授权后对话工具可安全读写指定目录中的文件。
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {localDirs.map((d) => (
                      <li key={d.id} className="flex items-center justify-between gap-2 rounded-lg border border-line bg-canvas px-3 py-2 text-caption">
                        <span className="truncate font-medium text-ink">{d.label}</span>
                        <span className="shrink-0 text-muted">{d.accessMode === 'read_write' ? '读写' : '只读'}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="space-y-2.5 rounded-2xl border border-line bg-surface p-4">
                <div className="flex items-center gap-2 text-body-sm font-medium text-ink">
                  <FileText size={14.5} className="text-secondary" />
                  <span>可用外部扩展（MCP）</span>
                </div>
                {mcpServers.filter((s) => s.enabled).length === 0 ? (
                  <p className="text-caption text-muted">当前工作区未启用外部 MCP 服务。</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {mcpServers.filter((s) => s.enabled).map((server) => (
                      <span key={server.id} className="rounded-md border border-line bg-canvas px-2 py-1 text-caption text-secondary">
                        {server.name}
                      </span>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ── 全部空间总览页 ──
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
      <input
        ref={importInputRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void handleImportTemplateFile(file);
        }}
      />

      <div className="mx-auto max-w-[1040px] space-y-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-title-md font-semibold text-ink">场景空间</h1>
            <p className="mt-1 text-body-sm text-secondary">
              按正在推进的具体课题或项目，把专属资料、工作口径与后台自动化收拢到同一个工作区。
            </p>
          </div>

          {canWrite && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => importInputRef.current?.click()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-body-sm text-secondary transition-colors hover:bg-hover hover:text-ink"
              >
                <Upload size={13.5} />
                <span>导入模板</span>
              </button>
              <button
                type="button"
                onClick={() => setCreateModalOpen(true)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-brand px-3.5 text-body-sm font-medium text-white transition-opacity hover:opacity-90"
              >
                <Plus size={14} />
                <span>新建空间</span>
              </button>
            </div>
          )}
        </div>

        {/* 我的空间列表 */}
        {spaces.length > 0 ? (
          <section className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            {spaces.map((space) => {
              const autoCount = automations.filter((a) => a.spaceId === space.id).length;
              return (
                <div
                  key={space.id}
                  className="group flex flex-col justify-between rounded-2xl border border-line bg-surface p-4 transition-colors hover:border-line-strong"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedSpaceId(space.id)}
                        className="flex min-w-0 items-center gap-2 text-left"
                      >
                        <span className={cn('h-2 w-2 shrink-0 rounded-full', TONE_DOT_CLASS[space.tone])} />
                        <span className="truncate text-body font-semibold text-ink group-hover:text-brand-fg">
                          {space.name}
                        </span>
                      </button>
                    </div>
                    <p className="mt-2 line-clamp-2 min-h-[38px] text-body-sm leading-relaxed text-secondary">
                      {space.description || '点击进入配置绑定知识库、专属指令与自动化任务。'}
                    </p>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-line/60 pt-3">
                    <div className="flex items-center gap-2.5 text-caption text-muted">
                      <span>{space.knowledgeBaseIds.length} 个知识库</span>
                      {autoCount > 0 && <span>· {autoCount} 条自动化</span>}
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setSelectedSpaceId(space.id)}
                        className="h-7 rounded-md px-2 text-caption text-secondary transition-colors hover:bg-hover hover:text-ink"
                      >
                        管理
                      </button>
                      <button
                        type="button"
                        onClick={() => onStartChatInSpace(space)}
                        className="inline-flex h-7 items-center gap-1 rounded-md bg-brand-soft px-2.5 text-caption font-medium text-brand-fg transition-opacity hover:opacity-90"
                      >
                        <MessageSquare size={11.5} />
                        <span>对话</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </section>
        ) : (
          <section className="rounded-2xl border border-dashed border-line bg-surface/50 px-6 py-10 text-center">
            <Layers size={22} className="mx-auto text-muted" />
            <div className="mt-2.5 text-body font-medium text-ink">还没有创建场景空间</div>
            <p className="mt-1 text-body-sm text-muted">
              可以从下方直接选用一个常见场景模板一键建好，或点击右上角新建空白空间。
            </p>
          </section>
        )}

        {/* 场景模板 Playbooks */}
        <section className="space-y-3">
          <div>
            <h2 className="text-body-lg font-semibold text-ink">常用场景模板</h2>
            <p className="mt-0.5 text-body-sm text-muted">内置经过整理的工作口径，一键创建后可按自己的资料自由微调。</p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {templates.map((tpl) => (
              <div key={tpl.id} className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-4">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className={cn('h-2 w-2 rounded-full', TONE_DOT_CLASS[tpl.tone])} />
                      <span className="text-body-sm font-semibold text-ink">{tpl.name}</span>
                    </div>
                    <span className="rounded bg-subtle px-1.5 py-0.5 text-caption text-secondary">{tpl.category}</span>
                  </div>
                  <p className="mt-2 text-caption leading-relaxed text-secondary">{tpl.description}</p>
                </div>
                <div className="mt-4 flex items-center justify-between border-t border-line/60 pt-2.5">
                  <span className="text-caption text-muted">
                    {tpl.suggestedAutomation ? '含默认定时任务' : '即开即用'}
                  </span>
                  {canWrite && (
                    <button
                      type="button"
                      onClick={() => void handleCreateFromTemplate(tpl)}
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-canvas px-2.5 text-caption font-medium text-ink transition-colors hover:border-brand hover:text-brand-fg"
                    >
                      <Plus size={12} />
                      <span>使用模板</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* 新建空间弹窗 */}
      <Dialog
        visible={createModalOpen}
        header="新建场景空间"
        width={520}
        onClose={() => setCreateModalOpen(false)}
        onCancel={() => setCreateModalOpen(false)}
        confirmBtn={{
          content: creating ? '创建中…' : '创建空间',
          loading: creating,
          disabled: !newName.trim(),
          onClick: () => void handleCreateCustomSpace(),
        }}
        cancelBtn={{ content: '取消' }}
      >
        <div className="space-y-4 py-1">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="space-y-1 sm:col-span-2">
              <span className="block text-label text-secondary">空间名称</span>
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="例如：Q4 财报复盘"
                className="h-9 w-full rounded-lg border border-line bg-canvas px-3 text-body-sm text-ink outline-none focus:border-brand"
              />
            </label>
            <div className="space-y-1">
              <span className="block text-label text-secondary">标记色</span>
              <div className="flex h-9 items-center gap-2">
                {TONE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    aria-label={opt.label}
                    onClick={() => setNewTone(opt.value)}
                    className={cn(
                      'flex h-6 w-6 items-center justify-center rounded-full border transition-transform',
                      newTone === opt.value ? 'scale-110 border-ink' : 'border-transparent',
                    )}
                  >
                    <span className={cn('h-4 w-4 rounded-full', TONE_DOT_CLASS[opt.value])} />
                  </button>
                ))}
              </div>
            </div>
          </div>

          <label className="block space-y-1">
            <span className="block text-label text-secondary">简介（可选）</span>
            <input
              type="text"
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="这个空间聚焦什么问题或目标"
              className="h-9 w-full rounded-lg border border-line bg-canvas px-3 text-body-sm text-ink outline-none focus:border-brand"
            />
          </label>

          <label className="block space-y-1">
            <span className="block text-label text-secondary">专属工作指令（可选）</span>
            <textarea
              rows={3}
              value={newInstructions}
              onChange={(e) => setNewInstructions(e.target.value)}
              placeholder="每次在该空间对话时默认附带的回答口径与规则…"
              className="w-full rounded-lg border border-line bg-canvas p-2.5 text-body-sm text-ink outline-none focus:border-brand"
            />
          </label>

          {knowledgeBases.length > 0 && (
            <div className="space-y-1.5">
              <span className="block text-label text-secondary">绑定知识库（可选）</span>
              <div className="flex flex-wrap gap-1.5">
                {knowledgeBases.map((kb) => {
                  const checked = newKbIds.includes(kb.id);
                  return (
                    <button
                      key={kb.id}
                      type="button"
                      onClick={() =>
                        setNewKbIds((prev) =>
                          checked ? prev.filter((id) => id !== kb.id) : [...prev, kb.id].slice(0, 5),
                        )
                      }
                      className={cn(
                        'rounded-md border px-2.5 py-1 text-caption transition-colors',
                        checked
                          ? 'border-brand bg-brand-soft font-medium text-brand-fg'
                          : 'border-line bg-canvas text-secondary hover:text-ink',
                      )}
                    >
                      {kb.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </Dialog>
    </div>
  );
}
