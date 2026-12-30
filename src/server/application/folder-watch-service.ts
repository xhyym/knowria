import { randomUUID } from 'node:crypto';
import { createReadStream, watch, type FSWatcher } from 'node:fs';
import { lstat, readdir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { FolderWatchBinding, FolderWatchStatus, FolderWatchSyncSummary } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { getDocumentMimeType, MAX_DOCUMENT_UPLOAD_BYTES } from '../../shared/document-types.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { loadEnvConfig } from '../env.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { documentRepository, knowledgeBaseRepository, settingsRepository } from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { RequestContext } from './access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { removeDocuments } from './document-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { enqueueDocumentImport } from './task-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { checksumStagedUpload, deleteStagedUpload, stageUploadedFile } from './upload-staging-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { notifyFolderWatchAutomationEvent } from './automation-service.ts';

const WATCH_CONFIGS_KEY = 'folder_watch_configs_v1';
const WATCH_STATE_KEY_PREFIX = 'folder_watch_state_v1:';
const MAX_FOLDER_WATCHES = 30;
const MAX_FILES_PER_WATCH = 1000;
const WATCH_DEBOUNCE_MS = 1500;
const FALLBACK_POLL_INTERVAL_MS = 60_000;

const IGNORED_DIR_NAMES = new Set([
  'node_modules',
  '__pycache__',
  '.git',
  '.svn',
  '.hg',
  '.idea',
  '.vscode',
  '.Trash',
  'dist',
  'build',
  'out',
  '.next',
  'target',
]);

const SENSITIVE_PATH_SEGMENTS = new Set([
  '.ssh',
  '.gnupg',
  '.aws',
  '.kube',
  '.docker',
]);

interface PersistedFolderWatchConfig {
  id: string;
  workspaceId: string;
  knowledgeBaseId: string;
  folderPath: string;
  recursive: boolean;
  enabled: boolean;
  syncDeletes: boolean;
  createdBy: string;
  lastError?: string;
  lastSyncedAt?: string;
  trackedFileCount: number;
  createdAt: string;
  updatedAt: string;
}

interface TrackedWatchedFile {
  documentId: string;
  relativePath: string;
  title: string;
  folderPath: string;
  sizeBytes: number;
  mtimeMs: number;
  checksum: string;
  syncedAt: string;
}

interface PersistedWatchState {
  files: Record<string, TrackedWatchedFile>;
  updatedAt: string;
}

interface ActiveWatchHandle {
  watcher?: FSWatcher;
  debounceTimer?: NodeJS.Timeout;
  pollTimer?: NodeJS.Timeout;
}

let configLock: Promise<unknown> = Promise.resolve();
const activeHandles = new Map<string, ActiveWatchHandle>();
const runtimeStatuses = new Map<string, { status: FolderWatchStatus; lastError?: string }>();
const syncQueues = new Map<string, Promise<unknown>>();
let serviceStopped = false;

function withConfigLock<T>(task: () => Promise<T>): Promise<T> {
  const next = configLock.catch(() => undefined).then(task);
  configLock = next.catch(() => undefined);
  return next;
}

function withWatchSyncLock<T>(watchId: string, task: () => Promise<T>): Promise<T> {
  const previous = syncQueues.get(watchId) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(task);
  const settled = next.finally(() => {
    if (syncQueues.get(watchId) === settled) {
      syncQueues.delete(watchId);
    }
  });
  syncQueues.set(watchId, settled);
  return next;
}

function watchStateKey(watchId: string): string {
  return `${WATCH_STATE_KEY_PREFIX}${watchId}`;
}

function normalizeConfigs(raw: unknown): PersistedFolderWatchConfig[] {
  if (!Array.isArray(raw)) return [];
  const now = new Date().toISOString();
  const result: PersistedFolderWatchConfig[] = [];
  const seenIds = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : '';
    const workspaceId = typeof item.workspaceId === 'string' && item.workspaceId.trim() ? item.workspaceId.trim() : '';
    const knowledgeBaseId = typeof item.knowledgeBaseId === 'string' && item.knowledgeBaseId.trim() ? item.knowledgeBaseId.trim() : '';
    const folderPath = typeof item.folderPath === 'string' && item.folderPath.trim() ? item.folderPath.trim() : '';
    if (!id || !workspaceId || !knowledgeBaseId || !folderPath || seenIds.has(id)) continue;
    seenIds.add(id);
    result.push({
      id,
      workspaceId,
      knowledgeBaseId,
      folderPath,
      recursive: item.recursive !== false,
      enabled: item.enabled !== false,
      syncDeletes: item.syncDeletes === true,
      createdBy: typeof item.createdBy === 'string' && item.createdBy.trim() ? item.createdBy.trim() : 'local-user',
      ...(typeof item.lastError === 'string' && item.lastError.trim() ? { lastError: item.lastError.trim() } : {}),
      ...(typeof item.lastSyncedAt === 'string' && !Number.isNaN(Date.parse(item.lastSyncedAt)) ? { lastSyncedAt: item.lastSyncedAt } : {}),
      trackedFileCount: typeof item.trackedFileCount === 'number' && Number.isFinite(item.trackedFileCount) ? Math.max(0, Math.floor(item.trackedFileCount)) : 0,
      createdAt: typeof item.createdAt === 'string' && !Number.isNaN(Date.parse(item.createdAt)) ? item.createdAt : now,
      updatedAt: typeof item.updatedAt === 'string' && !Number.isNaN(Date.parse(item.updatedAt)) ? item.updatedAt : now,
    });
  }
  return result;
}

async function readConfigs(): Promise<PersistedFolderWatchConfig[]> {
  const raw = await settingsRepository.readAppSettingDoc(WATCH_CONFIGS_KEY);
  return normalizeConfigs(raw);
}

async function writeConfigs(configs: PersistedFolderWatchConfig[]): Promise<void> {
  await settingsRepository.saveAppSettingDoc(WATCH_CONFIGS_KEY, configs);
}

async function readWatchState(watchId: string): Promise<PersistedWatchState> {
  const raw = await settingsRepository.readAppSettingDoc(watchStateKey(watchId));
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { files: {}, updatedAt: new Date().toISOString() };
  }
  const record = raw as Record<string, unknown>;
  const rawFiles = record.files && typeof record.files === 'object' && !Array.isArray(record.files)
    ? record.files as Record<string, unknown>
    : {};
  const files: Record<string, TrackedWatchedFile> = {};
  for (const [relPath, entry] of Object.entries(rawFiles)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    if (typeof item.documentId !== 'string' || typeof item.checksum !== 'string') continue;
    files[relPath] = {
      documentId: item.documentId,
      relativePath: relPath,
      title: typeof item.title === 'string' ? item.title : basename(relPath),
      folderPath: typeof item.folderPath === 'string' ? item.folderPath : '',
      sizeBytes: typeof item.sizeBytes === 'number' ? item.sizeBytes : 0,
      mtimeMs: typeof item.mtimeMs === 'number' ? item.mtimeMs : 0,
      checksum: item.checksum,
      syncedAt: typeof item.syncedAt === 'string' ? item.syncedAt : new Date().toISOString(),
    };
  }
  return {
    files,
    updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : new Date().toISOString(),
  };
}

async function writeWatchState(watchId: string, files: Record<string, TrackedWatchedFile>): Promise<void> {
  await settingsRepository.saveAppSettingDoc(watchStateKey(watchId), {
    files,
    updatedAt: new Date().toISOString(),
  } satisfies PersistedWatchState);
}

function toPublicBinding(config: PersistedFolderWatchConfig): FolderWatchBinding {
  const runtime = runtimeStatuses.get(config.id);
  const status: FolderWatchStatus = !config.enabled
    ? 'paused'
    : (runtime?.status ?? (config.lastError ? 'error' : 'watching'));
  const lastError = runtime?.status === 'watching' || runtime?.status === 'syncing'
    ? undefined
    : (runtime?.lastError ?? config.lastError);
  return {
    id: config.id,
    workspaceId: config.workspaceId,
    knowledgeBaseId: config.knowledgeBaseId,
    folderPath: config.folderPath,
    recursive: config.recursive,
    enabled: config.enabled,
    syncDeletes: config.syncDeletes,
    status,
    ...(lastError ? { lastError } : {}),
    ...(config.lastSyncedAt ? { lastSyncedAt: config.lastSyncedAt } : {}),
    trackedFileCount: config.trackedFileCount,
    createdAt: config.createdAt,
    updatedAt: config.updatedAt,
  };
}

function isPathInsideOrEqual(target: string, base: string): boolean {
  const normalizedTarget = resolve(target);
  const normalizedBase = resolve(base);
  if (normalizedTarget === normalizedBase) return true;
  const rel = relative(normalizedBase, normalizedTarget);
  return Boolean(rel) && !rel.startsWith('..') && !isAbsolute(rel);
}

function expandHomeShortcut(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed === '~') return homedir();
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return join(homedir(), trimmed.slice(2));
  }
  return trimmed;
}

/** 校验待监听的本地目录路径，拦截系统敏感目录与 Knowria 自身内部数据目录。 */
export async function validateWatchFolderPath(rawPath: string): Promise<string> {
  const expanded = expandHomeShortcut(rawPath);
  if (!expanded || expanded.length > 1000 || /[\u0000-\u001f\u007f]/u.test(expanded)) {
    throw new Error('目录路径无效');
  }
  if (!isAbsolute(expanded)) {
    throw new Error('请提供本地绝对目录路径');
  }

  let resolvedPath: string;
  try {
    const info = await stat(expanded);
    if (!info.isDirectory()) throw new Error('所选路径不是文件夹');
    resolvedPath = await realpath(expanded);
  } catch (error) {
    if (error instanceof Error && error.message === '所选路径不是文件夹') throw error;
    throw new Error('无法访问该目录，请确认路径存在且具有读取权限', { cause: error });
  }

  const normalized = resolve(resolvedPath);
  const rootDir = resolve(sep);
  if (normalized === rootDir || normalized === resolve(homedir())) {
    throw new Error('为避免扫描整个系统或用户主目录，请选择具体的子文件夹');
  }

  const forbiddenPrefixes = process.platform === 'win32'
    ? ['C:\\Windows', 'C:\\Program Files', 'C:\\Program Files (x86)', 'C:\\ProgramData']
    : ['/System', '/usr', '/bin', '/sbin', '/etc', '/private/etc', '/var/db', '/private/var/db', '/var/root', '/private/var/root', '/var/log', '/private/var/log', '/var/run', '/private/var/run', '/proc', '/sys', '/dev', '/Library/Keychains'];
  for (const prefix of forbiddenPrefixes) {
    if (isPathInsideOrEqual(normalized, prefix)) {
      throw new Error('不能监听系统目录，请选择你的工作或文档文件夹');
    }
  }

  const segments = normalized.split(/[\\/]+/u).filter(Boolean);
  if (segments.some(segment => SENSITIVE_PATH_SEGMENTS.has(segment.toLowerCase()))) {
    throw new Error('不能监听凭据或密钥目录');
  }

  const envConfig = loadEnvConfig();
  const rawInternalRoots = [
    resolve(process.cwd(), envConfig.storageRoot),
    resolve(process.cwd(), envConfig.uploadStagingRoot),
    dirname(resolve(process.cwd(), envConfig.dbPath)),
  ];
  const internalRoots = await Promise.all(
    rawInternalRoots.map(async (dir) => realpath(dir).catch(() => dir)),
  );
  for (const internalRoot of internalRoots) {
    if (isPathInsideOrEqual(normalized, internalRoot) || isPathInsideOrEqual(internalRoot, normalized)) {
      throw new Error('不能监听 Knowria 内部数据存储目录，避免循环同步');
    }
  }

  return normalized;
}

function isIgnoredFileName(name: string): boolean {
  if (!name || name.startsWith('.')) return true;
  if (name.startsWith('~$') || name.startsWith('~WRL') || name.startsWith('.~lock.')) return true;
  const lower = name.toLowerCase();
  if (lower === 'thumbs.db' || lower === 'desktop.ini') return true;
  if (lower.endsWith('.tmp') || lower.endsWith('.part') || lower.endsWith('.crdownload') || lower.endsWith('.swp') || lower.endsWith('.swo') || lower.endsWith('~')) {
    return true;
  }
  return false;
}

interface DiscoveredLocalFile {
  absPath: string;
  relativePath: string;
  fileName: string;
  folderPath: string;
  mimeType: string;
  sizeBytes: number;
  mtimeMs: number;
}

async function scanDirectoryForSupportedFiles(rootDir: string, recursive: boolean): Promise<DiscoveredLocalFile[]> {
  const realRoot = await realpath(rootDir);
  const discovered: DiscoveredLocalFile[] = [];

  const walk = async (currentDir: string): Promise<void> => {
    if (discovered.length >= MAX_FILES_PER_WATCH) return;
    let entries;
    try {
      entries = await readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (discovered.length >= MAX_FILES_PER_WATCH) break;
      const name = entry.name;
      if (!name || name.startsWith('.')) continue;
      if (entry.isSymbolicLink()) continue;

      const absPath = join(currentDir, name);
      if (entry.isDirectory()) {
        if (!recursive) continue;
        if (IGNORED_DIR_NAMES.has(name)) continue;
        await walk(absPath);
        continue;
      }
      if (!entry.isFile()) continue;
      if (isIgnoredFileName(name)) continue;

      const mimeType = getDocumentMimeType(name);
      if (!mimeType) continue;

      let fileInfo;
      try {
        fileInfo = await lstat(absPath);
        if (!fileInfo.isFile() || fileInfo.isSymbolicLink()) continue;
        if (fileInfo.size <= 0 || fileInfo.size > MAX_DOCUMENT_UPLOAD_BYTES) continue;
        const realFilePath = await realpath(absPath);
        if (!isPathInsideOrEqual(realFilePath, realRoot)) continue;
      } catch {
        continue;
      }

      const relPath = relative(realRoot, absPath).replaceAll('\\', '/');
      const relDir = dirname(relPath);
      const folderPath = relDir === '.' ? '' : relDir;
      if (folderPath.length > 500 || name.length > 200) continue;

      discovered.push({
        absPath,
        relativePath: relPath,
        fileName: name,
        folderPath,
        mimeType,
        sizeBytes: fileInfo.size,
        mtimeMs: Math.floor(fileInfo.mtimeMs),
      });
    }
  };

  await walk(realRoot);
  return discovered;
}

function buildWatchContext(config: PersistedFolderWatchConfig): RequestContext {
  return {
    userId: config.createdBy || 'local-user',
    workspaceId: config.workspaceId,
    role: 'owner',
    isInstanceAdmin: true,
    syncDeviceId: 'folder-watch',
  };
}

function computeWatchedDocumentTitle(file: DiscoveredLocalFile, allFiles: DiscoveredLocalFile[]): string {
  const duplicateFileNameCount = allFiles.filter(item => item.fileName === file.fileName).length;
  if (duplicateFileNameCount <= 1 || !file.folderPath) return file.fileName;
  const candidate = `${file.fileName} (${file.folderPath})`;
  return candidate.length <= 200 ? candidate : file.fileName;
}

/** 对单个监听绑定执行一次完整增量对账（新增 / 更新 / 可选删除）。 */
export async function reconcileFolderWatch(watchId: string): Promise<FolderWatchSyncSummary> {
  return withWatchSyncLock(watchId, async () => {
    const configs = await readConfigs();
    const config = configs.find(item => item.id === watchId);
    if (!config) throw new Error('目录监听配置不存在');

    const kb = await knowledgeBaseRepository.findById(config.knowledgeBaseId, config.workspaceId);
    if (!kb) {
      stopWatchHandle(watchId);
      throw new Error('绑定的知识库已不存在');
    }

    runtimeStatuses.set(watchId, { status: 'syncing' });
    let addedCount = 0;
    let updatedCount = 0;
    let deletedCount = 0;
    let skippedCount = 0;

    try {
      const folderStat = await stat(config.folderPath).catch(() => null);
      if (!folderStat || !folderStat.isDirectory()) {
        throw new Error('绑定的本地目录不存在或无法访问');
      }

      const discovered = await scanDirectoryForSupportedFiles(config.folderPath, config.recursive);
      const state = await readWatchState(watchId);
      const nextFiles: Record<string, TrackedWatchedFile> = { ...state.files };
      const currentRelPaths = new Set(discovered.map(file => file.relativePath));
      const watchContext = buildWatchContext(config);

      for (const file of discovered) {
        const tracked = nextFiles[file.relativePath];
        if (tracked && tracked.sizeBytes === file.sizeBytes && tracked.mtimeMs === file.mtimeMs) {
          const existingDoc = await documentRepository.findById(tracked.documentId);
          if (existingDoc && existingDoc.knowledgeBaseId === config.knowledgeBaseId) {
            skippedCount += 1;
            continue;
          }
        }

        let staged: { id: string; sizeBytes: number };
        try {
          staged = await stageUploadedFile(createReadStream(file.absPath));
        } catch {
          skippedCount += 1;
          continue;
        }

        try {
          const checksum = await checksumStagedUpload(staged.id);
          const trackedDoc = tracked ? await documentRepository.findById(tracked.documentId) : undefined;
          const validTrackedDoc = trackedDoc && trackedDoc.knowledgeBaseId === config.knowledgeBaseId
            ? trackedDoc
            : undefined;

          if (validTrackedDoc && tracked && tracked.checksum === checksum) {
            await deleteStagedUpload(staged.id);
            nextFiles[file.relativePath] = {
              ...tracked,
              sizeBytes: file.sizeBytes,
              mtimeMs: file.mtimeMs,
              syncedAt: new Date().toISOString(),
            };
            skippedCount += 1;
            continue;
          }

          const title = computeWatchedDocumentTitle(file, discovered);
          let targetDoc = validTrackedDoc;
          if (!targetDoc) {
            const sameNameDoc = await documentRepository.findByKnowledgeBaseAndTitle(config.knowledgeBaseId, title);
            if (sameNameDoc && sameNameDoc.folderPath === file.folderPath) {
              targetDoc = sameNameDoc;
            }
          }

          const documentId = targetDoc ? targetDoc.id : randomUUID();
          await enqueueDocumentImport({
            knowledgeBaseId: config.knowledgeBaseId,
            title: targetDoc ? targetDoc.title : title,
            fileName: file.fileName,
            expectedChecksum: checksum,
            ...(file.folderPath ? { folderPath: file.folderPath } : {}),
            stagingFileId: staged.id,
            sourceType: 'file',
            mimeType: file.mimeType,
            documentId,
            ...(targetDoc ? { replaceExisting: true } : {}),
          }, watchContext);

          nextFiles[file.relativePath] = {
            documentId,
            relativePath: file.relativePath,
            title: targetDoc ? targetDoc.title : title,
            folderPath: file.folderPath,
            sizeBytes: file.sizeBytes,
            mtimeMs: file.mtimeMs,
            checksum,
            syncedAt: new Date().toISOString(),
          };
          if (targetDoc) updatedCount += 1;
          else addedCount += 1;
        } catch (error) {
          await deleteStagedUpload(staged.id);
          console.error(`[folder-watch] 同步文件失败 (${file.relativePath}):`, error);
        }
      }

      // 处理本地已删除的文件
      const removedDocumentIds: string[] = [];
      for (const [relPath, tracked] of Object.entries(nextFiles)) {
        if (currentRelPaths.has(relPath)) continue;
        if (config.syncDeletes) {
          const existing = await documentRepository.findById(tracked.documentId);
          if (existing && existing.knowledgeBaseId === config.knowledgeBaseId) {
            removedDocumentIds.push(existing.id);
          }
        }
        delete nextFiles[relPath];
      }
      if (removedDocumentIds.length > 0) {
        await removeDocuments(removedDocumentIds);
        deletedCount = removedDocumentIds.length;
      }

      await writeWatchState(watchId, nextFiles);
      const now = new Date().toISOString();
      const trackedFileCount = Object.keys(nextFiles).length;
      const updatedConfig = await withConfigLock(async () => {
        const latest = await readConfigs();
        const idx = latest.findIndex(item => item.id === watchId);
        if (idx < 0) return { ...config, trackedFileCount, lastSyncedAt: now, lastError: undefined, updatedAt: now };
        const nextItem: PersistedFolderWatchConfig = {
          ...latest[idx]!,
          trackedFileCount,
          lastSyncedAt: now,
          updatedAt: now,
        };
        delete nextItem.lastError;
        latest[idx] = nextItem;
        await writeConfigs(latest);
        return nextItem;
      });

      runtimeStatuses.set(watchId, { status: updatedConfig.enabled ? 'watching' : 'paused' });
      if (addedCount + updatedCount > 0) {
        notifyFolderWatchAutomationEvent({
          watchId: updatedConfig.id,
          workspaceId: updatedConfig.workspaceId,
          folderPath: updatedConfig.folderPath,
          addedCount,
          updatedCount,
        });
      }
      return {
        binding: toPublicBinding(updatedConfig),
        addedCount,
        updatedCount,
        deletedCount,
        skippedCount,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      runtimeStatuses.set(watchId, { status: 'error', lastError: message });
      const updatedConfig = await withConfigLock(async () => {
        const latest = await readConfigs();
        const idx = latest.findIndex(item => item.id === watchId);
        if (idx < 0) return { ...config, lastError: message };
        const nextItem: PersistedFolderWatchConfig = {
          ...latest[idx]!,
          lastError: message,
          updatedAt: new Date().toISOString(),
        };
        latest[idx] = nextItem;
        await writeConfigs(latest);
        return nextItem;
      });
      return {
        binding: toPublicBinding(updatedConfig),
        addedCount,
        updatedCount,
        deletedCount,
        skippedCount,
      };
    }
  });
}

function stopWatchHandle(watchId: string): void {
  const handle = activeHandles.get(watchId);
  if (!handle) return;
  if (handle.debounceTimer) clearTimeout(handle.debounceTimer);
  if (handle.pollTimer) clearInterval(handle.pollTimer);
  if (handle.watcher) {
    try { handle.watcher.close(); } catch { /* ignore */ }
  }
  activeHandles.delete(watchId);
}

function scheduleDebouncedReconcile(watchId: string): void {
  if (serviceStopped) return;
  const handle = activeHandles.get(watchId);
  if (!handle) return;
  if (handle.debounceTimer) clearTimeout(handle.debounceTimer);
  handle.debounceTimer = setTimeout(() => {
    handle.debounceTimer = undefined;
    void reconcileFolderWatch(watchId).catch(error => {
      console.error(`[folder-watch] 自动增量同步失败 (${watchId}):`, error);
    });
  }, WATCH_DEBOUNCE_MS);
  handle.debounceTimer.unref();
}

function startWatchHandle(config: PersistedFolderWatchConfig): void {
  stopWatchHandle(config.id);
  if (serviceStopped || !config.enabled) {
    runtimeStatuses.set(config.id, { status: 'paused' });
    return;
  }

  const handle: ActiveWatchHandle = {};
  activeHandles.set(config.id, handle);
  runtimeStatuses.set(config.id, { status: 'watching' });

  try {
    const watcher = watch(config.folderPath, { recursive: config.recursive }, (_eventType, fileName) => {
      if (typeof fileName === 'string') {
        const base = basename(fileName);
        if (base && isIgnoredFileName(base)) return;
      }
      scheduleDebouncedReconcile(config.id);
    });
    watcher.on('error', (error) => {
      const message = error instanceof Error ? error.message : String(error);
      runtimeStatuses.set(config.id, { status: 'error', lastError: `目录监听中断：${message}` });
    });
    handle.watcher = watcher;
  } catch (error) {
    // Linux 等不支持原生 recursive fs.watch 的环境自动退化为低频轮询
    const pollTimer = setInterval(() => {
      void reconcileFolderWatch(config.id).catch(() => undefined);
    }, FALLBACK_POLL_INTERVAL_MS);
    pollTimer.unref();
    handle.pollTimer = pollTimer;
    if (error instanceof Error && (error as NodeJS.ErrnoException).code === 'ENOENT') {
      runtimeStatuses.set(config.id, { status: 'error', lastError: '绑定的本地目录不存在或已移动' });
    }
  }
}

export async function listFolderWatches(workspaceId: string, knowledgeBaseId?: string): Promise<FolderWatchBinding[]> {
  const configs = await readConfigs();
  return configs
    .filter(item => item.workspaceId === workspaceId && (!knowledgeBaseId || item.knowledgeBaseId === knowledgeBaseId))
    .map(toPublicBinding);
}

export async function findFolderWatchById(watchId: string): Promise<PersistedFolderWatchConfig | undefined> {
  const configs = await readConfigs();
  return configs.find(item => item.id === watchId);
}

export async function createFolderWatch(input: {
  workspaceId: string;
  knowledgeBaseId: string;
  folderPath: string;
  recursive?: boolean;
  syncDeletes?: boolean;
  createdBy: string;
}): Promise<FolderWatchBinding> {
  const validatedPath = await validateWatchFolderPath(input.folderPath);
  const created = await withConfigLock(async () => {
    const configs = await readConfigs();
    if (configs.length >= MAX_FOLDER_WATCHES) {
      throw new Error(`最多支持同时绑定 ${MAX_FOLDER_WATCHES} 个本地目录`);
    }
    const duplicate = configs.find(
      item => item.workspaceId === input.workspaceId
        && item.knowledgeBaseId === input.knowledgeBaseId
        && resolve(item.folderPath) === resolve(validatedPath),
    );
    if (duplicate) {
      throw new Error('该目录已绑定到当前知识库');
    }
    const now = new Date().toISOString();
    const record: PersistedFolderWatchConfig = {
      id: randomUUID(),
      workspaceId: input.workspaceId,
      knowledgeBaseId: input.knowledgeBaseId,
      folderPath: validatedPath,
      recursive: input.recursive !== false,
      enabled: true,
      syncDeletes: input.syncDeletes === true,
      createdBy: input.createdBy,
      trackedFileCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    await writeConfigs([record, ...configs]);
    return record;
  });

  startWatchHandle(created);
  // 异步执行首轮扫描入库，让接口快速返回
  void reconcileFolderWatch(created.id).catch(error => {
    console.error(`[folder-watch] 首次扫描失败 (${created.folderPath}):`, error);
  });
  return toPublicBinding(created);
}

export async function updateFolderWatch(
  watchId: string,
  patch: { enabled?: boolean; recursive?: boolean; syncDeletes?: boolean },
): Promise<FolderWatchBinding | undefined> {
  const updated = await withConfigLock(async () => {
    const configs = await readConfigs();
    const idx = configs.findIndex(item => item.id === watchId);
    if (idx < 0) return undefined;
    const current = configs[idx]!;
    const next: PersistedFolderWatchConfig = {
      ...current,
      enabled: typeof patch.enabled === 'boolean' ? patch.enabled : current.enabled,
      recursive: typeof patch.recursive === 'boolean' ? patch.recursive : current.recursive,
      syncDeletes: typeof patch.syncDeletes === 'boolean' ? patch.syncDeletes : current.syncDeletes,
      updatedAt: new Date().toISOString(),
    };
    configs[idx] = next;
    await writeConfigs(configs);
    return next;
  });
  if (!updated) return undefined;

  if (updated.enabled) {
    startWatchHandle(updated);
    void reconcileFolderWatch(updated.id).catch(() => undefined);
  } else {
    stopWatchHandle(updated.id);
    runtimeStatuses.set(updated.id, { status: 'paused' });
  }
  return toPublicBinding(updated);
}

export async function deleteFolderWatch(watchId: string): Promise<boolean> {
  stopWatchHandle(watchId);
  runtimeStatuses.delete(watchId);
  const removed = await withConfigLock(async () => {
    const configs = await readConfigs();
    const next = configs.filter(item => item.id !== watchId);
    if (next.length === configs.length) return false;
    await writeConfigs(next);
    return true;
  });
  if (removed) {
    await settingsRepository.saveAppSettingDoc(watchStateKey(watchId), { files: {}, updatedAt: new Date().toISOString() }).catch(() => undefined);
  }
  return removed;
}

/** 服务启动后自动拉起全部已启用的本地目录监听，并执行一次启动增量对账。 */
export async function startAllFolderWatches(): Promise<void> {
  serviceStopped = false;
  const configs = await readConfigs();
  for (const config of configs) {
    if (!config.enabled) {
      runtimeStatuses.set(config.id, { status: 'paused' });
      continue;
    }
    const kb = await knowledgeBaseRepository.findById(config.knowledgeBaseId, config.workspaceId);
    if (!kb) continue;
    startWatchHandle(config);
    void reconcileFolderWatch(config.id).catch(error => {
      console.error(`[folder-watch] 启动增量对账失败 (${config.folderPath}):`, error);
    });
  }
}

/** 服务关闭时释放全部文件句柄与定时器。 */
export function stopAllFolderWatches(): void {
  serviceStopped = true;
  for (const watchId of [...activeHandles.keys()]) {
    stopWatchHandle(watchId);
  }
}
