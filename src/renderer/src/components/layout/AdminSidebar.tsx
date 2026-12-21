import {
  Activity,
  ArrowLeft,
  Bot,
  Cpu,
  Database,
  HardDrive,
  LayoutDashboard,
  ListTodo,
  Moon,
  Palette,
  PanelLeftClose,
  Sun,
  UsersRound,
} from 'lucide-react';
import { Button, Tooltip } from 'tdesign-react';
import { cn } from '../../lib/cn';
import type { AdminSection, ThemeMode } from '../../types/workspace';

interface AdminSidebarProps {
  isOpen: boolean;
  isMacDesktop: boolean;
  canManageInstance: boolean;
  activeAdminSection: AdminSection;
  activeTaskCount: number;
  theme: ThemeMode;
  onClose: () => void;
  onBackToWorkspace: () => void;
  onSelectAdminSection: (section: AdminSection) => void;
  onToggleTheme: () => void;
}

interface NavGroup {
  label: string;
  items: Array<{
    id: AdminSection;
    label: string;
    icon: typeof LayoutDashboard;
    badge?: number;
    adminOnly?: boolean;
  }>;
}

export function AdminSidebar({
  isOpen,
  isMacDesktop,
  canManageInstance,
  activeAdminSection,
  activeTaskCount,
  theme,
  onClose,
  onBackToWorkspace,
  onSelectAdminSection,
  onToggleTheme,
}: AdminSidebarProps) {
  if (!isOpen) return null;

  const groups: NavGroup[] = [
    {
      label: '总览',
      items: [
        { id: 'overview', label: '系统概览', icon: LayoutDashboard },
      ],
    },
    {
      label: '接入与团队',
      items: [
        { id: 'channels', label: '渠道集成', icon: Bot },
        { id: 'workspace', label: '团队与同步', icon: UsersRound },
      ],
    },
    {
      label: 'AI 与数据',
      items: [
        { id: 'models', label: '模型服务', icon: Cpu, adminOnly: true },
        { id: 'knowledge-ops', label: '知识库运维', icon: Database },
        { id: 'storage', label: '存储与迁移', icon: HardDrive, adminOnly: true },
      ],
    },
    {
      label: '监控与终端',
      items: [
        {
          id: 'tasks',
          label: '任务中心',
          icon: ListTodo,
          badge: activeTaskCount > 0 ? activeTaskCount : undefined,
        },
        { id: 'harness', label: '运行审计', icon: Activity },
        { id: 'appearance', label: '外观与更新', icon: Palette },
      ],
    },
  ];

  return (
    <aside className="fixed inset-y-0 left-0 z-40 flex h-full w-[min(288px,86vw)] shrink-0 flex-col border-r border-line bg-sidebar select-none md:relative md:z-auto md:w-[258px]">
      {isMacDesktop && <div className="drag-region h-9 shrink-0" />}

      {/* 顶部：返回前台工作台 */}
      <div
        className={cn(
          'drag-region flex h-14 shrink-0 items-center justify-between gap-2 px-3.5',
          isMacDesktop && 'h-11',
        )}
      >
        <button
          type="button"
          onClick={onBackToWorkspace}
          className="no-drag flex min-w-0 flex-1 items-center gap-2 rounded-xl px-2.5 py-1.5 text-body font-medium text-ink transition-colors hover:bg-hover"
        >
          <ArrowLeft size={16} strokeWidth={1.9} className="shrink-0 text-secondary" />
          <span className="truncate">返回工作台</span>
        </button>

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

      {/* 管理后台标识条 */}
      <div className="px-4 pt-1 pb-3">
        <div className="rounded-xl border border-line bg-surface px-3 py-2">
          <div className="text-body-sm font-semibold text-ink">Knowria 管理后台</div>
          <div className="mt-0.5 text-label text-muted">
            {canManageInstance ? '实例管理员 · 私有化与运维' : '工作区运维视图'}
          </div>
        </div>
      </div>

      {/* 分组导航 */}
      <nav aria-label="管理后台导航" className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 pb-4">
        {groups.map((group) => {
          const visibleItems = group.items.filter(
            (item) => !item.adminOnly || canManageInstance,
          );
          if (visibleItems.length === 0) return null;

          return (
            <div key={group.label}>
              <div className="px-3 pb-1.5 text-label font-medium text-muted">
                {group.label}
              </div>
              <div className="space-y-0.5">
                {visibleItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeAdminSection === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onSelectAdminSection(item.id)}
                      className={cn(
                        'flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-body transition-colors',
                        isActive
                          ? 'bg-active font-medium text-ink'
                          : 'text-secondary hover:bg-hover hover:text-ink',
                      )}
                    >
                      <Icon size={15.5} strokeWidth={1.75} />
                      <span className="truncate">{item.label}</span>
                      {item.badge !== undefined && (
                        <span className="ml-auto rounded-full bg-subtle px-1.5 py-0.5 text-caption tabular-nums text-secondary">
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      {/* 底部：浅/深色切换 */}
      <div className="flex items-center justify-between border-t border-line px-4 py-2.5">
        <span className="text-label text-muted">路由：/admin</span>
        <Tooltip content={theme === 'dark' ? '切换浅色模式' : '切换深色模式'} placement="top">
          <Button
            variant="text"
            shape="square"
            size="small"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? '切换浅色模式' : '切换深色模式'}
            icon={
              theme === 'dark' ? (
                <Sun size={15.5} strokeWidth={1.8} className="text-secondary" />
              ) : (
                <Moon size={15.5} strokeWidth={1.8} className="text-secondary" />
              )
            }
          />
        </Tooltip>
      </div>
    </aside>
  );
}
