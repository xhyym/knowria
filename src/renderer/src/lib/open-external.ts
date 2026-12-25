/** 在系统默认浏览器中打开外部链接（桌面端走 Electron shell，避免开出带应用 preload 的内嵌窗口） */
export function openExternalUrl(url: string): void {
  if (!/^https?:\/\//iu.test(url)) return;
  if (window.knowriaDesktop?.openExternal) {
    void window.knowriaDesktop.openExternal(url).catch(() => {
      window.open(url, '_blank', 'noopener,noreferrer');
    });
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}
