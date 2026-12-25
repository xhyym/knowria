import type { ReactNode } from 'react';
import { CustomSvgMarkup, useIconSlotOverride } from '../../lib/icon-registry';
import { fitBrandTransform, WeComIcon } from './BrandIcons';
import { BRAND_GLYPHS } from './brand-paths';

export type ConnectorBrandId =
  | 'feishu'
  | 'dingtalk'
  | 'wecom'
  | 'notion'
  | 'linear'
  | 'slack'
  | 'atlassian'
  | 'stripe'
  | 'alipay'
  | 'alphavantage'
  | 'financemcp'
  | 'xero'
  | 'tianyancha'
  | 'qichacha'
  | 'courtlistener'
  | 'openlaw'
  | 'arxiv'
  | 'pubmed'
  | 'zotero'
  | 'context7'
  | 'github'
  | 'supabase'
  | 'sentry'
  | 'figma'
  | 'vercel'
  | 'amap'
  | 'tavily'
  | 'exa'
  | 'firecrawl'
  | 'brave'
  | 'fetch'
  | 'playwright'
  | 'google-workspace'
  | 'obsidian'
  | 'apple-notes'
  | 'filesystem'
  | 'postgres'
  | 'sqlite';

interface ConnectorBrandIconProps {
  brand: ConnectorBrandId;
  size?: number;
  className?: string;
}

/** 渲染单色官方路径（24×24 居中放入 36×36 徽章）。 */
function monoGlyph(brandKey: string, color: string, innerSize = 20) {
  const g = BRAND_GLYPHS[brandKey];
  if (!g) return null;
  return (
    <g transform={fitBrandTransform(g.vb, innerSize)}>
      {g.paths.map((p, i) => (
        <path key={i} d={p.d} fill={color} fillRule="evenodd" clipRule="evenodd" opacity={p.opacity} />
      ))}
    </g>
  );
}

/** 渲染多色官方路径，统一在指定区域居中。 */
function multiGlyph(brandKey: string, maxSize: number, cx = 18, cy = 18) {
  const g = BRAND_GLYPHS[brandKey];
  if (!g) return null;
  return (
    <g transform={fitBrandTransform(g.vb, maxSize, cx, cy)}>
      {g.paths.map((p, i) => (
        <path key={i} d={p.d} fill={p.fill} opacity={p.opacity} />
      ))}
    </g>
  );
}

/**
 * 第三方 MCP 服务品牌图标：统一 36×36 圆角徽章，品牌图形使用官方矢量路径或按官方造型精确绘制。
 */
export function ConnectorBrandIcon({ brand, size = 38, className = '' }: ConnectorBrandIconProps) {
  const override = useIconSlotOverride(`mcp:${brand}`);
  if (override) {
    return <CustomSvgMarkup svg={override.svgContent} size={size} className={className} />;
  }
  if (brand === 'feishu') return <FeishuBadge size={size} className={className} />;
  if (brand === 'dingtalk') return <DingTalkBadge size={size} className={className} />;
  if (brand === 'wecom') return <WeComIcon size={size} className={className} />;

  const badge = (bg: string, glyph: ReactNode, border?: string) => (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`shrink-0 ${className}`}
      aria-hidden="true"
    >
      <rect width="36" height="36" rx="9.5" fill={bg} stroke={border} strokeWidth={border ? 1 : 0} />
      {glyph}
    </svg>
  );

  switch (brand) {
    case 'notion':
      return badge('#FFFFFF', monoGlyph('notion', '#1F1F1E', 23), '#E5E5E0');
    case 'linear':
      return badge('#5E6AD2', monoGlyph('linear', '#FFFFFF', 22));
    case 'slack':
      return badge('#FFFFFF', multiGlyph('slack', 22), '#ECECEE');
    case 'atlassian':
      return badge('#0052CC', monoGlyph('atlassian', '#FFFFFF', 22));
    case 'stripe':
      return badge('#635BFF', monoGlyph('stripe', '#FFFFFF', 20));
    case 'alipay':
      return badge('#1677FF', monoGlyph('alipay', '#FFFFFF', 22));
    case 'alphavantage':
      // Alpha Vantage 官方用增长折线 + AV 字样代表，画标准 AV 字母组合标记
      return badge('#0B2A4A',
        <>
          <path d="M8 25L15.2 10.5L20.2 20.2" stroke="#FFFFFF" strokeWidth="2.7" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <path d="M17.5 10.5L23.8 24.5L28 16.2" stroke="#2DD4BF" strokeWidth="2.7" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </>,
      );
    case 'financemcp':
      return badge('#D97706',
        <>
          <rect x="9" y="19" width="4.2" height="7.5" rx="1.2" fill="#FDE68A" />
          <rect x="15.9" y="14" width="4.2" height="12.5" rx="1.2" fill="#FFFFFF" />
          <rect x="22.8" y="9" width="4.2" height="17.5" rx="1.2" fill="#FFFFFF" />
          <path d="M10 13.5L15 10.5L20 12L26.5 7.5" stroke="#FFFFFF" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" fill="none" opacity="0.85" />
        </>,
      );
    case 'xero':
      return badge('#13B5EA', monoGlyph('xero', '#FFFFFF', 23));
    case 'tianyancha':
      // 天眼查官方造型：蓝圆底 + 三片旋涡海浪形流线（按官方图标旋臂形态还原）
      return badge('#0084FF',
        <>
          <path d="M6.8 19.5C6.8 13.2 12.2 7.2 19.2 7.2C22.5 7.2 25.6 8.7 27.4 11.2C25.2 10 22.4 9.8 19.8 10.8C15.2 12.5 12.4 16.5 13 21.2C13.3 23.2 14.3 25.2 15.8 26.6C11.2 26 7.6 23 6.8 19.5Z" fill="#FFFFFF" />
          <path d="M15.5 18.5C16.8 14.8 21.2 12.6 25.2 14.2C27.2 15 28.6 16.4 29.2 18.2C26.5 16.5 23.4 16.2 21 17.6C18.5 19 17.8 21.8 19.2 24.2C20 25.6 21.6 26.6 23.4 26.8C19.6 27.8 15.5 25.4 14.8 22.2" fill="#FFFFFF" fillOpacity="0.95" />
        </>,
      );
    case 'qichacha':
      // 企查查官方造型：蓝底 + 白色同心字母 C 弧与开口环形
      return badge('#1C84FF',
        <>
          <path d="M26.5 11.5A10 10 0 1 0 26.8 23.8" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" fill="none" />
          <path d="M23.8 13.8A6.6 6.6 0 1 0 23.8 22.2" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" fill="none" />
          <path d="M21.2 16.2A3.2 3.2 0 1 0 21.2 19.8" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" fill="none" />
        </>,
      );
    case 'courtlistener':
      return badge('#3730A3',
        <>
          <path d="M18 9.5V25.5M12.5 25.5H23.5M10 13H26" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
          <path d="M10.5 13L7.8 19.5C7.8 21 9 21.8 10.5 21.8C12 21.8 13.2 21 13.2 19.5L10.8 13Z" fill="#C7D2FE" />
          <path d="M25.5 13L22.8 19.5C22.8 21 24 21.8 25.5 21.8C27 21.8 28.2 21 28.2 19.5L25.8 13Z" fill="#C7D2FE" />
        </>,
      );
    case 'openlaw':
      return badge('#1E3A8A',
        <>
          <path d="M10.5 11.5C13.2 10.8 15.8 11.2 18 12.8C20.2 11.2 22.8 10.8 25.5 11.5V23.8C22.8 23 20.2 23.4 18 25C15.8 23.4 13.2 23 10.5 23.8V11.5Z" fill="#FFFFFF" fillOpacity="0.16" stroke="#FFFFFF" strokeWidth="1.9" strokeLinejoin="round" />
          <path d="M18 12.8V25" stroke="#FFFFFF" strokeWidth="1.9" />
          <path d="M12.8 15.5L15.5 15.1M12.8 18.2L15.5 17.8M20.5 15.1L23.2 15.5M20.5 17.8L23.2 18.2" stroke="#93C5FD" strokeWidth="1.4" strokeLinecap="round" />
        </>,
      );
    case 'arxiv':
      return badge('#FFFFFF', monoGlyph('arxiv', '#B31B1B', 21));
    case 'pubmed':
      return badge('#20558A', monoGlyph('pubmed', '#FFFFFF', 20));
    case 'zotero':
      return badge('#CC2936', monoGlyph('zotero', '#FFFFFF', 20));
    case 'context7':
      return badge('#FFFFFF', <><rect x='4' y='4' width='28' height='28' rx='5.5' fill='#111111' /><g transform={fitBrandTransform('0 0 28 28', 24)}>{BRAND_GLYPHS.context7.paths.map((p, i) => <path key={i} d={p.d} fill='#FFFFFF' />)}</g></>, '#E5E7EB');
    case 'github':
      return badge('#18181B', monoGlyph('github', '#FFFFFF', 23));
    case 'supabase':
      return badge('#FFFFFF', monoGlyph('supabase', '#3ECF8E', 21), '#E5E7EB');
    case 'sentry':
      return badge('#362D59', monoGlyph('sentry', '#FFFFFF', 21));
    case 'figma':
      return badge('#FFFFFF', multiGlyph('figma', 22), '#ECECEE');
    case 'vercel':
      return badge('#111111', monoGlyph('vercel', '#FFFFFF', 19));
    case 'amap':
      // 高德地图官方图标：浅色四宫格地图底 + 指向右上方的蓝色折角纸飞机（按官方造型还原）
      return badge('#E6F4FF',
        <>
          <rect x="4.5" y="4.5" width="12.5" height="12.5" rx="3" fill="#95F07E" fillOpacity="0.85" />
          <rect x="18.5" y="4.5" width="13" height="12.5" rx="3" fill="#D9E6F2" />
          <rect x="4.5" y="18.5" width="12.5" height="13" rx="3" fill="#E2E8F0" />
          <rect x="18.5" y="18.5" width="13" height="13" rx="3" fill="#7AD9F5" fillOpacity="0.85" />
          <g transform="rotate(40 18 18)">
            <path d="M18 6.5L29 26.5L18 21.2V6.5Z" fill="#0066FF" />
            <path d="M18 6.5V21.2L7 26.5L18 6.5Z" fill="#2B8CFF" />
            <path d="M18 21.2L13.5 25.5L12.8 21.5L18 21.2Z" fill="#0047C2" />
          </g>
        </>,
      );
    case 'tavily':
      return badge('#FFFFFF', multiGlyph('tavily', 23), '#E5ECF8');
    case 'exa':
      return badge('#EFF3FF', monoGlyph('exa', '#1F40ED', 21), '#D9E2FF');
    case 'firecrawl':
      return badge('#FFF3EB', monoGlyph('firecrawl', '#EA580C', 22), '#FFE4D1');
    case 'brave':
      return badge('#FFFFFF', <><rect width='36' height='36' rx='9.5' fill='#FB542B' />{monoGlyph('braveMono', '#FFFFFF', 24)}</>);
    case 'fetch':
      // Fetch MCP（网页抓取工具）无独立厂商品牌标，使用清晰的地球抓取图标
      return badge('#0D9488',
        <>
          <circle cx="18" cy="18" r="9.2" stroke="#FFFFFF" strokeWidth="2.1" fill="none" />
          <ellipse cx="18" cy="18" rx="4.2" ry="9.2" stroke="#99F6E4" strokeWidth="1.7" fill="none" />
          <path d="M9.2 18H26.8" stroke="#FFFFFF" strokeWidth="1.8" />
        </>,
      );
    case 'playwright':
      return badge('#FFFFFF', <g transform={fitBrandTransform('30 20 340 340', 26)}>{BRAND_GLYPHS.playwright.paths.map((p, i) => <path key={i} d={p.d} fill={p.fill} />)}</g>, '#ECEFF3');
    case 'google-workspace':
      return badge('#FFFFFF', multiGlyph('gmail', 23), '#E5E7EB');
    case 'obsidian':
      return badge('#F5F0FF', monoGlyph('obsidian', '#7C3AED', 24), '#E5D8FF');
    case 'apple-notes':
      return badge('#F9A825',
        <>
          <path d="M4.5 12C4.5 6.8 7.5 4.5 11 4.5H25C28.5 4.5 31.5 6.8 31.5 12V31.5H4.5V12Z" fill="#FDD835" fillOpacity="0" />
          {/* macOS Notes 备忘录：上半黄色便签头 + 下半白纸横线 */}
          <path d="M4.5 31.5V13.5C4.5 8.2 7.5 5 11.2 5H24.8C28.5 5 31.5 8.2 31.5 13.5V31.5Z" fill="#FFFFFF" />
          <path d="M4.5 13.5C4.5 8.2 7.5 5 11.2 5H24.8C28.5 5 31.5 8.2 31.5 13.5H4.5Z" fill="#FDD835" />
          <path d="M4.5 11.5H31.5" stroke="#FBC02D" strokeWidth="1.6" />
          <circle cx="11" cy="8.2" r="1.1" fill="#E5A800" />
          <circle cx="18" cy="8.2" r="1.1" fill="#E5A800" />
          <circle cx="25" cy="8.2" r="1.1" fill="#E5A800" />
          <path d="M10 19.5H26M10 24H23" stroke="#D4D4D8" strokeWidth="1.6" strokeLinecap="round" />
          <rect x="4.5" y="4.5" width="27" height="27" rx="6.2" stroke="#E5E7EB" strokeWidth="1" fill="none" />
        </>,
      );
    case 'filesystem':
      return badge('#EFF6FF',
        <>
          <path d="M8.5 13.5C8.5 11.9 9.8 10.6 11.4 10.6H15.6L18 13.2H24.6C26.2 13.2 27.5 14.5 27.5 16.1V23.5C27.5 25.1 26.2 26.4 24.6 26.4H11.4C9.8 26.4 8.5 25.1 8.5 23.5V13.5Z" fill="#60A5FA" />
          <path d="M8.5 16.8C8.5 15.9 9.2 15.2 10.1 15.2H25.9C26.8 15.2 27.5 15.9 27.5 16.8V23.5C27.5 25.1 26.2 26.4 24.6 26.4H11.4C9.8 26.4 8.5 25.1 8.5 23.5V16.8Z" fill="#3B82F6" />
          <rect x="8.5" y="16.8" width="19" height="1.6" fill="#93C5FD" fillOpacity="0.6" />
        </>,
      );
    case 'postgres':
      return badge('#336791', monoGlyph('postgres', '#FFFFFF', 24));
    case 'sqlite':
      return badge('#FFFFFF', monoGlyph('sqlite', '#0F80CC', 23), '#DCEAF5');
    default:
      return null;
  }
}

function FeishuBadge({ size, className }: { size: number; className: string }) {
  const g = BRAND_GLYPHS.lark;
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
      <g transform={fitBrandTransform(g.vb, 25.5)}>
        {g.paths.map((p, i) => (
          <path key={i} d={p.d} fill={p.fill} />
        ))}
      </g>
    </svg>
  );
}

function DingTalkBadge({ size, className }: { size: number; className: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
      <circle cx="18" cy="18" r="15.5" fill="#1C8BFF" />
      {BRAND_GLYPHS.dingtalkWing.paths.map((p, i) => (
        <path key={i} d={p.d} transform="translate(18 18) scale(1.06) translate(-18 -18)" fill="#FFFFFF" />
      ))}
    </svg>
  );
}
