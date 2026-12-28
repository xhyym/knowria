import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type {
  ChatMessage,
  ChatThreadDetail,
  ChatThreadSummary,
  ChatThreadSummaryPage,
  CitationItem,
  CitationValidation,
  SyncJsonValue,
} from '../../shared/contracts.ts';
import { appendConfiguredSyncChangeInTransaction } from '../database/sqlite-sync-transactions.ts';
import { readMessageSyncData, readThreadSyncData } from '../database/sqlite-sync-snapshots.ts';
import { sqliteDrizzle } from '../database/sqlite-drizzle.ts';
import { harnessRuns, knowledgeBases, messages, threads } from '../database/schema/sqlite.ts';
import type { ConversationRepository, SaveConversationTurnInput } from './conversation-repository.ts';

type ThreadRow = typeof threads.$inferSelect;
type MessageRow = typeof messages.$inferSelect;

function parseKbIds(json: string | null, fallback: string | null): string[] {
  const ids = new Set<string>();
  if (json) {
    try {
      const arr = JSON.parse(json);
      if (Array.isArray(arr)) {
        for (const v of arr) if (typeof v === 'string' && v.trim()) ids.add(v.trim());
      }
    } catch {
      // ignore malformed json, fall back to knowledgeBaseId
    }
  }
  if (ids.size === 0 && fallback) ids.add(fallback);
  return [...ids].slice(0, 10);
}

function parseJson<Value>(json: string, fieldName: string): Value {
  try {
    return JSON.parse(json) as Value;
  } catch (error) {
    throw new Error(`解析 SQLite 会话字段失败：${fieldName}`, { cause: error });
  }
}

function mapThread(row: ThreadRow, messageCount = 0): ChatThreadSummary {
  const ids = parseKbIds(row.knowledgeBaseIdsJson ?? null, row.knowledgeBaseId);
  return {
    id: row.id,
    title: row.title,
    knowledgeBaseId: row.knowledgeBaseId,
    ...(ids.length > 0 ? { knowledgeBaseIds: ids } : {}),
    ...(row.model ? { model: row.model } : {}),
    messageCount: Number(messageCount),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapMessage(row: MessageRow, kbNames: Map<string, string> = new Map()): ChatMessage {
  const ids = parseKbIds(row.knowledgeBaseIdsJson ?? null, row.knowledgeBaseId);
  const names = ids.map(id => kbNames.get(id) ?? (row.knowledgeBaseId === id ? row.knowledgeBaseName ?? undefined : undefined)).filter((n): n is string => Boolean(n));
  return {
    id: row.id,
    threadId: row.threadId,
    role: row.role as ChatMessage['role'],
    content: row.content,
    ...(row.reasoning ? { reasoning: row.reasoning } : {}),
    ...(row.citationsJson ? { citations: parseJson<CitationItem[]>(row.citationsJson, 'citations_json') } : {}),
    ...(row.citationValidationJson ? { citationValidation: parseJson<CitationValidation>(row.citationValidationJson, 'citation_validation_json') } : {}),
    ...(row.knowledgeBaseId ? { knowledgeBaseId: row.knowledgeBaseId } : {}),
    ...(row.knowledgeBaseName ? { knowledgeBaseName: row.knowledgeBaseName } : {}),
    ...(ids.length > 0 ? { knowledgeBaseIds: ids } : {}),
    ...(names.length > 0 ? { knowledgeBaseNames: names } : {}),
    ...(row.model ? { model: row.model } : {}),
    ...(row.attachmentsJson ? { attachments: parseJson<string[]>(row.attachmentsJson, 'attachments_json') } : {}),
    ...(row.artifactsJson ? { artifacts: parseJson<ChatMessage['artifacts']>(row.artifactsJson, 'artifacts_json') } : {}),
    ...(row.widgetsJson ? { widgets: parseJson<ChatMessage['widgets']>(row.widgetsJson, 'widgets_json') } : {}),
    createdAt: row.createdAt,
  };
}

function readSyncData(read: (id: string) => Record<string, SyncJsonValue> | undefined, id: string, entityName: string): Record<string, SyncJsonValue> {
  const data = read(id);
  if (!data) throw new Error(`${entityName}同步快照写入后无法读取：${id}`);
  return data;
}

function escapeLikeQuery(query: string): string {
  return `%${query.replace(/[\\%_]/gu, character => `\\${character}`)}%`;
}

function boundedPage(input: { offset: number; limit: number }): { offset: number; limit: number } {
  return {
    offset: Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Math.trunc(input.offset))),
    limit: Math.max(1, Math.min(100, Math.trunc(input.limit))),
  };
}

/** 使用 Drizzle 保存会话和消息，Harness 完成状态及同步修订在同一事务提交。 */
export class SqliteConversationRepository implements ConversationRepository {
  private async loadKbNames(ids: string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await sqliteDrizzle.select({ id: knowledgeBases.id, name: knowledgeBases.name }).from(knowledgeBases).where(inArray(knowledgeBases.id, ids));
    return new Map(rows.map(r => [r.id, r.name]));
  }

  async list(workspaceId?: string): Promise<ChatThreadSummary[]> {
    try {
      const count = sql<number>`(SELECT count(*) FROM ${messages} WHERE ${messages.threadId} = ${threads.id})`;
      const query = sqliteDrizzle.select({ thread: threads, messageCount: count }).from(threads);
      const rows = workspaceId
        ? await query.where(eq(threads.workspaceId, workspaceId)).orderBy(desc(threads.updatedAt), desc(threads.id))
        : await query.orderBy(desc(threads.updatedAt), desc(threads.id));
      return rows.map(row => mapThread(row.thread, row.messageCount));
    } catch (error) {
      throw new Error(`读取 SQLite 会话列表失败${workspaceId ? `：${workspaceId}` : ''}`, { cause: error });
    }
  }

  async listPage(workspaceId: string, input: { offset: number; limit: number; query?: string }): Promise<ChatThreadSummaryPage> {
    const { offset, limit } = boundedPage(input);
    const query = input.query?.trim() ?? '';
    try {
      const conditions = [eq(threads.workspaceId, workspaceId)];
      if (query) conditions.push(sql`${threads.title} LIKE ${escapeLikeQuery(query)} ESCAPE '\\'` as typeof conditions[number]);
      const whereClause = and(...conditions);
      const [countRow] = await sqliteDrizzle.select({ count: sql<number>`count(*)` }).from(threads).where(whereClause);
      const messageCount = sql<number>`(SELECT count(*) FROM ${messages} WHERE ${messages.threadId} = ${threads.id})`;
      const rows = await sqliteDrizzle.select({ thread: threads, messageCount }).from(threads).where(whereClause)
        .orderBy(desc(threads.updatedAt), desc(threads.id)).limit(limit).offset(offset);
      return {
        items: rows.map(row => mapThread(row.thread, row.messageCount)),
        total: Number(countRow?.count ?? 0),
        offset,
        limit,
      };
    } catch (error) {
      throw new Error(`搜索 SQLite 会话失败：${workspaceId}`, { cause: error });
    }
  }

  async findById(id: string, workspaceId?: string): Promise<ChatThreadDetail | undefined> {
    try {
      const conditions = workspaceId ? and(eq(threads.id, id), eq(threads.workspaceId, workspaceId)) : eq(threads.id, id);
      const [thread] = await sqliteDrizzle.select({ thread: threads, messageCount: sql<number>`count(${messages.id})` })
        .from(threads).leftJoin(messages, eq(messages.threadId, threads.id)).where(conditions).groupBy(threads.id).limit(1);
      if (!thread) return undefined;
      const rows = await sqliteDrizzle.select().from(messages).where(eq(messages.threadId, id)).orderBy(messages.createdAt, messages.id);
      const kbIds = new Set<string>();
      for (const id of parseKbIds(thread.thread.knowledgeBaseIdsJson, thread.thread.knowledgeBaseId)) kbIds.add(id);
      for (const r of rows) for (const id of parseKbIds(r.knowledgeBaseIdsJson, r.knowledgeBaseId)) kbIds.add(id);
      const kbNames = await this.loadKbNames([...kbIds]);
      return { ...mapThread(thread.thread, thread.messageCount), messages: rows.map(r => mapMessage(r, kbNames)) };
    } catch (error) {
      throw new Error(`读取 SQLite 会话详情失败：${id}`, { cause: error });
    }
  }

  async saveTurn(input: SaveConversationTurnInput): Promise<ChatThreadDetail> {
    const timestamp = new Date().toISOString();
    const workspaceId = input.workspaceId ?? 'default';
    const userId = input.userId ?? 'local-user';
    const userMessageId = randomUUID();
    const assistantMessageId = randomUUID();
    try {
      await sqliteDrizzle.transaction(async transaction => {
        const [existing] = await transaction.select().from(threads).where(eq(threads.id, input.threadId)).limit(1);
        if (existing && existing.workspaceId !== workspaceId) throw new Error(`会话不属于当前工作区：${input.threadId}`);
        const requestedIds = [...new Set([
          ...(input.knowledgeBaseIds ?? []).map(id => id.trim()).filter(Boolean),
          ...(input.knowledgeBaseId ? [input.knowledgeBaseId.trim()] : []),
        ])];
        const primaryKbId = input.knowledgeBaseId ?? requestedIds[0] ?? null;
        const kbNamesInTx = new Map<string, string>();
        if (requestedIds.length > 0) {
          const foundRows = await transaction.select({ id: knowledgeBases.id, name: knowledgeBases.name })
            .from(knowledgeBases).where(and(inArray(knowledgeBases.id, requestedIds), eq(knowledgeBases.workspaceId, workspaceId)));
          for (const r of foundRows) kbNamesInTx.set(r.id, r.name);
          if (foundRows.length !== requestedIds.length) throw new Error('部分挂载的知识库不存在，请刷新后重试');
        }
        if (existing) {
          await transaction.update(threads).set({
            title: input.title,
            knowledgeBaseId: primaryKbId,
            knowledgeBaseIdsJson: requestedIds.length > 0 ? JSON.stringify(requestedIds) : null,
            model: input.model,
            updatedAt: timestamp,
          }).where(eq(threads.id, input.threadId));
        } else {
          await transaction.insert(threads).values({
            id: input.threadId, workspaceId, createdBy: userId, title: input.title,
            knowledgeBaseId: primaryKbId, knowledgeBaseIdsJson: requestedIds.length > 0 ? JSON.stringify(requestedIds) : null, model: input.model,
            createdAt: timestamp, updatedAt: timestamp,
          });
        }
        const kbIdsJson = requestedIds.length > 0 ? JSON.stringify(requestedIds) : null;
        const kbDisplayNames = requestedIds.map(id => kbNamesInTx.get(id)).filter((n): n is string => Boolean(n));
        const primaryName = primaryKbId ? kbNamesInTx.get(primaryKbId) ?? kbDisplayNames[0] ?? null : null;
        await transaction.insert(messages).values([
          {
            id: userMessageId, threadId: input.threadId, role: 'user', content: input.userContent,
            knowledgeBaseId: primaryKbId, knowledgeBaseIdsJson: kbIdsJson, model: input.model,
            attachmentsJson: JSON.stringify(input.userAttachments), artifactsJson: input.userArtifacts?.length ? JSON.stringify(input.userArtifacts) : null, createdAt: timestamp,
          },
          {
            id: assistantMessageId, threadId: input.threadId, role: 'assistant', content: input.assistantContent,
            reasoning: input.reasoning || null, citationsJson: JSON.stringify(input.citations),
            citationValidationJson: input.citationValidation ? JSON.stringify(input.citationValidation) : null,
            knowledgeBaseId: primaryKbId, knowledgeBaseName: primaryName,
            knowledgeBaseIdsJson: kbIdsJson,
            model: input.model, attachmentsJson: '[]', artifactsJson: input.assistantArtifacts?.length ? JSON.stringify(input.assistantArtifacts) : null, widgetsJson: input.assistantWidgets?.length ? JSON.stringify(input.assistantWidgets) : null,
            createdAt: new Date(Date.parse(timestamp) + 1).toISOString(),
          },
        ]);
        const [updatedRun] = await transaction.update(harnessRuns).set({
          checkpointJson: null,
          retryContextJson: '{}',
          updatedAt: timestamp,
        }).where(and(
          eq(harnessRuns.id, input.harnessRunId), eq(harnessRuns.workspaceId, workspaceId), eq(harnessRuns.status, 'running'),
        )).returning({ id: harnessRuns.id });
        if (!updatedRun) throw new Error(`Harness 运行状态不允许保存会话结果：${input.harnessRunId}`);
        appendConfiguredSyncChangeInTransaction({
          workspaceId, entityType: 'thread', entityId: input.threadId, operation: 'upsert', updatedAt: timestamp,
          data: readSyncData(readThreadSyncData, input.threadId, '会话'),
        });
        appendConfiguredSyncChangeInTransaction({
          workspaceId, entityType: 'message', entityId: userMessageId, operation: 'upsert', updatedAt: timestamp,
          data: readSyncData(readMessageSyncData, userMessageId, '消息'),
        });
        appendConfiguredSyncChangeInTransaction({
          workspaceId, entityType: 'message', entityId: assistantMessageId, operation: 'upsert', updatedAt: new Date(Date.parse(timestamp) + 1).toISOString(),
          data: readSyncData(readMessageSyncData, assistantMessageId, '消息'),
        });
      });
    } catch (error) {
      throw new Error(`保存 SQLite 会话轮次及同步日志失败：${input.threadId}`, { cause: error });
    }
    const result = await this.findById(input.threadId, workspaceId);
    if (!result) throw new Error(`SQLite 会话保存后无法读取：${input.threadId}`);
    return result;
  }

  async importThreadDetail(detail: ChatThreadDetail, workspaceId: string, userId: string): Promise<void> {
    const threadId = randomUUID();
    const nowIso = detail.createdAt || new Date().toISOString();
    try {
      await sqliteDrizzle.transaction(async transaction => {
        const kbIds = (detail.knowledgeBaseIds?.length ? detail.knowledgeBaseIds : (detail.knowledgeBaseId ? [detail.knowledgeBaseId] : []));
        await transaction.insert(threads).values({
          id: threadId,
          workspaceId,
          createdBy: userId,
          title: detail.title,
          knowledgeBaseId: kbIds[0] ?? null,
          knowledgeBaseIdsJson: kbIds.length > 0 ? JSON.stringify(kbIds) : null,
          model: detail.model ?? '',
          createdAt: nowIso,
          updatedAt: detail.updatedAt || nowIso,
        });
        for (let i = 0; i < detail.messages.length; i++) {
          const m = detail.messages[i]!;
          const msgKbIds = (m.knowledgeBaseIds?.length ? m.knowledgeBaseIds : (m.knowledgeBaseId ? [m.knowledgeBaseId] : []));
          await transaction.insert(messages).values({
            id: randomUUID(),
            threadId,
            role: m.role,
            content: m.content,
            reasoning: m.reasoning ?? null,
            citationsJson: m.citations ? JSON.stringify(m.citations) : null,
            citationValidationJson: m.citationValidation ? JSON.stringify(m.citationValidation) : null,
            knowledgeBaseId: msgKbIds[0] ?? null,
            knowledgeBaseName: m.knowledgeBaseName ?? null,
            knowledgeBaseIdsJson: msgKbIds.length > 0 ? JSON.stringify(msgKbIds) : null,
            model: m.model ?? detail.model ?? '',
            attachmentsJson: JSON.stringify(m.attachments ?? []),
            artifactsJson: m.artifacts?.length ? JSON.stringify(m.artifacts) : null,
            widgetsJson: m.widgets?.length ? JSON.stringify(m.widgets) : null,
            createdAt: m.createdAt && !Number.isNaN(Date.parse(m.createdAt)) ? m.createdAt : new Date(Date.parse(nowIso) + i).toISOString(),
          });
        }
      });
    } catch (error) {
      throw new Error(`恢复会话 ${detail.title} 失败`, { cause: error });
    }
  }

  async updateArtifactSavedStatus(workspaceId: string, fileId: string, documentId: string): Promise<void> {
    const rows = await sqliteDrizzle.select({ id: messages.id, artifactsJson: messages.artifactsJson })
      .from(messages)
      .innerJoin(threads, eq(messages.threadId, threads.id))
      .where(and(eq(threads.workspaceId, workspaceId), sql`${messages.artifactsJson} LIKE ${'%' + fileId + '%'}`));
    for (const row of rows) {
      if (!row.artifactsJson) continue;
      const list = parseJson<ChatMessage['artifacts']>(row.artifactsJson, 'artifacts_json');
      if (!Array.isArray(list) || !list.some(item => item && item.id === fileId)) continue;
      const next = list.map(item => item && item.id === fileId ? { ...item, savedDocumentId: documentId } : item);
      await sqliteDrizzle.update(messages).set({ artifactsJson: JSON.stringify(next) }).where(eq(messages.id, row.id));
    }
  }

  async delete(id: string, workspaceId?: string): Promise<boolean> {
    try {
      return await sqliteDrizzle.transaction(async transaction => {
        const conditions = workspaceId ? and(eq(threads.id, id), eq(threads.workspaceId, workspaceId)) : eq(threads.id, id);
        const [thread] = await transaction.select().from(threads).where(conditions).limit(1);
        if (!thread) return false;
        const threadMessages = await transaction.select({ id: messages.id }).from(messages).where(eq(messages.threadId, id));
        for (const message of threadMessages) {
          appendConfiguredSyncChangeInTransaction({
            workspaceId: thread.workspaceId, entityType: 'message', entityId: message.id, operation: 'delete',
          });
        }
        appendConfiguredSyncChangeInTransaction({ workspaceId: thread.workspaceId, entityType: 'thread', entityId: id, operation: 'delete' });
        await transaction.update(harnessRuns).set({ retryContextJson: 'null', checkpointJson: null, updatedAt: new Date().toISOString() })
          .where(and(eq(harnessRuns.threadId, id), eq(harnessRuns.workspaceId, thread.workspaceId)));
        const removed = await transaction.delete(threads).where(eq(threads.id, id)).returning({ id: threads.id });
        return removed.length === 1;
      });
    } catch (error) {
      throw new Error(`删除 SQLite 会话并写入同步日志失败：${id}`, { cause: error });
    }
  }
}
