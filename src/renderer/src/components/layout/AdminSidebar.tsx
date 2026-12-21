import {
  ArrowLeft,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Sun,
} from 'lucide-react';
import { Button, Tooltip } from 'tdesign-react';
import { cn } from '../../lib/cn';
import type { AdminSection, ThemeMode } from '../../types/workspace';
import { AdminMiniIcon, AdminModuleIcon, type AdminIconKind } from '../icons/AdminIcons';

interface AdminSidebarProps {
  isOpen: boolean;
  isMacDesktop: boolean;
  canManageInstance: boolean;
  activeAdminSection: AdminSection;
  activeTaskCount: number;
  theme: ThemeMode;
  onOpen: () => void;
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
    iconKind: AdminIconKind;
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
  onOpen,
  onClose,
  onBackToWorkspace,
  onSelectAdminSection,
  onToggleTheme,
}: AdminSidebarProps) {
  const groups: NavGroup[] = [
    {
      label: '总览',
      items: [
        { id: 'overview', label: '系统概览', iconKind: 'overview' },
      ],
    },
    {
      label: '接入与团队',
      items: [
        { id: 'channels', label: '渠道集成', iconKind: 'channels' },
        { id: 'workspace', label: '团队与同步', iconKind: 'workspace' },
      ],
    },
    {
      label: 'AI 与数据',
      items: [
        { id: 'models', label: '模型服务', iconKind: 'models', adminOnly: true },
        { id: 'knowledge-ops', label: '知识库运维', iconKind: 'knowledge' },
        { id: 'storage', label: '存储与迁移', iconKind: 'storage', adminOnly: true },
      ],
    },
    {
      label: '监控与终端',
      items: [
        {
          id: 'tasks',
          label: '任务中心',
          iconKind: 'tasks',
          badge: activeTaskCount > 0 ? activeTaskCount : undefined,
        },
        { id: 'harness', label: '运行审计', iconKind: 'harness' },
        { id: 'appearance', label: '外观与更新', iconKind: 'appearance' },
      ],
    },
  ];

  // 收起态：桌面端显示 60px 窄图标轨，方便一键切换管理模块
  if (!isOpen) {
    const visibleItems = groups.flatMap((group) =>
      group.items.filter((item) => !item.adminOnly || canManageInstance),
    );
    return (
      <aside className="hidden h-full w-[60px] shrink-0 flex-col items-center border-r border-line bg-sidebar select-none md:flex">
        {isMacDesktop && <div className="drag-region h-9 shrink-0" />}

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
              className="no-drag flex h-9 w-9 items-center justify-center rounded-xl text-secondary transition-colors hover:bg-hover hover:text-ink"
            >
              <PanelLeftOpen size={17} strokeWidth={1.75} />
            </button>
          </Tooltip>

          <Tooltip content="返回工作台" placement="right">
            <button
              type="button"
              onClick={onBackToWorkspace}
              aria-label="返回工作台"
              className="no-drag flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-surface text-secondary transition-colors hover:bg-hover hover:text-ink"
            >
              <ArrowLeft size={16} strokeWidth={1.85} />
            </button>
          </Tooltip>
        </div>

        <div className="my-1 h-px w-7 bg-line" />

        <nav
          aria-label="管理后台快捷导航"
          className="min-h-0 flex-1 space-y-1 overflow-y-auto py-1.5"
        >
          {visibleItems.map((item) => {
            const isActive = activeAdminSection === item.id;
            return (
              <Tooltip
                key={item.id}
                content={item.badge ? `${item.label} (${item.badge})` : item.label}
                placement="right"
              >
                <button
                  type="button"
                  onClick={() => onSelectAdminSection(item.id)}
                  aria-label={item.label}
                  aria-current={isActive ? 'page' : undefined}
                  className={cn(
                    'relative flex h-9 w-9 items-center justify-center rounded-xl transition-all',
                    isActive
                      ? 'bg-active shadow-xs ring-1 ring-line-strong'
                      : 'hover:bg-hover',
                  )}
                >
                  <AdminMiniIcon kind={item.iconKind} size={20} />
                  {item.badge !== undefined && (
                    <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-sidebar" />
                  )}
                </button>
              </Tooltip>
            );
          })}
        </nav>

        <div className="flex flex-col items-center border-t border-line py-2.5">
          <Tooltip content={theme === 'dark' ? '切换浅色模式' : '切换深色模式'} placement="right">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? '切换浅色模式' : '切换深色模式'}
              className="flex h-9 w-9 items-center justify-center rounded-xl transition-colors hover:bg-hover"
            >
              {theme === 'dark' ? (
                <Sun size={16} strokeWidth={1.8} className="text-amber-400" />
              ) : (
                <Moon size={16} strokeWidth={1.8} className="text-indigo-500" />
              )}
            </button>
          </Tooltip>
        </div>
      </aside>
    );
  }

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

      {/* 管理后台标识卡 */}
      <div className="px-3.5 pt-1 pb-3">
        <div className="flex items-center gap-2.5 rounded-xl border border-line bg-surface px-3 py-2.5">
          <AdminModuleIcon kind="overview" size={32} />
          <div className="min-w-0">
            <div className="truncate text-body-sm font-semibold text-ink">Knowria 控制台</div>
            <div className="mt-0.5 truncate text-label text-muted">
              {canManageInstance ? '实例管理员 · 运维配置' : '工作区运维视图'}
            </div>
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
              <div className="px-2.5 pb-1.5 text-label font-medium text-muted">
                {group.label}
              </div>
              <div className="space-y-0.5">
                {visibleItems.map((item) => {
                  const isActive = activeAdminSection === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onSelectAdminSection(item.id)}
                      className={cn(
                        'group flex h-9 w-full items-center gap-2.5 rounded-lg px-2 text-body transition-colors',
                        isActive
                          ? 'bg-active font-medium text-ink'
                          : 'text-secondary hover:bg-hover hover:text-ink',
                      )}
                    >
                      <AdminMiniIcon
                        kind={item.iconKind}
                        size={20}
                        className={cn(
                          'transition-transform duration-150',
                          isActive ? 'scale-100 opacity-100' : 'opacity-85 group-hover:opacity-100',
                        )}
                      />
                      <span className="truncate">{item.label}</span>
                      {item.badge !== undefined && (
                        <span className="ml-auto rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-caption font-medium tabular-nums text-emerald-700 dark:text-emerald-300">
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

      {/* 底部：实例状态与浅/深色切换 */}
      <div className="flex items-center justify-between border-t border-line px-4 py-2.5">
        <span className="inline-flex items-center gap-1.5 text-label text-muted">
          <span className="h-2 w-2 rounded-full bg-emerald-500" />
          <span>{canManageInstance ? '控制台已连接' : '只读管理视图'}</span>
        </span>
        <Tooltip content={theme === 'dark' ? '切换浅色模式' : '切换深色模式'} placement="top">
          <Button
            variant="text"
            shape="square"
            size="small"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? '切换浅色模式' : '切换深色模式'}
            icon={
              theme === 'dark' ? (
                <Sun size={15.5} strokeWidth={1.8} className="text-amber-400" />
              ) : (
                <Moon size={15.5} strokeWidth={1.8} className="text-indigo-500" />
              )
            }
          />
        </Tooltip>
      </div>
    </aside>
  );
}
