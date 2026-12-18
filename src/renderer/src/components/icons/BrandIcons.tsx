import { cn } from '../../lib/cn';

interface BrandIconProps {
  size?: number;
  className?: string;
}

/** 企业微信品牌标（双气泡沟通轮廓） */
export function WeComIcon({ size = 34, className }: BrandIconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true" className={cn('shrink-0', className)}>
      <rect width="36" height="36" rx="9" fill="#EBF5FF" className="dark:fill-[#172536]" />
      {/* 蓝气泡 */}
      <path
        d="M15.8 9.5C11.1 9.5 7.4 12.6 7.4 16.5C7.4 18.7 8.6 20.6 10.5 21.9L9.8 24.4L12.7 23.1C13.7 23.4 14.7 23.5 15.8 23.5C20.5 23.5 24.2 20.4 24.2 16.5C24.2 12.6 20.5 9.5 15.8 9.5Z"
        fill="#2782D7"
      />
      <circle cx="13.2" cy="15.7" r="1.2" fill="#FFFFFF" />
      <circle cx="18.2" cy="15.7" r="1.2" fill="#FFFFFF" />
      {/* 绿气泡 */}
      <path
        d="M22.2 15.8C18.5 15.8 15.5 18.2 15.5 21.2C15.5 24.2 18.5 26.6 22.2 26.6C23.1 26.6 23.9 26.4 24.7 26.2L26.9 27.2L26.4 25.3C27.9 24.3 28.9 22.8 28.9 21.2C28.9 18.2 25.9 15.8 22.2 15.8Z"
        fill="#07C160"
      />
      <circle cx="20.4" cy="20.7" r="1" fill="#FFFFFF" />
      <circle cx="24" cy="20.7" r="1" fill="#FFFFFF" />
    </svg>
  );
}

/** 飞书品牌标（青蓝折翼飞鸟） */
export function FeishuIcon({ size = 34, className }: BrandIconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true" className={cn('shrink-0', className)}>
      <rect width="36" height="36" rx="9" fill="#E8F7F9" className="dark:fill-[#13292E]" />
      <path
        d="M11 10.2L24.8 15.6C25.9 16 26.2 17.4 25.3 18.2L19.4 23.8L11 10.2Z"
        fill="#00D6B9"
      />
      <path
        d="M11 10.2L17.2 20.6L11.8 25.6C11.1 26.2 10 25.7 10 24.7V11.3C10 10.4 10.6 10 11 10.2Z"
        fill="#3370FF"
      />
      <path
        d="M17.2 20.6L26 20.1C26.8 20.1 27.2 21 26.6 21.6L21.1 26.4C20.2 27.1 19 27.2 18 26.7L12.1 24.2L17.2 20.6Z"
        fill="#1456F0"
      />
    </svg>
  );
}

/** 钉钉品牌标（蓝底闪电飞翼） */
export function DingTalkIcon({ size = 34, className }: BrandIconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true" className={cn('shrink-0', className)}>
      <rect width="36" height="36" rx="9" fill="#EAF3FF" className="dark:fill-[#132338]" />
      <circle cx="18" cy="18" r="10.5" fill="#0089FF" />
      <path
        d="M12.2 14.3C14.7 15.3 18.2 16 21.8 16.3C22.9 16.4 23.7 17.5 23.3 18.6L22.5 20.6H19.6L21.2 24.5L14.5 19.8L16.3 18.9C13.7 18.1 12.1 16.5 12.2 14.3Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}

/** OpenAPI / MCP 协议节点图标 */
export function McpApiIcon({ size = 34, className }: BrandIconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true" className={cn('shrink-0', className)}>
      <rect width="36" height="36" rx="9" fill="#F4F4F5" className="dark:fill-zinc-800" />
      <circle cx="12" cy="18" r="2.7" stroke="#18181B" strokeWidth="1.7" className="dark:stroke-zinc-100" />
      <circle cx="24" cy="12" r="2.7" stroke="#18181B" strokeWidth="1.7" className="dark:stroke-zinc-100" />
      <circle cx="24" cy="24" r="2.7" stroke="#18181B" strokeWidth="1.7" className="dark:stroke-zinc-100" />
      <path
        d="M14.4 16.8L21.5 13.2M14.4 19.2L21.5 22.8"
        stroke="#52525B"
        strokeWidth="1.7"
        strokeLinecap="round"
        className="dark:stroke-zinc-400"
      />
    </svg>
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

/** 模型厂商精致小标 */
export function ModelProviderIcon({
  provider,
  size = 20,
  className,
}: {
  provider: ModelProviderBrandId;
  size?: number;
  className?: string;
}) {
  const palette: Record<ModelProviderBrandId, { bg: string; fg: string; text: string }> = {
    openai: { bg: '#18181B', fg: '#FFFFFF', text: 'OA' },
    deepseek: { bg: '#2563EB', fg: '#FFFFFF', text: 'DS' },
    dashscope: { bg: '#6366F1', fg: '#FFFFFF', text: '百' },
    siliconflow: { bg: '#7C3AED', fg: '#FFFFFF', text: 'SF' },
    openrouter: { bg: '#0F172A', fg: '#FFFFFF', text: 'OR' },
    ollama: { bg: '#27272A', fg: '#FFFFFF', text: 'OL' },
    'lm-studio': { bg: '#4338CA', fg: '#FFFFFF', text: 'LM' },
    custom: { bg: '#52525B', fg: '#FFFFFF', text: 'AI' },
  };
  const item = palette[provider] ?? palette.custom;

  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" className={cn('shrink-0', className)}>
      <rect width="24" height="24" rx="6" fill={item.bg} />
      <text
        x="12"
        y="15.4"
        textAnchor="middle"
        fill={item.fg}
        fontSize={item.text === '百' ? '10.5' : '9.2'}
        fontWeight="700"
        fontFamily="ui-sans-serif, -apple-system, BlinkMacSystemFont, sans-serif"
      >
        {item.text}
      </text>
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

/** 对象存储厂商图标 */
export function StorageProviderIcon({
  provider,
  size = 28,
  className,
}: {
  provider: StorageProviderBrandId;
  size?: number;
  className?: string;
}) {
  const palette: Record<StorageProviderBrandId, { bg: string; darkBg: string; accent: string; text: string }> = {
    local: { bg: '#F4F4F5', darkBg: '#27272A', accent: '#3F3F46', text: 'FS' },
    aws: { bg: '#FFF7ED', darkBg: '#2B1F14', accent: '#EA580C', text: 'S3' },
    'cloudflare-r2': { bg: '#FFF7ED', darkBg: '#2C1D12', accent: '#F97316', text: 'R2' },
    minio: { bg: '#FEF2F2', darkBg: '#2D1719', accent: '#DC2626', text: 'MN' },
    'tencent-cos': { bg: '#EFF6FF', darkBg: '#162436', accent: '#2563EB', text: 'COS' },
    'aliyun-oss': { bg: '#FFF7ED', darkBg: '#2B1E14', accent: '#EA580C', text: 'OSS' },
    'volcengine-tos': { bg: '#EEF2FF', darkBg: '#1B1F36', accent: '#4F46E5', text: 'TOS' },
    custom: { bg: '#F4F4F5', darkBg: '#27272A', accent: '#52525B', text: 'S3' },
  };
  const item = palette[provider] ?? palette.custom;

  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true" className={cn('shrink-0', className)}>
      <rect width="32" height="32" rx="8" fill={item.bg} className="dark:opacity-90" />
      <rect x="4" y="4" width="24" height="24" rx="6" fill={item.accent} fillOpacity="0.12" />
      <text
        x="16"
        y="19.5"
        textAnchor="middle"
        fill={item.accent}
        fontSize={item.text.length >= 3 ? '8.5' : '10'}
        fontWeight="700"
        fontFamily="ui-sans-serif, -apple-system, BlinkMacSystemFont, sans-serif"
      >
        {item.text}
      </text>
    </svg>
  );
}
