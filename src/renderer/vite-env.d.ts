/// <reference types="vite/client" />

import type { DesktopFilePickerResult, DesktopUpdateState } from '../shared/contracts';

declare global {
  interface Window {
    knowriaDesktop?: {
      platform: 'darwin' | 'win32' | 'linux';
      version: string;
      selectDocumentFiles?: () => Promise<DesktopFilePickerResult>;
      readSelectedDocumentFile?: (fileId: string) => Promise<Uint8Array>;
      showNotification?: (title: string, body: string) => Promise<void>;
      checkForUpdates?: () => Promise<void>;
      downloadUpdate?: () => Promise<void>;
      installUpdate?: () => Promise<void>;
      getUpdateState?: () => Promise<DesktopUpdateState>;
      onUpdateState?: (listener: (state: DesktopUpdateState) => void) => () => void;
    };
  }
}

export {};
