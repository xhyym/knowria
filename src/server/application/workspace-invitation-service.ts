import { createHash, randomBytes, randomUUID } from 'node:crypto';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { AccessControlError, authorizeWorkspaceAction } from './access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { workspaceRepository } from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { WorkspaceInvitationRecord, WorkspaceRole } from '../repositories/workspace-repository.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { RequestContext, RequestIdentity } from './access-control-service.ts';

export interface WorkspaceInvitationSummary extends WorkspaceInvitationRecord {
  status: 'pending' | 'accepted' | 'expired' | 'revoked';
}

function invitationStatus(invitation: WorkspaceInvitationRecord, now = Date.now()): WorkspaceInvitationSummary['status'] {
  if (invitation.revokedAt) return 'revoked';
  if (invitation.acceptedAt) return 'accepted';
  if (Date.parse(invitation.expiresAt) <= now) return 'expired';
  return 'pending';
}

function summarizeInvitation(invitation: WorkspaceInvitationRecord): WorkspaceInvitationSummary {
  return { ...invitation, status: invitationStatus(invitation) };
}

function hashInvitationToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

async function requireTeamWorkspace(workspaceId: string): Promise<void> {
  const workspace = await workspaceRepository.findById(workspaceId);
  if (!workspace || workspace.kind !== 'team') throw new AccessControlError('只能在团队工作区管理邀请', 404);
}

/** 为当前工作区创建限时邀请，数据库只保存令牌摘要，明文只返回本次响应。 */
export async function createWorkspaceInvitation(input: { workspaceId: string; role: WorkspaceRole; expiresInDays?: number }, context: RequestContext): Promise<{ invitation: WorkspaceInvitationSummary; token: string }> {
  if (input.workspaceId !== context.workspaceId) throw new AccessControlError('工作区不存在', 404);
  authorizeWorkspaceAction(context, 'manage-members');
  await requireTeamWorkspace(input.workspaceId);
  if (!['owner', 'admin', 'member', 'viewer'].includes(input.role)) throw new AccessControlError('邀请角色无效', 400);
  if (context.role !== 'owner' && ['owner', 'admin'].includes(input.role)) {
    throw new AccessControlError('管理员只能邀请普通成员和只读成员', 403);
  }
  const expiresInDays = input.expiresInDays ?? 7;
  if (!Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > 30) {
    throw new AccessControlError('邀请有效期必须是 1 到 30 天', 400);
  }
  const token = randomBytes(32).toString('base64url');
  const invitation = await workspaceRepository.createInvitation({
    id: randomUUID(), workspaceId: input.workspaceId, tokenHash: hashInvitationToken(token),
    role: input.role, createdBy: context.userId, expiresAt: new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000).toISOString(),
  });
  return { invitation: summarizeInvitation(invitation), token };
}

export async function listWorkspaceInvitations(workspaceId: string, context: RequestContext): Promise<WorkspaceInvitationSummary[]> {
  if (workspaceId !== context.workspaceId) throw new AccessControlError('工作区不存在', 404);
  authorizeWorkspaceAction(context, 'manage-members');
  await requireTeamWorkspace(workspaceId);
  return (await workspaceRepository.listInvitations(workspaceId)).map(summarizeInvitation);
}

export async function revokeWorkspaceInvitation(workspaceId: string, invitationId: string, context: RequestContext): Promise<boolean> {
  if (workspaceId !== context.workspaceId) throw new AccessControlError('工作区不存在', 404);
  authorizeWorkspaceAction(context, 'manage-members');
  await requireTeamWorkspace(workspaceId);
  const invitation = await workspaceRepository.findInvitation(workspaceId, invitationId);
  if (!invitation) return false;
  if (context.role !== 'owner' && ['owner', 'admin'].includes(invitation.role)) {
    throw new AccessControlError('管理员不能撤销所有者或管理员邀请', 403);
  }
  return workspaceRepository.revokeInvitation(workspaceId, invitationId);
}

/** 已认证身份接受一次性邀请，令牌只按摘要查询并由数据库事务原子消费。 */
export async function acceptWorkspaceInvitation(tokenValue: unknown, identity: RequestIdentity): Promise<{ workspaceId: string; role: WorkspaceRole }> {
  if (typeof tokenValue !== 'string' || !/^[A-Za-z0-9_-]{43}$/u.test(tokenValue)) {
    throw new AccessControlError('邀请链接无效或已失效', 404);
  }
  const accepted = await workspaceRepository.acceptInvitation(hashInvitationToken(tokenValue), identity.userId);
  if (!accepted) throw new AccessControlError('邀请链接无效、已过期、已撤销或已经使用', 404);
  return accepted;
}
