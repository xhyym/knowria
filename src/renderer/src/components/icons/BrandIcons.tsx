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

/** OpenAPI / MCP 协议节点图标（多彩紫蓝节点） */
export function McpApiIcon({ size = 34, className }: BrandIconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true" className={cn('shrink-0', className)}>
      <rect width="36" height="36" rx="9" fill="#EEF2FF" className="dark:fill-[#1D2142]" />
      <path
        d="M14.3 16.9L21.7 13.1M14.3 19.1L21.7 22.9"
        stroke="#818CF8"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <circle cx="11.8" cy="18" r="3.4" fill="#4F46E5" />
      <circle cx="24.2" cy="12" r="3.1" fill="#7C3AED" />
      <circle cx="24.2" cy="24" r="3.1" fill="#06B6D4" />
      <circle cx="11.8" cy="18" r="1.2" fill="#FFFFFF" />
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

/** 模型厂商精致矢量图标 */
export function ModelProviderIcon({
  provider,
  size = 20,
  className,
}: {
  provider: ModelProviderBrandId;
  size?: number;
  className?: string;
}) {
  const palette: Record<ModelProviderBrandId, { bg: string; fg: string; accent: string }> = {
    openai: { bg: '#ECFDF5', fg: '#059669', accent: '#10B981' },
    deepseek: { bg: '#EFF6FF', fg: '#2563EB', accent: '#60A5FA' },
    dashscope: { bg: '#EEF2FF', fg: '#4F46E5', accent: '#818CF8' },
    siliconflow: { bg: '#F5F3FF', fg: '#7C3AED', accent: '#A78BFA' },
    openrouter: { bg: '#F0F9FF', fg: '#0284C7', accent: '#38BDF8' },
    ollama: { bg: '#FFF7ED', fg: '#EA580C', accent: '#FB923C' },
    'lm-studio': { bg: '#FDF2F8', fg: '#DB2777', accent: '#F472B6' },
    custom: { bg: '#F4F4F5', fg: '#52525B', accent: '#A1A1AA' },
  };
  const item = palette[provider] ?? palette.custom;

  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" className={cn('shrink-0', className)}>
      <rect width="24" height="24" rx="6" fill={item.bg} />
      {provider === 'openai' && (
        <>
          <circle cx="12" cy="12" r="5.5" stroke={item.fg} strokeWidth="1.8" />
          <path d="M12 6.5V17.5M7.2 9.2L16.8 14.8M16.8 9.2L7.2 14.8" stroke={item.fg} strokeWidth="1.4" strokeLinecap="round" />
          <circle cx="12" cy="12" r="2" fill={item.bg} stroke={item.fg} strokeWidth="1.4" />
        </>
      )}
      {provider === 'deepseek' && (
        <>
          <path d="M6.5 14.5C7.8 10 11.5 8 15.8 9C17.4 9.4 18.2 10.7 17.6 12.2C16.8 14.2 14.5 16 11 16.2C8.8 16.3 7.2 15.6 6.5 14.5Z" fill={item.fg} />
          <circle cx="14.2" cy="11.5" r="1.1" fill="#FFFFFF" />
          <path d="M6 16.8C8.5 18 13.5 18.2 17.5 16.2" stroke={item.accent} strokeWidth="1.5" strokeLinecap="round" />
        </>
      )}
      {provider === 'dashscope' && (
        <>
          <path d="M12 5.5L17.5 9V15L12 18.5L6.5 15V9L12 5.5Z" fill={item.fg} fillOpacity="0.18" stroke={item.fg} strokeWidth="1.6" strokeLinejoin="round" />
          <circle cx="12" cy="12" r="2.3" fill={item.fg} />
        </>
      )}
      {provider === 'siliconflow' && (
        <>
          <path d="M12 5.5L18 12L12 18.5L6 12L12 5.5Z" fill={item.fg} />
          <path d="M12 8.5L15 12L12 15.5L9 12L12 8.5Z" fill={item.accent} />
        </>
      )}
      {provider === 'openrouter' && (
        <>
          <path d="M7.5 12H15.5M15.5 12L12.5 8.5M15.5 12L12.5 15.5" stroke={item.fg} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="17.5" cy="8.5" r="1.7" fill={item.accent} />
          <circle cx="17.5" cy="15.5" r="1.7" fill={item.fg} />
        </>
      )}
      {provider === 'ollama' && (
        <>
          <rect x="7.5" y="7.5" width="9" height="10" rx="4.2" fill={item.fg} />
          <circle cx="10.2" cy="12" r="1" fill="#FFFFFF" />
          <circle cx="13.8" cy="12" r="1" fill="#FFFFFF" />
          <path d="M9.5 7.8V5.5M14.5 7.8V5.5" stroke={item.fg} strokeWidth="1.8" strokeLinecap="round" />
        </>
      )}
      {provider === 'lm-studio' && (
        <>
          <rect x="6" y="7" width="12" height="10" rx="2.5" fill={item.fg} />
          <path d="M9 11L11 12.5L9 14" stroke="#FFFFFF" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M12.5 14H15" stroke={item.accent} strokeWidth="1.6" strokeLinecap="round" />
        </>
      )}
      {provider === 'custom' && (
        <>
          <circle cx="12" cy="12" r="4.5" stroke={item.fg} strokeWidth="1.7" />
          <circle cx="12" cy="12" r="1.7" fill={item.fg} />
        </>
      )}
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

/** 对象存储厂商矢量图标 */
export function StorageProviderIcon({
  provider,
  size = 28,
  className,
}: {
  provider: StorageProviderBrandId;
  size?: number;
  className?: string;
}) {
  const palette: Record<StorageProviderBrandId, { bg: string; accent: string; soft: string; badge: string }> = {
    local: { bg: '#ECFEFF', accent: '#0891B2', soft: '#A5F3FC', badge: '本地' },
    aws: { bg: '#FFF7ED', accent: '#EA580C', soft: '#FDBA74', badge: 'S3' },
    'cloudflare-r2': { bg: '#FFF7ED', accent: '#F97316', soft: '#FED7AA', badge: 'R2' },
    minio: { bg: '#FEF2F2', accent: '#DC2626', soft: '#FCA5A5', badge: 'MN' },
    'tencent-cos': { bg: '#EFF6FF', accent: '#2563EB', soft: '#93C5FD', badge: 'COS' },
    'aliyun-oss': { bg: '#FFF7ED', accent: '#EA580C', soft: '#FDBA74', badge: 'OSS' },
    'volcengine-tos': { bg: '#EEF2FF', accent: '#4F46E5', soft: '#A5B4FC', badge: 'TOS' },
    custom: { bg: '#F0F9FF', accent: '#0284C7', soft: '#7DD3FC', badge: 'S3' },
  };
  const item = palette[provider] ?? palette.custom;

  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true" className={cn('shrink-0', className)}>
      <rect width="32" height="32" rx="8.5" fill={item.bg} className="dark:opacity-90" />
      {provider === 'local' ? (
        <>
          <rect x="7" y="9" width="18" height="6.2" rx="2.2" fill={item.accent} />
          <rect x="7" y="17.2" width="18" height="6.2" rx="2.2" fill={item.soft} />
          <circle cx="21.5" cy="12.1" r="1.2" fill="#FFFFFF" />
          <circle cx="21.5" cy="20.3" r="1.2" fill={item.accent} />
        </>
      ) : (
        <>
          <path
            d="M11.2 21.8H21.2C23.5 21.8 25.2 20.1 25.2 17.9C25.2 15.9 23.7 14.3 21.8 14.1C21.2 11.4 18.8 9.4 15.9 9.4C12.7 9.4 10.1 11.8 9.9 14.9C8.1 15.3 6.8 16.9 6.8 18.7C6.8 20.5 8.5 21.8 11.2 21.8Z"
            fill={item.soft}
          />
          <rect x="10" y="14.5" width="12" height="8.5" rx="2.5" fill={item.accent} />
          <text
            x="16"
            y="20.3"
            textAnchor="middle"
            fill="#FFFFFF"
            fontSize={item.badge.length >= 3 ? '5.6' : '6.6'}
            fontWeight="700"
            fontFamily="ui-sans-serif, -apple-system, BlinkMacSystemFont, sans-serif"
          >
            {item.badge}
          </text>
        </>
      )}
    </svg>
  );
}
