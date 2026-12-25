/** 全量备份与恢复共享契约：逻辑快照 zip（跨 SQLite / PostgreSQL 均可恢复） */

export interface BackupManifest {
  format: 'knowria-workspace-backup';
  version: 1;
  createdAt: string;
  workspaceName: string;
  counts: {
    knowledgeBases: number;
    documents: number;
    notes: number;
    threads: number;
    messages: number;
    binaryFiles: number;
  };
  /** manifest 内文件清单（用于完整性校验） */
  files: Array<{ path: string; size: number }>;
  appVersion?: string;
}

export interface BackupRestorePreview {
  manifest: BackupManifest;
  validation: { ok: boolean; warnings: string[] };
}

export interface CloudBackupFile {
  key: string;
  sizeBytes: number;
  lastModified?: string;
}

export type RestoreMode = 'into_new_workspace' | 'merge_current_workspace';

export interface RestoreSummary {
  workspaceId: string;
  workspaceName: string;
  restored: { knowledgeBases: number; documents: number; notes: number; threads: number };
  warnings: string[];
}
