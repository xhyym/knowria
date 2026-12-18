import { Check, Moon, Sparkles, Sun } from 'lucide-react';
import { Button, Dialog, Switch, Tag } from 'tdesign-react';
import { cn } from '../../lib/cn';
import { THEME_PACKS } from '../../themes/packs';
import type {
  MascotMountSettings,
  ThemeMode,
  ThemePackId,
} from '../../themes/types';
import { MascotSvg } from '../mascot/MascotSvg';

interface ThemeWardrobeDialogProps {
  visible: boolean;
  theme: ThemeMode;
  themePackId: ThemePackId;
  mascotMounts: MascotMountSettings;
  onClose: () => void;
  onSelectThemePack: (id: ThemePackId) => void;
  onSelectThemeMode: (mode: ThemeMode) => void;
  onUpdateMount: (key: keyof MascotMountSettings, enabled: boolean) => void;
}

export function ThemeWardrobeDialog({
  visible,
  theme,
  themePackId,
  mascotMounts,
  onClose,
  onSelectThemePack,
  onSelectThemeMode,
  onUpdateMount,
}: ThemeWardrobeDialogProps) {
  const currentPack = THEME_PACKS.find((p) => p.id === themePackId) ?? THEME_PACKS[0]!;

  return (
    <Dialog
      visible={visible}
      onClose={onClose}
      header={
        <div className="flex items-center gap-2">
          <Sparkles size={18} className="text-brand" />
          <span className="text-[16px] font-semibold text-ink">主题与玩偶装扮</span>
        </div>
      }
      footer={
        <div className="flex items-center justify-between">
          <span className="text-[12.5px] text-muted">
            主题包已模块化，后续可随时扩展更多社区玩偶
          </span>
          <Button theme="primary" onClick={onClose}>
            完成
          </Button>
        </div>
      }
      width={680}
      placement="center"
      destroyOnClose={false}
    >
      <div className="space-y-6 py-1">
        {/* 1. 明暗外观切换 */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-subtle/60 px-4 py-3">
          <div>
            <div className="text-[14px] font-medium text-ink">外观模式</div>
            <div className="text-[12.5px] text-muted">
              每套玩偶主题都同步适配浅色与深色两套配色
            </div>
          </div>
          <div className="flex items-center gap-1.5 rounded-xl border border-line bg-surface p-1">
            <button
              type="button"
              onClick={() => onSelectThemeMode('light')}
              className={cn(
                'flex h-8 items-center gap-1.5 rounded-lg px-3 text-[13px] transition-colors',
                theme === 'light'
                  ? 'bg-active font-medium text-brand'
                  : 'text-secondary hover:text-ink',
              )}
            >
              <Sun size={14} />
              <span>浅色</span>
            </button>
            <button
              type="button"
              onClick={() => onSelectThemeMode('dark')}
              className={cn(
                'flex h-8 items-center gap-1.5 rounded-lg px-3 text-[13px] transition-colors',
                theme === 'dark'
                  ? 'bg-active font-medium text-brand'
                  : 'text-secondary hover:text-ink',
              )}
            >
              <Moon size={14} />
              <span>深色</span>
            </button>
          </div>
        </div>

        {/* 2. 玩偶主题皮肤画廊 */}
        <div>
          <div className="mb-3 flex items-center justify-between">
            <span className="text-[14px] font-medium text-ink">选择主题与陪伴玩偶</span>
            <span className="text-[12.5px] text-muted">
              当前：{currentPack.name}
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {THEME_PACKS.map((pack) => {
              const isSelected = pack.id === themePackId;
              return (
                <button
                  key={pack.id}
                  type="button"
                  onClick={() => onSelectThemePack(pack.id)}
                  className={cn(
                    'relative flex items-center gap-3.5 rounded-2xl border p-3.5 text-left transition-all',
                    isSelected
                      ? 'border-brand bg-brand-soft/45 shadow-[0_4px_16px_rgba(13,148,136,0.1)]'
                      : 'border-line bg-surface hover:border-line-strong hover:bg-subtle/40',
                  )}
                >
                  {/* 玩偶预览盒 */}
                  <div
                    className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-line/80"
                    style={{ backgroundColor: pack.previewColors[1] }}
                  >
                    {pack.hasMascot ? (
                      <MascotSvg
                        packId={pack.id}
                        variant="companion"
                        mood={isSelected ? 'happy' : 'idle'}
                        className="h-14 w-14"
                      />
                    ) : (
                      <div className="flex flex-col items-center gap-1">
                        <span className="h-5 w-5 rounded-full bg-zinc-900 dark:bg-zinc-200" />
                        <span className="text-[10px] font-medium text-zinc-500">
                          无挂件
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[14.5px] font-semibold text-ink">
                        {pack.name}
                      </span>
                      <Tag
                        size="small"
                        theme={isSelected ? 'primary' : 'default'}
                        variant="light"
                      >
                        {pack.badge}
                      </Tag>
                    </div>
                    <p className="mt-1 line-clamp-1 text-[12.5px] text-secondary">
                      {pack.tagline}
                    </p>
                    <div className="mt-2 flex items-center gap-1.5">
                      {pack.previewColors.map((hex, idx) => (
                        <span
                          key={`${pack.id}-swatch-${idx}`}
                          className="h-3.5 w-3.5 rounded-full border border-black/10"
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                      {pack.hasMascot && (
                        <span className="ml-1 text-[11.5px] text-muted">
                          玩偶：{pack.mascotName}
                        </span>
                      )}
                    </div>
                  </div>

                  {isSelected && (
                    <span className="absolute top-3 right-3 flex h-5 w-5 items-center justify-center rounded-full bg-brand text-white">
                      <Check size={12} strokeWidth={2.5} />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* 3. 玩偶挂载位自由开关 */}
        <div className="space-y-2.5 rounded-2xl border border-line bg-surface p-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-[14px] font-medium text-ink">玩偶挂载位置</div>
              <div className="text-[12.5px] text-muted">
                按个人习惯自由组合开启或隐藏各个挂载点
              </div>
            </div>
            {!currentPack.hasMascot && (
              <Tag size="small" variant="light">
                当前为无挂件主题
              </Tag>
            )}
          </div>

          <div className="divide-y divide-line pt-1">
            <div className="flex items-center justify-between gap-4 py-2.5">
              <div>
                <div className="text-[13.5px] font-medium text-ink">
                  输入框上沿趴件
                </div>
                <div className="text-[12px] text-muted">
                  玩偶趴在对话框边框上，打字、AI 思考与点击时实时变表情
                </div>
              </div>
              <Switch
                disabled={!currentPack.hasMascot}
                value={mascotMounts.composerPerch}
                onChange={(checked) => onUpdateMount('composerPerch', Boolean(checked))}
              />
            </div>

            <div className="flex items-center justify-between gap-4 py-2.5">
              <div>
                <div className="text-[13.5px] font-medium text-ink">
                  侧边栏摇晃吊坠
                </div>
                <div className="text-[12px] text-muted">
                  挂在左侧导航栏下方轻轻晃动，点击可随时打开主题衣橱换装
                </div>
              </div>
              <Switch
                disabled={!currentPack.hasMascot}
                value={mascotMounts.sidebarCharm}
                onChange={(checked) => onUpdateMount('sidebarCharm', Boolean(checked))}
              />
            </div>

            <div className="flex items-center justify-between gap-4 py-2.5">
              <div>
                <div className="text-[13.5px] font-medium text-ink">
                  右下角陪伴桌宠
                </div>
                <div className="text-[12px] text-muted">
                  宽屏下在右下角静静陪伴，后台任务运行或点击时冒泡互动
                </div>
              </div>
              <Switch
                disabled={!currentPack.hasMascot}
                value={mascotMounts.cornerCompanion}
                onChange={(checked) => onUpdateMount('cornerCompanion', Boolean(checked))}
              />
            </div>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
