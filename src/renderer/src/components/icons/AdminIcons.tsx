import { cn } from '../../lib/cn';
import { CustomSvgMarkup, useIconSlotOverride } from '../../lib/icon-registry';

export type AdminIconKind =
  | 'overview'
  | 'channels'
  | 'workspace'
  | 'models'
  | 'knowledge'
  | 'notes'
  | 'storage'
  | 'tasks'
  | 'harness'
  | 'appearance'
  | 'chat-model'
  | 'embedding-model'
  | 'reranker-model'
  | 'sync'
  | 'shield'
  | 'webhook'
  | 'import'
  | 'reindex'
  | 'migrate'
  | 'mascot'
  | 'finance'
  | 'legal'
  | 'education'
  | 'engineering'
  | 'search'
  | 'resources';

interface AdminIconProps {
  kind: AdminIconKind;
  size?: number;
  className?: string;
}

interface Palette {
  bg: string;
  darkBg: string;
  fg: string;
  soft: string;
}

const PALETTES: Record<AdminIconKind, Palette> = {
  overview: { bg: '#EEF2FF', darkBg: '#1E2242', fg: '#4F46E5', soft: '#A5B4FC' },
  channels: { bg: '#E6F9F3', darkBg: '#122E27', fg: '#0D9488', soft: '#5EEAD4' },
  workspace: { bg: '#EFF6FF', darkBg: '#16243B', fg: '#2563EB', soft: '#93C5FD' },
  models: { bg: '#F3EEFF', darkBg: '#251D3D', fg: '#7C3AED', soft: '#C4B5FD' },
  knowledge: { bg: '#FEF3C7', darkBg: '#302512', fg: '#D97706', soft: '#FCD34D' },
  notes: { bg: '#FFF1EC', darkBg: '#331E18', fg: '#EA580C', soft: '#FDBA74' },
  storage: { bg: '#ECFEFF', darkBg: '#112A30', fg: '#0891B2', soft: '#67E8F9' },
  tasks: { bg: '#ECFDF5', darkBg: '#122B20', fg: '#059669', soft: '#6EE7B7' },
  harness: { bg: '#FFF1F2', darkBg: '#33181D', fg: '#E11D48', soft: '#FDA4AF' },
  appearance: { bg: '#FDF2F8', darkBg: '#311929', fg: '#DB2777', soft: '#F9A8D4' },
  'chat-model': { bg: '#EEF2FF', darkBg: '#1D2240', fg: '#4F46E5', soft: '#A5B4FC' },
  'embedding-model': { bg: '#ECFDF5', darkBg: '#122B20', fg: '#059669', soft: '#6EE7B7' },
  'reranker-model': { bg: '#FFFBEB', darkBg: '#302412', fg: '#D97706', soft: '#FCD34D' },
  sync: { bg: '#F0F9FF', darkBg: '#132738', fg: '#0284C7', soft: '#7DD3FC' },
  shield: { bg: '#ECFDF5', darkBg: '#122B20', fg: '#059669', soft: '#6EE7B7' },
  webhook: { bg: '#F5F3FF', darkBg: '#241B3A', fg: '#7C3AED', soft: '#C4B5FD' },
  import: { bg: '#EFF6FF', darkBg: '#16243B', fg: '#2563EB', soft: '#93C5FD' },
  reindex: { bg: '#FEF3C7', darkBg: '#302512', fg: '#D97706', soft: '#FCD34D' },
  migrate: { bg: '#ECFEFF', darkBg: '#112A30', fg: '#0891B2', soft: '#67E8F9' },
  mascot: { bg: '#FFF7ED', darkBg: '#302014', fg: '#EA580C', soft: '#FDBA74' },
  finance: { bg: '#FFFBEB', darkBg: '#302410', fg: '#D97706', soft: '#FCD34D' },
  legal: { bg: '#EEF2FF', darkBg: '#1C2040', fg: '#4338CA', soft: '#A5B4FC' },
  education: { bg: '#ECFDF5', darkBg: '#102B22', fg: '#059669', soft: '#6EE7B7' },
  engineering: { bg: '#F0F9FF', darkBg: '#122738', fg: '#0284C7', soft: '#7DD3FC' },
  search: { bg: '#F5F3FF', darkBg: '#231B38', fg: '#7C3AED', soft: '#C4B5FD' },
  resources: { bg: '#EEF4FF', darkBg: '#172342', fg: '#3370FF', soft: '#93B4FF' },
};

function renderGlyph(kind: AdminIconKind, fg: string, soft: string) {
  switch (kind) {
    case 'overview':
      return (
        <>
          <rect x="7.5" y="7.5" width="9.2" height="9.2" rx="2.4" fill={fg} />
          <rect x="19.2" y="7.5" width="9.3" height="6" rx="2.2" fill={soft} />
          <rect x="19.2" y="16" width="9.3" height="12.5" rx="2.4" fill={fg} fillOpacity="0.85" />
          <rect x="7.5" y="19.2" width="9.2" height="9.3" rx="2.4" fill={soft} />
        </>
      );
    case 'channels':
      return (
        <>
          <rect x="8.5" y="11.5" width="19" height="15" rx="4.2" fill={fg} />
          <rect x="5.5" y="15" width="3" height="8" rx="1.5" fill={soft} />
          <rect x="27.5" y="15" width="3" height="8" rx="1.5" fill={soft} />
          <path d="M18 11.5V8.5" stroke={fg} strokeWidth="2" strokeLinecap="round" />
          <circle cx="18" cy="7.2" r="1.5" fill={soft} />
          <circle cx="14" cy="18.2" r="1.7" fill="#FFFFFF" />
          <circle cx="22" cy="18.2" r="1.7" fill="#FFFFFF" />
          <path d="M14.5 22.5H21.5" stroke={soft} strokeWidth="1.8" strokeLinecap="round" />
        </>
      );
    case 'workspace':
      return (
        <>
          <circle cx="14.5" cy="14" r="3.6" fill={fg} />
          <path d="M8.5 25.5C8.5 22.19 11.19 19.5 14.5 19.5C17.81 19.5 20.5 22.19 20.5 25.5" fill={fg} />
          <circle cx="23" cy="15.2" r="2.7" fill={soft} />
          <path d="M19.8 25.5C20.2 22.8 21.9 20.8 24.1 20.8C26.2 20.8 27.6 22.5 27.8 25.5" fill={soft} />
        </>
      );
    case 'models':
      return (
        <>
          <rect x="11" y="11" width="14" height="14" rx="3.5" fill={fg} />
          <rect x="14.5" y="14.5" width="7" height="7" rx="1.8" fill={soft} />
          <path
            d="M15 7.5V10.5M21 7.5V10.5M15 25.5V28.5M21 25.5V28.5M7.5 15H10.5M7.5 21H10.5M25.5 15H28.5M25.5 21H28.5"
            stroke={fg}
            strokeWidth="2"
            strokeLinecap="round"
          />
        </>
      );
    case 'knowledge':
      return (
        <>
          <path d="M18 8.5L28 13.5L18 18.5L8 13.5L18 8.5Z" fill={fg} />
          <path d="M8 18.5L18 23.5L28 18.5" stroke={fg} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M8 23L18 28L28 23" stroke={soft} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
    case 'notes':
      return (
        <>
          <path d="M12 8H24C25.66 8 27 9.34 27 11V25C27 26.66 25.66 28 24 28H12C10.34 28 9 26.66 9 25V11C9 9.34 10.34 8 12 8Z" fill={soft} />
          <path d="M12.5 13H23.5M12.5 17.5H20" stroke={fg} strokeWidth="2" strokeLinecap="round" />
          <g transform="rotate(45 21.5 23)">
            <rect x="19.8" y="16" width="3.4" height="9.5" rx="0.8" fill={fg} />
            <path d="M19.8 25.5L21.5 28L23.2 25.5Z" fill={fg} />
          </g>
        </>
      );
    case 'storage':
      return (
        <>
          <rect x="8" y="8.5" width="20" height="8" rx="2.6" fill={fg} />
          <rect x="8" y="19.5" width="20" height="8" rx="2.6" fill={soft} />
          <circle cx="23.5" cy="12.5" r="1.4" fill="#FFFFFF" />
          <circle cx="23.5" cy="23.5" r="1.4" fill={fg} />
          <path d="M12 12.5H18" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M12 23.5H18" stroke={fg} strokeWidth="1.8" strokeLinecap="round" />
        </>
      );
    case 'tasks':
      return (
        <>
          <rect x="9" y="8" width="18" height="20" rx="3.2" fill={soft} />
          <path d="M13.5 14.5L15.6 16.6L20 12.2" stroke={fg} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M13.5 21.5H22.5" stroke={fg} strokeWidth="2.2" strokeLinecap="round" />
        </>
      );
    case 'harness':
      return (
        <>
          <rect x="8" y="8" width="20" height="20" rx="5" fill={soft} fillOpacity="0.55" />
          <path
            d="M8.5 18.5H13L15.8 11.5L19.8 24.5L22.5 18.5H27.5"
            stroke={fg}
            strokeWidth="2.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );
    case 'appearance':
      return (
        <>
          <path d="M18 8A10 10 0 0 0 18 28V8Z" fill={fg} />
          <path d="M18 8A10 10 0 0 1 18 28" stroke={fg} strokeWidth="2.2" strokeLinecap="round" fill="none" />
          <path d="M18 11.5A6.5 6.5 0 0 1 18 24.5" stroke={soft} strokeWidth="1.5" fill="none" />
        </>
      );
    case 'chat-model':
      return (
        <>
          <path
            d="M9 12.5C9 10.29 10.79 8.5 13 8.5H23C25.21 8.5 27 10.29 27 12.5V19.5C27 21.71 25.21 23.5 23 23.5H16L11 27V23.5C9.9 23.5 9 22.6 9 21.5V12.5Z"
            fill={fg}
          />
          <circle cx="14.2" cy="16" r="1.5" fill={soft} />
          <circle cx="18" cy="16" r="1.5" fill="#FFFFFF" />
          <circle cx="21.8" cy="16" r="1.5" fill={soft} />
        </>
      );
    case 'embedding-model':
      return (
        <>
          <path d="M12 12L24 12M12 12L18 24M24 12L18 24" stroke={soft} strokeWidth="2.2" strokeLinecap="round" />
          <circle cx="12" cy="12" r="3.2" fill={fg} />
          <circle cx="24" cy="12" r="3.2" fill={fg} />
          <circle cx="18" cy="24" r="3.4" fill={fg} />
        </>
      );
    case 'reranker-model':
      return (
        <>
          <rect x="9" y="10" width="18" height="3.8" rx="1.9" fill={fg} />
          <rect x="11.5" y="16.2" width="13" height="3.8" rx="1.9" fill={fg} fillOpacity="0.78" />
          <rect x="14" y="22.4" width="8" height="3.8" rx="1.9" fill={soft} />
        </>
      );
    case 'sync':
      return (
        <>
          <path d="M11 16.5C11.6 12.5 14.8 9.8 18.6 9.8C21.3 9.8 23.6 11.2 24.9 13.3" stroke={fg} strokeWidth="2.2" strokeLinecap="round" />
          <path d="M22.2 13.5H25.5V10.2" stroke={fg} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M25 19.5C24.4 23.5 21.2 26.2 17.4 26.2C14.7 26.2 12.4 24.8 11.1 22.7" stroke={soft} strokeWidth="2.2" strokeLinecap="round" />
          <path d="M13.8 22.5H10.5V25.8" stroke={soft} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
    case 'shield':
      return (
        <>
          <path d="M18 8L26 11.2V17.8C26 22.8 22.5 26.2 18 28C13.5 26.2 10 22.8 10 17.8V11.2L18 8Z" fill={fg} />
          <path d="M14.5 18L17 20.5L22 15" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
    case 'webhook':
      return (
        <>
          <path d="M19.5 8.5L11.5 19.5H17.5L16.5 27.5L24.5 16.5H18.5L19.5 8.5Z" fill={fg} />
          <circle cx="25.5" cy="11" r="2.2" fill={soft} />
        </>
      );
    case 'import':
      return (
        <>
          <rect x="9" y="20" width="18" height="7" rx="2.4" fill={soft} />
          <path d="M18 9V20.5M13.8 16.5L18 20.7L22.2 16.5" stroke={fg} strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
    case 'reindex':
      return (
        <>
          <circle cx="18" cy="18" r="8.5" fill={soft} fillOpacity="0.55" />
          <path d="M23.2 14.8A6.2 6.2 0 1 0 23.6 20.6" stroke={fg} strokeWidth="2.3" strokeLinecap="round" />
          <path d="M20.5 15.2H24V11.7" stroke={fg} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
    case 'migrate':
      return (
        <>
          <rect x="7" y="17" width="8" height="11" rx="2.4" fill={soft} />
          <rect x="21" y="17" width="8" height="11" rx="2.4" fill={fg} />
          <path d="M11 12.5C13 8.8 23 8.8 25 12.5" stroke={fg} strokeWidth="2.2" strokeLinecap="round" fill="none" />
          <path d="M22.2 9.6L25.5 13L22.2 15.4" stroke={fg} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <path d="M25 25.5C23 29 13 29 11 25.5" stroke={soft} strokeWidth="2" strokeLinecap="round" fill="none" opacity="0" />
        </>
      );
    case 'mascot':
      return (
        <>
          <path d="M11 14L13 9.5L16.5 12.2H19.5L23 9.5L25 14V21.5C25 24.5 22 26.5 18 26.5C14 26.5 11 24.5 11 21.5V14Z" fill={fg} />
          <circle cx="15.2" cy="18.2" r="1.4" fill="#FFFFFF" />
          <circle cx="20.8" cy="18.2" r="1.4" fill="#FFFFFF" />
          <path d="M16.5 21.2C17.3 22 18.7 22 19.5 21.2" stroke={soft} strokeWidth="1.7" strokeLinecap="round" />
        </>
      );
    case 'finance':
      return (
        <>
          <rect x="8" y="19.5" width="4.5" height="8" rx="1.5" fill={soft} />
          <rect x="15.75" y="15" width="4.5" height="12.5" rx="1.5" fill={fg} fillOpacity="0.75" />
          <rect x="23.5" y="18" width="4.5" height="9.5" rx="1.5" fill={soft} />
          <path d="M8.5 13.5L14.5 10L20 11.5L27 7" stroke={fg} strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <path d="M23.5 7H27V10.5" stroke={fg} strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </>
      );
    case 'legal':
      return (
        <>
          <path d="M18 8.5V26.5M12.5 26.5H23.5M10 12.5H26" stroke={fg} strokeWidth="2.1" strokeLinecap="round" />
          <path d="M10.5 12.5L8 19.5C8 21.1 9.3 22 10.8 22C12.3 22 13.5 21.1 13.5 19.5L11 12.5Z" fill={soft} />
          <path d="M25.5 12.5L23 19.5C23 21.1 24.3 22 25.8 22C27.3 22 28.5 21.1 28.5 19.5L26 12.5Z" fill={soft} />
          <circle cx="18" cy="10" r="2.2" fill={fg} />
        </>
      );
    case 'education':
      return (
        <>
          <path d="M18 9L29 14.5L18 20L7 14.5L18 9Z" fill={fg} />
          <path d="M12 17.5V23C12 24.8 14.7 26.5 18 26.5C21.3 26.5 24 24.8 24 23V17.5" fill={soft} />
          <path d="M27 15.5V22.5" stroke={fg} strokeWidth="2" strokeLinecap="round" />
          <circle cx="27" cy="23.5" r="1.6" fill={fg} />
        </>
      );
    case 'engineering':
      return (
        <>
          <path d="M14 12.5L8.5 18L14 23.5" stroke={fg} strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M22 12.5L27.5 18L22 23.5" stroke={fg} strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M19.8 10.5L16.2 25.5" stroke={soft} strokeWidth="2.3" strokeLinecap="round" />
        </>
      );
    case 'search':
      return (
        <>
          <circle cx="16.5" cy="16.5" r="7" fill={soft} fillOpacity="0.45" stroke={fg} strokeWidth="2.2" />
          <path d="M21.8 21.8L26.8 26.8" stroke={fg} strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="14.5" cy="14.5" r="1.5" fill={fg} />
        </>
      );
    case 'resources':
      return (
        <>
          <rect x="8.5" y="8.5" width="8.5" height="8.5" rx="2.5" fill={fg} />
          <circle cx="23.25" cy="12.75" r="4.25" fill={soft} />
          <path d="M12.75 19.5L17 27H8.5L12.75 19.5Z" fill={soft} />
          <rect x="19" y="19" width="8.5" height="8.5" rx="2.5" fill={fg} fillOpacity="0.85" />
        </>
      );
  }
}

/** 管理后台专用双色矢量 SVG 图标徽标（适配浅/深色模式，支持资源中心热替换） */
export function AdminModuleIcon({ kind, size = 34, className }: AdminIconProps) {
  const override = useIconSlotOverride(`admin:${kind}`);
  if (override) {
    return <CustomSvgMarkup svg={override.svgContent} size={size} className={className} />;
  }
  const palette = PALETTES[kind];
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      className={cn('shrink-0', className)}
    >
      <rect width="36" height="36" rx="9.5" fill={palette.bg} className="dark:hidden" />
      <rect width="36" height="36" rx="9.5" fill={palette.darkBg} className="hidden dark:block" />
      {renderGlyph(kind, palette.fg, palette.soft)}
    </svg>
  );
}

/** 迷你双色图标（适合管理端侧边栏与行内标签） */
export function AdminMiniIcon({ kind, size = 18, className }: AdminIconProps) {
  const palette = PALETTES[kind];
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      className={cn('shrink-0', className)}
    >
      <rect width="36" height="36" rx="10" fill={palette.bg} className="dark:hidden" />
      <rect width="36" height="36" rx="10" fill={palette.darkBg} className="hidden dark:block" />
      {renderGlyph(kind, palette.fg, palette.soft)}
    </svg>
  );
}

/** 浅色 / 深色界面预览微型窗口插画（用于外观设置页） */
export function ThemeModePreviewSvg({ mode }: { mode: 'light' | 'dark' }) {
  const isDark = mode === 'dark';
  const frameBg = isDark ? '#16161c' : '#f4f4f7';
  const sidebarBg = isDark ? '#202028' : '#f7f7fa';
  const border = isDark ? 'rgba(255,255,255,0.09)' : 'var(--border-line)';
  const lineStrong = isDark ? 'rgba(255,255,255,0.22)' : 'rgba(24,24,43,0.18)';
  const lineSoft = isDark ? 'rgba(255,255,255,0.10)' : 'rgba(24,24,43,0.07)';
  const accent = 'var(--bg-accent)';
  const accentSoft = 'var(--brand-soft)';

  return (
    <svg
      viewBox="0 0 180 104"
      fill="none"
      aria-hidden="true"
      className="h-auto w-full rounded-lg border border-line"
    >
      <rect width="180" height="104" rx="8" fill={frameBg} />
      {/* 左侧栏 */}
      <rect width="48" height="104" rx="8" fill={sidebarBg} />
      <rect x="40" width="8" height="104" fill={sidebarBg} />
      <line x1="48" y1="0" x2="48" y2="104" stroke={border} strokeWidth="1" />
      {/* 红黄绿窗口点 */}
      <circle cx="11" cy="11" r="2.2" fill="#FF5F56" />
      <circle cx="18.5" cy="11" r="2.2" fill="#FFBD2E" />
      <circle cx="26" cy="11" r="2.2" fill="#27C93F" />
      {/* 侧边栏条目 */}
      <rect x="8" y="23" width="32" height="7" rx="2.5" fill={accentSoft} />
      <circle cx="12.5" cy="26.5" r="1.8" fill={accent} />
      <rect x="17" y="25.2" width="18" height="2.6" rx="1.3" fill={accent} />

      <rect x="10" y="36" width="26" height="3" rx="1.5" fill={lineStrong} />
      <rect x="10" y="45" width="22" height="3" rx="1.5" fill={lineSoft} />
      <rect x="10" y="54" width="28" height="3" rx="1.5" fill={lineSoft} />
      <rect x="10" y="63" width="19" height="3" rx="1.5" fill={lineSoft} />

      {/* 右侧主画布 */}
      <rect x="60" y="14" width="44" height="5.5" rx="2.5" fill={lineStrong} />
      <rect x="60" y="24" width="76" height="3.2" rx="1.6" fill={lineSoft} />
      {/* 指标卡 */}
      <rect x="60" y="35" width="34" height="24" rx="4.5" fill={sidebarBg} stroke={border} strokeWidth="0.9" />
      <circle cx="68" cy="43" r="3" fill="#10B981" fillOpacity="0.22" />
      <circle cx="68" cy="43" r="1.5" fill="#10B981" />
      <rect x="65" y="50" width="18" height="3.5" rx="1.5" fill={lineStrong} />

      <rect x="99" y="35" width="34" height="24" rx="4.5" fill={sidebarBg} stroke={border} strokeWidth="0.9" />
      <circle cx="107" cy="43" r="3" fill="#F59E0B" fillOpacity="0.22" />
      <circle cx="107" cy="43" r="1.5" fill="#F59E0B" />
      <rect x="104" y="50" width="16" height="3.5" rx="1.5" fill={lineStrong} />

      <rect x="138" y="35" width="32" height="24" rx="4.5" fill={sidebarBg} stroke={border} strokeWidth="0.9" />
      <circle cx="146" cy="43" r="3" fill={accent} fillOpacity="0.25" />
      <circle cx="146" cy="43" r="1.5" fill={accent} />
      <rect x="143" y="50" width="15" height="3.5" rx="1.5" fill={lineStrong} />

      {/* 底部列表卡片 */}
      <rect x="60" y="66" width="110" height="27" rx="5" fill={sidebarBg} stroke={border} strokeWidth="0.9" />
      <rect x="68" y="74" width="48" height="3.5" rx="1.75" fill={lineStrong} />
      <rect x="68" y="82" width="76" height="3" rx="1.5" fill={lineSoft} />
      <rect x="148" y="75" width="14" height="8" rx="3" fill={accent} />
    </svg>
  );
}
