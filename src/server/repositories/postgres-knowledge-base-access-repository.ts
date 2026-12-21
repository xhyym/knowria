import { and, desc, eq } from 'drizzle-orm';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { KnowledgeBasePermission, KnowledgeBasePermissionRecord, KnowledgeBaseShareLinkRecord } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { PostgresDrizzleDatabase } from '../database/postgres-drizzle.ts';
import { knowledgeBasePermissions, knowledgeBaseShareLinks } from '../database/schema/postgres.ts';
import { appendPostgresSyncChange } from './postgres-sync-change.ts';
import type { KnowledgeBaseAccessRepository, StoredKnowledgeBaseShareLink } from './knowledge-base-access-repository.ts';
import { createKnowledgeBasePermissionEntityId } from '../sync/knowledge-base-permission.ts';

function mapPermission(row: typeof knowledgeBasePermissions.$inferSelect): KnowledgeBasePermissionRecord {
  return {
    knowledgeBaseId: row.knowledgeBaseId,
    userId: row.userId,
    permission: row.permission as KnowledgeBasePermission,
    updatedAt: row.updatedAt,
  };
}

function mapShareLink(row: typeof knowledgeBaseShareLinks.$inferSelect): StoredKnowledgeBaseShareLink {
  return {
    id: row.id,
    knowledgeBaseId: row.knowledgeBaseId,
    tokenHash: row.tokenHash,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    lastUsedAt: row.lastUsedAt,
  };
}

function exposeShareLink(row: StoredKnowledgeBaseShareLink): KnowledgeBaseShareLinkRecord {
  return {
    id: row.id,
    knowledgeBaseId: row.knowledgeBaseId,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    lastUsedAt: row.lastUsedAt,
  };
}

/** 通过 PostgreSQL + Drizzle 持久化知识库例外权限和分享链接。 */
export class PostgresKnowledgeBaseAccessRepository implements KnowledgeBaseAccessRepository {
  constructor(private readonly database: PostgresDrizzleDatabase) {}

  async findPermission(knowledgeBaseId: string, userId: string): Promise<KnowledgeBasePermissionRecord | undefined> {
    try {
      const [row] = await this.database.select().from(knowledgeBasePermissions).where(and(
        eq(knowledgeBasePermissions.knowledgeBaseId, knowledgeBaseId),
        eq(knowledgeBasePermissions.userId, userId),
      )).limit(1);
      return row ? mapPermission(row) : undefined;
    } catch (error) {
      throw new Error(`读取知识库成员权限失败：${knowledgeBaseId}/${userId}`, { cause: error });
    }
  }

  async listPermissions(knowledgeBaseId: string): Promise<KnowledgeBasePermissionRecord[]> {
    try {
      return (await this.database.select().from(knowledgeBasePermissions)
        .where(eq(knowledgeBasePermissions.knowledgeBaseId, knowledgeBaseId))).map(mapPermission);
    } catch (error) {
      throw new Error(`列出知识库成员权限失败：${knowledgeBaseId}`, { cause: error });
    }
  }

  async listPermissionsForUser(userId: string): Promise<KnowledgeBasePermissionRecord[]> {
    try {
      return (await this.database.select().from(knowledgeBasePermissions)
        .where(eq(knowledgeBasePermissions.userId, userId))).map(mapPermission);
    } catch (error) {
      throw new Error(`列出用户的知识库例外权限失败：${userId}`, { cause: error });
    }
  }

  async setPermission(knowledgeBaseId: string, userId: string, permission: KnowledgeBasePermission, workspaceId: string): Promise<KnowledgeBasePermissionRecord> {
    const updatedAt = new Date().toISOString();
    try {
      return await this.database.transaction(async transaction => {
        const [row] = await transaction.insert(knowledgeBasePermissions).values({ knowledgeBaseId, userId, permission, updatedAt })
          .onConflictDoUpdate({
            target: [knowledgeBasePermissions.knowledgeBaseId, knowledgeBasePermissions.userId],
            set: { permission, updatedAt },
          }).returning();
        if (!row) throw new Error('PostgreSQL 未返回已保存的知识库成员权限');
        const entityId = createKnowledgeBasePermissionEntityId(knowledgeBaseId, userId);
        await appendPostgresSyncChange(transaction, {
          workspaceId,
          entityType: 'knowledge-base-permission',
          entityId,
          operation: 'upsert',
          data: { id: entityId, workspaceId, knowledgeBaseId, userId, permission, updatedAt },
          updatedAt,
        });
        return mapPermission(row);
      });
    } catch (error) {
      throw new Error(`保存知识库成员权限失败：${knowledgeBaseId}/${userId}`, { cause: error });
    }
  }

  async removePermission(knowledgeBaseId: string, userId: string, workspaceId: string): Promise<boolean> {
    try {
      return await this.database.transaction(async transaction => {
        const [existing] = await transaction.select({ userId: knowledgeBasePermissions.userId }).from(knowledgeBasePermissions).where(and(
          eq(knowledgeBasePermissions.knowledgeBaseId, knowledgeBaseId),
          eq(knowledgeBasePermissions.userId, userId),
        )).limit(1);
        if (!existing) return false;
        await transaction.delete(knowledgeBasePermissions).where(and(
          eq(knowledgeBasePermissions.knowledgeBaseId, knowledgeBaseId),
          eq(knowledgeBasePermissions.userId, userId),
        ));
        const updatedAt = new Date().toISOString();
        const entityId = createKnowledgeBasePermissionEntityId(knowledgeBaseId, userId);
        await appendPostgresSyncChange(transaction, {
          workspaceId,
          entityType: 'knowledge-base-permission',
          entityId,
          operation: 'upsert',
          data: { id: entityId, workspaceId, knowledgeBaseId, userId, permission: 'inherit', updatedAt },
          updatedAt,
        });
        return true;
      });
    } catch (error) {
      throw new Error(`清除知识库成员权限例外失败：${knowledgeBaseId}/${userId}`, { cause: error });
    }
  }

  async createShareLink(input: { id: string; knowledgeBaseId: string; tokenHash: string; createdBy: string; expiresAt: string | null }): Promise<StoredKnowledgeBaseShareLink> {
    const createdAt = new Date().toISOString();
    try {
      const [row] = await this.database.insert(knowledgeBaseShareLinks).values({
        ...input,
        createdAt,
        revokedAt: null,
        lastUsedAt: null,
      }).returning();
      if (!row) throw new Error('PostgreSQL 未返回已创建的知识库分享链接');
      return mapShareLink(row);
    } catch (error) {
      throw new Error(`创建知识库分享链接失败：${input.knowledgeBaseId}`, { cause: error });
    }
  }

  async listShareLinks(knowledgeBaseId: string): Promise<KnowledgeBaseShareLinkRecord[]> {
    try {
      const rows = await this.database.select().from(knowledgeBaseShareLinks)
        .where(eq(knowledgeBaseShareLinks.knowledgeBaseId, knowledgeBaseId))
        .orderBy(desc(knowledgeBaseShareLinks.createdAt));
      return rows.map(mapShareLink).map(exposeShareLink);
    } catch (error) {
      throw new Error(`列出知识库分享链接失败：${knowledgeBaseId}`, { cause: error });
    }
  }

  async findShareLinkByTokenHash(tokenHash: string): Promise<StoredKnowledgeBaseShareLink | undefined> {
    try {
      const [row] = await this.database.select().from(knowledgeBaseShareLinks)
        .where(eq(knowledgeBaseShareLinks.tokenHash, tokenHash)).limit(1);
      return row ? mapShareLink(row) : undefined;
    } catch (error) {
      throw new Error('校验知识库分享令牌失败', { cause: error });
    }
  }

  async updateShareLinkLastUsedAt(id: string, lastUsedAt: string): Promise<void> {
    try {
      await this.database.update(knowledgeBaseShareLinks).set({ lastUsedAt })
        .where(eq(knowledgeBaseShareLinks.id, id));
    } catch (error) {
      throw new Error(`更新知识库分享链接使用时间失败：${id}`, { cause: error });
    }
  }

  async revokeShareLink(knowledgeBaseId: string, id: string, revokedAt: string): Promise<KnowledgeBaseShareLinkRecord | undefined> {
    try {
      const [row] = await this.database.update(knowledgeBaseShareLinks).set({ revokedAt })
        .where(and(eq(knowledgeBaseShareLinks.id, id), eq(knowledgeBaseShareLinks.knowledgeBaseId, knowledgeBaseId)))
        .returning();
      return row ? exposeShareLink(mapShareLink(row)) : undefined;
    } catch (error) {
      throw new Error(`撤销知识库分享链接失败：${knowledgeBaseId}/${id}`, { cause: error });
    }
  }
}
