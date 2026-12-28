import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Columns2, FileText, Loader2 } from 'lucide-react';
import { PptxViewer, type SlideHandle } from '@aiden0z/pptx-renderer';
import { cn } from '../../lib/cn';

interface PptxWebPreviewProps {
  data: ArrayBuffer;
  page: number; // 1-based
  onPageChange: (page: number) => void;
  onTotalPages: (total: number) => void;
  zoomPercent: number; // 100 = 适应宽度（fitMode: contain 的基准缩放）
  fitToWidth: boolean;
  layoutMode: 'single' | 'list';
  onLayoutModeChange: (mode: 'single' | 'list') => void;
}

export function PptxWebPreview({
  data,
  page,
  onPageChange,
  onTotalPages,
  zoomPercent,
  layoutMode,
  onLayoutModeChange,
}: PptxWebPreviewProps) {
  const mainRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<PptxViewer | null>(null);
  const thumbContainerRef = useRef<HTMLDivElement | null>(null);
  const handlesRef = useRef<SlideHandle[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [totalSlides, setTotalSlides] = useState(0);

  // 初始化加载 PPTX（只在 data 变化时重新解析）
  useEffect(() => {
    let disposed = false;
    let viewer: PptxViewer | null = null;
    setLoading(true);
    setError(null);

    (async () => {
      try {
        if (!mainRef.current) return;
        const v = new PptxViewer(mainRef.current, {
          fitMode: 'contain',
          zoomPercent: 100,
          pdfjs: false,
          externalMedia: 'block',
        });
        viewer = v;
        viewerRef.current = v;
        await v.open(data.slice(0), { renderMode: 'slide', lazyMedia: true, lazySlides: true });
        if (disposed) { v.destroy(); return; }
        const count = v.slideCount || 0;
        setTotalSlides(count);
        onTotalPages(count);
        setLoading(false);
      } catch (err) {
        if (!disposed) {
          setLoading(false);
          setError(err instanceof Error ? err.message : 'PPT 渲染失败');
        }
      }
    })();

    return () => {
      disposed = true;
      for (const h of handlesRef.current) { try { h.dispose(); } catch { /* ignore */ } }
      handlesRef.current = [];
      try { viewer?.destroy(); } catch { /* ignore */ }
      viewerRef.current = null;
    };
  }, [data]);

  // 渲染主区域（单页模式跟随 page，连续模式渲染 list）
  useEffect(() => {
    const v = viewerRef.current;
    if (!v || loading || totalSlides <= 0) return;
    let cancelled = false;

    (async () => {
      try {
        v.setFitMode('contain');
        if (layoutMode === 'single') {
          await v.renderSlide(Math.max(0, Math.min(totalSlides - 1, page - 1)));
          if (!cancelled) await v.setZoom(Math.max(30, Math.min(300, zoomPercent)));
        } else {
          await v.renderList({ showSlideLabels: true, initialSlides: 8 });
          if (!cancelled) await v.setZoom(Math.max(30, Math.min(200, zoomPercent)));
        }
      } catch (err) {
        if (!cancelled) console.warn('[PptxWebPreview] render error:', err);
      }
    })();

    return () => { cancelled = true; };
  }, [loading, totalSlides, layoutMode, page, zoomPercent]);

  // 单页模式下外部页码变化时确保同步（renderSlide 由上面的 effect 统一处理）

  // 渲染缩略图栏（在 totalSlides 与 zoomPercent 无关时绘制一次矢量缩略图）
  useEffect(() => {
    const v = viewerRef.current;
    const tc = thumbContainerRef.current;
    if (!v || !tc || loading || totalSlides <= 0) return;
    for (const h of handlesRef.current) { try { h.dispose(); } catch { /* ignore */ } }
    handlesRef.current = [];
    tc.innerHTML = '';

    const cards: HTMLDivElement[] = [];
    for (let i = 0; i < totalSlides; i++) {
      const card = document.createElement('div');
      card.className = 'pptx-thumb-card';
      const label = document.createElement('div');
      label.className = 'mb-1 px-0.5 text-[10px] font-medium text-zinc-500';
      label.textContent = String(i + 1);
      const box = document.createElement('div');
      box.style.position = 'relative';
      box.style.width = '96px';
      box.style.overflow = 'hidden';
      box.style.borderRadius = '4px';
      box.style.background = '#fff';
      box.style.boxShadow = '0 0 0 1px rgba(15,23,42,0.08)';
      card.appendChild(label);
      card.appendChild(box);
      tc.appendChild(card);
      cards.push(card);

      const handle = v.renderThumbnailToContainer(i, box, { width: 96 });
      if (handle) handlesRef.current.push(handle);
    }

    // 高亮当前激活缩略图
    const updateActive = () => {
      cards.forEach((c, idx) => {
        if (idx === page - 1) {
          c.style.outline = '2px solid var(--brand-primary, #5b4ce6)';
          c.style.outlineOffset = '2px';
          c.style.borderRadius = '6px';
          c.style.background = 'rgba(91,76,230,0.06)';
        } else {
          c.style.outline = 'none';
          c.style.background = 'transparent';
        }
      });
    };
    updateActive();
    tc.dataset.activeUpdater = '1';
    return () => {
      for (const h of handlesRef.current) { try { h.dispose(); } catch { /* ignore */ } }
      handlesRef.current = [];
    };
  }, [loading, totalSlides]);

  // 单独同步缩略图高亮（不重新画缩略图）
  useEffect(() => {
    const tc = thumbContainerRef.current;
    if (!tc) return;
    Array.from(tc.children).forEach((node, idx) => {
      const el = node as HTMLElement;
      if (idx === page - 1) {
        el.style.outline = '2px solid var(--brand-primary, #5b4ce6)';
        el.style.outlineOffset = '2px';
        el.style.borderRadius = '6px';
        el.style.background = 'rgba(91,76,230,0.06)';
      } else {
        el.style.outline = 'none';
        el.style.background = 'transparent';
      }
    });
  }, [page]);

  const handleThumbClick = (idx: number) => {
    onPageChange(idx + 1);
    if (layoutMode === 'list') {
      void viewerRef.current?.goToSlide(idx);
    }
  };

  if (error) {
    return <div className="flex h-full items-center justify-center p-6 text-center text-body-sm text-danger">{error}</div>;
  }

  return (
    <div className="flex h-full flex-col bg-[#f3f4f8]">
      {/* 浮动工具条（只有单页/连续切换 + 页码，缩放由外层统一控制） */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-zinc-200 bg-white px-3">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onLayoutModeChange('single')}
            title="单页模式"
            className={cn('flex h-6.5 w-7 items-center justify-center rounded-md', layoutMode === 'single' ? 'bg-brand-soft text-brand-fg' : 'text-zinc-500 hover:bg-hover')}
          >
            <FileText size={13} />
          </button>
          <button
            type="button"
            onClick={() => onLayoutModeChange('list')}
            title="连续滚动全部幻灯片"
            className={cn('flex h-6.5 w-7 items-center justify-center rounded-md', layoutMode === 'list' ? 'bg-brand-soft text-brand-fg' : 'text-zinc-500 hover:bg-hover')}
          >
            <Columns2 size={13} />
          </button>
        </div>
        <div className="flex items-center gap-1.5 text-caption text-zinc-600">
          <button type="button" disabled={page <= 1} onClick={() => onPageChange(page - 1)} className="rounded p-1 hover:bg-hover disabled:opacity-30" aria-label="上一页幻灯片"><ChevronLeft size={14} /></button>
          <span className="tabular-nums">{page} / {totalSlides || '…'}</span>
          <button type="button" disabled={page >= totalSlides} onClick={() => onPageChange(page + 1)} className="rounded p-1 hover:bg-hover disabled:opacity-30" aria-label="下一页幻灯片"><ChevronRight size={14} /></button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* 左侧缩略图导航 */}
        {totalSlides > 0 && (
          <div className="hidden w-[128px] shrink-0 flex-col items-center gap-2.5 overflow-y-auto border-r border-zinc-200 bg-white/80 px-3 py-3 sm:flex">
            <div ref={thumbContainerRef} className="flex flex-col items-center gap-2.5 [&_.pptx-thumb-card]:cursor-pointer" onClick={(e) => {
              let node = e.target as HTMLElement | null;
              while (node && node !== thumbContainerRef.current) {
                if (node.classList?.contains('pptx-thumb-card')) {
                  const idx = Array.from(thumbContainerRef.current!.children).indexOf(node);
                  if (idx >= 0) handleThumbClick(idx);
                  return;
                }
              }
            }} />
          </div>
        )}

        {/* 主舞台 */}
        <div className={cn('relative min-w-0 flex-1 overflow-auto p-4 sm:p-6', layoutMode === 'single' && 'flex flex-col items-center justify-start')}>
          {loading && (
            <div className="absolute inset-0 z-10 flex items-center justify-center gap-2 bg-white/70 text-body-sm text-muted backdrop-blur-[1px]">
              <Loader2 size={20} className="animate-spin text-brand" />
              <span>正在加载…</span>
            </div>
          )}
          <div
            ref={mainRef}
            className={cn(
              'w-full',
              layoutMode === 'single'
                ? '[&_.pptx-slide-wrapper]:mx-auto [&_.pptx-slide-wrapper]:shadow-[0_10px_30px_-12px_rgba(15,23,42,0.25),0_0_0_1px_rgba(15,23,42,0.06)]'
                : 'space-y-4',
            )}
          />
        </div>
      </div>
    </div>
  );
}
