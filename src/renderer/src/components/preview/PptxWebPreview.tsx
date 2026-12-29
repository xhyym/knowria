import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { PptxViewer } from '@aiden0z/pptx-renderer';

interface PptxWebPreviewProps {
  data: ArrayBuffer;
  page: number; // 1-based
  onPageChange: (page: number) => void;
  onTotalPages: (total: number) => void;
  zoomPercent: number;
  fitToWidth: boolean;
  layoutMode: 'single' | 'list' | 'grid';
  onLayoutModeChange: (mode: 'single' | 'list' | 'grid') => void;
  thumbnailsOpen: boolean;
}

interface DisposableHandle {
  dispose?: () => void;
}

function disposeHandles(handles: DisposableHandle[]) {
  for (const h of handles) { try { h.dispose?.(); } catch { /* ignore */ } }
}

export function PptxWebPreview({
  data,
  page,
  onPageChange,
  onTotalPages,
  zoomPercent,
  fitToWidth,
  layoutMode,
  onLayoutModeChange,
  thumbnailsOpen,
}: PptxWebPreviewProps) {
  const hostRef = useRef<HTMLDivElement | null>(null); // 给 PptxViewer 提供解析宿主的隐藏节点
  const stageRef = useRef<HTMLDivElement | null>(null); // 主舞台滚动容器
  const stageInnerRef = useRef<HTMLDivElement | null>(null); // 内层居中挂载盒
  const thumbRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<PptxViewer | null>(null);
  const mainHandlesRef = useRef<DisposableHandle[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [totalSlides, setTotalSlides] = useState(0);
  const [aspectRatio, setAspectRatio] = useState(16 / 9);
  const [viewportWidth, setViewportWidth] = useState(560);

  // 解析 PPTX（一次）
  useEffect(() => {
    let disposed = false;
    let viewer: PptxViewer | null = null;
    setLoading(true);
    setError(null);
    setTotalSlides(0);

    (async () => {
      try {
        const host = hostRef.current;
        if (!host) return;
        const v = new PptxViewer(host, {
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
        if (v.slideWidth > 0 && v.slideHeight > 0) setAspectRatio(v.slideWidth / v.slideHeight);
        onTotalPages(count);
        setLoading(false);
      } catch (err) {
        if (!disposed) {
          setLoading(false);
          setError(err instanceof Error ? err.message : 'PPT 解析失败');
        }
      }
    })();

    return () => {
      disposed = true;
      disposeHandles(mainHandlesRef.current);
      mainHandlesRef.current = [];
      try { viewer?.destroy(); } catch { /* ignore */ }
      viewerRef.current = null;
    };
  }, [data]);

  // 监听舞台可视宽度用于自适应（只缩不放）
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return undefined;
    const measure = () => {
      const w = el.clientWidth - 48; // 扣除左右各 24px 内边距
      if (w > 0) setViewportWidth(w);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [loading, thumbnailsOpen, layoutMode]);

  const naturalWidthPx = 960; // 16:9 基准像素宽度
  const fitScale = Math.min(1, viewportWidth / naturalWidthPx);
  const scaleFactor = fitToWidth
    ? Math.max(0.2, Math.min(3, fitScale * (zoomPercent / 100)))
    : Math.max(0.2, Math.min(3, zoomPercent / 100));

  // 主舞台：单页 / 连续滚动，均使用 renderThumbnailToContainer 的精确像素盒（不会裁切或横向溢出）
  useEffect(() => {
    const v = viewerRef.current;
    const stage = stageInnerRef.current;
    if (!v || !stage || loading || totalSlides <= 0) return undefined;
    disposeHandles(mainHandlesRef.current);
    mainHandlesRef.current = [];
    stage.innerHTML = '';

    if (layoutMode === 'grid') return undefined;

    const targetWidth = Math.round(naturalWidthPx * scaleFactor);
    const indices = layoutMode === 'single'
      ? [Math.max(0, Math.min(totalSlides - 1, page - 1))]
      : Array.from({ length: totalSlides }, (_, i) => i);

    for (const idx of indices) {
      const item = document.createElement('div');
      item.dataset.pptxStageSlide = String(idx + 1);
      item.className = 'mx-auto flex flex-col items-center';
      const box = document.createElement('div');
      box.style.cssText = `width:${targetWidth}px;height:${Math.round(targetWidth / aspectRatio)}px;overflow:hidden;border:1px solid rgba(0,0,0,0.06);box-shadow:0 4px 16px rgba(0,0,0,0.05);background:#fff;margin:0 auto;`;
      item.appendChild(box);
      if (layoutMode === 'list') {
        const label = document.createElement('div');
        label.className = 'mt-1.5 text-[11px] tabular-nums text-neutral-500';
        label.textContent = `${idx + 1} / ${totalSlides}`;
        item.appendChild(label);
      }
      stage.appendChild(item);
      const h = v.renderThumbnailToContainer(idx, box, { width: targetWidth });
      if (h) mainHandlesRef.current.push(h as DisposableHandle);
    }

    return () => {
      disposeHandles(mainHandlesRef.current);
      mainHandlesRef.current = [];
    };
  }, [loading, totalSlides, layoutMode, page, scaleFactor, aspectRatio]);

  // 左侧缩略图栏（开关打开时绘制）
  useEffect(() => {
    if (!thumbnailsOpen || loading || totalSlides <= 0 || layoutMode === 'grid') return undefined;
    const tc = thumbRef.current;
    const v = viewerRef.current;
    if (!tc || !v) return undefined;
    tc.innerHTML = '';
    const handles: DisposableHandle[] = [];
    for (let i = 0; i < totalSlides; i++) {
      const card = document.createElement('div');
      card.dataset.thumbIndex = String(i);
      card.className = 'cursor-pointer rounded-lg p-1.5 transition-colors';
      const label = document.createElement('div');
      label.className = 'mb-1 text-center text-[10px] font-medium text-neutral-500';
      label.textContent = String(i + 1);
      const box = document.createElement('div');
      box.style.cssText = 'width:88px;height:50px;overflow:hidden;border:1px solid rgba(0,0,0,0.1);background:#fff;margin:0 auto;';
      card.appendChild(box);
      card.appendChild(label);
      tc.appendChild(card);
      const h = v.renderThumbnailToContainer(i, box, { width: 88 });
      if (h) handles.push(h as DisposableHandle);
    }
    return () => disposeHandles(handles);
  }, [thumbnailsOpen, loading, totalSlides, layoutMode]);

  // 缩略图高亮同步
  useEffect(() => {
    const tc = thumbRef.current;
    if (!tc) return;
    Array.from(tc.children).forEach(node => {
      const el = node as HTMLElement;
      const idx = Number(el.dataset.thumbIndex);
      el.style.background = idx === page - 1 ? 'rgba(91,76,230,0.09)' : 'transparent';
      el.style.outline = idx === page - 1 ? '1px solid rgba(91,76,230,0.45)' : 'none';
    });
  }, [page, thumbnailsOpen]);

  // 网格总览
  useEffect(() => {
    if (layoutMode !== 'grid' || loading || totalSlides <= 0) return undefined;
    const container = gridRef.current;
    const v = viewerRef.current;
    if (!container || !v) return undefined;
    const handles: DisposableHandle[] = [];
    const cards = Array.from(container.querySelectorAll<HTMLElement>('[data-grid-box]'));
    cards.forEach((box, i) => {
      const w = Math.max(120, Math.floor(box.clientWidth || 200));
      box.style.width = `${w}px`;
      box.style.height = `${Math.round(w / aspectRatio)}px`;
      const h = v.renderThumbnailToContainer(i, box, { width: w });
      if (h) handles.push(h as DisposableHandle);
    });
    return () => disposeHandles(handles);
  }, [layoutMode, loading, totalSlides, aspectRatio, viewportWidth]);

  if (error) {
    return <div className="flex h-full items-center justify-center bg-[#f7f7f8] p-6 text-center text-body-sm text-danger">{error}</div>;
  }

  return (
    <div className="flex h-full flex-col bg-[#f7f7f8]">
      {/* 隐藏的 PptxViewer 宿主（零尺寸挂载避免干扰舞台） */}
      <div ref={hostRef} style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden', pointerEvents: 'none' }} aria-hidden="true" />

      <div className="relative flex min-h-0 flex-1">
        {thumbnailsOpen && totalSlides > 0 && layoutMode !== 'grid' && (
          <div
            className="w-[112px] shrink-0 space-y-1 overflow-y-auto border-r border-neutral-200 bg-white px-2 py-2.5"
            onClick={(e) => {
              let node = e.target as HTMLElement | null;
              while (node && node !== e.currentTarget) {
                if (node.dataset?.thumbIndex !== undefined) {
                  onPageChange(Number(node.dataset.thumbIndex) + 1);
                  if (layoutMode === 'list') {
                    const target = stageRef.current?.querySelector(`[data-pptx-stage-slide="${Number(node.dataset.thumbIndex) + 1}"]`);
                    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }
                  return;
                }
              }
            }}
          >
            <div ref={thumbRef} />
          </div>
        )}

        <div className="relative min-w-0 flex-1 overflow-auto">
          {loading && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-[#f7f7f8]">
              <Loader2 size={22} className="animate-spin text-brand-fg" />
            </div>
          )}

          {layoutMode === 'grid' ? (
            <div className="px-6 py-6">
              <div ref={gridRef} className="grid grid-cols-2 gap-4">
                {Array.from({ length: totalSlides }, (_, i) => (
                  <div
                    key={i}
                    className="group cursor-pointer"
                    onClick={() => { onLayoutModeChange('single'); onPageChange(i + 1); }}
                  >
                    <div data-grid-box={i} className="mx-auto overflow-hidden bg-white shadow-[0_4px_16px_rgba(0,0,0,0.05)] ring-1 ring-black/[0.08] transition-shadow group-hover:ring-2 group-hover:ring-brand/50" />
                    <div className="mt-1.5 text-center text-[11px] tabular-nums text-neutral-500">{i + 1}</div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div
              ref={stageRef}
              className="min-h-full w-full overflow-auto px-6 py-6"
              onScroll={(e) => {
                if (layoutMode !== 'list') return;
                const el = e.currentTarget;
                const slides = el.querySelectorAll<HTMLElement>('[data-pptx-stage-slide]');
                const elRect = el.getBoundingClientRect();
                let best = page;
                let bestDist = Infinity;
                slides.forEach(s => {
                  const r = s.getBoundingClientRect();
                  const dist = Math.abs(r.top - elRect.top - 24);
                  if (dist < bestDist) { bestDist = dist; best = Number(s.dataset.pptxStageSlide); }
                });
                if (best !== page) onPageChange(best);
              }}
            >
              <div ref={stageInnerRef} className="mx-auto flex w-max min-w-full flex-col items-center gap-6" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
