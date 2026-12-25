import { useEffect, useState } from 'react';
import {
  DEFAULT_MASCOT_MOUNTS,
  DEFAULT_THEME_PACK_ID,
  getThemePack,
  THEME_PACKS,
} from '../themes/packs';
import type {
  MascotMountSettings,
  ThemeMode,
  ThemePackId,
} from '../themes/types';

const THEME_MODE_KEY = 'knowria-theme';
const THEME_PACK_KEY = 'knowria-theme-pack';
const MASCOT_MOUNTS_KEY = 'knowria-mascot-mounts-v2';

function getInitialThemeMode(): ThemeMode {
  if (typeof window === 'undefined') return 'light';
  return window.localStorage.getItem(THEME_MODE_KEY) === 'dark' ? 'dark' : 'light';
}

function getInitialThemePack(): ThemePackId {
  if (typeof window === 'undefined') return DEFAULT_THEME_PACK_ID;
  const saved = window.localStorage.getItem(THEME_PACK_KEY);
  // 旧版本默认主题写入过 pure-minimal，升级到新默认「星雾紫」视觉时一次性迁移（用户之后可再手动选回纯净黑白）。
  if (saved === 'pure-minimal' && !window.localStorage.getItem(`${THEME_PACK_KEY}-migrated-v2`)) {
    window.localStorage.setItem(`${THEME_PACK_KEY}-migrated-v2`, '1');
    window.localStorage.setItem(THEME_PACK_KEY, DEFAULT_THEME_PACK_ID);
    return DEFAULT_THEME_PACK_ID;
  }
  if (saved && THEME_PACKS.some((pack) => pack.id === saved)) {
    return saved as ThemePackId;
  }
  return DEFAULT_THEME_PACK_ID;
}

function getInitialMounts(): MascotMountSettings {
  if (typeof window === 'undefined') return DEFAULT_MASCOT_MOUNTS;
  try {
    const raw = window.localStorage.getItem(MASCOT_MOUNTS_KEY);
    if (!raw) return DEFAULT_MASCOT_MOUNTS;
    const parsed = JSON.parse(raw) as Partial<MascotMountSettings>;
    return {
      composerPerch: parsed.composerPerch ?? DEFAULT_MASCOT_MOUNTS.composerPerch,
      sidebarCharm: parsed.sidebarCharm ?? DEFAULT_MASCOT_MOUNTS.sidebarCharm,
      cornerCompanion: parsed.cornerCompanion ?? DEFAULT_MASCOT_MOUNTS.cornerCompanion,
    };
  } catch {
    return DEFAULT_MASCOT_MOUNTS;
  }
}

export function useTheme() {
  const [theme, setTheme] = useState<ThemeMode>(getInitialThemeMode);
  const [themePackId, setThemePackId] = useState<ThemePackId>(getInitialThemePack);
  const [mascotMounts, setMascotMounts] = useState<MascotMountSettings>(getInitialMounts);

  const themePack = getThemePack(themePackId);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.setAttribute('data-theme', 'dark');
      root.setAttribute('theme-mode', 'dark');
      root.classList.add('dark');
    } else {
      root.removeAttribute('data-theme');
      root.removeAttribute('theme-mode');
      root.classList.remove('dark');
    }
    root.setAttribute('data-theme-pack', themePackId);

    // 主题包换肤：注入品牌色与画布/侧栏/边框色及柔和阴影；切换时完整移除上次注入的键还原默认。
    const PACK_VARS = new Set([
      '--brand-primary',
      '--brand-fg',
      '--brand-soft',
      '--bg-accent',
      '--text-accent-fg',
      '--bg-frame',
      '--bg-sidebar',
      '--bg-canvas',
      '--bg-surface',
      '--bg-elevated',
      '--bg-subtle',
      '--bg-hover',
      '--bg-active',
      '--bg-user-bubble',
      '--border-line',
      '--border-line-strong',
      '--canvas-shadow',
      '--composer-shadow',
      '--popover-shadow',
      '--hero-aura',
      '--td-brand-color',
      '--td-brand-color-hover',
      '--td-brand-color-focus',
      '--td-brand-color-active',
      '--td-brand-color-light',
      '--td-brand-color-light-hover',
      '--td-bg-color-page',
      '--td-bg-color-container',
      '--td-bg-color-secondarycontainer',
      '--td-border-level-1-color',
      '--td-border-level-2-color',
    ]);
    const prevInjected = (root.getAttribute('data-brand-vars') || '').split(',').filter(Boolean);
    for (const key of prevInjected) root.style.removeProperty(key);

    const sourceVars = theme === 'dark' ? themePack.darkVars : themePack.lightVars;
    const applied: string[] = [];
    for (const [key, value] of Object.entries(sourceVars)) {
      if (!PACK_VARS.has(key) || typeof value !== 'string') continue;
      root.style.setProperty(key, value);
      applied.push(key);
    }
    if (!applied.includes('--brand-fg') && sourceVars['--bg-accent']) {
      root.style.setProperty('--brand-fg', sourceVars['--bg-accent']);
      applied.push('--brand-fg');
    }
    root.setAttribute('data-brand-vars', applied.join(','));

    window.localStorage.setItem(THEME_MODE_KEY, theme);
    window.localStorage.setItem(THEME_PACK_KEY, themePackId);

    const themeColorMeta = document.querySelector('meta[name="theme-color"]');
    if (themeColorMeta) {
      themeColorMeta.setAttribute(
        'content',
        root.style.getPropertyValue('--bg-frame').trim() || (theme === 'dark' ? '#131317' : '#f4f4f7'),
      );
    }
  }, [theme, themePackId, themePack]);

  useEffect(() => {
    window.localStorage.setItem(MASCOT_MOUNTS_KEY, JSON.stringify(mascotMounts));
  }, [mascotMounts]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  };

  const updateMascotMount = (key: keyof MascotMountSettings, enabled: boolean) => {
    setMascotMounts((prev) => ({ ...prev, [key]: enabled }));
  };

  return {
    theme,
    setTheme,
    toggleTheme,
    themePackId,
    themePack,
    setThemePackId,
    mascotMounts,
    updateMascotMount,
  };
}
