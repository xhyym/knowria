import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { sqliteDrizzle } from '../database/sqlite-drizzle.ts';
import { knowledgeBasePermissions, knowledgeBases, users, workspaceInvitations, workspaceMembers, workspaces } from '../database/schema/sqlite.ts';
import { appendConfiguredSyncChangeInTransaction } from '../database/sqlite-sync-transactions.ts';
import { createKnowledgeBasePermissionEntityId } from '../sync/knowledge-base-permission.ts';
import type {
  WorkspaceInvitationRecord,
  WorkspaceKind,
  WorkspaceMemberSummary,
  WorkspaceMembership,
  WorkspaceRecord,
  WorkspaceRepository,
  WorkspaceRole,
} from './workspace-repository.ts';

function mapWorkspace(row: typeof workspaces.$inferSelect): WorkspaceRecord {
  return { id: row.id, name: row.name, kind: row.kind as WorkspaceKind, createdBy: row.createdBy, createdAt: row.createdAt, updatedAt: row.updatedAt };
}

function mapMembership(row: typeof workspaceMembers.$inferSelect): WorkspaceMembership {
  return { workspaceId: row.workspaceId, userId: row.userId, role: row.role as WorkspaceRole, joinedAt: row.joinedAt };
}

function mapInvitation(row: typeof workspaceInvitations.$inferSelect): WorkspaceInvitationRecord {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    role: row.role as WorkspaceRole,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    ...(row.acceptedBy ? { acceptedBy: row.acceptedBy } : {}),
    ...(row.acceptedAt ? { acceptedAt: row.acceptedAt } : {}),
    ...(row.revokedAt ? { revokedAt: row.revokedAt } : {}),
  };
}

async function readDisplayName(transaction: Parameters<Parameters<typeof sqliteDrizzle.transaction>[0]>[0], userId: string): Promise<string> {
  const [user] = await transaction.select({ displayName: users.displayName }).from(users).where(eq(users.id, userId)).limit(1);
  if (!user) throw new Error(`工作区成员用户不存在：${userId}`);
  return user.displayName;
}

async function appendWorkspaceChange(transaction: Parameters<Parameters<typeof sqliteDrizzle.transaction>[0]>[0], input: {
  workspaceId: string;
  entityType: 'workspace' | 'workspace-member';
  entityId: string;
  operation: 'upsert' | 'delete';
  data?: Record<string, string>;
  updatedAt: string;
}): Promise<void> {
  // SQLite Proxy 与同步事务模块共用同一连接，日志写入参与当前事务。
  void transaction;
  appendConfiguredSyncChangeInTransaction({
    workspaceId: input.workspaceId,
    entityType: input.entityType,
    entityId: input.entityId,
    operation: input.operation,
    ...(input.data ? { data: input.data } : {}),
    updatedAt: input.updatedAt,
  });
}

/** 使用 SQLite + Drizzle 保存工作区、成员关系和一次性邀请。 */
export class SqliteWorkspaceRepository implements WorkspaceRepository {
  async listForUser(userId: string): Promise<WorkspaceRecord[]> {
    try {
      const rows = await sqliteDrizzle.select({ workspace: workspaces }).from(workspaces)
        .innerJoin(workspaceMembers, eq(workspaceMembers.workspaceId, workspaces.id))
        .where(eq(workspaceMembers.userId, userId)).orderBy(asc(workspaces.createdAt));
      return rows.map(row => mapWorkspace(row.workspace));
    } catch (error) {
      throw new Error(`读取 SQLite 用户工作区失败：${userId}`, { cause: error });
    }
  }

  async findById(id: string): Promise<WorkspaceRecord | undefined> {
    try {
      const [row] = await sqliteDrizzle.select().from(workspaces).where(eq(workspaces.id, id)).limit(1);
      return row ? mapWorkspace(row) : undefined;
    } catch (error) {
      throw new Error(`读取 SQLite 工作区失败：${id}`, { cause: error });
    }
  }

  async findMembership(workspaceId: string, userId: string): Promise<WorkspaceMembership | undefined> {
    try {
      const [row] = await sqliteDrizzle.select().from(workspaceMembers).where(and(
        eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId),
      )).limit(1);
      return row ? mapMembership(row) : undefined;
    } catch (error) {
      throw new Error(`读取 SQLite 工作区成员失败：${workspaceId}/${userId}`, { cause: error });
    }
  }

  async listMembers(workspaceId: string): Promise<WorkspaceMemberSummary[]> {
    try {
      const rows = await sqliteDrizzle.select({
        workspaceId: workspaceMembers.workspaceId,
        userId: workspaceMembers.userId,
        role: workspaceMembers.role,
        joinedAt: workspaceMembers.joinedAt,
        displayName: users.displayName,
        status: users.status,
      }).from(workspaceMembers).innerJoin(users, eq(users.id, workspaceMembers.userId))
        .where(eq(workspaceMembers.workspaceId, workspaceId))
        .orderBy(sql`CASE ${workspaceMembers.role} WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END`, asc(users.displayName));
      return rows.map(row => ({ ...row, role: row.role as WorkspaceRole, status: row.status as WorkspaceMemberSummary['status'] }));
    } catch (error) {
      throw new Error(`读取 SQLite 工作区成员列表失败：${workspaceId}`, { cause: error });
    }
  }

  async create(input: { id: string; name: string; kind: WorkspaceKind; createdBy: string }): Promise<WorkspaceRecord> {
    const timestamp = new Date().toISOString();
    try {
      return await sqliteDrizzle.transaction(async transaction => {
        await transaction.insert(workspaces).values({ ...input, createdAt: timestamp, updatedAt: timestamp });
        await transaction.insert(workspaceMembers).values({ workspaceId: input.id, userId: input.createdBy, role: 'owner', joinedAt: timestamp });
        await appendWorkspaceChange(transaction, {
          workspaceId: input.id, entityType: 'workspace', entityId: input.id, operation: 'upsert', updatedAt: timestamp,
          data: { id: input.id, workspaceId: input.id, name: input.name, kind: input.kind, createdBy: input.createdBy, createdAt: timestamp, updatedAt: timestamp },
        });
        await appendWorkspaceChange(transaction, {
          workspaceId: input.id, entityType: 'workspace-member', entityId: `${input.id}:${input.createdBy}`, operation: 'upsert', updatedAt: timestamp,
          data: { workspaceId: input.id, userId: input.createdBy, displayName: await readDisplayName(transaction, input.createdBy), role: 'owner', joinedAt: timestamp },
        });
        return mapWorkspace({ id: input.id, name: input.name, kind: input.kind, createdBy: input.createdBy, createdAt: timestamp, updatedAt: timestamp });
      });
    } catch (error) {
      throw new Error(`创建 SQLite 工作区失败：${input.id}`, { cause: error });
    }
  }

  async ensurePersonalWorkspace(userId: string): Promise<WorkspaceRecord> {
    try {
      return await sqliteDrizzle.transaction(async transaction => {
        const [existing] = await transaction.select({ workspace: workspaces }).from(workspaces)
          .innerJoin(workspaceMembers, eq(workspaceMembers.workspaceId, workspaces.id))
          .where(and(eq(workspaceMembers.userId, userId), eq(workspaceMembers.role, 'owner'), eq(workspaces.kind, 'personal'), eq(workspaces.createdBy, userId)))
          .orderBy(asc(workspaces.createdAt)).limit(1);
        if (existing) return mapWorkspace(existing.workspace);
        const id = `personal-${randomUUID()}`;
        const timestamp = new Date().toISOString();
        await transaction.insert(workspaces).values({ id, name: '个人工作区', kind: 'personal', createdBy: userId, createdAt: timestamp, updatedAt: timestamp });
        await transaction.insert(workspaceMembers).values({ workspaceId: id, userId, role: 'owner', joinedAt: timestamp });
        await appendWorkspaceChange(transaction, {
          workspaceId: id, entityType: 'workspace', entityId: id, operation: 'upsert', updatedAt: timestamp,
          data: { id, workspaceId: id, name: '个人工作区', kind: 'personal', createdBy: userId, createdAt: timestamp, updatedAt: timestamp },
        });
        await appendWorkspaceChange(transaction, {
          workspaceId: id, entityType: 'workspace-member', entityId: `${id}:${userId}`, operation: 'upsert', updatedAt: timestamp,
          data: { workspaceId: id, userId, displayName: await readDisplayName(transaction, userId), role: 'owner', joinedAt: timestamp },
        });
        return mapWorkspace({ id, name: '个人工作区', kind: 'personal', createdBy: userId, createdAt: timestamp, updatedAt: timestamp });
      });
    } catch (error) {
      throw new Error(`确保 SQLite 个人工作区失败：${userId}`, { cause: error });
    }
  }

  async setMemberRole(workspaceId: string, userId: string, role: WorkspaceRole): Promise<void> {
    try {
      await sqliteDrizzle.transaction(async transaction => {
        const [current] = await transaction.select().from(workspaceMembers).where(and(
          eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId),
        )).limit(1);
        if (current?.role === 'owner' && role !== 'owner') {
          const owners = await transaction.select({ userId: workspaceMembers.userId }).from(workspaceMembers).where(and(
            eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.role, 'owner'),
          ));
          if (owners.length <= 1) throw new Error(`无法移除工作区唯一所有者：${workspaceId}`);
        }
        const timestamp = new Date().toISOString();
        await transaction.insert(workspaceMembers).values({ workspaceId, userId, role, joinedAt: timestamp })
          .onConflictDoUpdate({ target: [workspaceMembers.workspaceId, workspaceMembers.userId], set: { role } });
        await appendWorkspaceChange(transaction, {
          workspaceId, entityType: 'workspace-member', entityId: `${workspaceId}:${userId}`, operation: 'upsert', updatedAt: timestamp,
          data: { workspaceId, userId, displayName: await readDisplayName(transaction, userId), role, joinedAt: current?.joinedAt ?? timestamp },
        });
      });
    } catch (error) {
      throw new Error(`更新 SQLite 工作区成员角色失败：${workspaceId}/${userId}`, { cause: error });
    }
  }

  async removeMember(workspaceId: string, userId: string): Promise<boolean> {
    try {
      return await sqliteDrizzle.transaction(async transaction => {
        const [current] = await transaction.select().from(workspaceMembers).where(and(
          eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId),
        )).limit(1);
        if (!current) return false;
        if (current.role === 'owner') {
          const owners = await transaction.select({ userId: workspaceMembers.userId }).from(workspaceMembers).where(and(
            eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.role, 'owner'),
          ));
          if (owners.length <= 1) throw new Error(`无法移除工作区唯一所有者：${workspaceId}`);
        }
        const timestamp = new Date().toISOString();
        await appendWorkspaceChange(transaction, { workspaceId, entityType: 'workspace-member', entityId: `${workspaceId}:${userId}`, operation: 'delete', updatedAt: timestamp });
        const permissions = await transaction.select({ knowledgeBaseId: knowledgeBasePermissions.knowledgeBaseId })
          .from(knowledgeBasePermissions).innerJoin(knowledgeBases, eq(knowledgeBases.id, knowledgeBasePermissions.knowledgeBaseId))
          .where(and(eq(knowledgeBases.workspaceId, workspaceId), eq(knowledgeBasePermissions.userId, userId)));
        for (const item of permissions) {
          const entityId = createKnowledgeBasePermissionEntityId(item.knowledgeBaseId, userId);
          appendConfiguredSyncChangeInTransaction({
            workspaceId,
            entityType: 'knowledge-base-permission',
            entityId,
            operation: 'upsert',
            data: { id: entityId, workspaceId, knowledgeBaseId: item.knowledgeBaseId, userId, permission: 'inherit', updatedAt: timestamp },
            updatedAt: timestamp,
          });
          await transaction.delete(knowledgeBasePermissions).where(and(
            eq(knowledgeBasePermissions.knowledgeBaseId, item.knowledgeBaseId),
            eq(knowledgeBasePermissions.userId, userId),
          ));
        }
        const removed = await transaction.delete(workspaceMembers).where(and(
          eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId),
        )).returning({ userId: workspaceMembers.userId });
        return removed.length > 0;
      });
    } catch (error) {
      throw new Error(`移除 SQLite 工作区成员失败：${workspaceId}/${userId}`, { cause: error });
    }
  }

  async createInvitation(input: { id: string; workspaceId: string; tokenHash: string; role: WorkspaceRole; createdBy: string; expiresAt: string }): Promise<WorkspaceInvitationRecord> {
    const createdAt = new Date().toISOString();
    try {
      return await sqliteDrizzle.transaction(async transaction => {
        const [workspace] = await transaction.select({ kind: workspaces.kind }).from(workspaces).where(eq(workspaces.id, input.workspaceId)).limit(1);
        if (workspace?.kind !== 'team') throw new Error(`只能为团队工作区创建邀请：${input.workspaceId}`);
        await transaction.insert(workspaceInvitations).values({ ...input, createdAt });
        const [row] = await transaction.select().from(workspaceInvitations).where(eq(workspaceInvitations.id, input.id)).limit(1);
        if (!row) throw new Error('工作区邀请写入后无法读取');
        return mapInvitation(row);
      });
    } catch (error) {
      throw new Error(`创建 SQLite 工作区邀请失败：${input.id}`, { cause: error });
    }
  }

  async findInvitation(workspaceId: string, invitationId: string): Promise<WorkspaceInvitationRecord | undefined> {
    try {
      const [row] = await sqliteDrizzle.select().from(workspaceInvitations).where(and(
        eq(workspaceInvitations.id, invitationId), eq(workspaceInvitations.workspaceId, workspaceId),
      )).limit(1);
      return row ? mapInvitation(row) : undefined;
    } catch (error) {
      throw new Error(`读取 SQLite 工作区邀请失败：${workspaceId}/${invitationId}`, { cause: error });
    }
  }

  async listInvitations(workspaceId: string): Promise<WorkspaceInvitationRecord[]> {
    try {
      return (await sqliteDrizzle.select().from(workspaceInvitations).where(eq(workspaceInvitations.workspaceId, workspaceId)).orderBy(desc(workspaceInvitations.createdAt))).map(mapInvitation);
    } catch (error) {
      throw new Error(`读取 SQLite 工作区邀请列表失败：${workspaceId}`, { cause: error });
    }
  }

  async revokeInvitation(workspaceId: string, invitationId: string): Promise<boolean> {
    try {
      const updated = await sqliteDrizzle.update(workspaceInvitations).set({ revokedAt: new Date().toISOString() }).where(and(
        eq(workspaceInvitations.id, invitationId), eq(workspaceInvitations.workspaceId, workspaceId),
        sql`${workspaceInvitations.acceptedAt} IS NULL`, sql`${workspaceInvitations.revokedAt} IS NULL`,
      )).returning({ id: workspaceInvitations.id });
      return updated.length > 0;
    } catch (error) {
      throw new Error(`撤销 SQLite 工作区邀请失败：${workspaceId}/${invitationId}`, { cause: error });
    }
  }

  async acceptInvitation(tokenHash: string, userId: string): Promise<{ workspaceId: string; role: WorkspaceRole } | undefined> {
    const timestamp = new Date().toISOString();
    try {
      return await sqliteDrizzle.transaction(async transaction => {
        const [invitation] = await transaction.select().from(workspaceInvitations).where(eq(workspaceInvitations.tokenHash, tokenHash)).limit(1);
        if (!invitation || invitation.acceptedAt || invitation.revokedAt || invitation.expiresAt <= timestamp) return undefined;
        const [workspace] = await transaction.select({ kind: workspaces.kind }).from(workspaces).where(eq(workspaces.id, invitation.workspaceId)).limit(1);
        if (workspace?.kind !== 'team') return undefined;
        const [existing] = await transaction.select({ userId: workspaceMembers.userId }).from(workspaceMembers).where(and(
          eq(workspaceMembers.workspaceId, invitation.workspaceId), eq(workspaceMembers.userId, userId),
        )).limit(1);
        if (existing) return undefined;
        await transaction.insert(workspaceMembers).values({ workspaceId: invitation.workspaceId, userId, role: invitation.role, joinedAt: timestamp });
        await transaction.update(workspaceInvitations).set({ acceptedBy: userId, acceptedAt: timestamp }).where(and(
          eq(workspaceInvitations.id, invitation.id), sql`${workspaceInvitations.acceptedAt} IS NULL`, sql`${workspaceInvitations.revokedAt} IS NULL`,
        ));
        await appendWorkspaceChange(transaction, {
          workspaceId: invitation.workspaceId, entityType: 'workspace-member', entityId: `${invitation.workspaceId}:${userId}`, operation: 'upsert', updatedAt: timestamp,
          data: { workspaceId: invitation.workspaceId, userId, displayName: await readDisplayName(transaction, userId), role: invitation.role, joinedAt: timestamp },
        });
        return { workspaceId: invitation.workspaceId, role: invitation.role as WorkspaceRole };
      });
    } catch (error) {
      throw new Error(`接受 SQLite 工作区邀请失败：${userId}`, { cause: error });
    }
  }
}
