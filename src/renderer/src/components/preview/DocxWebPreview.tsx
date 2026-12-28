import { useEffect, useRef, useState } from 'react';
import { FileText, Loader2, ScrollText } from 'lucide-react';
import { renderAsync } from 'docx-preview';
import { cn } from '../../lib/cn';

interface DocxWebPreviewProps {
  data: ArrayBuffer;
  zoomPercent: number; // 100 = 适应宽度
  fitToWidth: boolean;
}

export function DocxWebPreview({ data, zoomPercent, fitToWidth }: DocxWebPreviewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const styleRef = useRef<HTMLDivElement | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [continuous, setContinuous] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    (async () => {
      try {
        const el = containerRef.current;
        const styleEl = styleRef.current;
        if (!el || !styleEl) return;
        el.innerHTML = '';
        styleEl.innerHTML = '';
        await renderAsync(data.slice(0), el, styleEl, {
          inWrapper: true,
          breakPages: !continuous,
          ignoreLastRenderedPageBreak: true,
          renderHeaders: true,
          renderFooters: true,
          renderFootnotes: true,
          renderEndnotes: true,
          useBase64URL: true,
          className: 'knowria-docx',
        });
        if (!cancelled) setLoading(false);
      } catch (err) {
        if (!cancelled) {
          setLoading(false);
          setError(err instanceof Error ? err.message : 'Word 渲染失败');
        }
      }
    })();

    return () => { cancelled = true; };
  }, [data, continuous]);

  // 缩放与自适应宽度：用 CSS zoom（原生支持盒模型尺寸同步缩放，无 transform 错位/溢出）
  useEffect(() => {
    const root = containerRef.current;
    if (!root || loading) return undefined;
    const applyScale = () => {
      const pages = Array.from(root.querySelectorAll<HTMLElement>('section.knowria-docx'));
      if (pages.length === 0) return;
      const firstWidth = pages[0]!.offsetWidth || 794;
      const avail = Math.max(260, (root.clientWidth || 700) - 40);
      const scale = fitToWidth
        ? Math.max(0.35, Math.min(2.5, (avail / firstWidth) * (zoomPercent / 100)))
        : Math.max(0.35, Math.min(2.5, zoomPercent / 100));

      const docRoot = root.querySelector<HTMLElement>('.docx') || root;
      if (continuous) {
        (docRoot as HTMLElement).style.zoom = String(scale);
        pages.forEach(p => {
          p.style.margin = '0 auto';
          p.style.boxShadow = 'none';
          p.style.borderRadius = '0';
        });
      } else {
        pages.forEach(p => {
          p.style.zoom = String(scale);
          p.style.margin = '0 auto 24px';
        });
        (root.querySelector<HTMLElement>('.docx') || root).style.zoom = '';
      }
    };
    applyScale();
    window.addEventListener('resize', applyScale);
    return () => window.removeEventListener('resize', applyScale);
  }, [loading, zoomPercent, fitToWidth, continuous]);

  return (
    <div className="flex h-full flex-col bg-[#eceef2]">
      <div className="flex h-9 shrink-0 items-center items-center border-b border-zinc-200 bg-white px-3">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setContinuous(false)}
            className={cn('flex h-6.5 items-center gap-1 rounded-md px-2 text-[11px] font-medium', !continuous ? 'bg-brand-soft text-brand-fg' : 'text-zinc-500 hover:bg-hover')}
          >
            <FileText size={12} /> 原稿分页
          </button>
          <button
            type="button"
            onClick={() => setContinuous(true)}
            className={cn('flex h-6.5 items-center gap-1 rounded-md px-2 text-[11px] font-medium', continuous ? 'bg-brand-soft text-brand-fg' : 'text-zinc-500 hover:bg-hover')}
          >
            <ScrollText size={12} /> 连续阅读
          </button>
        </div>
      </div>

      <div className="relative flex-1 overflow-auto">
        {loading && (
          <div className="absolute inset-0 z-10 flex items-center justify-center gap-2 bg-white/60 text-body-sm text-muted">
            <Loader2 size={20} className="animate-spin text-brand" />
            <span>正在加载…</span>
          </div>
        )}
        <style>{`
          .knowria-docx-wrap section.knowria-docx { background: #fff !important; box-shadow: 0 2px 6px rgba(15,23,42,0.06), 0 12px 28px -12px rgba(15,23,42,0.14) !important; }
          .knowria-docx-wrap, .knowria-docx-wrap .knowria-docx-wrapper { padding: 20px 0 !important; background: #eceef2 !important; }
        `}</style>
        <div ref={styleRef} />
        <div ref={containerRef} className="knowria-docx-wrap" />
      </div>
      {error && <div className="p-4 text-center text-body-sm text-danger">{error}</div>}
    </div>
  );
}
