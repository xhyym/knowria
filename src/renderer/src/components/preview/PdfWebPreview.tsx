import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ChevronsDownUp, ChevronsUpDown, Loader2, Minus, PanelLeft, Plus, Search, X } from 'lucide-react';
import 'pdfjs-dist/web/pdf_viewer.css';
import { cn } from '../../lib/cn';
import { SelectionQuoteButton } from './SelectionQuoteButton';

interface PdfPageProxy {
  getViewport(opts: { scale: number }): { width: number; height: number };
  render(params: { canvasContext: CanvasRenderingContext2D; canvas?: HTMLCanvasElement | null; viewport: unknown }): { promise: Promise<void>; cancel?: () => void };
  getTextContent(): Promise<{ items: Array<{ str?: string }> }>;
}

interface PdfDocProxy {
  numPages: number;
  getPage(n: number): Promise<PdfPageProxy>;
}

interface PdfSearchMatch {
  page: number;
  snippet: string;
}

let pdfjsPromise: Promise<typeof import('pdfjs-dist')> | null = null;
function loadPdfJs() {
  if (!pdfjsPromise) pdfjsPromise = import('pdfjs-dist');
  return pdfjsPromise;
}

const ZOOM_PRESETS = [0.3, 0.4, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];

interface PdfWebPreviewProps {
  data: Uint8Array;
  fileName: string;
  page: number;
  onPageChange: (page: number) => void;
  onTotalPages: (total: number) => void;
  zoomPercent: number;
  onZoomChange: (zoom: number) => void;
  fitToWidth: boolean;
  onFitToWidthChange: (fit: boolean) => void;
  thumbnailsOpen: boolean;
  onThumbnailsOpenChange: (open: boolean) => void;
  searchOpen: boolean;
  onSearchOpenChange: (open: boolean) => void;
}

export function PdfWebPreview({
  data,
  fileName,
  page,
  onPageChange,
  onTotalPages,
  zoomPercent,
  onZoomChange,
  fitToWidth,
  onFitToWidthChange,
  thumbnailsOpen,
  onThumbnailsOpenChange,
  searchOpen,
  onSearchOpenChange,
}: PdfWebPreviewProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const pagesWrapRef = useRef<HTMLDivElement | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PdfDocProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [continuous, setContinuous] = useState(true);
  const [viewportWidth, setViewportWidth] = useState(640);
  const [pageInput, setPageInput] = useState(String(page));

  // 搜索
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [matches, setMatches] = useState<PdfSearchMatch[]>([]);
  const [activeMatchIdx, setActiveMatchIdx] = useState(-1);
  const pageTextCacheRef = useRef<Map<number, string>>(new Map());

  useEffect(() => {
    let cancelled = false;
    let loadingTask: { destroy: () => Promise<void> } | null = null;
    setLoading(true);
    setError(null);
    setPdfDoc(null);
    pageTextCacheRef.current.clear();
    setMatches([]);
    setActiveMatchIdx(-1);

    (async () => {
      try {
        const pdfjs = await loadPdfJs();
        const base = import.meta.env.BASE_URL || '/';
        const normalizedBase = base.endsWith('/') ? base : `${base}/`;
        pdfjs.GlobalWorkerOptions.workerSrc = `${normalizedBase}pdf.worker.min.mjs`;
        const copy = new Uint8Array(data.length);
        copy.set(data);
        const task = pdfjs.getDocument({
          data: copy,
          cMapUrl: `${normalizedBase}pdfjs-cmaps/`,
          cMapPacked: true,
          isEvalSupported: false,
        } as never);
        loadingTask = task as unknown as { destroy: () => Promise<void> };
        const proxy = await task.promise as unknown as PdfDocProxy;
        if (cancelled) { void loadingTask.destroy(); return; }
        setPdfDoc(proxy);
        setNumPages(proxy.numPages);
        onTotalPages(proxy.numPages);
        setLoading(false);
      } catch (err) {
        if (!cancelled) {
          setLoading(false);
          setError(err instanceof Error ? err.message : 'PDF 加载失败');
        }
      }
    })();

    return () => {
      cancelled = true;
      if (loadingTask) void loadingTask.destroy().catch(() => {});
    };
  }, [data]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => setViewportWidth(el.clientWidth));
    ro.observe(el);
    setViewportWidth(el.clientWidth);
    return () => ro.disconnect();
  }, [loading]);

  useEffect(() => { setPageInput(String(page)); }, [page]);

  // 适应宽度：只缩不放（A4 1pt ≈ 1.333px，基准 595pt ≈ 794px）
  const baseCssWidth = 595.28 * (96 / 72);
  const fitScale = Math.max(0.25, Math.min(1, (viewportWidth - 48) / baseCssWidth));
  const effectiveScale = fitToWidth ? Math.max(0.25, fitScale * (zoomPercent / 100)) : zoomPercent / 100;

  const scrollToPage = useCallback((targetPage: number) => {
    const clamped = Math.max(1, Math.min(numPages || targetPage, targetPage));
    onPageChange(clamped);
    const root = scrollRef.current;
    const el = root?.querySelector<HTMLElement>(`[data-pdf-page="${clamped}"]`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [numPages, onPageChange]);

  // 连续滚动时同步当前页码
  useEffect(() => {
    if (!continuous || !pdfDoc) return undefined;
    const root = scrollRef.current;
    if (!root) return undefined;
    const onScroll = () => {
      const pages = root.querySelectorAll<HTMLElement>('[data-pdf-page]');
      const rootRect = root.getBoundingClientRect();
      const targetY = rootRect.top + rootRect.height * 0.3;
      let best = page;
      let bestDist = Infinity;
      pages.forEach(p => {
        const n = Number(p.getAttribute('data-pdf-page'));
        const r = p.getBoundingClientRect();
        if (r.bottom > rootRect.top + 80) {
          const dist = Math.abs(r.top - targetY);
          if (dist < bestDist) { bestDist = dist; best = n; }
        }
      });
      if (best !== page) onPageChange(best);
    };
    root.addEventListener('scroll', onScroll, { passive: true });
    return () => root.removeEventListener('scroll', onScroll);
  }, [continuous, pdfDoc, page, onPageChange]);

  // Ctrl/Cmd + 滚轮缩放（以光标位置为中心补偿滚动，吸附预设档位）
  const effectiveScaleRef = useRef(effectiveScale);
  effectiveScaleRef.current = effectiveScale;
  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return undefined;
    const onWheel = (e: WheelEvent) => {
      if (!e.metaKey && !e.ctrlKey) return;
      e.preventDefault();
      const cur = effectiveScaleRef.current;
      const target = cur * Math.exp(-Math.max(-20, Math.min(20, e.deltaY)) * 0.005);
      let nextScale = Math.min(4, Math.max(0.25, target));
      for (const preset of ZOOM_PRESETS) {
        if (Math.abs(nextScale - preset) / preset < 0.03) { nextScale = preset; break; }
      }

      // 记录光标对应的页面比例锚点
      const rect = root.getBoundingClientRect();
      const pointerX = e.clientX - rect.left + root.scrollLeft;
      const pointerY = e.clientY - rect.top + root.scrollTop;
      const ratioX = pointerX / Math.max(1, root.scrollWidth);
      const ratioY = pointerY / Math.max(1, root.scrollHeight);

      onFitToWidthChange(false);
      onZoomChange(Math.round(nextScale * 100));

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          root.scrollLeft = ratioX * root.scrollWidth - (e.clientX - rect.left);
          root.scrollTop = ratioY * root.scrollHeight - (e.clientY - rect.top);
        });
      });
    };
    root.addEventListener('wheel', onWheel, { passive: false });
    return () => root.removeEventListener('wheel', onWheel);
  }, [onZoomChange, onFitToWidthChange]);

  // 键盘翻页
  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); scrollToPage(page - 1); }
      else if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); scrollToPage(page + 1); }
    };
    root.addEventListener('keydown', onKeyDown);
    return () => root.removeEventListener('keydown', onKeyDown);
  }, [page, scrollToPage]);

  const runSearch = useCallback(async (query: string) => {
    if (!pdfDoc || !query.trim()) { setMatches([]); setActiveMatchIdx(-1); return; }
    setSearching(true);
    const q = query.trim().toLowerCase();
    const found: PdfSearchMatch[] = [];
    try {
      for (let n = 1; n <= pdfDoc.numPages; n++) {
        let text = pageTextCacheRef.current.get(n);
        if (text === undefined) {
          try {
            const p = await pdfDoc.getPage(n);
            const tc = await p.getTextContent();
            text = tc.items.map(it => it.str || '').join(' ').replace(/\s+/g, ' ');
            pageTextCacheRef.current.set(n, text);
          } catch { break; }
        }
        const lower = text.toLowerCase();
        let idx = lower.indexOf(q);
        while (idx >= 0 && found.length < 300) {
          const start = Math.max(0, idx - 24);
          const end = Math.min(text.length, idx + q.length + 36);
          found.push({ page: n, snippet: `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}` });
          idx = lower.indexOf(q, idx + Math.max(1, q.length));
        }
      }
      setMatches(found);
      if (found.length > 0) { setActiveMatchIdx(0); scrollToPage(found[0]!.page); } else { setActiveMatchIdx(-1); }
    } finally {
      setSearching(false);
    }
  }, [pdfDoc, scrollToPage]);

  const stepMatch = (delta: number) => {
    if (matches.length === 0) return;
    const next = (activeMatchIdx + delta + matches.length) % matches.length;
    setActiveMatchIdx(next);
    scrollToPage(matches[next]!.page);
  };

  const pagesToRender = continuous
    ? Array.from({ length: numPages }, (_, i) => i + 1)
    : [Math.max(1, Math.min(numPages || 1, page))];

  return (
    <div className="relative flex h-full flex-col bg-[#f7f7f8]">
      {searchOpen && (
        <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line bg-surface px-3">
          <Search size={14} className="shrink-0 text-muted" />
          <input
            autoFocus
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') {
                if (matches.length > 0) stepMatch(e.shiftKey ? -1 : 1);
                else void runSearch(searchQuery);
              }
              if (e.key === 'Escape') onSearchOpenChange(false);
            }}
            placeholder="搜索 PDF 内容，回车查找下一处…"
            className="h-7 min-w-0 flex-1 rounded-md border border-line bg-canvas px-2.5 text-caption text-ink outline-none focus:border-brand/50"
          />
          {searching ? <Loader2 size={13} className="animate-spin text-muted" /> : (
            <span className="shrink-0 text-caption tabular-nums text-muted">
              {searchQuery.trim() ? (matches.length > 0 ? `${activeMatchIdx + 1} / ${matches.length}` : '0 处') : ''}
            </span>
          )}
          <button type="button" disabled={matches.length === 0} onClick={() => stepMatch(-1)} className="rounded p-1 hover:bg-hover disabled:opacity-30" aria-label="上一处匹配"><ChevronLeft size={14} /></button>
          <button type="button" disabled={matches.length === 0} onClick={() => stepMatch(1)} className="rounded p-1 hover:bg-hover disabled:opacity-30" aria-label="下一处匹配"><ChevronRight size={14} /></button>
          <button type="button" onClick={() => { onSearchOpenChange(false); setMatches([]); }} className="rounded p-1 text-muted hover:bg-hover" aria-label="关闭搜索"><X size={14} /></button>
        </div>
      )}

      {searchOpen && matches.length > 0 && (
        <div className="max-h-32 shrink-0 overflow-y-auto border-b border-line bg-subtle/30 px-3 py-1.5">
          {matches.slice(0, 20).map((m, mi) => (
            <button
              key={`${m.page}-${mi}`}
              type="button"
              onClick={() => { setActiveMatchIdx(mi); scrollToPage(m.page); }}
              className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-[11px] text-secondary hover:bg-hover"
            >
              <span className="shrink-0 font-medium text-brand-fg">P{m.page}</span>
              <span className="truncate">{m.snippet}</span>
            </button>
          ))}
        </div>
      )}

      <div className="relative flex min-h-0 flex-1">
        {thumbnailsOpen && pdfDoc && numPages > 1 && (
          <div className="w-[124px] shrink-0 space-y-2.5 overflow-y-auto border-r border-line bg-surface px-2.5 py-3">
            {Array.from({ length: numPages }, (_, i) => i + 1).map(n => (
              <PdfThumbnail key={n} doc={pdfDoc} pageNumber={n} active={n === page} onClick={() => scrollToPage(n)} />
            ))}
          </div>
        )}

        <div ref={scrollRef} tabIndex={0} className="relative min-w-0 flex-1 overflow-auto outline-none">
          {(loading || error) && (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-body-sm text-muted">
              {loading ? <Loader2 size={22} className="animate-spin text-brand-fg" /> : <span className="text-danger">{error}</span>}
            </div>
          )}
          {!loading && !error && pdfDoc && (
            <div ref={pagesWrapRef} className={cn('flex min-h-full w-max min-w-full flex-col items-center px-6 py-6', continuous ? 'gap-6' : '')}>
              {pagesToRender.map(n => (
                <PdfPageView
                  key={`${n}-${continuous}`}
                  doc={pdfDoc}
                  pageNumber={n}
                  targetScale={effectiveScale}
                />
              ))}
            </div>
          )}
          <SelectionQuoteButton
            containerRef={pagesWrapRef}
            fileName={fileName}
            getLocationHint={(node) => {
              let el = node instanceof HTMLElement ? node : node?.parentElement;
              while (el) {
                if (el.getAttribute('data-pdf-page')) return `第 ${el.getAttribute('data-pdf-page')} 页`;
                el = el.parentElement;
              }
              return undefined;
            }}
          />
        </div>
      </div>

      <div className="flex h-10 shrink-0 items-center justify-between border-t border-line bg-surface px-3 text-caption text-secondary">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onThumbnailsOpenChange(!thumbnailsOpen)}
            title="缩略图"
            aria-label="切换缩略图侧栏"
            className={cn('flex h-7 w-7 items-center justify-center rounded-md', thumbnailsOpen ? 'bg-brand-soft text-brand-fg' : 'hover:bg-hover')}
          >
            <PanelLeft size={14} />
          </button>
          <button
            type="button"
            onClick={() => setContinuous(v => !v)}
            title={continuous ? '切换为单页模式' : '切换为连续滚动'}
            aria-label={continuous ? '切换为单页模式' : '切换为连续滚动'}
            className={cn('flex h-7 w-7 items-center justify-center rounded-md', !continuous ? 'bg-brand-soft text-brand-fg' : 'hover:bg-hover')}
          >
            {continuous ? <ChevronsDownUp size={14} /> : <ChevronsUpDown size={14} />}
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button type="button" disabled={page <= 1} onClick={() => scrollToPage(page - 1)} className="flex h-7 w-7 items-center justify-center rounded-md hover:bg-hover disabled:opacity-30" aria-label="上一页"><ChevronLeft size={15} /></button>
          <input
            value={pageInput}
            onChange={e => setPageInput(e.target.value.replace(/\D/g, ''))}
            onBlur={() => { const v = parseInt(pageInput, 10); if (v >= 1) scrollToPage(v); else setPageInput(String(page)); }}
            onKeyDown={e => { if (e.key === 'Enter') { const v = parseInt(pageInput, 10); if (v >= 1) scrollToPage(v); } }}
            aria-label="页码"
            className="h-6 w-9 rounded border border-line bg-canvas text-center text-caption tabular-nums text-ink outline-none focus:border-brand/50"
          />
          <span className="tabular-nums text-muted">/ {numPages || '…'}</span>
          <button type="button" disabled={page >= numPages} onClick={() => scrollToPage(page + 1)} className="flex h-7 w-7 items-center justify-center rounded-md hover:bg-hover disabled:opacity-30" aria-label="下一页"><ChevronRight size={15} /></button>

          <span className="mx-1 h-4 w-px bg-line" />

          <button type="button" onClick={() => { onFitToWidthChange(false); onZoomChange(Math.max(25, Math.round(effectiveScale * 100) - 25)); }} className="flex h-7 w-7 items-center justify-center rounded-md hover:bg-hover" aria-label="缩小"><Minus size={13} /></button>
          <button
            type="button"
            onClick={() => { if (fitToWidth && zoomPercent === 100) { onFitToWidthChange(false); onZoomChange(100); } else { onFitToWidthChange(true); onZoomChange(100); } }}
            title="点击切换 适应宽度 / 100%"
            className="min-w-[44px] rounded px-1.5 text-center tabular-nums hover:bg-hover"
          >
            {fitToWidth && zoomPercent === 100 ? '适宽' : `${Math.round(effectiveScale * 100)}%`}
          </button>
          <button type="button" onClick={() => { onFitToWidthChange(false); onZoomChange(Math.min(400, Math.round(effectiveScale * 100) + 25)); }} className="flex h-7 w-7 items-center justify-center rounded-md hover:bg-hover" aria-label="放大"><Plus size={13} /></button>
        </div>

        <div className="flex items-center">
          <button
            type="button"
            onClick={() => onSearchOpenChange(!searchOpen)}
            title="搜索文字"
            aria-label="搜索 PDF 文字"
            className={cn('flex h-7 w-7 items-center justify-center rounded-md', searchOpen ? 'bg-brand-soft text-brand-fg' : 'hover:bg-hover')}
          >
            <Search size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}

function PdfPageView({ doc, pageNumber, targetScale }: { doc: PdfDocProxy; pageNumber: number; targetScale: number }) {
  const holderRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const [nearViewport, setNearViewport] = useState(pageNumber <= 2);
  const [baseSize, setBaseSize] = useState<{ width: number; height: number } | null>(null);
  const [renderedScale, setRenderedScale] = useState(0);

  useEffect(() => {
    const el = holderRef.current;
    if (!el) return undefined;
    const io = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) setNearViewport(true);
        else setNearViewport(false);
      }
    }, { rootMargin: '600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    setBaseSize(null);
    setRenderedScale(0);
    let cancelled = false;
    (async () => {
      try {
        const p = await doc.getPage(pageNumber);
        const vp = p.getViewport({ scale: 96 / 72 });
        if (!cancelled) setBaseSize({ width: vp.width, height: vp.height });
      } catch { /* document closed or cancelled */ }
    })();
    return () => { cancelled = true; };
  }, [doc, pageNumber]);

  useEffect(() => {
    if (!nearViewport) {
      // 滑出视口释放离屏 Canvas 与文本层内存，防止百页 PDF 内存持续暴涨
      const canvas = canvasRef.current;
      if (canvas && (canvas.width > 0 || canvas.height > 0)) {
        canvas.width = 0;
        canvas.height = 0;
      }
      if (textLayerRef.current) textLayerRef.current.innerHTML = '';
      setRenderedScale(0);
      return undefined;
    }
    if (!baseSize) return undefined;
    let cancelled = false;
    let taskRef: { promise: Promise<void>; cancel?: () => void } | null = null;

    const delay = renderedScale === 0 ? 0 : 150;
    const timer = window.setTimeout(() => {
      (async () => {
        try {
          const p = await doc.getPage(pageNumber);
          if (cancelled || !canvasRef.current) return;
          const dpr = Math.min(2, window.devicePixelRatio || 1);
          // targetScale 相对 96dpi 的倍率；pdfjs 的 1.0 是 72dpi，因此真实 viewport scale = targetScale * (96/72)
          const pdfScale = targetScale * (96 / 72);
          const cssVp = p.getViewport({ scale: pdfScale });
          const canvas = canvasRef.current;
          canvas.width = Math.floor(cssVp.width * dpr);
          canvas.height = Math.floor(cssVp.height * dpr);
          canvas.style.width = `${Math.floor(cssVp.width)}px`;
          canvas.style.height = `${Math.floor(cssVp.height)}px`;
          const ctx = canvas.getContext('2d')!;
          taskRef = p.render({ canvasContext: ctx, canvas, viewport: p.getViewport({ scale: pdfScale * dpr }) });
          try { await taskRef.promise; } catch (err) { if (err instanceof Error && err.name === 'RenderingCancelledException') return; throw err; }
          if (cancelled) return;
          setRenderedScale(targetScale);

          const tl = textLayerRef.current;
          if (tl) {
            try {
              const pdfjs = await loadPdfJs();
              const tc = await p.getTextContent();
              if (cancelled || !textLayerRef.current) return;
              tl.innerHTML = '';
              tl.style.width = `${cssVp.width}px`;
              tl.style.height = `${cssVp.height}px`;
              tl.style.setProperty('--scale-factor', String(pdfScale));
              tl.style.setProperty('--total-scale-factor', String(pdfScale));
              const Ctor = (pdfjs as unknown as { TextLayer?: new (opts: unknown) => { render: () => Promise<void>; cancel?: () => void } }).TextLayer;
              if (Ctor) {
                const layer = new Ctor({ textContentSource: tc, container: tl, viewport: cssVp });
                if (!cancelled) await layer.render().catch(() => {});
              }
            } catch { /* ignore */ }
          }
        } catch (err) {
          if (!cancelled && !(err instanceof Error && err.name === 'RenderingCancelledException')) {
            console.warn('[PdfPageView] render error', pageNumber, err);
          }
        }
      })();
    }, delay);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      try { taskRef?.cancel?.(); } catch { /* ignore */ }
    };
  }, [doc, pageNumber, targetScale, nearViewport, baseSize]);

  const displayWidth = baseSize ? baseSize.width * targetScale : 794;
  const displayHeight = baseSize ? baseSize.height * targetScale : 1123;
  const cssRatio = renderedScale > 0 ? targetScale / renderedScale : 1;
  const renderedCssW = renderedScale > 0 ? baseSize!.width * renderedScale : 794;
  const renderedCssH = renderedScale > 0 ? baseSize!.height * renderedScale : 1123;

  return (
    <div
      ref={holderRef}
      data-pdf-page={pageNumber}
      className="relative shrink-0 overflow-hidden border border-black/[0.06] bg-white shadow-[0_4px_16px_rgba(0,0,0,0.05)]"
      style={{ width: `${Math.round(displayWidth)}px`, height: `${Math.round(displayHeight)}px`, lineHeight: 0 }}
    >
      <div style={{ position: 'absolute', left: 0, top: 0, width: `${renderedCssW}px`, height: `${renderedCssH}px`, transform: `scale(${cssRatio})`, transformOrigin: '0 0' }}>
        <canvas ref={canvasRef} style={{ display: 'block' }} />
      </div>
      <div ref={textLayerRef} className={cn('textLayer', 'absolute left-0 top-0')} style={{ transform: `scale(${cssRatio})`, transformOrigin: '0 0' }} />
    </div>
  );
}

function PdfThumbnail({ doc, pageNumber, active, onClick }: { doc: PdfDocProxy; pageNumber: number; active: boolean; onClick: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [rendered, setRendered] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let taskRef: { promise: Promise<void>; cancel?: () => void } | null = null;
    const startRender = async () => {
      try {
        const p = await doc.getPage(pageNumber);
        if (cancelled || !canvasRef.current) return;
        const vp1 = p.getViewport({ scale: 1 });
        const vp = p.getViewport({ scale: 96 / vp1.width });
        const canvas = canvasRef.current;
        canvas.width = Math.floor(vp.width);
        canvas.height = Math.floor(vp.height);
        canvas.style.width = '96px';
        canvas.style.height = 'auto';
        taskRef = p.render({ canvasContext: canvas.getContext('2d')!, canvas, viewport: vp });
        await taskRef.promise.catch(() => {});
        if (!cancelled) setRendered(true);
      } catch { /* ignore */ }
    };
    const box = canvasRef.current;
    if (box && typeof IntersectionObserver !== 'undefined') {
      const io = new IntersectionObserver(entries => {
        if (entries.some(e => e.isIntersecting)) { io.disconnect(); void startRender(); }
      }, { rootMargin: '200px 0px' });
      io.observe(box);
      return () => { cancelled = true; io.disconnect(); try { taskRef?.cancel?.(); } catch {} };
    }
    void startRender();
    return () => { cancelled = true; try { taskRef?.cancel?.(); } catch {} };
  }, [doc, pageNumber]);

  return (
    <button
      type="button"
      onClick={onClick}
      className={cn('flex flex-col items-center gap-1 rounded-lg p-1.5 transition-colors', active ? 'bg-brand-soft text-brand-fg' : 'text-muted hover:bg-hover')}
    >
      <div className={cn('overflow-hidden border bg-white shadow-xs', active ? 'border-brand' : 'border-black/10')}>
        <canvas ref={canvasRef} className={cn('block transition-opacity', rendered ? 'opacity-100' : 'opacity-0')} style={{ width: 96, minHeight: 132 }} />
      </div>
      <span className="text-[11px] tabular-nums">{pageNumber}</span>
    </button>
  );
}
