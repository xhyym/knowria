export type ThemeMode = 'light' | 'dark';

export type ThemePackId =
  | 'celadon-cat'
  | 'matcha-shiba'
  | 'cloud-bunny'
  | 'amber-fox'
  | 'pure-minimal'
  | 'modern-ai';

export type MascotMood = 'idle' | 'typing' | 'thinking' | 'happy';

export type MascotVariant = 'perch' | 'charm' | 'companion';

export interface MascotMountSettings {
  composerPerch: boolean;
  sidebarCharm: boolean;
  cornerCompanion: boolean;
}

export interface ThemePack {
  id: ThemePackId;
  name: string;
  mascotName: string;
  tagline: string;
  badge: string;
  previewColors: [string, string, string];
  hasMascot: boolean;
  quotes: {
    idle: string[];
    thinking: string[];
    click: string[];
  };
  lightVars: Record<string, string>;
  darkVars: Record<string, string>;
}
