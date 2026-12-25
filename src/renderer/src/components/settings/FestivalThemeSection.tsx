import { useState } from 'react';
import {
  CalendarClock,
  Check,
  Loader2,
  Palette,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { Switch } from 'tdesign-react';
import type { FestivalThemeDefinition } from '../../../../shared/festival-themes';
import { BUILT_IN_FESTIVAL_THEMES } from '../../../../shared/festival-presets';
import { getNextFestivalForDate } from '../../../../shared/festival-calendar';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import { notifyError, notifySuccess } from '../../lib/notify';
import { confirmAction } from '../ui/ConfirmDialogHost';
import { FestivalSvg } from '../festival/FestivalOverlay';

export interface FestivalSectionProps {
  settings: {
    enabled: boolean;
    activeId: string | null;
    tintChrome?: boolean;
    attachEmblems?: boolean;
    autoSchedule?: boolean;
    autoIncludeWestern?: boolean;
    customThemes: FestivalThemeDefinition[];
  };
  activeTheme: FestivalThemeDefinition | null;
  isEnabled: boolean;
  isChromeTinted: boolean;
  autoSchedule: boolean;
  scheduledPresetId: string | null;
  isDark: boolean;
  onEnablePreset: (id: string) => Promise<void>;
  onDisable: () => Promise<void>;
  onSetAutoSchedule: (enabled: boolean, includeWestern?: boolean) => Promise<void>;
  onSetTintChrome: (tint: boolean) => Promise<void>;
  onSetAttachEmblems: (attach: boolean) => Promise<void>;
  onSaveCustomTheme: (theme: FestivalThemeDefinition) => Promise<void>;
  onDeleteCustomTheme: (id: string) => Promise<void>;
}

const PRESET_ORDER = [
  'preset-spring-new-year',
  'preset-lantern-festival',
  'preset-qingming',
  'preset-labor-day',
  'preset-dragon-boat',
  'preset-qixi',
  'preset-mid-autumn',
  'preset-national-day',
  'preset-double-ninth',
  'preset-new-year',
  'preset-christmas-snow',
  'preset-halloween',
  'preset-sakura-spring',
  'preset-autumn-ginkgo',
];

const PRESET_DATE_HINTS: Record<string, string> = {
  'preset-spring-new-year': '除夕–初七',
  'preset-lantern-festival': '正月十五',
  'preset-qingming': '4月4–6日',
  'preset-labor-day': '5月1–5日',
  'preset-dragon-boat': '五月初五',
  'preset-qixi': '七月初七',
  'preset-mid-autumn': '八月十五',
  'preset-national-day': '10月1–7日',
  'preset-double-ninth': '九月初九',
  'preset-new-year': '12月31–1月2日',
  'preset-christmas-snow': '12月23–26日',
  'preset-halloween': '10月30–11月1日',
  'preset-sakura-spring': '季节氛围',
  'preset-autumn-ginkgo': '季节氛围',
};

const PROMPT_SUGGESTIONS = [
  '圣诞夜的小树挂满彩灯，还有雪人和飘雪',
  '春节大红灯笼高高挂，金元宝与福字红包',
  '端午节粽子飘香，赛龙舟碧波荡漾',
  '中秋圆月下玉兔捣药，桂花飘香',
  '七夕牛郎织女鹊桥相会，星光点点',
  '元宵节满城花灯与热腾腾的汤圆',
  '清明节柳枝细雨，青团与油纸伞',
];

export function FestivalThemePreview({ theme, isDark }: { theme: FestivalThemeDefinition; isDark: boolean }) {
  const cornerElements = theme.elements.filter(e => e.placement !== 'ambient');
  const ambientElements = theme.elements.filter(e => e.placement === 'ambient').slice(0, 10);
  return (
    <div
      className="relative h-[104px] w-full overflow-hidden rounded-xl border border-line/60"
      style={{
        backgroundColor: isDark ? '#19191f' : '#fbfbfd',
        backgroundImage: isDark ? theme.auraDark : theme.auraLight,
      }}
    >
      {/* 模拟界面骨架，展示控件染色效果 */}
      <div className="absolute top-3 left-[24%] right-[24%] flex flex-col gap-1.5 opacity-85">
        <div className="flex items-center justify-between">
          <div className="h-2 w-12 rounded-full" style={{ backgroundColor: isDark ? 'rgba(255,255,255,0.22)' : 'rgba(28,28,36,0.16)' }} />
          {theme.chrome && (
            <div className="h-3 w-9 rounded-md" style={{ backgroundColor: theme.chrome.buttonBg }} />
          )}
        </div>
        <div
          className="h-6 rounded-lg border shadow-sm"
          style={{
            backgroundColor: isDark ? '#202027' : '#ffffff',
            borderColor: theme.chrome ? theme.chrome.inputBorder : (isDark ? 'rgba(255,255,255,0.08)' : 'rgba(24,24,43,0.07)'),
          }}
        />
      </div>

      {ambientElements.map((el, idx) => (
        <div
          key={`p-${idx}`}
          className="absolute"
          style={{
            left: `${el.xPercent ?? (idx * 13) % 90}%`,
            top: `${18 + ((idx * 23) % 65)}%`,
            width: Math.max(8, Math.round(el.size * 0.48)),
            height: Math.max(8, Math.round(el.size * 0.48)),
            opacity: el.opacity * 0.8,
          }}
        >
          <FestivalSvg svg={el.svg} />
        </div>
      ))}

      {cornerElements.slice(0, 7).map((el, idx) => {
        const isRight = el.corner.includes('right');
        const isBottom = el.corner.includes('bottom');
        const scale = el.size / 72;
        return (
          <div
            key={`c-${idx}`}
            className="absolute"
            style={{
              [isRight ? 'right' : 'left']: `${Math.round(el.offsetX * 0.32)}px`,
              [isBottom ? 'bottom' : 'top']: `${Math.round(el.offsetY * 0.35)}px`,
              width: Math.round(el.size * 0.58 * Math.min(1.4, scale + 0.3)),
              height: Math.round(el.size * 0.58 * Math.min(1.4, scale + 0.3)),
              opacity: el.opacity,
              transform: `rotate(${el.rotate ?? 0}deg)`,
            }}
          >
            <FestivalSvg svg={el.svg} />
          </div>
        );
      })}
    </div>
  );
}

export function FestivalThemeSection(props: FestivalSectionProps) {
  const { settings, activeTheme, isEnabled, isDark, autoSchedule } = props;
  const tintChrome = settings.tintChrome !== false;

  const [prompt, setPrompt] = useState('');
  const [draftTheme, setDraftTheme] = useState<FestivalThemeDefinition | null>(null);
  const [refinement, setRefinement] = useState('');
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [showScheduleCalendar, setShowScheduleCalendar] = useState(false);

  const nextFestival = getNextFestivalForDate(new Date(), settings.autoIncludeWestern !== false);
  const orderedPresets = PRESET_ORDER
    .map(id => BUILT_IN_FESTIVAL_THEMES.find(t => t.id === id))
    .filter((t): t is FestivalThemeDefinition => Boolean(t));

  const handleToggleMaster = async (checked: boolean) => {
    try {
      if (checked) {
        await props.onEnablePreset(settings.activeId || 'preset-christmas-snow');
        notifySuccess('节日主题已开启');
      } else {
        await props.onDisable();
        notifySuccess('已关闭节日主题');
      }
    } catch (e) {
      notifyError(e instanceof Error ? e.message : '切换节日主题失败');
    }
  };

  const handleToggleAuto = async (checked: boolean) => {
    try {
      await props.onSetAutoSchedule(checked);
      notifySuccess(checked
        ? '已开启节日自动换装：每个节日当天自动换上对应主题，节后恢复干净界面'
        : '已关闭自动换装，已恢复手动选择');
    } catch (e) {
      notifyError(e instanceof Error ? e.message : '切换自动换装失败');
    }
  };

  const handleToggleTint = async (checked: boolean) => {
    try {
      await props.onSetTintChrome(checked);
      notifySuccess(checked ? '按钮、输入框与开关已跟随节日主题染色' : '已关闭控件染色，仅保留背景装饰');
    } catch (e) {
      notifyError(e instanceof Error ? e.message : '切换控件染色失败');
    }
  };

  const handleSelectPreset = async (theme: FestivalThemeDefinition) => {
    try {
      await props.onEnablePreset(theme.id);
      notifySuccess(`已应用「${theme.name}」${tintChrome ? '（按钮与输入框已同步染色）' : ''}`);
    } catch (e) {
      notifyError(e instanceof Error ? e.message : '应用节日主题失败');
    }
  };

  const handleGenerate = async (isRefine: boolean) => {
    if (isRefine && !refinement.trim()) {
      notifyError('请输入想要微调的要求，例如「雪花再多一点、按钮改成暖金色」');
      return;
    }
    if (!isRefine && !prompt.trim()) {
      notifyError('请先描述你想要的节日主题，例如「端午粽子与龙舟」');
      return;
    }
    setGenerating(true);
    try {
      const generated = await api.generateFestivalTheme({
        prompt: isRefine ? (draftTheme?.prompt || prompt || draftTheme?.name || '') : prompt.trim(),
        ...(isRefine ? { refinement: refinement.trim(), previousTheme: draftTheme } : {}),
      });
      setDraftTheme(generated);
      if (isRefine) setRefinement('');
      notifySuccess(`已生成「${generated.name}」预览`);
    } catch (e) {
      notifyError(e instanceof Error ? e.message : 'AI 生成节日主题失败，请稍后重试');
    } finally {
      setGenerating(false);
    }
  };

  const handleApplyDraft = async () => {
    if (!draftTheme) return;
    setSaving(true);
    try {
      await props.onSaveCustomTheme(draftTheme);
      setDraftTheme(null);
      notifySuccess(`「${draftTheme.name}」已保存并应用到界面`);
    } catch (e) {
      notifyError(e instanceof Error ? e.message : '保存自定义主题失败');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCustom = async (theme: FestivalThemeDefinition) => {
    const ok = await confirmAction({
      title: `删除主题「${theme.name}」？`,
      description: '只会删除这套自定义主题，不影响你的配色主题与资料。',
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await props.onDeleteCustomTheme(theme.id);
      notifySuccess('已删除自定义主题');
    } catch (e) {
      notifyError(e instanceof Error ? e.message : '删除失败');
    }
  };

  const masterSwitchOn = autoSchedule ? true : isEnabled;

  return (
    <section className="rounded-2xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-body-lg font-semibold text-ink">节日氛围主题</h2>
            {autoSchedule ? (
              <span className="rounded-full bg-brand-soft px-2 py-0.5 text-caption font-medium text-brand-fg">
                {isEnabled && activeTheme ? `今日应景：${activeTheme.name}` : '自动换装已开启'}
              </span>
            ) : isEnabled && activeTheme ? (
              <span
                className="rounded-full px-2 py-0.5 text-caption font-medium"
                style={{
                  backgroundColor: tintChrome && activeTheme.chrome ? activeTheme.chrome.softBg : (activeTheme.badgeColor || '#16a34a'),
                  color: tintChrome && activeTheme.chrome ? activeTheme.chrome.softFg : '#ffffff',
                }}
              >
                {activeTheme.badgeLabel || activeTheme.name}
              </span>
            ) : null}
          </div>
          <p className="mt-0.5 text-body-sm text-muted">
            内置国内传统节日与法定节假日的主题装饰；可以手动挑选，也可以让应用在每个节日当天自动换上。
          </p>
        </div>
        {!autoSchedule && (
          <div className="flex shrink-0 items-center gap-2.5 text-body-sm text-secondary">
            <span>{isEnabled ? '已开启' : '已关闭'}</span>
            <Switch value={masterSwitchOn} onChange={(val) => void handleToggleMaster(Boolean(val))} aria-label="开启节日主题" />
          </div>
        )}
      </div>

      {/* 核心设置行 */}
      <div className="mt-4 divide-y divide-line rounded-xl border border-line bg-canvas">
        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <CalendarClock size={18} className="mt-0.5 shrink-0 text-brand-fg" />
            <div>
              <div className="text-body font-medium text-ink">到节日自动换装</div>
              <p className="mt-0.5 text-caption leading-relaxed text-muted">
                {autoSchedule
                  ? (isEnabled && activeTheme
                    ? `当前正值「${activeTheme.name}」，已自动应用对应主题；节日结束后会自动恢复干净界面。`
                    : `今天不是排期内的节日，界面保持干净；下一个节日是「${nextFestival.name}」（${nextFestival.dateLabel}，还有 ${nextFestival.daysUntil} 天）。`)
                  : '自动识别春节、元宵、清明、五一、端午、七夕、中秋、国庆、重阳、元旦（农历节日已按公历精确排期）。'}
              </p>
              <div className="mt-1.5 flex flex-wrap items-center gap-3 text-caption">
                <button type="button" onClick={() => setShowScheduleCalendar(v => !v)} className="text-brand-fg hover:underline">
                  {showScheduleCalendar ? '收起全年排期表' : '查看全年节日排期表'}
                </button>
                {autoSchedule && (
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-muted">
                    <input
                      type="checkbox"
                      checked={settings.autoIncludeWestern !== false}
                      onChange={(e) => void props.onSetAutoSchedule(true, e.target.checked).catch(err => notifyError(err instanceof Error ? err.message : '设置失败'))}
                      className="h-3.5 w-3.5 accent-current"
                    />
                    <span>也包含圣诞节与万圣节</span>
                  </label>
                )}
              </div>
            </div>
          </div>
          <div className="shrink-0"><Switch value={autoSchedule} onChange={(val) => void handleToggleAuto(Boolean(val))} aria-label="到节日自动换装" /></div>
        </div>

        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <Palette size={18} className="mt-0.5 shrink-0 text-brand-fg" />
            <div className="min-w-0">
              <div className="text-body font-medium text-ink">按钮与输入框同步染色</div>
              <p className="mt-0.5 text-caption leading-relaxed text-muted">
                让主按钮（如新建对话、发送、保存）、输入框聚焦边框、开关和小标签跟着主题配色一起变。关闭则只换背景装饰。
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            {tintChrome && activeTheme?.chrome && (
              <div className="hidden items-center gap-1.5 rounded-lg border border-line bg-surface px-2 py-1 sm:flex">
                <span className="inline-flex h-5 items-center rounded px-2 text-[10px] font-medium" style={{ backgroundColor: activeTheme.chrome.buttonBg, color: activeTheme.chrome.buttonFg }}>
                  按钮
                </span>
                <span className="inline-flex h-5 w-14 items-center rounded border px-1.5 text-[10px]" style={{ borderColor: activeTheme.chrome.inputBorder }}>
                  输入框
                </span>
              </div>
            )}
            <Switch value={tintChrome} onChange={(val) => void handleToggleTint(Boolean(val))} aria-label="按钮与输入框同步染色" />
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <Sparkles size={18} className="mt-0.5 shrink-0 text-brand-fg" />
            <div className="min-w-0">
              <div className="text-body font-medium text-ink">在按钮与输入框上挂小装饰</div>
              <p className="mt-0.5 text-caption leading-relaxed text-muted">
                在主按钮角上别一枚小装饰、发送圆钮上戴圣诞帽、对话输入框左角挂挂件（如小树、灯笼、粽子、月饼），不挡点击。开启右下角陪伴玩偶时会自动避开。
              </p>
            </div>
          </div>
          <div className="shrink-0"><Switch value={settings.attachEmblems !== false} onChange={(val) => void props.onSetAttachEmblems(Boolean(val)).catch(e => notifyError(e instanceof Error ? e.message : '切换失败'))} aria-label="在按钮与输入框上挂小装饰" /></div>
        </div>

        {showScheduleCalendar && (
          <div className="bg-subtle/30 px-4 py-3">
            <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-caption sm:grid-cols-3">
              {orderedPresets.map(p => {
                const activeNow = settings.enabled && settings.activeId === p.id && autoSchedule;
                return (
                  <div key={p.id} className={cn('flex items-center justify-between rounded-md px-2 py-1', activeNow && 'bg-brand-soft font-medium text-brand-fg')}>
                    <span>{p.name}</span>
                    <span className="text-muted">{PRESET_DATE_HINTS[p.id]}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* 预设网格 */}
      <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {orderedPresets.map((item) => {
          const selected = isEnabled && (autoSchedule ? settings.activeId === item.id : settings.activeId === item.id);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => void handleSelectPreset(item)}
              className={cn(
                'group flex flex-col rounded-xl border p-2.5 text-left transition-all',
                selected
                  ? 'border-brand/45 bg-brand-soft/20 ring-1 ring-brand/20'
                  : 'border-line bg-canvas hover:border-line-strong',
              )}
            >
              <div className="relative">
                <FestivalThemePreview theme={item} isDark={isDark} />
                {selected && (
                  <span className="absolute top-1.5 right-1.5 flex h-5 w-5 items-center justify-center rounded-full text-white" style={{ backgroundColor: item.chrome?.buttonBg || item.badgeColor || 'var(--bg-accent)' }}>
                    <Check size={12} strokeWidth={3} />
                  </span>
                )}
              </div>
              <div className="mt-2 flex items-center justify-between gap-2 px-0.5">
                <span className="text-body font-medium text-ink">{item.name}</span>
                {selected ? (
                  <span className="text-caption font-medium text-brand-fg">使用中</span>
                ) : (
                  <span className="text-[11px] text-muted">{PRESET_DATE_HINTS[item.id]}</span>
                )}
              </div>
              <div className="mt-0.5 line-clamp-1 px-0.5 text-caption text-muted">{item.tagline}</div>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setAiOpen(v => !v)}
          className={cn(
            'flex min-h-[180px] flex-col items-center justify-center rounded-xl border border-dashed p-3 text-center transition-colors',
            aiOpen ? 'border-brand/50 bg-brand-soft/25' : 'border-line-strong bg-canvas hover:border-brand/40 hover:bg-brand-soft/10',
          )}
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-soft text-brand-fg">
            <Sparkles size={19} />
          </span>
          <span className="mt-2 text-body font-medium text-ink">AI 自定义主题</span>
          <span className="mt-1 max-w-[200px] text-caption leading-relaxed text-muted">输入一句话，AI 同时画出小装饰并搭配按钮与输入框主题色</span>
        </button>
      </div>

      {/* AI 自定义面板 */}
      {aiOpen && (
        <div className="mt-4 space-y-4 rounded-2xl border border-brand/20 bg-brand-soft/15 p-4">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-body-sm font-semibold text-ink">
              <Wand2 size={15} className="text-brand-fg" />
              用一句话设计你的专属节日主题
            </span>
            <button type="button" onClick={() => { setAiOpen(false); setDraftTheme(null); }} className="text-muted hover:text-ink">
              <X size={15} />
            </button>
          </div>

          <div className="space-y-2">
            <textarea
              rows={2}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="例如：春节大红灯笼和舞狮，按钮换成喜庆的中国红，金元宝轻轻飘落…"
              className="w-full resize-none rounded-[10px] border border-line bg-surface px-3 py-2.5 text-[13px] leading-relaxed text-ink outline-none placeholder:text-muted focus:border-brand"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-caption text-muted">灵感试试：</span>
              {PROMPT_SUGGESTIONS.map(s => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setPrompt(s)}
                  className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-caption text-secondary transition-colors hover:border-brand/40 hover:text-brand-fg"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-caption text-muted">AI 会自动生成小插画、画布光晕和按钮/输入框配色</p>
            <button type="button" disabled={generating} onClick={() => void handleGenerate(false)} className="mc-btn mc-btn-primary">
              {generating ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
              <span>{generating ? 'AI 正在创作配色与插画…' : 'AI 生成主题预览'}</span>
            </button>
          </div>

          {generating && <p className="text-caption text-muted">正在绘制原创矢量装饰并调校控件色（保证按钮文字对比度清晰），通常需要 15~40 秒…</p>}

          {draftTheme && !generating && (
            <div className="rounded-2xl border border-line bg-surface p-3.5">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-body font-semibold text-ink">{draftTheme.name}</span>
                  <span className="ml-2 text-caption text-muted">{draftTheme.tagline}</span>
                </div>
                {draftTheme.chrome && (
                  <div className="flex items-center gap-2 text-caption text-muted">
                    <span>控件色样：</span>
                    <span className="inline-flex h-6 items-center rounded-md px-2.5 text-[11px] font-medium" style={{ backgroundColor: draftTheme.chrome.buttonBg, color: draftTheme.chrome.buttonFg }}>
                      主按钮
                    </span>
                    <span className="inline-flex h-6 w-20 items-center rounded-md border bg-canvas px-2" style={{ borderColor: draftTheme.chrome.inputBorder, boxShadow: `0 0 0 2px ${draftTheme.chrome.inputRing}` }}>
                      输入框
                    </span>
                  </div>
                )}
              </div>
              <FestivalThemePreview theme={draftTheme} isDark={isDark} />

              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <input
                  value={refinement}
                  onChange={(e) => setRefinement(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && refinement.trim()) void handleGenerate(true); }}
                  placeholder="继续微调：如「按钮改成朱砂红」「再多加点飘落的小灯笼」…"
                  className="h-9 min-w-0 flex-1 rounded-[10px] border border-line bg-canvas px-3 text-[13px] text-ink outline-none placeholder:text-muted focus:border-brand"
                />
                <button type="button" disabled={!refinement.trim() || generating} onClick={() => void handleGenerate(true)} className="mc-btn mc-btn-secondary shrink-0">
                  微调重绘
                </button>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                <span className="text-caption text-muted">应用后会自动保存到「我的自定义主题」</span>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => setDraftTheme(null)} disabled={saving} className="mc-btn mc-btn-secondary mc-btn-sm">丢弃</button>
                  <button type="button" onClick={() => void handleApplyDraft()} disabled={saving} className="mc-btn mc-btn-primary mc-btn-sm">
                    {saving ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                    <span>应用并保存这个主题</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {settings.customThemes.length > 0 && (
        <div className="mt-5 border-t border-line pt-4">
          <h3 className="mb-3 text-body-sm font-semibold text-ink">我的自定义主题（{settings.customThemes.length}）</h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {settings.customThemes.map(theme => {
              const selected = isEnabled && settings.activeId === theme.id && !autoSchedule;
              return (
                <div
                  key={theme.id}
                  className={cn(
                    'group relative flex flex-col rounded-xl border p-2.5 transition-all',
                    selected ? 'border-brand/45 bg-brand-soft/20 ring-1 ring-brand/20' : 'border-line bg-canvas hover:border-line-strong',
                  )}
                >
                  <button type="button" onClick={() => void handleSelectPreset(theme)} className="text-left">
                    <FestivalThemePreview theme={theme} isDark={isDark} />
                  </button>
                  <div className="mt-2 flex items-center justify-between gap-2 px-0.5">
                    <button type="button" onClick={() => void handleSelectPreset(theme)} className="truncate text-left text-body font-medium text-ink hover:text-brand-fg">
                      {theme.name}
                    </button>
                    <div className="flex items-center gap-1.5">
                      {theme.prompt && (
                        <button
                          type="button"
                          title="AI 微调此主题"
                          onClick={() => { setAiOpen(true); setDraftTheme(theme); setPrompt(theme.prompt || theme.name); setRefinement(''); }}
                          className="rounded p-1 text-muted hover:bg-hover hover:text-brand-fg"
                        >
                          <Wand2 size={12} />
                        </button>
                      )}
                      <button type="button" title="删除主题" onClick={() => void handleDeleteCustom(theme)} className="rounded p-1 text-muted hover:bg-danger-soft hover:text-danger">
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                  <div className="line-clamp-1 px-0.5 text-caption text-muted">{theme.tagline}</div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
