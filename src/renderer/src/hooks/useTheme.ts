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

    window.localStorage.setItem(THEME_MODE_KEY, theme);
    window.localStorage.setItem(THEME_PACK_KEY, themePackId);

    const themeColorMeta = document.querySelector('meta[name="theme-color"]');
    if (themeColorMeta) {
      themeColorMeta.setAttribute(
        'content',
        theme === 'dark' ? '#111113' : '#f7f7f8',
      );
    }
  }, [theme, themePackId]);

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
