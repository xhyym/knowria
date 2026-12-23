import { DingTalkIcon, FeishuIcon, WeComIcon } from './BrandIcons';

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
  | 'amap';

interface ConnectorBrandIconProps {
  brand: ConnectorBrandId;
  size?: number;
  className?: string;
}

/**
 * 真实第三方 MCP 服务品牌图标（统一 36×36 圆角徽章比例、扁平精致线条，匹配 Apple × Notion 视觉体系）。
 */
export function ConnectorBrandIcon({ brand, size = 38, className = '' }: ConnectorBrandIconProps) {
  if (brand === 'feishu') return <FeishuIcon size={size} className={className} />;
  if (brand === 'dingtalk') return <DingTalkIcon size={size} className={className} />;
  if (brand === 'wecom') return <WeComIcon size={size} className={className} />;

  const renderInner = () => {
    switch (brand) {
      case 'notion':
        return (
          <>
            <rect width="36" height="36" rx="10" fill="#1F1F1E" />
            <rect x="8.5" y="8" width="19" height="20" rx="2.8" fill="#FFFFFF" />
            <path d="M13.5 23V13.2L15.8 13.2L20.4 19.8V13.2H22.5V23H20.3L15.6 16.2V23H13.5Z" fill="#1F1F1E" />
          </>
        );
      case 'linear':
        return (
          <>
            <rect width="36" height="36" rx="10" fill="#5E6AD2" />
            <circle cx="18" cy="18" r="9.5" stroke="#FFFFFF" strokeWidth="1.9" fill="none" />
            <path d="M10.4 20.6L15.4 25.6M9.6 16.5L19.5 26.4M12.2 12.2L23.8 23.8" stroke="#FFFFFF" strokeWidth="1.9" strokeLinecap="round" />
          </>
        );
      case 'slack':
        return (
          <>
            <rect width="36" height="36" rx="10" fill="#4A154B" />
            <rect x="11" y="15.2" width="6.2" height="2.6" rx="1.3" fill="#36C5F0" />
            <rect x="15.2" y="10.2" width="2.6" height="6.2" rx="1.3" fill="#2EB67D" />
            <rect x="18.8" y="18.2" width="6.2" height="2.6" rx="1.3" fill="#ECB22E" />
            <rect x="18.2" y="19.6" width="2.6" height="6.2" rx="1.3" fill="#E01E5A" />
            <circle cx="12.3" cy="20.4" r="1.4" fill="#E01E5A" />
            <circle cx="23.7" cy="15.6" r="1.4" fill="#2EB67D" />
          </>
        );
      case 'atlassian':
        return (
          <>
            <rect width="36" height="36" rx="10" fill="#0052CC" />
            <path d="M14.6 16.8C14.1 16.1 13.1 16.2 12.8 17L9.3 24.1C9 24.7 9.4 25.5 10.1 25.5H15.2C15.6 25.5 16 25.2 16.1 24.8C16.9 21.8 16.1 18.8 14.6 16.8Z" fill="#79B8FF" />
            <path d="M18.6 10.2C18.2 9.5 17.2 9.5 16.9 10.3C15.1 14.1 15.8 18.8 18.7 25.1C18.9 25.4 19.2 25.5 19.5 25.5H25.9C26.6 25.5 27 24.7 26.7 24.1L18.6 10.2Z" fill="#FFFFFF" />
          </>
        );
      case 'stripe':
        return (
          <>
            <rect width="36" height="36" rx="10" fill="#635BFF" />
            <path
              d="M17.4 14.4C17.4 13.5 18.1 13.1 19.3 13.1C20.9 13.1 22.8 13.6 24.3 14.4V10.4C22.6 9.7 21 9.4 19.3 9.4C15.2 9.4 12.5 11.5 12.5 15C12.5 20.5 20.1 19.6 20.1 21.9C20.1 23 19.2 23.4 17.9 23.4C16 23.4 13.7 22.6 11.9 21.6V25.7C13.9 26.5 15.9 26.9 17.9 26.9C22.1 26.9 25 24.9 25 21.3C25 15.4 17.4 16.5 17.4 14.4Z"
              fill="#FFFFFF"
            />
          </>
        );
      case 'alipay':
        return (
          <>
            <rect width="36" height="36" rx="10" fill="#1677FF" />
            <path d="M11 13.5H25M18 10V16.8M12.5 17.2H23.5" stroke="#FFFFFF" strokeWidth="2.1" strokeLinecap="round" />
            <path d="M23 17.5C21.6 21.6 18.2 24.7 13.3 25.4C11.4 25.6 10.4 24.4 10.8 22.9C11.3 21.1 13.5 20.3 16.2 20.8C19.2 21.4 22.2 23.4 25.8 25" stroke="#FFFFFF" strokeWidth="2.1" strokeLinecap="round" fill="none" />
          </>
        );
      case 'alphavantage':
        return (
          <>
            <rect width="36" height="36" rx="10" fill="#0F766E" />
            <path d="M9.5 24L14.8 17.5L19.2 20.6L26.5 12" stroke="#FFFFFF" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" fill="none" />
            <path d="M22.2 12H26.5V16.3" stroke="#99F6E4" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </>
        );
      case 'financemcp':
        return (
          <>
            <rect width="36" height="36" rx="10" fill="#D97706" />
            <rect x="9.5" y="19.5" width="4" height="7" rx="1.4" fill="#FDE68A" />
            <rect x="16" y="14.5" width="4" height="12" rx="1.4" fill="#FFFFFF" />
            <rect x="22.5" y="10" width="4" height="16.5" rx="1.4" fill="#FFFFFF" />
            <circle cx="11.5" cy="13" r="2.3" fill="#FFFFFF" />
          </>
        );
      case 'xero':
        return (
          <>
            <rect width="36" height="36" rx="10" fill="#13B5EA" />
            <path d="M12.5 12.5L23.5 23.5M23.5 12.5L12.5 23.5" stroke="#FFFFFF" strokeWidth="2.6" strokeLinecap="round" />
          </>
        );
      case 'tianyancha':
        return (
          <>
            <rect width="36" height="36" rx="10" fill="#0084FF" />
            <circle cx="18" cy="18" r="8.5" stroke="#FFFFFF" strokeWidth="2" fill="none" />
            <circle cx="18" cy="18" r="3.4" fill="#FFFFFF" />
            <path d="M18 9.5V12.5M26.5 18H23.5" stroke="#BAE6FD" strokeWidth="1.9" strokeLinecap="round" />
          </>
        );
      case 'qichacha':
        return (
          <>
            <rect width="36" height="36" rx="10" fill="#128BED" />
            <circle cx="16.8" cy="16.8" r="6.8" stroke="#FFFFFF" strokeWidth="2.3" fill="none" />
            <path d="M21.8 21.8L26.5 26.5" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" />
            <path d="M14.2 16.8H19.4M16.8 14.2V19.4" stroke="#BAE6FD" strokeWidth="1.8" strokeLinecap="round" />
          </>
        );
      case 'courtlistener':
        return (
          <>
            <rect width="36" height="36" rx="10" fill="#3730A3" />
            <path d="M18 9.5V26M12.5 26H23.5M10.5 13.2H25.5" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
            <path d="M11 13.2L8.8 19.2C8.8 20.6 9.9 21.4 11.2 21.4C12.5 21.4 13.6 20.6 13.6 19.2L11.4 13.2Z" fill="#C7D2FE" />
            <path d="M25 13.2L22.8 19.2C22.8 20.6 23.9 21.4 25.2 21.4C26.5 21.4 27.6 20.6 27.6 19.2L25.4 13.2Z" fill="#C7D2FE" />
          </>
        );
      case 'openlaw':
        return (
          <>
            <rect width="36" height="36" rx="10" fill="#4338CA" />
            <path d="M10.5 12C13.2 11.2 16 11.6 18 13C20 11.6 22.8 11.2 25.5 12V24.2C22.8 23.4 20 23.8 18 25.2C16 23.8 13.2 23.4 10.5 24.2V12Z" stroke="#FFFFFF" strokeWidth="2" strokeLinejoin="round" fill="none" />
            <path d="M18 13V25.2" stroke="#C7D2FE" strokeWidth="1.8" />
          </>
        );
      case 'arxiv':
        return (
          <>
            <rect width="36" height="36" rx="10" fill="#B31B1B" />
            <path d="M11.5 11.5L24.5 24.5" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" />
            <path d="M24.5 11.5L11.5 24.5" stroke="#FCA5A5" strokeWidth="2.5" strokeLinecap="round" />
            <circle cx="18" cy="18" r="2.6" fill="#FFFFFF" />
          </>
        );
      case 'pubmed':
        return (
          <>
            <rect width="36" height="36" rx="10" fill="#0369A1" />
            <path d="M11 11.5H20.5C23.5 11.5 25.5 13.5 25.5 16.3C25.5 19.1 23.5 21 20.5 21H14.5V25.5H11V11.5Z" fill="#FFFFFF" />
            <rect x="14.5" y="14.3" width="5.2" height="3.8" rx="1.6" fill="#0369A1" />
            <circle cx="24" cy="24" r="2.2" fill="#7DD3FC" />
          </>
        );
      case 'zotero':
        return (
          <>
            <rect width="36" height="36" rx="10" fill="#CC2936" />
            <path d="M11.5 11.5H24.5L12 24.5H24.5" stroke="#FFFFFF" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </>
        );
      case 'context7':
        return (
          <>
            <rect width="36" height="36" rx="10" fill="#059669" />
            <path d="M12.5 12H23.5L16 25" stroke="#FFFFFF" strokeWidth="2.7" strokeLinecap="round" strokeLinejoin="round" fill="none" />
            <circle cx="23.5" cy="23.5" r="2.2" fill="#A7F3D0" />
          </>
        );
      case 'github':
        return (
          <>
            <rect width="36" height="36" rx="10" fill="#18181B" />
            <path
              fillRule="evenodd"
              clipRule="evenodd"
              d="M18 9C13.03 9 9 13.03 9 18C9 21.98 11.58 25.35 15.16 26.54C15.61 26.62 15.77 26.35 15.77 26.11C15.77 25.9 15.76 25.19 15.76 24.44C13.26 24.98 12.73 23.38 12.73 23.38C12.32 22.34 11.73 22.07 11.73 22.07C10.91 21.51 11.79 21.52 11.79 21.52C12.7 21.58 13.17 22.45 13.17 22.45C13.97 23.83 15.28 23.43 15.8 23.2C15.88 22.62 16.12 22.22 16.37 22C14.37 21.77 12.27 21 12.27 17.56C12.27 16.58 12.62 15.78 13.2 15.15C13.11 14.92 12.8 14 13.29 12.76C13.29 12.76 14.05 12.52 15.77 13.68C16.49 13.48 17.25 13.38 18.01 13.38C18.77 13.38 19.53 13.48 20.25 13.68C21.97 12.52 22.73 12.76 22.73 12.76C23.22 14 22.91 14.92 22.82 15.15C23.4 15.78 23.75 16.58 23.75 17.56C23.75 21.01 21.64 21.77 19.64 21.99C19.96 22.27 20.24 22.81 20.24 23.65C20.24 24.85 20.23 25.82 20.23 26.11C20.23 26.35 20.39 26.63 20.85 26.54C24.42 25.35 27 21.98 27 18C27 13.03 22.97 9 18 9Z"
              fill="#FFFFFF"
            />
          </>
        );
      case 'supabase':
        return (
          <>
            <rect width="36" height="36" rx="10" fill="#18181B" />
            <path d="M19.8 26.2C19.3 26.8 18.2 26.5 18.2 25.7V18.8H25.2C26.1 18.8 26.6 19.9 26 20.6L19.8 26.2Z" fill="#3ECF8E" />
            <path d="M16.2 9.8C16.7 9.2 17.8 9.5 17.8 10.3V17.2H10.8C9.9 17.2 9.4 16.1 10 15.4L16.2 9.8Z" fill="#3ECF8E" fillOpacity="0.82" />
          </>
        );
      case 'sentry':
        return (
          <>
            <rect width="36" height="36" rx="10" fill="#362D59" />
            <path d="M18.9 10.5C18.5 9.8 17.5 9.8 17.1 10.5L9.9 23C9.5 23.7 10 24.5 10.8 24.5H13.5C13.5 21.2 11.7 18.4 9.5 17.2" stroke="#FFFFFF" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" fill="none" />
            <path d="M14.3 15.3C17.8 16.6 20.2 20 20.2 24.5H25.2C26 24.5 26.5 23.7 26.1 23L18.9 10.5" stroke="#FFFFFF" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </>
        );
      case 'figma':
        return (
          <>
            <rect width="36" height="36" rx="10" fill="#1E1E1E" />
            <path d="M14.5 9.5H18V15.2H14.5C12.9 15.2 11.7 13.9 11.7 12.35C11.7 10.8 12.9 9.5 14.5 9.5Z" fill="#F24E1E" />
            <path d="M18 9.5H21.5C23.1 9.5 24.3 10.8 24.3 12.35C24.3 13.9 23.1 15.2 21.5 15.2H18V9.5Z" fill="#FF7262" />
            <path d="M14.5 15.2H18V20.8H14.5C12.9 20.8 11.7 19.5 11.7 18C11.7 16.5 12.9 15.2 14.5 15.2Z" fill="#A259FF" />
            <circle cx="21.1" cy="18" r="2.8" fill="#1ABCFE" />
            <path d="M14.5 20.8H18V23.6C18 25.2 16.7 26.5 15.1 26.5C13.5 26.5 12.2 25.2 12.2 23.6C12.2 22 13.1 20.8 14.5 20.8Z" fill="#0ACF83" />
          </>
        );
      case 'vercel':
        return (
          <>
            <rect width="36" height="36" rx="10" fill="#111111" />
            <path d="M18 10.5L26.2 24.8H9.8L18 10.5Z" fill="#FFFFFF" />
          </>
        );
      case 'amap':
        return (
          <>
            <rect width="36" height="36" rx="10" fill="#1677FF" />
            <path d="M18 9.8L25.4 25.2L18 21.8L10.6 25.2L18 9.8Z" fill="#FFFFFF" />
            <path d="M18 9.8L25.4 25.2L18 21.8V9.8Z" fill="#93C5FD" />
          </>
        );
    }
  };

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {renderInner()}
    </svg>
  );
}
