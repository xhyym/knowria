import {
  BookOpen,
  Activity,
  FileText,
  ListTodo,
  MessageSquare,
  Moon,
  PanelLeftClose,
  Plus,
  Search,
  Settings,
  Sun,
  Trash2,
  UsersRound,
} from 'lucide-react';
import { cn } from '../../lib/cn';
import type { ActiveSection, ChatThreadSummary, ThemeMode, WorkspaceRecord } from '../../types/workspace';

interface SidebarProps {
  isOpen: boolean;
  isMacDesktop: boolean;
  serverOnline: boolean;
  canManageInstance: boolean;
  canWrite: boolean;
  activeSection: ActiveSection;
  threads: ChatThreadSummary[];
  activeThreadId: string | null;
  threadTotal: number;
  knowledgeBaseCount: number;
  noteCount: number;
  theme: ThemeMode;
  onClose: () => void;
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

export function Sidebar({
  isOpen,
  isMacDesktop,
  serverOnline,
  canManageInstance,
  canWrite,
  activeSection,
  threads,
  activeThreadId,
  threadTotal,
  knowledgeBaseCount,
  noteCount,
  theme,
  onClose,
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
  const canOpenSettings = canManageInstance || Boolean(window.knowriaDesktop);
  const shortcutModifier = isMacDesktop || /Mac|iPhone|iPad/iu.test(navigator.platform) ? '⌘' : 'Ctrl+';
  if (!isOpen) {
    return null;
  }

  return (
    <aside className="fixed inset-y-0 left-0 z-40 flex h-full w-[min(292px,88vw)] shrink-0 flex-col border-r border-line bg-sidebar shadow-[0_16px_40px_rgba(0,0,0,0.16)] select-none md:relative md:z-auto md:h-full md:w-[252px] md:shadow-none">
      {isMacDesktop && <div className="drag-region h-9 shrink-0" />}

      {/* 顶栏：品牌 + 收起 */}
      <div
        className={cn(
          'drag-region flex h-12 shrink-0 items-center justify-between px-3.5',
          isMacDesktop && 'h-10',
        )}
      >
        {canWrite ? <button
          type="button"
          onClick={onNewChat}
          className="no-drag flex items-center gap-2 rounded-lg px-1.5 py-1 text-left transition-colors hover:bg-hover"
        >
          <img
            src="/knowria-app-icon.svg"
            alt="Knowria"
            className="h-5 w-5 rounded-[6px]"
          />
          <span className="text-[14px] font-semibold tracking-[-0.02em] text-ink">
            Knowria
          </span>
        </button> : <div className="flex items-center gap-2 px-1.5 py-1 text-left">
          <img src="/knowria-app-icon.svg" alt="Knowria" className="h-5 w-5 rounded-[6px]" />
          <span className="text-[14px] font-semibold tracking-[-0.02em] text-ink">Knowria</span>
        </div>}

        <button
          type="button"
          onClick={onClose}
          aria-label="收起侧边栏"
          title="收起侧边栏"
          className="no-drag flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-ink"
        >
          <PanelLeftClose size={16} strokeWidth={1.75} />
        </button>
      </div>

      {workspaces.length > 0 && (
        <div className="px-3 pb-2">
          <label htmlFor="workspace-selector" className="block text-[10px] font-medium uppercase tracking-[0.08em] text-muted">当前工作区</label>
          <select
            id="workspace-selector"
            value={activeWorkspaceId}
            onChange={(event) => onSelectWorkspace(event.target.value)}
            className="mt-1 h-8 w-full rounded-lg border border-line bg-surface px-2 text-[12px] text-ink outline-none focus:border-line-strong"
          >
            {workspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.kind === 'team' ? '团队' : '个人'} · {workspace.name}</option>)}
          </select>
        </div>
      )}

      {/* 主操作 + 快捷搜索 */}
      <div className="space-y-1.5 px-3 pt-1 pb-2">
        {canWrite && <button
          type="button"
          onClick={onNewChat}
          className="flex h-9 w-full items-center gap-2 rounded-lg border border-line-strong/80 bg-surface px-3 text-[13px] font-medium text-ink shadow-[0_1px_2px_rgba(0,0,0,0.02)] transition-colors hover:bg-hover"
        >
          <Plus size={15} strokeWidth={2} />
          <span>新对话</span>
          <span className="ml-auto text-[11px] font-normal text-muted">{shortcutModifier}N</span>
        </button>}

        <button
          type="button"
          onClick={onOpenCommandPalette}
          className="flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-[12.5px] text-muted transition-colors hover:bg-hover hover:text-ink"
        >
          <Search size={14} strokeWidth={1.8} />
          <span>快速跳转...</span>
          <span className="ml-auto text-[11px] text-muted">{shortcutModifier}K</span>
        </button>
      </div>

      {/* 核心功能区 */}
      <nav aria-label="功能导航" className="space-y-0.5 px-3 py-1">
        <button
          type="button"
          onClick={() => onSelectSection('chat')}
          className={cn(
            'flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13.5px] transition-colors',
            activeSection === 'chat'
              ? 'bg-active font-medium text-ink'
              : 'text-secondary hover:bg-hover hover:text-ink',
          )}
        >
          <MessageSquare size={15} strokeWidth={1.8} />
          <span>对话</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectSection('knowledge')}
          className={cn(
            'flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13.5px] transition-colors',
            activeSection === 'knowledge'
              ? 'bg-active font-medium text-ink'
              : 'text-secondary hover:bg-hover hover:text-ink',
          )}
        >
          <BookOpen size={15} strokeWidth={1.8} />
          <span>知识库</span>
          <span className="ml-auto text-[11.5px] tabular-nums text-muted">
            {knowledgeBaseCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onSelectSection('notes')}
          className={cn(
            'flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13.5px] transition-colors',
            activeSection === 'notes'
              ? 'bg-active font-medium text-ink'
              : 'text-secondary hover:bg-hover hover:text-ink',
          )}
        >
          <FileText size={15} strokeWidth={1.8} />
          <span>笔记</span>
          <span className="ml-auto text-[11.5px] tabular-nums text-muted">
            {noteCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onSelectSection('tasks')}
          className={cn(
            'flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13.5px] transition-colors',
            activeSection === 'tasks'
              ? 'bg-active font-medium text-ink'
              : 'text-secondary hover:bg-hover hover:text-ink',
          )}
        >
          <ListTodo size={15} strokeWidth={1.8} />
          <span>任务中心</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectSection('workspace')}
          className={cn(
            'flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13.5px] transition-colors',
            activeSection === 'workspace'
              ? 'bg-active font-medium text-ink'
              : 'text-secondary hover:bg-hover hover:text-ink',
          )}
        >
          <UsersRound size={15} strokeWidth={1.8} />
          <span>团队与空间</span>
          <span className="ml-auto text-[11.5px] tabular-nums text-muted">
            {workspaces.filter((workspace) => workspace.kind === 'team').length || ''}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onSelectSection('harness')}
          className={cn(
            'flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13.5px] transition-colors',
            activeSection === 'harness'
              ? 'bg-active font-medium text-ink'
              : 'text-secondary hover:bg-hover hover:text-ink',
          )}
        >
          <Activity size={15} strokeWidth={1.8} />
          <span>运行记录</span>
        </button>
      </nav>

      {/* 最近对话列表 */}
      <div className="mt-4 flex min-h-0 flex-1 flex-col px-3">
        <div className="px-2.5 pb-1.5 text-[11px] font-medium tracking-[0.02em] text-muted">
          最近对话{threadTotal > 0 && <span className="ml-1 tabular-nums">{threadTotal}</span>}
        </div>

        <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto pr-0.5">
          {threads.length === 0 ? (
            <p className="px-2.5 py-2 text-[12px] text-muted/80">
              开始提问后，对话会保存在这里
            </p>
          ) : (
            threads.map((thread) => {
              const isSelected =
                activeSection === 'chat' && activeThreadId === thread.id;
              return (
                <div
                  key={thread.id}
                  className={cn(
                    'group flex h-8 items-center rounded-lg px-2.5 text-[13px] transition-colors',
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
                  {canWrite && <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      onDeleteThread(thread.id);
                    }}
                    aria-label={`删除对话 ${thread.title}`}
                    className="ml-1 flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted opacity-100 transition-opacity hover:text-ink md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
                  >
                    <Trash2 size={13} strokeWidth={1.75} />
                  </button>}
                </div>
              );
            })
          )}
        </div>
        {threadTotal > threads.length && (
          <button
            type="button"
            onClick={onOpenCommandPalette}
            className="mt-2 flex h-8 shrink-0 items-center gap-2 rounded-lg px-2.5 text-left text-[12px] text-muted transition-colors hover:bg-hover hover:text-ink"
          >
            <Search size={13} strokeWidth={1.8} />
            <span>搜索全部对话</span>
          </button>
        )}
      </div>

      {/* 底部：模型设置 + 浅/深切换 */}
      <div className="mt-auto border-t border-line p-3">
        <div className="flex items-center gap-1.5">
          {canOpenSettings && <button
            type="button"
            onClick={() => onSelectSection('settings')}
            className={cn(
              'flex h-9 flex-1 items-center gap-2.5 rounded-lg px-2.5 text-[13px] transition-colors',
              activeSection === 'settings'
                ? 'bg-active font-medium text-ink'
                : 'text-secondary hover:bg-hover hover:text-ink',
            )}
          >
            <Settings size={15} strokeWidth={1.8} />
            <span>{canManageInstance ? '模型与设置' : '应用更新'}</span>
            <span
              className={cn(
                'ml-auto h-1.5 w-1.5 rounded-full',
                serverOnline ? 'bg-status' : 'bg-amber-500',
              )}
              title={serverOnline ? '本地服务已连接' : '本地服务未启动'}
            />
          </button>}

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? '切换浅色模式' : '切换深色模式'}
            title={theme === 'dark' ? '切换浅色模式' : '切换深色模式'}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-hover hover:text-ink"
          >
            {theme === 'dark' ? (
              <Sun size={15} strokeWidth={1.8} />
            ) : (
              <Moon size={15} strokeWidth={1.8} />
            )}
          </button>
        </div>
      </div>
    </aside>
  );
}
