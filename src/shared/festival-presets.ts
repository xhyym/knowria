import type { FestivalThemeDefinition } from './festival-themes.ts';

/** 精致的纯内联 SVG 图形（viewBox 统一 0 0 64 64，供预设与预览复用） */
const S = {
  snowflake: (color = '#93c5fd') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><g stroke="${color}" stroke-width="3.2" stroke-linecap="round"><path d="M32 8v48M12 20l40 24M12 44l40-24"/><path d="M25 13l7 7 7-7M25 51l7-7 7 7M14 29l9-2-2-9M50 35l-9 2 2 9"/></g><circle cx="32" cy="32" r="3.5" fill="#fff"/></svg>`,
  snowflakeSoft: (color = '#bfdbfe') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><g stroke="${color}" stroke-width="4" stroke-linecap="round"><path d="M32 10v44M13 21l38 22M13 43l38-22"/></g></svg>`,
  tree: (star = '#fbbf24') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><rect x="27" y="48" width="10" height="10" rx="2" fill="#92400e"/><path d="M32 12L16 30h7l-10 14h9l-5 8h30l-5-8h9L33 30h7L32 12Z" fill="#16a34a" stroke="#15803d" stroke-width="1.5" stroke-linejoin="round"/><path d="M32 12l-8 18h5l-7 13h10v9h4v-9h10l-7-13h5L32 12Z" fill="#22c55e" opacity=".55"/><path d="M32 3l2.4 4.8 5.3.8-3.8 3.7.9 5.3L32 15.2l-4.8 2.4.9-5.3-3.8-3.7 5.3-.8L32 3Z" fill="${star}"/><circle cx="24" cy="35" r="2.4" fill="#ef4444"/><circle cx="40" cy="37" r="2.4" fill="#fbbf24"/><circle cx="30" cy="45" r="2.2" fill="#60a5fa"/><circle cx="38" cy="48" r="2.2" fill="#f43f5e"/></svg>`,
  snowman: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><circle cx="32" cy="43" r="16" fill="#fff" stroke="#cbd5e1" stroke-width="2"/><circle cx="32" cy="22" r="11" fill="#fff" stroke="#cbd5e1" stroke-width="2"/><rect x="23" y="6" width="18" height="9" rx="2" fill="#1e293b"/><rect x="20" y="13" width="24" height="4" rx="2" fill="#334155"/><circle cx="28" cy="21" r="1.6" fill="#0f172a"/><circle cx="36" cy="21" r="1.6" fill="#0f172a"/><path d="M32 24l7 2-7 2v-4Z" fill="#f97316"/><path d="M21 31c6 3 15 3 22 0l2 5c-8 3-17 3-26 0l2-5Z" fill="#ef4444"/><rect x="38" y="32" width="5" height="11" rx="2" fill="#dc2626"/><circle cx="32" cy="40" r="1.8" fill="#475569"/><circle cx="32" cy="47" r="1.8" fill="#475569"/></svg>`,
  gift: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><rect x="12" y="26" width="40" height="30" rx="5" fill="#ef4444"/><rect x="10" y="19" width="44" height="11" rx="3" fill="#dc2626"/><rect x="27" y="19" width="10" height="37" fill="#fbbf24"/><path d="M32 19c-9 0-13-9-6-11 4-1 6 5 6 11Zm0 0c9 0 13-9 6-11-4-1-6 5-6 11Z" fill="#f59e0b"/></svg>`,
  lantern: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M32 2v8" stroke="#d97706" stroke-width="2.5"/><rect x="22" y="8" width="20" height="6" rx="2" fill="#f59e0b"/><ellipse cx="32" cy="32" rx="20" ry="18" fill="#ef4444"/><ellipse cx="32" cy="32" rx="12" ry="18" fill="#dc2626" opacity=".45"/><path d="M14 28h36M14 36h36" stroke="#fca5a5" stroke-width="1.5" opacity=".7"/><rect x="22" y="48" width="20" height="5" rx="2" fill="#f59e0b"/><path d="M29 53l-2 9M32 53v10M35 53l2 9" stroke="#dc2626" stroke-width="2.5" stroke-linecap="round"/><circle cx="32" cy="32" r="6" fill="#fbbf24" opacity=".8"/></svg>`,
  firework: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><g stroke-linecap="round" stroke-width="3"><path d="M32 8v12M32 44v12M8 32h12M44 32h12M15 15l8 8M41 41l8 8M49 15l-8 8M23 41l-8 8" stroke="#f59e0b"/><path d="M32 17v5M32 42v5M17 32h5M42 32h5" stroke="#ef4444"/></g><circle cx="32" cy="32" r="4" fill="#fbbf24"/></svg>`,
  knot: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M32 6l8 8-8 8-8-8 8-8Z" fill="#dc2626"/><rect x="18" y="18" width="28" height="28" rx="4" transform="rotate(45 32 32)" fill="#ef4444" stroke="#fca5a5" stroke-width="2"/><rect x="24" y="24" width="16" height="16" transform="rotate(45 32 32)" fill="#fde68a"/><path d="M28 55l-3 7M32 55v8M36 55l3 7" stroke="#dc2626" stroke-width="2.5" stroke-linecap="round"/></svg>`,
  sakura: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M6 48C20 42 32 28 52 14" stroke="#78350f" stroke-width="3.5" stroke-linecap="round"/><path d="M26 34l-6-12M38 25l8 2" stroke="#78350f" stroke-width="2.5" stroke-linecap="round"/><g fill="#f9a8d4"><circle cx="18" cy="20" r="6"/><circle cx="28" cy="16" r="5"/><circle cx="46" cy="14" r="6"/><circle cx="52" cy="24" r="5"/><circle cx="42" cy="32" r="5.5"/><circle cx="18" cy="38" r="4.5"/></g><g fill="#fb7185"><circle cx="18" cy="20" r="2"/><circle cx="46" cy="14" r="2"/><circle cx="42" cy="32" r="2"/><circle cx="28" cy="16" r="1.6"/></g></svg>`,
  petal: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M20 14c18-6 34 8 28 26-5 14-24 18-34 6-6-8-2-26 6-32Z" fill="#fbcfe8"/><path d="M24 20c10 4 16 12 18 22" stroke="#f472b6" stroke-width="2" stroke-linecap="round"/></svg>`,
  pumpkin: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M32 12c1-6 6-8 10-7-2 3-4 6-3 9" fill="#16a34a"/><ellipse cx="22" cy="36" rx="16" ry="18" fill="#ea580c"/><ellipse cx="42" cy="36" rx="16" ry="18" fill="#ea580c"/><ellipse cx="32" cy="36" rx="14" ry="19" fill="#f97316"/><path d="M22 32l6-5 2 6-8-1Zm20 0-6-5-2 6 8-1Z" fill="#fef08a"/><path d="M21 43l6 3 5-3 5 3 6-3-3 7H24l-3-7Z" fill="#fef08a"/></svg>`,
  bat: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M32 24l-4-7 4 2 4-2-4 7h0Zm-2 4c-8-10-20-12-24-4 5 1 5 6 4 10 5-3 10-2 14 2l8-2 8 2c4-4 9-5 14-2-1-4-1-9 4-10-4-8-16-6-24 4l-4 0Z" fill="#4c1d95"/><circle cx="29" cy="28" r="1.5" fill="#fde047"/><circle cx="35" cy="28" r="1.5" fill="#fde047"/></svg>`,
  ghost: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M14 32a18 18 0 0 1 36 0v20l-6-4-6 4-6-4-6 4-6-4-6 4V32Z" fill="#f8fafc" stroke="#ddd6fe" stroke-width="2"/><circle cx="25" cy="30" r="3" fill="#312e81"/><circle cx="39" cy="30" r="3" fill="#312e81"/><ellipse cx="32" cy="38" rx="3" ry="4" fill="#312e81"/></svg>`,
  ginkgo: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M32 56c0-12 2-22 2-30" stroke="#b45309" stroke-width="3" stroke-linecap="round"/><path d="M34 30C18 32 8 22 10 12c6-4 14-2 20 2-2-6 0-10 4-12 4 2 6 6 4 12 6-4 14-6 20-2 2 10-8 20-24 18Z" fill="#f59e0b"/><path d="M34 28L18 14M34 28V10M34 28l14-14" stroke="#d97706" stroke-width="1.5" opacity=".6"/></svg>`,
  maple: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M32 58v-18" stroke="#9a3412" stroke-width="3" stroke-linecap="round"/><path d="M32 10l6 10 8-4-2 10 10 3-8 8 4 6-14-1-4 8-4-8-14 1 4-6-8-8 10-3-2-10 8 4 6-10Z" fill="#ea580c"/><path d="M32 10l6 10 8-4-2 10 10 3-8 8 4 6-18-2V10Z" fill="#f97316" opacity=".5"/></svg>`,
};

/** 生成一组全画布飘落的粒子（让页面有灵动的飘雪/花瓣感，但密度克制） */
function ambientParticles(svg: string, count: number, motion: 'fall' | 'float', baseDuration: number, opacity = 0.75) {
  const list = [];
  for (let i = 0; i < count; i++) {
    const ratio = i / Math.max(1, count - 1);
    const xPercent = Math.round(3 + ratio * 92 + ((i * 7) % 5) - 2);
    const size = 16 + ((i * 11) % 18);
    list.push({
      svg,
      placement: 'ambient' as const,
      corner: 'top-left' as const,
      offsetX: 0,
      offsetY: 0,
      size,
      rotate: (i * 37) % 60 - 30,
      opacity: opacity - (i % 3) * 0.12,
      motion,
      xPercent,
      delay: -Number((((i * 3.7) % baseDuration)).toFixed(1)),
      duration: baseDuration + ((i * 5) % 7) - 3,
    });
  }
  return list;
}

export const BUILT_IN_FESTIVAL_THEMES: FestivalThemeDefinition[] = [
  {
    id: 'preset-christmas-snow',
    name: '圣诞初雪',
    tagline: '圣诞树与雪人守在角落，雪花轻轻飘落',
    source: 'preset',
    auraLight: 'radial-gradient(60% 42% at 6% 4%, rgba(34,197,94,0.10) 0%, rgba(34,197,94,0) 70%), radial-gradient(55% 40% at 96% 2%, rgba(59,130,246,0.12) 0%, rgba(59,130,246,0) 72%), radial-gradient(60% 45% at 95% 96%, rgba(239,68,68,0.06) 0%, rgba(239,68,68,0) 70%)',
    auraDark: 'radial-gradient(60% 42% at 6% 4%, rgba(34,197,94,0.14) 0%, rgba(34,197,94,0) 70%), radial-gradient(55% 40% at 96% 2%, rgba(96,165,250,0.16) 0%, rgba(96,165,250,0) 72%)',
    badgeLabel: '圣诞限定',
    badgeColor: '#16a34a',
    accentColor: '#16a34a',
    elements: [
      { svg: S.tree(), placement: 'corner', corner: 'bottom-right', offsetX: 20, offsetY: 24, size: 62, rotate: 3, opacity: 0.94, motion: 'sway', duration: 5 },
      { svg: S.tree('#f59e0b'), placement: 'corner', corner: 'bottom-right', offsetX: 78, offsetY: 30, size: 42, rotate: -6, opacity: 0.85, motion: 'sway', duration: 6 },
      { svg: S.snowman(), placement: 'corner', corner: 'bottom-left', offsetX: 22, offsetY: 24, size: 56, rotate: 3, opacity: 0.92, motion: 'sway', duration: 6.5 },
      { svg: S.gift(), placement: 'corner', corner: 'bottom-left', offsetX: 84, offsetY: 26, size: 34, rotate: -8, opacity: 0.88, motion: 'float', duration: 5 },
      ...ambientParticles(S.snowflakeSoft(), 18, 'fall', 16, 0.75),
      ...ambientParticles(S.snowflake('#e0f2fe'), 6, 'fall', 22, 0.85),
    ],
  },
  {
    id: 'preset-spring-festival',
    name: '新春灯火',
    tagline: '暖红灯笼轻摇，金色烟花在角落绽放',
    source: 'preset',
    auraLight: 'radial-gradient(60% 40% at 8% 2%, rgba(239,68,68,0.10) 0%, rgba(239,68,68,0) 70%), radial-gradient(55% 38% at 94% 2%, rgba(245,158,11,0.14) 0%, rgba(245,158,11,0) 72%)',
    auraDark: 'radial-gradient(60% 40% at 8% 2%, rgba(239,68,68,0.16) 0%, rgba(239,68,68,0) 70%), radial-gradient(55% 38% at 94% 2%, rgba(245,158,11,0.14) 0%, rgba(245,158,11,0) 72%)',
    badgeLabel: '新春纳福',
    badgeColor: '#dc2626',
    accentColor: '#dc2626',
    elements: [
      { svg: S.lantern(), placement: 'corner', corner: 'top-left', offsetX: 10, offsetY: 8, size: 44, opacity: 0.95, motion: 'sway', duration: 4.5 },
      { svg: S.lantern(), placement: 'corner', corner: 'bottom-left', offsetX: 138, offsetY: 24, size: 46, opacity: 0.88, motion: 'sway', duration: 5.2, delay: -1 },
      { svg: S.lantern(), placement: 'corner', corner: 'top-left', offsetX: 8, offsetY: 14, size: 52, opacity: 0.95, motion: 'sway', duration: 4.8, delay: -2 },
      { svg: S.firework(), placement: 'corner', corner: 'bottom-left', offsetX: 178, offsetY: 24, size: 44, opacity: 0.8, motion: 'twinkle', duration: 3.2 },
      { svg: S.knot(), placement: 'corner', corner: 'bottom-left', offsetX: 24, offsetY: 26, size: 44, opacity: 0.9, motion: 'float', duration: 6 },
      { svg: S.firework(), placement: 'corner', corner: 'bottom-right', offsetX: 24, offsetY: 26, size: 46, opacity: 0.75, motion: 'twinkle', duration: 4 },
      ...ambientParticles(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="10" fill="#fbbf24"/></svg>`, 10, 'float', 18, 0.55),
    ],
  },
  {
    id: 'preset-sakura-spring',
    name: '春日樱花',
    tagline: '樱花枝探出画角，粉白花瓣随风飘落',
    source: 'preset',
    auraLight: 'radial-gradient(60% 42% at 4% 2%, rgba(244,114,182,0.13) 0%, rgba(244,114,182,0) 70%), radial-gradient(55% 40% at 96% 96%, rgba(251,182,206,0.14) 0%, rgba(251,182,206,0) 72%)',
    auraDark: 'radial-gradient(60% 42% at 4% 2%, rgba(244,114,182,0.14) 0%, rgba(244,114,182,0) 70%)',
    badgeLabel: '春日限定',
    badgeColor: '#db2777',
    accentColor: '#db2777',
    elements: [
      { svg: S.sakura(), placement: 'corner', corner: 'top-left', offsetX: -8, offsetY: 6, size: 74, rotate: -12, opacity: 0.92, motion: 'sway', duration: 7 },
      { svg: S.sakura(), placement: 'corner', corner: 'bottom-right', offsetX: 8, offsetY: 24, size: 72, rotate: 168, opacity: 0.82, motion: 'sway', duration: 8 },
      ...ambientParticles(S.petal(), 16, 'fall', 18, 0.85),
    ],
  },
  {
    id: 'preset-halloween',
    name: '南瓜魔法夜',
    tagline: '搞怪小南瓜与蝙蝠剪影，带一点魔法紫微光',
    source: 'preset',
    auraLight: 'radial-gradient(60% 42% at 6% 96%, rgba(249,115,22,0.13) 0%, rgba(249,115,22,0) 70%), radial-gradient(55% 40% at 95% 4%, rgba(124,58,237,0.12) 0%, rgba(124,58,237,0) 72%)',
    auraDark: 'radial-gradient(60% 42% at 6% 96%, rgba(249,115,22,0.16) 0%, rgba(249,115,22,0) 70%), radial-gradient(55% 40% at 95% 4%, rgba(139,92,246,0.16) 0%, rgba(139,92,246,0) 72%)',
    badgeLabel: '万圣奇遇',
    badgeColor: '#ea580c',
    accentColor: '#ea580c',
    elements: [
      { svg: S.pumpkin(), placement: 'corner', corner: 'bottom-left', offsetX: 24, offsetY: 26, size: 58, opacity: 0.94, motion: 'sway', duration: 5 },
      { svg: S.pumpkin(), placement: 'corner', corner: 'bottom-left', offsetX: 88, offsetY: 30, size: 38, opacity: 0.85, motion: 'sway', duration: 5.5, delay: -1 },
      { svg: S.ghost(), placement: 'corner', corner: 'bottom-left', offsetX: 218, offsetY: 24, size: 56, opacity: 0.9, motion: 'float', duration: 4.5 },
      { svg: S.bat(), placement: 'corner', corner: 'top-left', offsetX: 12, offsetY: 6, size: 34, rotate: -8, opacity: 0.82, motion: 'float', duration: 3.8 },
      { svg: S.bat(), placement: 'corner', corner: 'top-left', offsetX: 54, offsetY: 4, size: 26, rotate: 12, opacity: 0.72, motion: 'float', duration: 4.6, delay: -1.5 },
      ...ambientParticles(S.bat(), 4, 'float', 22, 0.45),
    ],
  },
  {
    id: 'preset-autumn-ginkgo',
    name: '秋日银杏',
    tagline: '金黄银杏叶与枫叶缓缓飘落，暖意融融',
    source: 'preset',
    auraLight: 'radial-gradient(60% 42% at 8% 4%, rgba(245,158,11,0.13) 0%, rgba(245,158,11,0) 70%), radial-gradient(55% 40% at 95% 96%, rgba(234,88,12,0.10) 0%, rgba(234,88,12,0) 72%)',
    auraDark: 'radial-gradient(60% 42% at 8% 4%, rgba(245,158,11,0.12) 0%, rgba(245,158,11,0) 70%)',
    badgeLabel: '金秋时节',
    badgeColor: '#d97706',
    accentColor: '#d97706',
    elements: [
      { svg: S.ginkgo(), placement: 'corner', corner: 'top-left', offsetX: 8, offsetY: 6, size: 48, rotate: -10, opacity: 0.9, motion: 'sway', duration: 6 },
      { svg: S.maple(), placement: 'corner', corner: 'bottom-right', offsetX: 22, offsetY: 26, size: 52, rotate: 14, opacity: 0.88, motion: 'float', duration: 7 },
      ...ambientParticles(S.ginkgo(), 10, 'fall', 20, 0.78),
      ...ambientParticles(S.maple(), 6, 'fall', 24, 0.72),
    ],
  },
];

export function isFestivalPresetId(id: string | null | undefined): boolean {
  return Boolean(id && BUILT_IN_FESTIVAL_THEMES.some(t => t.id === id));
}

/* ==================== 国内传统与法定节日补充预设（含控件级配色 chrome） ==================== */

const EXTRA_S = {
  snowflakeNewYear: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><g stroke="#fbbf24" stroke-width="3" stroke-linecap="round"><path d="M32 8v48M12 20l40 24M12 44l40-24"/></g></svg>`,
  starGold: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M32 6l7.5 17.5L58 26l-14 12 3.8 18L32 46.5 16.2 56l3.8-18L6 26l18.5-2.5L32 6Z" fill="#fbbf24"/></svg>`,
  clock2026: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><circle cx="32" cy="32" r="24" fill="#1e293b" stroke="#fbbf24" stroke-width="3"/><circle cx="32" cy="32" r="18" fill="#0f172a" stroke="#475569" stroke-width="1"/><path d="M32 18v14l9 5" stroke="#fbbf24" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="32" cy="32" r="2.5" fill="#fbbf24"/></svg>`,
  confetti: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><rect x="8" y="10" width="8" height="4" rx="2" transform="rotate(25 12 12)" fill="#ef4444"/><rect x="46" y="14" width="8" height="4" rx="2" transform="rotate(-30 50 16)" fill="#f59e0b"/><rect x="26" y="6" width="6" height="6" rx="1" fill="#3b82f6"/><circle cx="14" cy="34" r="3.5" fill="#10b981"/><circle cx="50" cy="36" r="3.5" fill="#ec4899"/><rect x="28" y="26" width="8" height="4" rx="2" transform="rotate(40 32 28)" fill="#f59e0b"/><circle cx="20" cy="52" r="3" fill="#8b5cf6"/><circle cx="46" cy="52" r="3" fill="#ef4444"/></svg>`,
  tangyuan: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M8 34h48c0 13-11 22-24 22S8 47 8 34Z" fill="#e11d48"/><path d="M12 38h40c-2 8-10 14-20 14s-18-6-20-14Z" fill="#be123c" opacity=".5"/><path d="M8 34h48" stroke="#fbbf24" stroke-width="3"/><circle cx="24" cy="28" r="7" fill="#fff" stroke="#f1f5f9" stroke-width="1.5"/><circle cx="38" cy="26" r="7.5" fill="#fff" stroke="#f1f5f9" stroke-width="1.5"/><circle cx="31" cy="33" r="6" fill="#fff"/><path d="M34 10l16 22" stroke="#d97706" stroke-width="3" stroke-linecap="round"/></svg>`,
  roundLanternGold: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M32 0v9" stroke="#b45309" stroke-width="2.5"/><rect x="21" y="8" width="22" height="6" rx="2" fill="#f59e0b"/><ellipse cx="32" cy="31" rx="22" ry="19" fill="#f59e0b"/><ellipse cx="32" cy="31" rx="13" ry="19" fill="#d97706" opacity=".35"/><ellipse cx="32" cy="31" rx="22" ry="11" fill="none" stroke="#b45309" stroke-width="1" opacity=".4"/><rect x="21" y="48" width="22" height="5" rx="2" fill="#dc2626"/><path d="M32 53v9" stroke="#dc2626" stroke-width="3" stroke-linecap="round"/></svg>`,
  willow: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M8 8c18 4 34 14 42 42" stroke="#65a30d" stroke-width="2.5" stroke-linecap="round" fill="none"/><path d="M18 12c-2 8-2 16-1 22M26 17c-1 9 0 16 2 22M35 24c0 9 2 16 5 22M42 32c0 8 2 13 5 18" stroke="#84cc16" stroke-width="2" stroke-linecap="round"/><g fill="#a3e635"><ellipse cx="15" cy="22" rx="2.5" ry="5"/><ellipse cx="26" cy="28" rx="2.5" ry="5"/><ellipse cx="38" cy="36" rx="2.5" ry="5"/><ellipse cx="46" cy="46" rx="2.5" ry="5"/></g><circle cx="16" cy="48" r="4" fill="#e2e8f0"/><circle cx="48" cy="52" r="5" fill="#cbd5e1"/></svg>`,
  qingmingTea: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M10 32h36v12c0 9-8 14-18 14s-18-5-18-14V32Z" fill="#f1f5f9" stroke="#94a3b8" stroke-width="2"/><path d="M46 35h4a5 5 0 0 1 0 10h-4" stroke="#94a3b8" stroke-width="2.5" fill="none"/><ellipse cx="28" cy="32" rx="18" ry="3.5" fill="#86efac"/><path d="M22 24c-3-5 3-8 0-13M30 24c-3-5 3-8 0-13M38 24c-3-5 3-8 0-13" stroke="#cbd5e1" stroke-width="2.5" stroke-linecap="round"/></svg>`,
  rocketFlag: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M32 8c8 8 10 22 8 34H24c-2-12 0-26 8-34Z" fill="#f1f5f9" stroke="#cbd5e1" stroke-width="2"/><path d="M32 8c4 5 6 13 6 20H26c0-7 2-15 6-20Z" fill="#ef4444"/><circle cx="32" cy="26" r="5" fill="#38bdf8"/><path d="M24 34l-10 12 10-2v-10Zm16 0l10 12-10-2v-10Z" fill="#ef4444"/><path d="M27 44l5 14 5-14" fill="#f59e0b"/><path d="M29 44l3 10 3-10" fill="#fde047"/></svg>`,
  sprout: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M32 54V28" stroke="#16a34a" stroke-width="3.5" stroke-linecap="round"/><path d="M32 32C20 32 12 24 12 14c10 0 20 6 20 18Z" fill="#22c55e"/><path d="M32 28c0-12 10-20 22-20 0 12-8 20-22 20Z" fill="#4ade80"/><ellipse cx="32" cy="54" rx="16" ry="5" fill="#d6d3d1"/></svg>`,
  zongzi: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M32 8L10 50h44L32 8Z" fill="#16a34a" stroke="#15803d" stroke-width="2" stroke-linejoin="round"/><path d="M32 8l10 42H22L32 8Z" fill="#22c55e" opacity=".7"/><path d="M14 42l36-10M17 47l34-10" stroke="#fde047" stroke-width="2.5" stroke-linecap="round"/><path d="M26 14c-4-4-2-8 2-9M35 14c4-4 2-8-2-9" stroke="#65a30d" stroke-width="2" stroke-linecap="round"/><path d="M24 33c2-2 5-2 7 0" stroke="#14532d" stroke-width="1.8" stroke-linecap="round" fill="none"/></svg>`,
  dragonBoat: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M4 44c6-6 12 6 18 0s12 6 18 0 12 6 20 0v6c-8 6-14-6-20 0s-12-6-18 0-12-6-18 0v-6Z" fill="#60a5fa" opacity=".6"/><path d="M6 34l48-4c4 0 6 4 3 8l-8 8H18L6 34Z" fill="#b45309"/><path d="M18 30l6-10h10l-3 9M32 29l5-9h9l-2 8" fill="#dc2626"/><path d="M52 30l6-6 4 6-4 4" fill="#dc2626"/><circle cx="58" cy="28" r="1.5" fill="#fef08a"/><path d="M10 30l6-5 3 5" fill="#fbbf24"/></svg>`,
  magpie: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M16 38c-6 2-10-2-12-6 5-2 10-1 14 2 4-10 16-14 24-8l10-4-7 10c-2 10-12 16-22 14l-10 8 3-16Z" fill="#312e81"/><path d="M24 26c5-3 12-2 15 2-5 2-11 1-15-2Z" fill="#e0e7ff"/><circle cx="39" cy="25" r="1.8" fill="#fff"/></svg>`,
  heartCouple: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M32 50S12 38 12 24c0-8 6-13 13-13 4 0 6 2 7 4 1-2 3-4 7-4 7 0 13 5 13 13 0 14-20 26-20 26Z" fill="#f43f5e"/><path d="M20 20c2-3 5-3 7-1" stroke="#fecdd3" stroke-width="2.5" stroke-linecap="round" fill="none"/></svg>`,
  bridgeStar: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M32 6l5 14 14 5-14 5-5 14-5-14-14-5 14-5 5-14Z" fill="#c084fc" opacity=".85"/><path d="M50 36l2.5 7 7 2.5-7 2.5-2.5 7-2.5-7-7-2.5 7-2.5 2.5-7Z" fill="#f0abfc"/></svg>`,
  mooncake: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><ellipse cx="32" cy="35" rx="23" ry="19" fill="#d97706"/><ellipse cx="32" cy="31" rx="23" ry="18" fill="#f59e0b" stroke="#b45309" stroke-width="2"/><ellipse cx="32" cy="31" rx="17" ry="12.5" fill="none" stroke="#b45309" stroke-width="1.8"/><path d="M32 23l3 6 6 .8-4.5 4.3 1.1 6.1L32 38l-5.6 2.2 1.1-6.1L23 29.8l6-.8 3-6Z" fill="#b45309" opacity=".65"/></svg>`,
  fullMoon: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><circle cx="32" cy="32" r="26" fill="#fef3c7" stroke="#f59e0b" stroke-width="3"/><circle cx="24" cy="24" r="5" fill="#fde68a"/><circle cx="40" cy="36" r="7" fill="#fde68a"/><circle cx="28" cy="42" r="3.5" fill="#fde68a"/></svg>`,
  osmanthus: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M10 50C24 38 34 26 54 10" stroke="#92400e" stroke-width="2.5" fill="none" stroke-linecap="round"/><g fill="#fbbf24"><circle cx="22" cy="36" r="5"/><circle cx="30" cy="32" r="5"/><circle cx="34" cy="40" r="4.5"/><circle cx="40" cy="20" r="5"/><circle cx="48" cy="24" r="4.5"/><circle cx="46" cy="14" r="4.5"/></g><g fill="#d97706"><circle cx="22" cy="36" r="1.5"/><circle cx="30" cy="32" r="1.5"/><circle cx="40" cy="20" r="1.5"/><circle cx="48" cy="24" r="1.5"/></g></svg>`,
  starFlag: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M14 6v52" stroke="#d4d4d8" stroke-width="3" stroke-linecap="round"/><rect x="16" y="8" width="40" height="27" rx="2" fill="#dc2626"/><path d="M23 12l1.5 3.6 3.9.3-3 2.6.9 3.8L23 20l-3.3 2.3.9-3.8-3-2.6 3.9-.3L23 12Z" fill="#fde047"/><circle cx="31" cy="12" r="1.3" fill="#fde047"/><circle cx="34" cy="16" r="1.3" fill="#fde047"/><circle cx="34" cy="21" r="1.3" fill="#fde047"/><circle cx="31" cy="25" r="1.3" fill="#fde047"/></svg>`,
  huangshan: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M4 54L20 24l10 16 8-22 22 36H4Z" fill="#16a34a" opacity=".85"/><path d="M20 24l-5 12 6-3 4 5 5 2-10-16Z" fill="#f8fafc"/><path d="M38 18l-4 12 5-2 5 6 3-2-9-14Z" fill="#f8fafc"/><circle cx="48" cy="16" r="8" fill="#ef4444"/></svg>`,
  chrysanthemum: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><g fill="#facc15"><ellipse cx="32" cy="18" rx="5" ry="11"/><ellipse cx="32" cy="46" rx="5" ry="11"/><ellipse cx="18" cy="32" rx="11" ry="5"/><ellipse cx="46" cy="32" rx="11" ry="5"/><ellipse cx="22" cy="22" rx="10" ry="4.5" transform="rotate(45 22 22)"/><ellipse cx="42" cy="42" rx="10" ry="4.5" transform="rotate(45 42 42)"/><ellipse cx="42" cy="22" rx="10" ry="4.5" transform="rotate(-45 42 22)"/><ellipse cx="22" cy="42" rx="10" ry="4.5" transform="rotate(-45 22 42)"/></g><circle cx="32" cy="32" r="8" fill="#d97706"/><path d="M32 52v10" stroke="#16a34a" stroke-width="3"/></svg>`,
};

BUILT_IN_FESTIVAL_THEMES.push(
  {
    id: 'preset-new-year',
    name: '元旦跨年',
    tagline: '倒数钟声与缤纷彩带，喜迎新年',
    source: 'preset',
    festivalKey: 'new-year',
    auraLight: 'radial-gradient(60% 42% at 8% 2%, rgba(245,158,11,0.12) 0%, rgba(245,158,11,0) 70%), radial-gradient(55% 40% at 94% 4%, rgba(99,102,241,0.12) 0%, rgba(99,102,241,0) 72%)',
    auraDark: 'radial-gradient(60% 42% at 8% 2%, rgba(245,158,11,0.15) 0%, rgba(245,158,11,0) 70%)',
    badgeLabel: '元旦快乐',
    accentColor: '#4f46e5',
    chrome: { buttonBg: '#4f46e5', buttonHoverBg: '#4338ca', buttonFg: '#ffffff', inputBorder: '#6366f1', inputRing: 'rgba(99,102,241,0.16)', switchBg: '#4f46e5', softBg: 'rgba(79,70,229,0.1)', softFg: '#4338ca' },
    elements: [
      { svg: EXTRA_S.clock2026(), placement: 'corner', corner: 'bottom-left', offsetX: 258, offsetY: 24, size: 52, opacity: 0.92, motion: 'sway', duration: 6 },
      { svg: EXTRA_S.starGold(), placement: 'corner', corner: 'bottom-left', offsetX: 22, offsetY: 26, size: 42, opacity: 0.88, motion: 'twinkle', duration: 3.5 },
      { svg: EXTRA_S.starGold(), placement: 'corner', corner: 'bottom-right', offsetX: 22, offsetY: 24, size: 48, opacity: 0.9, motion: 'twinkle', duration: 4 },
      ...ambientParticles(EXTRA_S.confetti(), 14, 'fall', 20, 0.85),
    ],
  },
  {
    id: 'preset-spring-new-year',
    name: '春节除夕',
    tagline: '除夕团圆至正月初七，红灯高挂迎新春',
    source: 'preset',
    festivalKey: 'spring-festival',
    auraLight: 'radial-gradient(62% 42% at 8% 2%, rgba(220,38,38,0.12) 0%, rgba(220,38,38,0) 70%), radial-gradient(55% 40% at 94% 4%, rgba(245,158,11,0.14) 0%, rgba(245,158,11,0) 72%)',
    auraDark: 'radial-gradient(62% 42% at 8% 2%, rgba(220,38,38,0.18) 0%, rgba(220,38,38,0) 70%)',
    badgeLabel: '新春大吉',
    accentColor: '#dc2626',
    chrome: { buttonBg: '#dc2626', buttonHoverBg: '#b91c1c', buttonFg: '#ffffff', inputBorder: '#ef4444', inputRing: 'rgba(239,68,68,0.16)', switchBg: '#dc2626', softBg: 'rgba(220,38,38,0.1)', softFg: '#b91c1c' },
    elements: [
      { svg: S.lantern(), placement: 'corner', corner: 'bottom-right', offsetX: 22, offsetY: 22, size: 54, opacity: 0.95, motion: 'sway', duration: 4.5 },
      { svg: S.knot(), placement: 'corner', corner: 'bottom-left', offsetX: 24, offsetY: 24, size: 48, opacity: 0.92, motion: 'float', duration: 5.5 },
      { svg: S.lantern(), placement: 'corner', corner: 'bottom-right', offsetX: 24, offsetY: 22, size: 46, opacity: 0.88, motion: 'sway', duration: 5 },
      { svg: S.firework(), placement: 'corner', corner: 'bottom-left', offsetX: 260, offsetY: 24, size: 38, opacity: 0.75, motion: 'twinkle', duration: 3.2 },
      ...ambientParticles(EXTRA_S.confetti(), 12, 'fall', 22, 0.85),
    ],
  },
  {
    id: 'preset-lantern-festival',
    name: '元宵灯会',
    tagline: '正月十五闹元宵，花灯汤圆庆团圆',
    source: 'preset',
    festivalKey: 'lantern-festival',
    auraLight: 'radial-gradient(60% 40% at 10% 2%, rgba(245,158,11,0.13) 0%, rgba(245,158,11,0) 70%), radial-gradient(55% 40% at 92% 4%, rgba(225,29,72,0.10) 0%, rgba(225,29,72,0) 72%)',
    auraDark: 'radial-gradient(60% 40% at 10% 2%, rgba(245,158,11,0.16) 0%, rgba(245,158,11,0) 70%)',
    badgeLabel: '元宵喜乐',
    accentColor: '#d97706',
    chrome: { buttonBg: '#b45309', buttonHoverBg: '#92400e', buttonFg: '#ffffff', inputBorder: '#f59e0b', inputRing: 'rgba(245,158,11,0.18)', switchBg: '#d97706', softBg: 'rgba(245,158,11,0.12)', softFg: '#b45309' },
    elements: [
      { svg: EXTRA_S.roundLanternGold(), placement: 'corner', corner: 'top-left', offsetX: 10, offsetY: 6, size: 46, opacity: 0.92, motion: 'sway', duration: 4.5 },
      { svg: S.lantern(), placement: 'corner', corner: 'bottom-right', offsetX: 22, offsetY: 22, size: 52, opacity: 0.94, motion: 'sway', duration: 5 },
      { svg: EXTRA_S.tangyuan(), placement: 'corner', corner: 'bottom-left', offsetX: 24, offsetY: 26, size: 54, opacity: 0.92, motion: 'float', duration: 5 },
      ...ambientParticles(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="9" fill="#fbbf24" opacity=".8"/></svg>`, 12, 'float', 18, 0.6),
    ],
  },
  {
    id: 'preset-qingming',
    name: '清明踏青',
    tagline: '柳枝新绿烟雨轻，春茶一盏寄清明',
    source: 'preset',
    festivalKey: 'qingming',
    auraLight: 'radial-gradient(60% 42% at 8% 2%, rgba(132,204,22,0.12) 0%, rgba(132,204,22,0) 70%), radial-gradient(55% 40% at 94% 96%, rgba(20,184,166,0.09) 0%, rgba(20,184,166,0) 72%)',
    auraDark: 'radial-gradient(60% 42% at 8% 2%, rgba(132,204,22,0.12) 0%, rgba(132,204,22,0) 70%)',
    badgeLabel: '清明时节',
    accentColor: '#4d7c0f',
    chrome: { buttonBg: '#4d7c0f', buttonHoverBg: '#3f6212', buttonFg: '#ffffff', inputBorder: '#84cc16', inputRing: 'rgba(132,204,22,0.16)', switchBg: '#65a30d', softBg: 'rgba(132,204,22,0.13)', softFg: '#4d7c0f' },
    elements: [
      { svg: EXTRA_S.willow(), placement: 'corner', corner: 'bottom-left', offsetX: 260, offsetY: 24, size: 64, rotate: -14, opacity: 0.9, motion: 'sway', duration: 7 },
      { svg: EXTRA_S.qingmingTea(), placement: 'corner', corner: 'bottom-left', offsetX: 24, offsetY: 26, size: 52, opacity: 0.9, motion: 'float', duration: 6 },
      ...ambientParticles(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><ellipse cx="32" cy="32" rx="6" ry="14" fill="#84cc16" opacity=".8"/></svg>`, 10, 'fall', 22, 0.65),
    ],
  },
  {
    id: 'preset-labor-day',
    name: '五一劳动节',
    tagline: '致敬每一份耕耘，春风得意正出发',
    source: 'preset',
    festivalKey: 'labor-day',
    auraLight: 'radial-gradient(60% 42% at 8% 4%, rgba(59,130,246,0.12) 0%, rgba(59,130,246,0) 70%), radial-gradient(55% 40% at 95% 6%, rgba(16,185,129,0.11) 0%, rgba(16,185,129,0) 72%)',
    auraDark: 'radial-gradient(60% 42% at 8% 4%, rgba(59,130,246,0.14) 0%, rgba(59,130,246,0) 70%)',
    badgeLabel: '劳动光荣',
    accentColor: '#2563eb',
    chrome: { buttonBg: '#2563eb', buttonHoverBg: '#1d4ed8', buttonFg: '#ffffff', inputBorder: '#3b82f6', inputRing: 'rgba(59,130,246,0.16)', switchBg: '#2563eb', softBg: 'rgba(59,130,246,0.1)', softFg: '#1d4ed8' },
    elements: [
      { svg: EXTRA_S.rocketFlag(), placement: 'corner', corner: 'bottom-right', offsetX: 24, offsetY: 22, size: 58, opacity: 0.9, motion: 'float', duration: 5 },
      { svg: EXTRA_S.sprout(), placement: 'corner', corner: 'bottom-left', offsetX: 24, offsetY: 24, size: 50, opacity: 0.92, motion: 'sway', duration: 5.5 },
      { svg: EXTRA_S.starGold(), placement: 'corner', corner: 'bottom-left', offsetX: 260, offsetY: 24, size: 34, opacity: 0.8, motion: 'twinkle', duration: 3.8 },
      ...ambientParticles(EXTRA_S.confetti(), 10, 'fall', 24, 0.7),
    ],
  },
  {
    id: 'preset-dragon-boat',
    name: '端午安康',
    tagline: '粽叶飘香龙舟竞渡，五月初五祈安康',
    source: 'preset',
    festivalKey: 'dragon-boat',
    auraLight: 'radial-gradient(60% 42% at 8% 2%, rgba(22,163,74,0.12) 0%, rgba(22,163,74,0) 70%), radial-gradient(55% 40% at 94% 96%, rgba(20,184,166,0.11) 0%, rgba(20,184,166,0) 72%)',
    auraDark: 'radial-gradient(60% 42% at 8% 2%, rgba(22,163,74,0.15) 0%, rgba(22,163,74,0) 70%)',
    badgeLabel: '端午安康',
    accentColor: '#16a34a',
    chrome: { buttonBg: '#15803d', buttonHoverBg: '#166534', buttonFg: '#ffffff', inputBorder: '#22c55e', inputRing: 'rgba(34,197,94,0.16)', switchBg: '#16a34a', softBg: 'rgba(22,163,74,0.1)', softFg: '#15803d' },
    elements: [
      { svg: EXTRA_S.zongzi(), placement: 'corner', corner: 'bottom-left', offsetX: 24, offsetY: 24, size: 54, rotate: -6, opacity: 0.94, motion: 'sway', duration: 5 },
      { svg: EXTRA_S.zongzi(), placement: 'corner', corner: 'bottom-left', offsetX: 78, offsetY: 32, size: 38, rotate: 10, opacity: 0.85, motion: 'sway', duration: 5.6 },
      { svg: EXTRA_S.dragonBoat(), placement: 'corner', corner: 'bottom-right', offsetX: 18, offsetY: 22, size: 66, opacity: 0.92, motion: 'float', duration: 4 },
      ...ambientParticles(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M32 12C18 26 16 44 32 52 48 44 46 26 32 12Z" fill="#4ade80"/></svg>`, 10, 'fall', 24, 0.6),
    ],
  },
  {
    id: 'preset-qixi',
    name: '七夕星河',
    tagline: '鹊桥相会星河璀璨，浪漫不止七夕',
    source: 'preset',
    festivalKey: 'qixi',
    auraLight: 'radial-gradient(60% 42% at 10% 2%, rgba(168,85,247,0.12) 0%, rgba(168,85,247,0) 70%), radial-gradient(55% 40% at 92% 6%, rgba(244,63,94,0.11) 0%, rgba(244,63,94,0) 72%)',
    auraDark: 'radial-gradient(60% 42% at 10% 2%, rgba(168,85,247,0.16) 0%, rgba(168,85,247,0) 70%), radial-gradient(55% 40% at 92% 6%, rgba(244,63,94,0.14) 0%, rgba(244,63,94,0) 72%)',
    badgeLabel: '七夕浪漫',
    accentColor: '#9333ea',
    chrome: { buttonBg: '#9333ea', buttonHoverBg: '#7e22ce', buttonFg: '#ffffff', inputBorder: '#a855f7', inputRing: 'rgba(168,85,247,0.17)', switchBg: '#9333ea', softBg: 'rgba(168,85,247,0.11)', softFg: '#7e22ce' },
    elements: [
      { svg: EXTRA_S.magpie(), placement: 'corner', corner: 'top-left', offsetX: 10, offsetY: 8, size: 46, rotate: -6, opacity: 0.9, motion: 'float', duration: 4 },
      { svg: EXTRA_S.magpie(), placement: 'corner', corner: 'bottom-left', offsetX: 260, offsetY: 24, size: 42, rotate: -12, opacity: 0.85, motion: 'float', duration: 4.6 },
      { svg: EXTRA_S.heartCouple(), placement: 'corner', corner: 'bottom-left', offsetX: 26, offsetY: 24, size: 46, opacity: 0.88, motion: 'sway', duration: 4.5 },
      { svg: EXTRA_S.bridgeStar(), placement: 'corner', corner: 'bottom-right', offsetX: 26, offsetY: 24, size: 42, opacity: 0.85, motion: 'twinkle', duration: 3.5 },
      ...ambientParticles(EXTRA_S.bridgeStar(), 12, 'float', 20, 0.7),
    ],
  },
  {
    id: 'preset-mid-autumn',
    name: '中秋月圆',
    tagline: '桂花飘香月圆人团圆，月饼甜上心头',
    source: 'preset',
    festivalKey: 'mid-autumn',
    auraLight: 'radial-gradient(60% 42% at 10% 4%, rgba(245,158,11,0.14) 0%, rgba(245,158,11,0) 70%), radial-gradient(55% 40% at 94% 8%, rgba(251,191,36,0.14) 0%, rgba(251,191,36,0) 72%)',
    auraDark: 'radial-gradient(60% 42% at 10% 4%, rgba(245,158,11,0.15) 0%, rgba(245,158,11,0) 70%), radial-gradient(55% 40% at 94% 8%, rgba(251,191,36,0.14) 0%, rgba(251,191,36,0) 72%)',
    badgeLabel: '中秋团圆',
    accentColor: '#d97706',
    chrome: { buttonBg: '#b45309', buttonHoverBg: '#92400e', buttonFg: '#ffffff', inputBorder: '#f59e0b', inputRing: 'rgba(245,158,11,0.18)', switchBg: '#d97706', softBg: 'rgba(245,158,11,0.13)', softFg: '#b45309' },
    elements: [
      { svg: EXTRA_S.osmanthus(), placement: 'corner', corner: 'top-left', offsetX: 8, offsetY: 4, size: 64, rotate: 6, opacity: 0.9, motion: 'sway', duration: 7 },
      { svg: EXTRA_S.mooncake(), placement: 'corner', corner: 'bottom-left', offsetX: 24, offsetY: 26, size: 52, rotate: -8, opacity: 0.94, motion: 'sway', duration: 5 },
      { svg: EXTRA_S.fullMoon(), placement: 'corner', corner: 'bottom-left', offsetX: 260, offsetY: 24, size: 50, opacity: 0.88, motion: 'float', duration: 6 },
      ...ambientParticles(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="6" fill="#f59e0b"/></svg>`, 10, 'fall', 24, 0.7),
    ],
  },
  {
    id: 'preset-national-day',
    name: '盛世国庆',
    tagline: '五星红旗迎风飘扬，山河锦绣庆华诞',
    source: 'preset',
    festivalKey: 'national-day',
    auraLight: 'radial-gradient(60% 42% at 8% 2%, rgba(220,38,38,0.12) 0%, rgba(220,38,38,0) 70%), radial-gradient(55% 40% at 94% 4%, rgba(250,204,21,0.14) 0%, rgba(250,204,21,0) 72%)',
    auraDark: 'radial-gradient(60% 42% at 8% 2%, rgba(220,38,38,0.17) 0%, rgba(220,38,38,0) 70%)',
    badgeLabel: '举国同庆',
    accentColor: '#dc2626',
    chrome: { buttonBg: '#dc2626', buttonHoverBg: '#b91c1c', buttonFg: '#ffffff', inputBorder: '#ef4444', inputRing: 'rgba(239,68,68,0.16)', switchBg: '#dc2626', softBg: 'rgba(220,38,38,0.1)', softFg: '#b91c1c' },
    elements: [
      { svg: EXTRA_S.starFlag(), placement: 'corner', corner: 'bottom-left', offsetX: 260, offsetY: 24, size: 54, opacity: 0.92, motion: 'sway', duration: 4.8 },
      { svg: EXTRA_S.huangshan(), placement: 'corner', corner: 'bottom-left', offsetX: 20, offsetY: 24, size: 66, opacity: 0.92, motion: 'still', duration: 6 },
      { svg: EXTRA_S.starGold(), placement: 'corner', corner: 'bottom-right', offsetX: 26, offsetY: 24, size: 40, opacity: 0.88, motion: 'twinkle', duration: 3.8 },
      ...ambientParticles(EXTRA_S.starGold(), 10, 'fall', 24, 0.72),
    ],
  },
  {
    id: 'preset-double-ninth',
    name: '重阳登高',
    tagline: '九九重阳赏菊登高，秋意浓情意重',
    source: 'preset',
    festivalKey: 'double-ninth',
    auraLight: 'radial-gradient(60% 42% at 8% 4%, rgba(234,88,12,0.11) 0%, rgba(234,88,12,0) 70%), radial-gradient(55% 40% at 94% 94%, rgba(250,204,21,0.13) 0%, rgba(250,204,21,0) 72%)',
    auraDark: 'radial-gradient(60% 42% at 8% 4%, rgba(234,88,12,0.13) 0%, rgba(234,88,12,0) 70%)',
    badgeLabel: '重阳敬老',
    accentColor: '#c2410c',
    chrome: { buttonBg: '#c2410c', buttonHoverBg: '#9a3412', buttonFg: '#ffffff', inputBorder: '#f97316', inputRing: 'rgba(249,115,22,0.17)', switchBg: '#ea580c', softBg: 'rgba(234,88,12,0.11)', softFg: '#c2410c' },
    elements: [
      { svg: EXTRA_S.chrysanthemum(), placement: 'corner', corner: 'bottom-left', offsetX: 24, offsetY: 24, size: 50, opacity: 0.92, motion: 'sway', duration: 6 },
      { svg: S.maple(), placement: 'corner', corner: 'bottom-left', offsetX: 260, offsetY: 24, size: 44, rotate: 15, opacity: 0.88, motion: 'float', duration: 6.5 },
      ...ambientParticles(S.maple(), 8, 'fall', 24, 0.72),
    ],
  },
);

// 给圣诞与万圣节预设补上专属控件染色与节日 key，方便自动排期与控件染色
for (const item of BUILT_IN_FESTIVAL_THEMES) {
  if (item.id === 'preset-christmas-snow') {
    item.festivalKey = 'christmas';
    item.chrome = { buttonBg: '#15803d', buttonHoverBg: '#166534', buttonFg: '#ffffff', inputBorder: '#22c55e', inputRing: 'rgba(34,197,94,0.16)', switchBg: '#16a34a', softBg: 'rgba(22,163,74,0.1)', softFg: '#15803d' };
  }
  if (item.id === 'preset-halloween') {
    item.festivalKey = 'halloween';
    item.chrome = { buttonBg: '#c2410c', buttonHoverBg: '#9a3412', buttonFg: '#ffffff', inputBorder: '#f97316', inputRing: 'rgba(249,115,22,0.17)', switchBg: '#ea580c', softBg: 'rgba(234,88,12,0.12)', softFg: '#c2410c' };
  }
  if (item.id === 'preset-spring-festival') {
    item.chrome = { buttonBg: '#dc2626', buttonHoverBg: '#b91c1c', buttonFg: '#ffffff', inputBorder: '#ef4444', inputRing: 'rgba(239,68,68,0.16)', switchBg: '#dc2626', softBg: 'rgba(220,38,38,0.1)', softFg: '#b91c1c' };
  }
  if (item.id === 'preset-sakura-spring') {
    item.chrome = { buttonBg: '#db2777', buttonHoverBg: '#be185d', buttonFg: '#ffffff', inputBorder: '#ec4899', inputRing: 'rgba(236,72,153,0.16)', switchBg: '#db2777', softBg: 'rgba(219,39,119,0.1)', softFg: '#be185d' };
  }
  if (item.id === 'preset-autumn-ginkgo') {
    item.chrome = { buttonBg: '#b45309', buttonHoverBg: '#92400e', buttonFg: '#ffffff', inputBorder: '#f59e0b', inputRing: 'rgba(245,158,11,0.18)', switchBg: '#d97706', softBg: 'rgba(245,158,11,0.12)', softFg: '#b45309' };
  }
}

const EMBLEM = {
  santaHat: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M9 46C12 30 23 12 42 7c-2 5 0 9 5 13 8 7 11 16 10 26H9Z" fill="#ef4444" stroke="#b91c1c" stroke-width="2.5" stroke-linejoin="round"/><path d="M16 44c6-12 14-21 24-27-8 9-13 18-17 27H16Z" fill="#fca5a5" opacity=".5"/><rect x="6" y="43" width="54" height="13" rx="6.5" fill="#f1f5f9" stroke="#94a3b8" stroke-width="2"/><path d="M13 49.5h38" stroke="#cbd5e1" stroke-width="1.5" stroke-linecap="round"/><circle cx="42" cy="11" r="8.5" fill="#f8fafc" stroke="#94a3b8" stroke-width="2"/></svg>`,
  miniTree: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><rect x="27" y="50" width="10" height="10" rx="2" fill="#92400e"/><path d="M32 10L14 32h7l-10 14h9l-4 6h32l-4-6h9L38 32h7L32 10Z" fill="#16a34a"/><path d="M32 10l8 22-8 20V10Z" fill="#22c55e" opacity=".45"/><path d="M32 2l2.5 5 5.5.8-4 3.9.9 5.5L32 14.7l-4.9 2.5.9-5.5-4-3.9 5.5-.8L32 2Z" fill="#fbbf24"/><circle cx="24" cy="34" r="2.6" fill="#ef4444"/><circle cx="40" cy="36" r="2.6" fill="#fbbf24"/><circle cx="32" cy="44" r="2.6" fill="#60a5fa"/></svg>`,
  miniLantern: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M32 0v10" stroke="#d97706" stroke-width="3"/><rect x="20" y="9" width="24" height="6" rx="2" fill="#f59e0b"/><ellipse cx="32" cy="32" rx="22" ry="18" fill="#ef4444"/><ellipse cx="32" cy="32" rx="12" ry="18" fill="#b91c1c" opacity=".25"/><rect x="20" y="47" width="24" height="6" rx="2" fill="#f59e0b"/><path d="M32 53v10M28 53l-3 9M36 53l3 9" stroke="#dc2626" stroke-width="3" stroke-linecap="round"/></svg>`,
  miniGoldLantern: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><rect x="20" y="8" width="24" height="6" rx="2" fill="#dc2626"/><ellipse cx="32" cy="31" rx="23" ry="19" fill="#f59e0b"/><ellipse cx="32" cy="31" rx="13" ry="19" fill="#d97706" opacity=".3"/><rect x="20" y="47" width="24" height="6" rx="2" fill="#dc2626"/><path d="M32 53v10" stroke="#dc2626" stroke-width="3.5" stroke-linecap="round"/></svg>`,
  miniSprout: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M32 54V28" stroke="#15803d" stroke-width="4" stroke-linecap="round"/><path d="M32 34C16 34 8 24 8 12c14 0 24 8 24 22Z" fill="#22c55e"/><path d="M32 28c0-14 10-24 26-24 0 14-10 24-26 24Z" fill="#4ade80"/></svg>`,
  miniMedal: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M20 4l12 20 12-20" stroke="#dc2626" stroke-width="9" stroke-linecap="round"/><circle cx="32" cy="38" r="18" fill="#f59e0b" stroke="#d97706" stroke-width="2"/><path d="M32 27l3.3 6.7 7.4 1-5.3 5.2 1.2 7.3L32 44l-6.6 3.2 1.2-7.3-5.3-5.2 7.4-1L32 27Z" fill="#fffbeb"/></svg>`,
  miniZongzi: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M32 8L8 52h48L32 8Z" fill="#16a34a" stroke="#15803d" stroke-width="2" stroke-linejoin="round"/><path d="M32 8l12 44H20L32 8Z" fill="#4ade80" opacity=".45"/><path d="M14 40l36-10M18 46l34-10" stroke="#fde047" stroke-width="3" stroke-linecap="round"/><path d="M26 14c-4-5-1-10 3-11" stroke="#65a30d" stroke-width="3" stroke-linecap="round" fill="none"/></svg>`,
  miniHeart: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M32 54S8 40 8 22c0-9 7-15 15-15 4 0 7 2 9 5 2-3 5-5 9-5 8 0 15 6 15 15 0 18-24 32-24 32Z" fill="#f43f5e"/><path d="M17 20c2-4 6-5 9-2" stroke="#fecdd3" stroke-width="3" stroke-linecap="round" fill="none"/></svg>`,
  miniMooncake: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><ellipse cx="32" cy="36" rx="26" ry="21" fill="#d97706"/><ellipse cx="32" cy="31" rx="26" ry="20" fill="#f59e0b" stroke="#b45309" stroke-width="2.5"/><ellipse cx="32" cy="31" rx="18" ry="13" fill="none" stroke="#b45309" stroke-width="2"/><circle cx="32" cy="31" r="5" fill="#b45309" opacity=".55"/></svg>`,
  miniStar: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><circle cx="32" cy="32" r="28" fill="#dc2626"/><path d="M32 12l6 13 14 1.5-10.5 9.5 3 13.5L32 42l-12.5 7.5 3-13.5L12 26.5 26 25l6-13Z" fill="#fde047"/></svg>`,
  miniChrys: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><g fill="#facc15"><circle cx="32" cy="20" r="10"/><circle cx="32" cy="44" r="10"/><circle cx="20" cy="32" r="10"/><circle cx="44" cy="32" r="10"/></g><circle cx="32" cy="32" r="10" fill="#d97706"/></svg>`,
  miniConfettiStar: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M32 4l8 18 20 3-14.5 14 3.5 20L32 49 15 59l3.5-20L4 25l20-3 8-18Z" fill="#fbbf24" stroke="#f59e0b" stroke-width="2" stroke-linejoin="round"/><circle cx="14" cy="16" r="3" fill="#ef4444"/><circle cx="50" cy="14" r="3" fill="#3b82f6"/></svg>`,
  miniPumpkin: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M32 12c0-6 4-8 8-8-1 4-2 6-1 9" stroke="#16a34a" stroke-width="4" stroke-linecap="round" fill="none"/><ellipse cx="22" cy="36" rx="17" ry="19" fill="#ea580c"/><ellipse cx="42" cy="36" rx="17" ry="19" fill="#ea580c"/><ellipse cx="32" cy="36" rx="14" ry="20" fill="#f97316"/><path d="M20 32l7-5 2 6-9-1Zm24 0-7-5-2 6 9-1Z" fill="#fef08a"/><path d="M21 43l6 3 5-3 5 3 6-3-3 7H24l-3-7Z" fill="#fef08a"/></svg>`,
  miniSakura: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><g fill="#f472b6"><ellipse cx="32" cy="18" rx="9" ry="13"/><ellipse cx="32" cy="46" rx="9" ry="13"/><ellipse cx="18" cy="32" rx="13" ry="9"/><ellipse cx="46" cy="32" rx="13" ry="9"/><circle cx="22" cy="22" r="10"/><circle cx="42" cy="42" r="10"/></g><circle cx="32" cy="32" r="7" fill="#fef08a"/></svg>`,
  miniGinkgo: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="M32 58V32" stroke="#b45309" stroke-width="4" stroke-linecap="round"/><path d="M32 32C14 34 4 24 6 10c8-4 16-2 22 2-2-6 0-10 4-12 4 2 6 6 4 12 6-4 14-6 22-2 2 14-8 24-26 22Z" fill="#f59e0b"/></svg>`,
};

const EMBLEM_BY_ID: Record<string, string> = {
  'preset-christmas-snow': EMBLEM.santaHat,
  'preset-spring-new-year': EMBLEM.miniLantern,
  'preset-spring-festival': EMBLEM.miniLantern,
  'preset-lantern-festival': EMBLEM.miniGoldLantern,
  'preset-qingming': EMBLEM.miniSprout,
  'preset-labor-day': EMBLEM.miniMedal,
  'preset-dragon-boat': EMBLEM.miniZongzi,
  'preset-qixi': EMBLEM.miniHeart,
  'preset-mid-autumn': EMBLEM.miniMooncake,
  'preset-national-day': EMBLEM.miniStar,
  'preset-double-ninth': EMBLEM.miniChrys,
  'preset-new-year': EMBLEM.miniConfettiStar,
  'preset-halloween': EMBLEM.miniPumpkin,
  'preset-sakura-spring': EMBLEM.miniSakura,
  'preset-autumn-ginkgo': EMBLEM.miniGinkgo,
};

const COMPOSER_EMBLEM_BY_ID: Record<string, string> = {
  'preset-christmas-snow': EMBLEM.miniTree,
  'preset-spring-new-year': EMBLEM.miniLantern,
  'preset-spring-festival': EMBLEM.miniLantern,
  'preset-lantern-festival': EMBLEM.miniGoldLantern,
  'preset-qingming': EMBLEM.miniSprout,
  'preset-labor-day': EMBLEM.miniMedal,
  'preset-dragon-boat': EMBLEM.miniZongzi,
  'preset-qixi': EMBLEM.miniHeart,
  'preset-mid-autumn': EMBLEM.miniMooncake,
  'preset-national-day': EMBLEM.miniStar,
  'preset-double-ninth': EMBLEM.miniChrys,
  'preset-new-year': EMBLEM.miniConfettiStar,
  'preset-halloween': EMBLEM.miniPumpkin,
  'preset-sakura-spring': EMBLEM.miniSakura,
  'preset-autumn-ginkgo': EMBLEM.miniGinkgo,
};
for (const item of BUILT_IN_FESTIVAL_THEMES) {
  const svg = EMBLEM_BY_ID[item.id];
  if (svg && item.chrome) {
    item.chrome.emblemSvg = svg;
    item.chrome.composerEmblemSvg = COMPOSER_EMBLEM_BY_ID[item.id] || svg;
  }
}
