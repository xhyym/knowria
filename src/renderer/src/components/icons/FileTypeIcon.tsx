import { cn } from '../../lib/cn';

export type FileIconKind =
  | 'pdf'
  | 'docx'
  | 'markdown'
  | 'csv'
  | 'json'
  | 'image'
  | 'audio'
  | 'video'
  | 'url'
  | 'note'
  | 'text';

export function resolveFileIconKind(input: {
  mimeType?: string;
  sourceType?: string;
  title?: string;
}): FileIconKind {
  const mime = (input.mimeType ?? '').toLowerCase();
  const source = (input.sourceType ?? '').toLowerCase();
  const title = (input.title ?? '').toLowerCase();

  if (source === 'url') return 'url';
  if (source === 'note') return 'note';
  if (mime === 'application/pdf' || title.endsWith('.pdf')) return 'pdf';
  if (
    mime.includes('wordprocessingml') ||
    mime.includes('msword') ||
    title.endsWith('.docx') ||
    title.endsWith('.doc')
  ) {
    return 'docx';
  }
  if (
    mime.includes('markdown') ||
    title.endsWith('.md') ||
    title.endsWith('.markdown')
  ) {
    return 'markdown';
  }
  if (mime.includes('csv') || title.endsWith('.csv') || title.endsWith('.xlsx')) {
    return 'csv';
  }
  if (mime.includes('json') || title.endsWith('.json')) {
    return 'json';
  }
  if (
    mime.startsWith('image/') ||
    /\.(png|jpe?g|webp|gif|svg)$/iu.test(title)
  ) {
    return 'image';
  }
  if (
    mime.startsWith('audio/') ||
    /\.(mp3|wav|m4a|ogg|oga|flac|aac|mpga)$/iu.test(title)
  ) {
    return 'audio';
  }
  if (
    mime.startsWith('video/') ||
    /\.(mp4|mov|webm|mkv|avi|mpeg|mpg|ogv)$/iu.test(title)
  ) {
    return 'video';
  }
  return 'text';
}

const BADGE_STYLE: Record<
  FileIconKind,
  { badgeBg: string; label: string; foldTint: string; strokeTint: string }
> = {
  pdf: { badgeBg: '#DC2626', label: 'PDF', foldTint: '#FEE2E2', strokeTint: '#FCA5A5' },
  docx: { badgeBg: '#2563EB', label: 'DOC', foldTint: '#DBEAFE', strokeTint: '#93C5FD' },
  markdown: { badgeBg: '#27272A', label: 'MD', foldTint: '#E4E4E7', strokeTint: '#A1A1AA' },
  csv: { badgeBg: '#059669', label: 'CSV', foldTint: '#D1FAE5', strokeTint: '#6EE7B7' },
  json: { badgeBg: '#D97706', label: '{}', foldTint: '#FEF3C7', strokeTint: '#FCD34D' },
  image: { badgeBg: '#7C3AED', label: 'IMG', foldTint: '#EDE9FE', strokeTint: '#C4B5FD' },
  audio: { badgeBg: '#4F46E5', label: 'AUD', foldTint: '#E0E7FF', strokeTint: '#A5B4FC' },
  video: { badgeBg: '#EA580C', label: 'VID', foldTint: '#FFEDD5', strokeTint: '#FDBA74' },
  url: { badgeBg: '#0284C7', label: 'WEB', foldTint: '#E0F2FE', strokeTint: '#7DD3FC' },
  note: { badgeBg: '#B45309', label: 'NOTE', foldTint: '#FEF3C7', strokeTint: '#FCD34D' },
  text: { badgeBg: '#52525B', label: 'TXT', foldTint: '#F4F4F5', strokeTint: '#D4D4D8' },
};

interface FileTypeIconProps {
  kind?: FileIconKind;
  mimeType?: string;
  sourceType?: string;
  title?: string;
  size?: number;
  className?: string;
}

/** 精致折角文档类型图标（PDF / Word / Markdown / 音视频 / 图片 / 网页 / 笔记） */
export function FileTypeIcon({
  kind,
  mimeType,
  sourceType,
  title,
  size = 30,
  className,
}: FileTypeIconProps) {
  const resolved = kind ?? resolveFileIconKind({ mimeType, sourceType, title });
  const style = BADGE_STYLE[resolved];

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={cn('shrink-0 select-none', className)}
    >
      {/* 纸张主体 */}
      <path
        d="M6.5 4.5C6.5 3.39543 7.39543 2.5 8.5 2.5H19.4142C19.9446 2.5 20.4533 2.71071 20.8284 3.08579L25.9142 8.17157C26.2893 8.54665 26.5 9.05536 26.5 9.58579V27.5C26.5 28.6046 25.6046 29.5 24.5 29.5H8.5C7.39543 29.5 6.5 28.6046 6.5 27.5V4.5Z"
        className="fill-white stroke-zinc-300 dark:fill-zinc-800 dark:stroke-zinc-600"
        strokeWidth="1.2"
      />
      {/* 右上折角 */}
      <path
        d="M19.5 2.8V7.8C19.5 8.62843 20.1716 9.3 21 9.3H26.2"
        fill={style.foldTint}
        fillOpacity="0.65"
        stroke={style.strokeTint}
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      {/* 文档微纹理线条 */}
      <rect x="10" y="9" width="6.5" height="1.6" rx="0.8" className="fill-zinc-300 dark:fill-zinc-600" />
      <rect x="10" y="12.4" width="12" height="1.6" rx="0.8" className="fill-zinc-200 dark:fill-zinc-700" />
      {/* 底部彩色格式角标 */}
      <rect x="3.5" y="16.5" width="21" height="10" rx="3" fill={style.badgeBg} />
      <text
        x="14"
        y="23.6"
        textAnchor="middle"
        fill="#FFFFFF"
        fontSize={style.label.length >= 4 ? '6.2' : '7.2'}
        fontWeight="700"
        fontFamily="ui-sans-serif, -apple-system, BlinkMacSystemFont, sans-serif"
        letterSpacing="0.02em"
      >
        {style.label}
      </text>
    </svg>
  );
}
