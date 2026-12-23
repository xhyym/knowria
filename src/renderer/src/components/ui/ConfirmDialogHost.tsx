import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../../lib/cn';
import { MODAL_BACKDROP_VARIANTS, MODAL_PANEL_VARIANTS } from '../../lib/motion';

export interface ConfirmActionOptions {
  title: string;
  description?: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
}

interface PendingConfirmRequest extends ConfirmActionOptions {
  resolve: (confirmed: boolean) => void;
}

type ConfirmListener = (request: PendingConfirmRequest | null) => void;

let activeListener: ConfirmListener | null = null;
let currentPending: PendingConfirmRequest | null = null;

/** 全局统一的 Notion × Apple 风格确认弹窗（替代浏览器原生 window.confirm）。 */
export function confirmAction(options: ConfirmActionOptions): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    if (!activeListener) {
      // 极端兜底：宿主尚未挂载时退回原生确认，不静默放行危险操作
      const text = options.description ? `${options.title}\n\n${options.description}` : options.title;
      resolve(window.confirm(text));
      return;
    }
    if (currentPending) {
      currentPending.resolve(false);
    }
    const request: PendingConfirmRequest = {
      ...options,
      resolve,
    };
    currentPending = request;
    activeListener(request);
  });
}

export function ConfirmDialogHost() {
  const [request, setRequest] = useState<PendingConfirmRequest | null>(null);

  useEffect(() => {
    activeListener = setRequest;
    return () => {
      if (activeListener === setRequest) {
        activeListener = null;
      }
      if (currentPending) {
        currentPending.resolve(false);
        currentPending = null;
      }
    };
  }, []);

  const settle = (confirmed: boolean) => {
    const pending = currentPending;
    currentPending = null;
    setRequest(null);
    pending?.resolve(confirmed);
  };

  useEffect(() => {
    if (!request) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        settle(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [request]);

  if (typeof window === 'undefined') return null;

  const isDanger = Boolean(request?.danger);
  const confirmText = request?.confirmText ?? (isDanger ? '确认删除' : '确定');
  const cancelText = request?.cancelText ?? '取消';

  return createPortal(
    <AnimatePresence>
      {request && (
        <motion.div
          key="confirm-dialog-backdrop"
          variants={MODAL_BACKDROP_VARIANTS}
          initial="hidden"
          animate="visible"
          exit="exit"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="knowria-confirm-title"
          aria-describedby={request.description ? 'knowria-confirm-desc' : undefined}
          className="fixed inset-0 z-[110] flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]"
          onClick={() => settle(false)}
        >
          <motion.div
            variants={MODAL_PANEL_VARIANTS}
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-[420px] overflow-hidden rounded-2xl border border-line bg-canvas shadow-2xl"
          >
        <div className="flex items-start gap-3.5 px-5 pb-4 pt-5">
          <div
            className={cn(
              'mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl',
              isDanger
                ? 'bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400'
                : 'bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400',
            )}
          >
            {isDanger ? <Trash2 size={17} /> : <AlertTriangle size={17} />}
          </div>
          <div className="min-w-0 flex-1">
            <h3 id="knowria-confirm-title" className="text-body-lg font-semibold leading-6 text-ink">
              {request.title}
            </h3>
            {request.description && (
              <p
                id="knowria-confirm-desc"
                className="mt-1.5 text-body-sm leading-relaxed text-secondary"
              >
                {request.description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => settle(false)}
            aria-label="关闭确认框"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink"
          >
            <X size={15} />
          </button>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-line bg-surface/70 px-5 py-3">
          <button
            type="button"
            autoFocus={isDanger}
            onClick={() => settle(false)}
            className="inline-flex h-8 items-center rounded-lg border border-line-strong bg-surface px-3.5 text-label font-medium text-ink transition-colors hover:bg-hover"
          >
            {cancelText}
          </button>
          <button
            type="button"
            autoFocus={!isDanger}
            onClick={() => settle(true)}
            className={cn(
              'inline-flex h-8 items-center rounded-lg px-3.5 text-label font-medium transition-opacity hover:opacity-90',
              isDanger
                ? 'bg-rose-600 text-white dark:bg-rose-500'
                : 'bg-accent text-accent-fg',
            )}
          >
            {confirmText}
          </button>
        </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    window.document.body,
  );
}
