import { Moon, Sparkles, Sun } from 'lucide-react';
import { Switch } from 'tdesign-react';
import { cn } from '../../lib/cn';
import { getThemePack } from '../../themes/packs';
import type { MascotMountSettings, ThemeMode, ThemePackId } from '../../themes/types';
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
        <div>
          <h1 className="text-[20px] font-semibold text-ink">外观与桌面更新</h1>
          <p className="mt-1 text-[13.5px] text-muted">
            调整界面浅/深色模式、可选的桌面玩偶挂件，以及管理桌面端版本更新。
          </p>
        </div>

        {/* 明暗外观 */}
        <section className="rounded-xl border border-line bg-surface p-5">
          <h2 className="text-[14.5px] font-semibold text-ink">界面明暗模式</h2>
          <p className="mt-0.5 text-[12.5px] text-muted">
            采用克制的中性黑白灰体系，确保长时间阅读与管理配置清晰不刺眼。
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => onSelectThemeMode('light')}
              className={cn(
                'flex items-center gap-3 rounded-xl border px-4 py-3 text-left transition-colors',
                theme === 'light'
                  ? 'border-ink bg-subtle/60 text-ink'
                  : 'border-line bg-canvas text-secondary hover:bg-hover',
              )}
            >
              <Sun size={18} />
              <div>
                <div className="text-[13.5px] font-medium">浅色模式</div>
                <div className="text-[12px] text-muted">明亮纯净白底，适合日间办公</div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => onSelectThemeMode('dark')}
              className={cn(
                'flex items-center gap-3 rounded-xl border px-4 py-3 text-left transition-colors',
                theme === 'dark'
                  ? 'border-ink bg-subtle/60 text-ink'
                  : 'border-line bg-canvas text-secondary hover:bg-hover',
              )}
            >
              <Moon size={18} />
              <div>
                <div className="text-[13.5px] font-medium">深色模式</div>
                <div className="text-[12px] text-muted">低眩光深灰画布，适合夜间专注</div>
              </div>
            </button>
          </div>
        </section>

        {/* 可选玩偶挂件（默认全部关闭，不污染 B 端严肃场景） */}
        <section className="rounded-xl border border-line bg-surface p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-[14.5px] font-semibold text-ink">桌面玩偶挂件（可选）</h2>
              <p className="mt-0.5 text-[12.5px] text-muted">
                个人使用可按需开启桌面玩偶陪伴，不影响界面中性配色。当前角色：{pack.hasMascot ? pack.name : '未启用'}
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenWardrobe}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-canvas px-3 text-[12.5px] font-medium text-ink transition-colors hover:bg-hover"
            >
              <Sparkles size={14} />
              <span>选择玩偶角色</span>
            </button>
          </div>

          <div className="mt-4 divide-y divide-line rounded-lg border border-line bg-canvas">
            <div className="flex items-center justify-between gap-4 px-4 py-3">
              <div>
                <div className="text-[13.5px] font-medium text-ink">输入框顶边趴趴玩偶</div>
                <div className="text-[12px] text-muted">在对话输入框顶部探头陪伴</div>
              </div>
              <Switch
                value={mascotMounts.composerPerch}
                onChange={(checked) => onUpdateMascotMount('composerPerch', Boolean(checked))}
              />
            </div>
            <div className="flex items-center justify-between gap-4 px-4 py-3">
              <div>
                <div className="text-[13.5px] font-medium text-ink">侧边栏摇晃挂件</div>
                <div className="text-[12px] text-muted">挂在前台左侧导航底部的装饰挂件</div>
              </div>
              <Switch
                value={mascotMounts.sidebarCharm}
                onChange={(checked) => onUpdateMascotMount('sidebarCharm', Boolean(checked))}
              />
            </div>
            <div className="flex items-center justify-between gap-4 px-4 py-3">
              <div>
                <div className="text-[13.5px] font-medium text-ink">右下角悬浮陪伴</div>
                <div className="text-[12px] text-muted">在知识库、笔记等页面右下角待命</div>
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
            <h2 className="text-[14.5px] font-semibold text-ink">桌面应用更新</h2>
            <DesktopUpdatePanel />
          </section>
        )}
      </div>
    </div>
  );
}
