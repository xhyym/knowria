/// <reference types="vite/client" />

import type { DesktopFilePickerResult, DesktopNavigateTarget, DesktopQuickBarStatus, DesktopUpdateState } from '../shared/contracts';

declare global {
  interface Window {
    knowriaDesktop?: {
      platform: 'darwin' | 'win32' | 'linux';
      version: string;
      completeOnboarding?: () => Promise<void>;
      openOnboarding?: () => Promise<void>;
      selectStorageFolder?: () => Promise<{ canceled: boolean; path?: string }>;
      openExternal?: (url: string) => Promise<void>;
      selectDocumentFiles?: () => Promise<DesktopFilePickerResult>;
      readSelectedDocumentFile?: (fileId: string) => Promise<Uint8Array>;
      showNotification?: (title: string, body: string) => Promise<void>;
      checkForUpdates?: () => Promise<void>;
      downloadUpdate?: () => Promise<void>;
      installUpdate?: () => Promise<void>;
      getUpdateState?: () => Promise<DesktopUpdateState>;
      onUpdateState?: (listener: (state: DesktopUpdateState) => void) => () => void;
      hideQuickBar?: () => Promise<void>;
      resizeQuickBar?: (height: number) => Promise<void>;
      setQuickBarPinned?: (pinned: boolean) => Promise<void>;
      openMainTarget?: (target?: DesktopNavigateTarget) => Promise<void>;
      getQuickBarStatus?: () => Promise<DesktopQuickBarStatus>;
      setQuickBarConfig?: (patch: { enabled?: boolean; accelerator?: string }) => Promise<DesktopQuickBarStatus>;
      toggleQuickBar?: () => Promise<void>;
      onQuickBarFocus?: (listener: () => void) => () => void;
      onNavigateTarget?: (listener: (target: DesktopNavigateTarget) => void) => () => void;
    };
  }
}

export {};
