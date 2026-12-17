import { BookOpen, FileText, X } from 'lucide-react';
import { cn } from '../../lib/cn';
import type { CitationItem } from '../../types/workspace';

interface CitationDrawerProps {
  citations: CitationItem[];
  activeIndex: number | null;
  onSelectIndex: (index: number) => void;
  onClose: () => void;
}

export function CitationDrawer({
  citations,
  activeIndex,
  onSelectIndex,
  onClose,
}: CitationDrawerProps) {
  return (
    <aside className="flex h-full w-[356px] shrink-0 flex-col border-l border-line bg-sidebar/60">
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-line px-4">
        <div className="flex items-center gap-2 text-[13px] font-medium text-ink">
          <BookOpen size={14} strokeWidth={1.8} className="text-secondary" />
          <span>引用溯源</span>
          <span className="rounded bg-subtle px-1.5 py-0.5 text-[11px] tabular-nums text-muted">
            {citations.length}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭溯源面板"
          className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-ink"
        >
          <X size={15} />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3.5">
        {citations.map((item) => {
          const isActive = activeIndex === item.index;
          return (
            <button
              key={`${item.chunkId}-${item.index}`}
              type="button"
              onClick={() => onSelectIndex(item.index)}
              className={cn(
                'block w-full rounded-xl border p-3.5 text-left transition-colors',
                isActive
                  ? 'border-ink/40 bg-surface shadow-[0_2px_10px_rgba(0,0,0,0.04)]'
                  : 'border-line bg-surface/80 hover:border-line-strong hover:bg-surface',
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-accent text-[11px] font-semibold text-accent-fg">
                    {item.index}
                  </span>
                  <FileText size={13} className="shrink-0 text-muted" />
                  <span className="truncate text-[12.5px] font-medium text-ink">
                    {item.documentTitle}
                  </span>
                </div>
                <span className="shrink-0 text-[11px] tabular-nums text-muted">
                  #{item.chunkIndex + 1}
                </span>
              </div>

              <p className="mt-2.5 text-[12.5px] leading-relaxed whitespace-pre-wrap text-secondary">
                {item.content}
              </p>

              <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums text-muted">
                <span className="rounded bg-subtle px-1.5 py-0.5 text-secondary">
                  综合 {(item.score * 100).toFixed(1)}%
                </span>
                {item.vectorScore !== undefined && (
                  <span className="rounded bg-subtle px-1.5 py-0.5">
                    向量 {(item.vectorScore * 100).toFixed(1)}%
                  </span>
                )}
                {item.rerankScore !== undefined && (
                  <span className="rounded bg-subtle px-1.5 py-0.5">
                    Rerank {(item.rerankScore * 100).toFixed(1)}%
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </aside>
  );
}
