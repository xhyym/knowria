/** 节日氛围主题：叠加在现有主题换肤之上的装饰层，不替换品牌色与界面可读性。 */

export type FestivalMotionKind = 'fall' | 'sway' | 'float' | 'twinkle' | 'still';

export type FestivalCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface FestivalSvgElement {
  /** 净化后的完整 <svg> 字符串（viewBox 建议 0 0 64 64） */
  svg: string;
  /** 摆放位置：角落聚落或全画布飘落层 */
  placement: 'corner' | 'ambient';
  corner: FestivalCorner;
  /** 相对角落的偏移（像素，正数向内偏移，负数向外探出） */
  offsetX: number;
  offsetY: number;
  size: number;
  /** 旋转角度 */
  rotate?: number;
  opacity: number;
  motion: FestivalMotionKind;
  /** 若为 ambient 全画布飘落粒子，指定水平位置百分比 0~100 */
  xPercent?: number;
  /** 动画延迟秒数 */
  delay?: number;
  /** 动画周期秒数 */
  duration?: number;
}

/** 控件级染色参数：让按钮、输入框聚焦、开关与小标签跟随节日色彩 */
export interface FestivalChromePalette {
  /** 主按钮底色 */
  buttonBg: string;
  /** 主按钮 hover 底色 */
  buttonHoverBg?: string;
  /** 主按钮文字色（按对比度自动选择白/深墨色） */
  buttonFg: string;
  /** 输入框聚焦描边色 */
  inputBorder: string;
  /** 输入框聚焦外发光色（rgba） */
  inputRing: string;
  /** 开关选中轨道色 */
  switchBg: string;
  /** 选中态/小徽章的柔色底与文字色 */
  softBg: string;
  softFg: string;
  /** 直接挂在按钮上的小装饰 SVG（如圣诞帽） */
  emblemSvg?: string;
  /** 挂在输入框上的小装饰 SVG（不填则默认用 emblemSvg） */
  composerEmblemSvg?: string;
}

export interface FestivalThemeDefinition {
  id: string;
  name: string;
  tagline: string;
  /** 来源：内置预设 / AI 自定义 */
  source: 'preset' | 'ai';
  /** 画布顶部与角落的柔光氛围（CSS 渐变串） */
  auraLight: string;
  auraDark: string;
  /** 侧栏微染光色（极淡） */
  tintLight?: string;
  tintDark?: string;
  /** 节日主题专属小胶囊标识（如「圣诞限定」） */
  badgeLabel?: string;
  badgeColor?: string;
  /** 主题推荐强调色（用于提示小胶囊边框/文字色，不改主品牌色以免影响操作认知） */
  accentColor?: string;
  elements: FestivalSvgElement[];
  /** 控件级染色：提供后主按钮/输入框聚焦/开关跟随节日色 */
  chrome?: FestivalChromePalette;
  /** 自动排期对应的节日 key（内置预设关联自动日历使用） */
  festivalKey?: string;
  /** AI 生成时使用的原始提示词 */
  prompt?: string;
  createdAt?: string;
}

export interface FestivalThemeSettings {
  enabled: boolean;
  activeId: string | null;
  /** 控件（主按钮/输入框/开关等）是否跟随节日主题染色，默认 true */
  tintChrome?: boolean;
  /** 是否在按钮与输入框外角挂节日小装饰（圣诞帽、小树、灯笼等），默认 true */
  attachEmblems?: boolean;
  /** 是否开启「到节日自动换装」（按国内节日公历/农历日期自动匹配） */
  autoSchedule?: boolean;
  /** 自动换装是否包含圣诞、万圣、元旦跨年等西方/跨年节日（默认包含圣诞与元旦，不含万圣由用户自选；简单起见统一管理） */
  autoIncludeWestern?: boolean;
  /** 用户通过 AI 生成并保存的自定义主题 */
  customThemes: FestivalThemeDefinition[];
}

export const DEFAULT_FESTIVAL_THEME_SETTINGS: FestivalThemeSettings = {
  enabled: false,
  activeId: null,
  tintChrome: true,
  attachEmblems: true,
  autoSchedule: false,
  autoIncludeWestern: true,
  customThemes: [],
};
