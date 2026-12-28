import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { api } from '../../lib/api';

/** 可选的 LibreOffice 原生排版增强查看器（仅在用户在行为设置中开启且后端可用时使用） */
export function NativeEnhancedView({ fileId, onUnsupported }: { fileId: string; onUnsupported: () => void }) {
  const [pageCount, setPageCount] = useState(0);
  const [page, setPage] = useState(1);
  const [urls, setUrls] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const localUrls: Record<number, string> = {};
    setLoading(true);
    setUrls({});

    (async () => {
      try {
        const info = await api.getOfficeRenderPreview(fileId);
        if (cancelled) return;
        if (!info.available || info.pageCount <= 0) { onUnsupported(); return; }
        setPageCount(info.pageCount);
        await Promise.all(Array.from({ length: info.pageCount }, async (_, i) => {
          const p = i + 1;
          try {
            const u = await api.fetchOfficeRenderedPageBlobUrl(fileId, p);
            if (cancelled) { URL.revokeObjectURL(u); return; }
            localUrls[p] = u;
          } catch { /* skip */ }
        }));
        if (!cancelled) { setUrls(localUrls); setLoading(false); }
      } catch {
        if (!cancelled) onUnsupported();
      }
    })();

    return () => {
      cancelled = true;
      Object.values(localUrls).forEach(u => URL.revokeObjectURL(u));
    };
  }, [fileId]);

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
