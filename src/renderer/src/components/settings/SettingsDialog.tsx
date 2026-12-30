import { lazy, Suspense } from 'react';
import { motion } from 'framer-motion';
import {
  Activity,
  Blocks,
  Bookmark,
  BookOpen,
  Clock,
  Cpu,
  HardDrive,
  ListTodo,
  Palette,
  Plug,
  Shapes,
  UsersRound,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { Dialog } from 'tdesign-react';
import { cn } from '../../lib/cn';
import { EASE_OUT_EXPO } from '../../lib/motion';
import type { MascotMountSettings, ThemeMode, ThemePackId } from '../../themes/types';
import type { FestivalThemeDefinition } from '../../../../shared/festival-themes';
import type {
  GlobalModelSettings,
  KnowledgeBase,
  McpServerRecord,
  RemoteModelInfo,
  WorkspaceRecord,
} from '../../types/workspace';

const AppearanceAdminView = lazy(() => import('../admin/AppearanceAdminView').then(m => ({ default: m.AppearanceAdminView })));
const BehaviorSettingsPanel = lazy(() => import('./BehaviorSettingsPanel').then(m => ({ default: m.BehaviorSettingsPanel })));
const PersonalMemoryPanel = lazy(() => import('./PersonalMemoryPanel').then(m => ({ default: m.PersonalMemoryPanel })));
const AutomationsPanel = lazy(() => import('./AutomationsPanel').then(m => ({ default: m.AutomationsPanel })));
const ModelConfigPanel = lazy(() => import('./ModelConfigPanel').then(m => ({ default: m.ModelConfigPanel })));
const StorageSettingsPanel = lazy(() => import('./StorageSettingsPanel').then(m => ({ default: m.StorageSettingsPanel })));
const ChannelIntegrationsView = lazy(() => import('../admin/ChannelIntegrationsView').then(m => ({ default: m.ChannelIntegrationsView })));
const WorkspaceView = lazy(() => import('../workspace/WorkspaceView').then(m => ({ default: m.WorkspaceView })));
const TasksView = lazy(() => import('../tasks/TasksView').then(m => ({ default: m.TasksView })));
const KnowledgeOpsView = lazy(() => import('../admin/KnowledgeOpsView').then(m => ({ default: m.KnowledgeOpsView })));
const HarnessRunsView = lazy(() => import('../harness/HarnessRunsView').then(m => ({ default: m.HarnessRunsView })));
const ResourceCenterView = lazy(() => import('../admin/ResourceCenterView').then(m => ({ default: m.ResourceCenterView })));
const PluginsPanel = lazy(() => import('./PluginsPanel').then(m => ({ default: m.PluginsPanel })));

export type SettingsSectionId =
  | 'appearance'
  | 'behavior'
  | 'memory'
  | 'automations'
  | 'models'
  | 'storage'
  | 'plugins'
  | 'channels'
  | 'workspace'
  | 'tasks'
  | 'knowledge-ops'
  | 'harness'
  | 'resources';

interface NavItem {
  id: SettingsSectionId;
  label: string;
  icon: typeof Palette;
  badge?: number;
}

const NAV_GROUPS: Array<{ label: string; items: NavItem[] }> = [
  {
    label: '常用',
    items: [
      { id: 'appearance', label: '外观与主题', icon: Palette },
      { id: 'behavior', label: '行为', icon: SlidersHorizontal },
      { id: 'memory', label: '个人记忆', icon: Bookmark },
      { id: 'automations', label: '自动化', icon: Clock },
      { id: 'models', label: '模型服务', icon: Cpu },
      { id: 'storage', label: '文件存储', icon: HardDrive },
    ],
  },
  {
    label: '协作与扩展',
    items: [
      { id: 'channels', label: '连接与扩展', icon: Plug },
      { id: 'plugins', label: '插件', icon: Blocks },
      { id: 'workspace', label: '空间与同步', icon: UsersRound },
    ],
  },
  {
    label: '高级',
    items: [
      { id: 'tasks', label: '后台任务', icon: ListTodo },
      { id: 'knowledge-ops', label: '知识库索引', icon: BookOpen },
      { id: 'harness', label: 'AI 运行记录', icon: Activity },
      { id: 'resources', label: '图标资源', icon: Shapes },
    ],
  },
];

interface SettingsDialogProps {
  open: boolean;
  section: SettingsSectionId;
  onSectionChange: (section: SettingsSectionId) => void;
  onClose: () => void;
  canManageInstance: boolean;
  canWriteWorkspace: boolean;
  activeTaskCount: number;
  // Appearance
  theme: ThemeMode;
  themePackId: ThemePackId;
  mascotMounts: MascotMountSettings;
  onSelectThemeMode: (mode: ThemeMode) => void;
  onSelectThemePack: (id: ThemePackId) => void;
  onUpdateMascotMount: (key: keyof MascotMountSettings, enabled: boolean) => void;
  festivalTheme: {
    settings: { enabled: boolean; activeId: string | null; tintChrome?: boolean; attachEmblems?: boolean; autoSchedule?: boolean; autoIncludeWestern?: boolean; customThemes: FestivalThemeDefinition[] };
    activeTheme: FestivalThemeDefinition | null;
    isEnabled: boolean;
    isChromeTinted: boolean;
    autoSchedule: boolean;
    scheduledPresetId: string | null;
    enablePreset: (id: string) => Promise<void>;
    disable: () => Promise<void>;
    setAutoSchedule: (enabled: boolean, includeWestern?: boolean) => Promise<void>;
    setTintChrome: (tint: boolean) => Promise<void>;
    setAttachEmblems: (attach: boolean) => Promise<void>;
    saveCustomTheme: (theme: FestivalThemeDefinition) => Promise<void>;
    deleteCustomTheme: (id: string) => Promise<void>;
  };
  // Models & storage
  globalSettings: GlobalModelSettings;
  availableModels: RemoteModelInfo[];
  onModelConfigurationSaved: () => Promise<void>;
  onRunOnboarding?: () => void;
  onNotify: (message: string, variant?: 'success' | 'error' | 'info') => void;
  // Channels & workspace
  knowledgeBases: KnowledgeBase[];
  onMcpServersChanged: (servers: McpServerRecord[]) => void;
  workspaces: WorkspaceRecord[];
  activeWorkspaceId: string;
  workspaceNotice?: string | null;
  onSelectWorkspace: (workspaceId: string) => void;
  onCreateWorkspace: (name: string) => Promise<void>;
  onBackupRestored?: (summary: import('../../../../shared/workspace-backup').RestoreSummary) => Promise<void>;
  // Cross-page actions (close dialog and navigate)
  onOpenKnowledgeConfig: (kbId: string) => void;
  onOpenNote?: (noteId: string) => void;
  onOpenThread?: (threadId: string) => void;
  onRefreshKnowledgeBases: () => Promise<void>;
  onRunHarnessAction: (runId: string, action: 'resume' | 'retry') => Promise<void>;
}

export function SettingsDialog({
  open,
  section,
  onSectionChange,
  onClose,
  canManageInstance,
  canWriteWorkspace,
  activeTaskCount,
  theme,
  themePackId,
  mascotMounts,
  onSelectThemeMode,
  onSelectThemePack,
  onUpdateMascotMount,
  festivalTheme,
  globalSettings,
  availableModels,
  onModelConfigurationSaved,
  onRunOnboarding,
  onNotify,
  knowledgeBases,
  onMcpServersChanged,
  workspaces,
  activeWorkspaceId,
  workspaceNotice,
  onSelectWorkspace,
  onCreateWorkspace,
  onBackupRestored,
  onOpenKnowledgeConfig,
  onOpenNote,
  onOpenThread,
  onRefreshKnowledgeBases,
  onRunHarnessAction,
}: SettingsDialogProps) {
  return (
    <Dialog
      visible={open}
      onClose={onClose}
      placement="center"
      width="min(1040px, calc(100vw - 32px))"
      header={false}
      footer={false}
      closeBtn={false}
      destroyOnClose
      dialogClassName="settings-dialog"
      closeOnOverlayClick
      closeOnEscKeydown
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.985, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
        className="settings-dialog-shell flex h-[min(740px,calc(100vh-72px))] flex-col md:flex-row"
      >
        {/* 左侧分类导航 */}
        <aside className="flex shrink-0 flex-col border-b border-line bg-sidebar md:w-[224px] md:border-r md:border-b-0">
          <div className="flex h-14 shrink-0 items-center justify-between px-4">
            <h2 className="text-heading-sm font-semibold tracking-[-0.01em] text-ink">设置</h2>
            <button
              type="button"
              aria-label="关闭设置"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink"
            >
              <X size={16} strokeWidth={1.8} />
            </button>
          </div>

          <nav aria-label="设置分类" className="hidden min-h-0 flex-1 space-y-4 overflow-y-auto px-3 pt-1 pb-4 md:block">
            {NAV_GROUPS.map((group) => (
              <div key={group.label}>
                <div className="px-2.5 pb-1.5 text-label font-medium text-muted">{group.label}</div>
                <ul className="space-y-0.5">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const isActive = section === item.id;
                    return (
                      <li key={item.id}>
                        <button
                          type="button"
                          onClick={() => onSectionChange(item.id)}
                          aria-current={isActive ? 'page' : undefined}
                          className={cn(
                            'group relative flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-body transition-colors',
                            isActive ? 'font-medium text-brand-fg' : 'text-secondary hover:bg-hover hover:text-ink',
                          )}
                        >
                          {isActive && (
                            <motion.span
                              layoutId="settings-dialog-pill"
                              transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                              className="absolute inset-0 rounded-lg bg-brand-soft"
                            />
                          )}
                          <Icon
                            size={16}
                            strokeWidth={1.75}
                            className={cn('relative z-10 shrink-0', isActive ? 'text-brand-fg' : 'text-muted group-hover:text-secondary')}
                          />
                          <span className="relative z-10 truncate">{item.label}</span>
                          {item.id === 'tasks' && activeTaskCount > 0 && (
                            <span className="relative z-10 ml-auto rounded-full bg-subtle px-1.5 py-0.5 text-caption font-medium tabular-nums text-secondary">
                              {activeTaskCount}
                            </span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </nav>

          {/* 窄屏水平滚动分类条 */}
          <div className="flex gap-1.5 overflow-x-auto px-3 pb-2.5 md:hidden">
            {NAV_GROUPS.flatMap(g => g.items).map((item) => {
              const isActive = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSectionChange(item.id)}
                  className={cn(
                    'shrink-0 rounded-full px-3 py-1 text-body-sm transition-colors',
                    isActive ? 'bg-brand-soft font-medium text-brand-fg' : 'bg-subtle text-secondary',
                  )}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </aside>

        {/* 右侧内容区 */}
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-canvas">
          <Suspense
            fallback={
              <div className="flex flex-1 items-center justify-center py-20 text-body-sm text-muted">
                正在加载设置…
              </div>
            }
          >
            {section === 'appearance' && (
              <AppearanceAdminView
                theme={theme}
                themePackId={themePackId}
                mascotMounts={mascotMounts}
                onSelectThemeMode={onSelectThemeMode}
                onSelectThemePack={onSelectThemePack}
                onUpdateMascotMount={onUpdateMascotMount}
                festival={{
                  settings: festivalTheme.settings,
                  activeTheme: festivalTheme.activeTheme,
                  isEnabled: festivalTheme.isEnabled,
                  isChromeTinted: festivalTheme.isChromeTinted,
                  autoSchedule: festivalTheme.autoSchedule,
                  scheduledPresetId: festivalTheme.scheduledPresetId,
                  onEnablePreset: festivalTheme.enablePreset,
                  onDisable: festivalTheme.disable,
                  onSetAutoSchedule: festivalTheme.setAutoSchedule,
                  onSetTintChrome: festivalTheme.setTintChrome,
                  onSetAttachEmblems: festivalTheme.setAttachEmblems,
                  onSaveCustomTheme: festivalTheme.saveCustomTheme,
                  onDeleteCustomTheme: festivalTheme.deleteCustomTheme,
                }}
              />
            )}

            {section === 'behavior' && <BehaviorSettingsPanel onRunOnboarding={onRunOnboarding} />}

            {section === 'memory' && <PersonalMemoryPanel />}

            {section === 'automations' && (
              <AutomationsPanel
                knowledgeBases={knowledgeBases}
                canManageInstance={canManageInstance}
                canWrite={canWriteWorkspace}
                onOpenNote={onOpenNote}
                onOpenThread={onOpenThread}
              />
            )}

            {section === 'models' && (
              <ModelConfigPanel
                canManageInstance={canManageInstance}
                onConfigurationSaved={onModelConfigurationSaved}
                onNotify={onNotify}
              />
            )}

            {section === 'storage' && (
              canManageInstance ? (
                <StorageSettingsPanel canManageInstance={canManageInstance} onBackupRestored={onBackupRestored} />
              ) : (
                <div className="flex flex-1 items-center justify-center p-6">
                  <section role="status" className="max-w-[380px] rounded-2xl border border-line bg-surface p-6 text-center">
                    <h3 className="text-body-lg font-semibold text-ink">文件存储由管理员配置</h3>
                    <p className="mt-2 text-body-sm leading-6 text-muted">文件存储位置和对象存储参数会影响整个实例，如需调整请联系管理员。</p>
                  </section>
                </div>
              )
            )}

            {section === 'plugins' && <PluginsPanel />}

            {section === 'channels' && (
              <ChannelIntegrationsView
                knowledgeBases={knowledgeBases}
                canWrite={canWriteWorkspace}
                onNotify={onNotify}
                onServersChanged={onMcpServersChanged}
              />
            )}

            {section === 'workspace' && (
              <WorkspaceView
                workspaces={workspaces}
                activeWorkspaceId={activeWorkspaceId}
                notice={workspaceNotice}
                onSelectWorkspace={onSelectWorkspace}
                onCreateWorkspace={onCreateWorkspace}
              />
            )}

            {section === 'tasks' && (
              <TasksView canWrite={canWriteWorkspace} canManageInstance={canManageInstance} />
            )}

            {section === 'knowledge-ops' && (
              <KnowledgeOpsView
                knowledgeBases={knowledgeBases}
                globalSettings={globalSettings}
                canWrite={canWriteWorkspace}
                onRefreshKnowledgeBases={onRefreshKnowledgeBases}
                onOpenKnowledgeConfig={onOpenKnowledgeConfig}
                onNotify={onNotify}
              />
            )}

            {section === 'harness' && (
              <HarnessRunsView onRunAction={(runId, action) => onRunHarnessAction(runId, action)} />
            )}

            {section === 'resources' && (
              <ResourceCenterView
                globalSettings={globalSettings}
                availableModels={availableModels}
                canWrite={canWriteWorkspace}
                onNotify={onNotify}
              />
            )}
          </Suspense>
        </div>
      </motion.div>
    </Dialog>
  );
}
