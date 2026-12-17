import { ListTodo, PanelLeftOpen, PanelRight, Plus } from 'lucide-react';
import { cn } from '../../lib/cn';

interface HeaderBarProps {
  isSidebarOpen: boolean;
  isMacDesktop: boolean;
  serverOnline: boolean;
  canWrite: boolean;
  title: string;
  subtitle?: string;
  citationCount?: number;
  activeTaskCount?: number;
  isCitationOpen?: boolean;
  onToggleCitation?: () => void;
  onOpenTasks?: () => void;
  onOpenSidebar: () => void;
  onNewChat: () => void;
}

export function HeaderBar({
  isSidebarOpen,
  isMacDesktop,
  serverOnline,
  canWrite,
  title,
  subtitle,
  citationCount = 0,
  activeTaskCount = 0,
  isCitationOpen = false,
  onToggleCitation,
  onOpenTasks,
  onOpenSidebar,
  onNewChat,
}: HeaderBarProps) {
  return (
    <header
      className={cn(
        'drag-region flex h-12 shrink-0 items-center justify-between border-b border-line/70 px-4',
        isMacDesktop && !isSidebarOpen && 'pl-[78px]',
      )}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        {!isSidebarOpen && (
          <div className="no-drag mr-1 flex items-center gap-1">
            <button
              type="button"
              onClick={onOpenSidebar}
              aria-label="展开侧边栏"
              title="展开侧边栏"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink"
            >
              <PanelLeftOpen size={16} strokeWidth={1.75} />
            </button>
            {canWrite && <button
              type="button"
              onClick={onNewChat}
              aria-label="新对话"
              title="新对话"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink"
            >
              <Plus size={16} strokeWidth={1.9} />
            </button>}
          </div>
        )}

        <h2 className="truncate text-[13.5px] font-medium text-ink/90">{title}</h2>
        {subtitle && (
          <span className="hidden truncate text-[12px] text-muted sm:inline">
            · {subtitle}
          </span>
        )}
      </div>

      <div className="no-drag flex items-center gap-2 text-[12px] text-muted">
        {activeTaskCount > 0 && onOpenTasks && (
          <button
            type="button"
            onClick={onOpenTasks}
            className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-line px-2.5 text-[11.5px] text-secondary transition-colors hover:bg-hover hover:text-ink"
            title="查看后台任务"
          >
            <ListTodo size={13.5} strokeWidth={1.8} />
            <span>任务 {activeTaskCount}</span>
          </button>
        )}
        {citationCount > 0 && onToggleCitation && (
          <button
            type="button"
            onClick={onToggleCitation}
            className={cn(
              'inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-[12px] transition-colors',
              isCitationOpen
                ? 'border-line-strong bg-subtle font-medium text-ink'
                : 'border-line text-secondary hover:bg-hover hover:text-ink',
            )}
          >
            <PanelRight size={13.5} strokeWidth={1.8} />
            <span>引用来源 ({citationCount})</span>
          </button>
        )}

        <span className="inline-flex items-center gap-1.5 rounded-full bg-subtle px-2.5 py-1 text-[11.5px] text-secondary">
          <span
            className={cn(
              'h-1.5 w-1.5 rounded-full',
              serverOnline ? 'bg-status' : 'bg-amber-500',
            )}
          />
          {serverOnline ? '已就绪' : '服务未连接'}
        </span>
      </div>
    </header>
  );
}
