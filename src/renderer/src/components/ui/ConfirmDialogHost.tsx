import { useEffect, useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../../lib/cn';

export interface ConfirmActionOptions {
  /** 简短的动作标题，例如「删除这条对话？」 */
  title: string;
  /** 一句后果说明：会失去什么、原件/关联数据是否受影响 */
  description?: string;
  /** 动作按钮文案，直接写动作本身（如「删除」「断开」「放弃修改」），不要写「确认xxx」 */
  confirmText?: string;
  cancelText?: string;
  /** 不可恢复的操作传 true：按钮用警示红，并默认聚焦「取消」 */
  danger?: boolean;
}

interface PendingConfirmRequest extends ConfirmActionOptions {
  resolve: (confirmed: boolean) => void;
}

const STORAGE_KEY = '__knowria_confirm_store__';

interface ConfirmStore {
  request: PendingConfirmRequest | null;
  listeners: Set<() => void>;
}

/**
 * 确认弹窗状态存在全局 store 中并用 useSyncExternalStore 订阅：
 * - 不依赖 useEffect 注册模块级回调，因此 Vite 热更新、React StrictMode 双执行、宿主重挂载都不会丢失响应；
 * - 宿主尚未挂载时请求先存进 store，宿主一渲染就会立即展示，绝不回退 window.confirm。
 */
function getConfirmStore(): ConfirmStore {
  const globalScope = globalThis as typeof globalThis & { [STORAGE_KEY]?: ConfirmStore };
  if (!globalScope[STORAGE_KEY]) {
    globalScope[STORAGE_KEY] = { request: null, listeners: new Set() };
  }
  return globalScope[STORAGE_KEY]!;
}

function setCurrentRequest(next: PendingConfirmRequest | null): void {
  const store = getConfirmStore();
  store.request = next;
  for (const listener of Array.from(store.listeners)) {
    listener();
  }
}

/** 全局统一的应用内确认弹窗（任何情况下都不调用浏览器原生 window.confirm）。 */
export function confirmAction(options: ConfirmActionOptions): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const store = getConfirmStore();
    if (store.request) {
      store.request.resolve(false);
    }
    setCurrentRequest({ ...options, resolve });
  });
}

export function ConfirmDialogHost() {
  const request = useSyncExternalStore(
    (listener: () => void) => {
      const store = getConfirmStore();
      store.listeners.add(listener);
      return () => { store.listeners.delete(listener); };
    },
    () => getConfirmStore().request,
  );

  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const confirmBtnRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  const settle = (confirmed: boolean) => {
    const store = getConfirmStore();
    const pending = store.request;
    setCurrentRequest(null);
    pending?.resolve(confirmed);
  };

  useEffect(() => {
    if (!request) {
      if (openerRef.current && document.contains(openerRef.current)) {
        openerRef.current.focus({ preventScroll: true });
      }
      openerRef.current = null;
      return;
    }

    if (!openerRef.current) {
      openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }

    const focusTimer = window.setTimeout(() => {
      // 危险操作默认停在「取消」上，避免误按回车直接删掉数据
      if (request.danger) cancelBtnRef.current?.focus();
      else confirmBtnRef.current?.focus();
    }, 20);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        settle(false);
        return;
      }
      if (event.key === 'Enter' && !request.danger) {
        const target = event.target as HTMLElement | null;
        if (target && target.tagName === 'BUTTON') return;
        event.preventDefault();
        settle(true);
        return;
      }
      if (event.key === 'Tab') {
        const root = dialogRef.current;
        if (!root) return;
        const items = Array.from(root.querySelectorAll<HTMLButtonElement>('button:not([disabled])'));
        if (items.length === 0) return;
        const first = items[0]!;
        const last = items[items.length - 1]!;
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [request]);

  if (typeof window === 'undefined' || !request) return null;

  const isDanger = Boolean(request.danger);
  const confirmText = request.confirmText ?? (isDanger ? '删除' : '继续');
  const cancelText = request.cancelText ?? '取消';

  // 确认弹窗即点即现（不依赖 RAF 透明度动画，避免窗口失焦/后台节流时卡在透明态挡住界面）
  return createPortal(
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="knowria-confirm-title"
      aria-describedby={request.description ? 'knowria-confirm-desc' : undefined}
      className="fixed inset-0 z-[4000] flex items-center justify-center bg-black/30 p-4"
      onClick={() => settle(false)}
    >
      <div
        ref={dialogRef}
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-[400px] rounded-[14px] bg-elevated p-5 text-ink shadow-[0_20px_50px_-12px_rgba(15,12,30,0.25),0_0_0_1px_var(--border-line)]"
      >
        <h3 id="knowria-confirm-title" className="text-[15px] font-semibold leading-6 tracking-[-0.01em] text-ink">
          {request.title}
        </h3>
        {request.description && (
          <p id="knowria-confirm-desc" className="mt-2 text-[13px] leading-[1.65] text-secondary">
            {request.description}
          </p>
        )}

        <div className="mt-5 flex items-center justify-end gap-2.5">
          <button
            ref={cancelBtnRef}
            type="button"
            onClick={() => settle(false)}
            className="mc-btn mc-btn-secondary"
          >
            {cancelText}
          </button>
          <button
            ref={confirmBtnRef}
            type="button"
            onClick={() => settle(true)}
            className={cn(
              'mc-btn focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-elevated)]',
              isDanger ? 'mc-btn-danger focus-visible:ring-danger/40' : 'mc-btn-primary',
            )}
          >
            {confirmText}
          </button>
        </div>
      </div>
    </div>,
    window.document.body,
  );
}
