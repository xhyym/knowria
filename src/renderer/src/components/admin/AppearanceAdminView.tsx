import { Check, Sparkles } from 'lucide-react';
import { Switch } from 'tdesign-react';
import { cn } from '../../lib/cn';
import { getThemePack } from '../../themes/packs';
import type { MascotMountSettings, ThemeMode, ThemePackId } from '../../themes/types';
import { AdminModuleIcon, ThemeModePreviewSvg } from '../icons/AdminIcons';
import { DesktopUpdatePanel } from '../settings/DesktopUpdatePanel';

interface AppearanceAdminViewProps {
  theme: ThemeMode;
  themePackId: ThemePackId;
  mascotMounts: MascotMountSettings;
  onSelectThemeMode: (mode: ThemeMode) => void;
  onUpdateMascotMount: (key: keyof MascotMountSettings, enabled: boolean) => void;
  onOpenWardrobe: () => void;
}

export function AppearanceAdminView({
  theme,
  themePackId,
  mascotMounts,
  onSelectThemeMode,
  onUpdateMascotMount,
  onOpenWardrobe,
}: AppearanceAdminViewProps) {
  const pack = getThemePack(themePackId);
  const isDesktopApp = Boolean(window.knowriaDesktop);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
      <div className="w-full max-w-[920px] space-y-6">
        <div className="flex items-center gap-3">
          <AdminModuleIcon kind="appearance" size={40} />
          <div>
            <h1 className="text-heading font-semibold text-ink">外观与桌面更新</h1>
            <p className="mt-0.5 text-body text-muted">
              调整界面浅/深色模式、可选的桌面玩偶挂件，以及管理桌面端版本更新。
            </p>
          </div>
        </div>

        {/* 明暗外观（带微型窗口预览插画） */}
        <section className="rounded-xl border border-line bg-surface p-5">
          <h2 className="text-body-lg font-semibold text-ink">界面明暗模式</h2>
          <p className="mt-0.5 text-body-sm text-muted">
            采用温润耐看的浅/深色画布体系，确保长时间阅读、写作与管理配置清晰不刺眼。
          </p>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {(
              [
                {
                  mode: 'light' as const,
                  title: '浅色模式',
                  desc: '暖白侧栏与纯净白底，适合日间办公',
                },
                {
                  mode: 'dark' as const,
                  title: '深色模式',
                  desc: '低眩光石墨深灰画布，适合夜间专注',
                },
              ]
            ).map((option) => {
              const selected = theme === option.mode;
              return (
                <button
                  key={option.mode}
                  type="button"
                  onClick={() => onSelectThemeMode(option.mode)}
                  className={cn(
                    'group flex flex-col gap-3 rounded-xl border p-3.5 text-left transition-all',
                    selected
                      ? 'border-ink bg-subtle/50 ring-1 ring-ink/15'
                      : 'border-line bg-canvas hover:border-line-strong hover:bg-subtle/25',
                  )}
                >
                  <ThemeModePreviewSvg mode={option.mode} />
                  <div className="flex items-center justify-between gap-2 px-0.5">
                    <div>
                      <div className="text-body font-semibold text-ink">{option.title}</div>
                      <div className="mt-0.5 text-label text-muted">{option.desc}</div>
                    </div>
                    <span
                      className={cn(
                        'flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors',
                        selected
                          ? 'border-ink bg-ink text-canvas'
                          : 'border-line-strong bg-canvas text-transparent',
                      )}
                    >
                      <Check size={12} strokeWidth={2.5} />
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* 可选玩偶挂件 */}
        <section className="rounded-xl border border-line bg-surface p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <AdminModuleIcon kind="mascot" size={34} />
              <div>
                <h2 className="text-body-lg font-semibold text-ink">桌面玩偶挂件（可选）</h2>
                <p className="mt-0.5 text-body-sm text-muted">
                  个人使用可按需开启桌面玩偶陪伴，不影响界面配色。当前角色：{pack.hasMascot ? pack.name : '未启用'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenWardrobe}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-canvas px-3 text-body-sm font-medium text-ink transition-colors hover:bg-hover"
            >
              <Sparkles size={14} className="text-orange-500" />
              <span>选择玩偶角色</span>
            </button>
          </div>

          <div className="mt-4 divide-y divide-line rounded-lg border border-line bg-canvas">
            <div className="flex items-center justify-between gap-4 px-4 py-3">
              <div>
                <div className="text-body font-medium text-ink">输入框顶边趴趴玩偶</div>
                <div className="text-label text-muted">在对话输入框顶部探头陪伴</div>
              </div>
              <Switch
                value={mascotMounts.composerPerch}
                onChange={(checked) => onUpdateMascotMount('composerPerch', Boolean(checked))}
              />
            </div>
            <div className="flex items-center justify-between gap-4 px-4 py-3">
              <div>
                <div className="text-body font-medium text-ink">侧边栏摇晃挂件</div>
                <div className="text-label text-muted">挂在前台左侧导航底部的装饰挂件</div>
              </div>
              <Switch
                value={mascotMounts.sidebarCharm}
                onChange={(checked) => onUpdateMascotMount('sidebarCharm', Boolean(checked))}
              />
            </div>
            <div className="flex items-center justify-between gap-4 px-4 py-3">
              <div>
                <div className="text-body font-medium text-ink">右下角悬浮陪伴</div>
                <div className="text-label text-muted">在知识库、笔记等页面右下角待命</div>
              </div>
              <Switch
                value={mascotMounts.cornerCompanion}
                onChange={(checked) => onUpdateMascotMount('cornerCompanion', Boolean(checked))}
              />
            </div>
          </div>
        </section>

        {/* 桌面端自动更新 */}
        {isDesktopApp && (
          <section className="space-y-3">
            <h2 className="text-body-lg font-semibold text-ink">桌面应用更新</h2>
            <DesktopUpdatePanel />
          </section>
        )}
      </div>
    </div>
  );
}
