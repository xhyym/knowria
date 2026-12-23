import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';
import { CustomSvgMarkup, useIconSlotOverride } from '../../lib/icon-registry';

export type FileIconKind =
  | 'pdf'
  | 'docx'
  | 'markdown'
  | 'excel'
  | 'csv'
  | 'ppt'
  | 'json'
  | 'code'
  | 'html'
  | 'image'
  | 'audio'
  | 'video'
  | 'url'
  | 'note'
  | 'archive'
  | 'text';

const CODE_EXTENSION_PATTERN =
  /\.(tsx?|jsx?|mjs|cjs|py|go|rs|java|kt|swift|c|cc|cpp|h|hpp|cs|rb|php|sql|ya?ml|xml|toml|ini|env|sh|bash|zsh|css|scss|less|vue|svelte|graphql|proto|dockerfile)$/iu;

const ARCHIVE_EXTENSION_PATTERN = /\.(zip|tar|gz|tgz|bz2|xz|rar|7z)$/iu;

export function resolveFileIconKind(input: {
  mimeType?: string;
  sourceType?: string;
  title?: string;
}): FileIconKind {
  const mime = (input.mimeType ?? '').toLowerCase();
  const source = (input.sourceType ?? '').toLowerCase();
  const title = (input.title ?? '').trim().toLowerCase();

  if (source === 'url') return 'url';
  if (source === 'note') return 'note';

  if (mime === 'application/pdf' || title.endsWith('.pdf')) return 'pdf';

  if (
    mime.includes('wordprocessingml') ||
    mime.includes('msword') ||
    /\.(docx?|rtf)$/iu.test(title)
  ) {
    return 'docx';
  }

  if (
    mime.includes('spreadsheetml') ||
    mime.includes('ms-excel') ||
    mime.includes('opendocument.spreadsheet') ||
    /\.(xlsx?|ods|numbers)$/iu.test(title)
  ) {
    return 'excel';
  }

  if (
    mime.includes('presentationml') ||
    mime.includes('ms-powerpoint') ||
    mime.includes('opendocument.presentation') ||
    /\.(pptx?|odp|key)$/iu.test(title)
  ) {
    return 'ppt';
  }

  if (mime.includes('csv') || title.endsWith('.csv') || title.endsWith('.tsv')) {
    return 'csv';
  }

  if (
    mime.includes('markdown') ||
    /\.(md|markdown|mdx)$/iu.test(title)
  ) {
    return 'markdown';
  }

  if (mime.includes('json') || /\.(json|jsonl|jsonc)$/iu.test(title)) {
    return 'json';
  }

  if (
    mime.startsWith('image/') ||
    /\.(png|jpe?g|webp|gif|svg|avif|bmp|ico|heic)$/iu.test(title)
  ) {
    return 'image';
  }

  if (
    mime.startsWith('audio/') ||
    /\.(mp3|wav|m4a|ogg|oga|flac|aac|mpga|opus|wma)$/iu.test(title)
  ) {
    return 'audio';
  }

  if (
    mime.startsWith('video/') ||
    /\.(mp4|mov|webm|mkv|avi|mpeg|mpg|ogv|m4v)$/iu.test(title)
  ) {
    return 'video';
  }

  if (
    mime.includes('zip') ||
    mime.includes('tar') ||
    mime.includes('gzip') ||
    mime.includes('7z') ||
    mime.includes('rar') ||
    ARCHIVE_EXTENSION_PATTERN.test(title)
  ) {
    return 'archive';
  }

  if (mime === 'text/html' || /\.(html?|xhtml)$/iu.test(title)) {
    return 'html';
  }

  if (
    mime.includes('javascript') ||
    mime.includes('typescript') ||
    mime.includes('xml') ||
    mime.includes('yaml') ||
    mime.includes('x-python') ||
    mime.includes('x-sh') ||
    mime.includes('sql') ||
    CODE_EXTENSION_PATTERN.test(title)
  ) {
    return 'code';
  }

  return 'text';
}

export const FILE_TYPE_LABELS: Record<FileIconKind, string> = {
  pdf: 'PDF',
  docx: 'Word',
  markdown: 'Markdown',
  excel: 'Excel',
  csv: 'CSV',
  ppt: 'PPT',
  json: 'JSON',
  code: '代码',
  html: 'HTML',
  image: '图片',
  audio: '音频',
  video: '视频',
  url: '网页',
  note: '笔记',
  archive: '压缩包',
  text: '文本',
};

export function getFileTypeLabel(input: {
  kind?: FileIconKind;
  mimeType?: string;
  sourceType?: string;
  title?: string;
}): string {
  const resolved = input.kind ?? resolveFileIconKind(input);
  return FILE_TYPE_LABELS[resolved];
}

interface SheetPalette {
  accentClass: string;
  borderClass: string;
  foldFillClass: string;
}

const SHEET_PALETTE: Record<
  'pdf' | 'docx' | 'markdown' | 'excel' | 'csv' | 'ppt' | 'json' | 'code' | 'html' | 'text',
  SheetPalette
> = {
  pdf: {
    accentClass: 'text-rose-600 dark:text-rose-400',
    borderClass: 'stroke-rose-200/90 dark:stroke-rose-500/35',
    foldFillClass: 'fill-rose-100/90 dark:fill-rose-500/20',
  },
  docx: {
    accentClass: 'text-blue-600 dark:text-blue-400',
    borderClass: 'stroke-blue-200/90 dark:stroke-blue-500/35',
    foldFillClass: 'fill-blue-100/90 dark:fill-blue-500/20',
  },
  markdown: {
    accentClass: 'text-stone-800 dark:text-stone-200',
    borderClass: 'stroke-stone-300/90 dark:stroke-stone-600',
    foldFillClass: 'fill-stone-200/80 dark:fill-stone-700/70',
  },
  excel: {
    accentClass: 'text-emerald-600 dark:text-emerald-400',
    borderClass: 'stroke-emerald-200/90 dark:stroke-emerald-500/35',
    foldFillClass: 'fill-emerald-100/90 dark:fill-emerald-500/20',
  },
  csv: {
    accentClass: 'text-teal-600 dark:text-teal-400',
    borderClass: 'stroke-teal-200/90 dark:stroke-teal-500/35',
    foldFillClass: 'fill-teal-100/90 dark:fill-teal-500/20',
  },
  ppt: {
    accentClass: 'text-orange-600 dark:text-orange-400',
    borderClass: 'stroke-orange-200/90 dark:stroke-orange-500/35',
    foldFillClass: 'fill-orange-100/90 dark:fill-orange-500/20',
  },
  json: {
    accentClass: 'text-amber-600 dark:text-amber-400',
    borderClass: 'stroke-amber-200/90 dark:stroke-amber-500/35',
    foldFillClass: 'fill-amber-100/90 dark:fill-amber-500/20',
  },
  code: {
    accentClass: 'text-indigo-600 dark:text-indigo-400',
    borderClass: 'stroke-indigo-200/90 dark:stroke-indigo-500/35',
    foldFillClass: 'fill-indigo-100/90 dark:fill-indigo-500/20',
  },
  html: {
    accentClass: 'text-sky-600 dark:text-sky-400',
    borderClass: 'stroke-sky-200/90 dark:stroke-sky-500/35',
    foldFillClass: 'fill-sky-100/90 dark:fill-sky-500/20',
  },
  text: {
    accentClass: 'text-stone-500 dark:text-stone-400',
    borderClass: 'stroke-stone-200/95 dark:stroke-stone-600',
    foldFillClass: 'fill-stone-100 dark:fill-stone-700/60',
  },
};

function FoldedSheet({
  palette,
  children,
}: {
  palette: SheetPalette;
  children: ReactNode;
}) {
  return (
    <g className={palette.accentClass}>
      {/* 折角纸张底板 */}
      <path
        d="M8.2 3H19.3L26.4 10.1V26.4C26.4 27.84 25.24 29 23.8 29H8.2C6.76 29 5.6 27.84 5.6 26.4V5.6C5.6 4.16 6.76 3 8.2 3Z"
        className={cn('fill-white dark:fill-[#262625]', palette.borderClass)}
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
      {/* 右上角折页 */}
      <path
        d="M19.1 3.2V8.2C19.1 9.3 20 10.2 21.1 10.2H26.2L19.1 3.2Z"
        className={palette.foldFillClass}
      />
      <path
        d="M19.1 3.2V8.2C19.1 9.3 20 10.2 21.1 10.2H26.2"
        className={palette.borderClass}
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {children}
    </g>
  );
}

function renderDocumentGlyph(kind: FileIconKind) {
  switch (kind) {
    case 'pdf':
      return (
        <FoldedSheet palette={SHEET_PALETTE.pdf}>
          {/* 经典 PDF 飘带环结，纯矢量无文字 */}
          <path
            d="M15.9 12.1C14.8 12.1 14.5 14.2 15.7 16.4C17.1 18.8 19.7 20.1 21.1 20.1C22.1 20.1 22.3 19.1 21.4 18.6C20.2 17.9 16.3 18.5 13.5 19.8C11.1 20.9 10.1 22.1 10.7 23C11.3 23.9 12.8 23.1 14.1 21C15.6 18.5 16.8 14.9 16.8 13.1C16.8 12.4 16.4 12.1 15.9 12.1Z"
            fill="currentColor"
            fillOpacity="0.12"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect x="9.5" y="25.2" width="13" height="1.5" rx="0.75" fill="currentColor" fillOpacity="0.28" />
        </FoldedSheet>
      );

    case 'docx':
      return (
        <FoldedSheet palette={SHEET_PALETTE.docx}>
          {/* 顶部文档标题引导条 */}
          <rect x="9.2" y="9" width="6.8" height="1.6" rx="0.8" fill="currentColor" fillOpacity="0.3" />
          {/* 柔和蓝调徽标框 + 几何 W */}
          <rect x="8.6" y="13.2" width="14.8" height="12" rx="2.4" fill="currentColor" fillOpacity="0.1" />
          <path
            d="M10.7 15.6L12.6 22.6L16 17.1L19.4 22.6L21.3 15.6"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </FoldedSheet>
      );

    case 'markdown':
      return (
        <FoldedSheet palette={SHEET_PALETTE.markdown}>
          {/* 官方 Markdown M↓ 矢量徽章 */}
          <rect
            x="8.4"
            y="13.2"
            width="15.2"
            height="11.8"
            rx="2.3"
            fill="currentColor"
            fillOpacity="0.08"
            stroke="currentColor"
            strokeOpacity="0.22"
            strokeWidth="1.1"
          />
          <path
            d="M10.8 22.2V16.1L13.1 18.9L15.4 16.1V22.2"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M19.7 15.9V21.7M17.9 19.9L19.7 21.8L21.5 19.9"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </FoldedSheet>
      );

    case 'excel':
      return (
        <FoldedSheet palette={SHEET_PALETTE.excel}>
          {/* 电子表格网格 + 填充表头 */}
          <path
            d="M9.2 15.2C9.2 14.1 10.1 13.2 11.2 13.2H20.8C21.9 13.2 22.8 14.1 22.8 15.2V17H9.2V15.2Z"
            fill="currentColor"
            fillOpacity="0.22"
          />
          <rect
            x="9.2"
            y="13.2"
            width="13.6"
            height="11.8"
            rx="2"
            stroke="currentColor"
            strokeWidth="1.45"
          />
          <path
            d="M9.4 17.1H22.6M9.4 21H22.6M14.4 13.4V24.8"
            stroke="currentColor"
            strokeWidth="1.3"
          />
        </FoldedSheet>
      );

    case 'csv':
      return (
        <FoldedSheet palette={SHEET_PALETTE.csv}>
          {/* 分栏数据条 + 逗号分隔节点 */}
          <rect x="9.2" y="14" width="5.2" height="2" rx="1" fill="currentColor" fillOpacity="0.75" />
          <circle cx="16.3" cy="15" r="1" fill="currentColor" fillOpacity="0.45" />
          <rect x="18.2" y="14" width="4.6" height="2" rx="1" fill="currentColor" fillOpacity="0.4" />

          <rect x="9.2" y="18.2" width="3.8" height="2" rx="1" fill="currentColor" fillOpacity="0.45" />
          <circle cx="14.9" cy="19.2" r="1" fill="currentColor" fillOpacity="0.45" />
          <rect x="16.8" y="18.2" width="6" height="2" rx="1" fill="currentColor" fillOpacity="0.75" />

          <rect x="9.2" y="22.4" width="6.2" height="2" rx="1" fill="currentColor" fillOpacity="0.65" />
          <circle cx="17.3" cy="23.4" r="1" fill="currentColor" fillOpacity="0.45" />
          <rect x="19.2" y="22.4" width="3.6" height="2" rx="1" fill="currentColor" fillOpacity="0.35" />
        </FoldedSheet>
      );

    case 'ppt':
      return (
        <FoldedSheet palette={SHEET_PALETTE.ppt}>
          {/* 幻灯片画布 + 迷你饼图与要点条 */}
          <rect
            x="8.8"
            y="13.2"
            width="14.4"
            height="10.4"
            rx="2"
            fill="currentColor"
            fillOpacity="0.1"
            stroke="currentColor"
            strokeWidth="1.45"
          />
          <circle cx="13.2" cy="18.4" r="2.7" stroke="currentColor" strokeWidth="1.35" />
          <path d="M13.2 15.7V18.4H15.9" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
          <path d="M17.8 16.9H21M17.8 19.9H20.3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          <path d="M16 23.6V25.9M13.6 25.9H18.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </FoldedSheet>
      );

    case 'json':
      return (
        <FoldedSheet palette={SHEET_PALETTE.json}>
          {/* 花括号 { : } 结构符号 */}
          <path
            d="M13.1 13.7C11.8 13.7 11.3 14.4 11.3 15.5V17C11.3 17.9 10.7 18.6 9.8 18.9C10.7 19.2 11.3 19.9 11.3 20.8V22.3C11.3 23.4 11.8 24.1 13.1 24.1"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M18.9 13.7C20.2 13.7 20.7 14.4 20.7 15.5V17C20.7 17.9 21.3 18.6 22.2 18.9C21.3 19.2 20.7 19.9 20.7 20.8V22.3C20.7 23.4 20.2 24.1 18.9 24.1"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="16" cy="17.3" r="1.15" fill="currentColor" />
          <circle cx="16" cy="20.6" r="1.15" fill="currentColor" fillOpacity="0.6" />
        </FoldedSheet>
      );

    case 'code':
      return (
        <FoldedSheet palette={SHEET_PALETTE.code}>
          {/* 代码尖括号 </> */}
          <rect x="8.4" y="13.2" width="15.2" height="11.6" rx="2.3" fill="currentColor" fillOpacity="0.09" />
          <path
            d="M12.7 16L9.8 19L12.7 22M19.3 16L22.2 19L19.3 22M17.1 15L14.9 23"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </FoldedSheet>
      );

    case 'html':
      return (
        <FoldedSheet palette={SHEET_PALETTE.html}>
          {/* 网页窗口结构 */}
          <rect
            x="8.8"
            y="13.2"
            width="14.4"
            height="11.6"
            rx="2"
            fill="currentColor"
            fillOpacity="0.08"
            stroke="currentColor"
            strokeWidth="1.4"
          />
          <path d="M9 16.5H23" stroke="currentColor" strokeWidth="1.25" />
          <circle cx="11.1" cy="14.9" r="0.7" fill="currentColor" />
          <circle cx="13.1" cy="14.9" r="0.7" fill="currentColor" fillOpacity="0.6" />
          <rect x="10.7" y="18.3" width="3.8" height="4.6" rx="0.8" fill="currentColor" fillOpacity="0.28" />
          <rect x="16" y="18.3" width="5.2" height="1.8" rx="0.7" fill="currentColor" fillOpacity="0.55" />
          <rect x="16" y="21.1" width="3.8" height="1.8" rx="0.7" fill="currentColor" fillOpacity="0.3" />
        </FoldedSheet>
      );

    case 'image':
      return (
        <g className="text-violet-600 dark:text-violet-400">
          {/* 圆角照片画框 */}
          <rect
            x="3.6"
            y="4.2"
            width="24.8"
            height="23.6"
            rx="5.5"
            className="fill-violet-50 stroke-violet-200 dark:fill-violet-500/15 dark:stroke-violet-500/35"
            strokeWidth="1.3"
          />
          {/* 太阳 */}
          <circle
            cx="11.6"
            cy="11.4"
            r="2.4"
            fill="currentColor"
            fillOpacity="0.28"
            stroke="currentColor"
            strokeWidth="1.4"
          />
          {/* 山峰轮廓 */}
          <path
            d="M5.4 23.2L11.6 16.5L16.1 20.6L20.3 15.6L26.6 22.8V24.1C26.6 25.5 25.5 26.6 24.1 26.6H7.9C6.5 26.6 5.4 25.5 5.4 24.1V23.2Z"
            fill="currentColor"
            fillOpacity="0.18"
          />
          <path
            d="M5.6 23L11.6 16.5L16.1 20.6L20.3 15.6L26.4 22.6"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      );

    case 'audio':
      return (
        <g className="text-indigo-600 dark:text-indigo-400">
          {/* 圆角声波卡片 */}
          <rect
            x="3.6"
            y="4.2"
            width="24.8"
            height="23.6"
            rx="5.5"
            className="fill-indigo-50 stroke-indigo-200 dark:fill-indigo-500/15 dark:stroke-indigo-500/35"
            strokeWidth="1.3"
          />
          {/* 5 道律动音频波形 */}
          <path d="M9.2 13.5V18.5" stroke="currentColor" strokeOpacity="0.5" strokeWidth="2.1" strokeLinecap="round" />
          <path d="M12.6 10.6V21.4" stroke="currentColor" strokeOpacity="0.82" strokeWidth="2.1" strokeLinecap="round" />
          <path d="M16 8.5V23.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M19.4 11.4V20.6" stroke="currentColor" strokeOpacity="0.82" strokeWidth="2.1" strokeLinecap="round" />
          <path d="M22.8 13.8V18.2" stroke="currentColor" strokeOpacity="0.5" strokeWidth="2.1" strokeLinecap="round" />
        </g>
      );

    case 'video':
      return (
        <g className="text-orange-600 dark:text-orange-400">
          {/* 圆角放映画框 */}
          <rect
            x="3.6"
            y="4.2"
            width="24.8"
            height="23.6"
            rx="5.5"
            className="fill-orange-50 stroke-orange-200 dark:fill-orange-500/15 dark:stroke-orange-500/35"
            strokeWidth="1.3"
          />
          {/* 胶片边轨细点 */}
          <path
            d="M7.4 9.5H8.8M7.4 16H8.8M7.4 22.5H8.8M23.2 9.5H24.6M23.2 16H24.6M23.2 22.5H24.6"
            stroke="currentColor"
            strokeOpacity="0.35"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          {/* 柔和播放三角 */}
          <path
            d="M13.6 11.5L21 16L13.6 20.5V11.5Z"
            fill="currentColor"
            fillOpacity="0.22"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinejoin="round"
          />
        </g>
      );

    case 'url':
      return (
        <g className="text-sky-600 dark:text-sky-400">
          {/* 圆角网页地球卡 */}
          <rect
            x="3.6"
            y="4.2"
            width="24.8"
            height="23.6"
            rx="5.5"
            className="fill-sky-50 stroke-sky-200 dark:fill-sky-500/15 dark:stroke-sky-500/35"
            strokeWidth="1.3"
          />
          <circle
            cx="16"
            cy="16"
            r="7.4"
            fill="currentColor"
            fillOpacity="0.12"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <ellipse cx="16" cy="16" rx="3.4" ry="7.4" stroke="currentColor" strokeWidth="1.35" />
          <path d="M8.8 16H23.2" stroke="currentColor" strokeWidth="1.35" />
          <path d="M10.4 12.2C12.2 12.9 14.1 13.2 16 13.2C17.9 13.2 19.8 12.9 21.6 12.2" stroke="currentColor" strokeOpacity="0.55" strokeWidth="1.15" />
          <path d="M10.4 19.8C12.2 19.1 14.1 18.8 16 18.8C17.9 18.8 19.8 19.1 21.6 19.8" stroke="currentColor" strokeOpacity="0.55" strokeWidth="1.15" />
        </g>
      );

    case 'note':
      return (
        <g className="text-amber-700 dark:text-amber-400">
          {/* 暖金笔记本卡片 */}
          <path
            d="M8.6 4.2H23.4C26.16 4.2 28.4 6.44 28.4 9.2V21.5L22.1 27.8H8.6C5.84 27.8 3.6 25.56 3.6 22.8V9.2C3.6 6.44 5.84 4.2 8.6 4.2Z"
            className="fill-amber-50 stroke-amber-200 dark:fill-amber-500/15 dark:stroke-amber-500/35"
            strokeWidth="1.3"
            strokeLinejoin="round"
          />
          {/* 顶部便签装订色带 */}
          <path
            d="M8.6 4.8H23.4C25.8 4.8 27.8 6.8 27.8 9.2V10.4H4.2V9.2C4.2 6.8 6.2 4.8 8.6 4.8Z"
            fill="currentColor"
            fillOpacity="0.18"
          />
          {/* 书写横线 */}
          <path
            d="M9.2 14.8H22.8M9.2 18.6H20.4M9.2 22.4H16.2"
            stroke="currentColor"
            strokeOpacity="0.72"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          {/* 右下折角 */}
          <path
            d="M22.1 27.6V23.3C22.1 22.3 22.9 21.5 23.9 21.5H28.2"
            stroke="currentColor"
            strokeOpacity="0.45"
            strokeWidth="1.25"
            strokeLinejoin="round"
          />
        </g>
      );

    case 'archive':
      return (
        <g className="text-zinc-600 dark:text-zinc-300">
          {/* 压缩归档拉链包 */}
          <rect
            x="3.6"
            y="4.2"
            width="24.8"
            height="23.6"
            rx="5.5"
            className="fill-zinc-100 stroke-zinc-300 dark:fill-zinc-800/80 dark:stroke-zinc-600"
            strokeWidth="1.3"
          />
          {/* 拉链齿轨 */}
          <path
            d="M14.4 7.6H16M16 10.4H17.6M14.4 13.2H16M16 16H17.6"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          {/* 拉链头 */}
          <rect
            x="13.4"
            y="18.6"
            width="5.2"
            height="5.6"
            rx="1.5"
            fill="currentColor"
            fillOpacity="0.18"
            stroke="currentColor"
            strokeWidth="1.45"
          />
          <circle cx="16" cy="21.9" r="0.85" fill="currentColor" />
        </g>
      );

    case 'text':
    default:
      return (
        <FoldedSheet palette={SHEET_PALETTE.text}>
          {/* 标题 + 错落正文行 */}
          <rect x="9.5" y="12.2" width="7.4" height="2" rx="1" fill="currentColor" fillOpacity="0.65" />
          <rect x="9.5" y="16.4" width="13" height="1.6" rx="0.8" fill="currentColor" fillOpacity="0.42" />
          <rect x="9.5" y="19.8" width="13" height="1.6" rx="0.8" fill="currentColor" fillOpacity="0.42" />
          <rect x="9.5" y="23.2" width="8.6" height="1.6" rx="0.8" fill="currentColor" fillOpacity="0.32" />
        </FoldedSheet>
      );
  }
}

interface FileTypeIconProps {
  kind?: FileIconKind;
  mimeType?: string;
  sourceType?: string;
  title?: string;
  size?: number;
  className?: string;
}

/** 16 套原创极简双色文档类型图标（纯矢量图形，兼容浅色 / 深色与 16px~40px 多尺寸） */
export function FileTypeIcon({
  kind,
  mimeType,
  sourceType,
  title,
  size = 30,
  className,
}: FileTypeIconProps) {
  const resolved = kind ?? resolveFileIconKind({ mimeType, sourceType, title });
  const override = useIconSlotOverride(`file:${resolved}`);

  if (override) {
    return <CustomSvgMarkup svg={override.svgContent} size={size} className={className} />;
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={cn('shrink-0 select-none', className)}
    >
      {renderDocumentGlyph(resolved)}
    </svg>
  );
}
