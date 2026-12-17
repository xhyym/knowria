import { randomUUID } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { NoteItem, NoteSummary, NoteSummaryPage, SyncJsonValue } from '../../shared/contracts.ts';
import { appendConfiguredSyncChangeInTransaction } from '../database/sqlite-sync-transactions.ts';
import { readNoteSyncData } from '../database/sqlite-sync-snapshots.ts';
import { sqliteDrizzle } from '../database/sqlite-drizzle.ts';
import { knowledgeBases, notes, threads } from '../database/schema/sqlite.ts';
import type { NoteRepository } from './note-repository.ts';

type NoteRow = typeof notes.$inferSelect;

function mapNote(row: NoteRow): NoteItem {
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

function readSyncData(id: string): Record<string, SyncJsonValue> {
  const data = readNoteSyncData(id);
  if (!data) throw new Error(`笔记同步快照写入后无法读取：${id}`);
  return data;
}

function boundedPage(input: { offset: number; limit: number }): { offset: number; limit: number } {
  return {
    offset: Math.max(0, Math.trunc(input.offset)),
    limit: Math.max(1, Math.min(100, Math.trunc(input.limit))),
  };
}

/** 使用 Drizzle 访问笔记，写入时仍与本地同步修订处于同一事务。 */
export class SqliteNoteRepository implements NoteRepository {
  async list(workspaceId?: string): Promise<NoteItem[]> {
    try {
      const rows = workspaceId
        ? await sqliteDrizzle.select().from(notes).where(eq(notes.workspaceId, workspaceId)).orderBy(desc(notes.updatedAt))
        : await sqliteDrizzle.select().from(notes).orderBy(desc(notes.updatedAt));
      return rows.map(mapNote);
    } catch (error) {
      throw new Error(`读取 SQLite 笔记列表失败${workspaceId ? `：${workspaceId}` : ''}`, { cause: error });
    }
  }

  async listPage(workspaceId: string, input: { offset: number; limit: number; query?: string }): Promise<NoteSummaryPage> {
    const { offset, limit } = boundedPage(input);
    const query = input.query?.trim() ?? '';
    try {
      const conditions = [eq(notes.workspaceId, workspaceId)];
      if (query) {
        const pattern = escapeLikeQuery(query);
        conditions.push(sql`(${notes.title} LIKE ${pattern} ESCAPE '\\' OR ${notes.content} LIKE ${pattern} ESCAPE '\\')` as typeof conditions[number]);
      }
      const whereClause = and(...conditions);
      const [countRow] = await sqliteDrizzle.select({ count: sql<number>`count(*)` }).from(notes).where(whereClause);
      const rows = await sqliteDrizzle.select({
        id: notes.id,
        workspaceId: notes.workspaceId,
        title: notes.title,
        contentPreview: sql<string>`substr(${notes.content}, 1, 280)`,
        sourceThreadId: notes.sourceThreadId,
        linkedKnowledgeBaseId: notes.linkedKnowledgeBaseId,
        createdAt: notes.createdAt,
        updatedAt: notes.updatedAt,
      }).from(notes).where(whereClause).orderBy(desc(notes.updatedAt), desc(notes.id)).limit(limit).offset(offset);
      return {
        items: rows.map(row => ({ ...row, contentPreview: row.contentPreview ?? '' } as NoteSummary)),
        total: Number(countRow?.count ?? 0),
        offset,
        limit,
      };
    } catch (error) {
      throw new Error(`搜索 SQLite 笔记失败：${workspaceId}`, { cause: error });
    }
  }

  async findById(id: string, workspaceId?: string): Promise<NoteItem | undefined> {
    try {
      const [row] = workspaceId
        ? await sqliteDrizzle.select().from(notes).where(and(eq(notes.id, id), eq(notes.workspaceId, workspaceId))).limit(1)
        : await sqliteDrizzle.select().from(notes).where(eq(notes.id, id)).limit(1);
      return row ? mapNote(row) : undefined;
    } catch (error) {
      throw new Error(`读取 SQLite 笔记失败：${id}`, { cause: error });
    }
  }

  async create(title: string, content: string, sourceThreadId: string | null = null, workspaceId = 'default', userId = 'local-user'): Promise<NoteItem> {
    const id = randomUUID();
    const timestamp = new Date().toISOString();
    try {
      await sqliteDrizzle.transaction(async transaction => {
        if (sourceThreadId) {
          const [thread] = await transaction.select({ id: threads.id }).from(threads).where(and(
            eq(threads.id, sourceThreadId), eq(threads.workspaceId, workspaceId),
          )).limit(1);
          if (!thread) throw new Error(`笔记来源会话不存在或不属于当前工作区：${sourceThreadId}`);
        }
        await transaction.insert(notes).values({
          id, workspaceId, createdBy: userId, title, content, sourceThreadId,
          linkedKnowledgeBaseId: null, createdAt: timestamp, updatedAt: timestamp,
        });
        appendConfiguredSyncChangeInTransaction({
          workspaceId, entityType: 'note', entityId: id, operation: 'upsert', updatedAt: timestamp,
          data: readSyncData(id),
        });
      });
      const created = await this.findById(id, workspaceId);
      if (!created) throw new Error(`SQLite 笔记写入后无法读取：${id}`);
      return created;
    } catch (error) {
      throw new Error(`创建 SQLite 笔记并写入同步日志失败：${id}`, { cause: error });
    }
  }

  async update(id: string, values: { title?: string; content?: string }, workspaceId?: string): Promise<NoteItem | undefined> {
    try {
      return await sqliteDrizzle.transaction(async transaction => {
        const [current] = workspaceId
          ? await transaction.select().from(notes).where(and(eq(notes.id, id), eq(notes.workspaceId, workspaceId))).limit(1)
          : await transaction.select().from(notes).where(eq(notes.id, id)).limit(1);
        if (!current) return undefined;
        const timestamp = new Date().toISOString();
        const [updated] = await transaction.update(notes).set({
          title: values.title ?? current.title,
          content: values.content ?? current.content,
          updatedAt: timestamp,
        }).where(eq(notes.id, id)).returning();
        if (!updated) throw new Error(`UPDATE RETURNING 未返回笔记：${id}`);
        appendConfiguredSyncChangeInTransaction({
          workspaceId: current.workspaceId, entityType: 'note', entityId: id, operation: 'upsert', updatedAt: timestamp,
          data: readSyncData(id),
        });
        return mapNote(updated);
      });
    } catch (error) {
      throw new Error(`更新 SQLite 笔记并写入同步日志失败：${id}`, { cause: error });
    }
  }

  async linkToKnowledgeBase(id: string, knowledgeBaseId: string, workspaceId?: string): Promise<void> {
    try {
      await sqliteDrizzle.transaction(async transaction => {
        const [current] = workspaceId
          ? await transaction.select().from(notes).where(and(eq(notes.id, id), eq(notes.workspaceId, workspaceId))).limit(1)
          : await transaction.select().from(notes).where(eq(notes.id, id)).limit(1);
        if (!current) throw new Error(`笔记不属于当前工作区：${id}`);
        const [knowledgeBase] = await transaction.select({ id: knowledgeBases.id }).from(knowledgeBases).where(and(
          eq(knowledgeBases.id, knowledgeBaseId), eq(knowledgeBases.workspaceId, current.workspaceId),
        )).limit(1);
        if (!knowledgeBase) throw new Error(`目标知识库不存在或不属于当前工作区：${knowledgeBaseId}`);
        const timestamp = new Date().toISOString();
        await transaction.update(notes).set({ linkedKnowledgeBaseId: knowledgeBaseId, updatedAt: timestamp }).where(eq(notes.id, id));
        appendConfiguredSyncChangeInTransaction({
          workspaceId: current.workspaceId, entityType: 'note', entityId: id, operation: 'upsert', updatedAt: timestamp,
          data: readSyncData(id),
        });
      });
    } catch (error) {
      throw new Error(`关联 SQLite 笔记与知识库失败：${id}`, { cause: error });
    }
  }

  async delete(id: string, workspaceId?: string): Promise<boolean> {
    try {
      return await sqliteDrizzle.transaction(async transaction => {
        const [current] = workspaceId
          ? await transaction.select().from(notes).where(and(eq(notes.id, id), eq(notes.workspaceId, workspaceId))).limit(1)
          : await transaction.select().from(notes).where(eq(notes.id, id)).limit(1);
        if (!current) return false;
        appendConfiguredSyncChangeInTransaction({
          workspaceId: current.workspaceId, entityType: 'note', entityId: id, operation: 'delete', updatedAt: new Date().toISOString(),
        });
        const removed = await transaction.delete(notes).where(eq(notes.id, id)).returning({ id: notes.id });
        if (removed.length !== 1) throw new Error(`DELETE RETURNING 未命中笔记：${id}`);
        return true;
      });
    } catch (error) {
      throw new Error(`删除 SQLite 笔记并写入同步日志失败：${id}`, { cause: error });
    }
  }
}
