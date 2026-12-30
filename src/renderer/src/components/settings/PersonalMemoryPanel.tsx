import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Loader2, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { Switch } from 'tdesign-react';
import type { UserMemoryCategory, UserMemoryItem, UserMemoryStore } from '../../../../shared/contracts';
import { api } from '../../lib/api';
import { confirmAction } from '../ui/ConfirmDialogHost';
import { notifyError, notifySuccess } from '../../lib/notify';
import { cn } from '../../lib/cn';

const CATEGORY_OPTIONS: Array<{ value: UserMemoryCategory; label: string }> = [
  { value: 'preference', label: '偏好习惯' },
  { value: 'profile', label: '背景信息' },
  { value: 'project', label: '进行中的事' },
  { value: 'rule', label: '常用规则' },
];

const CATEGORY_LABEL_MAP: Record<UserMemoryCategory, string> = {
  preference: '偏好习惯',
  profile: '背景信息',
  project: '进行中的事',
  rule: '常用规则',
};

function formatShortDate(iso: string): string {
  const timestamp = Date.parse(iso);
  if (Number.isNaN(timestamp)) return '';
  const date = new Date(timestamp);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${month}-${day}`;
}

export function PersonalMemoryPanel() {
  const [store, setStore] = useState<UserMemoryStore>({
    enabled: true,
    autoExtract: true,
    items: [],
    updatedAt: '',
  });
  const [loading, setLoading] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);

  const [filterCategory, setFilterCategory] = useState<'all' | UserMemoryCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [newCategory, setNewCategory] = useState<UserMemoryCategory>('preference');
  const [newContent, setNewContent] = useState('');
  const [adding, setAdding] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editCategory, setEditCategory] = useState<UserMemoryCategory>('preference');
  const [editContent, setEditContent] = useState('');
  const [busyItemId, setBusyItemId] = useState<string | null>(null);

  const loadMemory = useCallback(async () => {
    try {
      const data = await api.getUserMemory({ silent: true });
      setStore(data);
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '读取个人记忆失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMemory();
  }, [loadMemory]);

  const handleToggleSetting = async (field: 'enabled' | 'autoExtract', nextValue: boolean) => {
    const previous = store;
    setStore({ ...store, [field]: nextValue });
    setSavingSettings(true);
    try {
      const updated = await api.updateUserMemorySettings({ [field]: nextValue }, { silent: true });
      setStore(updated);
    } catch (error) {
      setStore(previous);
      notifyError(error instanceof Error ? error.message : '保存设置失败');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleAdd = async () => {
    const content = newContent.trim();
    if (!content || adding) return;
    setAdding(true);
    try {
      const result = await api.addUserMemoryItem({ category: newCategory, content });
      setStore(result.store);
      setNewContent('');
      notifySuccess('已添加到个人记忆');
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '添加失败');
    } finally {
      setAdding(false);
    }
  };

  const startEdit = (item: UserMemoryItem) => {
    setEditingId(item.id);
    setEditCategory(item.category);
    setEditContent(item.content);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditContent('');
  };

  const commitEdit = async (itemId: string) => {
    const content = editContent.trim();
    if (!content) return;
    setBusyItemId(itemId);
    try {
      const result = await api.updateUserMemoryItem(itemId, { content, category: editCategory });
      setStore(result.store);
      setEditingId(null);
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '更新失败');
    } finally {
      setBusyItemId(null);
    }
  };

  const handleToggleItem = async (item: UserMemoryItem, enabled: boolean) => {
    setBusyItemId(item.id);
    try {
      const result = await api.updateUserMemoryItem(item.id, { enabled });
      setStore(result.store);
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '更新状态失败');
    } finally {
      setBusyItemId(null);
    }
  };

  const handleDeleteItem = async (item: UserMemoryItem) => {
    const confirmed = await confirmAction({
      title: '删除这条记录？',
      description: item.content,
      confirmText: '删除',
      danger: true,
    });
    if (!confirmed) return;
    setBusyItemId(item.id);
    try {
      const result = await api.deleteUserMemoryItem(item.id);
      setStore(result.store);
      if (editingId === item.id) cancelEdit();
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '删除失败');
    } finally {
      setBusyItemId(null);
    }
  };

  const handleClearAll = async () => {
    if (store.items.length === 0) return;
    const confirmed = await confirmAction({
      title: '清空全部个人记忆？',
      description: `将删除当前账号下的全部 ${store.items.length} 条记录，此操作不可撤销。`,
      confirmText: '全部清空',
      danger: true,
    });
    if (!confirmed) return;
    try {
      const updated = await api.clearUserMemoryItems();
      setStore(updated);
      notifySuccess('已清空个人记忆');
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '清空失败');
    }
  };

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return store.items.filter((item) => {
      if (filterCategory !== 'all' && item.category !== filterCategory) return false;
      if (q && !item.content.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [store.items, filterCategory, searchQuery]);

  const activeCount = useMemo(
    () => store.items.filter((item) => item.enabled).length,
    [store.items],
  );

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 py-20 text-body-sm text-muted">
        <Loader2 size={16} className="animate-spin" />
        <span>正在读取个人记忆…</span>
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
      <div className="mx-auto w-full max-w-[760px] space-y-4">
        <div className="flex items-center justify-between gap-3 pb-1">
          <p className="text-body-sm text-secondary">
            记录你的背景、表达习惯与正在推进的事。开启后会在新对话中自然参考，所有记录仅归当前账号所有。
          </p>
          <span className="shrink-0 text-label tabular-nums text-muted">
            {savingSettings ? '保存中…' : `已启用 ${activeCount} / ${store.items.length} 条`}
          </span>
        </div>

        {/* 开关区 */}
        <section className="divide-y divide-line/70 rounded-2xl border border-line bg-surface px-5 py-4">
          <div className="flex items-start justify-between gap-6 pb-4">
            <div className="min-w-0 flex-1">
              <div className="text-body font-medium text-ink">对话中参考个人记忆</div>
              <p className="mt-1.5 text-body-sm leading-relaxed text-muted">
                开启后，新对话会自动带入下方已启用的记录，避免每次重新交代背景。关闭时完全不注入。
              </p>
            </div>
            <div className="shrink-0 pt-0.5">
              <Switch
                value={store.enabled}
                onChange={(value) => void handleToggleSetting('enabled', Boolean(value))}
                aria-label="对话中参考个人记忆"
                label={['', '']}
              />
            </div>
          </div>

          <div className={cn('flex items-start justify-between gap-6 pt-4', !store.enabled && 'opacity-55')}>
            <div className="min-w-0 flex-1">
              <div className="text-body font-medium text-ink">对话后自动整理记录</div>
              <p className="mt-1.5 text-body-sm leading-relaxed text-muted">
                每轮对话完成后在后台静默整理值得长期记住的偏好与项目背景，不阻塞回复，也不会保存密码或密钥。
              </p>
            </div>
            <div className="shrink-0 pt-0.5">
              <Switch
                value={store.autoExtract}
                disabled={!store.enabled}
                onChange={(value) => void handleToggleSetting('autoExtract', Boolean(value))}
                aria-label="对话后自动整理记录"
                label={['', '']}
              />
            </div>
          </div>
        </section>

        {/* 新增条目 */}
        <section className="rounded-2xl border border-line bg-surface p-4">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <select
              aria-label="记忆分类"
              value={newCategory}
              onChange={(event) => setNewCategory(event.target.value as UserMemoryCategory)}
              className="h-9 shrink-0 rounded-lg border border-line bg-canvas px-2.5 text-body-sm text-ink outline-none transition-colors focus:border-brand"
            >
              {CATEGORY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={newContent}
              maxLength={220}
              onChange={(event) => setNewContent(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void handleAdd();
                }
              }}
              placeholder="例如：回答尽量直接给结论，代码示例默认使用 TypeScript"
              className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-canvas px-3 text-body-sm text-ink placeholder:text-muted outline-none transition-colors focus:border-brand"
            />
            <button
              type="button"
              disabled={!newContent.trim() || adding}
              onClick={() => void handleAdd()}
              className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-brand px-3.5 text-body-sm font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {adding ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
              <span>添加</span>
            </button>
          </div>
        </section>

        {/* 筛选与列表 */}
        <section className="rounded-2xl border border-line bg-surface">
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-line/70 px-4 py-3">
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => setFilterCategory('all')}
                className={cn(
                  'rounded-md px-2.5 py-1 text-label transition-colors',
                  filterCategory === 'all'
                    ? 'bg-brand-soft font-medium text-brand-fg'
                    : 'text-secondary hover:bg-hover hover:text-ink',
                )}
              >
                全部
              </button>
              {CATEGORY_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setFilterCategory(opt.value)}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-label transition-colors',
                    filterCategory === opt.value
                      ? 'bg-brand-soft font-medium text-brand-fg'
                      : 'text-secondary hover:bg-hover hover:text-ink',
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <div className="relative">
                <Search size={13} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="搜索记录"
                  className="h-8 w-40 rounded-lg border border-line bg-canvas pr-2.5 pl-7 text-label text-ink placeholder:text-muted outline-none transition-colors focus:border-brand"
                />
              </div>
              {store.items.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleClearAll()}
                  className="h-8 rounded-lg px-2.5 text-label text-muted transition-colors hover:bg-hover hover:text-danger"
                >
                  清空
                </button>
              )}
            </div>
          </div>

          {filteredItems.length === 0 ? (
            <div className="px-6 py-12 text-center text-body-sm text-muted">
              {store.items.length === 0
                ? '还没有记录。你可以在上方手动写下常用偏好，或保持自动整理开启，在日常对话中逐步积累。'
                : '当前筛选条件下没有匹配的记录。'}
            </div>
          ) : (
            <ul className="divide-y divide-line/60">
              {filteredItems.map((item) => {
                const isEditing = editingId === item.id;
                const isBusy = busyItemId === item.id;
                return (
                  <li
                    key={item.id}
                    className={cn(
                      'group flex items-start gap-3 px-4 py-3 transition-colors hover:bg-hover/40',
                      !item.enabled && !isEditing && 'opacity-55',
                    )}
                  >
                    {isEditing ? (
                      <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center">
                        <select
                          aria-label="编辑记忆分类"
                          value={editCategory}
                          onChange={(event) => setEditCategory(event.target.value as UserMemoryCategory)}
                          className="h-8 shrink-0 rounded-lg border border-line bg-canvas px-2 text-label text-ink outline-none focus:border-brand"
                        >
                          {CATEGORY_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          value={editContent}
                          maxLength={220}
                          autoFocus
                          onChange={(event) => setEditContent(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                              event.preventDefault();
                              void commitEdit(item.id);
                            } else if (event.key === 'Escape') {
                              cancelEdit();
                            }
                          }}
                          className="h-8 min-w-0 flex-1 rounded-lg border border-brand bg-canvas px-2.5 text-body-sm text-ink outline-none"
                        />
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            disabled={!editContent.trim() || isBusy}
                            onClick={() => void commitEdit(item.id)}
                            aria-label="保存修改"
                            className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand text-white transition-opacity hover:opacity-90 disabled:opacity-45"
                          >
                            <Check size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={cancelEdit}
                            aria-label="取消修改"
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink"
                          >
                            <X size={14} />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="min-w-0 flex-1">
                          <div className="text-body-sm leading-relaxed text-ink">{item.content}</div>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-caption text-muted">
                            <span className="rounded bg-subtle px-1.5 py-0.5 text-secondary">
                              {CATEGORY_LABEL_MAP[item.category]}
                            </span>
                            <span>{item.source === 'auto' ? '自动整理' : '手动添加'}</span>
                            <span>{formatShortDate(item.updatedAt)}</span>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5 pt-0.5">
                          <Switch
                            size="small"
                            value={item.enabled}
                            disabled={isBusy || !store.enabled}
                            onChange={(value) => void handleToggleItem(item, Boolean(value))}
                            aria-label={item.enabled ? '暂停这条记忆' : '启用这条记忆'}
                            label={['', '']}
                          />
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => startEdit(item)}
                            aria-label="编辑"
                            className="flex h-7 w-7 items-center justify-center rounded-md text-muted opacity-0 transition-opacity hover:bg-hover hover:text-ink group-hover:opacity-100 focus:opacity-100"
                          >
                            <Pencil size={13} />
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDeleteItem(item)}
                            aria-label="删除"
                            className="flex h-7 w-7 items-center justify-center rounded-md text-muted opacity-0 transition-opacity hover:bg-hover hover:text-danger group-hover:opacity-100 focus:opacity-100"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
