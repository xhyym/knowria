import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { PostgresDrizzleDatabase } from '../database/postgres-drizzle.ts';
import { knowledgeBasePermissions, knowledgeBases, users, workspaceInvitations, workspaceMembers, workspaces } from '../database/schema/postgres.ts';
import type {
  WorkspaceInvitationRecord,
  WorkspaceKind,
  WorkspaceMemberSummary,
  WorkspaceMembership,
  WorkspaceRecord,
  WorkspaceRepository,
  WorkspaceRole,
} from './workspace-repository.ts';
import { appendPostgresSyncChange } from './postgres-sync-change.ts';
import { createKnowledgeBasePermissionEntityId } from '../sync/knowledge-base-permission.ts';

function mapWorkspace(row: typeof workspaces.$inferSelect): WorkspaceRecord {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind as WorkspaceKind,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapMembership(row: typeof workspaceMembers.$inferSelect): WorkspaceMembership {
  return {
    workspaceId: row.workspaceId,
    userId: row.userId,
    role: row.role as WorkspaceRole,
    joinedAt: row.joinedAt,
  };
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

/** 通过 PostgreSQL + Drizzle 实现云端工作区、成员关系和一次性邀请。 */
export class PostgresWorkspaceRepository implements WorkspaceRepository {
  constructor(private readonly database: PostgresDrizzleDatabase) {}

  async listForUser(userId: string): Promise<WorkspaceRecord[]> {
    try {
      const rows = await this.database.select({ workspace: workspaces }).from(workspaces)
        .innerJoin(workspaceMembers, eq(workspaceMembers.workspaceId, workspaces.id))
        .where(eq(workspaceMembers.userId, userId)).orderBy(asc(workspaces.createdAt));
      return rows.map(row => mapWorkspace(row.workspace));
    } catch (error) {
      throw new Error(`读取 PostgreSQL 用户工作区失败：${userId}`, { cause: error });
    }
  }

  async findById(id: string): Promise<WorkspaceRecord | undefined> {
    try {
      const [row] = await this.database.select().from(workspaces).where(eq(workspaces.id, id)).limit(1);
      return row ? mapWorkspace(row) : undefined;
    } catch (error) {
      throw new Error(`读取 PostgreSQL 工作区失败：${id}`, { cause: error });
    }
  }

  async findMembership(workspaceId: string, userId: string): Promise<WorkspaceMembership | undefined> {
    try {
      const [row] = await this.database.select().from(workspaceMembers).where(and(
        eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId),
      )).limit(1);
      return row ? mapMembership(row) : undefined;
    } catch (error) {
      throw new Error(`读取 PostgreSQL 工作区成员失败：${workspaceId}/${userId}`, { cause: error });
    }
  }

  async listMembers(workspaceId: string): Promise<WorkspaceMemberSummary[]> {
    try {
      const rows = await this.database.select({
        workspaceId: workspaceMembers.workspaceId,
        userId: workspaceMembers.userId,
        role: workspaceMembers.role,
        joinedAt: workspaceMembers.joinedAt,
        displayName: users.displayName,
        status: users.status,
      }).from(workspaceMembers).innerJoin(users, eq(users.id, workspaceMembers.userId))
        .where(eq(workspaceMembers.workspaceId, workspaceId))
        .orderBy(sql`CASE ${workspaceMembers.role} WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END`, asc(users.displayName));
      return rows.map(row => ({
        workspaceId: row.workspaceId,
        userId: row.userId,
        role: row.role as WorkspaceRole,
        joinedAt: row.joinedAt,
        displayName: row.displayName,
        status: row.status as WorkspaceMemberSummary['status'],
      }));
    } catch (error) {
      throw new Error(`读取 PostgreSQL 工作区成员列表失败：${workspaceId}`, { cause: error });
    }
  }

  async create(input: { id: string; name: string; kind: WorkspaceKind; createdBy: string }): Promise<WorkspaceRecord> {
    const timestamp = new Date().toISOString();
    try {
      return await this.database.transaction(async transaction => {
        const [created] = await transaction.insert(workspaces).values({ ...input, createdAt: timestamp, updatedAt: timestamp }).returning();
        if (!created) throw new Error('INSERT RETURNING 未返回工作区');
        await transaction.insert(workspaceMembers).values({ workspaceId: input.id, userId: input.createdBy, role: 'owner', joinedAt: timestamp });
        await appendPostgresSyncChange(transaction, {
          workspaceId: input.id, entityType: 'workspace', entityId: input.id, operation: 'upsert', updatedAt: timestamp,
          data: { id: input.id, name: input.name, kind: input.kind, createdBy: input.createdBy, createdAt: timestamp, updatedAt: timestamp },
        });
        await appendPostgresSyncChange(transaction, {
          workspaceId: input.id, entityType: 'workspace-member', entityId: `${input.id}:${input.createdBy}`, operation: 'upsert', updatedAt: timestamp,
          data: { workspaceId: input.id, userId: input.createdBy, displayName: await this.readDisplayName(transaction, input.createdBy), role: 'owner', joinedAt: timestamp },
        });
        return mapWorkspace(created);
      });
    } catch (error) {
      throw new Error(`创建 PostgreSQL 工作区失败：${input.id}`, { cause: error });
    }
  }

  async ensurePersonalWorkspace(userId: string): Promise<WorkspaceRecord> {
    try {
      return await this.database.transaction(async transaction => {
        const [user] = await transaction.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
        if (!user) throw new Error(`个人工作区所属用户不存在：${userId}`);
        const [existing] = await transaction.select({ workspace: workspaces }).from(workspaces)
          .innerJoin(workspaceMembers, eq(workspaceMembers.workspaceId, workspaces.id))
          .where(and(
            eq(workspaceMembers.userId, userId), eq(workspaceMembers.role, 'owner'),
            eq(workspaces.kind, 'personal'), eq(workspaces.createdBy, userId),
          ))
          .orderBy(asc(workspaces.createdAt)).limit(1);
        if (existing) return mapWorkspace(existing.workspace);

        const id = `personal-${randomUUID()}`;
        const timestamp = new Date().toISOString();
        const [created] = await transaction.insert(workspaces).values({ id, name: '个人工作区', kind: 'personal', createdBy: userId, createdAt: timestamp, updatedAt: timestamp }).returning();
        if (!created) throw new Error(`个人工作区 INSERT RETURNING 未返回记录：${id}`);
        await transaction.insert(workspaceMembers).values({ workspaceId: id, userId, role: 'owner', joinedAt: timestamp });
        await appendPostgresSyncChange(transaction, {
          workspaceId: id, entityType: 'workspace', entityId: id, operation: 'upsert', updatedAt: timestamp,
          data: { id, name: '个人工作区', kind: 'personal', createdBy: userId, createdAt: timestamp, updatedAt: timestamp },
        });
        await appendPostgresSyncChange(transaction, {
          workspaceId: id, entityType: 'workspace-member', entityId: `${id}:${userId}`, operation: 'upsert', updatedAt: timestamp,
          data: { workspaceId: id, userId, displayName: await this.readDisplayName(transaction, userId), role: 'owner', joinedAt: timestamp },
        });
        return mapWorkspace(created);
      });
    } catch (error) {
      throw new Error(`确保 PostgreSQL 个人工作区失败：${userId}`, { cause: error });
    }
  }

  async setMemberRole(workspaceId: string, userId: string, role: WorkspaceRole): Promise<void> {
    try {
      await this.database.transaction(async transaction => {
        await this.lockWorkspace(transaction, workspaceId);
        const [current] = await transaction.select().from(workspaceMembers).where(and(
          eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId),
        )).limit(1);
        if (current?.role === 'owner' && role !== 'owner') {
          const [owners] = await transaction.select({ count: sql<number>`count(*)::int` }).from(workspaceMembers).where(and(
            eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.role, 'owner'),
          ));
          if (Number(owners?.count ?? 0) <= 1) throw new Error(`无法移除工作区唯一所有者：${workspaceId}`);
        }
        const timestamp = new Date().toISOString();
        await transaction.insert(workspaceMembers).values({ workspaceId, userId, role, joinedAt: timestamp })
          .onConflictDoUpdate({ target: [workspaceMembers.workspaceId, workspaceMembers.userId], set: { role } });
        await appendPostgresSyncChange(transaction, {
          workspaceId, entityType: 'workspace-member', entityId: `${workspaceId}:${userId}`, operation: 'upsert', updatedAt: timestamp,
          data: { workspaceId, userId, displayName: await this.readDisplayName(transaction, userId), role, joinedAt: current?.joinedAt ?? timestamp },
        });
      });
    } catch (error) {
      throw new Error(`更新 PostgreSQL 工作区成员角色失败：${workspaceId}/${userId}`, { cause: error });
    }
  }

  async removeMember(workspaceId: string, userId: string): Promise<boolean> {
    try {
      return await this.database.transaction(async transaction => {
        await this.lockWorkspace(transaction, workspaceId);
        const [current] = await transaction.select().from(workspaceMembers).where(and(
          eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId),
        )).limit(1);
        if (!current) return false;
        if (current.role === 'owner') {
          const [owners] = await transaction.select({ count: sql<number>`count(*)::int` }).from(workspaceMembers).where(and(
            eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.role, 'owner'),
          ));
          if (Number(owners?.count ?? 0) <= 1) throw new Error(`无法移除工作区唯一所有者：${workspaceId}`);
        }
        const timestamp = new Date().toISOString();
        await appendPostgresSyncChange(transaction, {
          workspaceId, entityType: 'workspace-member', entityId: `${workspaceId}:${userId}`, operation: 'delete', updatedAt: timestamp,
          data: { workspaceId, userId, displayName: await this.readDisplayName(transaction, userId), role: current.role, joinedAt: current.joinedAt },
        });
        const permissions = await transaction.select({ knowledgeBaseId: knowledgeBasePermissions.knowledgeBaseId })
          .from(knowledgeBasePermissions).innerJoin(knowledgeBases, eq(knowledgeBases.id, knowledgeBasePermissions.knowledgeBaseId))
          .where(and(eq(knowledgeBases.workspaceId, workspaceId), eq(knowledgeBasePermissions.userId, userId)));
        for (const item of permissions) {
          const entityId = createKnowledgeBasePermissionEntityId(item.knowledgeBaseId, userId);
          await appendPostgresSyncChange(transaction, {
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
        return (await transaction.delete(workspaceMembers).where(and(
          eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId),
        )).returning({ userId: workspaceMembers.userId })).length > 0;
      });
    } catch (error) {
      throw new Error(`移除 PostgreSQL 工作区成员失败：${workspaceId}/${userId}`, { cause: error });
    }
  }

  async createInvitation(input: { id: string; workspaceId: string; tokenHash: string; role: WorkspaceRole; createdBy: string; expiresAt: string }): Promise<WorkspaceInvitationRecord> {
    const createdAt = new Date().toISOString();
    try {
      return await this.database.transaction(async transaction => {
        const [workspace] = await transaction.select({ kind: workspaces.kind }).from(workspaces)
          .where(eq(workspaces.id, input.workspaceId)).for('update');
        if (workspace?.kind !== 'team') throw new Error(`只能为团队工作区创建邀请：${input.workspaceId}`);
        const [row] = await transaction.insert(workspaceInvitations).values({ ...input, createdAt }).returning();
        if (!row) throw new Error('INSERT RETURNING 未返回邀请');
        return mapInvitation(row);
      });
    } catch (error) {
      throw new Error(`创建 PostgreSQL 工作区邀请失败：${input.id}`, { cause: error });
    }
  }

  async findInvitation(workspaceId: string, invitationId: string): Promise<WorkspaceInvitationRecord | undefined> {
    try {
      const [row] = await this.database.select().from(workspaceInvitations).where(and(
        eq(workspaceInvitations.id, invitationId), eq(workspaceInvitations.workspaceId, workspaceId),
      )).limit(1);
      return row ? mapInvitation(row) : undefined;
    } catch (error) {
      throw new Error(`读取 PostgreSQL 工作区邀请失败：${workspaceId}/${invitationId}`, { cause: error });
    }
  }

  async listInvitations(workspaceId: string): Promise<WorkspaceInvitationRecord[]> {
    try {
      return (await this.database.select().from(workspaceInvitations)
        .where(eq(workspaceInvitations.workspaceId, workspaceId)).orderBy(desc(workspaceInvitations.createdAt)))
        .map(mapInvitation);
    } catch (error) {
      throw new Error(`读取 PostgreSQL 工作区邀请列表失败：${workspaceId}`, { cause: error });
    }
  }

  async revokeInvitation(workspaceId: string, invitationId: string): Promise<boolean> {
    try {
      return (await this.database.update(workspaceInvitations).set({ revokedAt: new Date().toISOString() }).where(and(
        eq(workspaceInvitations.id, invitationId), eq(workspaceInvitations.workspaceId, workspaceId),
        sql`${workspaceInvitations.acceptedAt} IS NULL`, sql`${workspaceInvitations.revokedAt} IS NULL`,
      )).returning({ id: workspaceInvitations.id })).length > 0;
    } catch (error) {
      throw new Error(`撤销 PostgreSQL 工作区邀请失败：${workspaceId}/${invitationId}`, { cause: error });
    }
  }

  async acceptInvitation(tokenHash: string, userId: string): Promise<{ workspaceId: string; role: WorkspaceRole } | undefined> {
    const timestamp = new Date().toISOString();
    try {
      return await this.database.transaction(async transaction => {
        const [invitation] = await transaction.select().from(workspaceInvitations)
          .where(eq(workspaceInvitations.tokenHash, tokenHash)).for('update');
        if (!invitation || invitation.acceptedAt || invitation.revokedAt || invitation.expiresAt <= timestamp) return undefined;
        await this.lockWorkspace(transaction, invitation.workspaceId);
        const [workspace] = await transaction.select({ kind: workspaces.kind }).from(workspaces)
          .where(eq(workspaces.id, invitation.workspaceId)).limit(1);
        if (workspace?.kind !== 'team') return undefined;
        const [member] = await transaction.insert(workspaceMembers).values({
          workspaceId: invitation.workspaceId, userId, role: invitation.role, joinedAt: timestamp,
        }).onConflictDoNothing({ target: [workspaceMembers.workspaceId, workspaceMembers.userId] }).returning();
        if (!member) return undefined;
        await transaction.update(workspaceInvitations).set({ acceptedBy: userId, acceptedAt: timestamp })
          .where(eq(workspaceInvitations.id, invitation.id));
        await appendPostgresSyncChange(transaction, {
          workspaceId: invitation.workspaceId, entityType: 'workspace-member', entityId: `${invitation.workspaceId}:${userId}`, operation: 'upsert', updatedAt: timestamp,
          data: { workspaceId: invitation.workspaceId, userId, displayName: await this.readDisplayName(transaction, userId), role: invitation.role, joinedAt: timestamp },
        });
        return { workspaceId: invitation.workspaceId, role: invitation.role as WorkspaceRole };
      });
    } catch (error) {
      throw new Error(`接受 PostgreSQL 工作区邀请失败：${userId}`, { cause: error });
    }
  }

  private async readDisplayName(transaction: Parameters<Parameters<PostgresDrizzleDatabase['transaction']>[0]>[0], userId: string): Promise<string> {
    const [user] = await transaction.select({ displayName: users.displayName }).from(users).where(eq(users.id, userId)).limit(1);
    if (!user) throw new Error(`工作区成员用户不存在：${userId}`);
    return user.displayName;
  }

  private async lockWorkspace(transaction: Parameters<Parameters<PostgresDrizzleDatabase['transaction']>[0]>[0], workspaceId: string): Promise<void> {
    await transaction.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, workspaceId)).for('update');
  }
}
