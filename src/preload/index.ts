import { contextBridge, ipcRenderer } from 'electron';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { DesktopFilePickerResult, DesktopNavigateTarget, DesktopQuickBarStatus, DesktopUpdateState } from '../shared/contracts.ts';

// 只向渲染进程公开界面适配所需的运行环境信息，不开放 Node.js 能力。
contextBridge.exposeInMainWorld('knowriaDesktop', {
  platform: process.platform,
  completeOnboarding: (): Promise<void> => ipcRenderer.invoke('knowria:complete-onboarding') as Promise<void>,
  openOnboarding: (): Promise<void> => ipcRenderer.invoke('knowria:open-onboarding') as Promise<void>,
  version: process.versions.electron,
  selectStorageFolder: (): Promise<{ canceled: boolean; path?: string }> => ipcRenderer.invoke('knowria:select-storage-folder') as Promise<{ canceled: boolean; path?: string }>,
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke('knowria:open-external', url) as Promise<void>,
  selectDocumentFiles: (): Promise<DesktopFilePickerResult> => ipcRenderer.invoke('knowria:select-document-files') as Promise<DesktopFilePickerResult>,
  readSelectedDocumentFile: (fileId: string): Promise<Uint8Array> => ipcRenderer.invoke('knowria:read-selected-document-file', fileId) as Promise<Uint8Array>,
  showNotification: (title: string, body: string): Promise<void> => ipcRenderer.invoke('knowria:show-notification', title, body) as Promise<void>,
  checkForUpdates: (): Promise<void> => ipcRenderer.invoke('knowria:check-for-updates') as Promise<void>,
  downloadUpdate: (): Promise<void> => ipcRenderer.invoke('knowria:download-update') as Promise<void>,
  installUpdate: (): Promise<void> => ipcRenderer.invoke('knowria:install-update') as Promise<void>,
  getUpdateState: (): Promise<DesktopUpdateState> => ipcRenderer.invoke('knowria:get-update-state') as Promise<DesktopUpdateState>,
  onUpdateState: (listener: (state: DesktopUpdateState) => void): (() => void) => {
    const handleUpdateState = (_event: Electron.IpcRendererEvent, state: DesktopUpdateState): void => listener(state);
    ipcRenderer.on('knowria:update-state', handleUpdateState);
    return () => ipcRenderer.removeListener('knowria:update-state', handleUpdateState);
  },
  hideQuickBar: (): Promise<void> => ipcRenderer.invoke('knowria:hide-quickbar') as Promise<void>,
  resizeQuickBar: (height: number): Promise<void> => ipcRenderer.invoke('knowria:resize-quickbar', height) as Promise<void>,
  setQuickBarPinned: (pinned: boolean): Promise<void> => ipcRenderer.invoke('knowria:set-quickbar-pinned', pinned) as Promise<void>,
  openMainTarget: (target?: DesktopNavigateTarget): Promise<void> => ipcRenderer.invoke('knowria:quickbar-open-main', target) as Promise<void>,
  getQuickBarStatus: (): Promise<DesktopQuickBarStatus> => ipcRenderer.invoke('knowria:get-quickbar-status') as Promise<DesktopQuickBarStatus>,
  setQuickBarConfig: (patch: { enabled?: boolean; accelerator?: string }): Promise<DesktopQuickBarStatus> =>
    ipcRenderer.invoke('knowria:set-quickbar-config', patch) as Promise<DesktopQuickBarStatus>,
  toggleQuickBar: (): Promise<void> => ipcRenderer.invoke('knowria:toggle-quickbar') as Promise<void>,
  onQuickBarFocus: (listener: () => void): (() => void) => {
    const handleFocus = (): void => listener();
    ipcRenderer.on('knowria:quickbar-focus', handleFocus);
    return () => ipcRenderer.removeListener('knowria:quickbar-focus', handleFocus);
  },
  onNavigateTarget: (listener: (target: DesktopNavigateTarget) => void): (() => void) => {
    const handleNavigate = (_event: Electron.IpcRendererEvent, target: DesktopNavigateTarget): void => listener(target);
    ipcRenderer.on('knowria:navigate-target', handleNavigate);
    return () => ipcRenderer.removeListener('knowria:navigate-target', handleNavigate);
  },
});
