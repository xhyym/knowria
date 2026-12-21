import { ListTodo, PanelLeftOpen, PanelRight, Plus, Search } from 'lucide-react';
import { Button, Tag, Tooltip } from 'tdesign-react';
import { cn } from '../../lib/cn';
import { AdminMiniIcon } from '../icons/AdminIcons';

interface HeaderBarProps {
  isSidebarOpen: boolean;
  isMacDesktop: boolean;
  serverOnline: boolean;
  canWrite: boolean;
  title: string;
  subtitle?: string;
  isQuietEmptyChat?: boolean;
  isAdminMode?: boolean;
  citationCount?: number;
  activeTaskCount?: number;
  isCitationOpen?: boolean;
  onToggleCitation?: () => void;
  onOpenTasks?: () => void;
  onOpenCommandPalette?: () => void;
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
  isQuietEmptyChat = false,
  isAdminMode = false,
  citationCount = 0,
  activeTaskCount = 0,
  isCitationOpen = false,
  onToggleCitation,
  onOpenTasks,
  onOpenCommandPalette,
  onOpenSidebar,
  onNewChat,
}: HeaderBarProps) {
  return (
    <header
      className={cn(
        'drag-region flex h-[52px] shrink-0 items-center justify-between bg-canvas/90 px-6 backdrop-blur-md transition-colors',
        !isQuietEmptyChat && 'border-b border-line/80',
        isMacDesktop && !isSidebarOpen && 'pl-[82px] md:pl-6',
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        {!isSidebarOpen && (
          <div className="no-drag flex items-center gap-1 md:hidden">
            <Tooltip content="展开侧边栏">
              <Button
                variant="text"
                shape="square"
                size="small"
                onClick={onOpenSidebar}
                aria-label="展开侧边栏"
                icon={<PanelLeftOpen size={17} strokeWidth={1.75} className="text-secondary" />}
              />
            </Tooltip>
            {canWrite && !isAdminMode && (
              <Tooltip content="开启新对话">
                <Button
                  variant="text"
                  shape="square"
                  size="small"
                  onClick={onNewChat}
                  aria-label="新对话"
                  icon={<Plus size={17} strokeWidth={1.9} className="text-secondary" />}
                />
              </Tooltip>
            )}
          </div>
        )}

        {!isQuietEmptyChat && (
          <h2 className="truncate text-body-lg font-medium text-ink">{title}</h2>
        )}

        {!isQuietEmptyChat && subtitle && (
          <Tag
            size="small"
            variant="light"
            icon={<AdminMiniIcon kind="knowledge" size={14} />}
            className="hidden sm:inline-flex"
          >
            {subtitle}
          </Tag>
        )}
      </div>

      <div className="no-drag flex items-center gap-2">
        {activeTaskCount > 0 && onOpenTasks && (
          <Button
            size="small"
            variant="outline"
            onClick={onOpenTasks}
            icon={<ListTodo size={13.5} />}
            className="rounded-control"
          >
            后台任务 {activeTaskCount}
          </Button>
        )}

        {citationCount > 0 && onToggleCitation && (
          <Button
            size="small"
            theme={isCitationOpen ? 'primary' : 'default'}
            variant={isCitationOpen ? 'outline' : 'base'}
            onClick={onToggleCitation}
            icon={<PanelRight size={14} />}
            className="rounded-control"
          >
            参考来源 ({citationCount})
          </Button>
        )}

        {!isSidebarOpen && !isAdminMode && onOpenCommandPalette && (
          <Tooltip content="快速跳转 (⌘K)">
            <Button
              variant="text"
              shape="square"
              size="small"
              onClick={onOpenCommandPalette}
              aria-label="快速跳转"
              className="md:hidden"
              icon={<Search size={15.5} className="text-secondary" />}
            />
          </Tooltip>
        )}

        {!serverOnline && (
          <Tag theme="warning" variant="light" size="small">
            本地服务未连接
          </Tag>
        )}
      </div>
    </header>
  );
}
