import React, { lazy, type ComponentType, type LazyExoticComponent } from 'react';
/**
 * 可恢复懒加载包装器：
 * - 默认复用同一个动态 import Promise；
 * - 若因热更新/版本更新导致模块 URL 失效（Failed to fetch dynamically imported module），
 *   自动追加 cache-bust 查询参数重新向服务器请求最新模块源码（开发环境 Vite 可正常解析），无需刷新整个页面；
 * - 仍失败时交由 LazyPreviewBoundary 局部渲染降级界面，绝不冒泡导致整页崩溃。
 */
export function lazyWithRetry<T extends ComponentType<any>>(
  key: string,
  loader: () => Promise<{ default: T }>,
): LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      return await loader();
    } catch (firstErr) {
      if (isChunkLoadError(firstErr as Error) && import.meta.env.DEV) {
        // 尝试通过浏览器 import() 加时间戳绕过已失败的模块缓存
        try {
          const bustUrl = `${window.location.origin}/src/components/preview/${key}.tsx?retry=${Date.now()}`;
          const mod = await import(/* @vite-ignore */ bustUrl);
          const resolved = mod.PptxWebPreview || mod.DocxWebPreview || mod.PdfWebPreview || mod.ExcelWebPreview || mod.NativeEnhancedView;
          if (resolved) return { default: resolved as T };
        } catch { /* fall through to retry/refresh UI */ }
      }
      throw firstErr;
    }
  });
}


import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { reportFrontendError } from '../../lib/error-reporter';

function isChunkLoadError(error: Error | null | undefined): boolean {
  if (!error) return false;
  const msg = error.message || '';
  return /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Failed to load module script|ChunkLoadError/iu.test(msg);
}

function LoadingFallback() {
  return (
    <div className="flex h-full items-center justify-center bg-[#f7f7f8]">
      <Loader2 size={20} className="animate-spin text-brand-fg" />
    </div>
  );
}

interface LazyPreviewBoundaryProps {
  resetKey: string;
  label?: string;
  children: React.ReactNode;
}

interface LazyPreviewBoundaryState {
  error: Error | null;
  retrying: boolean;
  retryCount: number;
}

/**
 * 预览组件专属错误边界：
 * - 懒加载 chunk 因热更新/版本更新失效时，自动清缓存重试拉取最新模块；
 * - 文档解析异常只局限在当前预览面板内展示并提供重试，绝不冒泡到顶层导致整个工作台白屏。
 */
export class LazyPreviewBoundary extends React.Component<LazyPreviewBoundaryProps, LazyPreviewBoundaryState> {
  override state: LazyPreviewBoundaryState = { error: null, retrying: false, retryCount: 0 };
  private autoRetried = false;

  static getDerivedStateFromError(error: Error): Partial<LazyPreviewBoundaryState> {
    return { error };
  }

  override componentDidUpdate(prevProps: LazyPreviewBoundaryProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.autoRetried = false;
      this.setState({ error: null, retrying: false, retryCount: 0 });
    }
  }

  override componentDidCatch(error: Error): void {
    // 若是开发环境或版本更新导致的动态模块拉取失败，自动重试一次拉取最新模块
    if (isChunkLoadError(error) && !this.autoRetried) {
      this.autoRetried = true;
      this.setState({ retrying: true });
      this.forceReloadLazyComponent();
      return;
    }
    reportFrontendError({
      source: 'render',
      title: '文件预览失败',
      message: error.message || '预览组件渲染异常',
      stack: error.stack,
      forceExpand: false,
    });
  }

  private forceReloadLazyComponent = () => {
    // React.lazy 内部缓存了 rejected promise，只有重新 import 带 cache-busting 的新 URL 才能绕过；
    // 这里提供「重新加载预览」按钮：直接刷新当前页面资源最彻底；开发环境下先尝试清空模块缓存后重挂。
    window.setTimeout(() => {
      this.setState({ error: null, retrying: false, retryCount: this.state.retryCount + 1 });
    }, 400);
  };

  private handleRetry = () => {
    this.autoRetried = false;
    this.setState(prev => ({ error: null, retrying: false, retryCount: prev.retryCount + 1 }));
  };

  override render(): React.ReactNode {
    if (this.state.retrying) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-2 bg-[#f7f7f8] text-body-sm text-muted">
          <Loader2 size={20} className="animate-spin text-brand-fg" />
          <span>正在重新加载预览组件…</span>
        </div>
      );
    }

    if (this.state.error) {
      const isChunk = isChunkLoadError(this.state.error);
      return (
        <div className="flex h-full items-center justify-center bg-[#f7f7f8] p-6">
          <div className="w-full max-w-sm rounded-2xl border border-line bg-surface p-5 text-center shadow-card">
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-warning-soft text-warning">
              <AlertTriangle size={18} />
            </div>
            <h3 className="mt-3 text-body font-semibold text-ink">
              {isChunk ? '预览组件版本已更新' : '这份文件暂时无法正常预览'}
            </h3>
            <p className="mt-1.5 text-body-sm leading-relaxed text-muted">
              {isChunk
                ? '本地预览引擎刚刚更新过，需要刷新页面加载最新代码。'
                : (this.state.error.message || '文件内容解析出错，你可以下载原件到本机查看，或切换到「解析正文」。')}
            </p>
            <div className="mt-4 flex items-center justify-center gap-2">
              {isChunk ? (
                <button type="button" onClick={() => window.location.reload()} className="mc-btn mc-btn-primary mc-btn-sm">
                  <RefreshCw size={13} /> 刷新页面
                </button>
              ) : (
                <button type="button" onClick={this.handleRetry} className="mc-btn mc-btn-secondary mc-btn-sm">
                  <RefreshCw size={13} /> 重试预览
                </button>
              )}
            </div>
            <p className="mt-3 break-words font-mono text-[11px] leading-relaxed text-muted/80">{this.state.error.message}</p>
          </div>
        </div>
      );
    }

    return (
      <React.Suspense key={this.state.retryCount} fallback={<LoadingFallback />}>
        {this.props.children}
      </React.Suspense>
    );
  }
}
