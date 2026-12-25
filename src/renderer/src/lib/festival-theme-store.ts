import { useEffect, useState } from 'react';
import type { FestivalThemeDefinition, FestivalThemeSettings } from '../../../shared/festival-themes';
import { DEFAULT_FESTIVAL_THEME_SETTINGS } from '../../../shared/festival-themes';
import { BUILT_IN_FESTIVAL_THEMES, isFestivalPresetId } from '../../../shared/festival-presets';
import { getActiveFestivalForDate } from '../../../shared/festival-calendar';
import { api } from './api';

const CACHE_KEY = 'knowria-festival-theme-cache-v1';
const MANUAL_ID_KEY = 'knowria-festival-manual-id-v1';

function readCache(): FestivalThemeSettings | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    return raw ? JSON.parse(raw) as FestivalThemeSettings : null;
  } catch {
    return null;
  }
}

let state: FestivalThemeSettings = { ...structuredClone(DEFAULT_FESTIVAL_THEME_SETTINGS), ...(readCache() ?? {}) };
const listeners = new Set<() => void>();

function setState(next: FestivalThemeSettings): void {
  state = next;
  try { window.localStorage.setItem(CACHE_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  for (const l of Array.from(listeners)) l();
}

function findThemeById(settings: FestivalThemeSettings, id: string | null): FestivalThemeDefinition | null {
  if (!id) return null;
  return BUILT_IN_FESTIVAL_THEMES.find(t => t.id === id) ?? settings.customThemes.find(t => t.id === id) ?? null;
}

/** 根据自动排期计算当前应该生效的节日主题 ID（非节日返回 null） */
function computeScheduledId(autoIncludeWestern = true): string | null {
  const match = getActiveFestivalForDate(new Date(), autoIncludeWestern);
  return match?.presetId ?? null;
}

let bootstrapped = false;
async function bootstrapFromServer(): Promise<void> {
  if (bootstrapped) return;
  bootstrapped = true;
  try {
    const remote = await api.getFestivalThemes({ silent: true });
    // 若服务端还没保存过 autoSchedule 字段且本地缓存已开启自动排期，保留本地开启意图并回写
    setState(remote);
    if (remote.autoSchedule) {
      const scheduledId = computeScheduledId(remote.autoIncludeWestern !== false);
      if (scheduledId !== remote.activeId || (scheduledId && !remote.enabled)) {
        void persist({ activeId: scheduledId, enabled: Boolean(scheduledId) }, false);
      }
    }
  } catch {
    // 离线时用本地缓存
  }
}

async function persist(patch: Partial<FestivalThemeSettings>, notify = true): Promise<void> {
  const prev = state;
  const next: FestivalThemeSettings = { ...prev, ...patch };
  setState(next);
  try {
    const saved = await api.saveFestivalThemes(next, { silent: true });
    setState(saved);
  } catch (error) {
    if (notify) setState(prev);
    throw error;
  }
}

/** 控件级染色应用到 document.documentElement */
function applyChromeToRoot(theme: FestivalThemeDefinition | null, tintEnabled: boolean): void {
  const root = document.documentElement;
  if (!theme || !tintEnabled || !theme.chrome) {
    delete root.dataset.festivalChrome;
    for (const key of ['--fest-btn-bg', '--fest-btn-hover', '--fest-btn-fg', '--fest-input-border', '--fest-input-ring', '--fest-switch-bg', '--fest-soft-bg', '--fest-soft-fg']) {
      root.style.removeProperty(key);
    }
    return;
  }
  const c = theme.chrome;
  root.dataset.festivalChrome = '1';
  root.style.setProperty('--fest-btn-bg', c.buttonBg);
  root.style.setProperty('--fest-btn-hover', c.buttonHoverBg || c.buttonBg);
  root.style.setProperty('--fest-btn-fg', c.buttonFg || '#ffffff');
  root.style.setProperty('--fest-input-border', c.inputBorder);
  root.style.setProperty('--fest-input-ring', c.inputRing);
  root.style.setProperty('--fest-switch-bg', c.switchBg || c.buttonBg);
  root.style.setProperty('--fest-soft-bg', c.softBg);
  root.style.setProperty('--fest-soft-fg', c.softFg);
}

export function useFestivalTheme(mascotCornerActive = false) {
  const [current, setCurrent] = useState<FestivalThemeSettings>(state);

  useEffect(() => {
    const update = () => setCurrent(state);
    listeners.add(update);
    void bootstrapFromServer();
    return () => { listeners.delete(update); };
  }, []);

  // 自动排期模式下的主题解析
  const autoSchedule = Boolean(current.autoSchedule);
  const scheduledId = autoSchedule ? computeScheduledId(current.autoIncludeWestern !== false) : current.activeId;
  const effectiveActiveId = autoSchedule ? scheduledId : current.activeId;
  const isEnabled = autoSchedule ? Boolean(effectiveActiveId) : Boolean(current.enabled && effectiveActiveId);
  const activeTheme = isEnabled ? findThemeById(current, effectiveActiveId) : null;
  const isChromeTinted = Boolean(activeTheme && current.tintChrome !== false && activeTheme.chrome);
  const emblemsEnabled = Boolean(activeTheme && current.attachEmblems !== false);

  // 注入 / 清理控件染色变量与挂件 SVG
  useEffect(() => {
    applyChromeToRoot(activeTheme, Boolean(current.tintChrome !== false));
    const root = document.documentElement;
    if (emblemsEnabled && activeTheme) {
      const emblem = activeTheme.chrome?.emblemSvg || activeTheme.elements.find(e => e.placement !== 'ambient' && e.size <= 70)?.svg || activeTheme.elements[0]?.svg;
      const composerEmblem = activeTheme.chrome?.composerEmblemSvg || activeTheme.elements.filter(e => e.placement !== 'ambient')[1]?.svg || emblem;
      const encodeSvg = (s: string) => `url("data:image/svg+xml,${encodeURIComponent(s).replace(/#/g, '%23').replace(/'/g, '%27').replace(/\(/g, '%28').replace(/\)/g, '%29')}")`;
      if (emblem) {
        root.dataset.festivalEmblems = '1';
        root.style.setProperty('--fest-emblem-img', encodeSvg(emblem));
      }
      if (composerEmblem) {
        root.style.setProperty('--fest-composer-emblem-img', encodeSvg(composerEmblem));
      }
    } else {
      delete root.dataset.festivalEmblems;
      root.style.removeProperty('--fest-emblem-img');
      root.style.removeProperty('--fest-composer-emblem-img');
    }
  }, [activeTheme, current.tintChrome, emblemsEnabled]);

  // 自动排期定时检查（每 30 秒 + 页面重新可见时），跨零点自动换上节日主题
  useEffect(() => {
    if (!autoSchedule) return undefined;
    const syncSchedule = () => {
      const nextId = computeScheduledId(state.autoIncludeWestern !== false);
      const nextEnabled = Boolean(nextId);
      if (state.activeId !== nextId || state.enabled !== nextEnabled) {
        // 记录最近一次的排期 ID，供用户在非节日时也能保持接口一致（enabled 在非节日为 false 显示休息态）
        void persist({ activeId: nextId, enabled: nextEnabled }, false).catch(() => {});
      }
    };
    syncSchedule();
    const timer = window.setInterval(syncSchedule, 30_000);
    document.addEventListener('visibilitychange', syncSchedule);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', syncSchedule);
    };
  }, [autoSchedule, current.autoIncludeWestern]);

  const enablePreset = async (id: string): Promise<void> => {
    try { window.localStorage.setItem(MANUAL_ID_KEY, id); } catch { /* ignore */ }
    // 手动选择预设时，若之前开着自动排期则退回手动模式（避免刚选了又被自动规则覆盖）
    await persist({ enabled: true, activeId: id, autoSchedule: false });
  };

  const disable = async (): Promise<void> => {
    await persist({ enabled: false, autoSchedule: false });
  };

  const setAutoSchedule = async (enabled: boolean, includeWestern?: boolean): Promise<void> => {
    if (!enabled) {
      // 关闭自动换装：回到用户上次手动选的主题（若有），否则关闭
      let lastManual: string | null = null;
      try { lastManual = window.localStorage.getItem(MANUAL_ID_KEY); } catch { /* ignore */ }
      const fallbackId = lastManual && findThemeById(state, lastManual) ? lastManual : null;
      await persist({
        autoSchedule: false,
        activeId: fallbackId,
        enabled: Boolean(fallbackId),
      });
      return;
    }
    const nextInclude = includeWestern ?? (state.autoIncludeWestern !== false);
    const schedId = computeScheduledId(nextInclude);
    await persist({
      autoSchedule: true,
      autoIncludeWestern: nextInclude,
      activeId: schedId,
      enabled: Boolean(schedId),
    });
  };

  const setTintChrome = async (tint: boolean): Promise<void> => {
    await persist({ tintChrome: tint });
  };

  const setAttachEmblems = async (attach: boolean): Promise<void> => {
    await persist({ attachEmblems: attach });
  };

  const saveCustomTheme = async (theme: FestivalThemeDefinition): Promise<void> => {
    try { window.localStorage.setItem(MANUAL_ID_KEY, theme.id); } catch { /* ignore */ }
    const exists = state.customThemes.some(t => t.id === theme.id);
    const nextCustom = exists
      ? state.customThemes.map(t => (t.id === theme.id ? theme : t))
      : [theme, ...state.customThemes].slice(0, 24);
    await persist({ customThemes: nextCustom, activeId: theme.id, enabled: true, autoSchedule: false });
  };

  const deleteCustomTheme = async (id: string): Promise<void> => {
    const nextCustom = state.customThemes.filter(t => t.id !== id);
    const isActive = current.activeId === id;
    await persist({ customThemes: nextCustom, ...(isActive ? { activeId: null, enabled: false } : {}) });
  };

  return {
    settings: current,
    activeTheme,
    isEnabled: Boolean(isEnabled && activeTheme),
    isChromeTinted,
    emblemsEnabled,
    mascotCornerActive,
    autoSchedule,
    setAttachEmblems,
    scheduledPresetId: effectiveActiveId,
    enablePreset,
    disable,
    setAutoSchedule,
    setTintChrome,
    saveCustomTheme,
    deleteCustomTheme,
    isPresetId: isFestivalPresetId,
  };
}
