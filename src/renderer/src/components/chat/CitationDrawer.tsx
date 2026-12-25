import { motion } from 'framer-motion';
import { useEffect, useRef } from 'react';
import { BookOpen, Eye, X } from 'lucide-react';
import { cn } from '../../lib/cn';
import { DRAWER_RIGHT_VARIANTS } from '../../lib/motion';
import type { CitationItem } from '../../types/workspace';
import { FileTypeIcon } from '../icons/FileTypeIcon';

interface CitationDrawerProps {
  citations: CitationItem[];
  activeIndex: number | null;
  onSelectIndex: (index: number) => void;
  onPreviewDocument?: (citation: CitationItem) => void;
  onClose: () => void;
}

export function CitationDrawer({
  citations,
  activeIndex,
  onSelectIndex,
  onPreviewDocument,
  onClose,
}: CitationDrawerProps) {
  const activeCardRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    activeCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [activeIndex]);

  return (
    <motion.aside
      variants={DRAWER_RIGHT_VARIANTS}
      initial="hidden"
      animate="visible"
      exit="exit"
      className="flex h-full w-[min(390px,90vw)] shrink-0 flex-col border-l border-line bg-sidebar/55"
    >
      <div className="flex h-[52px] shrink-0 items-center justify-between border-b border-line px-4">
        <div className="flex items-center gap-2 text-body-sm font-semibold text-ink">
          <BookOpen size={15} className="text-secondary" />
          <span>参考来源</span>
          <span className="rounded-md bg-subtle px-1.5 py-0.5 text-micro tabular-nums text-muted">
            {citations.length}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭溯源面板"
          className="flex h-7 w-7 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-hover hover:text-ink"
        >
          <X size={15} />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3.5">
        {citations.map((item) => {
          const isActive = activeIndex === item.index;
          const pct = Math.round(Math.max(0, Math.min(100, item.score * 100)));
          return (
            <div
              key={`${item.chunkId}-${item.index}`}
              ref={isActive ? activeCardRef : undefined}
              role="button"
              tabIndex={0}
              onClick={() => onSelectIndex(item.index)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onSelectIndex(item.index);
                }
              }}
              className={cn(
                'block w-full cursor-pointer rounded-xl border p-3.5 text-left transition-all',
                isActive
                  ? 'border-ink/40 bg-surface shadow-sm'
                  : 'border-line bg-surface hover:border-line-strong',
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={cn(
                      'inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-md px-1 text-micro font-semibold tabular-nums',
                      isActive ? 'bg-accent text-accent-fg' : 'bg-subtle text-ink',
                    )}
                  >
                    {item.index}
                  </span>
                  <FileTypeIcon title={item.documentTitle} size={20} />
                  <span className="truncate text-body-sm font-medium text-ink" title={item.documentTitle}>
                    {item.documentTitle}
                  </span>
                </div>
                <span className="shrink-0 text-micro tabular-nums text-muted">
                  片段 #{item.chunkIndex + 1}
                </span>
              </div>
              {item.knowledgeBaseName && (
                <div className="mt-1.5 flex items-center gap-1 text-micro text-muted">
                  <span className="rounded bg-brand-soft px-1.5 py-0.5 text-brand-fg">{item.knowledgeBaseName}</span>
                </div>
              )}

              <p className="mt-2.5 whitespace-pre-wrap text-label leading-relaxed text-secondary">
                {item.content}
              </p>

              <div className="mt-3 space-y-2 border-t border-line/80 pt-2.5">
                <div className="flex items-center justify-between gap-2 text-micro">
                  <span className="font-medium tabular-nums text-ink">综合相关度 {pct}%</span>
                  <div className="flex items-center gap-1.5 text-muted">
                    {item.vectorScore !== undefined && (
                      <span className="rounded bg-subtle px-1.5 py-0.5 tabular-nums">
                        向量 {(item.vectorScore * 100).toFixed(0)}%
                      </span>
                    )}
                    {item.rerankScore !== undefined && (
                      <span className="rounded bg-subtle px-1.5 py-0.5 tabular-nums">
                        重排 {(item.rerankScore * 100).toFixed(0)}%
                      </span>
                    )}
                  </div>
                </div>
                <div className="h-1 w-full overflow-hidden rounded-full bg-subtle">
                  <div
                    className="h-full rounded-full bg-ink/80 transition-all"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                {onPreviewDocument && (
                  <div className="flex justify-end pt-0.5">
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        onPreviewDocument(item);
                      }}
                      className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-canvas px-2.5 text-micro font-medium text-secondary transition-colors hover:border-line-strong hover:text-ink"
                    >
                      <Eye size={12} />
                      <span>预览原文档</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </motion.aside>
  );
}
