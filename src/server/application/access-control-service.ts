import type { IncomingMessage } from 'node:http';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { knowledgeBaseAccessRepository, knowledgeBaseRepository, userRepository, workspaceRepository } from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { documentRepository } from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { syncDeviceRepository } from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { SyncDeviceRecord, SyncDeviceStatus } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { WorkspaceRole } from '../repositories/workspace-repository.ts';

export interface RequestIdentity {
  userId: string;
  displayName?: string;
  isInstanceAdmin?: boolean;
}

export interface RequestContext extends RequestIdentity {
  workspaceId: string;
  role: WorkspaceRole;
  isInstanceAdmin: boolean;
  /** 仅同步接口可携带的候选状态，须由同步变更中的创建者与首位所有者快照共同验证。 */
  syncWorkspaceBootstrap?: boolean;
  syncDeviceId?: string;
  syncDeviceStatus?: SyncDeviceStatus;
}

export type WorkspaceAction = 'read' | 'write' | 'manage-members' | 'manage-workspace' | 'manage-instance';

export class AccessControlError extends Error {
  constructor(message: string, readonly statusCode: 400 | 401 | 403 | 404 | 409 | 503, options?: ErrorOptions) {
    super(message, options);
    this.name = 'AccessControlError';
  }
}

export type RequestIdentityProvider = (request: IncomingMessage) => Promise<RequestIdentity | undefined>;

/** 本地阶段使用服务端固定身份，云端部署可注册验证会话或访问令牌的实现。 */
let requestIdentityProvider: RequestIdentityProvider = async () => ({ userId: 'local-user', isInstanceAdmin: true });

export function registerRequestIdentityProvider(provider: RequestIdentityProvider): void {
  requestIdentityProvider = provider;
}

/** 服务端身份提供器确认用户后可幂等同步到用户目录，不采信客户端提交的用户标识。 */
export async function resolveAuthenticatedIdentity(request: IncomingMessage): Promise<RequestIdentity> {
  const identity = await requestIdentityProvider(request);
  if (!identity) throw new AccessControlError('请求未通过身份认证', 401);
  const userId = identity.userId.trim();
  if (!userId || userId.length > 200 || /[\u0000-\u001f\u007f]/u.test(userId)) {
    throw new AccessControlError('身份提供器返回的用户标识无效', 401);
  }
  const displayName = typeof identity.displayName === 'string' && identity.displayName.trim()
    ? identity.displayName.trim().slice(0, 120)
    : userId;
  const user = await userRepository.ensure({ id: userId, displayName });
  if (user.status !== 'active') throw new AccessControlError('当前用户已停用', 401);
  await workspaceRepository.ensurePersonalWorkspace(user.id);
  return { userId: user.id, displayName: user.displayName, isInstanceAdmin: identity.isInstanceAdmin === true };
}

/** 只接受服务器身份提供器给出的用户 ID，工作区请求头仅用于选择并随后校验成员资格。 */
export async function resolveRequestContext(request: IncomingMessage): Promise<RequestContext> {
  const identity = await resolveAuthenticatedIdentity(request);
  const requestedWorkspaceId = request.headers['x-workspace-id'];
  if (Array.isArray(requestedWorkspaceId) || (requestedWorkspaceId && requestedWorkspaceId.length > 200)) {
    throw new AccessControlError('工作区标识无效', 400);
  }
  const workspaceId = requestedWorkspaceId || 'default';
  const membership = await workspaceRepository.findMembership(workspaceId, identity.userId);
  const requestPath = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`).pathname;
  const isSyncSubmitRequest = request.method === 'POST' && requestPath === '/api/sync/submit';
  const syncWorkspaceBootstrap = !membership && !(await workspaceRepository.findById(workspaceId)) && isSyncSubmitRequest;
  const isSyncDeviceAccountRequest = (request.method === 'GET' && requestPath === '/api/sync/devices')
    || (request.method === 'POST' && /^\/api\/sync\/devices\/[^/]+\/trust$/u.test(requestPath))
    || (request.method === 'DELETE' && /^\/api\/sync\/devices\/[^/]+$/u.test(requestPath));
  if (!membership && !syncWorkspaceBootstrap && !isSyncDeviceAccountRequest) throw new AccessControlError('当前用户无权访问此工作区', 403);
  const role = membership?.role ?? 'owner';
  const rawDeviceId = request.headers['x-sync-device-id'];
  if (Array.isArray(rawDeviceId) || (rawDeviceId !== undefined && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(rawDeviceId))) {
    throw new AccessControlError('同步设备标识无效', 400);
  }
  if (!rawDeviceId) return { userId: identity.userId, workspaceId, role, isInstanceAdmin: identity.isInstanceAdmin === true, ...(syncWorkspaceBootstrap ? { syncWorkspaceBootstrap: true } : {}) };
  const rawDeviceName = request.headers['x-sync-device-name'];
  if (Array.isArray(rawDeviceName) || (rawDeviceName !== undefined && (rawDeviceName.length > 100 || /[\u0000-\u001f\u007f]/u.test(rawDeviceName)))) {
    throw new AccessControlError('同步设备名称无效', 400);
  }
  let device: SyncDeviceRecord;
  try {
    device = await syncDeviceRepository.observe({
      id: rawDeviceId,
      userId: identity.userId,
      name: rawDeviceName?.trim() || 'Knowria 客户端',
      observedAt: new Date().toISOString(),
    });
  } catch (error) {
    throw new AccessControlError('登记同步设备失败，请检查设备标识是否有效', 409, { cause: error });
  }
  return {
    userId: identity.userId,
    workspaceId,
    role,
    isInstanceAdmin: identity.isInstanceAdmin === true,
    ...(syncWorkspaceBootstrap ? { syncWorkspaceBootstrap: true } : {}),
    syncDeviceId: device.id,
    syncDeviceStatus: device.status,
  };
}

const ROLE_ACTIONS: Record<WorkspaceRole, ReadonlySet<WorkspaceAction>> = {
  owner: new Set(['read', 'write', 'manage-members', 'manage-workspace']),
  admin: new Set(['read', 'write', 'manage-members']),
  member: new Set(['read', 'write']),
  viewer: new Set(['read']),
};

export function authorizeWorkspaceAction(context: RequestContext, action: WorkspaceAction): void {
  if (action === 'manage-instance') {
    if (context.isInstanceAdmin) return;
    throw new AccessControlError('当前身份无权管理此 Knowria 实例', 403);
  }
  if (!ROLE_ACTIONS[context.role].has(action)) {
    throw new AccessControlError(`工作区角色 ${context.role} 无权执行操作 ${action}`, 403);
  }
}

/** 在读取知识库或其文档前核对工作区归属和角色，缺失资源统一返回未找到。 */
export async function assertKnowledgeBaseAccess(context: RequestContext, knowledgeBaseId: string, action: WorkspaceAction = 'read'): Promise<void> {
  const knowledgeBase = await knowledgeBaseRepository.findById(knowledgeBaseId);
  if (!knowledgeBase || knowledgeBase.workspaceId !== context.workspaceId) {
    throw new AccessControlError('知识库不存在', 404);
  }
  if (action === 'manage-instance' || action === 'manage-members' || action === 'manage-workspace') {
    authorizeWorkspaceAction(context, action);
    return;
  }
  if (context.isInstanceAdmin || context.role === 'owner' || context.role === 'admin') {
    authorizeWorkspaceAction(context, action);
    return;
  }
  const permission = await knowledgeBaseAccessRepository.findPermission(knowledgeBaseId, context.userId);
  if (!permission) {
    authorizeWorkspaceAction(context, action);
    return;
  }
  if (permission.permission === 'blocked') throw new AccessControlError('当前身份无权访问此知识库', 403);
  if (action === 'write' && permission.permission !== 'editor') {
    throw new AccessControlError('当前身份只有此知识库的只读权限', 403);
  }
}

export async function assertDocumentAccess(context: RequestContext, documentId: string, action: WorkspaceAction = 'read'): Promise<void> {
  const document = await documentRepository.findById(documentId);
  if (!document) throw new AccessControlError('文档不存在', 404);
  await assertKnowledgeBaseAccess(context, document.knowledgeBaseId, action);
}
