import { BookOpen, ListTodo, PanelLeftOpen, PanelRight, Plus, Search } from 'lucide-react';
import { Button, Tag, Tooltip } from 'tdesign-react';
import { cn } from '../../lib/cn';

interface HeaderBarProps {
  isSidebarOpen: boolean;
  isMacDesktop: boolean;
  serverOnline: boolean;
  canWrite: boolean;
  title: string;
  subtitle?: string;
  isQuietEmptyChat?: boolean;
  citationCount?: number;
  activeTaskCount?: number;
  isCitationOpen?: boolean;
  onToggleCitation?: () => void;
  isArtifactPanelOpen?: boolean;
  onToggleArtifactPanel?: () => void;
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
  citationCount = 0,
  activeTaskCount = 0,
  isCitationOpen = false,
  onToggleCitation,
  isArtifactPanelOpen = false,
  onToggleArtifactPanel,
  onOpenTasks,
  onOpenCommandPalette,
  onOpenSidebar,
  onNewChat,
}: HeaderBarProps) {
  const hasStatusBadge = activeTaskCount > 0 || citationCount > 0 || !serverOnline;

  // 空态首页没有标题与右侧工具按钮时：桌面端直接去掉这条 52px 空栏，让画布内容上移顶满；
  // 窄屏仍需保留抽屉菜单按钮，或有任务/断网状态时提供紧凑入口（绝对定位悬浮，不占用文档流高度）。
  if (isQuietEmptyChat) {
    return (
      <>
        {/* 窄屏：仅在有需要时显示极薄抽屉展开条 */}
        <div className="flex h-12 shrink-0 items-center justify-between px-4 md:hidden">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onOpenSidebar}
              aria-label="展开侧边栏"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-secondary hover:bg-hover hover:text-ink"
            >
              <PanelLeftOpen size={18} />
            </button>
            {canWrite && (
              <button
                type="button"
                onClick={onNewChat}
                aria-label="开启新对话"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-secondary hover:bg-hover hover:text-ink"
              >
                <Plus size={18} />
              </button>
            )}
          </div>
          {hasStatusBadge && (
            <button
              type="button"
              onClick={activeTaskCount > 0 ? onOpenTasks : onOpenCommandPalette}
              className="mc-btn mc-btn-secondary mc-btn-sm"
            >
              <ListTodo size={12} />
              <span>{activeTaskCount > 0 ? `任务 ${activeTaskCount}` : !serverOnline ? '服务未连接' : '快速跳转'}</span>
            </button>
          )}
        </div>

        {/* 桌面端：右上角预览开关图标（即使首页空态也可一键打开右侧分栏预览） */}
        <div className="no-drag absolute top-2.5 right-3 z-20 hidden items-center gap-1.5 md:flex">
          {onToggleArtifactPanel && !isArtifactPanelOpen && (
            <Tooltip content="展开文件预览面板">
              <button
                type="button"
                onClick={onToggleArtifactPanel}
                aria-label="切换文件预览面板"
                className={cn(
                  'flex h-8 w-8 items-center justify-center rounded-lg border transition-colors',
                  isArtifactPanelOpen ? 'border-brand/30 bg-brand-soft text-brand-fg' : 'border-line bg-surface text-secondary hover:text-ink',
                )}
              >
                <PanelRight size={16} />
              </button>
            </Tooltip>
          )}
        </div>
        {hasStatusBadge && (
          <div className="no-drag absolute top-12 right-4 z-20 hidden items-center gap-2 md:flex">
            {activeTaskCount > 0 && onOpenTasks && (
              <button type="button" onClick={onOpenTasks} className="mc-btn mc-btn-secondary mc-btn-sm shadow-sm">
                <ListTodo size={12} />
                <span>后台任务 {activeTaskCount}</span>
              </button>
            )}
            {!serverOnline && (
              <span className="rounded-full bg-warning-soft px-2.5 py-1 text-caption text-warning">本地服务未连接</span>
            )}
          </div>
        )}
      </>
    );
  }

  return (
    <header
      className={cn(
        'drag-region flex h-[52px] shrink-0 items-center justify-between bg-canvas/90 px-6 backdrop-blur-md transition-colors',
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
            {canWrite && (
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
            icon={<BookOpen size={12.5} strokeWidth={1.75} />}
            className="hidden sm:inline-flex"
          >
            {subtitle}
          </Tag>
        )}
      </div>

      <div className="no-drag flex items-center gap-2">
        {onToggleArtifactPanel && (
          <Tooltip content={isArtifactPanelOpen ? '收起文件预览' : '展开文件预览（并排查看文件）'}>
            <button
              type="button"
              onClick={onToggleArtifactPanel}
              aria-label="切换文件预览面板"
              className={cn(
                'flex h-8 w-8 items-center justify-center rounded-lg transition-colors',
                isArtifactPanelOpen ? 'bg-brand-soft text-brand-fg' : 'text-secondary hover:bg-hover hover:text-ink',
              )}
            >
              <PanelRight size={17} strokeWidth={1.8} />
            </button>
          </Tooltip>
        )}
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

        {!isSidebarOpen && onOpenCommandPalette && (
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
