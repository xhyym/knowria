import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';
import { BRAND_GLYPHS, WECOM_GEOMETRY, type BrandGlyphPath } from './brand-paths';

interface BrandIconProps {
  size?: number;
  className?: string;
}

function GlyphPaths({ paths }: { paths: readonly BrandGlyphPath[] }) {
  return (
    <>
      {paths.map((p, i) => (
        <path key={i} d={p.d} fill={p.fill} fillOpacity={p.opacity} />
      ))}
    </>
  );
}

/** 把任意 viewBox 的品牌矢量按等比缩放并精确居中到 (cx, cy) 位置的最大边长内。 */
export function fitBrandTransform(vb: string, maxSize: number, cx = 18, cy = 18): string {
  const parts = vb.split(/[\s,]+/).map(Number);
  const minX = parts[0] ?? 0;
  const minY = parts[1] ?? 0;
  const w = parts[2] || 24;
  const h = parts[3] || 24;
  const scale = maxSize / Math.max(w, h);
  const tx = cx - (minX + w / 2) * scale;
  const ty = cy - (minY + h / 2) * scale;
  return `translate(${tx.toFixed(3)} ${ty.toFixed(3)}) scale(${scale.toFixed(5)})`;
}

function TintedBadge({
  size,
  className,
  bg,
  darkBg,
  border,
  children,
  radius = 9.5,
}: BrandIconProps & {
  bg: string;
  darkBg: string;
  border?: string;
  children: ReactNode;
  radius?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      className={cn('shrink-0', className)}
    >
      <rect width="36" height="36" rx={radius} fill={bg} stroke={border} strokeWidth={border ? 1 : 0} className="dark:hidden" />
      <rect width="36" height="36" rx={radius} fill={darkBg} stroke={border} strokeWidth={border ? 1 : 0} className="hidden dark:block" />
      {children}
    </svg>
  );
}

/** 企业微信品牌标（官方造型：蓝色开口对话气泡 + 左下气泡尾巴 + 绿/黄/蓝/橙四色圆点） */
export function WeComIcon({ size = 34, className }: BrandIconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true" className={cn('shrink-0', className)}>
      <path
        d={WECOM_GEOMETRY.arcD}
        stroke="#0082EF"
        strokeWidth={WECOM_GEOMETRY.strokeWidth}
        strokeLinecap="round"
      />
      <path d={WECOM_GEOMETRY.tailD} fill="#0082EF" stroke="#0082EF" strokeWidth="0.6" strokeLinejoin="round" />
      {WECOM_GEOMETRY.dots.map((dot, i) => (
        <circle key={i} cx={dot.cx} cy={dot.cy} r={dot.r} fill={dot.fill} />
      ))}
    </svg>
  );
}

/** 飞书品牌标（官方青绿、飞书蓝、深蓝三色飞鸟矢量路径） */
export function FeishuIcon({ size = 34, className }: BrandIconProps) {
  const lark = BRAND_GLYPHS.lark;
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true" className={cn('shrink-0', className)}>
      <g transform={fitBrandTransform(lark.vb, 25)}>
        <GlyphPaths paths={lark.paths} />
      </g>
    </svg>
  );
}

/** 钉钉品牌标（官方蓝圆底 + 白色海鸥振翅矢量轮廓） */
export function DingTalkIcon({ size = 34, className }: BrandIconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true" className={cn('shrink-0', className)}>
      <circle cx="18" cy="18" r="14.5" fill="#1C8BFF" />
      {BRAND_GLYPHS.dingtalkWing.paths.map((p, i) => (
        <path key={i} d={p.d} fill={p.fill} />
      ))}
    </svg>
  );
}

/** MCP 协议官方节点编织结图标 */
export function McpApiIcon({ size = 34, className }: BrandIconProps) {
  return (
    <TintedBadge size={size} className={className} bg="#EEF0FF" darkBg="#23233F">
      <g transform={fitBrandTransform(BRAND_GLYPHS.mcp.vb, 21)}>
        <path d={BRAND_GLYPHS.mcp.paths[0]?.d} fill="#4338CA" />
      </g>
    </TintedBadge>
  );
}

export type ModelProviderBrandId =
  | 'openai'
  | 'deepseek'
  | 'dashscope'
  | 'siliconflow'
  | 'openrouter'
  | 'ollama'
  | 'lm-studio'
  | 'custom';

/** 模型厂商官方矢量图标（OpenAI 花结、DeepSeek 鲸鱼、通义千问、硅基流动、OpenRouter、Ollama 羊驼、LM Studio 横条） */
export function ModelProviderIcon({
  provider,
  size = 20,
  className,
}: {
  provider: ModelProviderBrandId;
  size?: number;
  className?: string;
}) {
  const inner = () => {
    switch (provider) {
      case 'openai':
        return (
          <>
            <rect width="24" height="24" rx="6" fill="#E6F7F2" className="dark:fill-[#12312B]" />
            <g transform="translate(3.5 3.5) scale(0.7083)">
              <path d={BRAND_GLYPHS.openai.paths[0]?.d} fill="#0D8A6A" className="dark:fill-[#2DD4A8]" />
            </g>
          </>
        );
      case 'deepseek':
        return (
          <>
            <rect width="24" height="24" rx="6" fill="#EDF1FF" className="dark:fill-[#1A264C]" />
            <g transform={fitBrandTransform(BRAND_GLYPHS.deepseek.vb, 17, 12, 12)}>
              <path d={BRAND_GLYPHS.deepseek.paths[0]?.d} fill="#4D6BFE" />
            </g>
          </>
        );
      case 'dashscope':
        return (
          <>
            <rect width="24" height="24" rx="6" fill="#F0EEFF" className="dark:fill-[#231F47]" />
            <g transform="translate(3.5 3.5) scale(0.7083)">
              <path d={BRAND_GLYPHS.qwen.paths[0]?.d} fill="#615CED" />
            </g>
          </>
        );
      case 'siliconflow':
        return (
          <>
            <rect width="24" height="24" rx="6" fill="#F4EEFF" className="dark:fill-[#281B4A]" />
            <g transform="translate(3.5 3.5) scale(0.7083)">
              <path d={BRAND_GLYPHS.siliconflow.paths[0]?.d} fill="#6E29F6" />
            </g>
          </>
        );
      case 'openrouter':
        return (
          <>
            <rect width="24" height="24" rx="6" fill="#EEF2FF" className="dark:fill-[#1E2548]" />
            <g transform="translate(3.5 3.5) scale(0.7083)">
              <path d={BRAND_GLYPHS.openrouter.paths[0]?.d} fill="#4F46E5" />
            </g>
          </>
        );
      case 'ollama':
        return (
          <>
            <rect width="24" height="24" rx="6" fill="#F3F4F6" className="dark:fill-[#2B2F38]" />
            <g transform="translate(3.5 3.5) scale(0.7083)">
              <path d={BRAND_GLYPHS.ollama.paths[0]?.d} fill="#1F2329" className="dark:fill-[#F2F3F5]" />
            </g>
          </>
        );
      case 'lm-studio':
        return (
          <>
            <rect width="24" height="24" rx="6" fill="#F4F4F5" className="dark:fill-[#2B2F38]" />
            <g transform="translate(3.5 3.5) scale(0.7083)" fill="#1F2329" className="dark:fill-[#F2F3F5]">
              {BRAND_GLYPHS.lmstudio.paths.map((p, i) => (
                <path key={i} d={p.d} fillOpacity={p.opacity} />
              ))}
            </g>
          </>
        );
      case 'custom':
      default:
        return (
          <>
            <rect width="24" height="24" rx="6" fill="#F4F4F5" className="dark:fill-[#2B2F38]" />
            <path
              d="M7 8.5h10M7 15.5h10"
              stroke="#52525B"
              strokeWidth="1.7"
              strokeLinecap="round"
              className="dark:stroke-[#D4D4D8]"
            />
            <circle cx="10" cy="8.5" r="2" fill="#52525B" stroke="#FFFFFF" strokeWidth="1.1" className="dark:fill-[#D4D4D8] dark:stroke-[#2B2F38]" />
            <circle cx="14" cy="15.5" r="2" fill="#52525B" stroke="#FFFFFF" strokeWidth="1.1" className="dark:fill-[#D4D4D8] dark:stroke-[#2B2F38]" />
          </>
        );
    }
  };

  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" className={cn('shrink-0', className)}>
      {inner()}
    </svg>
  );
}

export type StorageProviderBrandId =
  | 'local'
  | 'aws'
  | 'cloudflare-r2'
  | 'minio'
  | 'tencent-cos'
  | 'aliyun-oss'
  | 'volcengine-tos'
  | 'custom';

/** 对象存储厂商矢量图标（去掉糊成一团的小号文字徽章，改用厂商品牌图形） */
export function StorageProviderIcon({
  provider,
  size = 28,
  className,
}: {
  provider: StorageProviderBrandId;
  size?: number;
  className?: string;
}) {
  const inner = () => {
    switch (provider) {
      case 'local':
        return (
          <>
            <rect width="32" height="32" rx="8.5" fill="#ECFEFF" className="dark:fill-[#122B32]" />
            <rect x="7" y="8" width="18" height="7" rx="2.4" fill="#0891B2" />
            <rect x="7" y="17" width="18" height="7" rx="2.4" fill="#22B8CF" fillOpacity="0.45" stroke="#0891B2" strokeWidth="1.2" />
            <circle cx="21.5" cy="11.5" r="1.2" fill="#FFFFFF" />
            <circle cx="21.5" cy="20.5" r="1.2" fill="#0891B2" />
            <path d="M10.5 11.5h6M10.5 20.5h6" stroke="#0891B2" strokeWidth="1.4" strokeLinecap="round" />
          </>
        );
      case 'aws':
        return (
          <>
            <rect width="32" height="32" rx="8.5" fill="#FFF4E5" className="dark:fill-[#2F2415]" />
            {/* AWS 风格云朵 + 橙色微笑箭头 */}
            <path
              d="M9.2 19.2c-1.7 0-3-1.3-3-3 0-1.5 1.1-2.7 2.5-2.9.5-2.5 2.6-4.4 5.2-4.4 2.2 0 4 1.3 4.7 3.2.5-.2 1-.3 1.6-.3 2.1 0 3.8 1.6 3.8 3.7 0 2.1-1.6 3.7-3.8 3.7H9.2Z"
              fill="#FF9900"
              fillOpacity="0.22"
              stroke="#EA8A00"
              strokeWidth="1.4"
            />
            <path d="M6.5 22.6C9.5 24.6 14.8 25.2 20.5 22.2" stroke="#FF9900" strokeWidth="1.9" strokeLinecap="round" />
            <path d="M19.2 20.8L21.4 21.8L19.9 23.8" stroke="#FF9900" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
          </>
        );
      case 'cloudflare-r2':
        return (
          <>
            <rect width="32" height="32" rx="8.5" fill="#FFF4E8" className="dark:fill-[#2F2316]" />
            <g transform="translate(5 5) scale(0.9167)">
              {BRAND_GLYPHS.cloudflare.paths.map((p, i) => (
                <path key={i} d={p.d} fill="#F6821F" />
              ))}
            </g>
          </>
        );
      case 'minio':
        return (
          <>
            <rect width="32" height="32" rx="8.5" fill="#FEF2F2" className="dark:fill-[#331D1E]" />
            <g transform="translate(6 6) scale(0.8333)">
              <path d={BRAND_GLYPHS.minio.paths[0]?.d} fill="#C72C41" />
            </g>
          </>
        );
      case 'tencent-cos':
        return (
          <>
            <rect width="32" height="32" rx="8.5" fill="#EBF4FF" className="dark:fill-[#152842]" />
            {/* 腾讯云风格几何云块组合 */}
            <path d="M8 12.5L13.5 8.5H21.5L17 12.5H8Z" fill="#38BDF8" />
            <path d="M8 12.5H17L13.5 16.5H8V12.5Z" fill="#0082EF" />
            <path d="M17 12.5L22.5 8.5V16.5L17 20.5V12.5Z" fill="#006EFF" fillOpacity="0.85" />
            <path d="M8 16.5H13.5L17 20.5H11.5C9.5 20.5 8 19 8 17.5V16.5Z" fill="#00B4D8" />
            <path d="M13.5 20.5L17 16.5H23.5V20.5C23.5 21.1 23 21.5 22.4 21.5H13.5Z" fill="#0052D9" />
          </>
        );
      case 'aliyun-oss':
        return (
          <>
            <rect width="32" height="32" rx="8.5" fill="#FFF3EB" className="dark:fill-[#312216]" />
            <g transform="translate(5 7) scale(0.9167)">
              <path d={BRAND_GLYPHS.alibabacloud.paths[0]?.d} fill="#FF6A00" />
            </g>
          </>
        );
      case 'volcengine-tos':
        return (
          <>
            <rect width="32" height="32" rx="8.5" fill="#EEF4FF" className="dark:fill-[#182642]" />
            {/* 火山引擎风格蓝青像素块组合 */}
            <rect x="7" y="7.5" width="9.5" height="9.5" rx="2.2" fill="#1664FF" />
            <rect x="18" y="7.5" width="7" height="7" rx="2" fill="#38A0FF" />
            <rect x="7" y="18.5" width="7" height="6" rx="1.8" fill="#00C8B8" />
            <rect x="15.8" y="16" width="9.2" height="8.5" rx="2.2" fill="#1664FF" fillOpacity="0.78" />
          </>
        );
      case 'custom':
      default:
        return (
          <>
            <rect width="32" height="32" rx="8.5" fill="#F4F4F5" className="dark:fill-[#2B2F38]" />
            <path
              d="M10 20h12c2.2 0 3.8-1.5 3.8-3.4 0-1.6-1.1-2.9-2.6-3.1-.6-2.4-2.6-4.1-5.1-4.1-2.9 0-5.2 2.1-5.5 5-1.6.3-2.6 1.5-2.6 2.8 0 1.6 1.2 2.8 3 2.8Z"
              stroke="#52525B"
              strokeWidth="1.6"
              className="dark:stroke-[#D4D4D8]"
            />
          </>
        );
    }
  };

  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true" className={cn('shrink-0', className)}>
      {inner()}
    </svg>
  );
}
