import { useCallback, useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Clock,
  FolderLock,
  FolderOpen,
  History,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { Switch } from 'tdesign-react';
import type {
  AuthorizedLocalDirectory,
  AutomationDeliveryTarget,
  AutomationRule,
  AutomationRunRecord,
  AutomationScheduleKind,
  AutomationTriggerType,
  FolderWatchBinding,
  KnowledgeBase,
  LocalDirectoryAccessMode,
} from '../../types/workspace';
import { api } from '../../lib/api';
import { confirmAction } from '../ui/ConfirmDialogHost';
import { notifyError, notifySuccess } from '../../lib/notify';
import { cn } from '../../lib/cn';

const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function describeSchedule(rule: AutomationRule): string {
  if (rule.triggerType === 'folder_event') return '目录文件更新时触发';
  const s = rule.schedule;
  if (!s) return '定时执行';
  const hh = String(s.hour ?? 9).padStart(2, '0');
  const mm = String(s.minute ?? 0).padStart(2, '0');
  if (s.kind === 'interval') return `每 ${s.intervalMinutes ?? 180} 分钟`;
  if (s.kind === 'weekly') return `每${WEEKDAY_LABELS[s.weekday ?? 5]} ${hh}:${mm}`;
  return `每天 ${hh}:${mm}`;
}

function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '—';
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ts));
}

function deliveryLabel(target: AutomationDeliveryTarget): string {
  if (target === 'note') return '保存为笔记';
  if (target === 'local_file') return '写入本地目录';
  return '保存为对话';
}

interface AutomationsPanelProps {
  knowledgeBases: KnowledgeBase[];
  canManageInstance: boolean;
  canWrite: boolean;
  onOpenNote?: (noteId: string) => void;
  onOpenThread?: (threadId: string) => void;
}

export function AutomationsPanel({
  knowledgeBases,
  canManageInstance,
  canWrite,
  onOpenNote,
  onOpenThread,
}: AutomationsPanelProps) {
  const [activeTab, setActiveTab] = useState<'rules' | 'runs' | 'directories'>('rules');
  const [rules, setRules] = useState<AutomationRule[]>([]);
  const [runs, setRuns] = useState<AutomationRunRecord[]>([]);
  const [directories, setDirectories] = useState<AuthorizedLocalDirectory[]>([]);
  const [folderWatches, setFolderWatches] = useState<FolderWatchBinding[]>([]);
  const [loading, setLoading] = useState(true);

  // 新建规则表单
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [triggerType, setTriggerType] = useState<AutomationTriggerType>('schedule');
  const [scheduleKind, setScheduleKind] = useState<AutomationScheduleKind>('weekly');
  const [weekday, setWeekday] = useState(5);
  const [hour, setHour] = useState(17);
  const [minute, setMinute] = useState(0);
  const [intervalMinutes, setIntervalMinutes] = useState(180);
  const [folderWatchId, setFolderWatchId] = useState('');
  const [selectedKbIds, setSelectedKbIds] = useState<string[]>([]);
  const [deliveryTarget, setDeliveryTarget] = useState<AutomationDeliveryTarget>('note');
  const [localDirectoryId, setLocalDirectoryId] = useState('');
  const [localFilePattern, setLocalFilePattern] = useState('report-{{date}}.md');
  const [creatingRule, setCreatingRule] = useState(false);
  const [runningRuleId, setRunningRuleId] = useState<string | null>(null);

  // 新增授权本地目录表单
  const [dirPathInput, setDirPathInput] = useState('');
  const [dirLabelInput, setDirLabelInput] = useState('');
  const [dirAccessMode, setDirAccessMode] = useState<LocalDirectoryAccessMode>('read');
  const [addingDir, setAddingDir] = useState(false);

  const isDesktopPicker = Boolean(window.knowriaDesktop?.selectStorageFolder);

  const refreshAll = useCallback(async () => {
    try {
      const [ruleList, runList, dirList, watchList] = await Promise.all([
        api.listAutomations(undefined, { silent: true }),
        api.listAutomationRuns({ limit: 40, silent: true }),
        api.listLocalDirectories({ silent: true }),
        api.listFolderWatches(undefined, { silent: true }),
      ]);
      setRules(ruleList);
      setRuns(runList);
      setDirectories(dirList);
      setFolderWatches(watchList);
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '读取自动化数据失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const writableDirectories = directories.filter((d) => d.enabled && d.accessMode === 'read_write');

  const handleCreateRule = async () => {
    if (!name.trim() || !prompt.trim() || creatingRule) return;
    setCreatingRule(true);
    try {
      const created = await api.createAutomation({
        name: name.trim(),
        prompt: prompt.trim(),
        triggerType,
        ...(triggerType === 'schedule'
          ? {
              schedule:
                scheduleKind === 'interval'
                  ? { kind: 'interval', intervalMinutes }
                  : scheduleKind === 'weekly'
                    ? { kind: 'weekly', weekday, hour, minute }
                    : { kind: 'daily', hour, minute },
            }
          : { folderWatchId }),
        knowledgeBaseIds: selectedKbIds,
        deliveryTarget,
        ...(deliveryTarget === 'local_file' ? { localDirectoryId, localFilePattern } : {}),
        enabled: true,
      });
      setRules((prev) => [created, ...prev]);
      setName('');
      setPrompt('');
      setSelectedKbIds([]);
      setShowCreateForm(false);
      notifySuccess('已创建自动化规则');
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '创建自动化规则失败');
    } finally {
      setCreatingRule(false);
    }
  };

  const handleRunRuleNow = async (rule: AutomationRule) => {
    if (runningRuleId) return;
    setRunningRuleId(rule.id);
    try {
      const record = await api.runAutomationNow(rule.id);
      if (record.status === 'succeeded') {
        notifySuccess(`「${rule.name}」执行完成`);
      } else {
        notifyError(record.error || '自动化执行失败');
      }
      await refreshAll();
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '触发执行失败');
    } finally {
      setRunningRuleId(null);
    }
  };

  const handleToggleRule = async (rule: AutomationRule, enabled: boolean) => {
    try {
      const updated = await api.updateAutomation(rule.id, { enabled });
      setRules((prev) => prev.map((item) => (item.id === rule.id ? updated : item)));
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '更新状态失败');
    }
  };

  const handleDeleteRule = async (rule: AutomationRule) => {
    const ok = await confirmAction({
      title: `删除自动化「${rule.name}」？`,
      description: '删除后不再自动触发，历史已生成的笔记或文件不会被删除。',
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.deleteAutomation(rule.id);
      setRules((prev) => prev.filter((item) => item.id !== rule.id));
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '删除失败');
    }
  };

  const handlePickDirectory = async () => {
    if (!window.knowriaDesktop?.selectStorageFolder) return;
    const res = await window.knowriaDesktop.selectStorageFolder();
    if (!res.canceled && res.path) setDirPathInput(res.path);
  };

  const handleAddDirectory = async () => {
    if (!dirPathInput.trim() || addingDir) return;
    setAddingDir(true);
    try {
      const created = await api.createLocalDirectory({
        folderPath: dirPathInput.trim(),
        label: dirLabelInput.trim() || undefined,
        accessMode: dirAccessMode,
      });
      setDirectories((prev) => [created, ...prev]);
      setDirPathInput('');
      setDirLabelInput('');
      notifySuccess('已授权本地目录');
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '添加目录权限失败');
    } finally {
      setAddingDir(false);
    }
  };

  const handleToggleDirMode = async (dir: AuthorizedLocalDirectory, accessMode: LocalDirectoryAccessMode) => {
    try {
      const updated = await api.updateLocalDirectory(dir.id, { accessMode });
      setDirectories((prev) => prev.map((item) => (item.id === dir.id ? updated : item)));
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '切换权限失败');
    }
  };

  const handleDeleteDir = async (dir: AuthorizedLocalDirectory) => {
    const ok = await confirmAction({
      title: `撤销目录「${dir.label}」授权？`,
      description: '撤销后对话和自动化任务将无法再读取或写入该目录，本机原文件不受影响。',
      confirmText: '撤销授权',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.deleteLocalDirectory(dir.id);
      setDirectories((prev) => prev.filter((item) => item.id !== dir.id));
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '撤销失败');
    }
  };

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 py-20 text-body-sm text-muted">
        <Loader2 size={16} className="animate-spin" />
        <span>正在读取自动化配置…</span>
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
      <div className="mx-auto w-full max-w-[760px] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 rounded-lg bg-subtle p-1">
            {(
              [
                { id: 'rules', label: `规则 (${rules.length})`, icon: Clock },
                { id: 'runs', label: `运行记录 (${runs.length})`, icon: History },
                { id: 'directories', label: `本地目录权限 (${directories.length})`, icon: FolderLock },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={cn(
                  'inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-label transition-colors',
                  activeTab === id
                    ? 'bg-canvas font-medium text-ink shadow-xs'
                    : 'text-secondary hover:text-ink',
                )}
              >
                <Icon size={13.5} />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void refreshAll()}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-label text-secondary transition-colors hover:bg-hover hover:text-ink"
            >
              <RefreshCw size={12.5} />
              <span>刷新</span>
            </button>
            {activeTab === 'rules' && canWrite && (
              <button
                type="button"
                onClick={() => setShowCreateForm((v) => !v)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-brand px-3 text-label font-medium text-white transition-opacity hover:opacity-90"
              >
                <Plus size={13.5} />
                <span>{showCreateForm ? '收起表单' : '新建规则'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Tab 1：自动化规则 */}
        {activeTab === 'rules' && (
          <div className="space-y-4">
            <p className="text-body-sm text-secondary">
              按固定时间或在本地目录有新文件入库时，在后台自动执行整理、汇总或分析，并将结果保存为笔记、对话或本地文件。
            </p>

            {showCreateForm && (
              <section className="space-y-3.5 rounded-2xl border border-line bg-surface p-5">
                <div className="text-body font-medium text-ink">新建自动化规则</div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="block text-label text-secondary">任务名称</span>
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="例如：每周五汇总周报草稿"
                      className="h-9 w-full rounded-lg border border-line bg-canvas px-3 text-body-sm text-ink outline-none focus:border-brand"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-label text-secondary">触发方式</span>
                    <select
                      value={triggerType}
                      onChange={(e) => setTriggerType(e.target.value as AutomationTriggerType)}
                      className="h-9 w-full rounded-lg border border-line bg-canvas px-2.5 text-body-sm text-ink outline-none focus:border-brand"
                    >
                      <option value="schedule">按时间周期执行</option>
                      <option value="folder_event">本地目录新增/修改文件时触发</option>
                    </select>
                  </label>
                </div>

                {triggerType === 'schedule' ? (
                  <div className="flex flex-wrap items-center gap-2.5 rounded-xl bg-subtle/60 p-3 text-body-sm">
                    <select
                      value={scheduleKind}
                      onChange={(e) => setScheduleKind(e.target.value as AutomationScheduleKind)}
                      className="h-8 rounded-lg border border-line bg-canvas px-2 text-label text-ink outline-none"
                    >
                      <option value="daily">每天</option>
                      <option value="weekly">每周</option>
                      <option value="interval">固定间隔</option>
                    </select>
                    {scheduleKind === 'weekly' && (
                      <select
                        value={weekday}
                        onChange={(e) => setWeekday(Number(e.target.value))}
                        className="h-8 rounded-lg border border-line bg-canvas px-2 text-label text-ink outline-none"
                      >
                        {WEEKDAY_LABELS.map((label, idx) => (
                          <option key={label} value={idx}>{label}</option>
                        ))}
                      </select>
                    )}
                    {scheduleKind === 'interval' ? (
                      <label className="inline-flex items-center gap-1.5 text-label text-secondary">
                        <span>每</span>
                        <input
                          type="number"
                          min={15}
                          max={10080}
                          value={intervalMinutes}
                          onChange={(e) => setIntervalMinutes(Number(e.target.value))}
                          className="h-8 w-20 rounded-lg border border-line bg-canvas px-2 text-label text-ink outline-none"
                        />
                        <span>分钟</span>
                      </label>
                    ) : (
                      <div className="inline-flex items-center gap-1 text-label text-secondary">
                        <input
                          type="number"
                          min={0}
                          max={23}
                          value={hour}
                          onChange={(e) => setHour(Number(e.target.value))}
                          className="h-8 w-16 rounded-lg border border-line bg-canvas px-2 text-label text-ink outline-none"
                        />
                        <span>:</span>
                        <input
                          type="number"
                          min={0}
                          max={59}
                          value={minute}
                          onChange={(e) => setMinute(Number(e.target.value))}
                          className="h-8 w-16 rounded-lg border border-line bg-canvas px-2 text-label text-ink outline-none"
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  <label className="block space-y-1">
                    <span className="block text-label text-secondary">监听哪个已绑定目录</span>
                    <select
                      value={folderWatchId}
                      onChange={(e) => setFolderWatchId(e.target.value)}
                      className="h-9 w-full rounded-lg border border-line bg-canvas px-2.5 text-body-sm text-ink outline-none focus:border-brand"
                    >
                      <option value="">请选择已绑定的本地目录同步项</option>
                      {folderWatches.map((w) => (
                        <option key={w.id} value={w.id}>{w.folderPath}</option>
                      ))}
                    </select>
                  </label>
                )}

                <label className="block space-y-1">
                  <span className="block text-label text-secondary">执行指令</span>
                  <textarea
                    rows={3}
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    placeholder="清楚描述每次触发时要整理什么、按什么格式输出…"
                    className="w-full rounded-lg border border-line bg-canvas p-3 text-body-sm text-ink placeholder:text-muted outline-none focus:border-brand"
                  />
                </label>

                {knowledgeBases.length > 0 && (
                  <div className="space-y-1.5">
                    <span className="block text-label text-secondary">挂载知识库（可选，最多 5 个）</span>
                    <div className="flex flex-wrap gap-1.5">
                      {knowledgeBases.map((kb) => {
                        const checked = selectedKbIds.includes(kb.id);
                        return (
                          <button
                            key={kb.id}
                            type="button"
                            onClick={() =>
                              setSelectedKbIds((prev) =>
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

                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="block text-label text-secondary">结果交付方式</span>
                    <select
                      value={deliveryTarget}
                      onChange={(e) => setDeliveryTarget(e.target.value as AutomationDeliveryTarget)}
                      className="h-9 w-full rounded-lg border border-line bg-canvas px-2.5 text-body-sm text-ink outline-none focus:border-brand"
                    >
                      <option value="note">自动保存为新笔记</option>
                      <option value="thread">保存为对话记录</option>
                      {canManageInstance && <option value="local_file">写入授权本地目录</option>}
                    </select>
                  </label>

                  {deliveryTarget === 'local_file' && (
                    <label className="space-y-1">
                      <span className="block text-label text-secondary">目标读写目录</span>
                      <select
                        value={localDirectoryId}
                        onChange={(e) => setLocalDirectoryId(e.target.value)}
                        className="h-9 w-full rounded-lg border border-line bg-canvas px-2.5 text-body-sm text-ink outline-none focus:border-brand"
                      >
                        <option value="">请选择可写目录</option>
                        {writableDirectories.map((d) => (
                          <option key={d.id} value={d.id}>{d.label} ({d.folderPath})</option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>

                {deliveryTarget === 'local_file' && (
                  <label className="block space-y-1">
                    <span className="block text-label text-secondary">文件名模板（支持 {'{{date}}'} 和 {'{{datetime}}'}）</span>
                    <input
                      type="text"
                      value={localFilePattern}
                      onChange={(e) => setLocalFilePattern(e.target.value)}
                      className="h-9 w-full rounded-lg border border-line bg-canvas px-3 font-mono text-body-sm text-ink outline-none focus:border-brand"
                    />
                  </label>
                )}

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowCreateForm(false)}
                    className="h-8 rounded-lg border border-line px-3 text-label text-secondary hover:bg-hover hover:text-ink"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={!name.trim() || !prompt.trim() || creatingRule}
                    onClick={() => void handleCreateRule()}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-brand px-4 text-label font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-45"
                  >
                    {creatingRule && <Loader2 size={13} className="animate-spin" />}
                    <span>保存规则</span>
                  </button>
                </div>
              </section>
            )}

            {rules.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-line bg-surface/50 px-6 py-12 text-center text-body-sm text-muted">
                还没有自动化规则。点击右上角「新建规则」，让 Knowria 按计划在后台帮你整理周报、资料摘要或对账结论。
              </div>
            ) : (
              <div className="space-y-2.5">
                {rules.map((rule) => {
                  const isRunning = runningRuleId === rule.id || rule.lastRunStatus === 'running';
                  return (
                    <div
                      key={rule.id}
                      className={cn(
                        'rounded-2xl border border-line bg-surface p-4 transition-colors',
                        !rule.enabled && 'opacity-60',
                      )}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-body font-medium text-ink">{rule.name}</span>
                            <span className="rounded bg-subtle px-2 py-0.5 text-caption text-secondary">
                              {describeSchedule(rule)}
                            </span>
                            <span className="rounded bg-subtle px-2 py-0.5 text-caption text-secondary">
                              {deliveryLabel(rule.deliveryTarget)}
                            </span>
                          </div>
                          <p className="mt-1.5 line-clamp-2 text-body-sm text-secondary">{rule.prompt}</p>
                          <div className="mt-2 flex flex-wrap items-center gap-3 text-caption text-muted">
                            <span>已运行 {rule.runCount} 次</span>
                            <span>上次：{formatDateTime(rule.lastRunAt)}</span>
                            {rule.enabled && rule.nextRunAt && <span>下次：{formatDateTime(rule.nextRunAt)}</span>}
                            {rule.lastError && <span className="text-danger">失败：{rule.lastError}</span>}
                          </div>
                        </div>

                        {canWrite && (
                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              disabled={Boolean(runningRuleId)}
                              onClick={() => void handleRunRuleNow(rule)}
                              title="立即运行一次"
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-canvas px-2.5 text-caption font-medium text-ink transition-colors hover:bg-hover disabled:opacity-45"
                            >
                              {isRunning ? <Loader2 size={12.5} className="animate-spin" /> : <Play size={12} />}
                              <span>运行</span>
                            </button>
                            <Switch
                              size="small"
                              value={rule.enabled}
                              onChange={(v) => void handleToggleRule(rule, Boolean(v))}
                              aria-label={rule.enabled ? '暂停规则' : '启用规则'}
                              label={['', '']}
                            />
                            <button
                              type="button"
                              onClick={() => void handleDeleteRule(rule)}
                              aria-label="删除规则"
                              className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-danger"
                            >
                              <Trash2 size={13.5} />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Tab 2：运行记录 */}
        {activeTab === 'runs' && (
          <section className="rounded-2xl border border-line bg-surface">
            {runs.length === 0 ? (
              <div className="px-6 py-12 text-center text-body-sm text-muted">暂无自动化运行记录。</div>
            ) : (
              <ul className="divide-y divide-line/60">
                {runs.map((run) => (
                  <li key={run.id} className="flex items-start justify-between gap-3 px-4 py-3.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={cn(
                            'h-1.5 w-1.5 rounded-full',
                            run.status === 'succeeded' ? 'bg-emerald-500' : run.status === 'failed' ? 'bg-danger' : 'bg-brand animate-pulse',
                          )}
                        />
                        <span className="text-body-sm font-medium text-ink">{run.automationName}</span>
                        <span className="text-caption text-muted">
                          {run.triggerReason === 'manual' ? '手动触发' : run.triggerReason === 'folder_event' ? '目录变动触发' : '定时触发'}
                        </span>
                        <span className="text-caption text-muted">{formatDateTime(run.startedAt)}</span>
                      </div>
                      {run.summary && <p className="mt-1 line-clamp-2 text-caption text-secondary">{run.summary}</p>}
                      {run.error && <p className="mt-1 text-caption text-danger">{run.error}</p>}
                      {run.outputFilePath && (
                        <p className="mt-1 font-mono text-caption text-muted">已写入：{run.outputFilePath}</p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {run.outputNoteId && onOpenNote && (
                        <button
                          type="button"
                          onClick={() => onOpenNote(run.outputNoteId!)}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-canvas px-2 text-caption text-brand-fg hover:bg-hover"
                        >
                          <span>查看笔记</span>
                          <ArrowUpRight size={12} />
                        </button>
                      )}
                      {run.outputThreadId && onOpenThread && (
                        <button
                          type="button"
                          onClick={() => onOpenThread(run.outputThreadId!)}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-canvas px-2 text-caption text-secondary hover:bg-hover hover:text-ink"
                        >
                          <span>打开对话</span>
                          <ArrowUpRight size={12} />
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {/* Tab 3：受控本地目录授权 */}
        {activeTab === 'directories' && (
          <div className="space-y-4">
            <p className="text-body-sm text-secondary">
              显式授权给 Knowria 访问的本机目录。对话工具仅能在授权边界内列出或读取文件；任何写入本机文件的操作都会先弹出确认卡片由你批准后才执行。
            </p>

            {canManageInstance && (
              <section className="space-y-3 rounded-2xl border border-line bg-surface p-4">
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={dirPathInput}
                    onChange={(e) => setDirPathInput(e.target.value)}
                    placeholder={isDesktopPicker ? '点击选择文件夹，或粘贴绝对路径' : '本机绝对路径，如 /Users/name/Documents/Reports'}
                    className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-canvas px-3 text-body-sm text-ink placeholder:text-muted outline-none focus:border-brand"
                  />
                  {isDesktopPicker && (
                    <button
                      type="button"
                      onClick={() => void handlePickDirectory()}
                      className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-line bg-canvas px-3 text-body-sm text-ink hover:bg-hover"
                    >
                      <FolderOpen size={14} className="text-secondary" />
                      <span>选择目录</span>
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={dirLabelInput}
                      onChange={(e) => setDirLabelInput(e.target.value)}
                      placeholder="别名（可选，默认目录名）"
                      className="h-8 w-44 rounded-lg border border-line bg-canvas px-2.5 text-label text-ink outline-none focus:border-brand"
                    />
                    <select
                      value={dirAccessMode}
                      onChange={(e) => setDirAccessMode(e.target.value as LocalDirectoryAccessMode)}
                      className="h-8 rounded-lg border border-line bg-canvas px-2 text-label text-ink outline-none"
                    >
                      <option value="read">仅允许读取</option>
                      <option value="read_write">允许读取和写入（写入需确认）</option>
                    </select>
                  </div>
                  <button
                    type="button"
                    disabled={!dirPathInput.trim() || addingDir}
                    onClick={() => void handleAddDirectory()}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-brand px-3.5 text-label font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-45"
                  >
                    {addingDir && <Loader2 size={12.5} className="animate-spin" />}
                    <span>授予权限</span>
                  </button>
                </div>
              </section>
            )}

            <section className="rounded-2xl border border-line bg-surface">
              {directories.length === 0 ? (
                <div className="px-6 py-10 text-center text-body-sm text-muted">
                  尚未授权任何本机目录。默认情况下 Knowria 不会直接读写你的本地文件系统。
                </div>
              ) : (
                <ul className="divide-y divide-line/60">
                  {directories.map((dir) => (
                    <li key={dir.id} className="flex items-center justify-between gap-3 px-4 py-3.5">
                      <div className="min-w-0 flex-1">
                        <div className="text-body-sm font-medium text-ink">{dir.label}</div>
                        <div className="mt-0.5 truncate font-mono text-caption text-muted" title={dir.folderPath}>
                          {dir.folderPath}
                        </div>
                      </div>
                      {canManageInstance && (
                        <div className="flex shrink-0 items-center gap-2">
                          <select
                            aria-label="目录权限级别"
                            value={dir.accessMode}
                            onChange={(e) => void handleToggleDirMode(dir, e.target.value as LocalDirectoryAccessMode)}
                            className="h-8 rounded-lg border border-line bg-canvas px-2 text-caption text-ink outline-none"
                          >
                            <option value="read">只读</option>
                            <option value="read_write">读写</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => void handleDeleteDir(dir)}
                            aria-label="撤销授权"
                            className="flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-danger"
                          >
                            <Trash2 size={13.5} />
                          </button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
