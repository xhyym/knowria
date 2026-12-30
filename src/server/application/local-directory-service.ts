import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { AuthorizedLocalDirectory, LocalDirectoryAccessMode } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { settingsRepository } from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { validateWatchFolderPath } from './folder-watch-service.ts';

const AUTH_DIRS_KEY = 'authorized_local_dirs_v1';
const MAX_AUTHORIZED_DIRS = 20;
const MAX_READ_FILE_BYTES = 64 * 1024;
const MAX_WRITE_FILE_BYTES = 512 * 1024;
const BLOCKED_BASENAMES = new Set(['.env', '.env.local', '.env.production', '.npmrc', '.pypirc', 'id_rsa', 'id_ed25519']);

let dirLock: Promise<unknown> = Promise.resolve();

function withDirLock<T>(task: () => Promise<T>): Promise<T> {
  const next = dirLock.catch(() => undefined).then(task);
  dirLock = next.catch(() => undefined);
  return next;
}

function normalizeDirs(raw: unknown): AuthorizedLocalDirectory[] {
  if (!Array.isArray(raw)) return [];
  const now = new Date().toISOString();
  const out: AuthorizedLocalDirectory[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : '';
    const workspaceId = typeof item.workspaceId === 'string' && item.workspaceId.trim() ? item.workspaceId.trim() : '';
    const folderPath = typeof item.folderPath === 'string' && item.folderPath.trim() ? item.folderPath.trim() : '';
    if (!id || !workspaceId || !folderPath || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      workspaceId,
      label: typeof item.label === 'string' && item.label.trim() ? item.label.trim().slice(0, 60) : basename(folderPath),
      folderPath,
      accessMode: item.accessMode === 'read_write' ? 'read_write' : 'read',
      enabled: item.enabled !== false,
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : now,
      updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : now,
    });
  }
  return out;
}

async function readAllDirs(): Promise<AuthorizedLocalDirectory[]> {
  return normalizeDirs(await settingsRepository.readAppSettingDoc(AUTH_DIRS_KEY));
}

async function saveAllDirs(list: AuthorizedLocalDirectory[]): Promise<void> {
  await settingsRepository.saveAppSettingDoc(AUTH_DIRS_KEY, list);
}

export async function listAuthorizedLocalDirectories(workspaceId: string): Promise<AuthorizedLocalDirectory[]> {
  const list = await readAllDirs();
  return list.filter(item => item.workspaceId === workspaceId);
}

export async function createAuthorizedLocalDirectory(input: {
  workspaceId: string;
  folderPath: string;
  label?: string;
  accessMode?: LocalDirectoryAccessMode;
}): Promise<AuthorizedLocalDirectory> {
  const validatedPath = await validateWatchFolderPath(input.folderPath);
  const label = (input.label?.trim() || basename(validatedPath) || '授权目录').slice(0, 60);
  const accessMode: LocalDirectoryAccessMode = input.accessMode === 'read_write' ? 'read_write' : 'read';

  return withDirLock(async () => {
    const list = await readAllDirs();
    if (list.length >= MAX_AUTHORIZED_DIRS) {
      throw new Error(`最多支持授权 ${MAX_AUTHORIZED_DIRS} 个本地目录`);
    }
    if (list.some(item => item.workspaceId === input.workspaceId && resolve(item.folderPath) === resolve(validatedPath))) {
      throw new Error('该目录已在授权列表中');
    }
    const now = new Date().toISOString();
    const record: AuthorizedLocalDirectory = {
      id: randomUUID(),
      workspaceId: input.workspaceId,
      label,
      folderPath: validatedPath,
      accessMode,
      enabled: true,
      createdAt: now,
      updatedAt: now,
    };
    await saveAllDirs([record, ...list]);
    return record;
  });
}

export async function updateAuthorizedLocalDirectory(
  workspaceId: string,
  id: string,
  patch: { label?: string; accessMode?: LocalDirectoryAccessMode; enabled?: boolean },
): Promise<AuthorizedLocalDirectory | undefined> {
  return withDirLock(async () => {
    const list = await readAllDirs();
    const idx = list.findIndex(item => item.id === id && item.workspaceId === workspaceId);
    if (idx < 0) return undefined;
    const current = list[idx]!;
    const updated: AuthorizedLocalDirectory = {
      ...current,
      label: typeof patch.label === 'string' && patch.label.trim() ? patch.label.trim().slice(0, 60) : current.label,
      accessMode: patch.accessMode === 'read_write' || patch.accessMode === 'read' ? patch.accessMode : current.accessMode,
      enabled: typeof patch.enabled === 'boolean' ? patch.enabled : current.enabled,
      updatedAt: new Date().toISOString(),
    };
    list[idx] = updated;
    await saveAllDirs(list);
    return updated;
  });
}

export async function deleteAuthorizedLocalDirectory(workspaceId: string, id: string): Promise<boolean> {
  return withDirLock(async () => {
    const list = await readAllDirs();
    const next = list.filter(item => !(item.id === id && item.workspaceId === workspaceId));
    if (next.length === list.length) return false;
    await saveAllDirs(next);
    return true;
  });
}

function isInsideRoot(target: string, root: string): boolean {
  const normTarget = resolve(target);
  const normRoot = resolve(root);
  if (normTarget === normRoot) return true;
  const rel = relative(normRoot, normTarget);
  return Boolean(rel) && !rel.startsWith('..') && !isAbsolute(rel);
}

function sanitizeRelativePath(raw: string): string {
  const normalized = raw.replaceAll('\\', '/').trim().replace(/^\/+/u, '');
  if (!normalized) return '';
  if (normalized.length > 500 || /[\u0000-\u001f\u007f]/u.test(normalized)) {
    throw new Error('相对路径包含非法字符或超过长度限制');
  }
  const segments = normalized.split('/').filter(Boolean);
  for (const segment of segments) {
    if (segment === '.' || segment === '..') throw new Error('路径不能包含 .. 或 . 跳转片段');
    if (segment.startsWith('.git') || BLOCKED_BASENAMES.has(segment.toLowerCase())) {
      throw new Error(`禁止访问敏感文件或隐藏目录：${segment}`);
    }
  }
  return segments.join('/');
}

async function resolveDirectoryAndTarget(
  workspaceId: string,
  directoryId: string,
  relativePath: string,
  requireWrite: boolean,
): Promise<{ dir: AuthorizedLocalDirectory; realRoot: string; absPath: string; relPath: string }> {
  const list = await listAuthorizedLocalDirectories(workspaceId);
  const dir = list.find(item => item.id === directoryId && item.enabled);
  if (!dir) throw new Error('指定的本地授权目录不存在或已停用');
  if (requireWrite && dir.accessMode !== 'read_write') {
    throw new Error(`目录「${dir.label}」仅授予了只读权限，不能写入文件`);
  }
  const realRoot = await realpath(dir.folderPath);
  const relPath = sanitizeRelativePath(relativePath);
  const absPath = relPath ? resolve(realRoot, relPath) : realRoot;
  if (!isInsideRoot(absPath, realRoot)) {
    throw new Error('目标路径超出授权目录边界');
  }

  // 检查已有路径或最近已存在父目录的真实路径，彻底防符号链接逃逸
  let probe = absPath;
  while (true) {
    try {
      const info = await lstat(probe);
      if (info.isSymbolicLink()) throw new Error('出于安全限制，不允许读写符号链接目标');
      const realProbe = await realpath(probe);
      if (!isInsideRoot(realProbe, realRoot)) throw new Error('真实路径超出授权目录边界');
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const parent = dirname(probe);
      if (parent === probe) break;
      probe = parent;
    }
  }

  return { dir, realRoot, absPath, relPath };
}

export async function listFilesInAuthorizedDirectory(
  workspaceId: string,
  directoryId: string,
  subPath = '',
): Promise<{ directory: AuthorizedLocalDirectory; subPath: string; entries: Array<{ name: string; relativePath: string; kind: 'file' | 'directory'; sizeBytes?: number; updatedAt?: string }> }> {
  const { dir, absPath, relPath } = await resolveDirectoryAndTarget(workspaceId, directoryId, subPath, false);
  const targetStat = await stat(absPath);
  if (!targetStat.isDirectory()) throw new Error('目标路径不是文件夹');
  const rawEntries = await readdir(absPath, { withFileTypes: true });
  const entries: Array<{ name: string; relativePath: string; kind: 'file' | 'directory'; sizeBytes?: number; updatedAt?: string }> = [];
  for (const entry of rawEntries) {
    if (entries.length >= 120) break;
    if (!entry.name || entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
    const childRel = relPath ? `${relPath}/${entry.name}` : entry.name;
    const childAbs = join(absPath, entry.name);
    if (entry.isDirectory()) {
      entries.push({ name: entry.name, relativePath: childRel, kind: 'directory' });
    } else if (entry.isFile()) {
      const info = await lstat(childAbs).catch(() => null);
      if (!info || info.isSymbolicLink()) continue;
      entries.push({
        name: entry.name,
        relativePath: childRel,
        kind: 'file',
        sizeBytes: info.size,
        updatedAt: new Date(info.mtimeMs).toISOString(),
      });
    }
  }
  entries.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, 'zh-CN') : a.kind === 'directory' ? -1 : 1));
  return { directory: dir, subPath: relPath, entries };
}

export async function readFileInAuthorizedDirectory(
  workspaceId: string,
  directoryId: string,
  relativePath: string,
): Promise<{ directory: AuthorizedLocalDirectory; relativePath: string; content: string; truncated: boolean; sizeBytes: number }> {
  if (!relativePath.trim()) throw new Error('请提供要读取的相对文件路径');
  const { dir, absPath, relPath } = await resolveDirectoryAndTarget(workspaceId, directoryId, relativePath, false);
  const info = await lstat(absPath);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error('目标不是普通文件');
  const buffer = await readFile(absPath);
  if (buffer.subarray(0, 1024).includes(0)) {
    throw new Error('该文件是二进制文件，请先导入知识库解析或通过 Office 工具读取');
  }
  const truncated = buffer.byteLength > MAX_READ_FILE_BYTES;
  const slice = truncated ? buffer.subarray(0, MAX_READ_FILE_BYTES) : buffer;
  return {
    directory: dir,
    relativePath: relPath,
    content: slice.toString('utf8'),
    truncated,
    sizeBytes: buffer.byteLength,
  };
}

export async function writeFileInAuthorizedDirectory(
  workspaceId: string,
  directoryId: string,
  relativePath: string,
  content: string,
): Promise<{ directory: AuthorizedLocalDirectory; relativePath: string; absPath: string; sizeBytes: number }> {
  if (!relativePath.trim()) throw new Error('请提供要写入的相对文件路径');
  const bytes = Buffer.from(content, 'utf8');
  if (bytes.byteLength > MAX_WRITE_FILE_BYTES) {
    throw new Error(`单次写入不能超过 ${Math.round(MAX_WRITE_FILE_BYTES / 1024)} KB`);
  }
  const { dir, realRoot, absPath, relPath } = await resolveDirectoryAndTarget(workspaceId, directoryId, relativePath, true);
  const parentDir = dirname(absPath);
  await mkdir(parentDir, { recursive: true });
  const realParent = await realpath(parentDir);
  if (!isInsideRoot(realParent, realRoot)) throw new Error('父目录超出授权目录边界');
  await writeFile(absPath, bytes, 'utf8');
  return {
    directory: dir,
    relativePath: relPath,
    absPath,
    sizeBytes: bytes.byteLength,
  };
}
