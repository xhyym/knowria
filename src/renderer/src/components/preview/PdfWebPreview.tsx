import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { cn } from '../../lib/cn';

// 使用 pdfjs-dist 的 modern build，worker 通过 Vite ?url 打包为静态文件
// 注意：pdfjs v6 主线程模块带 TextLayer 与渲染 API
interface PdfDocProxy {
  numPages: number;
  getPage(n: number): Promise<{
    getViewport(opts: { scale: number }): { width: number; height: number; scale: number };
    render(params: { canvasContext: CanvasRenderingContext2D; canvas?: HTMLCanvasElement | null; viewport: unknown }): { promise: Promise<void>; cancel?: () => void };
    getTextContent(): Promise<unknown>;
  }>;
}

let pdfjsPromise: Promise<typeof import('pdfjs-dist')> | null = null;
function loadPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = (async () => {
      const pdfjs = await import('pdfjs-dist');
      // 用 Blob Worker URL 方式加载内联 worker，避免跨域路径问题（同时兼容 Web 与 Electron）
      // 将 pdfjs worker 源码内联为 Blob URL：避免 pdfjs 内部对 workerSrc 二次路径拼接、或浏览器 MIME 限制导致加载失败
      const workerCode = (await import('pdfjs-dist/build/pdf.worker.min.mjs?raw')).default as string;
      const blob = new Blob([workerCode], { type: 'text/javascript' });
      pdfjs.GlobalWorkerOptions.workerSrc = URL.createObjectURL(blob);
      return pdfjs as unknown as typeof import('pdfjs-dist');
    })();
  }
  return pdfjsPromise;
}

interface PdfWebPreviewProps {
  data: Uint8Array;
  page: number;
  onPageChange: (page: number) => void;
  onTotalPages: (total: number) => void;
  zoomPercent: number;
  fitToWidth: boolean;
}

export function PdfWebPreview({ data, page, onPageChange, onTotalPages, zoomPercent, fitToWidth }: PdfWebPreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const [doc, setDoc] = useState<PdfDocProxy | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [pageRendering, setPageRendering] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let loadingTask: { destroy: () => Promise<void> } | null = null;
    setLoading(true);
    setError(null);

    (async () => {
      try {
        const pdfjs = await loadPdfJs();
        const copy = new Uint8Array(data.length);
        copy.set(data);
        const task = pdfjs.getDocument({ data: copy, isEvalSupported: false } as never);
        loadingTask = task as unknown as { destroy: () => Promise<void> };
        const proxy = await task.promise as unknown as PdfDocProxy;
        if (cancelled) { void loadingTask.destroy(); return; }
        setDoc(proxy);
        setPageCount(proxy.numPages);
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
    if (!doc || !canvasRef.current) return;
    let cancelled = false;
    let renderTask: { cancel?: () => void } | null = null;
    setPageRendering(true);

    (async () => {
      try {
        const pdfjs = await loadPdfJs();
        const p = await doc.getPage(page);
        const baseVp = p.getViewport({ scale: 1 });
        let scale = zoomPercent / 100;
        if (fitToWidth) {
          const parentW = canvasRef.current?.parentElement?.parentElement?.clientWidth || 700;
          scale = Math.max(0.5, ((parentW - 32) / baseVp.width) * (zoomPercent / 100));
        }
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const vp = p.getViewport({ scale });
        const canvas = canvasRef.current!;
        canvas.width = Math.floor(vp.width * dpr);
        canvas.height = Math.floor(vp.height * dpr);
        canvas.style.width = `${Math.floor(vp.width)}px`;
        canvas.style.height = `${Math.floor(vp.height)}px`;

        const ctx = canvas.getContext('2d')!;
        const task = p.render({
          canvasContext: ctx,
          canvas,
          viewport: p.getViewport({ scale: scale * dpr }),
        });
        renderTask = task;
        await task.promise;
        if (cancelled) return;

        // 渲染文字选择层（透明可选中文本）
        const textLayerEl = textLayerRef.current;
        if (textLayerEl) {
          textLayerEl.innerHTML = '';
          textLayerEl.style.setProperty('--scale-factor', String(vp.scale));
          textLayerEl.style.setProperty('--total-scale-factor', String(vp.scale * dpr));
          textLayerEl.style.width = `${Math.floor(vp.width)}px`;
          textLayerEl.style.height = `${Math.floor(vp.height)}px`;
          textLayerEl.style.fontSize = 'calc(var(--scale-factor) * 1px)';
          try {
            const TextLayerCtor = (pdfjs as unknown as { TextLayer?: new (opts: unknown) => { render: () => Promise<void> } }).TextLayer;
            if (TextLayerCtor) {
              const tc = await p.getTextContent();
              const layer = new TextLayerCtor({ textContentSource: tc, container: textLayerEl, viewport: vp });
              await layer.render();
            }
          } catch { /* text layer optional */ }
        }
        if (!cancelled) setPageRendering(false);
      } catch (err) {
        if (!cancelled && !(err instanceof Error && err.name === 'RenderingCancelledException')) {
          setPageRendering(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      try { renderTask?.cancel?.(); } catch { /* ignore */ }
    };
  }, [doc, page, zoomPercent, fitToWidth]);

  return (
    <div className="flex h-full flex-col bg-[#e8eaef]">
      <div className="flex h-10 shrink-0 items-center justify-end border-b border-zinc-200 bg-white px-4 text-caption text-zinc-600">
        <div className="flex items-center gap-2">
          <button type="button" disabled={page <= 1} onClick={() => onPageChange(page - 1)} className="rounded p-1 hover:bg-hover disabled:opacity-30" aria-label="PDF 上一页"><ChevronLeft size={15} /></button>
          <span className="tabular-nums">{page} / {pageCount || '…'}</span>
          <button type="button" disabled={page >= pageCount} onClick={() => onPageChange(page + 1)} className="rounded p-1 hover:bg-hover disabled:opacity-30" aria-label="PDF 下一页"><ChevronRight size={15} /></button>
        </div>
      </div>

      <div className="relative flex-1 overflow-auto px-4 py-5">
        {(loading || pageRendering) && (
          <div className={cn('pointer-events-none absolute right-4 top-3 z-20 flex items-center gap-1.5 rounded-full bg-white/90 px-3 py-1 text-caption text-muted shadow-sm', loading && 'inset-0 rounded-none bg-white/70 justify-center text-body-sm shadow-none')}>
            <Loader2 size={15} className="animate-spin text-brand" />
            <span>{loading ? '正在加载…' : '加载中…'}</span>
          </div>
        )}
        <div className="flex justify-center">
          <div className="relative shadow-[0_4px_18px_rgba(15,23,42,0.12)] ring-1 ring-black/5" style={{ lineHeight: 0 }}>
            <canvas ref={canvasRef} className="block" />
            <div
              ref={textLayerRef}
              className="pdf-text-layer absolute inset-0 select-text overflow-hidden"
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                lineHeight: 1,
                color: 'transparent',
              }}
            />
          </div>
        </div>
        {error && <p className="py-10 text-center text-body-sm text-danger">{error}</p>}
      </div>
      <style>{`
        .pdf-text-layer span { position: absolute; white-space: pre; color: transparent; cursor: text; transform-origin: 0 0; }
        .pdf-text-layer ::selection { background: rgba(91, 76, 230, 0.28); color: transparent; }
      `}</style>
    </div>
  );
}
