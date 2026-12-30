import { motion } from 'framer-motion';
import {
  BookOpen,
  ChevronsUpDown,
  FileText,
  Layers,
  MessageSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings2,
  Sun,
  Trash2,
  UsersRound,
} from 'lucide-react';
import { useMemo } from 'react';
import { Button, Dropdown, Tag, Tooltip } from 'tdesign-react';
import type { DropdownOption } from 'tdesign-react';
import { cn } from '../../lib/cn';
import { NAV_PILL_SPRING } from '../../lib/motion';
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
  spaceCount?: number;
  knowledgeBaseCount: number;
  noteCount: number;
  activeTaskCount?: number;
  theme: ThemeMode;
  themePackId: ThemePackId;
  showSidebarCharm: boolean;
  isStreaming: boolean;
  streamingThreadIds?: string[];
  onOpen: () => void;
  onClose: () => void;
  onOpenSettings: () => void;
  onManageWorkspace: () => void;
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
  spaceCount = 0,
  knowledgeBaseCount,
  noteCount,
  activeTaskCount = 0,
  theme,
  themePackId,
  showSidebarCharm,
  isStreaming,
  streamingThreadIds,
  onOpen,
  onClose,
  onOpenSettings,
  onManageWorkspace,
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

  const navItems: Array<{
    id: ActiveSection;
    label: string;
    icon: typeof MessageSquare;
    count?: number;
  }> = [
    { id: 'chat', label: '智能对话', icon: MessageSquare },
    { id: 'spaces', label: '空间', icon: Layers, count: spaceCount },
    { id: 'knowledge', label: '知识库', icon: BookOpen, count: knowledgeBaseCount },
    { id: 'notes', label: '笔记', icon: FileText, count: noteCount },
  ];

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
      onManageWorkspace();
      return;
    }
    if (val) {
      onSelectWorkspace(val);
    }
  };

  return (
    <aside
      className={cn(
        'h-full shrink-0 flex-col overflow-hidden bg-sidebar select-none transition-[width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]',
        isOpen
          ? 'fixed inset-y-0 left-0 z-40 flex w-[min(288px,86vw)] md:relative md:z-auto md:w-[258px]'
          : isMacDesktop
            ? 'hidden items-center md:flex md:w-[76px]'
            : 'hidden items-center md:flex md:w-[60px]',
      )}
    >
      {!isOpen ? (
        <motion.div
          key="sidebar-rail"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.16, ease: 'easeOut' }}
          className="flex h-full w-full flex-col items-center"
        >
        {isMacDesktop && <div className="drag-region h-10 shrink-0" />}

        {/* 顶部：品牌图标 + 展开侧边栏 */}
        <div
          className={cn(
            'drag-region flex shrink-0 flex-col items-center gap-1.5 pt-2.5 pb-2',
            isMacDesktop && 'pt-1',
          )}
        >
          <Tooltip content="展开侧边栏" placement="right">
            <button
              type="button"
              onClick={onOpen}
              aria-label="展开侧边栏"
              className="no-drag group relative flex h-9 w-9 items-center justify-center rounded-xl transition-colors hover:bg-hover"
            >
              <img
                src="/knowria-app-icon.svg"
                alt="Knowria"
                className="h-6 w-6 rounded-control transition-opacity group-hover:opacity-0"
              />
              <PanelLeftOpen
                size={17}
                strokeWidth={1.75}
                className="absolute text-ink opacity-0 transition-opacity group-hover:opacity-100"
              />
            </button>
          </Tooltip>

          {canWrite && (
            <Tooltip content="开启新对话" placement="right">
              <button
                type="button"
                onClick={onNewChat}
                aria-label="开启新对话"
                className="no-drag flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-surface text-ink shadow-sm transition-colors hover:bg-hover"
              >
                <Plus size={16} strokeWidth={1.9} />
              </button>
            </Tooltip>
          )}

          <Tooltip content={`快速跳转 (${shortcutModifier}K)`} placement="right">
            <button
              type="button"
              onClick={onOpenCommandPalette}
              aria-label="快速跳转"
              className="no-drag flex h-9 w-9 items-center justify-center rounded-xl text-secondary transition-colors hover:bg-hover hover:text-ink"
            >
              <Search size={16} strokeWidth={1.75} />
            </button>
          </Tooltip>
        </div>

        <div className="my-1.5 h-px w-7 bg-line" />

        {/* 核心三大功能切换轨 */}
        <nav aria-label="核心工作区快捷切换" className="flex flex-col items-center gap-1 py-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            const tooltipText =
              item.count && item.count > 0 ? `${item.label} (${item.count})` : item.label;
            return (
              <Tooltip key={item.id} content={tooltipText} placement="right">
                <button
                  type="button"
                  onClick={() => onSelectSection(item.id)}
                  aria-label={item.label}
                  aria-current={isActive ? 'page' : undefined}
                  className={cn(
                    'relative flex h-9 w-9 items-center justify-center rounded-xl transition-colors',
                    isActive
                      ? 'text-brand-fg'
                      : 'text-muted hover:bg-hover hover:text-ink',
                  )}
                >
                  {isActive && (
                    <motion.span
                      layoutId="sidebar-rail-pill"
                      transition={NAV_PILL_SPRING}
                      className="absolute inset-0 rounded-xl bg-brand-soft"
                    />
                  )}
                  <Icon size={17} strokeWidth={1.75} className="relative z-10" />
                </button>
              </Tooltip>
            );
          })}
        </nav>

        <div className="flex-1" />

        {/* 底部：设置 + 浅/深切换 */}
        <div className="flex flex-col items-center gap-1 border-t border-line py-2.5">
          <Tooltip
            content={activeTaskCount > 0 ? `设置 (${activeTaskCount} 个后台任务进行中)` : '设置'}
            placement="right"
          >
            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="设置"
              className="relative flex h-9 w-9 items-center justify-center rounded-xl text-muted transition-colors hover:bg-hover hover:text-ink"
            >
              <Settings2 size={16.5} strokeWidth={1.75} />
              {activeTaskCount > 0 && (
                <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-sidebar" />
              )}
            </button>
          </Tooltip>

          <Tooltip content={theme === 'dark' ? '切换浅色模式' : '切换深色模式'} placement="right">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? '切换浅色模式' : '切换深色模式'}
              className="flex h-9 w-9 items-center justify-center rounded-xl text-muted transition-colors hover:bg-hover hover:text-ink"
            >
              {theme === 'dark' ? (
                <Sun size={16.5} strokeWidth={1.75} />
              ) : (
                <Moon size={16.5} strokeWidth={1.75} />
              )}
            </button>
          </Tooltip>
        </div>
        </motion.div>
      ) : (
        <motion.div
          key="sidebar-full"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.16, ease: 'easeOut' }}
          className="flex h-full w-full flex-col"
        >
      {isMacDesktop && <div className="drag-region h-10 shrink-0" />}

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
            size="medium"
            className="no-drag h-9 w-9 shrink-0"
            onClick={onClose}
            aria-label="收起侧边栏"
            icon={<PanelLeftClose size={17} strokeWidth={1.75} className="text-secondary" />}
          />
        </Tooltip>
      </div>

      {/* 主操作：轻量文本行搜索 + 开启新对话 */}
      <div className="space-y-0.5 px-3 pt-1 pb-2">
        <Tooltip content={`快速跳转 (${shortcutModifier}K)`} placement="right">
          <button
            type="button"
            onClick={onOpenCommandPalette}
            aria-label="快速跳转"
            className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-body text-secondary transition-colors hover:bg-hover hover:text-ink"
          >
            <Search size={16} strokeWidth={1.75} className="shrink-0 text-muted" />
            <span className="flex-1 text-left">搜索</span>
            <span className="text-caption font-normal text-muted">{shortcutModifier}K</span>
          </button>
        </Tooltip>

        {canWrite ? (
          <button
            type="button"
            onClick={onNewChat}
            className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-body font-medium text-ink transition-colors hover:bg-hover"
          >
            <Plus size={16} strokeWidth={1.85} className="shrink-0 text-muted" />
            <span>开启新对话</span>
          </button>
        ) : (
          <div className="flex h-9 items-center px-2.5 text-body-sm text-muted">只读模式</div>
        )}
      </div>

      {/* 前台三大核心导航 */}
      <nav aria-label="核心工作区" className="mt-1 space-y-1 px-3">
        {navItems.map((item, index) => {
          const Icon = item.icon;
          const isActive = activeSection === item.id;
          const iconColor = [
            'text-brand-fg',
            'text-[#c47a12] dark:text-[#e5a44b]',
            'text-[#0f8a7e] dark:text-[#4ecdc4]',
          ][index] ?? 'text-muted';
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectSection(item.id)}
              className={cn(
                'group relative flex h-10 w-full items-center gap-3 rounded-xl px-3 text-[14px] transition-colors',
                isActive
                  ? 'bg-active font-medium text-ink'
                  : 'text-secondary hover:bg-hover hover:text-ink',
              )}
            >
              <Icon
                size={17}
                strokeWidth={isActive ? 1.95 : 1.75}
                className={cn('relative z-10 shrink-0 transition-colors', isActive ? iconColor : 'text-muted group-hover:text-secondary')}
              />
              <span className="relative z-10">{item.label}</span>
              {isActive && (
                <span className="relative z-10 ml-auto h-1.5 w-1.5 rounded-full bg-brand-fg/70" />
              )}
            </button>
          );
        })}
      </nav>

      {/* 最近对话列表（按日期分组） */}
      <div className="mt-6 flex min-h-0 flex-1 flex-col px-3">
        <div className="flex items-center gap-2 px-3 pb-2 text-[12px] font-medium text-muted">
          <span>最近对话</span>
          <span className="ml-auto flex items-center gap-1.5">
            {threadTotal > 0 && (
              <span className="rounded-md bg-subtle px-1.5 py-0.5 text-[11px] tabular-nums text-muted">{threadTotal}</span>
            )}
          </span>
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
                            'group flex h-10 items-center gap-2.5 rounded-xl px-3 text-[13.5px] transition-colors',
                            isSelected
                              ? 'bg-active font-medium text-ink'
                              : 'text-secondary hover:bg-hover hover:text-ink',
                          )}
                        >
                          {streamingThreadIds?.includes(thread.id) ? (
                            <span className="flex h-4 w-4 shrink-0 items-center justify-center" title="正在后台生成回答…">
                              <span className="h-3 w-3 animate-spin rounded-full border-2 border-brand-fg/30 border-t-brand-fg" />
                            </span>
                          ) : (
                            <span className={cn('h-2 w-2 shrink-0 rounded-full', isSelected ? 'bg-brand-fg' : 'bg-muted/35')} />
                          )}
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

      {/* 底部：设置入口 + 浅/深切换 */}
      <div className="flex h-[56px] shrink-0 items-center px-3 py-2.5">
        <div className="flex h-9 w-full items-center gap-1">
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="设置"
            className="group flex h-9 flex-1 items-center gap-2.5 rounded-lg px-2.5 text-body text-secondary transition-colors hover:bg-hover hover:text-ink"
          >
            <Settings2
              size={16}
              strokeWidth={1.75}
              className="shrink-0 text-muted transition-colors group-hover:text-secondary"
            />
            <span className="truncate">设置</span>
            {activeTaskCount > 0 && (
              <span className="ml-auto rounded-full bg-subtle px-1.5 py-0.5 text-caption font-medium tabular-nums text-secondary">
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
                  <Sun size={16} strokeWidth={1.75} className="text-muted hover:text-ink" />
                ) : (
                  <Moon size={16} strokeWidth={1.75} className="text-muted hover:text-ink" />
                )
              }
            />
          </Tooltip>
        </div>
      </div>
        </motion.div>
      )}
    </aside>
  );
}
