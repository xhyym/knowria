import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { ReactDocxViewer, parseDocx, buildDocModel, ensureDocModelBlockIds, resolveDocumentLayout, setWasmSource, type DocModel } from '@extend-ai/react-docx';
import docxWasmUrl from '@extend-ai/react-docx/docx_wasm_bg.wasm?url';
import { SelectionQuoteButton } from './SelectionQuoteButton';

setWasmSource(docxWasmUrl);

interface DocxWebPreviewProps {
  data: ArrayBuffer;
  fileName?: string;
  /** 外部缩放：100 = 适应宽度 */
  zoomPercent: number;
  fitToWidth: boolean;
  continuous: boolean;
  outlineOpen: boolean;
}

interface OutlineItem {
  text: string;
  level: number;
  page: number;
}

export function DocxWebPreview({
  data,
  fileName = '文档',
  zoomPercent,
  fitToWidth,
  continuous,
  outlineOpen,
}: DocxWebPreviewProps) {
  const [state, setState] = useState<{ model?: DocModel; isLoading: boolean; error?: Error }>({ isLoading: true });
  useEffect(() => {
    let cancelled = false;
    setState({ isLoading: true });
    (async () => {
      try {
        const pkg = await parseDocx(data.slice(0));
        const rawModel = await buildDocModel(pkg);
        const model = ensureDocModelBlockIds(rawModel);
        if (!cancelled) setState({ model, isLoading: false });
      } catch (err) {
        if (!cancelled) setState({ isLoading: false, error: err instanceof Error ? err : new Error('Word 解析失败') });
      }
    })();
    return () => { cancelled = true; };
  }, [data]);
  const { model, isLoading, error } = state;
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const docContentRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(700);
  const [outline, setOutline] = useState<OutlineItem[]>([]);

  const pageDims = useMemo(() => {
    if (!model) return { width: 794, height: 1123 };
    const dims = resolveDocumentLayout(model);
    return {
      width: Math.round(dims.pageWidthPx || 794),
      height: Math.round(dims.pageHeightPx || 1123),
    };
  }, [model]);

  // 从模型提取大纲标题（层级 + 文本 + 页码索引）
  useEffect(() => {
    if (!model) { setOutline([]); return; }
    const items: OutlineItem[] = [];
    let currentPage = 1;
    const nodes = model.nodes || [];
    let accumulatedPx = 0;
    for (const node of nodes) {
      if (node.type === 'paragraph') {
        const p = node as unknown as { style?: { headingLevel?: number } };
        const level = p.style?.headingLevel;
        const text = extractNodeText(node as unknown as Record<string, unknown>).trim();
        if (level && level >= 1 && level <= 4 && text) {
          items.push({ text, level, page: currentPage });
        }
        accumulatedPx += level ? 48 : 30;
        currentPage = Math.max(1, Math.floor(accumulatedPx / Math.max(600, pageDims.height - 144)) + 1);
      } else {
        accumulatedPx += 40;
      }
    }
    setOutline(items);
  }, [model, pageDims.height]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => setContainerWidth(el.clientWidth));
    ro.observe(el);
    setContainerWidth(el.clientWidth);
    return () => ro.disconnect();
  }, [isLoading]);

  // 适应宽度默认只缩不放（ZCode fitToWidth 语义），用户手动放大时再乘比例
  const baseAvail = Math.max(240, containerWidth - (outlineOpen ? 196 : 0) - 40);
  const fitScale = Math.min(1, baseAvail / Math.max(320, pageDims.width));
  const scale = fitToWidth
    ? Math.max(0.3, Math.min(3, fitScale * (zoomPercent / 100)))
    : Math.max(0.3, Math.min(3, zoomPercent / 100));

  const jumpToPage = (pageNumber: number) => {
    const root = docContentRef.current;
    if (!root) return;
    const sec = root.querySelector<HTMLElement>(`section[data-page="${Math.max(1, pageNumber)}"]`) || root.querySelector<HTMLElement>('section[data-page]');
    if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  if (isLoading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 bg-[#f3f4f6] text-body-sm text-muted">
        <Loader2 size={18} className="animate-spin text-brand-fg" />
      </div>
    );
  }
  if (error || !model) {
    return <div className="flex h-full items-center justify-center p-6 text-center text-body-sm text-danger">{error?.message || '无法解析此 Word 文档'}</div>;
  }

  return (
    <div className="flex h-full flex-col bg-[#f3f4f6]">
      <div className="flex min-h-0 flex-1">
        {outlineOpen && (
          <div className="w-[196px] shrink-0 overflow-y-auto border-r border-line bg-surface px-2.5 py-3">
            <p className="px-2 pb-2 text-caption font-medium text-muted">目录</p>
            {outline.length === 0 ? (
              <p className="px-2 py-4 text-caption leading-relaxed text-muted">此文档未使用标题样式，无自动目录。</p>
            ) : (
              <ul className="space-y-0.5">
                {outline.map((item, idx) => (
                  <li key={`${idx}-${item.text.slice(0, 10)}`}>
                    <button
                      type="button"
                      onClick={() => jumpToPage(item.page)}
                      title={item.text}
                      style={{ paddingLeft: `${8 + (item.level - 1) * 10}px` }}
                      className="w-full truncate rounded-md py-1.5 pr-2 text-left text-caption text-secondary transition-colors hover:bg-hover hover:text-ink"
                    >
                      {item.text}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div ref={scrollRef} className="min-w-0 flex-1 overflow-auto px-4 py-5">
          <div
            ref={docContentRef}
            className="mx-auto knowria-wasm-docx"
            style={{ width: `${pageDims.width * scale}px` }}
          >
            <div style={{ width: `${pageDims.width}px`, zoom: scale, margin: '0 auto' }}>
              <ReactDocxViewer
                model={model}
                layoutOptions={continuous ? { pageWidth: pageDims.width, pageHeight: Math.max(4000, model.nodes.length * 45 + pageDims.height) } : { pageWidth: pageDims.width, pageHeight: pageDims.height }}
              />
            </div>
          </div>
          <style>{`
            .knowria-wasm-docx [data-testid="react-docx-viewer"] { gap: 20px !important; padding: 0 !important; background: transparent !important; }
            .knowria-wasm-docx section[data-page] {
              box-shadow: 0 1px 3px rgba(15,23,42,0.08), 0 8px 24px -12px rgba(15,23,42,0.14) !important;
              border: 1px solid rgba(15,23,42,0.06) !important;
              border-radius: 2px !important;
              background: #ffffff !important;
            }
          `}</style>
        </div>
      </div>

      <SelectionQuoteButton
        containerRef={docContentRef}
        fileName={fileName}
        getLocationHint={(node) => {
          let el = node instanceof HTMLElement ? node : node?.parentElement;
          while (el) {
            if (el.tagName === 'SECTION' && el.getAttribute('data-page')) {
              return `第 ${el.getAttribute('data-page')} 页`;
            }
            el = el.parentElement;
          }
          return undefined;
        }}
      />
    </div>
  );
}

function extractNodeText(node: Record<string, unknown>): string {
  if (typeof node.text === 'string') return node.text;
  if (Array.isArray(node.runs)) {
    return (node.runs as Array<Record<string, unknown>>).map(r => (typeof r.text === 'string' ? r.text : '')).join('');
  }
  if (Array.isArray(node.children)) {
    return (node.children as Array<Record<string, unknown>>).map(c => extractNodeText(c)).join('');
  }
  return '';
}
