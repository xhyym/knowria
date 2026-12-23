import { randomUUID } from 'node:crypto';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type {
  CreateIconAssetRequest,
  GenerateIconSvgRequest,
  GenerateIconSvgResponse,
  IconAssetCategory,
  IconAssetRecord,
  IconAssetSource,
  IconSvgStyle,
  ProviderEndpointConfig,
  UpdateIconAssetRequest,
} from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { streamChatCompletion } from '../ai.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { iconAssetRepository, settingsRepository } from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { sanitizeIconSvg } from '../svg-sanitizer.ts';

const VALID_CATEGORIES = new Set<IconAssetCategory>(['kb', 'file_type', 'mcp', 'admin', 'custom']);
const VALID_SOURCES = new Set<IconAssetSource>(['ai', 'upload', 'builtin_override']);

const STYLE_PROMPTS: Record<IconSvgStyle, string> = {
  'feishu-flat':
    '飞书 / 字节现代扁平双色图标风格：外层为 36x36 圆角 10px 浅色底板（如柔和浅蓝/浅绿/浅橙），内部用 2~3 个干净几何图形构成主体，层次分明、比例克制，避免复杂投影与杂乱细碎线条。',
  'apple-minimal':
    '苹果 macOS 原生极简图标风格：圆润优雅的几何轮廓、精致对称、大面积留白与柔和双层色彩叠加，适合在 16px~40px 清晰辨识。',
  'duotone-badge':
    '圆角徽章双色图标风格：36x36 圆角 10px 浅底徽章，中心主体使用主色实心与 35% 透明度辅助色叠加，轻盈且有设计感。',
  'line-clean':
    '极简现代线性图标风格：无底板，使用统一 1.8px 圆头圆角描边（stroke-linecap="round" stroke-linejoin="round"），线条干净克制，小尺寸下依然清晰。',
};

function normalizeCategory(raw: unknown, fallback: IconAssetCategory = 'custom'): IconAssetCategory {
  return typeof raw === 'string' && VALID_CATEGORIES.has(raw as IconAssetCategory)
    ? (raw as IconAssetCategory)
    : fallback;
}

function normalizeSlotKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^(?:kb|file|mcp|admin):[a-zA-Z0-9_-]{1,64}$/u.test(trimmed)) {
    throw new Error('系统槽位格式无效（示例：kb:book、file:pdf、mcp:notion、admin:overview）');
  }
  return trimmed;
}

export async function listWorkspaceIconAssets(workspaceId: string): Promise<IconAssetRecord[]> {
  return iconAssetRepository.listIconAssets(workspaceId);
}

export async function createWorkspaceIconAsset(
  workspaceId: string,
  input: CreateIconAssetRequest,
): Promise<IconAssetRecord> {
  const name = input.name?.trim();
  if (!name) throw new Error('图标名称不能为空');
  if (name.length > 60) throw new Error('图标名称不能超过 60 个字符');

  const category = normalizeCategory(input.category, 'custom');
  const slotKey = normalizeSlotKey(input.slotKey);
  const svgContent = sanitizeIconSvg(input.svgContent);
  const source: IconAssetSource =
    input.source && VALID_SOURCES.has(input.source)
      ? input.source
      : slotKey
        ? 'builtin_override'
        : 'upload';
  const now = new Date().toISOString();

  // 如果绑定了系统槽位，若该槽位已有覆盖记录则直接原地更新（保持唯一绑定）
  if (slotKey) {
    const existingBySlot = await iconAssetRepository.findIconAssetBySlot(workspaceId, slotKey);
    if (existingBySlot) {
      return iconAssetRepository.saveIconAsset({
        id: existingBySlot.id,
        workspaceId,
        name,
        category,
        slotKey,
        svgContent,
        prompt: input.prompt?.trim() || existingBySlot.prompt || null,
        modelUsed: input.modelUsed?.trim() || existingBySlot.modelUsed || null,
        source,
        createdAt: existingBySlot.createdAt,
        updatedAt: now,
      });
    }
  }

  return iconAssetRepository.saveIconAsset({
    id: `ico_${randomUUID().replace(/-/gu, '').slice(0, 16)}`,
    workspaceId,
    name,
    category,
    slotKey,
    svgContent,
    prompt: input.prompt?.trim() || null,
    modelUsed: input.modelUsed?.trim() || null,
    source,
    createdAt: now,
    updatedAt: now,
  });
}

export async function updateWorkspaceIconAsset(
  workspaceId: string,
  id: string,
  input: UpdateIconAssetRequest,
): Promise<IconAssetRecord> {
  const existing = await iconAssetRepository.findIconAsset(workspaceId, id);
  if (!existing) throw new Error('图标资源不存在');

  const nextName = input.name !== undefined ? input.name.trim() : existing.name;
  if (!nextName) throw new Error('图标名称不能为空');
  if (nextName.length > 60) throw new Error('图标名称不能超过 60 个字符');

  const nextCategory = input.category !== undefined ? normalizeCategory(input.category, existing.category) : existing.category;
  const nextSlotKey = input.slotKey !== undefined ? normalizeSlotKey(input.slotKey) : existing.slotKey ?? null;
  const nextSvg = input.svgContent !== undefined ? sanitizeIconSvg(input.svgContent) : existing.svgContent;

  // 若切换到新槽位，先清理旧占用
  if (nextSlotKey && nextSlotKey !== existing.slotKey) {
    const occupied = await iconAssetRepository.findIconAssetBySlot(workspaceId, nextSlotKey);
    if (occupied && occupied.id !== existing.id) {
      await iconAssetRepository.deleteIconAsset(workspaceId, occupied.id);
    }
  }

  return iconAssetRepository.saveIconAsset({
    id: existing.id,
    workspaceId,
    name: nextName,
    category: nextCategory,
    slotKey: nextSlotKey,
    svgContent: nextSvg,
    prompt: input.prompt !== undefined ? input.prompt?.trim() || null : existing.prompt ?? null,
    modelUsed: input.modelUsed !== undefined ? input.modelUsed?.trim() || null : existing.modelUsed ?? null,
    source: existing.source,
    createdAt: existing.createdAt,
    updatedAt: new Date().toISOString(),
  });
}

export async function deleteWorkspaceIconAsset(workspaceId: string, id: string): Promise<boolean> {
  return iconAssetRepository.deleteIconAsset(workspaceId, id);
}

export async function resetWorkspaceIconSlot(workspaceId: string, slotKey: string): Promise<boolean> {
  const normalized = normalizeSlotKey(slotKey);
  if (!normalized) throw new Error('槽位标识不能为空');
  return iconAssetRepository.deleteIconAssetBySlot(workspaceId, normalized);
}

function resolveTargetEndpoint(
  settings: Awaited<ReturnType<typeof settingsRepository.readGlobal>>,
  input: GenerateIconSvgRequest,
): ProviderEndpointConfig {
  let base: ProviderEndpointConfig | undefined;
  if (input.endpoint === 'chatFallback' && settings.chatFallback?.baseUrl?.trim()) {
    base = settings.chatFallback;
  } else if (input.endpoint === 'toolSelection' && settings.toolSelectionModel?.baseUrl?.trim()) {
    base = settings.toolSelectionModel;
  } else {
    base = settings.chat;
  }

  if (!base?.baseUrl?.trim()) {
    throw new Error('尚未配置对话模型端点，请先前往管理后台「模型服务」配置');
  }

  const chosenModel = input.model?.trim() || base.model?.trim();
  if (!chosenModel) {
    throw new Error('未指定用于生成 SVG 的模型，请先选择或配置对话模型');
  }

  return {
    ...base,
    model: chosenModel,
  };
}

/** 调用当前选定的大模型生成（或基于现有 SVG 多轮微调）干净安全的矢量图标。 */
export async function generateIconSvgWithAi(
  input: GenerateIconSvgRequest,
  signal?: AbortSignal,
): Promise<GenerateIconSvgResponse> {
  const prompt = input.prompt?.trim() ?? '';
  const refinement = input.refinement?.trim() ?? '';
  if (!prompt && !refinement) {
    throw new Error('请描述你想生成的图标内容');
  }

  const settings = await settingsRepository.readGlobal();
  const targetEndpoint = resolveTargetEndpoint(settings, input);
  const styleKey: IconSvgStyle =
    input.style && input.style in STYLE_PROMPTS ? input.style : 'feishu-flat';
  const colorHint = input.primaryColor?.trim()
    ? `优先采用主色 ${input.primaryColor.trim()} 及同色系柔和浅底/辅色搭配。`
    : '优先采用飞书/苹果体系克制高质感配色（如 #3370FF 蓝、#00A870 绿、#F59E0B 琥珀、#6366F1 靛蓝等，避免刺眼荧光渐变）。';

  const systemPrompt = [
    '你是顶级 C 端桌面产品的图标视觉设计师，擅长用极简精准的原生 SVG 代码绘制高质量应用图标。',
    '严格遵守以下输出规范：',
    '1. 仅输出一段完整的 <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36" fill="none">...</svg> 代码，不要输出任何解释文字、前后缀或 Markdown 以外的闲聊。',
    '2. 画布固定为 viewBox="0 0 36 36"，视觉主体居中且与四边保持协调留白，保证在 16px、24px、40px 下都清晰易辨。',
    '3. 仅允许使用基础矢量元素：<g>、<path>、<rect>、<circle>、<ellipse>、<line>、<polyline>、<polygon>、<defs>、<linearGradient>、<stop>、<clipPath>。',
    '4. 禁止使用 <text>、<image>、<foreignObject>、<script>、<style>、<filter>、外部 URL 或任何事件属性。',
    '5. 不要在 SVG 里写死像素宽高（只保留 viewBox）。',
    `6. 视觉风格要求：${STYLE_PROMPTS[styleKey]}`,
    `7. 配色要求：${colorHint}`,
  ].join('\n');

  const userMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: systemPrompt },
  ];

  if (input.previousSvg?.trim() && refinement) {
    userMessages.push(
      {
        role: 'user',
        content: `请为以下主题设计一个 36x36 SVG 图标：${prompt || '应用功能图标'}`,
      },
      {
        role: 'assistant',
        content: input.previousSvg.trim(),
      },
      {
        role: 'user',
        content: `请在上面这份 SVG 基础上按以下要求微调并输出完整的更新后 <svg>...</svg> 代码：${refinement}`,
      },
    );
  } else {
    userMessages.push({
      role: 'user',
      content: `请设计一个精致、辨识度高的 36x36 SVG 图标，主题是：${prompt}${refinement ? `；补充要求：${refinement}` : ''}`,
    });
  }

  const timeoutSignal = AbortSignal.timeout(180_000);
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

  let rawOutput = '';
  for await (const event of streamChatCompletion(targetEndpoint, userMessages, {
    enableThinking: false,
    signal: combinedSignal,
  })) {
    if (event.type === 'delta' && event.delta) {
      rawOutput += event.delta;
    }
  }

  const svgContent = sanitizeIconSvg(rawOutput);
  const titleMatch = /<title>([^<]{1,40})<\/title>/iu.exec(svgContent);
  const suggestedName =
    titleMatch?.[1]?.trim() ||
    (prompt.length <= 16 ? prompt : `${prompt.slice(0, 14)}图标`);

  return {
    svgContent,
    modelUsed: targetEndpoint.model,
    suggestedName,
  };
}
