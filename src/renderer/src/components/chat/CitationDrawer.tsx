import { X } from 'lucide-react';
import { Button, Progress, Tag } from 'tdesign-react';
import { cn } from '../../lib/cn';
import type { CitationItem } from '../../types/workspace';
import { FileTypeIcon } from '../icons/FileTypeIcon';
import { ProductIcon } from '../icons/ProductIcon';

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
    <aside className="flex h-full w-[min(380px,90vw)] shrink-0 flex-col border-l border-line bg-sidebar/55">
      <div className="flex h-[54px] shrink-0 items-center justify-between border-b border-line px-4">
        <div className="flex items-center gap-2 text-body font-medium text-ink">
          <ProductIcon name="citation" size={16} className="text-secondary" />
          <span>参考来源</span>
          <Tag size="small" variant="light">
            {citations.length}
          </Tag>
        </div>
        <Button
          variant="text"
          shape="square"
          size="small"
          onClick={onClose}
          aria-label="关闭溯源面板"
          icon={<X size={16} className="text-secondary" />}
        />
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {citations.map((item) => {
          const isActive = activeIndex === item.index;
          const pct = Math.round(Math.max(0, Math.min(100, item.score * 100)));
          return (
            <button
              key={`${item.chunkId}-${item.index}`}
              type="button"
              onClick={() => onSelectIndex(item.index)}
              className={cn(
                'block w-full rounded-xl border p-4 text-left transition-all',
                isActive
                  ? 'border-ink/40 bg-surface shadow-sm'
                  : 'border-line bg-surface hover:border-line-strong',
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={cn(
                      'inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-md px-1 text-label font-semibold',
                      isActive ? 'bg-accent text-accent-fg' : 'bg-subtle text-ink',
                    )}
                  >
                    {item.index}
                  </span>
                  <FileTypeIcon title={item.documentTitle} size={22} />
                  <span className="truncate text-body font-medium text-ink">
                    {item.documentTitle}
                  </span>
                </div>
                <span className="shrink-0 text-label tabular-nums text-muted">
                  片段 #{item.chunkIndex + 1}
                </span>
              </div>

              <p className="mt-3 whitespace-pre-wrap text-body-sm leading-relaxed text-secondary">
                {item.content}
              </p>

              <div className="mt-3.5 space-y-1.5 border-t border-line pt-3">
                <div className="flex items-center justify-between gap-2 text-label">
                  <span className="font-medium text-ink">综合相关度 {pct}%</span>
                  <div className="flex items-center gap-1.5">
                    {item.vectorScore !== undefined && (
                      <Tag size="small" variant="light">
                        向量 {(item.vectorScore * 100).toFixed(0)}%
                      </Tag>
                    )}
                    {item.rerankScore !== undefined && (
                      <Tag size="small" variant="light">
                        重排 {(item.rerankScore * 100).toFixed(0)}%
                      </Tag>
                    )}
                  </div>
                </div>
                <Progress
                  percentage={pct}
                  size="small"
                  label={false}
                  color="var(--text-ink)"
                />
              </div>
            </button>
          );
        })}
      </div>
    </aside>
  );
}
