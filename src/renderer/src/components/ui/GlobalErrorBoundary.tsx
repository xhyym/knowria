import { AlertTriangle, RotateCcw, RefreshCw } from 'lucide-react';
import React from 'react';
import { expandErrorPanel, markErrorAsReported, reportFrontendError } from '../../lib/error-reporter';

interface GlobalErrorBoundaryProps {
  children: React.ReactNode;
}

interface GlobalErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

/**
 * 顶层渲染错误边界：避免单个组件异常导致整页白屏，
 * 并将完整报错与组件堆栈实时推送到右下角错误面板。
 */
export class GlobalErrorBoundary extends React.Component<
  GlobalErrorBoundaryProps,
  GlobalErrorBoundaryState
> {
  override state: GlobalErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): GlobalErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || '页面渲染时发生未捕获异常',
    };
  }

  override componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    markErrorAsReported(error);
    const stackParts = [
      error.stack?.trim(),
      errorInfo.componentStack ? `React Component Stack:${errorInfo.componentStack}` : undefined,
    ].filter(Boolean);

    reportFrontendError({
      source: 'render',
      title: error.name && error.name !== 'Error' ? `渲染异常 · ${error.name}` : '页面渲染异常',
      message: error.message || '组件树渲染失败',
      stack: stackParts.join('\n\n'),
      forceExpand: true,
    });
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  override render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="flex h-screen w-screen items-center justify-center bg-canvas px-6 text-ink">
        <div className="w-full max-w-[440px] rounded-2xl border border-line bg-surface p-6 shadow-[0_18px_48px_rgba(0,0,0,0.08)]">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400">
              <AlertTriangle size={20} strokeWidth={1.9} />
            </div>
            <div className="min-w-0 flex-1">
              <h1 className="text-[16px] font-semibold tracking-[-0.01em] text-ink">
                页面渲染遇到异常
              </h1>
              <p className="mt-1 text-[13px] leading-5 text-secondary">
                系统已捕获本次渲染错误并输出到右下角错误面板，你可以直接复制完整诊断信息或尝试恢复页面。
              </p>
            </div>
          </div>

          <div className="mt-4 rounded-xl border border-rose-500/20 bg-rose-500/[0.04] px-3.5 py-2.5 font-mono text-[12px] leading-5 text-rose-700 break-words select-text dark:text-rose-300">
            {this.state.errorMessage}
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={this.handleReset}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-[13px] font-medium text-accent-fg transition-opacity hover:opacity-90"
            >
              <RotateCcw size={14} strokeWidth={1.8} />
              尝试恢复
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-canvas px-3.5 text-[13px] font-medium text-ink transition-colors hover:bg-hover"
            >
              <RefreshCw size={14} strokeWidth={1.8} />
              刷新页面
            </button>
            <button
              type="button"
              onClick={expandErrorPanel}
              className="ml-auto text-[12px] font-medium text-secondary underline-offset-4 hover:text-ink hover:underline"
            >
              展开右下角详情
            </button>
          </div>
        </div>
      </div>
    );
  }
}
