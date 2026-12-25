import { randomUUID } from 'node:crypto';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { FestivalCorner, FestivalMotionKind, FestivalThemeDefinition, FestivalThemeSettings, FestivalSvgElement } from '../../shared/festival-themes.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { DEFAULT_FESTIVAL_THEME_SETTINGS } from '../../shared/festival-themes.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { BUILT_IN_FESTIVAL_THEMES, isFestivalPresetId } from '../../shared/festival-presets.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { settingsRepository } from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { sanitizeIconSvg } from '../svg-sanitizer.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { readRuntimeSettings } from './settings-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { resolveChatModelEndpoint } from './model-config-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { streamChatCompletion } from '../ai.ts';

const APP_SETTING_KEY = 'festival_theme_settings';
function inputChromeAllowed(obj: Record<string, unknown>): boolean { return Boolean(obj.chrome); }
const MAX_CUSTOM_THEMES = 24;
const VALID_CORNERS = new Set<FestivalCorner>(['top-left', 'top-right', 'bottom-left', 'bottom-right']);
const VALID_MOTIONS = new Set<FestivalMotionKind>(['fall', 'sway', 'float', 'twinkle', 'still']);

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function normalizeHexOrCssColor(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const v = raw.trim();
  // 只允许合法 hex / rgb / rgba 字符串，防止 CSS 注入
  if (/^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?$/u.test(v)) return v;
  if (/^rgba?\(\s*[\d.]+%?\s*,\s*[\d.]+%?\s*,\s*[\d.]+%?(?:\s*,\s*[\d.]+)?\s*\)$/u.test(v)) return v;
  return fallback;
}

function normalizeAura(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const v = raw.trim();
  if (v.length > 600 || /url\s*\(|expression|javascript|<|>/iu.test(v)) return fallback;
  // 仅允许径向/线性渐变或纯色值组合
  if (!/gradient\s*\(/iu.test(v) && !/^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/u.test(v)) return fallback;
  return v;
}

/** 把 AI 返回的单个元素描述净化为安全的 FestivalSvgElement，非法元素跳过。 */
function normalizeElement(raw: unknown, index: number): FestivalSvgElement | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.svg !== 'string' || !obj.svg.includes('<svg')) return null;

  let svg: string;
  try {
    svg = sanitizeIconSvg(obj.svg);
  } catch {
    return null;
  }
  // 为 SVG 内部渐变 id 加随机后缀，避免多个元素实例并排渲染时 url(#id) 互相覆盖
  const uid = `ft-${index}-${Math.random().toString(36).slice(2, 6)}`;
  svg = svg.replace(/\bid="([^"]+)"/gu, `id="$1-${uid}"`).replace(/url\(#([^)]+)\)/gu, 'url(#$1-' + uid + ')');

  const placement = obj.placement === 'ambient' ? 'ambient' : 'corner';
  const corner = VALID_CORNERS.has(obj.corner as FestivalCorner) ? obj.corner as FestivalCorner : 'top-left';
  const motion = VALID_MOTIONS.has(obj.motion as FestivalMotionKind) ? obj.motion as FestivalMotionKind : 'still';

  return {
    svg,
    placement,
    corner,
    offsetX: clampNumber(obj.offsetX, -40, 220, 24),
    offsetY: clampNumber(obj.offsetY, -20, 220, 20),
    size: clampNumber(obj.size, 14, 110, placement === 'ambient' ? 24 : 52),
    rotate: clampNumber(obj.rotate, -45, 45, 0),
    opacity: clampNumber(obj.opacity, 0.2, 1, 0.85),
    motion,
    ...(placement === 'ambient' ? { xPercent: clampNumber(obj.xPercent, 2, 98, (index * 17) % 90 + 5) } : {}),
    delay: clampNumber(obj.delay, -60, 0, -Number((index * 2.3).toFixed(1))),
    duration: clampNumber(obj.duration, 3, 45, motion === 'fall' ? 18 : 5),
  };
}

function normalizeCustomTheme(raw: unknown): FestivalThemeDefinition | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 30) : '';
  if (!name || !Array.isArray(obj.elements)) return null;
  const elements = obj.elements.slice(0, 32).map((el, idx) => normalizeElement(el, idx)).filter((e): e is FestivalSvgElement => Boolean(e));
  if (elements.length === 0) return null;
  const chromeRaw = obj.chrome && typeof obj.chrome === 'object' ? obj.chrome as Record<string, unknown> : null;
  const accent = normalizeHexOrCssColor(obj.accentColor ?? chromeRaw?.buttonBg, '#6366f1');
  const buttonBg = chromeRaw ? normalizeHexOrCssColor(chromeRaw.buttonBg, accent) : accent;
  const buttonHoverBg = chromeRaw?.buttonHoverBg ? normalizeHexOrCssColor(chromeRaw.buttonHoverBg, buttonBg) : buttonBg;
  const softBg = chromeRaw?.softBg ? normalizeHexOrCssColor(chromeRaw.softBg, 'rgba(99,102,241,0.1)') : 'rgba(99,102,241,0.1)';
  const chrome = chromeRaw || inputChromeAllowed(obj) ? {
    buttonBg,
    buttonHoverBg,
    buttonFg: chromeRaw?.buttonFg ? normalizeHexOrCssColor(chromeRaw.buttonFg, '#ffffff') : '#ffffff',
    inputBorder: chromeRaw ? normalizeHexOrCssColor(chromeRaw.inputBorder, buttonBg) : buttonBg,
    inputRing: chromeRaw ? normalizeHexOrCssColor(chromeRaw.inputRing, 'rgba(99,102,241,0.16)') : 'rgba(99,102,241,0.16)',
    switchBg: chromeRaw ? normalizeHexOrCssColor(chromeRaw.switchBg, buttonBg) : buttonBg,
    ...(chromeRaw?.emblemSvg && typeof chromeRaw.emblemSvg === 'string' && chromeRaw.emblemSvg.includes('<svg') ? { emblemSvg: (() => { try { return sanitizeIconSvg(chromeRaw.emblemSvg as string); } catch { return undefined; } })() } : {}),
    ...(chromeRaw?.composerEmblemSvg && typeof chromeRaw.composerEmblemSvg === 'string' && chromeRaw.composerEmblemSvg.includes('<svg') ? { composerEmblemSvg: (() => { try { return sanitizeIconSvg(chromeRaw.composerEmblemSvg as string); } catch { return undefined; } })() } : {}),
    softBg,
    softFg: chromeRaw?.softFg ? normalizeHexOrCssColor(chromeRaw.softFg, buttonBg) : buttonBg,
  } : undefined;
  const fallbackAuraLight = 'radial-gradient(60% 42% at 8% 4%, rgba(99,102,241,0.12) 0%, rgba(99,102,241,0) 70%)';
  const fallbackAuraDark = 'radial-gradient(60% 42% at 8% 4%, rgba(129,140,248,0.15) 0%, rgba(129,140,248,0) 70%)';
  return {
    id: typeof obj.id === 'string' && /^[a-zA-Z0-9_-]{4,80}$/u.test(obj.id) ? obj.id : `ai-${randomUUID().slice(0, 8)}`,
    name,
    tagline: typeof obj.tagline === 'string' ? obj.tagline.trim().slice(0, 60) : 'AI 自定义节日主题',
    source: 'ai',
    auraLight: normalizeAura(obj.auraLight, fallbackAuraLight),
    auraDark: normalizeAura(obj.auraDark, fallbackAuraDark),
    badgeLabel: typeof obj.badgeLabel === 'string' ? obj.badgeLabel.trim().slice(0, 12) : '自定义',
    accentColor: normalizeHexOrCssColor(obj.accentColor, '#6366f1'),
    elements,
    ...(chrome ? { chrome } : {}),
    ...(typeof obj.festivalKey === 'string' ? { festivalKey: obj.festivalKey.slice(0, 40) } : {}),
    ...(typeof obj.prompt === 'string' ? { prompt: obj.prompt.slice(0, 300) } : {}),
    ...(typeof obj.createdAt === 'string' ? { createdAt: obj.createdAt } : { createdAt: new Date().toISOString() }),
  };
}

export async function readFestivalThemeSettings(): Promise<FestivalThemeSettings> {
  const raw = await settingsRepository.readAppSettingDoc(APP_SETTING_KEY);
  if (!raw || typeof raw !== 'object') return structuredClone(DEFAULT_FESTIVAL_THEME_SETTINGS);
  const obj = raw as Record<string, unknown>;
  const customThemes = Array.isArray(obj.customThemes)
    ? obj.customThemes.slice(0, MAX_CUSTOM_THEMES).map(normalizeCustomTheme).filter((t): t is FestivalThemeDefinition => Boolean(t))
    : [];
  const activeId = typeof obj.activeId === 'string' ? obj.activeId : null;
  const exists = activeId ? (isFestivalPresetId(activeId) || customThemes.some(t => t.id === activeId)) : false;
  return {
    enabled: Boolean(obj.enabled) && Boolean(activeId) && exists,
    activeId: exists ? activeId : null,
    tintChrome: obj.tintChrome !== false,
    attachEmblems: obj.attachEmblems !== false,
    autoSchedule: Boolean(obj.autoSchedule),
    autoIncludeWestern: obj.autoIncludeWestern !== false,
    customThemes,
  };
}

export async function saveFestivalThemeSettings(input: Partial<FestivalThemeSettings>): Promise<FestivalThemeSettings> {
  const current = await readFestivalThemeSettings();
  const customThemes = Array.isArray(input.customThemes)
    ? input.customThemes.slice(0, MAX_CUSTOM_THEMES).map(normalizeCustomTheme).filter((t): t is FestivalThemeDefinition => Boolean(t))
    : current.customThemes;

  let activeId = input.activeId !== undefined ? input.activeId : current.activeId;
  const exists = activeId ? (isFestivalPresetId(activeId) || customThemes.some(t => t.id === activeId)) : false;
  if (!exists) activeId = null;

  const enabled = input.enabled !== undefined ? Boolean(input.enabled) : current.enabled;
  const next: FestivalThemeSettings = {
    enabled: enabled && Boolean(activeId),
    activeId,
    tintChrome: input.tintChrome ?? current.tintChrome ?? true,
    attachEmblems: input.attachEmblems ?? current.attachEmblems ?? true,
    autoSchedule: input.autoSchedule ?? current.autoSchedule ?? false,
    autoIncludeWestern: input.autoIncludeWestern ?? current.autoIncludeWestern ?? true,
    customThemes,
  };
  await settingsRepository.saveAppSettingDoc(APP_SETTING_KEY, next);
  return next;
}

/** 从模型原始输出中提取 JSON 对象（容忍 ```json 围栏与前后少量解释文字） */
function extractJsonObject(raw: string): Record<string, unknown> {
  const cleaned = raw.replace(/```(?:json)?/giu, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('AI 返回的内容不是有效的 JSON，请点击「生成」重试');
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1)) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not object');
    return parsed as Record<string, unknown>;
  } catch {
    throw new Error('AI 返回的 JSON 格式不完整，请点击「生成」重试');
  }
}

export async function generateFestivalThemeWithAi(input: {
  prompt: string;
  refinement?: string;
  previousTheme?: FestivalThemeDefinition | null;
}): Promise<FestivalThemeDefinition> {
  const prompt = input.prompt?.trim() ?? '';
  const refinement = input.refinement?.trim() ?? '';
  if (!prompt && !refinement) throw new Error('请先描述你想要的节日或氛围主题，例如「圣诞夜有小圣诞树和雪花」');

  const settings = await readRuntimeSettings();
  const chatModel = settings.chat.model;
  const baseEndpoint = chatModel ? await resolveChatModelEndpoint(chatModel).catch(() => settings.chat) : settings.chat;
  if (!baseEndpoint.baseUrl.trim() || !chatModel.trim()) {
    throw new Error('尚未配置对话模型，无法使用 AI 生成主题；可先选择上方内置预设主题');
  }

  const systemPrompt = [
    '你是 Knowria 桌面知识工作台的节日氛围视觉设计师，擅长用纯 SVG 矢量小插画设计精致、克制、不遮挡文字阅读的节日角落装饰主题。',
    '用户会给你一个节日或场景描述。你必须只输出一个合法的 JSON 对象（不要 Markdown 代码块、不要任何解释文字），结构如下：',
    '{"name":"中文主题名（2~8字）","tagline":"一句话描述（10~22字）","badgeLabel":"2~6字徽章标签","accentColor":"#主强调色hex","auraLight":"浅色模式CSS渐变字符串，仅含radial-gradient，透明度0.06~0.15之间","auraDark":"深色模式CSS渐变字符串，仅含radial-gradient，透明度0.10~0.18之间","elements":[{"svg":"<svg xmlns=\\"http://www.w3.org/2000/svg\\" viewBox=\\"0 0 64 64\\" fill=\\"none\\">...</svg>","placement":"corner或ambient","corner":"top-left/top-right/bottom-left/bottom-right","offsetX":数字,"offsetY":数字,"size":数字,"rotate":数字,"opacity":0.2到1,"motion":"fall/sway/float/twinkle/still","xPercent":0到100,"duration":秒数}]}',
    '设计要求（非常重要）：',
    '1. 主题必须紧扣用户描述的元素。例如用户要「圣诞树和雪花」，就必须画出真实的圣诞树（绿色三角层叠树身+棕色树干+金色星星+彩球装饰）、雪人、礼物盒、六瓣雪花等矢量图形，不能只用圆点糊弄。',
    '2. 元素分工：4~6 个 placement="corner" 的主体装饰（尺寸 size 在 40~80 像素之间）。为了避免遮挡界面顶部的品牌栏与按钮，主体装饰只允许放在底部两个角（"bottom-left" 或 "bottom-right"，offsetX 在 16~150 之间可横向错落排开，offsetY 在 20~32 之间）；全画布氛围粒子 placement="ambient" 的 corner 字段固定填 "bottom-left"。加上 10~16 个 placement="ambient" 的小飘落/闪烁粒子（如雪花、花瓣、光点，size 14~26，xPercent 均匀散布在 5~95 之间，duration 在 12~26 秒之间）。',
    '3. 动画搭配：角落主体用 "sway"（轻微摇摆）或 "float"（上下浮动）或 "twinkle"（闪烁）或 "still"（静止）；全画布粒子用 "fall"（飘落）或 "float"。',
    '4. 每个 svg 必须是独立完整的 viewBox="0 0 64 64" 矢量代码，主体居中并留 4~8 单位边距；颜色饱满精致（使用柔和高级的配色，避免刺眼荧光色），合理使用深浅层次。',
    '5. 只允许使用 <g>、<path>、<rect>、<circle>、<ellipse>、<line>、<polyline>、<polygon>、<defs>、<linearGradient>、<radialGradient>、<stop>；绝对禁止 <text>、<image>、<foreignObject>、<script>、<style>、<filter>、外链 URL 或任何 on* 事件属性；不要在 <svg> 上写死 width/height 像素值。',
    '6. 装饰不应过于浓重干扰阅读，配色整体和谐（2~4 个主色即可）。',
    '7. 必须在 JSON 里额外返回 "chrome" 字段用于控件级染色，结构为 {"buttonBg":"主按钮hex色(必须足够深以保证白字清晰可读，明度不能过高)","buttonHoverBg":"更深的hover色","buttonFg":"#ffffff","inputBorder":"输入框聚焦边框色","inputRing":"rgba(主色,0.16)聚焦光晕","switchBg":"开关轨道色","softBg":"柔色标签浅底(低透明度rgba)","softFg":"柔色标签文字色","emblemSvg":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 64 64\" fill=\"none\">...</svg> 一枚主题专属的小挂件图标（如圣诞帽/小灯笼/小粽子/小月饼，45x45区域紧凑居中饱满造型），它会被直接戴在按钮和输入框上，所以造型要小巧简洁、轮廓清晰"}。例如春节用中国红 #dc2626、端午用粽叶绿 #15803d、七夕用星河紫 #9333ea、中秋用桂花琥珀 #b45309。',
  ].join('\n');

  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: systemPrompt },
  ];
  if (input.previousTheme && refinement) {
    messages.push(
      { role: 'user', content: `请设计一套主题：${prompt || input.previousTheme.prompt || input.previousTheme.name}` },
      { role: 'assistant', content: JSON.stringify({ name: input.previousTheme.name, tagline: input.previousTheme.tagline, accentColor: input.previousTheme.accentColor, chrome: input.previousTheme.chrome, auraLight: input.previousTheme.auraLight, auraDark: input.previousTheme.auraDark, elements: input.previousTheme.elements.map(e => ({ svg: e.svg, placement: e.placement, corner: e.corner, offsetX: e.offsetX, offsetY: e.offsetY, size: e.size, motion: e.motion })) }) },
      { role: 'user', content: `请在以上 JSON 基础上按用户要求微调（例如增减元素、改色调、调整动画），输出完整的更新后 JSON：${refinement}` },
    );
  } else {
    messages.push({ role: 'user', content: `请设计一套节日/氛围装饰主题：${prompt}` });
  }

  let rawOutput = '';
  const timeoutSignal = AbortSignal.timeout(150_000);
  for await (const ev of streamChatCompletion(
    { ...baseEndpoint, model: chatModel },
    messages,
    { enableThinking: false, signal: timeoutSignal },
  )) {
    if (ev.type === 'delta' && ev.delta) rawOutput += ev.delta;
  }

  const parsed = extractJsonObject(rawOutput);
  const candidate = normalizeCustomTheme({
    ...parsed,
    prompt: prompt || input.previousTheme?.prompt || input.previousTheme?.name || '',
    id: input.previousTheme ? input.previousTheme.id : `ai-${randomUUID().replace(/-/g, '').slice(0, 10)}`,
    createdAt: new Date().toISOString(),
  });
  if (!candidate) {
    throw new Error('AI 生成的装饰元素未通过安全或格式校验，请点击「生成」重试或换个描述');
  }
  return candidate;
}
