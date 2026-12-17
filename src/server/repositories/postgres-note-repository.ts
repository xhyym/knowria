import { randomUUID } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { PostgresDrizzleDatabase } from '../database/postgres-drizzle.ts';
import { notes, threads } from '../database/schema/postgres.ts';
import type { NoteItem, NoteSummaryPage } from '../../shared/contracts.ts';
import type { NoteRepository } from './note-repository.ts';
import { appendPostgresSyncChange } from './postgres-sync-change.ts';

type PostgresTransaction = Parameters<Parameters<PostgresDrizzleDatabase['transaction']>[0]>[0];

function mapNote(row: typeof notes.$inferSelect): NoteItem {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    title: row.title,
    content: row.content,
    sourceThreadId: row.sourceThreadId,
    linkedKnowledgeBaseId: row.linkedKnowledgeBaseId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function escapeLikeQuery(query: string): string {
  return `%${query.replace(/[\\%_]/gu, character => `\\${character}`)}%`;
}

async function readNoteSyncData(transaction: PostgresTransaction, id: string): Promise<Record<string, string | null>> {
  const [row] = await transaction.select().from(notes).where(eq(notes.id, id)).limit(1);
  if (!row) throw new Error(`笔记同步快照写入后无法读取：${id}`);
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    createdBy: row.createdBy,
    title: row.title,
    content: row.content,
    sourceThreadId: row.sourceThreadId,
    linkedKnowledgeBaseId: row.linkedKnowledgeBaseId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** 使用 PostgreSQL + Drizzle 实现笔记读写、搜索分页和事务内同步记录。 */
export class PostgresNoteRepository implements NoteRepository {
  constructor(private readonly database: PostgresDrizzleDatabase) {}

  async list(workspaceId?: string): Promise<NoteItem[]> {
    try {
      const rows = workspaceId
        ? await this.database.select().from(notes).where(eq(notes.workspaceId, workspaceId)).orderBy(desc(notes.updatedAt))
        : await this.database.select().from(notes).orderBy(desc(notes.updatedAt));
      return rows.map(mapNote);
    } catch (error) {
      throw new Error(`读取 PostgreSQL 笔记列表失败${workspaceId ? `：${workspaceId}` : ''}`, { cause: error });
    }
  }

  async listPage(workspaceId: string, input: { offset: number; limit: number; query?: string }): Promise<NoteSummaryPage> {
    const offset = Math.max(0, Math.trunc(input.offset));
    const limit = Math.max(1, Math.min(100, Math.trunc(input.limit)));
    const query = input.query?.trim() ?? '';
    try {
      const conditions = [eq(notes.workspaceId, workspaceId)];
      if (query) {
        const pattern = escapeLikeQuery(query);
        conditions.push(sql`(${notes.title} ILIKE ${pattern} ESCAPE E'\\' OR ${notes.content} ILIKE ${pattern} ESCAPE E'\\')` as typeof conditions[number]);
      }
      const whereClause = and(...conditions);
      const [countRow] = await this.database.select({ count: sql<number>`count(*)::int` }).from(notes).where(whereClause);
      const rows = await this.database.select({
        id: notes.id,
        workspaceId: notes.workspaceId,
        title: notes.title,
        contentPreview: sql<string>`left(${notes.content}, 280)`,
        sourceThreadId: notes.sourceThreadId,
        linkedKnowledgeBaseId: notes.linkedKnowledgeBaseId,
        createdAt: notes.createdAt,
        updatedAt: notes.updatedAt,
      }).from(notes).where(whereClause).orderBy(desc(notes.updatedAt), desc(notes.id)).limit(limit).offset(offset);
      return {
        items: rows.map(row => ({
          id: row.id,
          workspaceId: row.workspaceId,
          title: row.title,
          contentPreview: row.contentPreview,
          sourceThreadId: row.sourceThreadId,
          linkedKnowledgeBaseId: row.linkedKnowledgeBaseId,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        })),
        total: Number(countRow?.count ?? 0),
        offset,
        limit,
      };
    } catch (error) {
      throw new Error(`搜索 PostgreSQL 笔记失败：${workspaceId}`, { cause: error });
    }
  }

  async findById(id: string, workspaceId?: string): Promise<NoteItem | undefined> {
    try {
      const [row] = workspaceId
        ? await this.database.select().from(notes).where(and(eq(notes.id, id), eq(notes.workspaceId, workspaceId))).limit(1)
        : await this.database.select().from(notes).where(eq(notes.id, id)).limit(1);
      return row ? mapNote(row) : undefined;
    } catch (error) {
      throw new Error(`读取 PostgreSQL 笔记失败：${id}`, { cause: error });
    }
  }

  async create(title: string, content: string, sourceThreadId: string | null = null, workspaceId = 'default', userId = 'local-user'): Promise<NoteItem> {
    const id = randomUUID();
    const timestamp = new Date().toISOString();
    try {
      return await this.database.transaction(async transaction => {
        if (sourceThreadId) await this.assertThreadWorkspace(transaction, sourceThreadId, workspaceId);
        const [row] = await transaction.insert(notes).values({
          id, workspaceId, createdBy: userId, title, content, sourceThreadId,
          linkedKnowledgeBaseId: null, createdAt: timestamp, updatedAt: timestamp,
        }).returning();
        if (!row) throw new Error('INSERT RETURNING 未返回笔记');
        await appendPostgresSyncChange(transaction, {
          workspaceId, entityType: 'note', entityId: id, operation: 'upsert', updatedAt: timestamp,
          data: await readNoteSyncData(transaction, id),
        });
        return mapNote(row);
      });
    } catch (error) {
      throw new Error(`创建 PostgreSQL 笔记并写入同步日志失败：${id}`, { cause: error });
    }
  }

  async update(id: string, values: { title?: string; content?: string }, workspaceId?: string): Promise<NoteItem | undefined> {
    try {
      return await this.database.transaction(async transaction => {
        const [current] = workspaceId
          ? await transaction.select().from(notes).where(and(eq(notes.id, id), eq(notes.workspaceId, workspaceId))).for('update')
          : await transaction.select().from(notes).where(eq(notes.id, id)).for('update');
        if (!current) return undefined;
        const timestamp = new Date().toISOString();
        const [updated] = await transaction.update(notes).set({
          title: values.title ?? current.title,
          content: values.content ?? current.content,
          updatedAt: timestamp,
        }).where(eq(notes.id, id)).returning();
        if (!updated) throw new Error(`UPDATE RETURNING 未返回笔记：${id}`);
        await appendPostgresSyncChange(transaction, {
          workspaceId: current.workspaceId, entityType: 'note', entityId: id, operation: 'upsert', updatedAt: timestamp,
          data: await readNoteSyncData(transaction, id),
        });
        return mapNote(updated);
      });
    } catch (error) {
      throw new Error(`更新 PostgreSQL 笔记并写入同步日志失败：${id}`, { cause: error });
    }
  }

  async linkToKnowledgeBase(id: string, knowledgeBaseId: string, workspaceId?: string): Promise<void> {
    try {
      await this.database.transaction(async transaction => {
        const [current] = workspaceId
          ? await transaction.select().from(notes).where(and(eq(notes.id, id), eq(notes.workspaceId, workspaceId))).for('update')
          : await transaction.select().from(notes).where(eq(notes.id, id)).for('update');
        if (!current) throw new Error(`笔记不属于当前工作区：${id}`);
        const timestamp = new Date().toISOString();
        await transaction.update(notes).set({ linkedKnowledgeBaseId: knowledgeBaseId, updatedAt: timestamp }).where(eq(notes.id, id));
        await appendPostgresSyncChange(transaction, {
          workspaceId: current.workspaceId, entityType: 'note', entityId: id, operation: 'upsert', updatedAt: timestamp,
          data: await readNoteSyncData(transaction, id),
        });
      });
    } catch (error) {
      throw new Error(`关联 PostgreSQL 笔记与知识库失败：${id}`, { cause: error });
    }
  }

  async delete(id: string, workspaceId?: string): Promise<boolean> {
    try {
      return await this.database.transaction(async transaction => {
        const [current] = workspaceId
          ? await transaction.select().from(notes).where(and(eq(notes.id, id), eq(notes.workspaceId, workspaceId))).for('update')
          : await transaction.select().from(notes).where(eq(notes.id, id)).for('update');
        if (!current) return false;
        await appendPostgresSyncChange(transaction, {
          workspaceId: current.workspaceId,
          entityType: 'note',
          entityId: id,
          operation: 'delete',
          updatedAt: new Date().toISOString(),
        });
        const removed = await transaction.delete(notes).where(eq(notes.id, id)).returning({ id: notes.id });
        if (removed.length !== 1) throw new Error(`DELETE RETURNING 未命中笔记：${id}`);
        return true;
      });
    } catch (error) {
      throw new Error(`删除 PostgreSQL 笔记并写入同步日志失败：${id}`, { cause: error });
    }
  }

  private async assertThreadWorkspace(transaction: PostgresTransaction, threadId: string, workspaceId: string): Promise<void> {
    const [thread] = await transaction.select({ id: threads.id }).from(threads).where(and(
      eq(threads.id, threadId), eq(threads.workspaceId, workspaceId),
    )).limit(1);
    if (!thread) throw new Error(`笔记来源会话不存在或不属于当前工作区：${threadId}`);
  }
}
