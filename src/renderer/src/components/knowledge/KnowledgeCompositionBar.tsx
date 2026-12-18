import { cn } from '../../lib/cn';
import type { KnowledgeDocument } from '../../types/workspace';

export type KnowledgeCategoryFilter = 'all' | 'document' | 'image' | 'media' | 'web_note';

export function classifyDocumentCategory(doc: KnowledgeDocument): Exclude<KnowledgeCategoryFilter, 'all'> {
  if (doc.sourceType === 'url' || doc.sourceType === 'note') return 'web_note';
  const mime = doc.mimeType.toLowerCase();
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('audio/') || mime.startsWith('video/')) return 'media';
  return 'document';
}

interface KnowledgeCompositionBarProps {
  documents: KnowledgeDocument[];
  activeFilter: KnowledgeCategoryFilter;
  onChangeFilter: (filter: KnowledgeCategoryFilter) => void;
}

const SEGMENTS: Array<{
  id: Exclude<KnowledgeCategoryFilter, 'all'>;
  label: string;
  barClass: string;
  dotClass: string;
}> = [
  { id: 'document', label: '文档与代码', barClass: 'bg-zinc-800 dark:bg-zinc-200', dotClass: 'bg-zinc-800 dark:bg-zinc-200' },
  { id: 'image', label: '图片画廊', barClass: 'bg-violet-500', dotClass: 'bg-violet-500' },
  { id: 'media', label: '音频与视频', barClass: 'bg-amber-500', dotClass: 'bg-amber-500' },
  { id: 'web_note', label: '网页与笔记', barClass: 'bg-sky-500', dotClass: 'bg-sky-500' },
];

/** 知识构成微图表（分段占比条 + 一键按类型筛选） */
export function KnowledgeCompositionBar({
  documents,
  activeFilter,
  onChangeFilter,
}: KnowledgeCompositionBarProps) {
  if (documents.length === 0) return null;

  const counts: Record<Exclude<KnowledgeCategoryFilter, 'all'>, number> = {
    document: 0,
    image: 0,
    media: 0,
    web_note: 0,
  };
  for (const doc of documents) {
    counts[classifyDocumentCategory(doc)] += 1;
  }
  const total = documents.length;

  return (
    <div className="rounded-xl border border-line bg-surface px-4 py-3">
      {/* macOS 风格分段占比条 */}
      <div className="flex h-2 w-full overflow-hidden rounded-full bg-subtle">
        {SEGMENTS.map((seg) => {
          const count = counts[seg.id];
          if (count === 0) return null;
          const pct = (count / total) * 100;
          const dimmed = activeFilter !== 'all' && activeFilter !== seg.id;
          return (
            <button
              key={seg.id}
              type="button"
              onClick={() => onChangeFilter(activeFilter === seg.id ? 'all' : seg.id)}
              title={`${seg.label}：${count} 份（${Math.round(pct)}%）`}
              style={{ width: `${pct}%` }}
              className={cn(
                'h-full transition-opacity first:rounded-l-full last:rounded-r-full',
                seg.barClass,
                dimmed ? 'opacity-25' : 'opacity-90 hover:opacity-100',
              )}
            />
          );
        })}
      </div>

      {/* 可点击筛选图例 */}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => onChangeFilter('all')}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[12px] transition-colors',
            activeFilter === 'all'
              ? 'bg-active font-medium text-ink'
              : 'text-muted hover:bg-hover hover:text-ink',
          )}
        >
          <span>全部</span>
          <span className="tabular-nums opacity-75">{total}</span>
        </button>

        {SEGMENTS.map((seg) => {
          const count = counts[seg.id];
          const isSelected = activeFilter === seg.id;
          return (
            <button
              key={seg.id}
              type="button"
              disabled={count === 0 && !isSelected}
              onClick={() => onChangeFilter(isSelected ? 'all' : seg.id)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[12px] transition-colors disabled:opacity-40',
                isSelected
                  ? 'bg-active font-medium text-ink'
                  : 'text-secondary hover:bg-hover hover:text-ink',
              )}
            >
              <span className={cn('h-2 w-2 rounded-full', seg.dotClass)} />
              <span>{seg.label}</span>
              <span className="tabular-nums text-muted">{count}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
