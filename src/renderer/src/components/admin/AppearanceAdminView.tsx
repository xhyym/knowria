import { Check } from 'lucide-react';
import { Switch } from 'tdesign-react';
import { cn } from '../../lib/cn';
import { getThemePack, THEME_PACKS } from '../../themes/packs';
import type { MascotMountSettings, ThemeMode, ThemePackId } from '../../themes/types';
import { ThemeModePreviewSvg } from '../icons/AdminIcons';
import { MascotSvg } from '../mascot/MascotSvg';
import { DesktopUpdatePanel } from '../settings/DesktopUpdatePanel';
import { FestivalThemeSection } from '../settings/FestivalThemeSection';
import type { FestivalThemeDefinition } from '../../../../shared/festival-themes';

interface AppearanceAdminViewProps {
  theme: ThemeMode;
  themePackId: ThemePackId;
  mascotMounts: MascotMountSettings;
  onSelectThemeMode: (mode: ThemeMode) => void;
  onSelectThemePack: (id: ThemePackId) => void;
  onUpdateMascotMount: (key: keyof MascotMountSettings, enabled: boolean) => void;
  festival?: {
    settings: { enabled: boolean; activeId: string | null; tintChrome?: boolean; attachEmblems?: boolean; autoSchedule?: boolean; autoIncludeWestern?: boolean; customThemes: FestivalThemeDefinition[] };
    activeTheme: FestivalThemeDefinition | null;
    isEnabled: boolean;
    isChromeTinted: boolean;
    autoSchedule: boolean;
    scheduledPresetId: string | null;
    onEnablePreset: (id: string) => Promise<void>;
    onDisable: () => Promise<void>;
    onSetAutoSchedule: (enabled: boolean, includeWestern?: boolean) => Promise<void>;
    onSetTintChrome: (tint: boolean) => Promise<void>;
    onSetAttachEmblems: (attach: boolean) => Promise<void>;
    onSaveCustomTheme: (theme: FestivalThemeDefinition) => Promise<void>;
    onDeleteCustomTheme: (id: string) => Promise<void>;
  };
}

export function AppearanceAdminView({
  theme,
  themePackId,
  mascotMounts,
  onSelectThemeMode,
  onSelectThemePack,
  onUpdateMascotMount,
  festival,
}: AppearanceAdminViewProps) {
  const pack = getThemePack(themePackId);
  const isDesktopApp = Boolean(window.knowriaDesktop);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
      <div className="mx-auto w-full max-w-[820px] space-y-6">
        <p className="text-body-sm text-secondary">
          挑选你喜欢的配色风格与明暗模式，界面底色、边框和按钮会一起变化。
        </p>

        {/* 明暗外观（带微型窗口预览插画） */}
        <section className="rounded-2xl border border-line bg-surface p-5">
          <h2 className="text-body-lg font-semibold text-ink">明暗模式</h2>
          <div className="mt-3.5 grid gap-3.5 sm:grid-cols-2">
            {(
              [
                {
                  mode: 'light' as const,
                  title: '浅色模式',
                  desc: '明亮通透，适合日间阅读与整理',
                },
                {
                  mode: 'dark' as const,
                  title: '深色模式',
                  desc: '低眩光深色画布，适合夜间专注',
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
                    'group flex flex-col gap-3 rounded-xl border p-3 text-left transition-all',
                    selected
                      ? 'border-brand/45 bg-brand-soft/30 ring-1 ring-brand/25'
                      : 'border-line bg-canvas hover:border-line-strong hover:bg-subtle/30',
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
                          ? 'border-accent bg-accent text-accent-fg'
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

        {/* 主题风格色卡：直接切换，无需再打开二级弹窗 */}
        <section className="rounded-2xl border border-line bg-surface p-5">
          <h2 className="text-body-lg font-semibold text-ink">主题风格</h2>
          <p className="mt-0.5 text-body-sm text-muted">
            当前：{pack.name}
          </p>
          <div className="mt-3.5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {THEME_PACKS.map((item) => {
              const selected = item.id === themePackId;
              const primaryColor = item.id === 'pure-minimal' && theme === 'dark' ? '#8b7aff' : item.lightVars['--bg-accent'] ?? item.previewColors[0];
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectThemePack(item.id)}
                  className={cn(
                    'group flex flex-col rounded-xl border p-3 text-left transition-all',
                    selected
                      ? 'border-brand/45 bg-brand-soft/30 ring-1 ring-brand/20'
                      : 'border-line bg-canvas hover:border-line-strong hover:bg-subtle/30',
                  )}
                >
                  <div
                    className="relative flex h-16 items-end justify-between overflow-hidden rounded-lg border border-line/60 px-2.5 pb-2"
                    style={{ backgroundColor: theme === 'dark' ? item.darkVars['--bg-canvas'] ?? item.darkVars['--bg-frame'] : item.lightVars['--bg-canvas'] ?? item.lightVars['--bg-frame'] }}
                  >
                    <div
                      className="h-7 w-7 rounded-full shadow-sm"
                      style={{ backgroundColor: theme === 'dark' ? item.darkVars['--bg-accent'] : item.lightVars['--bg-accent'] }}
                    />
                    {item.hasMascot ? (
                      <MascotSvg packId={item.id} variant="charm" className="h-10 w-10" />
                    ) : (
                      <div className="flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-ink/20" />
                        <span className="h-2 w-6 rounded-full bg-ink/10" />
                      </div>
                    )}
                    {selected && (
                      <span
                        className="absolute top-1.5 right-1.5 flex h-4.5 w-4.5 items-center justify-center rounded-full text-accent-fg"
                        style={{ backgroundColor: primaryColor }}
                      >
                        <Check size={11} strokeWidth={3} />
                      </span>
                    )}
                  </div>
                  <div className="mt-2 text-body font-medium text-ink">{item.name}</div>
                  <div className="mt-0.5 line-clamp-1 text-label text-muted">{item.tagline}</div>
                </button>
              );
            })}
          </div>
        </section>

        {festival && (
          <FestivalThemeSection
            settings={festival.settings}
            activeTheme={festival.activeTheme}
            isEnabled={festival.isEnabled}
            isChromeTinted={festival.isChromeTinted}
            autoSchedule={festival.autoSchedule}
            scheduledPresetId={festival.scheduledPresetId}
            isDark={theme === 'dark'}
            onEnablePreset={festival.onEnablePreset}
            onDisable={festival.onDisable}
            onSetAutoSchedule={festival.onSetAutoSchedule}
            onSetTintChrome={festival.onSetTintChrome}
            onSetAttachEmblems={festival.onSetAttachEmblems}
            onSaveCustomTheme={festival.onSaveCustomTheme}
            onDeleteCustomTheme={festival.onDeleteCustomTheme}
          />
        )}

        {/* 陪伴玩偶挂件 */}
        <section className="rounded-2xl border border-line bg-surface p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-body-lg font-semibold text-ink">陪伴玩偶（可选）</h2>
              <p className="mt-0.5 text-body-sm text-muted">
                {pack.hasMascot
                  ? `当前陪伴伙伴：${pack.mascotName}，可按喜好开关出现位置。`
                  : '当前主题为纯净模式，切换到带玩偶的主题风格后即可开启陪伴。'}
              </p>
            </div>
          </div>

          <div className="mt-4 divide-y divide-line overflow-hidden rounded-xl border border-line bg-canvas">
            <div className="flex items-center justify-between gap-4 px-4 py-3">
              <div>
                <div className="text-body font-medium text-ink">输入框趴趴玩偶</div>
                <div className="text-label text-muted">在对话输入框上沿安静陪伴</div>
              </div>
              <Switch
                value={mascotMounts.composerPerch && pack.hasMascot}
                disabled={!pack.hasMascot}
                onChange={(checked) => onUpdateMascotMount('composerPerch', Boolean(checked))}
              />
            </div>
            <div className="flex items-center justify-between gap-4 px-4 py-3">
              <div>
                <div className="text-body font-medium text-ink">侧边栏挂件</div>
                <div className="text-label text-muted">挂在左侧导航底部的装饰小卡</div>
              </div>
              <Switch
                value={mascotMounts.sidebarCharm && pack.hasMascot}
                disabled={!pack.hasMascot}
                onChange={(checked) => onUpdateMascotMount('sidebarCharm', Boolean(checked))}
              />
            </div>
            <div className="flex items-center justify-between gap-4 px-4 py-3">
              <div>
                <div className="text-body font-medium text-ink">右下角陪伴</div>
                <div className="text-label text-muted">在知识库、笔记页面右下角待命</div>
              </div>
              <Switch
                value={mascotMounts.cornerCompanion && pack.hasMascot}
                disabled={!pack.hasMascot}
                onChange={(checked) => onUpdateMascotMount('cornerCompanion', Boolean(checked))}
              />
            </div>
          </div>
        </section>

        {/* 桌面端自动更新 */}
        {isDesktopApp && (
          <section className="space-y-3">
            <h2 className="text-body-lg font-semibold text-ink">应用更新</h2>
            <DesktopUpdatePanel />
          </section>
        )}
      </div>
    </div>
  );
}
