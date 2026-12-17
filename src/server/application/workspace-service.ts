import { randomUUID } from 'node:crypto';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { AccessControlError, authorizeWorkspaceAction } from './access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { userRepository, workspaceRepository } from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { RequestContext } from './access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { WorkspaceMemberSummary, WorkspaceRecord, WorkspaceRole } from '../repositories/workspace-repository.ts';
import type { RequestIdentity } from './access-control-service.ts';

/** 列出已认证用户可以选择的工作区，允许新用户在选定工作区前先发现自己的空间。 */
export async function listAvailableWorkspaces(identity: RequestIdentity): Promise<Array<WorkspaceRecord & { role: WorkspaceRole }>> {
  const workspaces = await workspaceRepository.listForUser(identity.userId);
  const available: Array<WorkspaceRecord & { role: WorkspaceRole }> = [];
  for (const workspace of workspaces) {
    const membership = await workspaceRepository.findMembership(workspace.id, identity.userId);
    if (membership) available.push({ ...workspace, role: membership.role });
  }
  return available;
}

function assertCurrentWorkspace(workspaceId: string, context: RequestContext): void {
  if (workspaceId !== context.workspaceId) throw new AccessControlError('工作区不存在', 404);
}

/** 创建团队工作区，并在同一事务中将创建者设为所有者。 */
export async function createTeamWorkspace(input: unknown, context: RequestContext): Promise<WorkspaceRecord> {
  authorizeWorkspaceAction(context, 'manage-workspace');
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const name = typeof source.name === 'string' ? source.name.trim() : '';
  if (!name || name.length > 100) throw new AccessControlError('团队工作区名称不能为空且不能超过 100 个字符', 400);
  return workspaceRepository.create({ id: `workspace-${randomUUID()}`, name, kind: 'team', createdBy: context.userId });
}

export async function listCurrentWorkspaceMembers(workspaceId: string, context: RequestContext): Promise<Array<WorkspaceMemberSummary & { isCurrentUser: boolean }>> {
  assertCurrentWorkspace(workspaceId, context);
  authorizeWorkspaceAction(context, 'read');
  return (await workspaceRepository.listMembers(workspaceId)).map(member => ({
    ...member,
    isCurrentUser: member.userId === context.userId,
  }));
}

/** 仅所有者可授予所有者或管理员角色，管理员只能管理普通成员和只读成员。 */
export async function setWorkspaceMemberRole(workspaceId: string, userId: string, role: WorkspaceRole, context: RequestContext): Promise<Array<WorkspaceMemberSummary & { isCurrentUser: boolean }>> {
  assertCurrentWorkspace(workspaceId, context);
  authorizeWorkspaceAction(context, 'manage-members');
  const user = await userRepository.findById(userId);
  if (!user || user.status !== 'active') throw new AccessControlError('用户不存在或已停用', 404);
  if (!['owner', 'admin', 'member', 'viewer'].includes(role)) throw new AccessControlError('工作区角色无效', 400);
  const currentRole = (await workspaceRepository.findMembership(workspaceId, userId))?.role;
  if (context.role !== 'owner' && (role === 'owner' || role === 'admin' || currentRole === 'owner' || currentRole === 'admin')) {
    throw new AccessControlError('管理员只能管理普通成员和只读成员', 403);
  }
  if (currentRole === 'owner' && role !== 'owner' && (await workspaceRepository.listMembers(workspaceId)).filter(member => member.role === 'owner').length <= 1) {
    throw new AccessControlError('工作区至少需要保留一位所有者', 409);
  }
  try {
    await workspaceRepository.setMemberRole(workspaceId, userId, role);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('无法移除工作区唯一所有者：')) {
      throw new AccessControlError('工作区至少需要保留一位所有者', 409, { cause: error });
    }
    throw error;
  }
  return listCurrentWorkspaceMembers(workspaceId, context);
}

/** 管理员只能移除普通成员，所有者可管理其他所有者但不能移除最后一位所有者。 */
export async function removeWorkspaceMember(workspaceId: string, userId: string, context: RequestContext): Promise<boolean> {
  assertCurrentWorkspace(workspaceId, context);
  authorizeWorkspaceAction(context, 'manage-members');
  const target = await workspaceRepository.findMembership(workspaceId, userId);
  if (!target) return false;
  if (context.role !== 'owner' && (target.role === 'owner' || target.role === 'admin')) {
    throw new AccessControlError('管理员不能移除所有者或其他管理员', 403);
  }
  if (target.role === 'owner' && (await workspaceRepository.listMembers(workspaceId)).filter(member => member.role === 'owner').length <= 1) {
    throw new AccessControlError('工作区至少需要保留一位所有者', 409);
  }
  try {
    return await workspaceRepository.removeMember(workspaceId, userId);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('无法移除工作区唯一所有者：')) {
      throw new AccessControlError('工作区至少需要保留一位所有者', 409, { cause: error });
    }
    throw error;
  }
}
