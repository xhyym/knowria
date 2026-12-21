import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

export type ProductIconName =
  | 'chat'
  | 'knowledge'
  | 'collection'
  | 'document'
  | 'image'
  | 'audio'
  | 'video'
  | 'web'
  | 'note'
  | 'chunk'
  | 'embedding'
  | 'search'
  | 'rerank'
  | 'citation'
  | 'pipeline'
  | 'task'
  | 'mindmap'
  | 'workspace'
  | 'sync';

interface ProductIconProps {
  name: ProductIconName;
  size?: number;
  strokeWidth?: number;
  className?: string;
  title?: string;
}

/** Knowria 产品专属线性图标。所有路径继承 currentColor，便于浅色、深色及未来主题色复用。 */
export function ProductIcon({
  name,
  size = 20,
  strokeWidth = 1.75,
  className,
  title,
}: ProductIconProps) {
  const artwork: Record<ProductIconName, ReactNode> = {
    chat: <><path d="M20.5 11.4a7.6 7.6 0 0 1-8 7.3 8.8 8.8 0 0 1-3.4-.7L4 19.5l1.6-4A7 7 0 0 1 4.5 11.4a7.6 7.6 0 0 1 8-7.3 7.6 7.6 0 0 1 8 7.3Z" /><path d="M8.5 11.5h.01M12.5 11.5h.01M16.5 11.5h.01" strokeWidth="2.5" /></>,
    knowledge: <><path d="M12 6.2c-2.4-1.6-5.1-2-8-1.2v13c3-.8 5.7-.4 8 1.2 2.3-1.6 5-2 8-1.2V5c-2.9-.8-5.6-.4-8 1.2Z" /><path d="M12 6.2v13" /><path d="M6.7 8.3c1.2-.2 2.2-.1 3.2.3M17.3 8.3c-1.2-.2-2.2-.1-3.2.3" /></>,
    collection: <><path d="m12 3 8 4.2-8 4.2-8-4.2L12 3Z" /><path d="m4 11.4 8 4.2 8-4.2M4 15.8l8 4.2 8-4.2" /></>,
    document: <><path d="M7 3.8h7l4.5 4.5v12a.9.9 0 0 1-.9.9H7a1 1 0 0 1-1-1v-15a1.4 1.4 0 0 1 1-1.4Z" /><path d="M14 4v5h5M9 13h6M9 16.5h6" /></>,
    image: <><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><circle cx="9" cy="9.5" r="1.5" /><path d="m4.5 17 5-4.5 3.2 2.7 2.4-2 4.9 4.3" /></>,
    audio: <><path d="M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4" /></>,
    video: <><rect x="3.5" y="5.5" width="13" height="13" rx="2" /><path d="m16.5 10 4-2v8l-4-2" /><path d="m9 9 4.5 3-4.5 3V9Z" /></>,
    web: <><circle cx="12" cy="12" r="8.5" /><path d="M3.8 12h16.4M12 3.5c2.2 2.3 3.3 5.1 3.3 8.5s-1.1 6.2-3.3 8.5C9.8 18.2 8.7 15.4 8.7 12s1.1-6.2 3.3-8.5Z" /></>,
    note: <><path d="M6 4.5h12a1 1 0 0 1 1 1v9l-5 5H6a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1Z" /><path d="M14 19.2v-4.7h4.7M8.5 9h7M8.5 12h4" /></>,
    chunk: <><path d="M5 4.5h14M5 9h8M5 13.5h14M5 18h8" /><path d="m16 7 3 2-3 2M8 11.5l-3 2 3 2M16 16l3 2-3 2" /></>,
    embedding: <><circle cx="6" cy="6" r="2" /><circle cx="18" cy="6" r="2" /><circle cx="12" cy="18" r="2" /><path d="m7.7 7.2 3 8.1M16.3 7.2l-3 8.1M8 6h8" /></>,
    search: <><circle cx="10.8" cy="10.8" r="6.5" /><path d="m16 16 4.5 4.5" /><path d="M8 10.8h5.6M10.8 8v5.6" /></>,
    rerank: <><path d="M4 6h8M4 12h12M4 18h6" /><path d="m17 4 3 3-3 3M16 13l-3 3 3 3" /></>,
    citation: <><path d="M10.2 7.2H7.8A3.8 3.8 0 0 0 4 11v5.5h6.2V11H7.4M20 7.2h-2.4A3.8 3.8 0 0 0 13.8 11v5.5H20V11h-2.8" /></>,
    pipeline: <><rect x="3.5" y="4" width="6" height="5" rx="1.2" /><rect x="14.5" y="15" width="6" height="5" rx="1.2" /><circle cx="17.5" cy="6.5" r="3" /><path d="M9.5 6.5h3a2 2 0 0 1 2 2v5a2 2 0 0 0 2 2M6.5 9v6" /></>,
    task: <><rect x="4" y="4" width="16" height="16" rx="2" /><path d="m7.5 9 1.5 1.5L11.5 8M13.5 9.5h3M7.5 15l1.5 1.5 2.5-2.5M13.5 15.5h3" /></>,
    mindmap: <><circle cx="12" cy="12" r="3" /><circle cx="5" cy="5" r="1.8" /><circle cx="19" cy="5" r="1.8" /><circle cx="5" cy="19" r="1.8" /><circle cx="19" cy="19" r="1.8" /><path d="m9.9 9.9-3.6-3.6M14.1 9.9l3.6-3.6M9.9 14.1l-3.6 3.6M14.1 14.1l3.6 3.6" /></>,
    workspace: <><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><path d="M3.5 9h17M8 9v10.5M6.2 6.7h.01M8.2 6.7h.01" /></>,
    sync: <><path d="M20 7v5h-5M4 17v-5h5" /><path d="M5.8 9a7 7 0 0 1 11.5-2L20 9M4 15l2.7 2a7 7 0 0 0 11.5-2" /></>,
  };

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={title ? undefined : true}
      aria-label={title}
      role={title ? 'img' : undefined}
      className={cn('shrink-0', className)}
    >
      {artwork[name]}
    </svg>
  );
}
