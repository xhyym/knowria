import { MessagePlugin } from 'tdesign-react';
import { getFrontendErrorsSnapshot, markErrorAsReported, reportFrontendError } from './error-reporter';

export type NotifyVariant = 'success' | 'error' | 'info';

/** 统一约定：普通成功/状态提示走顶部中间 tips；错误与失败统一进入右下角报错面板。 */
export function notifySuccess(message: string, duration = 2600): void {
  void MessagePlugin.success({ content: message, duration, placement: 'top' });
}

export function notifyInfo(message: string, duration = 2600): void {
  void MessagePlugin.info({ content: message, duration, placement: 'top' });
}

/** 若错误已由 api.ts 的 reportApiError 上报进右下角报错面板（15s 内存在相同消息的条目），则不重复追加。 */
export function notifyError(message: string, error?: unknown, detail?: string): void {
  const now = Date.now();
  const duplicated = getFrontendErrorsSnapshot().entries.some(
    item => item.message === message && now - item.timestamp < 15_000,
  );
  if (duplicated) {
    if (error) markErrorAsReported(error);
    return;
  }
  reportFrontendError({
    source: 'app',
    title: '操作失败',
    message: message || '操作失败，请稍后重试',
    ...(detail ? { detail } : {}),
    ...(error instanceof Error && error.stack ? { stack: error.stack } : {}),
  });
  if (error) markErrorAsReported(error);
}

export function notifyByVariant(message: string, variant: NotifyVariant = 'success'): void {
  if (variant === 'error') notifyError(message);
  else if (variant === 'info') notifyInfo(message);
  else notifySuccess(message);
}

/** 后台任务完成通知：顶部中间 tips 附带「查看」入口，失败则进入右下角报错面板。 */
export function notifyTaskResult(message: string, failed: boolean, onView: () => void): void {
  if (failed) {
    reportFrontendError({
      source: 'app',
      title: '后台任务失败',
      message,
    });
    return;
  }
  void MessagePlugin.success({
    content: (
      <span className="inline-flex items-center gap-2.5">
        <span>{message}</span>
        <button
          type="button"
          onClick={onView}
          className="font-medium text-brand-fg underline-offset-2 hover:underline"
        >
          查看
        </button>
      </span>
    ),
    duration: 6000,
    placement: 'top',
  });
}
