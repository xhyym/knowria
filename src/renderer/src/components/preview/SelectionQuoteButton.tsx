import { useEffect, useRef, useState, type RefObject } from 'react';
import { MessageSquarePlus } from 'lucide-react';
import { createPortal } from 'react-dom';
import { sendQuoteToChat } from '../../lib/quote-to-chat';

interface SelectionQuoteButtonProps {
  containerRef: RefObject<HTMLElement | null>;
  fileName: string;
  /** 根据选中文本所在的 DOM 节点计算位置提示（如 第 N 页 / 第 N 段） */
  getLocationHint?: (anchorNode: Node | null) => string | undefined;
  enabled?: boolean;
}

/** 在指定预览容器内选中文字后，在选区上方浮出轻量「引用到对话」按钮 */
export function SelectionQuoteButton({ containerRef, fileName, getLocationHint, enabled = true }: SelectionQuoteButtonProps) {
  const [pos, setPos] = useState<{ x: number; y: number; text: string; anchorNode: Node | null } | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!enabled) { setPos(null); return undefined; }

    const checkSelection = () => {
      const container = containerRef.current;
      if (!container) { setPos(null); return; }
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) { setPos(null); return; }
      const text = sel.toString().trim();
      if (text.length < 2) { setPos(null); return; }
      const range = sel.getRangeAt(0);
      if (!container.contains(range.commonAncestorContainer)) { setPos(null); return; }
      const rects = range.getClientRects();
      const rect = rects.length > 0 ? rects[0]! : range.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) { setPos(null); return; }
      setPos({
        x: Math.min(window.innerWidth - 80, Math.max(80, rect.left + rect.width / 2)),
        y: Math.max(12, rect.top - 10),
        text,
        anchorNode: range.startContainer,
      });
    };

    const onMouseUp = () => window.setTimeout(checkSelection, 10);
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Shift' || e.key.startsWith('Arrow')) checkSelection();
    };
    const onScrollOrResize = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) setPos(null);
    };

    document.addEventListener('mouseup', onMouseUp);
    document.addEventListener('keyup', onKeyUp);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      document.removeEventListener('mouseup', onMouseUp);
      document.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [containerRef, enabled]);

  if (!pos) return null;

  return createPortal(
    <div
      style={{ position: 'fixed', left: pos.x, top: pos.y, transform: 'translate(-50%, -100%)', zIndex: 4200 }}
      onMouseDown={e => e.preventDefault()}
    >
      <button
        ref={buttonRef}
        type="button"
        onClick={() => {
          const hint = getLocationHint?.(pos.anchorNode);
          sendQuoteToChat({ fileName, quote: pos.text, ...(hint ? { locationHint: hint } : {}) });
          window.getSelection()?.removeAllRanges();
          setPos(null);
        }}
        className="flex h-8 items-center gap-1.5 rounded-full bg-[#1f1f2b] px-3 text-[12px] font-medium text-white shadow-lg transition-transform hover:scale-[1.03] active:scale-95"
      >
        <MessageSquarePlus size={13.5} />
        <span>引用到对话</span>
      </button>
    </div>,
    document.body,
  );
}
