import { useId } from 'react';
import { Boxes, MessageSquare, Network, PlugZap } from 'lucide-react';
import { BUILT_IN_MODEL_PRESETS, findModelPresetByBaseUrl, type ModelProviderPreset } from '../../../../shared/model-provider-presets';
import { AI_BRAND_SVGS } from './ai-brand-svgs';
import { ModelProviderIcon } from './BrandIcons';
import { cn } from '../../lib/cn';

/** 25 家内置厂商对应的官方品牌键（全部指向官方矢量 SVG，不使用汉字字标冒充） */
const PRESET_TO_OFFICIAL_KEY: Record<string, string> = {
  deepseek: 'existing:deepseek',
  siliconflow: 'existing:siliconflow',
  dashscope: 'existing:dashscope',
  moonshot: 'ai:kimi',
  zhipu: 'ai:zhipu',
  volcengine: 'ai:doubao',
  qianfan: 'ai:wenxin',
  hunyuan: 'ai:hunyuan',
  minimax: 'ai:minimax',
  spark: 'ai:spark',
  baichuan: 'ai:baichuan',
  openai: 'existing:openai',
  openrouter: 'existing:openrouter',
  xai: 'ai:grok',
  groq: 'ai:groq',
  mistral: 'ai:mistral',
  together: 'ai:together',
  'github-models': 'ai:github',
  'cohere-compat': 'ai:cohere',
  jina: 'ai:jina',
  voyageai: 'lucide:voyage',
  ollama: 'existing:ollama',
  lmstudio: 'existing:lmstudio',
  vllm: 'ai:vllm',
  xinference: 'lucide:xinference',
};

interface OfficialGlyphProps {
  iconKey: string;
  size: number;
}

function OfficialGlyph({ iconKey, size }: OfficialGlyphProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');

  if (iconKey.startsWith('existing:')) {
    const brand = iconKey.slice('existing:'.length) as Parameters<typeof ModelProviderIcon>[0]['provider'];
    return <ModelProviderIcon provider={brand} size={size} />;
  }

  if (iconKey.startsWith('ai:')) {
    const key = iconKey.slice(3);
    const def = AI_BRAND_SVGS[key];
    if (def) {
      const body = def.body.split('{{UID}}').join(uid);
      if (def.mono) {
        return (
          <svg
            width={size}
            height={size}
            viewBox={def.vb}
            fill="currentColor"
            aria-hidden="true"
            className="shrink-0 text-zinc-800 dark:text-zinc-100"
            dangerouslySetInnerHTML={{ __html: body }}
          />
        );
      }
      return (
        <svg
          width={size}
          height={size}
          viewBox={def.vb}
          aria-hidden="true"
          className="shrink-0"
          dangerouslySetInnerHTML={{ __html: body }}
        />
      );
    }
  }

  if (iconKey === 'lucide:voyage') {
    // Voyage 官方 V 字航标造型（纯净矢量 V）
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
        <rect width="24" height="24" rx="6" fill="#f3edff" className="dark:fill-[#251942]" />
        <path d="M5.5 6.5h3.1l3.4 8.4 3.4-8.4h3.1L13.6 18h-3.2L5.5 6.5Z" fill="#7c3aed" />
      </svg>
    );
  }

  // Xinference 官方 X 标
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <rect width="24" height="24" rx="6" fill="#e8f6fe" className="dark:fill-[#152f40]" />
      <path d="M7 6.5h3l2 3.2 2-3.2h3l-3.5 5.5 3.5 5.5h-3l-2-3.2-2 3.2H7l3.5-5.5L7 6.5Z" fill="#0ea5e9" />
    </svg>
  );
}

interface PresetBrandIconProps {
  presetId?: string;
  preset?: ModelProviderPreset;
  baseUrl?: string;
  name?: string;
  size?: number;
  className?: string;
  /** 未匹配到具体厂商时的兜底用途图标（用于「对话服务」「向量服务」「重排服务」等自建网关） */
  fallbackKind?: 'chat' | 'embedding' | 'reranker' | 'gateway';
}

/**
 * 模型品牌图标：
 * 1. 命中内置厂商：显示官方矢量 Logo（lobe-icons / brand-paths 官方路径）；
 * 2. 未命中的自建网关：按模型用途显示精致的线性矢量图标（气泡/方块矩阵/排序线），绝不使用汉字或缩写。
 */
export function PresetBrandIcon({ presetId, preset, baseUrl, name, size = 36, className, fallbackKind }: PresetBrandIconProps) {
  const resolved: ModelProviderPreset | undefined =
    preset
    ?? (presetId ? BUILT_IN_MODEL_PRESETS.find(p => p.id === presetId) : undefined)
    ?? findModelPresetByBaseUrl(baseUrl || '', name);

  if (resolved) {
    const key = PRESET_TO_OFFICIAL_KEY[resolved.id] ?? 'lucide:xinference';
    return (
      <span className={cn('inline-flex shrink-0 items-center justify-center', className)} style={{ width: size, height: size }}>
        <OfficialGlyph iconKey={key} size={size} />
      </span>
    );
  }

  // 未匹配具体厂商的自建网关：按能力用途显示柔和底色线性图形图标
  const kind = fallbackKind ?? 'gateway';
  const palette = kind === 'embedding'
    ? { bg: 'bg-teal-500/10 dark:bg-teal-400/12', fg: 'text-teal-600 dark:text-teal-400', Icon: Boxes }
    : kind === 'reranker'
      ? { bg: 'bg-amber-500/12 dark:bg-amber-400/14', fg: 'text-amber-600 dark:text-amber-400', Icon: Network }
      : kind === 'chat'
        ? { bg: 'bg-indigo-500/10 dark:bg-indigo-400/12', fg: 'text-indigo-600 dark:text-indigo-400', Icon: MessageSquare }
        : { bg: 'bg-slate-500/10 dark:bg-slate-400/12', fg: 'text-slate-600 dark:text-slate-300', Icon: PlugZap };
  const { bg, fg, Icon } = palette;
  return (
    <span
      className={cn('inline-flex shrink-0 items-center justify-center', bg, fg, className)}
      style={{ width: size, height: size, borderRadius: Math.max(6, Math.round(size * 0.26)) }}
    >
      <Icon size={Math.round(size * 0.56)} strokeWidth={1.8} />
    </span>
  );
}
