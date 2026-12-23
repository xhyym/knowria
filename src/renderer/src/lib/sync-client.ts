import type {
  BackgroundTask,
  SyncBatch,
  SyncChange,
  SyncCursorAcknowledgement,
  SyncDeviceRecord,
  SyncObjectUploadResult,
  SyncObjectUploadSessionState,
  SyncJsonValue,
  SyncSubmissionResult,
  WorkspaceMemberRecord,
  WorkspaceRole,
} from '../types/workspace';
import { ApiRequestError, api, getApiRequestHeaders, getCurrentSyncDeviceId } from './api';

const SYNC_SETTINGS_KEY = 'knowria.sync.client-settings.v1';
const SYNC_CURSOR_KEY_PREFIX = 'knowria.sync.client-cursors.v1:';
const MAX_REMOTE_BATCH_BYTES = 7 * 1024 * 1024;
const MAX_CHANGE_PAGES = 100;
const SYNC_PAGE_SIZE = 100;
const SYNC_POLL_INTERVAL_MS = 1500;
const MAX_TASK_CHECKS = 240;
const SYNC_UPLOAD_CHUNK_BYTES = 1024 * 1024;
const SYNC_UPLOAD_SESSION_KEY_PREFIX = 'knowria.sync.upload-session.v1:';
const SYNC_UPLOAD_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export const SYNC_CONFIGURATION_EVENT = 'knowria:sync-configuration-changed';
export const SYNC_COMPLETED_EVENT = 'knowria:sync-completed';

export interface SyncClientSettings {
  remoteBaseUrl: string;
  autoSyncEnabled: boolean;
}

export interface SyncClientProgress {
  phase: 'connecting' | 'uploading' | 'downloading' | 'objects';
  message: string;
}

export interface SyncClientResult {
  uploadedChanges: number;
  downloadedChanges: number;
  uploadedDocuments: number;
  downloadedDocuments: number;
  conflicts: number;
  morePending: boolean;
}

export interface SyncWorkspaceInput {
  remoteBaseUrl: string;
  workspaceId: string;
  workspaceRole: WorkspaceRole;
  signal?: AbortSignal;
  onProgress?: (progress: SyncClientProgress) => void;
}

export interface SyncConnectionStatus {
  currentDeviceId: string;
  localDeviceStatus?: SyncDeviceRecord['status'];
  remoteDeviceStatus?: SyncDeviceRecord['status'];
  remoteTrustedDeviceCount: number;
}

interface SyncCursors {
  outbound: number;
  inbound: number;
  deferredOutbound: SyncChange[];
  deferredInbound: SyncChange[];
}

interface SyncDocumentObject {
  checksum: string;
  contentType: string;
  sizeBytes: number;
}

interface SyncDocumentSnapshot {
  id: string;
  knowledgeBaseId: string;
  title: string;
  mimeType: string;
  object: SyncDocumentObject;
}

export class SyncRemoteHttpError extends Error {
  constructor(message: string, readonly statusCode: number) {
    super(message);
    this.name = 'SyncRemoteHttpError';
  }
}

const activeWorkspaceSyncs = new Map<string, Promise<SyncClientResult>>();

/** 只接受 HTTPS 云端地址，本机调试时允许回环地址使用 HTTP。 */
export function normalizeSyncRemoteBaseUrl(value: string): string {
  const rawValue = value.trim();
  if (!rawValue || rawValue.length > 500) throw new Error('云端地址不能为空且不能超过 500 个字符');
  let parsed: URL;
  try {
    parsed = new URL(rawValue);
  } catch (error) {
    throw new Error('云端地址格式无效，请填写完整的 https:// 地址', { cause: error });
  }
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/gu, '');
  const isLoopback = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
  const currentHostname = window.location.hostname.toLowerCase().replace(/^\[|\]$/gu, '');
  const currentIsLoopback = currentHostname === 'localhost' || currentHostname === '127.0.0.1' || currentHostname === '::1';
  const currentDesktopHost = window.location.port === '3880' && window.location.origin === 'http://127.0.0.1:3880';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLoopback)) {
    throw new Error('云端地址必须使用 HTTPS，本机 localhost 调试地址除外');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('云端地址不能包含账号、密码、查询参数或片段');
  }
  if (!/^\/(?:[A-Za-z0-9._~-]+\/)*$/u.test(`${parsed.pathname.replace(/\/+$/u, '')}/`)
    || parsed.pathname.split('/').some(segment => segment === '.' || segment === '..')) {
    throw new Error('云端地址中的路径只能包含字母、数字、点、短横线和下划线');
  }
  if (parsed.origin === window.location.origin
    || (isLoopback && currentIsLoopback && ['4879', '3880'].includes(parsed.port))
    || (currentDesktopHost && isLoopback && !parsed.port)) {
    throw new Error('云端地址不能指向当前 Knowria 实例');
  }
  const basePath = parsed.pathname.replace(/\/+$/u, '');
  return `${parsed.origin}${basePath}`;
}

export function readSyncClientSettings(): SyncClientSettings {
  try {
    const serialized = window.localStorage.getItem(SYNC_SETTINGS_KEY);
    if (!serialized) return { remoteBaseUrl: '', autoSyncEnabled: false };
    const parsed = JSON.parse(serialized) as Partial<SyncClientSettings>;
    return {
      remoteBaseUrl: typeof parsed.remoteBaseUrl === 'string' ? parsed.remoteBaseUrl : '',
      autoSyncEnabled: parsed.autoSyncEnabled === true,
    };
  } catch {
    return { remoteBaseUrl: '', autoSyncEnabled: false };
  }
}

export function saveSyncClientSettings(settings: SyncClientSettings): SyncClientSettings {
  const saved = {
    remoteBaseUrl: settings.remoteBaseUrl ? normalizeSyncRemoteBaseUrl(settings.remoteBaseUrl) : '',
    autoSyncEnabled: settings.autoSyncEnabled && Boolean(settings.remoteBaseUrl),
  };
  try {
    window.localStorage.setItem(SYNC_SETTINGS_KEY, JSON.stringify(saved));
  } catch (error) {
    throw new Error('无法在此浏览器配置文件中保存同步设置', { cause: error });
  }
  window.dispatchEvent(new Event(SYNC_CONFIGURATION_EVENT));
  return saved;
}

/** 同时读取本机和云端的设备状态，云端只会收到当前 OIDC 访问令牌。 */
export async function inspectSyncConnection(remoteBaseUrl: string, workspaceId: string): Promise<SyncConnectionStatus> {
  const normalizedBaseUrl = normalizeSyncRemoteBaseUrl(remoteBaseUrl);
  const currentDeviceId = getCurrentSyncDeviceId();
  const [localDevices, remoteDevices] = await Promise.all([
    api.listSyncDevices(workspaceId),
    requestRemote<SyncDeviceRecord[]>(normalizedBaseUrl, workspaceId, '/sync/devices'),
  ]);
  return {
    currentDeviceId,
    localDeviceStatus: localDevices.find(device => device.id === currentDeviceId)?.status,
    remoteDeviceStatus: remoteDevices.find(device => device.id === currentDeviceId)?.status,
    remoteTrustedDeviceCount: remoteDevices.filter(device => device.status === 'trusted').length,
  };
}

/** 仅在账号尚无可信设备时，允许当前设备完成远端账户的首次信任初始化。 */
export async function trustCurrentRemoteSyncDevice(remoteBaseUrl: string, workspaceId: string): Promise<SyncDeviceRecord> {
  const normalizedBaseUrl = normalizeSyncRemoteBaseUrl(remoteBaseUrl);
  const deviceId = getCurrentSyncDeviceId();
  return requestRemote<SyncDeviceRecord>(normalizedBaseUrl, workspaceId, `/sync/devices/${encodeURIComponent(deviceId)}/trust`, {
    method: 'POST',
  });
}

/** 双向同步当前工作区。原件解析成功前不会确认该页游标。 */
export function synchronizeWorkspaceWithRemote(input: SyncWorkspaceInput): Promise<SyncClientResult> {
  const remoteBaseUrl = normalizeSyncRemoteBaseUrl(input.remoteBaseUrl);
  const syncKey = JSON.stringify([remoteBaseUrl, input.workspaceId, getCurrentSyncDeviceId()]);
  if (activeWorkspaceSyncs.has(syncKey)) return Promise.reject(new Error('当前工作区已有同步任务正在运行'));
  const operation = runWorkspaceSync({ ...input, remoteBaseUrl });
  activeWorkspaceSyncs.set(syncKey, operation);
  return operation.finally(() => {
    if (activeWorkspaceSyncs.get(syncKey) === operation) activeWorkspaceSyncs.delete(syncKey);
  }).then(result => {
    if (result.uploadedChanges > 0 || result.downloadedChanges > 0) {
      window.dispatchEvent(new CustomEvent(SYNC_COMPLETED_EVENT, { detail: { workspaceId: input.workspaceId } }));
    }
    return result;
  });
}

export function isWorkspaceSyncInProgress(remoteBaseUrl: string, workspaceId: string): boolean {
  try {
    const normalizedBaseUrl = normalizeSyncRemoteBaseUrl(remoteBaseUrl);
    const syncKey = JSON.stringify([normalizedBaseUrl, workspaceId, getCurrentSyncDeviceId()]);
    return activeWorkspaceSyncs.has(syncKey);
  } catch {
    return false;
  }
}

async function runWorkspaceSync(input: SyncWorkspaceInput & { remoteBaseUrl: string }): Promise<SyncClientResult> {
  const remoteBaseUrl = input.remoteBaseUrl;
  const workspaceId = input.workspaceId;
  const signal = input.signal;
  const { userId } = await api.getSessionCapabilities();
  const cursors = readSyncCursors(remoteBaseUrl, workspaceId, userId);
  const result: SyncClientResult = {
    uploadedChanges: 0,
    downloadedChanges: 0,
    uploadedDocuments: 0,
    downloadedDocuments: 0,
    conflicts: 0,
    morePending: false,
  };

  input.onProgress?.({ phase: 'connecting', message: '正在检查两端设备信任状态…' });
  await requireTrustedLocalDevice(workspaceId);
  await requireTrustedRemoteDevice(remoteBaseUrl, workspaceId);

  let remoteBatch: SyncBatch | undefined;
  try {
    remoteBatch = await readRemoteSyncChanges(remoteBaseUrl, workspaceId, cursors.inbound, signal);
  } catch (error) {
    if (!(error instanceof SyncRemoteHttpError) || error.statusCode !== 403) throw error;
    input.onProgress?.({ phase: 'connecting', message: '目标端尚无此工作区，正在检查首次初始化条件…' });
    await bootstrapRemoteWorkspace(remoteBaseUrl, workspaceId, signal, input.onProgress);
    cursors.outbound = 0;
    cursors.inbound = 0;
    cursors.deferredOutbound = [];
    cursors.deferredInbound = [];
    saveSyncCursors(remoteBaseUrl, workspaceId, userId, cursors);
    remoteBatch = await readRemoteSyncChanges(remoteBaseUrl, workspaceId, cursors.inbound, signal);
  }

  input.onProgress?.({ phase: 'uploading', message: '正在上传本机变更…' });
  const outbound = await pushLocalChanges({ remoteBaseUrl, workspaceId, userId, cursor: cursors.outbound, deferredChanges: cursors.deferredOutbound, workspaceRole: input.workspaceRole, signal, onProgress: input.onProgress });
  result.uploadedChanges += outbound.processedChanges;
  result.uploadedDocuments += outbound.transferredDocuments;
  result.conflicts += outbound.conflicts;
  cursors.outbound = outbound.cursor;
  cursors.deferredOutbound = outbound.deferredChanges;
  result.morePending ||= outbound.morePending;

  input.onProgress?.({ phase: 'downloading', message: '正在拉取云端变更…' });
  const inbound = await pullRemoteChanges({ remoteBaseUrl, workspaceId, userId, initialBatch: remoteBatch, cursor: cursors.inbound, deferredChanges: cursors.deferredInbound, workspaceRole: input.workspaceRole, signal, onProgress: input.onProgress });
  result.downloadedChanges += inbound.processedChanges;
  result.downloadedDocuments += inbound.transferredDocuments;
  result.conflicts += inbound.conflicts;
  cursors.inbound = inbound.cursor;
  cursors.deferredInbound = inbound.deferredChanges;
  result.morePending ||= inbound.morePending;
  saveSyncCursors(remoteBaseUrl, workspaceId, userId, cursors);
  return result;
}

async function requireTrustedLocalDevice(workspaceId: string): Promise<void> {
  const currentDeviceId = getCurrentSyncDeviceId();
  const devices = await api.listSyncDevices(workspaceId);
  const device = devices.find(item => item.id === currentDeviceId);
  if (device?.status !== 'trusted') throw new Error('本机同步设备尚未获信任，请先在设备列表中确认本机');
}

async function requireTrustedRemoteDevice(remoteBaseUrl: string, workspaceId: string): Promise<void> {
  const connection = await inspectSyncConnection(remoteBaseUrl, workspaceId);
  if (connection.remoteDeviceStatus !== 'trusted') {
    if (connection.remoteDeviceStatus === 'revoked') throw new Error('云端已撤销本机的同步权限，请重新登记设备后再连接');
    if (connection.remoteTrustedDeviceCount === 0) throw new Error('云端尚无可信设备，请先初始化信任本机');
    throw new Error('本机尚未获云端信任，请在一台已信任的云端设备上确认本机');
  }
}

async function bootstrapRemoteWorkspace(
  remoteBaseUrl: string,
  workspaceId: string,
  signal: AbortSignal | undefined,
  onProgress: ((progress: SyncClientProgress) => void) | undefined,
): Promise<void> {
  const members = await api.listWorkspaceMembers(workspaceId);
  const currentMember = members.find((member: WorkspaceMemberRecord) => member.isCurrentUser);
  if (!currentMember || currentMember.role !== 'owner') {
    throw new Error('首次同步要求当前账号是本机工作区所有者，并且已在云端完成设备信任');
  }

  let cursor = 0;
  let workspaceChange: SyncChange | undefined;
  let ownerMembershipChange: SyncChange | undefined;
  for (let page = 0; page < MAX_CHANGE_PAGES; page += 1) {
    const batch = await api.getSyncChanges(cursor, SYNC_PAGE_SIZE, workspaceId, signal);
    workspaceChange ??= batch.changes.find(change => change.entityType === 'workspace'
      && change.entityId === workspaceId && change.operation === 'upsert'
      && change.baseRevision === 0 && change.data?.createdBy === currentMember.userId);
    ownerMembershipChange ??= batch.changes.find(change => change.entityType === 'workspace-member'
      && change.entityId === `${workspaceId}:${currentMember.userId}` && change.operation === 'upsert'
      && change.baseRevision === 0 && change.data?.userId === currentMember.userId && change.data?.role === 'owner');
    if (workspaceChange && ownerMembershipChange) break;
    const nextCursor = parseCursorPosition(batch.cursor.position);
    if (!batch.hasMore || nextCursor <= cursor) break;
    cursor = nextCursor;
  }
  if (!workspaceChange || !ownerMembershipChange) {
    throw new Error('无法安全初始化云端工作区。请确认本机账号是该工作区创建者，且工作区成员同步基线完整');
  }

  onProgress?.({ phase: 'uploading', message: '正在云端创建工作区并登记所有者…' });
  const response = await requestRemote<{ results: SyncSubmissionResult[] }>(remoteBaseUrl, workspaceId, '/sync/submit', {
    method: 'POST',
    body: JSON.stringify({ changes: [workspaceChange, ownerMembershipChange] }),
  }, signal);
  assertAcceptedResults([workspaceChange, ownerMembershipChange], response.results);
}

async function pushLocalChanges(input: {
  remoteBaseUrl: string;
  workspaceId: string;
  userId: string;
  cursor: number;
  deferredChanges: SyncChange[];
  workspaceRole: WorkspaceRole;
  signal?: AbortSignal;
  onProgress?: (progress: SyncClientProgress) => void;
}): Promise<{ cursor: number; deferredChanges: SyncChange[]; processedChanges: number; transferredDocuments: number; conflicts: number; morePending: boolean }> {
  let cursor = input.cursor;
  let deferredChanges = input.deferredChanges;
  let processedChanges = 0;
  let transferredDocuments = 0;
  let conflicts = 0;
  let morePending = false;
  if (input.workspaceRole === 'owner' && deferredChanges.length > 0) {
    input.onProgress?.({ phase: 'uploading', message: '正在补交此前因权限暂缓的删除变更…' });
    const deferredResult = await submitChangesToRemote(deferredChanges, input.remoteBaseUrl, input.workspaceId, input.signal, input.onProgress);
    processedChanges += deferredResult.processedChanges;
    transferredDocuments += deferredResult.transferredDocuments;
    conflicts += deferredResult.conflicts;
    deferredChanges = [];
  }
  for (let page = 0; page < MAX_CHANGE_PAGES; page += 1) {
    ensureSyncNotAborted(input.signal);
    const batch = await api.getSyncChanges(cursor, SYNC_PAGE_SIZE, input.workspaceId, input.signal);
    const nextCursor = parseCursorPosition(batch.cursor.position);
    if (nextCursor < cursor || (batch.hasMore && nextCursor === cursor)) throw new Error('本机同步游标没有前进，已停止同步以避免重复请求');
    deferredChanges = appendDeferredChanges(deferredChanges, deferredChangesInPage(batch.changes, input.workspaceRole, input.workspaceId));
    const changes = selectSyncableChanges(batch.changes, input.workspaceRole);
    if (changes.length > 0) {
      const pageResult = await submitChangesToRemote(changes, input.remoteBaseUrl, input.workspaceId, input.signal, input.onProgress);
      processedChanges += pageResult.processedChanges;
      transferredDocuments += pageResult.transferredDocuments;
      conflicts += pageResult.conflicts;
    }
    if (nextCursor > cursor) {
      cursor = nextCursor;
      const currentCursors = readSyncCursors(input.remoteBaseUrl, input.workspaceId, input.userId);
      saveSyncCursors(input.remoteBaseUrl, input.workspaceId, input.userId, { ...currentCursors, outbound: cursor, deferredOutbound: deferredChanges });
      await acknowledgeLocalCursor(nextCursor, input.workspaceId, input.signal);
    }
    if (!batch.hasMore) break;
    if (page === MAX_CHANGE_PAGES - 1) morePending = true;
  }
  if (input.workspaceRole === 'owner' && input.deferredChanges.length > 0 && deferredChanges.length === 0) {
    const currentCursors = readSyncCursors(input.remoteBaseUrl, input.workspaceId, input.userId);
    saveSyncCursors(input.remoteBaseUrl, input.workspaceId, input.userId, { ...currentCursors, deferredOutbound: [] });
  }
  return { cursor, deferredChanges, processedChanges, transferredDocuments, conflicts, morePending };
}

async function pullRemoteChanges(input: {
  remoteBaseUrl: string;
  workspaceId: string;
  userId: string;
  initialBatch: SyncBatch;
  cursor: number;
  deferredChanges: SyncChange[];
  workspaceRole: WorkspaceRole;
  signal?: AbortSignal;
  onProgress?: (progress: SyncClientProgress) => void;
}): Promise<{ cursor: number; deferredChanges: SyncChange[]; processedChanges: number; transferredDocuments: number; conflicts: number; morePending: boolean }> {
  let cursor = input.cursor;
  let deferredChanges = input.deferredChanges;
  let batch: SyncBatch | undefined = input.initialBatch;
  let processedChanges = 0;
  let transferredDocuments = 0;
  let conflicts = 0;
  let morePending = false;
  if (input.workspaceRole === 'owner' && deferredChanges.length > 0) {
    input.onProgress?.({ phase: 'downloading', message: '正在应用此前因权限暂缓的删除变更…' });
    const deferredResult = await submitChangesLocally(deferredChanges, input.remoteBaseUrl, input.workspaceId, input.signal, input.onProgress);
    processedChanges += deferredResult.processedChanges;
    transferredDocuments += deferredResult.transferredDocuments;
    conflicts += deferredResult.conflicts;
    deferredChanges = [];
  }
  for (let page = 0; page < MAX_CHANGE_PAGES; page += 1) {
    ensureSyncNotAborted(input.signal);
    batch ??= await readRemoteSyncChanges(input.remoteBaseUrl, input.workspaceId, cursor, input.signal);
    const nextCursor = parseCursorPosition(batch.cursor.position);
    if (nextCursor < cursor || (batch.hasMore && nextCursor === cursor)) throw new Error('云端同步游标没有前进，已停止同步以避免重复请求');
    deferredChanges = appendDeferredChanges(deferredChanges, deferredChangesInPage(batch.changes, input.workspaceRole, input.workspaceId));
    const changes = selectSyncableChanges(batch.changes, input.workspaceRole);
    if (changes.length > 0) {
      const pageResult = await submitChangesLocally(changes, input.remoteBaseUrl, input.workspaceId, input.signal, input.onProgress);
      processedChanges += pageResult.processedChanges;
      transferredDocuments += pageResult.transferredDocuments;
      conflicts += pageResult.conflicts;
    }
    if (nextCursor > cursor) {
      cursor = nextCursor;
      const currentCursors = readSyncCursors(input.remoteBaseUrl, input.workspaceId, input.userId);
      saveSyncCursors(input.remoteBaseUrl, input.workspaceId, input.userId, { ...currentCursors, inbound: cursor, deferredInbound: deferredChanges });
      await acknowledgeRemoteCursor(input.remoteBaseUrl, nextCursor, input.workspaceId, input.signal);
    }
    if (!batch.hasMore) break;
    if (page === MAX_CHANGE_PAGES - 1) morePending = true;
    batch = undefined;
  }
  if (input.workspaceRole === 'owner' && input.deferredChanges.length > 0 && deferredChanges.length === 0) {
    const currentCursors = readSyncCursors(input.remoteBaseUrl, input.workspaceId, input.userId);
    saveSyncCursors(input.remoteBaseUrl, input.workspaceId, input.userId, { ...currentCursors, deferredInbound: [] });
  }
  return { cursor, deferredChanges, processedChanges, transferredDocuments, conflicts, morePending };
}

function selectSyncableChanges(changes: SyncChange[], workspaceRole: WorkspaceRole): SyncChange[] {
  return changes.filter(change => change.entityType !== 'workspace-member'
    && (workspaceRole === 'owner' || (change.entityType !== 'workspace'
      && !(change.entityType === 'knowledge-base' && change.operation === 'delete'))));
}

function deferredChangesInPage(changes: SyncChange[], workspaceRole: WorkspaceRole, workspaceId: string): SyncChange[] {
  if (workspaceRole === 'owner') return [];
  return changes.filter(change => change.workspaceId === workspaceId
    && ((change.entityType === 'knowledge-base' && change.operation === 'delete')
      || (change.entityType === 'workspace' && change.operation === 'upsert')));
}

function appendDeferredChanges(existing: SyncChange[], incoming: SyncChange[]): SyncChange[] {
  const combined = new Map(existing.map(change => [change.changeId, change]));
  for (const change of incoming) combined.set(change.changeId, change);
  const deferred = [...combined.values()];
  if (deferred.length > 2000) throw new Error('待补交的知识库删除变更超过 2000 条，请先由所有者设备完成同步');
  return deferred;
}

async function submitChangesToRemote(
  changes: SyncChange[],
  remoteBaseUrl: string,
  workspaceId: string,
  signal: AbortSignal | undefined,
  onProgress: ((progress: SyncClientProgress) => void) | undefined,
): Promise<{ processedChanges: number; transferredDocuments: number; conflicts: number }> {
  let processedChanges = 0;
  let transferredDocuments = 0;
  let conflicts = 0;
  let pendingChanges: SyncChange[] = [];
  const submitPendingChanges = async (): Promise<void> => {
    for (const group of splitChangesBySize(pendingChanges)) {
      const response = await requestRemote<{ results: SyncSubmissionResult[] }>(remoteBaseUrl, workspaceId, '/sync/submit', {
        method: 'POST',
        body: JSON.stringify({ changes: group }),
      }, signal);
      const accepted = assertAcceptedResults(group, response.results);
      processedChanges += group.length;
      conflicts += accepted.conflicts;
    }
    pendingChanges = [];
  };

  for (const change of changes) {
    if (change.entityType !== 'document' || change.operation !== 'upsert') {
      pendingChanges.push(change);
      continue;
    }
    await submitPendingChanges();
    onProgress?.({ phase: 'objects', message: `正在传输原件：${String(change.data?.title ?? change.entityId)}` });
    let objectConflict = false;
    try {
      await transferDocumentToRemote(change, remoteBaseUrl, workspaceId, signal, onProgress);
      transferredDocuments += 1;
    } catch (error) {
      if (error instanceof SyncRemoteHttpError && error.statusCode === 409) objectConflict = true;
      else throw error;
    }
    const response = await requestRemote<{ results: SyncSubmissionResult[] }>(remoteBaseUrl, workspaceId, '/sync/submit', {
      method: 'POST',
      body: JSON.stringify({ changes: [change] }),
    }, signal);
    const accepted = assertAcceptedResults([change], response.results);
    if (objectConflict && !accepted.conflictedChangeIds.has(change.changeId)) {
      throw new Error(`目标端已有相同文档 ID 的不同原件，且变更未形成冲突记录：${change.entityId}`);
    }
    processedChanges += 1;
    conflicts += accepted.conflicts;
  }
  await submitPendingChanges();
  return { processedChanges, transferredDocuments, conflicts };
}

async function submitChangesLocally(
  changes: SyncChange[],
  remoteBaseUrl: string,
  workspaceId: string,
  signal: AbortSignal | undefined,
  onProgress: ((progress: SyncClientProgress) => void) | undefined,
): Promise<{ processedChanges: number; transferredDocuments: number; conflicts: number }> {
  let processedChanges = 0;
  let transferredDocuments = 0;
  let conflicts = 0;
  let pendingChanges: SyncChange[] = [];
  const submitPendingChanges = async (): Promise<void> => {
    for (const group of splitChangesBySize(pendingChanges)) {
      const response = await api.submitSyncChanges(group, workspaceId, signal);
      const accepted = assertAcceptedResults(group, response.results);
      processedChanges += group.length;
      conflicts += accepted.conflicts;
    }
    pendingChanges = [];
  };

  for (const change of changes) {
    if (change.entityType !== 'document' || change.operation !== 'upsert') {
      pendingChanges.push(change);
      continue;
    }
    await submitPendingChanges();
    onProgress?.({ phase: 'objects', message: `正在接收原件：${String(change.data?.title ?? change.entityId)}` });
    let objectConflict = false;
    try {
      await transferDocumentLocally(change, remoteBaseUrl, workspaceId, signal, onProgress);
      transferredDocuments += 1;
    } catch (error) {
      if (error instanceof ApiRequestError && error.statusCode === 409) objectConflict = true;
      else throw error;
    }
    const response = await api.submitSyncChanges([change], workspaceId, signal);
    const accepted = assertAcceptedResults([change], response.results);
    if (objectConflict && !accepted.conflictedChangeIds.has(change.changeId)) {
      throw new Error(`本机已有相同文档 ID 的不同原件，且变更未形成冲突记录：${change.entityId}`);
    }
    processedChanges += 1;
    conflicts += accepted.conflicts;
  }
  await submitPendingChanges();
  return { processedChanges, transferredDocuments, conflicts };
}

function assertAcceptedResults(changes: SyncChange[], results: SyncSubmissionResult[]): { conflicts: number; conflictedChangeIds: Set<string> } {
  if (!Array.isArray(results)) throw new Error('同步目标没有返回有效的变更回执');
  const resultsById = new Map(results.map(item => [item.changeId, item.result]));
  let conflicts = 0;
  const conflictedChangeIds = new Set<string>();
  for (const change of changes) {
    const result = resultsById.get(change.changeId);
    if (!result) throw new Error(`同步目标缺少变更回执：${change.entityType}/${change.entityId}`);
    if (result.status === 'error') throw new Error(`同步目标应用变更失败：${change.entityType}/${change.entityId}，${result.error}`);
    if (result.status === 'conflict') {
      conflicts += 1;
      conflictedChangeIds.add(change.changeId);
    }
  }
  return { conflicts, conflictedChangeIds };
}

function splitChangesBySize(changes: SyncChange[]): SyncChange[][] {
  const encoder = new TextEncoder();
  const groups: SyncChange[][] = [];
  let current: SyncChange[] = [];
  for (const change of changes) {
    const candidate = [...current, change];
    const candidateSize = encoder.encode(JSON.stringify({ changes: candidate })).byteLength;
    if (candidateSize > MAX_REMOTE_BATCH_BYTES) {
      if (current.length === 0) throw new Error(`单条同步变更超过 7 MiB 上限：${change.entityType}/${change.entityId}`);
      groups.push(current);
      current = [change];
      if (encoder.encode(JSON.stringify({ changes: current })).byteLength > MAX_REMOTE_BATCH_BYTES) {
        throw new Error(`单条同步变更超过 7 MiB 上限：${change.entityType}/${change.entityId}`);
      }
    } else {
      current = candidate;
    }
  }
  if (current.length > 0) groups.push(current);
  return groups;
}

async function transferDocumentToRemote(change: SyncChange, remoteBaseUrl: string, workspaceId: string, signal?: AbortSignal, onProgress?: (progress: SyncClientProgress) => void): Promise<void> {
  const document = readDocumentSnapshot(change);
  const source = await api.downloadDocumentSource(document.id, workspaceId, signal);
  await assertDocumentBytes(source, document);
  await uploadDocumentResumably({
    targetKey: createSyncUploadTargetKey(remoteBaseUrl),
    workspaceId,
    document,
    source,
    signal,
    onProgress,
    createSession: uploadId => requestRemote<SyncObjectUploadSessionState>(remoteBaseUrl, workspaceId,
      `/sync/objects/${encodeURIComponent(document.knowledgeBaseId)}/${encodeURIComponent(document.id)}/sessions`, {
        method: 'POST',
        body: JSON.stringify({ uploadId, totalBytes: source.size, checksum: document.object.checksum, contentType: document.object.contentType, fileName: document.title }),
      }, signal),
    getSession: uploadId => requestRemote<SyncObjectUploadSessionState>(remoteBaseUrl, workspaceId,
      `/sync/objects/${encodeURIComponent(document.knowledgeBaseId)}/${encodeURIComponent(document.id)}/sessions/${encodeURIComponent(uploadId)}`, {}, signal),
    uploadChunk: (uploadId, offset, chunk) => requestRemote<SyncObjectUploadSessionState>(remoteBaseUrl, workspaceId,
      `/sync/objects/${encodeURIComponent(document.knowledgeBaseId)}/${encodeURIComponent(document.id)}/sessions/${encodeURIComponent(uploadId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/octet-stream', 'Content-Range': `bytes ${offset}-${offset + chunk.size - 1}/${source.size}` },
        body: chunk,
      }, signal),
    completeSession: uploadId => requestRemote<SyncObjectUploadResult>(remoteBaseUrl, workspaceId,
      `/sync/objects/${encodeURIComponent(document.knowledgeBaseId)}/${encodeURIComponent(document.id)}/sessions/${encodeURIComponent(uploadId)}`, {
        method: 'POST',
        body: JSON.stringify({}),
      }, signal),
    retryTask: taskId => requestRemote<BackgroundTask>(remoteBaseUrl, workspaceId, `/tasks/${encodeURIComponent(taskId)}/retry`, {
      method: 'POST',
      body: JSON.stringify({}),
    }, signal),
    waitForTask: task => waitForRemoteTask(remoteBaseUrl, task, workspaceId, signal),
  });
}

async function transferDocumentLocally(change: SyncChange, remoteBaseUrl: string, workspaceId: string, signal?: AbortSignal, onProgress?: (progress: SyncClientProgress) => void): Promise<void> {
  const document = readDocumentSnapshot(change);
  const source = await downloadRemoteDocument(change, document, remoteBaseUrl, workspaceId, signal);
  await assertDocumentBytes(source, document);
  await uploadDocumentResumably({
    targetKey: createSyncUploadTargetKey(window.location.origin),
    workspaceId,
    document,
    source,
    signal,
    onProgress,
    createSession: uploadId => api.createSyncObjectUploadSession({
      knowledgeBaseId: document.knowledgeBaseId,
      documentId: document.id,
      uploadId,
      totalBytes: source.size,
      checksum: document.object.checksum,
      contentType: document.object.contentType,
      fileName: document.title,
      workspaceId,
      signal,
    }),
    getSession: uploadId => api.getSyncObjectUploadSession({ knowledgeBaseId: document.knowledgeBaseId, documentId: document.id, uploadId, workspaceId, signal }),
    uploadChunk: (uploadId, offset, chunk) => api.uploadSyncObjectChunk({
      knowledgeBaseId: document.knowledgeBaseId,
      documentId: document.id,
      uploadId,
      offset,
      totalBytes: source.size,
      source: chunk,
      workspaceId,
      signal,
    }),
    completeSession: uploadId => api.completeSyncObjectUploadSession({ knowledgeBaseId: document.knowledgeBaseId, documentId: document.id, uploadId, workspaceId, signal }),
    retryTask: taskId => api.retryTask(taskId, workspaceId, signal),
    waitForTask: task => api.waitForTask(task.id, undefined, workspaceId, signal).then(() => undefined),
  });
}

function createSyncUploadTargetKey(baseUrl: string): string {
  const parsed = new URL(baseUrl);
  const basePath = parsed.pathname.replace(/\/+$/u, '');
  return `${parsed.origin}${basePath}`;
}

interface ResumableUploadAdapter {
  createSession(uploadId: string): Promise<SyncObjectUploadSessionState>;
  getSession(uploadId: string): Promise<SyncObjectUploadSessionState>;
  uploadChunk(uploadId: string, offset: number, chunk: Blob): Promise<SyncObjectUploadSessionState>;
  completeSession(uploadId: string): Promise<SyncObjectUploadResult>;
  retryTask(taskId: string): Promise<BackgroundTask>;
  waitForTask(task: BackgroundTask): Promise<void>;
}

/** 上传会话 ID 在请求前写入本地配置，服务端偏移负责恢复中断的分块。 */
async function uploadDocumentResumably(input: {
  targetKey: string;
  workspaceId: string;
  document: SyncDocumentSnapshot;
  source: Blob;
  signal?: AbortSignal;
  onProgress?: (progress: SyncClientProgress) => void;
} & ResumableUploadAdapter): Promise<void> {
  const storageKey = syncUploadSessionStorageKey(input.targetKey, input.workspaceId, input.document);
  let uploadId = readSyncUploadSessionId(storageKey);
  const hadStoredSession = Boolean(uploadId);
  uploadId ??= window.crypto.randomUUID();
  saveSyncUploadSessionId(storageKey, uploadId);

  let session: SyncObjectUploadSessionState;
  try {
    session = await createResumableSessionWithRetry(uploadId, input, input.signal);
  } catch (error) {
    if (!hadStoredSession || !isResettableUploadSessionError(error)) throw error;
    clearSyncUploadSessionId(storageKey);
    uploadId = window.crypto.randomUUID();
    saveSyncUploadSessionId(storageKey, uploadId);
    session = await createResumableSessionWithRetry(uploadId, input, input.signal);
  }

  if (session.status === 'ready') {
    clearSyncUploadSessionId(storageKey);
    return;
  }
  if (session.status === 'processing') {
    await waitForResumableUploadTask(session.task, input);
    clearSyncUploadSessionId(storageKey);
    return;
  }
  if (session.totalBytes !== input.source.size) throw new Error(`同步原件大小与上传会话不一致：${input.document.title}`);

  let offset = session.receivedBytes;
  while (offset < input.source.size) {
    ensureSyncNotAborted(input.signal);
    const end = Math.min(offset + SYNC_UPLOAD_CHUNK_BYTES, input.source.size);
    const chunk = input.source.slice(offset, end);
    input.onProgress?.({ phase: 'objects', message: `正在传输原件分块：${input.document.title}（${Math.ceil(end / input.source.size * 100)}%）` });
    let chunkAttempts = 0;
    while (true) {
      try {
        session = await input.uploadChunk(uploadId, offset, chunk);
        break;
      } catch (error) {
        if (input.signal?.aborted) throw error;
        let recovered: SyncObjectUploadSessionState;
        try { recovered = await input.getSession(uploadId); }
        catch { throw error; }
        if (recovered.status !== 'uploading' || recovered.receivedBytes > offset) {
          session = recovered;
          break;
        }
        if (recovered.receivedBytes !== offset || !isRetryableUploadRequestError(error) || chunkAttempts >= 2) throw error;
        chunkAttempts += 1;
        await waitForSyncDelay(300 * chunkAttempts, input.signal);
      }
    }
    if (session.status !== 'uploading') break;
    if (session.totalBytes !== input.source.size || session.receivedBytes <= offset) throw new Error(`同步分块偏移没有前进：${input.document.title}`);
    offset = session.receivedBytes;
  }

  if (session.status === 'ready') {
    clearSyncUploadSessionId(storageKey);
    return;
  }
  if (session.status === 'processing') {
    await waitForResumableUploadTask(session.task, input);
    clearSyncUploadSessionId(storageKey);
    return;
  }
  if (session.receivedBytes !== input.source.size) throw new Error(`同步原件上传未完成：${input.document.title}`);

  const uploadResult = await completeResumableSession(uploadId, input, input.signal);
  if (isReadyUploadResult(uploadResult)) {
    clearSyncUploadSessionId(storageKey);
    return;
  }
  await waitForResumableUploadTask(uploadResult, input);
  clearSyncUploadSessionId(storageKey);
}

async function createResumableSessionWithRetry(
  uploadId: string,
  adapter: ResumableUploadAdapter,
  signal?: AbortSignal,
): Promise<SyncObjectUploadSessionState> {
  try {
    return await adapter.createSession(uploadId);
  } catch (error) {
    if (!isRetryableUploadRequestError(error) || signal?.aborted) throw error;
    await waitForSyncDelay(400, signal);
    return adapter.createSession(uploadId);
  }
}

async function completeResumableSession(
  uploadId: string,
  adapter: ResumableUploadAdapter,
  signal?: AbortSignal,
): Promise<SyncObjectUploadResult> {
  try {
    return await adapter.completeSession(uploadId);
  } catch (error) {
    let session: SyncObjectUploadSessionState;
    try { session = await adapter.getSession(uploadId); }
    catch { throw error; }
    if (session.status === 'ready') return session;
    if (session.status === 'processing') return session.task;
    if (session.receivedBytes !== session.totalBytes || !isRetryableUploadRequestError(error) || signal?.aborted) throw error;
    try { return await adapter.completeSession(uploadId); }
    catch { throw error; }
  }
}

async function waitForResumableUploadTask(task: BackgroundTask, adapter: ResumableUploadAdapter): Promise<void> {
  const retry = task.status === 'failed' || task.status === 'cancelled'
    ? await adapter.retryTask(task.id)
    : task;
  await adapter.waitForTask(retry);
}

function syncUploadSessionStorageKey(targetKey: string, workspaceId: string, document: SyncDocumentSnapshot): string {
  const identity = JSON.stringify([targetKey, workspaceId, getCurrentSyncDeviceId(), document.knowledgeBaseId, document.id, document.object.checksum, document.object.sizeBytes]);
  return `${SYNC_UPLOAD_SESSION_KEY_PREFIX}${encodeURIComponent(identity)}`;
}

function readSyncUploadSessionId(storageKey: string): string | undefined {
  try {
    const value = window.localStorage.getItem(storageKey);
    return value && SYNC_UPLOAD_ID_PATTERN.test(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function saveSyncUploadSessionId(storageKey: string, uploadId: string): void {
  try { window.localStorage.setItem(storageKey, uploadId); }
  catch {
    // 浏览器禁用持久存储时会话仍在本次页面内运行，服务端依然能按偏移恢复请求中断。
  }
}

function clearSyncUploadSessionId(storageKey: string): void {
  try { window.localStorage.removeItem(storageKey); }
  catch {
    // 过期 ID 只会触发一次服务端 404，新的同步会话会生成新的随机标识。
  }
}

function isResettableUploadSessionError(error: unknown): boolean {
  return (error instanceof ApiRequestError || error instanceof SyncRemoteHttpError) && (error.statusCode === 404 || error.statusCode === 409);
}

function isRetryableUploadRequestError(error: unknown): boolean {
  if (error instanceof ApiRequestError || error instanceof SyncRemoteHttpError) return error.statusCode === 409 || error.statusCode >= 500;
  return error instanceof TypeError || (error instanceof Error && error.cause instanceof TypeError);
}

function readDocumentSnapshot(change: SyncChange): SyncDocumentSnapshot {
  const data = change.data;
  const objectValue = data?.object;
  if (!data || !isSyncRecord(objectValue)
    || typeof data.id !== 'string' || data.id !== change.entityId
    || typeof data.knowledgeBaseId !== 'string'
    || typeof data.title !== 'string' || !data.title.trim()
    || typeof data.mimeType !== 'string'
    || typeof objectValue.checksum !== 'string' || !/^[a-f0-9]{64}$/iu.test(objectValue.checksum)
    || typeof objectValue.contentType !== 'string' || !objectValue.contentType.trim()
    || typeof objectValue.sizeBytes !== 'number' || !Number.isSafeInteger(objectValue.sizeBytes) || objectValue.sizeBytes <= 0) {
    throw new Error(`文档同步快照缺少有效的原件信息：${change.entityId}`);
  }
  return {
    id: data.id,
    knowledgeBaseId: data.knowledgeBaseId,
    title: data.title,
    mimeType: data.mimeType,
    object: {
      checksum: objectValue.checksum,
      contentType: objectValue.contentType,
      sizeBytes: objectValue.sizeBytes,
    },
  };
}

function isSyncRecord(value: SyncJsonValue | undefined): value is Record<string, SyncJsonValue> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function assertDocumentBytes(source: Blob, document: SyncDocumentSnapshot): Promise<void> {
  if (source.size !== document.object.sizeBytes) throw new Error(`文档原件大小与同步快照不一致：${document.title}`);
  const checksum = await checksumBlob(source);
  if (checksum.toLowerCase() !== document.object.checksum.toLowerCase()) throw new Error(`文档原件 SHA-256 与同步快照不一致：${document.title}`);
}

async function checksumBlob(source: Blob): Promise<string> {
  const digest = await window.crypto.subtle.digest('SHA-256', await source.arrayBuffer());
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

function isReadyUploadResult(result: SyncObjectUploadResult): result is Extract<SyncObjectUploadResult, { status: 'ready' }> {
  return 'status' in result && result.status === 'ready';
}

async function downloadRemoteDocument(
  change: SyncChange,
  document: SyncDocumentSnapshot,
  remoteBaseUrl: string,
  workspaceId: string,
  signal?: AbortSignal,
): Promise<Blob> {
  const response = await requestRemoteResponse(remoteBaseUrl, workspaceId, `/documents/${encodeURIComponent(change.entityId)}/source`, {}, signal);
  const source = await response.blob();
  if (source.type && source.type.toLowerCase() !== document.object.contentType.toLowerCase()) {
    throw new Error(`云端原件 Content-Type 与同步快照不一致：${document.title}`);
  }
  return source;
}

async function waitForRemoteTask(remoteBaseUrl: string, task: BackgroundTask, workspaceId: string, signal?: AbortSignal): Promise<void> {
  for (let check = 0; check < MAX_TASK_CHECKS; check += 1) {
    ensureSyncNotAborted(signal);
    const current = await requestRemote<BackgroundTask>(remoteBaseUrl, workspaceId, `/tasks/${encodeURIComponent(task.id)}`, {}, signal);
    if (current.status === 'succeeded') return;
    if (current.status === 'failed') throw new Error(current.errorMessage || current.message || `云端解析原件失败：${task.id}`);
    if (current.status === 'cancelled') throw new Error(`云端原件导入任务已取消：${task.id}`);
    await waitForSyncDelay(SYNC_POLL_INTERVAL_MS, signal);
  }
  throw new Error(`云端原件仍在处理中，可稍后重新同步：${task.id}`);
}

async function readRemoteSyncChanges(remoteBaseUrl: string, workspaceId: string, cursor: number, signal?: AbortSignal): Promise<SyncBatch> {
  const query = new URLSearchParams({ cursor: String(cursor), limit: String(SYNC_PAGE_SIZE) });
  return requestRemote<SyncBatch>(remoteBaseUrl, workspaceId, `/sync/changes?${query.toString()}`, {}, signal);
}

async function acknowledgeLocalCursor(position: number, workspaceId: string, signal?: AbortSignal): Promise<void> {
  try {
    await api.acknowledgeSyncCursor(position, workspaceId, signal);
  } catch (error) {
    if (error instanceof ApiRequestError && error.statusCode === 409 && error.message.includes('不能倒退')) return;
    throw error;
  }
}

async function acknowledgeRemoteCursor(remoteBaseUrl: string, position: number, workspaceId: string, signal?: AbortSignal): Promise<void> {
  try {
    await requestRemote<SyncCursorAcknowledgement>(remoteBaseUrl, workspaceId, '/sync/cursor/ack', {
      method: 'POST',
      body: JSON.stringify({ position }),
    }, signal);
  } catch (error) {
    if (error instanceof SyncRemoteHttpError && error.statusCode === 409 && error.message.includes('不能倒退')) return;
    throw error;
  }
}

function parseCursorPosition(position: string): number {
  const parsed = Number(position);
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error('服务端返回了无效的同步游标');
  return parsed;
}

/** 将账号纳入游标键，避免同一浏览器切换账号后复用其他账号的进度。 */
function cursorStorageKey(remoteBaseUrl: string, workspaceId: string, userId: string): string {
  return `${SYNC_CURSOR_KEY_PREFIX}${encodeURIComponent(JSON.stringify([remoteBaseUrl, workspaceId, userId, getCurrentSyncDeviceId()]))}`;
}

/** 损坏或不可读的本地进度不能被当作空游标，否则会丢失被暂缓的变更。 */
function readSyncCursors(remoteBaseUrl: string, workspaceId: string, userId: string): SyncCursors {
  let serialized: string | null;
  try {
    serialized = window.localStorage.getItem(cursorStorageKey(remoteBaseUrl, workspaceId, userId));
  } catch (error) {
    throw new Error('无法读取本机同步游标，已停止同步以保留未完成的变更', { cause: error });
  }
  if (!serialized) return { outbound: 0, inbound: 0, deferredOutbound: [], deferredInbound: [] };

  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized) as unknown;
  } catch (error) {
    throw new Error('本机同步游标数据格式损坏，已停止同步以避免丢失待处理变更', { cause: error });
  }
  if (!isPlainObject(parsed)) throw new Error('本机同步游标数据无效，已停止同步以避免丢失待处理变更');
  return {
    outbound: parseStoredCursor(parsed.outbound, '上传'),
    inbound: parseStoredCursor(parsed.inbound, '下载'),
    deferredOutbound: parseDeferredChanges(parsed.deferredOutbound, workspaceId),
    deferredInbound: parseDeferredChanges(parsed.deferredInbound, workspaceId),
  };
}

function parseStoredCursor(value: unknown, direction: string): number {
  if (value === undefined) return 0;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`本机${direction}同步游标无效，已停止同步以避免跳过变更`);
  }
  return value;
}

function parseDeferredChanges(value: unknown, workspaceId: string): SyncChange[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error('本机待处理同步变更列表无效，已停止同步以避免丢失变更');
  const deferred: SyncChange[] = [];
  for (const [index, item] of value.entries()) {
    const data = isPlainObject(item) ? item.data : undefined;
    const revision = isPlainObject(item) && isPlainObject(item.revision) ? item.revision : undefined;
    if (!isPlainObject(item) || item.workspaceId !== workspaceId
      || !((item.entityType === 'knowledge-base' && item.operation === 'delete' && item.data === undefined)
        || (item.entityType === 'workspace' && item.operation === 'upsert' && isPlainObject(data)))
      || typeof item.changeId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(item.changeId)
      || typeof item.entityId !== 'string' || !item.entityId
      || !Number.isSafeInteger(item.baseRevision) || Number(item.baseRevision) < 0
      || !revision || revision.revision !== Number(item.baseRevision) + 1
      || !Number.isSafeInteger(revision.revision)
      || typeof revision.deviceId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(revision.deviceId)
      || typeof revision.updatedAt !== 'string' || Number.isNaN(Date.parse(revision.updatedAt))) {
      throw new Error(`本机第 ${index + 1} 条待处理同步变更无效，已停止同步以避免丢失变更`);
    }
    deferred.push({
      changeId: item.changeId,
      workspaceId: item.workspaceId,
      entityType: item.entityType as SyncChange['entityType'],
      entityId: item.entityId,
      operation: item.operation as SyncChange['operation'],
      baseRevision: item.baseRevision as number,
      revision: {
        revision: revision.revision as number,
        deviceId: revision.deviceId,
        updatedAt: revision.updatedAt,
      },
      ...(isPlainObject(data) ? { data: data as Record<string, SyncJsonValue> } : {}),
    });
  }
  if (deferred.length > 2000) throw new Error('本机待处理同步变更超过 2000 条，请先由所有者设备完成同步');
  return deferred;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** 必须先持久化本地游标，再确认服务端位置，避免确认后丢失待处理记录。 */
function saveSyncCursors(remoteBaseUrl: string, workspaceId: string, userId: string, cursors: SyncCursors): void {
  try {
    window.localStorage.setItem(cursorStorageKey(remoteBaseUrl, workspaceId, userId), JSON.stringify(cursors));
  } catch (error) {
    throw new Error('无法保存本机同步游标，已停止确认后续变更。请检查浏览器存储空间后重试', { cause: error });
  }
}

function ensureSyncNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('同步已取消', 'AbortError');
}

function waitForSyncDelay(milliseconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('同步已取消', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', handleAbort);
      resolve();
    }, milliseconds);
    const handleAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('同步已取消', 'AbortError'));
    };
    signal?.addEventListener('abort', handleAbort, { once: true });
  });
}

async function requestRemote<T>(
  remoteBaseUrl: string,
  workspaceId: string,
  path: string,
  init: RequestInit = {},
  signal?: AbortSignal,
): Promise<T> {
  const response = await requestRemoteResponse(remoteBaseUrl, workspaceId, path, init, signal);
  try {
    return await response.json() as T;
  } catch (error) {
    throw new Error(`云端响应不是有效 JSON：${path}`, { cause: error });
  }
}

async function requestRemoteResponse(
  remoteBaseUrl: string,
  workspaceId: string,
  path: string,
  init: RequestInit,
  signal?: AbortSignal,
): Promise<Response> {
  const normalizedBaseUrl = normalizeSyncRemoteBaseUrl(remoteBaseUrl);
  const apiPath = path.startsWith('/') ? path : `/${path}`;
  const headers = new Headers(await getApiRequestHeaders(workspaceId));
  if (!(init.body instanceof Blob) && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  new Headers(init.headers).forEach((value, key) => headers.set(key, value));
  let response: Response;
  try {
    response = await fetch(`${normalizedBaseUrl}/api${apiPath}`, {
      ...init,
      headers,
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    if (signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
      throw new DOMException('同步已取消', 'AbortError');
    }
    if (error instanceof TypeError) {
      throw new Error('无法连接云端。请检查地址、HTTPS 证书，并确认云端 KNOWRIA_ALLOWED_ORIGINS 已允许当前页面来源', { cause: error });
    }
    throw new Error(`请求云端失败：${apiPath}`, { cause: error });
  }
  if (!response.ok) {
    let message = `云端请求失败（HTTP ${response.status}）`;
    try {
      const body = await response.json() as { error?: string; message?: string };
      message = body.error || body.message || message;
    } catch {
      // 云端返回非 JSON 错误时仍保留 HTTP 状态码。
    }
    throw new SyncRemoteHttpError(message, response.status);
  }
  return response;
}

