
export type WorkspaceKind = 'personal' | 'team';
export type WorkspaceRole = 'owner' | 'admin' | 'member' | 'viewer';

export interface WorkspaceRecord {
  id: string;
  name: string;
  kind: WorkspaceKind;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceMembership {
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
  joinedAt: string;
}

export interface WorkspaceMemberSummary extends WorkspaceMembership {
  displayName: string;
  status: 'active' | 'disabled';
}

export interface WorkspaceInvitationRecord {
  id: string;
  workspaceId: string;
  role: WorkspaceRole;
  createdBy: string;
  createdAt: string;
  expiresAt: string;
  acceptedBy?: string;
  acceptedAt?: string;
  revokedAt?: string;
}

/** 工作区与成员关系的持久化端口。权限判定由应用授权服务执行。 */
export interface WorkspaceRepository {
  listForUser(userId: string): Promise<WorkspaceRecord[]>;
  findById(id: string): Promise<WorkspaceRecord | undefined>;
  findMembership(workspaceId: string, userId: string): Promise<WorkspaceMembership | undefined>;
  listMembers(workspaceId: string): Promise<WorkspaceMemberSummary[]>;
  create(input: { id: string; name: string; kind: WorkspaceKind; createdBy: string }): Promise<WorkspaceRecord>;
  ensurePersonalWorkspace(userId: string): Promise<WorkspaceRecord>;
  setMemberRole(workspaceId: string, userId: string, role: WorkspaceRole): Promise<void>;
  removeMember(workspaceId: string, userId: string): Promise<boolean>;
  createInvitation(input: { id: string; workspaceId: string; tokenHash: string; role: WorkspaceRole; createdBy: string; expiresAt: string }): Promise<WorkspaceInvitationRecord>;
  findInvitation(workspaceId: string, invitationId: string): Promise<WorkspaceInvitationRecord | undefined>;
  listInvitations(workspaceId: string): Promise<WorkspaceInvitationRecord[]>;
  revokeInvitation(workspaceId: string, invitationId: string): Promise<boolean>;
  acceptInvitation(tokenHash: string, userId: string): Promise<{ workspaceId: string; role: WorkspaceRole } | undefined>;
}
