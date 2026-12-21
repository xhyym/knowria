import {
  BookOpen,
  ChevronsUpDown,
  FileText,
  MessageSquare,
  Moon,
  PanelLeftClose,
  Plus,
  Search,
  SlidersHorizontal,
  Sun,
  Trash2,
  UsersRound,
} from 'lucide-react';
import { useMemo } from 'react';
import { Button, Dropdown, Tag, Tooltip } from 'tdesign-react';
import type { DropdownOption } from 'tdesign-react';
import { cn } from '../../lib/cn';
import type {
  ActiveSection,
  ChatThreadSummary,
  ThemeMode,
  WorkspaceRecord,
} from '../../types/workspace';
import type { ThemePackId } from '../../themes/types';
import { SidebarCharmMascot } from '../mascot/MascotMounts';

interface SidebarProps {
  isOpen: boolean;
  isMacDesktop: boolean;
  canWrite: boolean;
  activeSection: ActiveSection;
  threads: ChatThreadSummary[];
  activeThreadId: string | null;
  threadTotal: number;
  knowledgeBaseCount: number;
  noteCount: number;
  activeTaskCount?: number;
  theme: ThemeMode;
  themePackId: ThemePackId;
  showSidebarCharm: boolean;
  isStreaming: boolean;
  onClose: () => void;
  onOpenAdmin: () => void;
  onOpenWardrobe: () => void;
  onOpenCommandPalette: () => void;
  onSelectSection: (section: ActiveSection) => void;
  onNewChat: () => void;
  onSelectThread: (threadId: string) => void;
  onDeleteThread: (threadId: string) => void;
  onToggleTheme: () => void;
  workspaces: WorkspaceRecord[];
  activeWorkspaceId: string;
  onSelectWorkspace: (workspaceId: string) => void;
}

type ThreadDateGroup = {
  label: string;
  items: ChatThreadSummary[];
};

function groupThreadsByDate(threads: ChatThreadSummary[]): ThreadDateGroup[] {
  const now = new Date();
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const startOfYesterday = startOfToday - 86_400_000;
  const startOfLast7Days = startOfToday - 7 * 86_400_000;

  const buckets: Record<'today' | 'yesterday' | 'week' | 'older', ChatThreadSummary[]> = {
    today: [],
    yesterday: [],
    week: [],
    older: [],
  };

  for (const thread of threads) {
    const ts = Date.parse(thread.updatedAt);
    if (!Number.isFinite(ts)) {
      buckets.older.push(thread);
    } else if (ts >= startOfToday) {
      buckets.today.push(thread);
    } else if (ts >= startOfYesterday) {
      buckets.yesterday.push(thread);
    } else if (ts >= startOfLast7Days) {
      buckets.week.push(thread);
    } else {
      buckets.older.push(thread);
    }
  }

  return [
    { label: '今天', items: buckets.today },
    { label: '昨天', items: buckets.yesterday },
    { label: '近 7 天', items: buckets.week },
    { label: '更早', items: buckets.older },
  ].filter((group) => group.items.length > 0);
}

export function Sidebar({
  isOpen,
  isMacDesktop,
  canWrite,
  activeSection,
  threads,
  activeThreadId,
  threadTotal,
  knowledgeBaseCount,
  noteCount,
  activeTaskCount = 0,
  theme,
  themePackId,
  showSidebarCharm,
  isStreaming,
  onClose,
  onOpenAdmin,
  onOpenWardrobe,
  onOpenCommandPalette,
  onSelectSection,
  onNewChat,
  onSelectThread,
  onDeleteThread,
  onToggleTheme,
  workspaces,
  activeWorkspaceId,
  onSelectWorkspace,
}: SidebarProps) {
  const shortcutModifier =
    isMacDesktop || /Mac|iPhone|iPad/iu.test(navigator.platform) ? '⌘' : 'Ctrl+';
  const activeWorkspace =
    workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0];
  const threadGroups = useMemo(() => groupThreadsByDate(threads), [threads]);

  if (!isOpen) {
    return null;
  }

  const workspaceDropdownOptions: DropdownOption[] = [
    ...workspaces.map((workspace) => ({
      content: (
        <div className="flex items-center justify-between gap-3 py-0.5">
          <span className="max-w-[140px] truncate text-body">{workspace.name}</span>
          <Tag size="small" variant="light">
            {workspace.kind === 'team' ? '团队' : '个人'}
          </Tag>
        </div>
      ),
      value: workspace.id,
      active: workspace.id === activeWorkspaceId,
    })),
    {
      content: (
        <div className="flex items-center gap-2 text-body-sm text-secondary">
          <UsersRound size={14} />
          <span>管理团队与工作区…</span>
        </div>
      ),
      value: '__manage_workspace__',
      divider: true,
    },
  ];

  const handleWorkspaceDropdown = (data: DropdownOption) => {
    const val = String(data.value ?? '');
    if (val === '__manage_workspace__') {
      onOpenAdmin();
      return;
    }
    if (val) {
      onSelectWorkspace(val);
    }
  };

  return (
    <aside className="fixed inset-y-0 left-0 z-40 flex h-full w-[min(288px,86vw)] shrink-0 flex-col border-r border-line bg-sidebar select-none md:relative md:z-auto md:w-[258px]">
      {isMacDesktop && <div className="drag-region h-9 shrink-0" />}

      {/* 顶栏：工作区切换 + 收起 */}
      <div
        className={cn(
          'drag-region flex h-14 shrink-0 items-center justify-between gap-1.5 px-3.5',
          isMacDesktop && 'h-11',
        )}
      >
        {workspaces.length > 0 ? (
          <Dropdown
            options={workspaceDropdownOptions}
            onClick={handleWorkspaceDropdown}
            trigger="click"
            minColumnWidth={220}
            placement="bottom-left"
          >
            <button
              type="button"
              className="no-drag flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-hover"
            >
              <img
                src="/knowria-app-icon.svg"
                alt="Knowria"
                className="h-6 w-6 shrink-0 rounded-control"
              />
              <span className="truncate text-body-lg font-semibold text-ink">
                {activeWorkspace ? activeWorkspace.name : 'Knowria'}
              </span>
              {activeWorkspace?.kind === 'team' && (
                <Tag size="small" variant="light">
                  团队
                </Tag>
              )}
              <ChevronsUpDown size={14} className="ml-auto shrink-0 text-muted" />
            </button>
          </Dropdown>
        ) : (
          <div className="no-drag flex items-center gap-2.5 px-2 py-1.5">
            <img
              src="/knowria-app-icon.svg"
              alt="Knowria"
              className="h-6 w-6 rounded-control"
            />
            <span className="text-body-lg font-semibold text-ink">Knowria</span>
          </div>
        )}

        <Tooltip content="收起侧边栏" placement="right">
          <Button
            variant="text"
            shape="square"
            size="small"
            className="no-drag shrink-0"
            onClick={onClose}
            aria-label="收起侧边栏"
            icon={<PanelLeftClose size={17} strokeWidth={1.75} className="text-secondary" />}
          />
        </Tooltip>
      </div>

      {/* 主操作：开启新对话 + 快捷搜索 */}
      <div className="flex items-center gap-2 px-3.5 pt-1 pb-3">
        {canWrite ? (
          <button
            type="button"
            onClick={onNewChat}
            className="flex h-9 flex-1 items-center justify-center gap-2 rounded-lg border border-line bg-surface px-3 text-body font-medium text-ink shadow-sm transition-colors hover:bg-hover"
          >
            <Plus size={15} strokeWidth={1.9} />
            <span>开启新对话</span>
          </button>
        ) : (
          <div className="flex h-9 flex-1 items-center justify-center rounded-lg bg-subtle text-body-sm text-muted">
            只读模式
          </div>
        )}

        <Tooltip content={`快速跳转 (${shortcutModifier}K)`} placement="bottom">
          <button
            type="button"
            onClick={onOpenCommandPalette}
            aria-label="快速跳转"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-secondary shadow-sm transition-colors hover:bg-hover hover:text-ink"
          >
            <Search size={15} strokeWidth={1.75} />
          </button>
        </Tooltip>
      </div>

      {/* 前台三大核心导航（统一 Lucide 1.75 线条规范） */}
      <nav aria-label="核心工作区" className="space-y-0.5 px-3">
        <button
          type="button"
          onClick={() => onSelectSection('chat')}
          className={cn(
            'flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-body transition-colors',
            activeSection === 'chat'
              ? 'bg-active font-medium text-ink'
              : 'text-secondary hover:bg-hover hover:text-ink',
          )}
        >
          <MessageSquare size={16} strokeWidth={1.75} />
          <span>智能对话</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectSection('knowledge')}
          className={cn(
            'flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-body transition-colors',
            activeSection === 'knowledge'
              ? 'bg-active font-medium text-ink'
              : 'text-secondary hover:bg-hover hover:text-ink',
          )}
        >
          <BookOpen size={16} strokeWidth={1.75} />
          <span>知识库</span>
          {knowledgeBaseCount > 0 && (
            <span className="ml-auto text-label tabular-nums text-muted">
              {knowledgeBaseCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => onSelectSection('notes')}
          className={cn(
            'flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-body transition-colors',
            activeSection === 'notes'
              ? 'bg-active font-medium text-ink'
              : 'text-secondary hover:bg-hover hover:text-ink',
          )}
        >
          <FileText size={16} strokeWidth={1.75} />
          <span>笔记</span>
          {noteCount > 0 && (
            <span className="ml-auto rounded-full bg-subtle px-2 py-0.5 text-label tabular-nums text-secondary">
              {noteCount}
            </span>
          )}
        </button>
      </nav>

      {/* 最近对话列表（按日期分组） */}
      <div className="mt-5 flex min-h-0 flex-1 flex-col px-3">
        <div className="flex items-center justify-between px-3 pb-2 text-label font-medium text-muted">
          <span>最近对话</span>
          {threadTotal > 0 && (
            <span className="tabular-nums text-label text-muted">{threadTotal}</span>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
          {threads.length === 0 ? (
            <p className="px-3 py-2 text-body-sm text-muted">
              发送提问后，历史对话会保存在这里
            </p>
          ) : (
            <div className="space-y-3">
              {threadGroups.map((group) => (
                <div key={group.label}>
                  <div className="px-3 pb-1 text-label font-medium text-muted/85">
                    {group.label}
                  </div>
                  <div className="space-y-0.5">
                    {group.items.map((thread) => {
                      const isSelected =
                        activeSection === 'chat' && activeThreadId === thread.id;
                      return (
                        <div
                          key={thread.id}
                          className={cn(
                            'group flex h-9 items-center rounded-xl px-3 text-body transition-colors',
                            isSelected
                              ? 'bg-active font-medium text-ink'
                              : 'text-secondary hover:bg-hover hover:text-ink',
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => onSelectThread(thread.id)}
                            className="min-w-0 flex-1 truncate text-left"
                            title={thread.title}
                          >
                            {thread.title}
                          </button>
                          {canWrite && (
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                onDeleteThread(thread.id);
                              }}
                              aria-label={`删除对话 ${thread.title}`}
                              className="ml-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted opacity-0 transition-opacity hover:bg-surface hover:text-ink group-hover:opacity-100"
                            >
                              <Trash2 size={13.5} strokeWidth={1.75} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
          {threadTotal > threads.length && (
            <button
              type="button"
              onClick={onOpenCommandPalette}
              className="mt-2 w-full rounded-xl px-3 py-2 text-left text-body-sm text-muted transition-colors hover:bg-hover hover:text-ink"
            >
              搜索全部 {threadTotal} 条对话 ({shortcutModifier}K)
            </button>
          )}
        </div>
      </div>

      {/* 可选玩偶挂件（默认关闭，用户可在后台外观里开启） */}
      {showSidebarCharm && (
        <SidebarCharmMascot
          packId={themePackId}
          isStreaming={isStreaming}
          onOpenWardrobe={onOpenWardrobe}
        />
      )}

      {/* 底部：独立的「管理后台」入口 + 浅/深切换 */}
      <div className="border-t border-line px-3 py-2.5">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onOpenAdmin}
            className="flex h-9 flex-1 items-center gap-2.5 rounded-lg px-2.5 text-body text-secondary transition-colors hover:bg-hover hover:text-ink"
          >
            <SlidersHorizontal size={15.5} strokeWidth={1.75} />
            <span className="truncate">管理后台</span>
            {activeTaskCount > 0 && (
              <span className="ml-auto rounded-full bg-subtle px-1.5 py-0.5 text-caption tabular-nums text-secondary">
                {activeTaskCount}
              </span>
            )}
          </button>

          <Tooltip content={theme === 'dark' ? '切换浅色模式' : '切换深色模式'} placement="top">
            <Button
              variant="text"
              shape="square"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? '切换浅色模式' : '切换深色模式'}
              icon={
                theme === 'dark' ? (
                  <Sun size={16} strokeWidth={1.8} className="text-secondary" />
                ) : (
                  <Moon size={16} strokeWidth={1.8} className="text-secondary" />
                )
              }
            />
          </Tooltip>
        </div>
      </div>
    </aside>
  );
}
