import type {
  ApiKeyRecord,
  ChatStreamEvent,
  ChatStreamRequest,
  ChatThreadDetail,
  ChatThreadSummary,
  ChatThreadSummaryPage,
  BackgroundTask,
  CreateApiKeyRequest,
  CreatedApiKeyResult,
  CreateIconAssetRequest,
  CreateKnowledgeBaseRequest,
  CreateMcpServerRequest,
  CreateStorageMigrationRequest,
  CreateNoteRequest,
  DocumentChunk,
  DocumentContentSearchPage,
  DocumentReaderResult,
  DuplicateDocumentConflict,
  DocumentMindMapRecord,
  DocumentMindMapStatusSummary,
  GlobalModelSettings,
  ModelConfiguration,
  UpdateModelConfigurationRequest,
  ModelRoleEndpointTestResult,
  TestModelRoleEndpointRequest,
  ListProfileModelsRequest,
  GenerateIconSvgRequest,
  GenerateIconSvgResponse,
  UpdateGlobalModelSettings,
  HarnessRun,
  HarnessRunDetail,
  IconAssetRecord,
  IngestDocumentRequest,
  KnowledgeBase,
  KnowledgeBasePermission,
  KnowledgeBasePermissionRecord,
  KnowledgeBaseShareLinkRecord,
  KnowledgeDocumentFilters,
  KnowledgeDocumentPage,
  KnowledgeGalleryImage,
  KnowledgeGalleryPage,
  KnowledgeMindMapRecord,
  McpOAuthStartResult,
  McpServerRecord,
  McpServerTestResult,
  MindMapGenerationProgress,
  MindMapStreamEvent,
  NoteItem,
  NoteSummaryPage,
  RemoteModelInfo,
  RagModelEndpointCapability,
  RagModelEndpointTestResult,
  RetrieveRequest,
  RetrieveResponse,
  StorageProviderConfig,
  StorageProviderHealth,
  SharedKnowledgeAnswer,
  SharedKnowledgeBaseInfo,
  UpdateIconAssetRequest,
  UserMemoryCategory,
  UserMemoryItem,
  UserMemoryStore,
  FolderWatchBinding,
  FolderWatchSyncSummary,
  AuthorizedLocalDirectory,
  LocalDirectoryAccessMode,
  AutomationRule,
  AutomationRunRecord,
  AutomationScheduleConfig,
  AutomationTriggerType,
  AutomationDeliveryTarget,
  SpaceRecord,
  SpacePlaybookTemplate,
  SpaceAccentTone,
  PendingApprovalSummary,
  UpdateKnowledgeBaseRequest,
  UpdateMcpServerRequest,
  UpdateDocumentOrganizationRequest,
  UpdateNoteRequest,
  WorkspaceInvitationRecord,
  WorkspaceMemberRecord,
  WorkspaceRole,
  WorkspaceRecord,
  SyncBatch,
  SyncChange,
  SyncConflict,
  SyncConflictResolutionResult,
  SyncCursorAcknowledgement,
  SyncDeviceRecord,
  SyncJsonValue,
  SyncObjectUploadResult,
  SyncObjectUploadSessionState,
  SyncSubmissionResult,
} from '../types/workspace';
import { getOidcAccessToken } from './oidc-auth';
import { getDocumentMimeType, MAX_DOCUMENT_UPLOAD_BYTES } from '../../../shared/document-types';
import { markErrorAsReported, reportApiError } from './error-reporter';
import type { AgentBehaviorSettings, CustomChatModelEntry,
  OnboardingStatus,
  OnboardingEnvironmentSnapshot,
} from '../../../shared/contracts';

const API_BASE = '/api';
const ACTIVE_WORKSPACE_KEY = 'knowria.workspace.active';
const SYNC_DEVICE_ID_KEY = 'knowria.sync.device-id';
const SYNC_DEVICE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
let cachedSyncDeviceId: string | undefined;

export class ApiRequestError extends Error {
  constructor(message: string, readonly statusCode: number) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

function readActiveWorkspaceId(): string {
  try {
    const value = window.localStorage.getItem(ACTIVE_WORKSPACE_KEY);
    return value && /^[A-Za-z0-9._:-]{1,200}$/u.test(value) ? value : 'default';
  } catch {
    return 'default';
  }
}

let activeWorkspaceId = readActiveWorkspaceId();
let authenticationExpiredHandler: (() => void) | undefined;

export function getActiveWorkspaceId(): string {
  return activeWorkspaceId;
}

/** 为每个浏览器配置文件或 Electron 用户目录保留稳定的同步设备标识。 */
export function getCurrentSyncDeviceId(): string {
  if (cachedSyncDeviceId) return cachedSyncDeviceId;
  try {
    const stored = window.localStorage.getItem(SYNC_DEVICE_ID_KEY);
    if (stored && SYNC_DEVICE_ID_PATTERN.test(stored)) {
      cachedSyncDeviceId = stored;
      return stored;
    }
  } catch {
    // 浏览器禁用本地存储时使用当前页面生命周期内缓存的设备标识。
  }
  cachedSyncDeviceId = window.crypto.randomUUID();
  try { window.localStorage.setItem(SYNC_DEVICE_ID_KEY, cachedSyncDeviceId); }
  catch {
    // 本地存储不可用时仍能在当前页面内调用普通 API。
  }
  return cachedSyncDeviceId;
}

/** 当前设备被撤销后生成新标识，旧标识继续保留在服务端审计记录中。 */
export function resetCurrentSyncDeviceId(): string {
  cachedSyncDeviceId = window.crypto.randomUUID();
  try { window.localStorage.setItem(SYNC_DEVICE_ID_KEY, cachedSyncDeviceId); }
  catch {
    // 当前页面仍使用新标识，重新加载后会按浏览器能力重新登记。
  }
  return cachedSyncDeviceId;
}

export function registerAuthenticationExpiredHandler(handler: () => void): void {
  authenticationExpiredHandler = handler;
}

/** 工作区切换后，所有业务请求都会携带当前选择的工作区。 */
export function setActiveWorkspaceId(workspaceId: string): void {
  if (!/^[A-Za-z0-9._:-]{1,200}$/u.test(workspaceId)) throw new Error('工作区标识无效');
  activeWorkspaceId = workspaceId;
  try {
    window.localStorage.setItem(ACTIVE_WORKSPACE_KEY, workspaceId);
  } catch {
    // 浏览器禁用本地存储时仍保留当前页面内的工作区选择。
  }
}

async function requestHeaders(workspaceId = activeWorkspaceId): Promise<Record<string, string>> {
  let accessToken: string | undefined;
  try {
    accessToken = await getOidcAccessToken();
  } catch (error) {
    authenticationExpiredHandler?.();
    throw error;
  }
  return {
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    'X-Workspace-Id': workspaceId,
    'X-Sync-Device-Id': getCurrentSyncDeviceId(),
    'X-Sync-Device-Name': /Electron/iu.test(navigator.userAgent) ? 'Knowria Desktop' : 'Knowria Web',
  };
}

/** 为跨实例同步请求复用当前登录身份和本机设备身份。 */
export async function getApiRequestHeaders(workspaceId = activeWorkspaceId): Promise<Record<string, string>> {
  return requestHeaders(workspaceId);
}

async function requestJson<T>(path: string, init?: RequestInit, options?: { silent?: boolean }): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase();
  const url = `${API_BASE}${path}`;
  let response: Response;
  const silent = options?.silent === true;
  try {
    response = await fetch(url, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...await requestHeaders(),
        ...(init?.headers ?? {}),
      },
    });
  } catch (error) {
    if (!silent) {
      reportApiError({
        method,
        url,
        message: error instanceof Error ? error.message : '网络请求失败，请检查服务是否在线',
        error,
      });
    }
    markErrorAsReported(error);
    throw error;
  }

  if (!response.ok) {
    if (response.status === 401) authenticationExpiredHandler?.();
    let message = `请求失败 (${response.status})`;
    let rawDetail: string | undefined;
    try {
      const data = (await response.json()) as { error?: string; message?: string; details?: unknown };
      message = data.error || data.message || message;
      rawDetail = JSON.stringify(data, null, 2);
    } catch {
      const text = await response.text().catch(() => '');
      if (text) {
        message = text;
        rawDetail = text;
      }
    }
    const apiError = new ApiRequestError(message, response.status);
    if (!silent) {
      reportApiError({
        method,
        url,
        statusCode: response.status,
        message,
        detail: rawDetail && rawDetail !== message ? rawDetail : undefined,
        error: apiError,
      });
    }
    markErrorAsReported(apiError);
    throw apiError;
  }

  return (await response.json()) as T;
}

async function streamEvents(path: string, payload: object, onEvent: (event: ChatStreamEvent) => void, signal?: AbortSignal): Promise<void> {
  const url = `${API_BASE}${path}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...await requestHeaders() },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (error) {
    reportApiError({
      method: 'POST',
      url,
      message: error instanceof Error ? error.message : '流式对话连接失败',
      error,
    });
    markErrorAsReported(error);
    throw error;
  }
  if (!response.ok || !response.body) {
    if (response.status === 401) authenticationExpiredHandler?.();
    let message = `对话请求失败 (${response.status})`;
    let rawDetail: string | undefined;
    try {
      const error = (await response.json()) as { error?: string; message?: string };
      message = error.error || error.message || message;
      rawDetail = JSON.stringify(error, null, 2);
    } catch {
      // 非 JSON 响应继续展示 HTTP 状态码，避免丢失服务端错误上下文。
    }
    const err = new ApiRequestError(message, response.status);
    reportApiError({
      method: 'POST',
      url,
      statusCode: response.status,
      message,
      detail: rawDetail,
      error: err,
    });
    markErrorAsReported(err);
    throw err;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const emitBlocks = (blocks: string[]): void => {
    for (const block of blocks) {
      for (const line of block.split(/\r?\n/u)) {
        if (!line.startsWith('data:')) continue;
        const raw = line.slice(5).trim();
        if (!raw || raw === '[DONE]') continue;
        try {
          const event = JSON.parse(raw) as ChatStreamEvent;
          if (event.type === 'error' && event.message) {
            reportApiError({
              method: 'POST',
              url,
              message: event.message,
            });
          }
          onEvent(event);
        } catch {
          // 忽略格式损坏的单帧，保留后续有效事件。
        }
      }
    }
  };
  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      buffer += decoder.decode();
      if (buffer.trim()) emitBlocks(buffer.split(/\r?\n\r?\n/u));
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    const blocks = buffer.split(/\r?\n\r?\n/u);
    buffer = blocks.pop() ?? '';
    emitBlocks(blocks);
  }
}

async function streamMindMapRequest<TRecord>(
  path: string,
  onProgress?: (progress: MindMapGenerationProgress) => void,
  signal?: AbortSignal,
): Promise<TRecord> {
  const url = `${API_BASE}${path}`;
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
    ...(await requestHeaders()),
  };
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    reportApiError({
      method: 'POST',
      url,
      message: error instanceof Error ? error.message : '生成知识导图连接失败',
      error,
    });
    markErrorAsReported(error);
    throw error;
  }

  if (!response.ok) {
    if (response.status === 401) authenticationExpiredHandler?.();
    let message = `生成知识导图失败（HTTP ${response.status}）`;
    let rawDetail: string | undefined;
    try {
      const err = (await response.json()) as { error?: string; message?: string };
      message = err.error || err.message || message;
      rawDetail = JSON.stringify(err, null, 2);
    } catch {
      // 忽略非 JSON 错误体
    }
    const apiError = new ApiRequestError(message, response.status);
    reportApiError({
      method: 'POST',
      url,
      statusCode: response.status,
      message,
      detail: rawDetail,
      error: apiError,
    });
    markErrorAsReported(apiError);
    throw apiError;
  }

  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('text/event-stream') || !response.body) {
    const data = (await response.json()) as { mindMap: TRecord };
    return data.mindMap;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let result: TRecord | null = null;

  const processFrame = (frame: string) => {
    const dataLines = frame
      .split(/\r?\n/u)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter(Boolean);
    if (dataLines.length === 0) return;
    const payload = JSON.parse(dataLines.join('\n')) as MindMapStreamEvent<TRecord>;
    if (payload.type === 'progress') {
      onProgress?.(payload.progress);
    } else if (payload.type === 'done') {
      result = payload.mindMap;
    } else if (payload.type === 'error') {
      const streamErr = new Error(payload.message || '生成知识导图失败');
      reportApiError({
        method: 'POST',
        url,
        message: streamErr.message,
        error: streamErr,
      });
      markErrorAsReported(streamErr);
      throw streamErr;
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let separatorIndex = buffer.indexOf('\n\n');
    while (separatorIndex !== -1) {
      const frame = buffer.slice(0, separatorIndex);
      buffer = buffer.slice(separatorIndex + 2);
      processFrame(frame);
      separatorIndex = buffer.indexOf('\n\n');
    }
  }
  if (buffer.trim()) {
    processFrame(buffer);
  }

  if (!result) {
    throw new Error('导图流式生成未返回最终结果，请重试');
  }
  return result;
}

export const api = {
  health: () => requestJson<{ ok: boolean; status?: string }>('/health'),

  getSessionCapabilities: () => requestJson<{ userId: string; canManageInstance: boolean }>('/session/capabilities'),

  getAuthConfiguration: async (): Promise<{ enabled: boolean; issuer?: string; clientId?: string; audience: string[] }> => {
    const response = await fetch(`${API_BASE}/auth/config`, { credentials: 'omit' });
    if (!response.ok) throw new Error(`读取认证配置失败（HTTP ${response.status}）`);
    return await response.json() as { enabled: boolean; issuer?: string; clientId?: string; audience: string[] };
  },

  listWorkspaces: () => requestJson<WorkspaceRecord[]>('/workspaces'),

  /** 创建团队空间，服务端会将当前用户登记为所有者。 */
  createTeamWorkspace: (name: string) =>
    requestJson<WorkspaceRecord>('/workspaces', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),

  /** 成员和邀请接口显式传入空间 ID，服务端仍以工作区请求头核对归属。 */
  listWorkspaceMembers: (workspaceId: string) =>
    requestJson<WorkspaceMemberRecord[]>(`/workspaces/${encodeURIComponent(workspaceId)}/members`),

  setWorkspaceMemberRole: (workspaceId: string, userId: string, role: WorkspaceRole) =>
    requestJson<WorkspaceMemberRecord[]>(
      `/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(userId)}`,
      { method: 'PUT', body: JSON.stringify({ role }) },
    ),

  removeWorkspaceMember: (workspaceId: string, userId: string) =>
    requestJson<{ removed: boolean }>(
      `/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(userId)}`,
      { method: 'DELETE' },
    ),

  listWorkspaceInvitations: (workspaceId: string) =>
    requestJson<WorkspaceInvitationRecord[]>(`/workspaces/${encodeURIComponent(workspaceId)}/invitations`),

  createWorkspaceInvitation: (workspaceId: string, role: WorkspaceRole, expiresInDays: number) =>
    requestJson<{ invitation: WorkspaceInvitationRecord; token: string }>(
      `/workspaces/${encodeURIComponent(workspaceId)}/invitations`,
      { method: 'POST', body: JSON.stringify({ role, expiresInDays }) },
    ),

  revokeWorkspaceInvitation: (workspaceId: string, invitationId: string) =>
    requestJson<{ revoked: boolean }>(
      `/workspaces/${encodeURIComponent(workspaceId)}/invitations/${encodeURIComponent(invitationId)}`,
      { method: 'DELETE' },
    ),

  /** 接受接口仅提交邀请令牌，用户身份由服务端认证上下文确定。 */
  acceptWorkspaceInvitation: (token: string) =>
    requestJson<{ workspaceId: string; role: WorkspaceRole }>('/workspace-invitations/accept', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),

  getSyncChanges: (cursor = 0, limit = 100, workspaceId?: string, signal?: AbortSignal) =>
    requestJson<SyncBatch>(`/sync/changes?cursor=${encodeURIComponent(String(cursor))}&limit=${encodeURIComponent(String(limit))}`, {
      ...(signal ? { signal } : {}),
      ...(workspaceId ? { headers: { 'X-Workspace-Id': workspaceId } } : {}),
    }),

  listSyncDevices: (workspaceId?: string) => requestJson<SyncDeviceRecord[]>('/sync/devices', {
    ...(workspaceId ? { headers: { 'X-Workspace-Id': workspaceId } } : {}),
  }),

  trustSyncDevice: (deviceId: string) =>
    requestJson<SyncDeviceRecord>(`/sync/devices/${encodeURIComponent(deviceId)}/trust`, { method: 'POST' }),

  revokeSyncDevice: (deviceId: string) =>
    requestJson<SyncDeviceRecord>(`/sync/devices/${encodeURIComponent(deviceId)}`, { method: 'DELETE' }),

  acknowledgeSyncCursor: (position: number, workspaceId?: string, signal?: AbortSignal) => {
    if (!Number.isSafeInteger(position) || position < 0) throw new Error('同步游标位置必须是非负安全整数');
    return requestJson<SyncCursorAcknowledgement>('/sync/cursor/ack', {
      method: 'POST',
      body: JSON.stringify({ position }),
      ...(signal ? { signal } : {}),
      ...(workspaceId ? { headers: { 'X-Workspace-Id': workspaceId } } : {}),
    });
  },

  submitSyncChanges: (changes: SyncChange[], workspaceId?: string, signal?: AbortSignal) =>
    requestJson<{ results: SyncSubmissionResult[] }>('/sync/submit', {
      method: 'POST',
      body: JSON.stringify({ changes }),
      ...(signal ? { signal } : {}),
      ...(workspaceId ? { headers: { 'X-Workspace-Id': workspaceId } } : {}),
    }),

  /** 向已信任的同步端传输原件，服务端会校验摘要并排入可恢复的导入任务。 */
  uploadSynchronizedDocumentObject: async (input: {
    knowledgeBaseId: string;
    documentId: string;
    source: Blob;
    fileName: string;
    checksum: string;
    contentType: string;
    workspaceId?: string;
    signal?: AbortSignal;
  }): Promise<SyncObjectUploadResult> => {
    if (input.source.size <= 0 || input.source.size > MAX_DOCUMENT_UPLOAD_BYTES) throw new Error('同步原件必须大于 0 且不能超过 25 MiB');
    if (!/^[a-f0-9]{64}$/iu.test(input.checksum)) throw new Error('同步原件 SHA-256 校验值无效');
    if (!input.fileName.trim() || input.fileName.length > 200 || /[\u0000-\u001f\u007f]/u.test(input.fileName)) throw new Error('同步原件文件名无效');
    if (!input.contentType.trim() || input.contentType.length > 200) throw new Error('同步原件 Content-Type 无效');
    const response = await fetch(`${API_BASE}/sync/objects/${encodeURIComponent(input.knowledgeBaseId)}/${encodeURIComponent(input.documentId)}`, {
      method: 'PUT',
      headers: {
        ...await requestHeaders(input.workspaceId),
        'Content-Type': input.contentType,
        'X-Content-SHA256': input.checksum.toLowerCase(),
        'X-File-Name': encodeURIComponent(input.fileName),
      },
      body: input.source,
      signal: input.signal,
    });
    if (!response.ok) {
      if (response.status === 401) authenticationExpiredHandler?.();
      let message = `同步原件上传失败（HTTP ${response.status}）`;
      try {
        const result = await response.json() as { error?: string; message?: string };
        message = result.error || result.message || message;
      } catch {
        // 非 JSON 响应沿用 HTTP 状态，保留服务端传输错误上下文。
      }
      throw new Error(message);
    }
    return await response.json() as SyncObjectUploadResult;
  },

  /** 创建或幂等恢复绑定当前工作区和设备的原件上传会话。 */
  createSyncObjectUploadSession: (input: {
    knowledgeBaseId: string;
    documentId: string;
    uploadId: string;
    totalBytes: number;
    checksum: string;
    contentType: string;
    fileName: string;
    workspaceId?: string;
    signal?: AbortSignal;
  }): Promise<SyncObjectUploadSessionState> => requestJson(
    `/sync/objects/${encodeURIComponent(input.knowledgeBaseId)}/${encodeURIComponent(input.documentId)}/sessions`,
    {
      method: 'POST',
      body: JSON.stringify({
        uploadId: input.uploadId,
        totalBytes: input.totalBytes,
        checksum: input.checksum,
        contentType: input.contentType,
        fileName: input.fileName,
      }),
      ...(input.workspaceId ? { headers: { 'X-Workspace-Id': input.workspaceId } } : {}),
      ...(input.signal ? { signal: input.signal } : {}),
    },
  ),

  /** 读取服务端已持久化的分块偏移，网络中断后据此续传。 */
  getSyncObjectUploadSession: (input: {
    knowledgeBaseId: string;
    documentId: string;
    uploadId: string;
    workspaceId?: string;
    signal?: AbortSignal;
  }): Promise<SyncObjectUploadSessionState> => requestJson(
    `/sync/objects/${encodeURIComponent(input.knowledgeBaseId)}/${encodeURIComponent(input.documentId)}/sessions/${encodeURIComponent(input.uploadId)}`,
    {
      ...(input.workspaceId ? { headers: { 'X-Workspace-Id': input.workspaceId } } : {}),
      ...(input.signal ? { signal: input.signal } : {}),
    },
  ),

  /** 上传单个有明确范围的原件分块，服务端成功后才推进会话偏移。 */
  uploadSyncObjectChunk: async (input: {
    knowledgeBaseId: string;
    documentId: string;
    uploadId: string;
    offset: number;
    totalBytes: number;
    source: Blob;
    workspaceId?: string;
    signal?: AbortSignal;
  }): Promise<SyncObjectUploadSessionState> => {
    const response = await fetch(`${API_BASE}/sync/objects/${encodeURIComponent(input.knowledgeBaseId)}/${encodeURIComponent(input.documentId)}/sessions/${encodeURIComponent(input.uploadId)}`, {
      method: 'PUT',
      headers: {
        ...await requestHeaders(input.workspaceId),
        'Content-Type': 'application/octet-stream',
        'Content-Range': `bytes ${input.offset}-${input.offset + input.source.size - 1}/${input.totalBytes}`,
      },
      body: input.source,
      ...(input.signal ? { signal: input.signal } : {}),
    });
    if (!response.ok) {
      if (response.status === 401) authenticationExpiredHandler?.();
      let message = `同步原件分块上传失败（HTTP ${response.status}）`;
      try {
        const result = await response.json() as { error?: string; message?: string };
        message = result.error || result.message || message;
      } catch {
        // 非 JSON 响应沿用 HTTP 状态，保留服务端传输错误上下文。
      }
      throw new ApiRequestError(message, response.status);
    }
    return await response.json() as SyncObjectUploadSessionState;
  },

  /** 校验完整性并启动接收端的原件解析任务。 */
  completeSyncObjectUploadSession: (input: {
    knowledgeBaseId: string;
    documentId: string;
    uploadId: string;
    workspaceId?: string;
    signal?: AbortSignal;
  }): Promise<SyncObjectUploadResult> => requestJson(
    `/sync/objects/${encodeURIComponent(input.knowledgeBaseId)}/${encodeURIComponent(input.documentId)}/sessions/${encodeURIComponent(input.uploadId)}`,
    {
      method: 'POST',
      body: JSON.stringify({}),
      ...(input.workspaceId ? { headers: { 'X-Workspace-Id': input.workspaceId } } : {}),
      ...(input.signal ? { signal: input.signal } : {}),
    },
  ),

  listSyncConflicts: (limit = 100) =>
    requestJson<SyncConflict[]>(`/sync/conflicts?limit=${encodeURIComponent(String(limit))}`, undefined, { silent: true }),

  resolveSyncConflict: (conflictId: string, resolution: 'local' | 'remote' | 'merged' | 'manual', mergedData?: Record<string, SyncJsonValue>) =>
    requestJson<SyncConflictResolutionResult>(`/sync/conflicts/${encodeURIComponent(conflictId)}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ resolution, ...(mergedData ? { mergedData } : {}) }),
    }),

  /** 列出当前工作区最近的后台任务，服务端负责按空间隔离。 */
  listTasks: () => requestJson<BackgroundTask[]>('/tasks'),

  cancelTask: (taskId: string) =>
    requestJson<BackgroundTask>(`/tasks/${encodeURIComponent(taskId)}`, { method: 'DELETE' }),

  retryTask: (taskId: string, workspaceId?: string, signal?: AbortSignal) =>
    requestJson<BackgroundTask>(`/tasks/${encodeURIComponent(taskId)}/retry`, {
      method: 'POST',
      body: JSON.stringify({}),
      ...(workspaceId ? { headers: { 'X-Workspace-Id': workspaceId } } : {}),
      ...(signal ? { signal } : {}),
    }),

  listHarnessRuns: () => requestJson<HarnessRun[]>('/harness/runs'),

  getHarnessRun: (runId: string) => requestJson<HarnessRunDetail>(`/harness/runs/${encodeURIComponent(runId)}`),

  streamHarnessRun: (runId: string, action: 'resume' | 'retry', onEvent: (event: ChatStreamEvent) => void, signal?: AbortSignal) =>
    streamEvents(`/harness/runs/${encodeURIComponent(runId)}/${action}`, {}, onEvent, signal),

  getSettings: () => requestJson<GlobalModelSettings>('/settings'),

  listStorageProviders: () => requestJson<StorageProviderConfig[]>('/storage/providers'),

  createStorageProvider: (payload: StorageProviderConfig) =>
    requestJson<StorageProviderConfig>('/storage/providers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateStorageProvider: (id: string, payload: StorageProviderConfig) =>
    requestJson<StorageProviderConfig>(`/storage/providers/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteStorageProvider: (id: string) =>
    requestJson<{ deleted: boolean }>(`/storage/providers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  setDefaultStorageProvider: (providerId: string) =>
    requestJson<StorageProviderConfig>('/storage/default', {
      method: 'PUT',
      body: JSON.stringify({ providerId }),
    }),

  getShouldShowOnboarding: (options?: { silent?: boolean }) =>
    requestJson<{ shouldShow: boolean }>('/onboarding/should-show', undefined, options),
  getOnboardingStatus: (options?: { silent?: boolean }) =>
    requestJson<OnboardingStatus>('/onboarding/status', undefined, options),
  saveOnboardingStatus: (body: { completed?: boolean; skipped?: boolean }, options?: { silent?: boolean }) =>
    requestJson<OnboardingStatus>('/onboarding/status', { method: 'PUT', body: JSON.stringify(body) }, options),
  getOnboardingEnvironment: (options?: { silent?: boolean }) =>
    requestJson<OnboardingEnvironmentSnapshot>('/onboarding/environment', undefined, options),

  getFestivalThemes: (options?: { silent?: boolean }) =>
    requestJson<import('../../../shared/festival-themes').FestivalThemeSettings>('/festival-themes', undefined, options),

  saveFestivalThemes: (payload: Partial<import('../../../shared/festival-themes').FestivalThemeSettings>, options?: { silent?: boolean }) =>
    requestJson<import('../../../shared/festival-themes').FestivalThemeSettings>('/festival-themes', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }, options),

  generateFestivalTheme: (payload: { prompt: string; refinement?: string; previousTheme?: import('../../../shared/festival-themes').FestivalThemeDefinition | null }) =>
    requestJson<import('../../../shared/festival-themes').FestivalThemeDefinition>('/festival-themes/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  checkStorageProvider: (id: string) =>
    requestJson<StorageProviderHealth>(`/storage/providers/${encodeURIComponent(id)}/health`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  createStorageMigration: (payload: CreateStorageMigrationRequest) =>
    requestJson<{ task?: BackgroundTask; objectCount: number }>('/storage/migrations', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  saveSettings: (settings: UpdateGlobalModelSettings) =>
    requestJson<GlobalModelSettings>('/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),

  listModels: async (params?: { baseUrl?: string; apiKey?: string }, options?: { silent?: boolean }) => {
    const data = await requestJson<RemoteModelInfo[] | { models: RemoteModelInfo[] }>(
      '/models/list',
      {
        method: 'POST',
        body: JSON.stringify(params ?? {}),
      },
      options,
    );
    return { models: Array.isArray(data) ? data : data.models ?? [] };
  },

  getModelConfiguration: () =>
    requestJson<ModelConfiguration>('/model-config'),

  saveModelConfiguration: (config: UpdateModelConfigurationRequest) =>
    requestJson<ModelConfiguration>('/model-config', {
      method: 'PUT',
      body: JSON.stringify(config),
    }),

  listProfileModels: (params: ListProfileModelsRequest, options?: { silent?: boolean }) =>
    requestJson<{ models: RemoteModelInfo[] }>('/model-config/models/list', {
      method: 'POST',
      body: JSON.stringify(params),
    }, options),

  testModelRoleEndpoint: (params: TestModelRoleEndpointRequest, options?: { silent?: boolean }) =>
    requestJson<ModelRoleEndpointTestResult>('/model-config/test', {
      method: 'POST',
      body: JSON.stringify(params),
    }, options),

  testGlobalModelEndpoint: (capability: RagModelEndpointCapability, config: object) =>
    requestJson<RagModelEndpointTestResult>('/models/test', {
      method: 'POST',
      body: JSON.stringify({ capability, config }),
    }),

  testKnowledgeBaseModelEndpoint: (knowledgeBaseId: string, capability: RagModelEndpointCapability, config: object) =>
    requestJson<RagModelEndpointTestResult>(`/knowledge-bases/${encodeURIComponent(knowledgeBaseId)}/model-config/test`, {
      method: 'POST',
      body: JSON.stringify({ capability, config }),
    }),

  listKnowledgeBases: () => requestJson<KnowledgeBase[]>('/knowledge-bases'),

  listKnowledgeBasePermissions: (knowledgeBaseId: string) =>
    requestJson<KnowledgeBasePermissionRecord[]>(`/knowledge-bases/${encodeURIComponent(knowledgeBaseId)}/permissions`),

  setKnowledgeBasePermission: (knowledgeBaseId: string, userId: string, permission: KnowledgeBasePermission) =>
    requestJson<KnowledgeBasePermissionRecord>(
      `/knowledge-bases/${encodeURIComponent(knowledgeBaseId)}/permissions/${encodeURIComponent(userId)}`,
      { method: 'PUT', body: JSON.stringify({ permission }) },
    ),

  saveCustomChatModels: (entries: CustomChatModelEntry[], options?: { silent?: boolean }) =>
    requestJson<{ entries: CustomChatModelEntry[] }>('/model-config/custom-chat-models', {
      method: 'PUT',
      body: JSON.stringify({ entries }),
    }, options),

  getAgentBehaviorSettings: (options?: { silent?: boolean }) =>
    requestJson<AgentBehaviorSettings>('/model-config/behavior', undefined, options),

  saveAgentBehaviorSettings: (next: Partial<AgentBehaviorSettings>, options?: { silent?: boolean }) =>
    requestJson<AgentBehaviorSettings>('/model-config/behavior', { method: 'PUT', body: JSON.stringify(next) }, options),

  clearKnowledgeBasePermission: (knowledgeBaseId: string, userId: string) =>
    requestJson<{ deleted: boolean }>(
      `/knowledge-bases/${encodeURIComponent(knowledgeBaseId)}/permissions/${encodeURIComponent(userId)}`,
      { method: 'DELETE' },
    ),

  listKnowledgeBaseShareLinks: (knowledgeBaseId: string) =>
    requestJson<KnowledgeBaseShareLinkRecord[]>(`/knowledge-bases/${encodeURIComponent(knowledgeBaseId)}/shares`),

  createKnowledgeBaseShareLink: (knowledgeBaseId: string, expiresInDays = 30) =>
    requestJson<{ link: KnowledgeBaseShareLinkRecord; token: string }>(`/knowledge-bases/${encodeURIComponent(knowledgeBaseId)}/shares`, {
      method: 'POST', body: JSON.stringify({ expiresInDays }),
    }),

  revokeKnowledgeBaseShareLink: (knowledgeBaseId: string, shareLinkId: string) =>
    requestJson<{ revoked: KnowledgeBaseShareLinkRecord }>(
      `/knowledge-bases/${encodeURIComponent(knowledgeBaseId)}/shares/${encodeURIComponent(shareLinkId)}`,
      { method: 'DELETE' },
    ),

  readSharedKnowledgeBase: (token: string) =>
    requestJson<SharedKnowledgeBaseInfo>(`/shared/knowledge-bases/${encodeURIComponent(token)}`),

  answerSharedKnowledgeQuestion: (token: string, question: string, signal?: AbortSignal) =>
    requestJson<SharedKnowledgeAnswer>(`/shared/knowledge-bases/${encodeURIComponent(token)}/query`, {
      method: 'POST', body: JSON.stringify({ question }), ...(signal ? { signal } : {}),
    }),

  createKnowledgeBase: (payload: CreateKnowledgeBaseRequest) =>
    requestJson<KnowledgeBase>('/knowledge-bases', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateKnowledgeBase: (id: string, payload: UpdateKnowledgeBaseRequest) =>
    requestJson<KnowledgeBase>(`/knowledge-bases/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteKnowledgeBase: (id: string) =>
    requestJson<{ deleted: boolean }>(`/knowledge-bases/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  exportKnowledgeBase: async (id: string, signal?: AbortSignal): Promise<Blob> => {
    const response = await fetch(`${API_BASE}/knowledge-bases/${encodeURIComponent(id)}/export`, {
      headers: await requestHeaders(),
      ...(signal ? { signal } : {}),
    });
    if (!response.ok) {
      if (response.status === 401) authenticationExpiredHandler?.();
      let message = `导出知识库失败（HTTP ${response.status}）`;
      try {
        const data = await response.json() as { error?: string; message?: string };
        message = data.error || data.message || message;
      } catch {
        // 非 JSON 错误响应沿用 HTTP 状态，保留导出接口错误上下文。
      }
      throw new Error(message);
    }
    return response.blob();
  },

  listDocuments: (kbId: string, input: { offset?: number; limit?: number; query?: string } & KnowledgeDocumentFilters = {}) => {
    const params = new URLSearchParams();
    if (input.offset !== undefined) params.set('offset', String(input.offset));
    if (input.limit !== undefined) params.set('limit', String(input.limit));
    if (input.query) params.set('q', input.query);
    if (input.category) params.set('category', input.category);
    if (input.folderPath) params.set('folder', input.folderPath);
    if (input.tag) params.set('tag', input.tag);
    const suffix = params.size > 0 ? `?${params.toString()}` : '';
    return requestJson<KnowledgeDocumentPage>(`/knowledge-bases/${encodeURIComponent(kbId)}/documents${suffix}`);
  },

  searchDocumentContent: (kbId: string, input: { query: string; offset?: number; limit?: number } & KnowledgeDocumentFilters) => {
    const params = new URLSearchParams({ q: input.query });
    if (input.offset !== undefined) params.set('offset', String(input.offset));
    if (input.limit !== undefined) params.set('limit', String(input.limit));
    if (input.category) params.set('category', input.category);
    if (input.folderPath) params.set('folder', input.folderPath);
    if (input.tag) params.set('tag', input.tag);
    return requestJson<DocumentContentSearchPage>(
      `/knowledge-bases/${encodeURIComponent(kbId)}/documents/content-search?${params.toString()}`,
    );
  },

  deleteDocuments: (kbId: string, ids: string[]) =>
    requestJson<{ deletedIds: string[]; failed: Array<{ documentId: string; message: string }> }>(
      `/knowledge-bases/${encodeURIComponent(kbId)}/documents/batch-delete`,
      { method: 'POST', body: JSON.stringify({ ids }) },
    ),

  uploadDocument: async (
    kbId: string,
    file: File,
    options?: { folderPath?: string; resolution?: { action: 'replace' | 'copy'; documentId?: string } },
  ): Promise<{ status: 'accepted'; task: BackgroundTask } | { status: 'conflict'; conflict: DuplicateDocumentConflict }> => {
    const contentType = getDocumentMimeType(file.name, file.type);
    if (!contentType) throw new Error(`暂不支持上传此文件类型：${file.name}`);
    let response: Response;
    try {
      response = await fetch(`${API_BASE}/knowledge-bases/${encodeURIComponent(kbId)}/documents/upload`, {
        method: 'POST',
        headers: {
          'Content-Type': contentType,
          'X-File-Name': encodeURIComponent(file.name),
          ...(options?.folderPath ? { 'X-Folder-Path': encodeURIComponent(options.folderPath) } : {}),
          ...(options?.resolution ? { 'X-Duplicate-Action': options.resolution.action } : {}),
          ...(options?.resolution?.documentId ? { 'X-Duplicate-Document-Id': options.resolution.documentId } : {}),
          ...await requestHeaders(),
        },
        body: file,
      });
    } catch (error) {
      const uploadErr = new Error(`上传文件失败：${file.name}`, { cause: error });
      reportApiError({
        method: 'POST',
        url: `${API_BASE}/knowledge-bases/${encodeURIComponent(kbId)}/documents/upload`,
        message: uploadErr.message,
        detail: error instanceof Error ? error.message : String(error),
        error: uploadErr,
      });
      markErrorAsReported(uploadErr);
      throw uploadErr;
    }
    if (!response.ok) {
      if (response.status === 401) authenticationExpiredHandler?.();
      let message = `上传文件失败 (${response.status})`;
      let rawDetail: string | undefined;
      try {
        const data = (await response.json()) as {
          code?: string;
          documentId?: string;
          documentTitle?: string;
          reason?: string;
          error?: string;
          message?: string;
        };
        if (response.status === 409
          && data.code === 'DUPLICATE_DOCUMENT'
          && typeof data.documentId === 'string'
          && typeof data.documentTitle === 'string'
          && (data.reason === 'same_name' || data.reason === 'same_content')) {
          return {
            status: 'conflict',
            conflict: {
              code: 'DUPLICATE_DOCUMENT',
              documentId: data.documentId,
              documentTitle: data.documentTitle,
              reason: data.reason,
              message: data.message ?? data.error ?? '发现重复资料',
            },
          };
        }
        message = data.error || data.message || message;
        rawDetail = JSON.stringify(data, null, 2);
      } catch {
        message = `上传文件失败 (${response.status})`;
      }
      const uploadErr = new Error(`${file.name}：${message}`);
      reportApiError({
        method: 'POST',
        url: `${API_BASE}/knowledge-bases/${encodeURIComponent(kbId)}/documents/upload`,
        statusCode: response.status,
        message: uploadErr.message,
        detail: rawDetail,
        error: uploadErr,
      });
      markErrorAsReported(uploadErr);
      throw uploadErr;
    }
    const result = (await response.json()) as BackgroundTask;
    return { status: 'accepted', task: result };
  },

  transcribeAudio: async (audio: Blob, fileName: string, signal?: AbortSignal): Promise<string> => {
    const contentType = getDocumentMimeType(fileName, audio.type);
    if (!contentType?.startsWith('audio/')) throw new Error('录音格式不受支持');
    let response: Response;
    try {
      response = await fetch(`${API_BASE}/audio/transcriptions`, {
        method: 'POST',
        headers: {
          'Content-Type': contentType,
          'X-File-Name': encodeURIComponent(fileName),
          ...await requestHeaders(),
        },
        body: audio,
        signal,
      });
    } catch (error) {
      throw new Error('发送录音转写请求失败', { cause: error });
    }
    if (!response.ok) {
      if (response.status === 401) authenticationExpiredHandler?.();
      let message = `语音转写失败（HTTP ${response.status}）`;
      try {
        const data = await response.json() as { error?: string; message?: string };
        message = data.error || data.message || message;
      } catch {
        // 服务返回非 JSON 错误时保留 HTTP 状态码。
      }
      throw new Error(message);
    }
    const result = await response.json() as { text?: string };
    if (typeof result.text !== 'string') throw new Error('语音转写服务未返回文本');
    return result.text;
  },

  synthesizeSpeech: async (text: string, signal?: AbortSignal): Promise<Blob> => {
    let response: Response;
    try {
      response = await fetch(`${API_BASE}/audio/speech`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...await requestHeaders() },
        body: JSON.stringify({ text }),
        signal,
      });
    } catch (error) {
      throw new Error('发送语音朗读请求失败', { cause: error });
    }
    if (!response.ok) {
      if (response.status === 401) authenticationExpiredHandler?.();
      let message = `语音朗读失败（HTTP ${response.status}）`;
      try {
        const data = await response.json() as { error?: string; message?: string };
        message = data.error || data.message || message;
      } catch {
        message = `语音朗读失败（HTTP ${response.status}）`;
      }
      throw new Error(message);
    }
    const audio = await response.blob();
    if (audio.size === 0 || audio.size > 32_000_000) throw new Error('语音朗读结果为空或超过 32 MB 限制');
    if (!audio.type.toLowerCase().startsWith('audio/')) throw new Error(`语音朗读服务返回了无效格式：${audio.type || '未知'}`);
    return audio;
  },

  getTask: (taskId: string, workspaceId?: string, signal?: AbortSignal) => requestJson<BackgroundTask>(`/tasks/${encodeURIComponent(taskId)}`, {
    ...(signal ? { signal } : {}),
    ...(workspaceId ? { headers: { 'X-Workspace-Id': workspaceId } } : {}),
  }),

  waitForTask: async (taskId: string, onProgress?: (task: BackgroundTask) => void, workspaceId?: string, signal?: AbortSignal): Promise<BackgroundTask> => {
    const maximumChecks = 240;
    for (let check = 0; check < maximumChecks; check += 1) {
      if (signal?.aborted) throw new DOMException('同步已取消', 'AbortError');
      const task = await api.getTask(taskId, workspaceId, signal);
      onProgress?.(task);
      if (task.status === 'succeeded') return task;
      if (task.status === 'failed') throw new Error(task.errorMessage || task.message || '后台任务执行失败');
      if (task.status === 'cancelled') throw new Error('后台任务已取消');
      await new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
          reject(new DOMException('同步已取消', 'AbortError'));
          return;
        }
        const timer = window.setTimeout(() => {
          signal?.removeEventListener('abort', handleAbort);
          resolve();
        }, 1500);
        const handleAbort = () => {
          window.clearTimeout(timer);
          reject(new DOMException('同步已取消', 'AbortError'));
        };
        signal?.addEventListener('abort', handleAbort, { once: true });
      });
    }
    throw new Error('任务仍在后台处理中，可稍后查看任务状态');
  },

  decideHarnessApproval: (runId: string, approvalId: string, decision: 'approved' | 'denied', rememberForThread = false) =>
    requestJson<{ resolved: boolean }>(
      `/harness/runs/${encodeURIComponent(runId)}/approvals/${encodeURIComponent(approvalId)}`,
      { method: 'POST', body: JSON.stringify({ decision, rememberForThread }) },
    ),

  ingestDocument: (kbId: string, payload: IngestDocumentRequest) =>
    requestJson<BackgroundTask>(
      `/knowledge-bases/${encodeURIComponent(kbId)}/documents`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  deleteDocument: (docId: string) =>
    requestJson<{ deleted: boolean }>(`/documents/${encodeURIComponent(docId)}`, {
      method: 'DELETE',
    }),

  /** 下载原始文件，鉴权和工作区头沿用普通 API 请求。 */
  downloadDocumentSource: async (docId: string, workspaceId?: string, signal?: AbortSignal): Promise<Blob> => {
    const response = await fetch(`${API_BASE}/documents/${encodeURIComponent(docId)}/source`, {
      headers: await requestHeaders(workspaceId),
      ...(signal ? { signal } : {}),
    });
    if (!response.ok) {
      if (response.status === 401) authenticationExpiredHandler?.();
      let message = `下载原始文件失败（HTTP ${response.status}）`;
      try {
        const data = await response.json() as { error?: string; message?: string };
        message = data.error || data.message || message;
      } catch {
        // 非 JSON 响应继续使用 HTTP 状态，避免掩盖服务端错误。
      }
      throw new Error(message);
    }
    return response.blob();
  },

  listDocumentChunks: (docId: string) =>
    requestJson<DocumentChunk[]>(`/documents/${encodeURIComponent(docId)}/chunks`),

  updateDocumentChunk: (docId: string, chunkId: string, payload: { content: string } | { enabled: boolean }) =>
    requestJson<DocumentChunk[] | DocumentChunk>(`/documents/${encodeURIComponent(docId)}/chunks/${encodeURIComponent(chunkId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  addDocumentQuestionAnswerChunk: (docId: string, payload: { question: string; answer: string }) =>
    requestJson<DocumentChunk[]>(`/documents/${encodeURIComponent(docId)}/chunks`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  readDocument: (docId: string) =>
    requestJson<DocumentReaderResult>(`/documents/${encodeURIComponent(docId)}/content`),

  listDocumentImages: async (docId: string): Promise<KnowledgeGalleryImage[]> => {
    const res = await requestJson<{ images: KnowledgeGalleryImage[] }>(
      `/documents/${encodeURIComponent(docId)}/images`,
    );
    return res.images ?? [];
  },

  getDocxPreviewHtml: (docId: string) =>
    requestJson<{ html: string }>(`/documents/${encodeURIComponent(docId)}/docx-preview`),

  getXlsxPreview: (docId: string) =>
    requestJson<{
      sheets: Array<{
        name: string;
        totalRows: number;
        totalCols: number;
        truncated: boolean;
        rows: string[][];
        merges: Array<{ row: number; col: number; rowSpan: number; colSpan: number }>;
      }>;
    }>(`/documents/${encodeURIComponent(docId)}/xlsx-preview`),

  getPptxPreview: (docId: string) =>
    requestJson<{
      slides: Array<{
        slideNumber: number;
        title: string;
        paragraphs: Array<{ text: string; level: number }>;
        tables: string[][][];
        notes: string;
        images: Array<{ mimeType: string; dataUrl: string }>;
      }>;
    }>(`/documents/${encodeURIComponent(docId)}/pptx-preview`),

  retryDocument: (docId: string) =>
    requestJson<BackgroundTask>(`/documents/${encodeURIComponent(docId)}/retry`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  refreshUrlDocument: (docId: string) =>
    requestJson<BackgroundTask>(`/documents/${encodeURIComponent(docId)}/refresh`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  updateDocumentOrganization: (docId: string, payload: UpdateDocumentOrganizationRequest) =>
    requestJson<KnowledgeDocumentPage['items'][number]>(`/documents/${encodeURIComponent(docId)}/organization`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  moveDocument: (docId: string, targetKnowledgeBaseId: string) =>
    requestJson<{ document: KnowledgeDocumentPage['items'][number]; reindexTask?: BackgroundTask; reindexWarning?: string }>(`/documents/${encodeURIComponent(docId)}/move`, {
      method: 'POST',
      body: JSON.stringify({ targetKnowledgeBaseId }),
    }),

  moveDocuments: (kbId: string, ids: string[], targetKnowledgeBaseId: string) =>
    requestJson<{ movedIds: string[]; failed: Array<{ documentId: string; message: string }>; reindexTask?: BackgroundTask; reindexWarning?: string }>(
      `/knowledge-bases/${encodeURIComponent(kbId)}/documents/batch-move`,
      { method: 'POST', body: JSON.stringify({ ids, targetKnowledgeBaseId }) },
    ),

  listKnowledgeBaseGallery: (kbId: string, options?: { offset?: number; limit?: number }) => {
    const params = new URLSearchParams();
    if (options?.offset !== undefined) params.set('offset', String(options.offset));
    if (options?.limit !== undefined) params.set('limit', String(options.limit));
    const query = params.toString();
    return requestJson<KnowledgeGalleryPage>(
      `/knowledge-bases/${encodeURIComponent(kbId)}/gallery${query ? `?${query}` : ''}`,
    );
  },

  downloadGalleryImage: async (
    image: Pick<KnowledgeGalleryImage, 'id' | 'kind' | 'documentId'>,
    signal?: AbortSignal,
  ): Promise<Blob> => {
    const endpoint =
      image.kind === 'extracted'
        ? `${API_BASE}/gallery-images/${encodeURIComponent(image.id)}/source`
        : `${API_BASE}/documents/${encodeURIComponent(image.documentId)}/source`;
    const response = await fetch(endpoint, {
      headers: await requestHeaders(),
      ...(signal ? { signal } : {}),
    });
    if (!response.ok) {
      if (response.status === 401) authenticationExpiredHandler?.();
      throw new Error(`加载画廊图片失败（HTTP ${response.status}）`);
    }
    return response.blob();
  },

  getKnowledgeBaseMindMap: async (kbId: string): Promise<KnowledgeMindMapRecord | null> => {
    const res = await requestJson<{ mindMap: KnowledgeMindMapRecord | null }>(
      `/knowledge-bases/${encodeURIComponent(kbId)}/mindmap`,
    );
    return res.mindMap ?? null;
  },

  generateKnowledgeBaseMindMap: async (
    kbId: string,
    options?: {
      onProgress?: (progress: MindMapGenerationProgress) => void;
      signal?: AbortSignal;
    },
  ): Promise<KnowledgeMindMapRecord> =>
    streamMindMapRequest<KnowledgeMindMapRecord>(
      `/knowledge-bases/${encodeURIComponent(kbId)}/mindmap/generate`,
      options?.onProgress,
      options?.signal,
    ),

  listDocumentMindMapStatuses: (kbId: string) =>
    requestJson<DocumentMindMapStatusSummary[]>(
      `/knowledge-bases/${encodeURIComponent(kbId)}/document-mindmaps`,
    ),

  getDocumentMindMap: async (documentId: string): Promise<DocumentMindMapRecord | null> => {
    const res = await requestJson<{ mindMap: DocumentMindMapRecord | null }>(
      `/documents/${encodeURIComponent(documentId)}/mindmap`,
    );
    return res.mindMap ?? null;
  },

  generateDocumentMindMap: async (
    documentId: string,
    options?: {
      onProgress?: (progress: MindMapGenerationProgress) => void;
      signal?: AbortSignal;
    },
  ): Promise<DocumentMindMapRecord> =>
    streamMindMapRequest<DocumentMindMapRecord>(
      `/documents/${encodeURIComponent(documentId)}/mindmap/generate`,
      options?.onProgress,
      options?.signal,
    ),

  reindexKnowledgeBase: (kbId: string, options?: { mode?: 'full' | 'embed-missing'; documentIds?: string[] }) =>
    requestJson<BackgroundTask>(`/knowledge-bases/${encodeURIComponent(kbId)}/reindex`, {
      method: 'POST',
      body: JSON.stringify(options ?? {}),
    }),

  retrieveKnowledgeBase: (kbId: string, payload: RetrieveRequest) =>
    requestJson<RetrieveResponse>(
      `/knowledge-bases/${encodeURIComponent(kbId)}/retrieve`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  listThreads: () => requestJson<ChatThreadSummary[]>('/threads'),

  listThreadPage: (input: { offset?: number; limit?: number; query?: string; signal?: AbortSignal } = {}) => {
    const params = new URLSearchParams();
    if (input.offset !== undefined) params.set('offset', String(input.offset));
    if (input.limit !== undefined) params.set('limit', String(input.limit));
    if (input.query) params.set('q', input.query);
    const suffix = params.size > 0 ? `?${params.toString()}` : '';
    return requestJson<ChatThreadSummaryPage>(`/threads/page${suffix}`, {
      ...(input.signal ? { signal: input.signal } : {}),
    });
  },

  getThread: (threadId: string) =>
    requestJson<ChatThreadDetail>(`/threads/${encodeURIComponent(threadId)}`),

  deleteThread: (threadId: string) =>
    requestJson<{ deleted: boolean }>(`/threads/${encodeURIComponent(threadId)}`, {
      method: 'DELETE',
    }),

  listNotes: () => requestJson<NoteItem[]>('/notes'),

  listNotePage: (input: { offset?: number; limit?: number; query?: string } = {}) => {
    const params = new URLSearchParams();
    if (input.offset !== undefined) params.set('offset', String(input.offset));
    if (input.limit !== undefined) params.set('limit', String(input.limit));
    if (input.query) params.set('q', input.query);
    const suffix = params.size > 0 ? `?${params.toString()}` : '';
    return requestJson<NoteSummaryPage>(`/notes/page${suffix}`);
  },

  getNote: (id: string) => requestJson<NoteItem>(`/notes/${encodeURIComponent(id)}`),

  createNote: (payload: CreateNoteRequest) =>
    requestJson<NoteItem>('/notes', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateNote: (id: string, payload: UpdateNoteRequest) =>
    requestJson<NoteItem>(`/notes/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteNote: (id: string) =>
    requestJson<{ deleted: boolean }>(`/notes/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  downloadWorkspaceBackupBlob: async (): Promise<{ blob: Blob; filename: string }> => {
    const response = await fetch(`${API_BASE}/workspace-backup/download`, {
      method: 'GET',
      headers: await requestHeaders(),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error((data as { error?: string }).error || '生成备份包失败');
    }
    const blob = await response.blob();
    const cd = response.headers.get('Content-Disposition') || '';
    const starMatch = cd.match(/filename\*=UTF-8''([^;]+)/i);
    const fallbackMatch = cd.match(/filename="([^"]+)"/i);
    const filename = starMatch ? decodeURIComponent(starMatch[1]!) : (fallbackMatch ? fallbackMatch[1]! : 'Knowria-backup.zip');
    return { blob, filename };
  },

  inspectLocalBackupFile: async (file: File): Promise<import('../../../shared/workspace-backup').BackupRestorePreview> => {
    const response = await fetch(`${API_BASE}/workspace-backup/inspect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/zip', ...await requestHeaders() },
      body: file,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error((data as { error?: string }).error || '读取备份文件失败');
    return data as import('../../../shared/workspace-backup').BackupRestorePreview;
  },

  restoreLocalBackupFile: async (file: File, mode: import('../../../shared/workspace-backup').RestoreMode): Promise<import('../../../shared/workspace-backup').RestoreSummary> => {
    const response = await fetch(`${API_BASE}/workspace-backup/restore?mode=${encodeURIComponent(mode)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/zip', ...await requestHeaders() },
      body: file,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error((data as { error?: string }).error || '恢复备份失败');
    return data as import('../../../shared/workspace-backup').RestoreSummary;
  },

  backupWorkspaceToCloud: (providerId: string) =>
    requestJson<{ key: string; sizeBytes: number }>('/workspace-backup/to-cloud', {
      method: 'POST',
      body: JSON.stringify({ providerId }),
    }),

  listCloudBackups: (providerId: string, options?: { silent?: boolean }) =>
    requestJson<{ files: import('../../../shared/workspace-backup').CloudBackupFile[] }>(`/workspace-backup/cloud-list?providerId=${encodeURIComponent(providerId)}`, undefined, options),

  inspectCloudBackup: (providerId: string, key: string) =>
    requestJson<{ ok: boolean; manifest: import('../../../shared/workspace-backup').BackupManifest }>('/workspace-backup/inspect-cloud', {
      method: 'POST',
      body: JSON.stringify({ providerId, key }),
    }),

  restoreCloudBackup: (providerId: string, key: string, mode: import('../../../shared/workspace-backup').RestoreMode) =>
    requestJson<import('../../../shared/workspace-backup').RestoreSummary>('/workspace-backup/restore-from-cloud', {
      method: 'POST',
      body: JSON.stringify({ providerId, key, mode }),
    }),

  listRecentPluginFiles: (limit = 40) =>
    requestJson<{ items: import('../../../shared/contracts').ChatMessageArtifact[] }>(`/plugin-files?limit=${limit}`),

  uploadPluginFile: async (file: File): Promise<import('../../../shared/contracts').ChatMessageArtifact> => {
    const params = new URLSearchParams({ filename: file.name, mimeType: file.type || 'application/octet-stream' });
    return requestJson<import('../../../shared/contracts').ChatMessageArtifact>(`/plugin-files?${params.toString()}`, {
      method: 'POST',
      body: file,
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
    });
  },

  downloadPluginFile: async (fileId: string): Promise<Blob> => {
    const response = await fetch(`${API_BASE}/plugin-files/${encodeURIComponent(fileId)}/download`, {
      headers: await requestHeaders(),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error((data as { error?: string }).error || '下载文件失败');
    }
    return response.blob();
  },

  fetchPluginFileRawBlobUrl: async (fileId: string): Promise<string> => {
    const response = await fetch(`${API_BASE}/plugin-files/${encodeURIComponent(fileId)}/raw`, {
      headers: await requestHeaders(),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error((data as { error?: string }).error || '加载文件失败');
    }
    return URL.createObjectURL(await response.blob());
  },

  getOfficeRenderPreview: (fileId: string) =>
    requestJson<{ available: boolean; pageCount: number; engine?: string; sourceKind?: string; reason?: string }>(
      `/plugin-files/${encodeURIComponent(fileId)}/office-preview`,
      undefined,
      { silent: true },
    ),

  getOfficePageText: (fileId: string, pageNum: number) =>
    requestJson<{ page: number; text: string }>(`/plugin-files/${encodeURIComponent(fileId)}/office-preview/page-text?n=${pageNum}`),

  fetchOfficeRenderedPageBlobUrl: async (fileId: string, pageNum: number): Promise<string> => {
    const response = await fetch(`${API_BASE}/plugin-files/${encodeURIComponent(fileId)}/office-preview/page?n=${pageNum}`, {
      headers: await requestHeaders(),
    });
    if (!response.ok) throw new Error('页面图片加载失败');
    return URL.createObjectURL(await response.blob());
  },

  getPluginFilePreview: (fileId: string) =>
    requestJson<{
      kind: 'docx' | 'xlsx' | 'pptx' | 'pdf' | 'text' | 'binary';
      html?: string;
      text?: string;
      sheets?: Array<{ name: string; totalRows: number; totalCols: number; rows: string[][]; merges?: Array<{ row: number; col: number; rowSpan: number; colSpan: number }> }>;
      slides?: Array<{ slideNumber: number; title: string; paragraphs: Array<{ text: string; level: number }>; tables: string[][][]; notes?: string; images?: Array<{ mimeType: string; dataUrl: string }> }>;
    }>(`/plugin-files/${encodeURIComponent(fileId)}/preview`),

  savePluginFileToKb: (fileId: string, knowledgeBaseId: string, targetDocumentId?: string) =>
    requestJson<{ taskId: string; status: string; documentId?: string }>(`/plugin-files/${encodeURIComponent(fileId)}/save-to-kb`, {
      method: 'POST',
      body: JSON.stringify({ knowledgeBaseId, ...(targetDocumentId ? { targetDocumentId } : {}) }),
    }),

  markPluginFileSaved: (fileId: string, documentId: string) =>
    requestJson<{ artifact: import('../../../shared/contracts').ChatMessageArtifact }>(`/plugin-files/${encodeURIComponent(fileId)}/mark-saved`, {
      method: 'POST',
      body: JSON.stringify({ documentId }),
    }),

  listPlugins: (options?: { silent?: boolean }) =>
    requestJson<{
      settings: { disabledPluginIds: string[]; sandboxTimeoutSeconds: number };
      runtime: { jsAvailable: boolean; pythonAvailable: boolean; pythonVersion?: string; osSandboxAvailable: boolean; osSandboxKind?: string };
      plugins: Array<{
        id: string; name: string; tagline: string; description: string; icon: string; version: string; enabled: boolean;
        tools: Array<{ name: string; description: string; permission: 'read' | 'write' }>;
      }>;
    }>('/plugins', undefined, options),

  savePluginSettings: (settings: { disabledPluginIds?: string[]; sandboxTimeoutSeconds?: number }) =>
    requestJson<{
      settings: { disabledPluginIds: string[]; sandboxTimeoutSeconds: number };
      runtime: { jsAvailable: boolean; pythonAvailable: boolean; pythonVersion?: string; osSandboxAvailable: boolean; osSandboxKind?: string };
      plugins: Array<{
        id: string; name: string; tagline: string; description: string; icon: string; version: string; enabled: boolean;
        tools: Array<{ name: string; description: string; permission: 'read' | 'write' }>;
      }>;
    }>('/plugins/settings', { method: 'PUT', body: JSON.stringify(settings) }),

  saveDocumentAsNote: (documentId: string) =>
    requestJson<NoteItem>(`/documents/${encodeURIComponent(documentId)}/save-as-note`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  ingestNote: (noteId: string, knowledgeBaseId: string) =>
    requestJson<BackgroundTask>(`/notes/${encodeURIComponent(noteId)}/ingest`, {
      method: 'POST',
      body: JSON.stringify({ knowledgeBaseId }),
    }),

  streamNoteAiAssist: async (
    payload: {
      action: 'polish' | 'expand' | 'summarize' | 'bullets' | 'continue' | 'outline' | 'translate' | 'custom';
      noteTitle: string;
      noteContent: string;
      selectedText?: string;
      customPrompt?: string;
      knowledgeBaseId?: string;
    },
    options?: {
      onDelta?: (text: string) => void;
      onSources?: (sources: Array<{ documentId: string; documentTitle: string; chunkIndex: number }>) => void;
      signal?: AbortSignal;
    },
  ): Promise<{ content: string; sources: Array<{ documentId: string; documentTitle: string; chunkIndex: number }> }> => {
    const response = await fetch(`${API_BASE}/notes/ai-assist`, {
      method: 'POST',
      headers: {
        ...(await requestHeaders()),
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify(payload),
      ...(options?.signal ? { signal: options.signal } : {}),
    });
    if (!response.ok) {
      if (response.status === 401) authenticationExpiredHandler?.();
      let message = `AI 写作助手调用失败（HTTP ${response.status}）`;
      try {
        const data = (await response.json()) as { error?: string; message?: string };
        message = data.error || data.message || message;
      } catch {
        // 保留 HTTP 状态错误
      }
      throw new Error(message);
    }
    const reader = response.body?.getReader();
    if (!reader) throw new Error('浏览器不支持流式响应');
    const decoder = new TextDecoder();
    let buffer = '';
    let content = '';
    let sources: Array<{ documentId: string; documentTitle: string; chunkIndex: number }> = [];
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split('\n\n');
      buffer = frames.pop() ?? '';
      for (const frame of frames) {
        const line = frame.split('\n').find((item) => item.startsWith('data:'));
        if (!line) continue;
        const jsonText = line.slice(5).trim();
        if (!jsonText) continue;
        const event = JSON.parse(jsonText) as
          | { type: 'sources'; sources: Array<{ documentId: string; documentTitle: string; chunkIndex: number }> }
          | { type: 'delta'; text: string }
          | { type: 'done'; content: string; sources?: Array<{ documentId: string; documentTitle: string; chunkIndex: number }> }
          | { type: 'error'; message: string };
        if (event.type === 'sources') {
          sources = event.sources ?? [];
          options?.onSources?.(sources);
        } else if (event.type === 'delta') {
          content += event.text;
          options?.onDelta?.(event.text);
        } else if (event.type === 'done') {
          content = event.content ?? content;
          if (event.sources) sources = event.sources;
        } else if (event.type === 'error') {
          throw new Error(event.message || 'AI 写作助手生成失败');
        }
      }
    }
    return { content, sources };
  },

  listMcpServers: () => requestJson<McpServerRecord[]>('/integrations/mcp-servers'),

  createMcpServer: (payload: CreateMcpServerRequest) =>
    requestJson<McpServerRecord>('/integrations/mcp-servers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateMcpServer: (id: string, payload: UpdateMcpServerRequest) =>
    requestJson<McpServerRecord>(`/integrations/mcp-servers/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteMcpServer: (id: string) =>
    requestJson<{ deleted: boolean }>(`/integrations/mcp-servers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  testMcpServer: (id: string) =>
    requestJson<McpServerTestResult>(`/integrations/mcp-servers/${encodeURIComponent(id)}/test`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  startMcpServerOAuth: (id: string, redirectOrigin?: string) =>
    requestJson<McpOAuthStartResult>(`/integrations/mcp-servers/${encodeURIComponent(id)}/oauth/start`, {
      method: 'POST',
      body: JSON.stringify(redirectOrigin ? { redirectOrigin } : {}),
    }),

  disconnectMcpServerOAuth: (id: string) =>
    requestJson<McpServerRecord>(`/integrations/mcp-servers/${encodeURIComponent(id)}/oauth/disconnect`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  listApiKeys: () => requestJson<ApiKeyRecord[]>('/integrations/api-keys'),

  createApiKey: (payload: CreateApiKeyRequest) =>
    requestJson<CreatedApiKeyResult>('/integrations/api-keys', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  revokeApiKey: (id: string) =>
    requestJson<{ revoked: boolean }>(`/integrations/api-keys/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  listIconAssets: () => requestJson<IconAssetRecord[]>('/icon-assets'),

  createIconAsset: (payload: CreateIconAssetRequest) =>
    requestJson<IconAssetRecord>('/icon-assets', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateIconAsset: (id: string, payload: UpdateIconAssetRequest) =>
    requestJson<IconAssetRecord>(`/icon-assets/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteIconAsset: (id: string) =>
    requestJson<{ deleted: boolean }>(`/icon-assets/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  resetIconSlot: (slotKey: string) =>
    requestJson<{ reset: boolean; slotKey: string }>(`/icon-assets/slots/${encodeURIComponent(slotKey)}`, {
      method: 'DELETE',
    }),

  generateIconSvg: (payload: GenerateIconSvgRequest, signal?: AbortSignal) =>
    requestJson<GenerateIconSvgResponse>('/icon-assets/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
      ...(signal ? { signal } : {}),
    }),

  getActiveChatStreams: (options?: { silent?: boolean }) =>
    requestJson<{ runningThreadIds: string[] }>('/chat/streams/active', undefined, options),
  stopThreadChatStream: (threadId: string) =>
    requestJson<{ stopped: boolean }>('/chat/streams/stop', { method: 'POST', body: JSON.stringify({ threadId }) }),

  async streamChat(
    payload: ChatStreamRequest,
    onEvent: (event: ChatStreamEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    return streamEvents('/chat/stream', payload, onEvent, signal);
  },

  async attachChatStream(
    threadId: string,
    fromIndex: number,
    onEvent: (event: ChatStreamEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    return streamEvents('/chat/streams/attach', { threadId, fromIndex }, onEvent, signal);
  },

  // ── 个人长期记忆 ──
  getUserMemory: (options?: { silent?: boolean }) =>
    requestJson<UserMemoryStore>('/memory', undefined, options),

  updateUserMemorySettings: (
    payload: { enabled?: boolean; autoExtract?: boolean },
    options?: { silent?: boolean },
  ) =>
    requestJson<UserMemoryStore>('/memory/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }, options),

  addUserMemoryItem: (payload: { category: UserMemoryCategory; content: string }) =>
    requestJson<{ store: UserMemoryStore; item: UserMemoryItem }>('/memory/items', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateUserMemoryItem: (
    id: string,
    payload: { content?: string; category?: UserMemoryCategory; enabled?: boolean },
  ) =>
    requestJson<{ store: UserMemoryStore; item: UserMemoryItem }>(`/memory/items/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteUserMemoryItem: (id: string) =>
    requestJson<{ store: UserMemoryStore; deleted: boolean }>(`/memory/items/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  clearUserMemoryItems: (source?: 'auto' | 'manual') =>
    requestJson<UserMemoryStore>(source ? `/memory/items?source=${encodeURIComponent(source)}` : '/memory/items', {
      method: 'DELETE',
    }),

  // ── 本地目录自动监听同步 ──
  listFolderWatches: (knowledgeBaseId?: string, options?: { silent?: boolean }) =>
    requestJson<FolderWatchBinding[]>(
      knowledgeBaseId
        ? `/knowledge-bases/${encodeURIComponent(knowledgeBaseId)}/folder-watches`
        : '/folder-watches',
      undefined,
      options,
    ),

  createFolderWatch: (
    knowledgeBaseId: string,
    payload: { folderPath: string; recursive?: boolean; syncDeletes?: boolean },
  ) =>
    requestJson<FolderWatchBinding>(`/knowledge-bases/${encodeURIComponent(knowledgeBaseId)}/folder-watches`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateFolderWatch: (
    id: string,
    payload: { enabled?: boolean; recursive?: boolean; syncDeletes?: boolean },
  ) =>
    requestJson<FolderWatchBinding>(`/folder-watches/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  syncFolderWatchNow: (id: string) =>
    requestJson<FolderWatchSyncSummary>(`/folder-watches/${encodeURIComponent(id)}/sync`, {
      method: 'POST',
    }),

  deleteFolderWatch: (id: string) =>
    requestJson<{ deleted: boolean }>(`/folder-watches/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // ── 受控本地目录授权 ──
  listLocalDirectories: (options?: { silent?: boolean }) =>
    requestJson<AuthorizedLocalDirectory[]>('/local-directories', undefined, options),

  createLocalDirectory: (payload: { folderPath: string; label?: string; accessMode?: LocalDirectoryAccessMode }) =>
    requestJson<AuthorizedLocalDirectory>('/local-directories', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateLocalDirectory: (
    id: string,
    payload: { label?: string; accessMode?: LocalDirectoryAccessMode; enabled?: boolean },
  ) =>
    requestJson<AuthorizedLocalDirectory>(`/local-directories/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteLocalDirectory: (id: string) =>
    requestJson<{ deleted: boolean }>(`/local-directories/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // ── 后台自动化规则与运行记录 ──
  listAutomations: (spaceId?: string, options?: { silent?: boolean }) =>
    requestJson<AutomationRule[]>(
      spaceId ? `/automations?spaceId=${encodeURIComponent(spaceId)}` : '/automations',
      undefined,
      options,
    ),

  createAutomation: (payload: {
    name: string;
    description?: string;
    prompt: string;
    triggerType: AutomationTriggerType;
    schedule?: AutomationScheduleConfig;
    folderWatchId?: string;
    spaceId?: string;
    knowledgeBaseIds?: string[];
    deliveryTarget?: AutomationDeliveryTarget;
    localDirectoryId?: string;
    localFilePattern?: string;
    enabled?: boolean;
  }) =>
    requestJson<AutomationRule>('/automations', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateAutomation: (id: string, payload: Record<string, unknown>) =>
    requestJson<AutomationRule>(`/automations/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteAutomation: (id: string) =>
    requestJson<{ deleted: boolean }>(`/automations/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  runAutomationNow: (id: string) =>
    requestJson<AutomationRunRecord>(`/automations/${encodeURIComponent(id)}/run`, {
      method: 'POST',
    }),

  listAutomationRuns: (options?: { automationId?: string; limit?: number; silent?: boolean }) => {
    const params = new URLSearchParams();
    if (options?.automationId) params.set('automationId', options.automationId);
    if (options?.limit) params.set('limit', String(options.limit));
    const suffix = params.size > 0 ? `?${params.toString()}` : '';
    return requestJson<AutomationRunRecord[]>(`/automations/runs${suffix}`, undefined, options);
  },

  // ── 个人场景空间（Spaces）与场景模板 ──
  listSpaceTemplates: (options?: { silent?: boolean }) =>
    requestJson<SpacePlaybookTemplate[]>('/spaces/templates', undefined, options),

  listSpaces: (options?: { silent?: boolean }) =>
    requestJson<SpaceRecord[]>('/spaces', undefined, options),

  createSpace: (payload: {
    name: string;
    description?: string;
    tone?: SpaceAccentTone;
    instructions?: string;
    knowledgeBaseIds?: string[];
    folderWatchIds?: string[];
    authorizedDirectoryIds?: string[];
    mcpServerIds?: string[];
    pinnedNoteIds?: string[];
    defaultModel?: string;
    defaultTaskMode?: 'answer' | 'research' | 'summary';
  }) =>
    requestJson<SpaceRecord>('/spaces', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createSpaceFromTemplate: (payload: {
    templateId: string;
    customName?: string;
    knowledgeBaseIds?: string[];
    createSuggestedAutomation?: boolean;
  }) =>
    requestJson<{ space: SpaceRecord; automationCreated: boolean }>('/spaces/from-template', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  importSpaceTemplate: (payload: {
    name: string;
    description?: string;
    tone?: SpaceAccentTone;
    instructions?: string;
    defaultTaskMode?: 'answer' | 'research' | 'summary';
  }) =>
    requestJson<SpaceRecord>('/spaces/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateSpace: (id: string, payload: Record<string, unknown>) =>
    requestJson<SpaceRecord>(`/spaces/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteSpace: (id: string) =>
    requestJson<{ deleted: boolean }>(`/spaces/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // ── 待人工确认的 Harness 审批 ──
  listPendingApprovals: (options?: { silent?: boolean }) =>
    requestJson<PendingApprovalSummary[]>('/harness/approvals/pending', undefined, options),
};
