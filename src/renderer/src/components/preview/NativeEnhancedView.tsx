import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { api } from '../../lib/api';

/** 可选的 LibreOffice 原生排版增强查看器（按当前页及相邻页懒加载，避免大文档并发拉取全部页图） */
export function NativeEnhancedView({ fileId, onUnsupported }: { fileId: string; onUnsupported: () => void }) {
  const [pageCount, setPageCount] = useState(0);
  const [page, setPage] = useState(1);
  const [urls, setUrls] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(true);
  const urlsRef = useRef<Record<number, string>>({});
  const inFlightRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setPage(1);
    setPageCount(0);
    Object.values(urlsRef.current).forEach(u => URL.revokeObjectURL(u));
    urlsRef.current = {};
    inFlightRef.current.clear();
    setUrls({});

    (async () => {
      try {
        const info = await api.getOfficeRenderPreview(fileId);
        if (cancelled) return;
        if (!info.available || info.pageCount <= 0) { onUnsupported(); return; }
        setPageCount(info.pageCount);
        setLoading(false);
      } catch {
        if (!cancelled) onUnsupported();
      }
    })();

    return () => {
      cancelled = true;
      Object.values(urlsRef.current).forEach(u => URL.revokeObjectURL(u));
      urlsRef.current = {};
      inFlightRef.current.clear();
    };
  }, [fileId, onUnsupported]);

  // 懒加载当前页及前后相邻 1 页
  useEffect(() => {
    if (pageCount <= 0) return undefined;
    let cancelled = false;
    const targets = [page, page + 1, page - 1].filter(p => p >= 1 && p <= pageCount);

    for (const p of targets) {
      if (urlsRef.current[p] || inFlightRef.current.has(p)) continue;
      inFlightRef.current.add(p);
      void api.fetchOfficeRenderedPageBlobUrl(fileId, p)
        .then(u => {
          inFlightRef.current.delete(p);
          if (cancelled) { URL.revokeObjectURL(u); return; }
          urlsRef.current[p] = u;
          setUrls(prev => ({ ...prev, [p]: u }));
        })
        .catch(() => {
          inFlightRef.current.delete(p);
        });
    }

    return () => { cancelled = true; };
  }, [fileId, page, pageCount]);

  if (loading) {
    return <div className="flex h-full items-center justify-center gap-2 bg-[#f6f7fa] text-body-sm text-muted"><Loader2 size={20} className="animate-spin text-brand" /><span>正在用 LibreOffice 渲染…</span></div>;
  }

  return (
    <div className="flex h-full flex-col bg-[#eef0f5]">
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-line bg-white px-3 text-caption text-muted">
        <span>LibreOffice 原生排版增强</span>
        <div className="flex items-center gap-1.5">
          <button type="button" disabled={page <= 1} onClick={() => setPage(p => Math.max(1, p - 1))} className="rounded p-1 hover:bg-hover disabled:opacity-30"><ChevronLeft size={14} /></button>
          <span className="tabular-nums">{page} / {pageCount}</span>
          <button type="button" disabled={page >= pageCount} onClick={() => setPage(p => Math.min(pageCount, p + 1))} className="rounded p-1 hover:bg-hover disabled:opacity-30"><ChevronRight size={14} /></button>
        </div>
      </div>
      <div className="flex-1 overflow-auto p-4">
        <div className="mx-auto max-w-[860px] overflow-hidden rounded bg-white shadow-md ring-1 ring-black/5">
          {urls[page] ? <img src={urls[page]} alt={`第 ${page} 页`} className="block h-auto w-full" /> : <div className="flex aspect-[16/9] items-center justify-center"><Loader2 size={20} className="animate-spin text-brand" /></div>}
        </div>
      </div>
    </div>
  );
}
