import type { IncomingMessage, ServerResponse } from 'node:http';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { isSupportedDocumentMimeType, MAX_DOCUMENT_UPLOAD_BYTES } from '../../shared/document-types.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { KnowledgeBaseRagConfig } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { BackgroundTask, SyncObjectUploadResult, SyncObjectUploadSessionState } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { getWorkspaceSyncConflictForContext, listWorkspaceSyncConflicts, readTrustedWorkspaceSyncBatch, resolveWorkspaceSyncConflict, submitWorkspaceSyncChanges } from '../application/sync-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { AccessControlError, assertKnowledgeBaseAccess, authorizeWorkspaceAction } from '../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { RequestContext } from '../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { documentRepository, knowledgeBaseRepository, storageObjectRepository, userRepository, workspaceRepository } from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { processStorageCleanupTasks } from '../storage/service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { HttpInputError, objectBody, readBody, sendJson, stringValue } from '../http.ts';
import type { SyncChange, SyncConflict, SyncEntityType, SyncJsonValue } from '../sync/types.ts';
import { createKnowledgeBasePermissionEntityId } from '../sync/knowledge-base-permission.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { SyncApplicationError } from '../sync/errors.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { acknowledgeCurrentSyncCursor, listCurrentSyncDevices, requireTrustedSyncDevice, revokeCurrentSyncDevice, trustCurrentSyncDevice } from '../application/sync-device-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { enqueueSynchronizedDocumentImport, readTask } from '../application/task-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { appendResumableUploadChunk, checksumStagedUpload, createResumableUpload, deleteResumableUpload, deleteStagedUpload, getResumableUpload, markResumableUploadProcessing, MAX_RESUMABLE_UPLOAD_CHUNK_BYTES, stageUploadedFile, UploadStagingConflictError, UploadStagingInputError } from '../application/upload-staging-service.ts';

function readBoundedInteger(value: string | null, fallback: number, minimum: number, maximum: number, label: string): number {
  if (value === null) return fallback;
  if (!/^(0|[1-9]\d*)$/u.test(value)) throw new HttpInputError(`${label}必须是十进制整数`, 400);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) throw new HttpInputError(`${label}必须在 ${minimum} 到 ${maximum} 之间`, 400);
  return parsed;
}

const SYNC_ENTITY_TYPES = new Set<SyncEntityType>(['workspace', 'workspace-member', 'knowledge-base', 'knowledge-base-permission', 'document', 'note', 'thread', 'message']);
const MAX_SYNC_SUBMISSION_BYTES = 8 * 1024 * 1024;
const MAX_SYNC_MANUAL_CHUNKS = 1_000;
const MAX_SYNC_MANUAL_CHUNK_BYTES = 4 * 1024 * 1024;
const MAX_SYNC_CHUNK_STATES = 250_000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const activeSyncUploadCompletions = new Set<string>();
const SECRET_FIELD_NAMES = new Set(['apikey', 'secret', 'token', 'accesstoken', 'idtoken', 'bearertoken', 'authorization', 'privatekey', 'credentials', 'secretaccesskey', 'accesskeyid', 'password', 'clientsecret', 'refreshtoken']);

function respondSyncUploadError(response: ServerResponse, error: unknown, fallback: string): void {
  if (response.headersSent || response.destroyed) return;
  const statusCode = error instanceof HttpInputError || error instanceof AccessControlError || error instanceof SyncApplicationError
    ? error.statusCode
    : error instanceof UploadStagingConflictError ? 409
      : error instanceof UploadStagingInputError ? error.statusCode : 500;
  sendJson(response, statusCode, { error: error instanceof Error ? error.message : fallback });
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateSyncData(value: unknown): Record<string, SyncJsonValue> {
  if (!isPlainRecord(value)) throw new HttpInputError('同步变更 data 必须是 JSON 对象', 400);
  const pending: Array<{ value: unknown; depth: number }> = [{ value, depth: 0 }];
  let visited = 0;
  while (pending.length > 0) {
    const current = pending.pop()!;
    if (current.depth > 32 || ++visited > 50_000) throw new HttpInputError('同步数据层级或字段数量超过限制', 400);
    if (Array.isArray(current.value)) {
      for (const item of current.value) pending.push({ value: item, depth: current.depth + 1 });
      continue;
    }
    if (isPlainRecord(current.value)) {
      for (const [key, child] of Object.entries(current.value)) {
        if (!key.trim() || key.length > 500 || key === '__proto__') throw new HttpInputError('同步数据包含无效字段名', 400);
        if (SECRET_FIELD_NAMES.has(key.replace(/[-_]/gu, '').toLowerCase()) && child !== '' && child !== null) {
          throw new HttpInputError(`同步数据不能包含凭据字段：${key}`, 400);
        }
        pending.push({ value: child, depth: current.depth + 1 });
      }
      continue;
    }
    if (current.value !== null && typeof current.value !== 'string' && typeof current.value !== 'number' && typeof current.value !== 'boolean') {
      throw new HttpInputError('同步数据包含不支持的 JSON 值', 400);
    }
    if (typeof current.value === 'number' && !Number.isFinite(current.value)) throw new HttpInputError('同步数据包含无效数字', 400);
  }
  return value as Record<string, SyncJsonValue>;
}

function parseSyncChange(value: unknown, expectedWorkspaceId: string): SyncChange {
  if (!isPlainRecord(value)) throw new HttpInputError('同步变更必须是 JSON 对象', 400);
  const revision = isPlainRecord(value.revision) ? value.revision : undefined;
  if (typeof value.changeId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value.changeId)) throw new HttpInputError('同步变更 ID 无效', 400);
  if (value.workspaceId !== expectedWorkspaceId) throw new HttpInputError('同步变更工作区与当前请求不匹配', 400);
  if (typeof value.entityType !== 'string' || !SYNC_ENTITY_TYPES.has(value.entityType as SyncEntityType)) throw new HttpInputError('同步实体类型无效', 400);
  if (typeof value.entityId !== 'string' || !value.entityId.trim() || value.entityId.length > 200 || /[\u0000-\u001f\u007f]/u.test(value.entityId)) throw new HttpInputError('同步实体 ID 无效', 400);
  if (value.operation !== 'upsert' && value.operation !== 'delete') throw new HttpInputError('同步操作类型无效', 400);
  if (!Number.isSafeInteger(value.baseRevision) || (value.baseRevision as number) < 0) throw new HttpInputError('同步基线修订号无效', 400);
  if (!revision || !Number.isSafeInteger(revision.revision) || revision.revision !== (value.baseRevision as number) + 1) throw new HttpInputError('同步修订号必须比基线修订号大一', 400);
  if (typeof revision.deviceId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(revision.deviceId)) throw new HttpInputError('同步设备 ID 无效', 400);
  if (typeof revision.updatedAt !== 'string' || Number.isNaN(Date.parse(revision.updatedAt))) throw new HttpInputError('同步更新时间无效', 400);
  if (value.operation === 'delete' && value.data !== undefined) throw new HttpInputError('删除变更不能包含实体数据', 400);
  if (value.operation === 'upsert' && value.data === undefined) throw new HttpInputError('更新变更必须包含实体数据', 400);
  const change: SyncChange = {
    changeId: value.changeId,
    workspaceId: expectedWorkspaceId,
    entityType: value.entityType as SyncEntityType,
    entityId: value.entityId,
    operation: value.operation,
    baseRevision: value.baseRevision as number,
    revision: { revision: revision.revision as number, deviceId: revision.deviceId, updatedAt: revision.updatedAt },
    ...(value.data === undefined ? {} : { data: validateSyncData(value.data) }),
  };
  validateSyncSnapshot(change);
  return change;
}

function validateSyncSnapshot(change: SyncChange): void {
  if (change.operation === 'delete') {
    if (change.entityType === 'workspace') throw new HttpInputError('同步协议暂不支持删除工作区', 400);
    if (change.entityType === 'knowledge-base-permission') throw new HttpInputError('知识库权限恢复继承必须通过 inherit 快照同步', 400);
    if (change.entityType === 'workspace-member' && !change.entityId.startsWith(`${change.workspaceId}:`)) throw new HttpInputError('工作区成员变更 ID 无效', 400);
    return;
  }

  const snapshot = change.data;
  if (!snapshot) throw new HttpInputError('更新变更缺少实体快照', 400);
  const readText = (key: string, maximum: number, allowEmpty = true): string => {
    const value = snapshot[key];
    if (typeof value !== 'string' || value.length > maximum || (!allowEmpty && !value.trim()) || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)) {
      throw new HttpInputError(`同步实体字段 ${key} 无效`, 400);
    }
    return value;
  };
  const readNullableText = (key: string, maximum: number): string | null => {
    const value = snapshot[key];
    if (value === null) return null;
    if (typeof value !== 'string' || value.length > maximum || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)) throw new HttpInputError(`同步实体字段 ${key} 无效`, 400);
    return value;
  };
  const readTimestamp = (key: string): string => {
    const value = readText(key, 64, false);
    if (Number.isNaN(Date.parse(value))) throw new HttpInputError(`同步实体字段 ${key} 必须是有效时间`, 400);
    return value;
  };
  const assertWorkspaceAndId = (): void => {
    if (snapshot.workspaceId !== change.workspaceId || snapshot.id !== change.entityId) throw new HttpInputError('同步实体快照的工作区或 ID 与当前请求不匹配', 400);
  };

  if (change.entityType !== 'workspace' && change.entityType !== 'workspace-member') assertWorkspaceAndId();
  switch (change.entityType) {
    case 'workspace': {
      if (snapshot.id !== change.workspaceId || snapshot.id !== change.entityId) throw new HttpInputError('工作区快照 ID 与当前请求不匹配', 400);
      readText('name', 200, false);
      readText('createdBy', 200, false);
      if (snapshot.kind !== 'personal' && snapshot.kind !== 'team') throw new HttpInputError('工作区类型无效', 400);
      readTimestamp('createdAt');
      readTimestamp('updatedAt');
      return;
    }
    case 'workspace-member': {
      const userId = readText('userId', 200, false);
      if (`${change.workspaceId}:${userId}` !== change.entityId || !['owner', 'admin', 'member', 'viewer'].includes(String(snapshot.role))) throw new HttpInputError('工作区成员快照无效', 400);
      if (snapshot.displayName !== undefined) readText('displayName', 200, false);
      readTimestamp('joinedAt');
      return;
    }
    case 'knowledge-base': {
      readText('name', 100, false);
      readText('description', 1000);
      if (snapshot.createdBy !== undefined) readText('createdBy', 200, false);
      readTimestamp('createdAt');
      readTimestamp('updatedAt');
      const config = snapshot.rag;
      if (!isPlainRecord(config)) throw new HttpInputError('知识库检索配置无效', 400);
      const embedding = config.embedding;
      const reranker = config.reranker;
      if (!isPlainRecord(embedding) || !isPlainRecord(reranker)) throw new HttpInputError('知识库模型端点配置无效', 400);
      const validateEndpoint = (endpoint: Record<string, unknown>, includeDimensions: boolean): void => {
        if (typeof endpoint.baseUrl !== 'string' || endpoint.baseUrl.length > 2048 || typeof endpoint.model !== 'string' || endpoint.model.length > 500) throw new HttpInputError('知识库模型端点地址或模型名无效', 400);
        let endpointUrl: URL;
        try { endpointUrl = new URL(endpoint.baseUrl); } catch (error) { throw new HttpInputError('知识库模型端点地址无效', 400, { cause: error }); }
        if ((endpointUrl.protocol !== 'http:' && endpointUrl.protocol !== 'https:') || endpointUrl.username || endpointUrl.password || endpointUrl.search || endpointUrl.hash) throw new HttpInputError('知识库模型端点不能在地址中包含凭据、查询参数或片段', 400);
        if (endpoint.providerId !== undefined && (typeof endpoint.providerId !== 'string' || endpoint.providerId.length > 100)) throw new HttpInputError('知识库模型提供方无效', 400);
        if (endpoint.requestTimeoutMs !== undefined && (!Number.isInteger(endpoint.requestTimeoutMs) || Number(endpoint.requestTimeoutMs) < 5_000 || Number(endpoint.requestTimeoutMs) > 300_000)) throw new HttpInputError('知识库模型超时无效', 400);
        if (includeDimensions && (!Number.isInteger(endpoint.dimensions) || (endpoint.dimensions !== 0 && (Number(endpoint.dimensions) < 64 || Number(endpoint.dimensions) > 4096)))) throw new HttpInputError('Embedding 维度无效', 400);
        if (endpoint.apiKey !== '' && endpoint.apiKey !== null && endpoint.apiKey !== undefined) throw new HttpInputError('知识库同步数据不能包含模型密钥', 400);
      };
      validateEndpoint(embedding, true);
      validateEndpoint(reranker, false);
      if (typeof config.useGlobalEmbedding !== 'boolean' || typeof config.useGlobalReranker !== 'boolean') throw new HttpInputError('知识库模型配置范围无效', 400);
      if (!Number.isInteger(config.chunkSize) || Number(config.chunkSize) < 128 || Number(config.chunkSize) > 4000) throw new HttpInputError('知识库切片长度无效', 400);
      if (!Number.isInteger(config.chunkOverlap) || Number(config.chunkOverlap) < 0 || Number(config.chunkOverlap) >= Number(config.chunkSize)) throw new HttpInputError('知识库切片重叠长度无效', 400);
      if (!Number.isInteger(config.topK) || Number(config.topK) < 1 || Number(config.topK) > 50) throw new HttpInputError('知识库召回数量无效', 400);
      if (typeof config.scoreThreshold !== 'number' || !Number.isFinite(config.scoreThreshold) || config.scoreThreshold < 0 || config.scoreThreshold > 1) throw new HttpInputError('知识库召回阈值无效', 400);
      if (config.retrievalMode !== 'hybrid' && config.retrievalMode !== 'vector' && config.retrievalMode !== 'keyword') throw new HttpInputError('知识库检索模式无效', 400);
      return;
    }
    case 'knowledge-base-permission': {
      const id = readText('id', 64, false);
      const knowledgeBaseId = readText('knowledgeBaseId', 200, false);
      const userId = readText('userId', 200, false);
      if (id !== change.entityId || id !== createKnowledgeBasePermissionEntityId(knowledgeBaseId, userId)
        || !['viewer', 'editor', 'blocked', 'inherit'].includes(String(snapshot.permission))) {
        throw new HttpInputError('知识库成员权限快照无效', 400);
      }
      readTimestamp('updatedAt');
      return;
    }
    case 'document': {
      readText('title', 200, false);
      readText('sourceType', 32, false);
      readText('mimeType', 200, false);
      if (!Number.isSafeInteger(snapshot.sizeBytes) || Number(snapshot.sizeBytes) < 0 || Number(snapshot.sizeBytes) > 25 * 1024 * 1024) throw new HttpInputError('文档文件大小无效', 400);
      readText('knowledgeBaseId', 200, false);
      readTimestamp('createdAt');
      readTimestamp('updatedAt');
      const object = snapshot.object;
      if (!isPlainRecord(object)) throw new HttpInputError('文档快照缺少原始文件对象信息', 400);
      if (typeof object.checksum !== 'string' || !/^[a-f0-9]{64}$/iu.test(object.checksum)
        || typeof object.contentType !== 'string' || !object.contentType.trim() || object.contentType.length > 200
        || !Number.isSafeInteger(object.sizeBytes) || Number(object.sizeBytes) !== Number(snapshot.sizeBytes)) {
        throw new HttpInputError('文档原始文件对象校验信息无效', 400);
      }
      if (snapshot.chunkerVersion !== undefined && snapshot.chunkerVersion !== null
        && (typeof snapshot.chunkerVersion !== 'string' || snapshot.chunkerVersion.length > 100)) {
        throw new HttpInputError('文档切分器版本无效', 400);
      }
      if (snapshot.manualChunks !== undefined) {
        if (!Array.isArray(snapshot.manualChunks) || snapshot.manualChunks.length > MAX_SYNC_MANUAL_CHUNKS
          || snapshot.chunkerVersion !== 'manual-chunks-v1' || snapshot.enabledChunks !== undefined) {
          throw new HttpInputError('人工切片同步数据无效', 400);
        }
        let chunkBytes = 0;
        for (const chunk of snapshot.manualChunks) {
          if (!isPlainRecord(chunk) || typeof chunk.content !== 'string' || !chunk.content.trim()
            || chunk.content.length > 20_000 || typeof chunk.enabled !== 'boolean'
            || /[\u0000\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(chunk.content)) {
            throw new HttpInputError('人工切片正文或启用状态无效', 400);
          }
          chunkBytes += Buffer.byteLength(chunk.content, 'utf8');
          if (chunkBytes > MAX_SYNC_MANUAL_CHUNK_BYTES) throw new HttpInputError('人工切片同步内容不能超过 4 MiB', 413);
        }
      }
      if (snapshot.enabledChunks !== undefined && (!Array.isArray(snapshot.enabledChunks)
        || snapshot.enabledChunks.length > MAX_SYNC_CHUNK_STATES
        || snapshot.enabledChunks.some(enabled => typeof enabled !== 'boolean'))) {
        throw new HttpInputError('文档切片启用状态列表无效', 400);
      }
      return;
    }
    case 'note': {
      readText('title', 200, false);
      readText('content', 200_000);
      if (snapshot.createdBy !== undefined) readText('createdBy', 200, false);
      readNullableText('linkedKnowledgeBaseId', 200);
      readNullableText('sourceThreadId', 200);
      readTimestamp('createdAt');
      readTimestamp('updatedAt');
      return;
    }
    case 'thread': {
      readText('title', 500, false);
      readNullableText('knowledgeBaseId', 200);
      readNullableText('model', 500);
      if (snapshot.createdBy !== undefined) readText('createdBy', 200, false);
      readTimestamp('createdAt');
      readTimestamp('updatedAt');
      return;
    }
    case 'message': {
      readText('threadId', 200, false);
      const role = readText('role', 20, false);
      if (role !== 'user' && role !== 'assistant') throw new HttpInputError('消息角色无效', 400);
      readText('content', 500_000);
      readNullableText('reasoning', 500_000);
      readNullableText('knowledgeBaseId', 200);
      readNullableText('knowledgeBaseName', 200);
      readNullableText('model', 500);
      if (!Array.isArray(snapshot.citations) || snapshot.citations.length > 100) throw new HttpInputError('消息引用列表无效', 400);
      for (const citation of snapshot.citations) {
        if (!isPlainRecord(citation)
          || !Number.isSafeInteger(citation.index) || Number(citation.index) < 1
          || !Number.isSafeInteger(citation.chunkIndex) || Number(citation.chunkIndex) < 0
          || typeof citation.chunkId !== 'string' || !citation.chunkId || citation.chunkId.length > 200
          || typeof citation.documentId !== 'string' || !citation.documentId || citation.documentId.length > 200
          || typeof citation.documentTitle !== 'string' || citation.documentTitle.length > 200
          || typeof citation.knowledgeBaseId !== 'string' || !citation.knowledgeBaseId || citation.knowledgeBaseId.length > 200
          || typeof citation.content !== 'string' || citation.content.length > 50_000
          || typeof citation.score !== 'number' || !Number.isFinite(citation.score)) throw new HttpInputError('消息引用内容或评分无效', 400);
      }
      if (!Array.isArray(snapshot.attachments) || snapshot.attachments.length > 50 || snapshot.attachments.some(item => typeof item !== 'string' || item.length > 500)) throw new HttpInputError('消息附件列表无效', 400);
      if (snapshot.widgets !== undefined) {
        if (!Array.isArray(snapshot.widgets) || snapshot.widgets.length > 20) throw new HttpInputError('消息组件列表无效', 400);
      }
      if (snapshot.artifacts !== undefined) {
        if (!Array.isArray(snapshot.artifacts) || snapshot.artifacts.length > 50) throw new HttpInputError('消息文件产物列表无效', 400);
        for (const item of snapshot.artifacts) {
          if (!isPlainRecord(item) || typeof item.id !== 'string' || item.id.length > 200 || typeof item.name !== 'string' || item.name.length > 500 || typeof item.mimeType !== 'string' || item.mimeType.length > 200 || typeof item.sizeBytes !== 'number' || (item.kind !== 'upload' && item.kind !== 'artifact')) {
            throw new HttpInputError('消息文件产物字段无效', 400);
          }
        }
      }
      if (snapshot.citationValidation !== undefined && snapshot.citationValidation !== null) {
        if (!isPlainRecord(snapshot.citationValidation)
          || typeof snapshot.citationValidation.valid !== 'boolean'
          || !Number.isSafeInteger(snapshot.citationValidation.checkedReferenceCount)
          || Number(snapshot.citationValidation.checkedReferenceCount) < 0
          || !Array.isArray(snapshot.citationValidation.referencedIndexes)
          || !Array.isArray(snapshot.citationValidation.invalidIndexes)
          || snapshot.citationValidation.referencedIndexes.length > 100
          || snapshot.citationValidation.invalidIndexes.length > 100
          || [...snapshot.citationValidation.referencedIndexes, ...snapshot.citationValidation.invalidIndexes].some(index => !Number.isSafeInteger(index) || Number(index) < 1)) {
          throw new HttpInputError('消息引用校验数据无效', 400);
        }
      }
      readTimestamp('createdAt');
      return;
    }
  }
}

async function authorizeSyncChange(context: RequestContext, change: SyncChange, incomingKnowledgeBaseIds: ReadonlySet<string> = new Set()): Promise<void> {
  if (change.entityType === 'workspace') {
    authorizeWorkspaceAction(context, 'manage-workspace');
    return;
  }
  if (change.entityType === 'workspace-member') {
    authorizeWorkspaceAction(context, 'manage-members');
    const memberPrefix = `${context.workspaceId}:`;
    if (!change.entityId.startsWith(memberPrefix)) throw new AccessControlError('成员同步变更不属于当前工作区', 403);
    const userId = change.entityId.slice(memberPrefix.length);
    if (change.operation === 'upsert') {
      const user = await userRepository.findById(userId);
      if (!user || user.status !== 'active') throw new AccessControlError('成员同步目标用户不存在或已停用', 404);
    }
    const currentTarget = await workspaceRepository.findMembership(context.workspaceId, userId);
    const targetRole = change.operation === 'delete' ? undefined : change.data?.role;
    if (context.role !== 'owner' && (currentTarget?.role === 'owner' || currentTarget?.role === 'admin' || targetRole === 'owner' || targetRole === 'admin')) {
      throw new AccessControlError('管理员只能管理普通成员和只读成员', 403);
    }
    if (targetRole === 'owner' && context.role !== 'owner') throw new AccessControlError('只有所有者可以授予所有者角色', 403);
    if ((currentTarget?.role === 'owner' && (change.operation === 'delete' || targetRole !== 'owner'))
      && (await workspaceRepository.listMembers(context.workspaceId)).filter(member => member.role === 'owner').length <= 1) {
      throw new AccessControlError('工作区至少需要保留一位所有者', 409);
    }
    return;
  }
  if (change.entityType === 'knowledge-base-permission') {
    authorizeWorkspaceAction(context, 'manage-members');
    const knowledgeBaseId = change.data?.knowledgeBaseId;
    const userId = change.data?.userId;
    const permission = change.data?.permission;
    if (typeof knowledgeBaseId !== 'string' || typeof userId !== 'string' || typeof permission !== 'string') {
      throw new HttpInputError('知识库成员权限快照无效', 400);
    }
    if (await knowledgeBaseRepository.findById(knowledgeBaseId, context.workspaceId)) {
      await assertKnowledgeBaseAccess(context, knowledgeBaseId, 'read');
    } else if (!incomingKnowledgeBaseIds.has(knowledgeBaseId)) {
      throw new AccessControlError('权限所属知识库不存在或不属于当前工作区', 404);
    }
    if (permission !== 'inherit') {
      const membership = await workspaceRepository.findMembership(context.workspaceId, userId);
      if (!membership) throw new AccessControlError('权限目标用户不是当前工作区成员', 404);
    }
    return;
  }
  if (change.entityType === 'knowledge-base' && change.operation === 'delete') {
    await assertKnowledgeBaseAccess(context, change.entityId, 'write');
    authorizeWorkspaceAction(context, 'manage-workspace');
    return;
  }
  if (change.entityType === 'knowledge-base' && change.operation === 'upsert') {
    if (await knowledgeBaseRepository.findById(change.entityId, context.workspaceId)) {
      await assertKnowledgeBaseAccess(context, change.entityId, 'write');
    } else if (!incomingKnowledgeBaseIds.has(change.entityId)) {
      throw new AccessControlError('同步知识库不存在或不属于当前工作区', 404);
    }
    return;
  }
  if (change.entityType === 'document' && change.operation === 'upsert') {
    const knowledgeBaseId = change.data?.knowledgeBaseId;
    if (typeof knowledgeBaseId !== 'string') throw new HttpInputError('文档同步快照缺少知识库标识', 400);
    if (await knowledgeBaseRepository.findById(knowledgeBaseId, context.workspaceId)) await assertKnowledgeBaseAccess(context, knowledgeBaseId, 'write');
    else if (!incomingKnowledgeBaseIds.has(knowledgeBaseId)) throw new AccessControlError('文档所属知识库不存在或不属于当前工作区', 404);
  }
  if (change.entityType === 'document' && change.operation === 'delete') {
    const document = await documentRepository.findById(change.entityId);
    if (document) await assertKnowledgeBaseAccess(context, document.knowledgeBaseId, 'write');
  }
  if (change.operation === 'upsert' && change.entityType === 'thread' && typeof change.data?.knowledgeBaseId === 'string' && change.data.knowledgeBaseId) {
    if (await knowledgeBaseRepository.findById(change.data.knowledgeBaseId, context.workspaceId)) await assertKnowledgeBaseAccess(context, change.data.knowledgeBaseId, 'read');
    else if (!incomingKnowledgeBaseIds.has(change.data.knowledgeBaseId)) throw new AccessControlError('会话关联的知识库不存在或不属于当前工作区', 404);
  }
  if (change.operation === 'upsert' && change.entityType === 'note' && typeof change.data?.linkedKnowledgeBaseId === 'string' && change.data.linkedKnowledgeBaseId) {
    if (await knowledgeBaseRepository.findById(change.data.linkedKnowledgeBaseId, context.workspaceId)) await assertKnowledgeBaseAccess(context, change.data.linkedKnowledgeBaseId, 'read');
    else if (!incomingKnowledgeBaseIds.has(change.data.linkedKnowledgeBaseId)) throw new AccessControlError('笔记关联的知识库不存在或不属于当前工作区', 404);
  }
  if (change.operation === 'upsert' && change.entityType === 'message' && change.data) {
    const knowledgeBaseIds = new Set<string>();
    if (typeof change.data.knowledgeBaseId === 'string' && change.data.knowledgeBaseId) knowledgeBaseIds.add(change.data.knowledgeBaseId);
    if (Array.isArray(change.data.citations)) {
      for (const citation of change.data.citations) {
        if (isPlainRecord(citation) && typeof citation.knowledgeBaseId === 'string') knowledgeBaseIds.add(citation.knowledgeBaseId);
      }
    }
    for (const knowledgeBaseId of knowledgeBaseIds) {
      if (await knowledgeBaseRepository.findById(knowledgeBaseId, context.workspaceId)) await assertKnowledgeBaseAccess(context, knowledgeBaseId, 'read');
      else if (!incomingKnowledgeBaseIds.has(knowledgeBaseId)) throw new AccessControlError('消息引用的知识库不存在或不属于当前工作区', 404);
    }
  }
  authorizeWorkspaceAction(context, 'write');
}

/** 首次同步只能创建本人持有的新工作区，且必须同时带上本人作为首位所有者的成员快照。 */
function validateSyncWorkspaceBootstrap(context: RequestContext, changes: SyncChange[]): { workspaceChange: SyncChange; ownerMembershipChange: SyncChange } | undefined {
  if (!context.syncWorkspaceBootstrap) return undefined;
  if (!/^(personal|workspace)-[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(context.workspaceId)) {
    throw new HttpInputError('首次同步只能初始化带稳定 UUID 的个人或团队工作区', 400);
  }
  const workspaceChange = changes.find(change => change.entityType === 'workspace'
    && change.entityId === context.workspaceId && change.operation === 'upsert');
  const ownerMembershipChange = changes.find(change => change.entityType === 'workspace-member'
    && change.entityId === `${context.workspaceId}:${context.userId}`
    && change.operation === 'upsert');
  if (!workspaceChange || workspaceChange.baseRevision !== 0 || workspaceChange.data?.createdBy !== context.userId
    || !ownerMembershipChange || ownerMembershipChange.baseRevision !== 0
    || ownerMembershipChange.data?.workspaceId !== context.workspaceId
    || ownerMembershipChange.data?.userId !== context.userId
    || ownerMembershipChange.data?.role !== 'owner') {
    throw new AccessControlError('首次同步必须包含由当前账号创建的工作区及本人所有者成员记录', 403);
  }
  return { workspaceChange, ownerMembershipChange };
}

/** 提供工作区隔离的变更拉取接口，客户端游标只代表已持久化处理的位置。 */
export async function handleSyncRoute(request: IncomingMessage, response: ServerResponse, pathname: string, context: RequestContext): Promise<boolean> {
  if (pathname === '/api/sync/devices' && request.method === 'GET') {
    // 设备列表只查询当前认证账号，账号尚未加入目标工作区时也能完成首次设备信任。
    sendJson(response, 200, await listCurrentSyncDevices(context));
    return true;
  }
  const deviceActionMatch = /^\/api\/sync\/devices\/([^/]+)\/(trust)$/u.exec(pathname);
  if (deviceActionMatch && request.method === 'POST') {
    const deviceId = decodeSyncDeviceId(deviceActionMatch[1]);
    const device = await trustCurrentSyncDevice(deviceId, context);
    if (!device) sendJson(response, 404, { error: '同步设备不存在或已撤销' });
    else sendJson(response, 200, device);
    return true;
  }
  const deviceMatch = /^\/api\/sync\/devices\/([^/]+)$/u.exec(pathname);
  if (deviceMatch && request.method === 'DELETE') {
    const deviceId = decodeSyncDeviceId(deviceMatch[1]);
    const device = await revokeCurrentSyncDevice(deviceId, context);
    if (!device) sendJson(response, 404, { error: '同步设备不存在' });
    else sendJson(response, 200, device);
    return true;
  }
  const uploadSessionCollectionMatch = /^\/api\/sync\/objects\/([^/]+)\/([^/]+)\/sessions$/u.exec(pathname);
  if (uploadSessionCollectionMatch && request.method === 'POST') {
    authorizeWorkspaceAction(context, 'write');
    const deviceId = await requireTrustedSyncDevice(context);
    const knowledgeBaseId = decodeSyncEntityId(uploadSessionCollectionMatch[1], '知识库标识');
    const documentId = decodeSyncEntityId(uploadSessionCollectionMatch[2], '文档标识');
    await assertKnowledgeBaseAccess(context, knowledgeBaseId, 'write');
    void handleResumableSyncObjectUpload(request, response, context, deviceId, knowledgeBaseId, documentId, 'create')
      .catch(error => respondSyncUploadError(response, error, '创建同步原件上传会话失败'));
    return true;
  }
  const uploadSessionMatch = /^\/api\/sync\/objects\/([^/]+)\/([^/]+)\/sessions\/([^/]+)$/u.exec(pathname);
  if (uploadSessionMatch && (request.method === 'GET' || request.method === 'PUT' || request.method === 'POST')) {
    authorizeWorkspaceAction(context, 'write');
    const deviceId = await requireTrustedSyncDevice(context);
    const knowledgeBaseId = decodeSyncEntityId(uploadSessionMatch[1], '知识库标识');
    const documentId = decodeSyncEntityId(uploadSessionMatch[2], '文档标识');
    const uploadId = decodeSyncEntityId(uploadSessionMatch[3], '上传会话标识');
    await assertKnowledgeBaseAccess(context, knowledgeBaseId, 'write');
    const action = request.method === 'GET' ? 'status' : request.method === 'PUT' ? 'chunk' : 'complete';
    void handleResumableSyncObjectUpload(request, response, context, deviceId, knowledgeBaseId, documentId, action, uploadId)
      .catch(error => respondSyncUploadError(response, error, '处理同步原件上传会话失败'));
    return true;
  }
  const objectUploadMatch = /^\/api\/sync\/objects\/([^/]+)\/([^/]+)$/u.exec(pathname);
  if (objectUploadMatch && request.method === 'PUT') {
    authorizeWorkspaceAction(context, 'write');
    await requireTrustedSyncDevice(context);
    const knowledgeBaseId = decodeSyncEntityId(objectUploadMatch[1], '知识库标识');
    const documentId = decodeSyncEntityId(objectUploadMatch[2], '文档标识');
    await assertKnowledgeBaseAccess(context, knowledgeBaseId, 'write');
    void importSynchronizedDocumentObject(request, response, context, knowledgeBaseId, documentId)
      .catch(error => respondSyncUploadError(response, error, '接收同步原件失败'));
    return true;
  }
  if (pathname === '/api/sync/cursor/ack' && request.method === 'POST') {
    authorizeWorkspaceAction(context, 'read');
    void readBody(request).then(async body => {
      const value = objectBody(body);
      if (typeof value.position !== 'number' || !Number.isSafeInteger(value.position) || value.position < 0) {
        throw new HttpInputError('同步游标位置必须是非负安全整数', 400);
      }
      sendJson(response, 200, await acknowledgeCurrentSyncCursor(value.position, context));
    }).catch(error => {
      const statusCode = error instanceof HttpInputError || error instanceof AccessControlError || error instanceof SyncApplicationError ? error.statusCode : 500;
      sendJson(response, statusCode, { error: error instanceof Error ? error.message : '确认同步游标失败' });
    });
    return true;
  }
  if (pathname === '/api/sync/submit' && request.method === 'POST') {
    authorizeWorkspaceAction(context, 'write');
    await requireTrustedSyncDevice(context);
    void readBody(request, MAX_SYNC_SUBMISSION_BYTES).then(async body => {
      const changesValue = objectBody(body).changes;
      if (!Array.isArray(changesValue) || changesValue.length > 100) throw new HttpInputError('changes 必须是最多 100 条同步变更', 400);
      const changes = changesValue.map(change => parseSyncChange(change, context.workspaceId));
      const bootstrap = validateSyncWorkspaceBootstrap(context, changes);
      const incomingKnowledgeBaseIds = new Set(changes.filter(change => change.entityType === 'knowledge-base' && change.operation === 'upsert').map(change => change.entityId));
      for (const change of changes) await authorizeSyncChange(context, change, incomingKnowledgeBaseIds);
      sendJson(response, 200, { results: await submitWorkspaceSyncChanges(context.workspaceId, changes, bootstrap) });
      void processStorageCleanupTasks().catch(error => console.error('同步删除触发的文件清理任务未能启动，任务会在后续恢复时重试。', error));
    }).catch(error => {
      const statusCode = error instanceof HttpInputError || error instanceof AccessControlError || error instanceof SyncApplicationError ? error.statusCode : 500;
      sendJson(response, statusCode, { error: error instanceof Error ? error.message : '提交同步变更失败' });
    });
    return true;
  }
  const resolveMatch = /^\/api\/sync\/conflicts\/([^/]+)\/resolve$/u.exec(pathname);
  if (resolveMatch && request.method === 'POST') {
    authorizeWorkspaceAction(context, 'write');
    await requireTrustedSyncDevice(context);
    void readBody(request).then(async body => {
      const value = objectBody(body);
      const resolution = stringValue(value.resolution);
      if (!['local', 'remote', 'merged', 'manual'].includes(resolution)) throw new HttpInputError('冲突解决方式无效', 400);
      const mergedData = value.mergedData === undefined ? undefined : validateSyncData(value.mergedData);
      if ((resolution === 'merged' || resolution === 'manual') && !mergedData) throw new HttpInputError('合并解决冲突必须提供合并后的数据', 400);
      const conflictId = resolveMatch[1]!;
      const conflict = await getWorkspaceSyncConflictForContext(context.workspaceId, conflictId, context);
      if (!conflict || conflict.resolvedAt) { sendJson(response, 404, { error: '同步冲突不存在或已解决' }); return; }
      const chosenChange = resolution === 'remote' ? conflict.remote : conflict.local;
      const resolutionChange: SyncChange = {
        ...chosenChange,
        operation: resolution === 'merged' || resolution === 'manual' ? 'upsert' : chosenChange.operation,
        ...(mergedData ? { data: mergedData } : {}),
      };
      validateSyncSnapshot(resolutionChange);
      await authorizeSyncChange(context, resolutionChange);
      const result = await resolveWorkspaceSyncConflict({ workspaceId: context.workspaceId, conflictId, resolution: resolution as NonNullable<SyncConflict['resolution']>, resolvedAt: new Date().toISOString(), ...(mergedData ? { mergedData } : {}) });
      if (!result) sendJson(response, 404, { error: '同步冲突不存在或已解决' });
      else {
        sendJson(response, 200, result);
        void processStorageCleanupTasks().catch(error => console.error('冲突解决触发的文件清理任务未能启动，任务会在后续恢复时重试。', error));
      }
    }).catch(error => {
      const statusCode = error instanceof HttpInputError || error instanceof AccessControlError || error instanceof SyncApplicationError ? error.statusCode : 500;
      sendJson(response, statusCode, { error: error instanceof Error ? error.message : '解决同步冲突失败' });
    });
    return true;
  }
  if (request.method !== 'GET' || (pathname !== '/api/sync/changes' && pathname !== '/api/sync/conflicts')) return false;
  authorizeWorkspaceAction(context, 'read');
  // 读取冲突列表属于普通工作区只读操作；只有拉取同步变更批次才要求设备已信任
  if (pathname === '/api/sync/changes') await requireTrustedSyncDevice(context);
  const requestUrl = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
  if (pathname === '/api/sync/changes') {
    const position = readBoundedInteger(requestUrl.searchParams.get('cursor'), 0, 0, Number.MAX_SAFE_INTEGER, '同步游标');
    const limit = readBoundedInteger(requestUrl.searchParams.get('limit'), 100, 1, 500, '批次大小');
    sendJson(response, 200, await readTrustedWorkspaceSyncBatch({ workspaceId: context.workspaceId, position: String(position) }, limit, context));
    return true;
  }
  const limit = readBoundedInteger(requestUrl.searchParams.get('limit'), 100, 1, 500, '冲突数量');
  sendJson(response, 200, await listWorkspaceSyncConflicts(context.workspaceId, limit, context));
  return true;
}

function decodeSyncDeviceId(encoded: string | undefined): string {
  if (!encoded) throw new HttpInputError('同步设备标识不能为空', 400);
  let deviceId: string;
  try { deviceId = decodeURIComponent(encoded); }
  catch (error) { throw new HttpInputError('同步设备标识编码无效', 400, { cause: error }); }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(deviceId)) {
    throw new HttpInputError('同步设备标识无效', 400);
  }
  return deviceId;
}

function decodeSyncEntityId(encoded: string | undefined, label: string): string {
  if (!encoded) throw new HttpInputError(`${label}不能为空`, 400);
  let value: string;
  try { value = decodeURIComponent(encoded); }
  catch (error) { throw new HttpInputError(`${label}编码无效`, 400, { cause: error }); }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)) throw new HttpInputError(`${label}无效`, 400);
  return value;
}

type ResumableSyncUploadAction = 'create' | 'status' | 'chunk' | 'complete';

/** 上传会话每次请求都重新校验工作区成员、知识库权限和可信设备。 */
async function handleResumableSyncObjectUpload(
  request: IncomingMessage,
  response: ServerResponse,
  context: RequestContext,
  deviceId: string,
  knowledgeBaseId: string,
  documentId: string,
  action: ResumableSyncUploadAction,
  uploadId?: string,
): Promise<void> {
  if (action === 'create') {
    const body = objectBody(await readBody(request, 32 * 1024));
    if (typeof body.uploadId !== 'string' || !UUID_PATTERN.test(body.uploadId)) throw new HttpInputError('分块上传会话标识无效', 400);
    if (typeof body.totalBytes !== 'number' || !Number.isSafeInteger(body.totalBytes) || body.totalBytes <= 0 || body.totalBytes > MAX_DOCUMENT_UPLOAD_BYTES) {
      throw new HttpInputError('同步原件大小必须在 1 字节到 25 MiB 之间', 413);
    }
    if (typeof body.checksum !== 'string' || !/^[a-f0-9]{64}$/iu.test(body.checksum)) throw new HttpInputError('同步原件 SHA-256 校验值无效', 400);
    if (typeof body.fileName !== 'string' || !body.fileName.trim()) throw new HttpInputError('同步原件文件名不能为空', 400);
    if (typeof body.contentType !== 'string' || !body.contentType.trim()) throw new HttpInputError('同步原件 Content-Type 不能为空', 400);
    const fileName = body.fileName.replaceAll('\\', '/').split('/').at(-1)?.trim() ?? '';
    const contentType = body.contentType.split(';', 1)[0]?.trim().toLowerCase() ?? '';
    if (!fileName || fileName.length > 200 || /[\u0000-\u001f\u007f]/u.test(fileName)) throw new HttpInputError('同步原件文件名无效', 400);
    if (!contentType || contentType.length > 200 || /[\u0000-\u001f\u007f]/u.test(contentType)) throw new HttpInputError('同步原件 Content-Type 无效', 400);
    if (!isSupportedDocumentMimeType(fileName, contentType)) throw new HttpInputError(`同步原件扩展名与 Content-Type 不匹配：${fileName}（${contentType}）`, 400);

    const existingDocument = await documentRepository.findById(documentId);
    if (existingDocument && existingDocument.knowledgeBaseId !== knowledgeBaseId) throw new AccessControlError('文档不存在', 404);
    const existingObject = await storageObjectRepository.findByDocument(documentId);
    if (existingObject?.status === 'ready') {
      if (existingObject.checksum !== body.checksum.toLowerCase() || existingObject.sizeBytes !== body.totalBytes || existingObject.contentType !== contentType) {
        throw new SyncApplicationError('此文档 ID 已关联不同的原始文件，不能覆盖现有文件');
      }
      sendJson(response, 200, { status: 'ready', documentId, checksum: existingObject.checksum } satisfies SyncObjectUploadSessionState);
      return;
    }

    const metadata = await createResumableUpload({
      uploadId: body.uploadId,
      workspaceId: context.workspaceId,
      userId: context.userId,
      deviceId,
      knowledgeBaseId,
      documentId,
      totalBytes: body.totalBytes,
      checksum: body.checksum.toLowerCase(),
      contentType,
      fileName,
    });
    sendJson(response, 201, await getResumableSessionState(metadata, context));
    return;
  }

  if (!uploadId) throw new HttpInputError('分块上传会话标识不能为空', 400);
  const metadata = await getResumableUpload(uploadId);
  if (!metadata
    || metadata.workspaceId !== context.workspaceId
    || metadata.userId !== context.userId
    || metadata.deviceId !== deviceId
    || metadata.knowledgeBaseId !== knowledgeBaseId
    || metadata.documentId !== documentId) {
    throw new AccessControlError('分块上传会话不存在', 404);
  }

  if (action === 'status') {
    sendJson(response, 200, await getResumableSessionState(metadata, context));
    return;
  }
  if (action === 'chunk') {
    const contentRange = request.headers['content-range'];
    if (typeof contentRange !== 'string') throw new HttpInputError('分块请求缺少 Content-Range', 400);
    const rangeMatch = /^bytes (0|[1-9]\d*)-(0|[1-9]\d*)\/(0|[1-9]\d*)$/u.exec(contentRange);
    if (!rangeMatch) throw new HttpInputError('Content-Range 格式无效', 400);
    const offset = Number(rangeMatch[1]);
    const end = Number(rangeMatch[2]);
    const totalBytes = Number(rangeMatch[3]);
    const chunkBytes = end - offset + 1;
    if (![offset, end, totalBytes].every(Number.isSafeInteger) || end < offset || chunkBytes > MAX_RESUMABLE_UPLOAD_CHUNK_BYTES) {
      throw new HttpInputError('分块范围无效，单块最多 1 MiB', 413);
    }
    const contentLength = request.headers['content-length'];
    if (contentLength !== undefined && (!/^(0|[1-9]\d*)$/u.test(contentLength) || Number(contentLength) !== chunkBytes)) {
      throw new HttpInputError('分块 Content-Length 与 Content-Range 不一致', 400);
    }
    const updated = await appendResumableUploadChunk({ uploadId, offset, totalBytes, chunkBytes, source: request });
    sendJson(response, 200, { status: 'uploading', uploadId, totalBytes: updated.totalBytes, receivedBytes: updated.receivedBytes } satisfies SyncObjectUploadSessionState);
    return;
  }

  if (action === 'complete') {
    if (activeSyncUploadCompletions.has(uploadId)) throw new UploadStagingConflictError('此原件会话正在完成校验和导入，请稍后查询状态');
    activeSyncUploadCompletions.add(uploadId);
    try {
      const latestMetadata = await getResumableUpload(uploadId);
      if (!latestMetadata
        || latestMetadata.workspaceId !== context.workspaceId
        || latestMetadata.userId !== context.userId
        || latestMetadata.deviceId !== deviceId
        || latestMetadata.knowledgeBaseId !== knowledgeBaseId
        || latestMetadata.documentId !== documentId) throw new AccessControlError('分块上传会话不存在', 404);
      const currentState = await getResumableSessionState(latestMetadata, context);
      if (currentState.status === 'ready') {
        sendJson(response, 200, currentState);
        return;
      }
      if (currentState.status === 'processing') {
        sendJson(response, 202, currentState.task);
        return;
      }
      if (latestMetadata.receivedBytes !== latestMetadata.totalBytes) {
        throw new UploadStagingConflictError(`原件尚未上传完整，已收到 ${latestMetadata.receivedBytes}/${latestMetadata.totalBytes} 字节`);
      }
      const actualChecksum = await checksumStagedUpload(uploadId);
      if (actualChecksum !== latestMetadata.checksum) {
        await deleteResumableUpload(uploadId).catch(error => console.error(`清理校验失败的同步原件会话失败：${uploadId}`, error));
        throw new HttpInputError('同步原件 SHA-256 校验失败，请重新开始上传', 400);
      }
      const imported = await queueSynchronizedDocumentImport({
        id: uploadId,
        sizeBytes: latestMetadata.totalBytes,
      }, {
        context,
        knowledgeBaseId,
        documentId,
        fileName: latestMetadata.fileName,
        contentType: latestMetadata.contentType,
        expectedChecksum: latestMetadata.checksum,
      });
      if ('status' in imported.result && imported.result.status === 'ready') {
        await deleteResumableUpload(uploadId);
        sendJson(response, 200, imported.result);
        return;
      }
      const task = imported.result as BackgroundTask;
      await markResumableUploadProcessing(uploadId, task.id);
      sendJson(response, 202, task);
      return;
    } finally {
      activeSyncUploadCompletions.delete(uploadId);
    }
  }

  throw new HttpInputError('分块上传操作无效', 400);
}

async function getResumableSessionState(metadata: NonNullable<Awaited<ReturnType<typeof getResumableUpload>>>, context: RequestContext): Promise<SyncObjectUploadSessionState> {
  const object = await storageObjectRepository.findByDocument(metadata.documentId);
  if (object?.status === 'ready') {
    if (object.checksum !== metadata.checksum || object.sizeBytes !== metadata.totalBytes || object.contentType !== metadata.contentType) {
      throw new SyncApplicationError('此文档 ID 已关联不同的原始文件，不能覆盖现有文件');
    }
    return { status: 'ready', documentId: metadata.documentId, checksum: metadata.checksum };
  }
  if (metadata.status === 'processing' && metadata.taskId) {
    const task = await readTask(metadata.taskId, context);
    if (!task) throw new AccessControlError('分块上传关联的导入任务不存在', 404);
    return { status: 'processing', uploadId: metadata.uploadId, totalBytes: metadata.totalBytes, receivedBytes: metadata.receivedBytes, task };
  }
  return { status: 'uploading', uploadId: metadata.uploadId, totalBytes: metadata.totalBytes, receivedBytes: metadata.receivedBytes };
}

/** 校验完整原件后再关联领域文档或排入异步解析。 */
async function queueSynchronizedDocumentImport(
  staged: { id: string; sizeBytes: number },
  input: { context: RequestContext; knowledgeBaseId: string; documentId: string; fileName: string; contentType: string; expectedChecksum: string },
): Promise<{ result: SyncObjectUploadResult; keepStagingFile: boolean }> {
  const actualChecksum = await checksumStagedUpload(staged.id);
  if (actualChecksum !== input.expectedChecksum.toLowerCase()) throw new HttpInputError('同步原件 SHA-256 校验失败', 400);
  const existingDocument = await documentRepository.findById(input.documentId);
  if (existingDocument && existingDocument.knowledgeBaseId !== input.knowledgeBaseId) throw new AccessControlError('文档不存在', 404);
  const existingObject = await storageObjectRepository.findByDocument(input.documentId);
  if (existingObject?.status === 'ready') {
    if (existingObject.checksum !== actualChecksum || existingObject.sizeBytes !== staged.sizeBytes || existingObject.contentType !== input.contentType) {
      throw new SyncApplicationError('此文档 ID 已关联不同的原始文件，不能覆盖现有文件');
    }
    return { result: { status: 'ready', documentId: input.documentId, checksum: actualChecksum }, keepStagingFile: false };
  }
  const queued = await enqueueSynchronizedDocumentImport({
    knowledgeBaseId: input.knowledgeBaseId,
    documentId: input.documentId,
    title: input.fileName,
    stagingFileId: staged.id,
    fileName: input.fileName,
    mimeType: input.contentType,
    expectedChecksum: actualChecksum,
  }, input.context);
  if (queued.reused) {
    await deleteStagedUpload(staged.id);
    return { result: queued.task, keepStagingFile: false };
  }
  return { result: queued.task, keepStagingFile: true };
}

/** 兼容旧版一次性上传客户端，新客户端会使用可续传会话。 */
async function importSynchronizedDocumentObject(request: IncomingMessage, response: ServerResponse, context: RequestContext, knowledgeBaseId: string, documentId: string): Promise<void> {
  const contentLengthHeader = request.headers['content-length'];
  let declaredContentLength: number | undefined;
  if (contentLengthHeader !== undefined) {
    if (!/^(0|[1-9]\d*)$/u.test(contentLengthHeader)) throw new HttpInputError('Content-Length 请求头必须是十进制整数', 400);
    const contentLength = Number(contentLengthHeader);
    if (!Number.isSafeInteger(contentLength) || contentLength < 0) throw new HttpInputError('Content-Length 请求头无效', 400);
    if (contentLength > MAX_DOCUMENT_UPLOAD_BYTES) throw new HttpInputError('同步原件超过 25 MiB 限制', 413);
    declaredContentLength = contentLength;
  }
  const contentTypeHeader = request.headers['content-type'];
  const contentType = (typeof contentTypeHeader === 'string' ? contentTypeHeader : '').split(';', 1)[0]?.trim().toLowerCase() ?? '';
  const rawFileName = request.headers['x-file-name'];
  const expectedChecksum = request.headers['x-content-sha256'];
  if (!contentType || typeof rawFileName !== 'string' || !rawFileName.trim()) throw new HttpInputError('同步原件缺少 Content-Type 或 X-File-Name', 400);
  if (typeof expectedChecksum !== 'string' || !/^[a-f0-9]{64}$/iu.test(expectedChecksum)) throw new HttpInputError('同步原件缺少有效的 SHA-256 校验值', 400);
  let fileName: string;
  try { fileName = decodeURIComponent(rawFileName); }
  catch (error) { throw new HttpInputError('同步原件文件名编码无效', 400, { cause: error }); }
  fileName = fileName.replaceAll('\\', '/').split('/').at(-1)?.trim() ?? '';
  if (!fileName || fileName.length > 200 || /[\u0000-\u001f\u007f]/u.test(fileName)) throw new HttpInputError('同步原件文件名无效', 400);
  if (!isSupportedDocumentMimeType(fileName, contentType)) throw new HttpInputError(`同步原件扩展名与 Content-Type 不匹配：${fileName}（${contentType}）`, 400);

  let stagingFileId: string | undefined;
  let keepStagingFile = false;
  try {
    let staged: { id: string; sizeBytes: number };
    try { staged = await stageUploadedFile(request); }
    catch (error) {
      if (error instanceof UploadStagingInputError) throw new HttpInputError(error.message, error.statusCode, { cause: error });
      throw error;
    }
    stagingFileId = staged.id;
    if (declaredContentLength !== undefined && declaredContentLength !== staged.sizeBytes) throw new HttpInputError('Content-Length 与实际同步原件大小不一致', 400);
    const imported = await queueSynchronizedDocumentImport(staged, { context, knowledgeBaseId, documentId, fileName, contentType, expectedChecksum });
    keepStagingFile = imported.keepStagingFile;
    const ready = 'status' in imported.result && imported.result.status === 'ready';
    sendJson(response, ready ? 200 : 202, imported.result);
  } finally {
    if (stagingFileId && !keepStagingFile) await deleteStagedUpload(stagingFileId).catch(error => console.error(`清理同步原件暂存文件失败，文档 ${documentId}。`, error));
  }
}
