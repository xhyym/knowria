import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { PostgresDrizzleDatabase } from '../database/postgres-drizzle.ts';
import { harnessRuns, knowledgeBases, messages, threads } from '../database/schema/postgres.ts';
import type {
  ChatMessage,
  ChatThreadDetail,
  ChatThreadSummary,
  ChatThreadSummaryPage,
  CitationItem,
  CitationValidation,
  SyncJsonValue,
} from '../../shared/contracts.ts';
import type { ConversationRepository, SaveConversationTurnInput } from './conversation-repository.ts';
import { appendPostgresSyncChange } from './postgres-sync-change.ts';

type PostgresTransaction = Parameters<Parameters<PostgresDrizzleDatabase['transaction']>[0]>[0];
type ThreadRow = typeof threads.$inferSelect;
type MessageRow = typeof messages.$inferSelect;

function parseKbIds(json: string | null | undefined, fallback: string | null): string[] {
  const ids = new Set<string>();
  if (json) {
    try {
      const arr = JSON.parse(json);
      if (Array.isArray(arr)) for (const v of arr) if (typeof v === 'string' && v.trim()) ids.add(v.trim());
    } catch { /* ignore */ }
  }
  if (ids.size === 0 && fallback) ids.add(fallback);
  return [...ids].slice(0, 10);
}

function parseJson<Value>(json: string): Value {
  try {
    return JSON.parse(json) as Value;
  } catch (error) {
    throw new Error('解析 PostgreSQL 会话 JSON 字段失败', { cause: error });
  }
}

function isSyncJsonValue(value: unknown): value is SyncJsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return true;
  if (Array.isArray(value)) return value.every(isSyncJsonValue);
  if (typeof value !== 'object') return false;
  return Object.values(value).every(isSyncJsonValue);
}

function toSyncData(value: object): Record<string, SyncJsonValue> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(JSON.stringify(value)) as unknown;
  } catch (error) {
    throw new Error('序列化 PostgreSQL 会话同步快照失败', { cause: error });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !isSyncJsonValue(parsed)) {
    throw new Error('PostgreSQL 会话同步快照必须是 JSON 对象');
  }
  return parsed as Record<string, SyncJsonValue>;
}

function mapThread(row: ThreadRow & { messageCount?: number }): ChatThreadSummary {
  const ids = parseKbIds(row.knowledgeBaseIdsJson, row.knowledgeBaseId);
  return {
    id: row.id,
    title: row.title,
    knowledgeBaseId: row.knowledgeBaseId,
    ...(ids.length > 0 ? { knowledgeBaseIds: ids } : {}),
    ...(row.model ? { model: row.model } : {}),
    messageCount: Number(row.messageCount ?? 0),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapMessage(row: MessageRow, kbNames: Map<string, string> = new Map()): ChatMessage {
  const ids = parseKbIds(row.knowledgeBaseIdsJson, row.knowledgeBaseId);
  const names = ids.map(id => kbNames.get(id) ?? (row.knowledgeBaseId === id ? row.knowledgeBaseName ?? undefined : undefined)).filter((n): n is string => Boolean(n));
  return {
    id: row.id,
    threadId: row.threadId,
    role: row.role as ChatMessage['role'],
    content: row.content,
    ...(row.reasoning ? { reasoning: row.reasoning } : {}),
    ...(row.citationsJson ? { citations: parseJson<CitationItem[]>(row.citationsJson) } : {}),
    ...(row.citationValidationJson ? { citationValidation: parseJson<CitationValidation>(row.citationValidationJson) } : {}),
    ...(row.knowledgeBaseId ? { knowledgeBaseId: row.knowledgeBaseId } : {}),
    ...(row.knowledgeBaseName ? { knowledgeBaseName: row.knowledgeBaseName } : {}),
    ...(ids.length > 0 ? { knowledgeBaseIds: ids } : {}),
    ...(names.length > 0 ? { knowledgeBaseNames: names } : {}),
    ...(row.model ? { model: row.model } : {}),
    ...(row.attachmentsJson ? { attachments: parseJson<string[]>(row.attachmentsJson) } : {}),
    ...(row.artifactsJson ? { artifacts: parseJson<ChatMessage['artifacts']>(row.artifactsJson) } : {}),
    ...(row.widgetsJson ? { widgets: parseJson<ChatMessage['widgets']>(row.widgetsJson) } : {}),
    createdAt: row.createdAt,
  };
}

function escapeLikeQuery(query: string): string {
  return `%${query.replace(/[\\%_]/gu, character => `\\${character}`)}%`;
}

async function readThreadSyncData(transaction: PostgresTransaction, id: string): Promise<Record<string, string | null>> {
  const [row] = await transaction.select().from(threads).where(eq(threads.id, id)).limit(1);
  if (!row) throw new Error(`会话同步快照写入后无法读取：${id}`);
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    createdBy: row.createdBy,
    title: row.title,
    knowledgeBaseId: row.knowledgeBaseId,
    model: row.model,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

async function readMessageSyncData(transaction: PostgresTransaction, id: string): Promise<Record<string, SyncJsonValue>> {
  const [row] = await transaction.select().from(messages).where(eq(messages.id, id)).limit(1);
  if (!row) throw new Error(`消息同步快照写入后无法读取：${id}`);
  return toSyncData({
    id: row.id,
    threadId: row.threadId,
    role: row.role,
    content: row.content,
    reasoning: row.reasoning,
    citations: row.citationsJson ? parseJson<CitationItem[]>(row.citationsJson) : [],
    citationValidation: row.citationValidationJson ? parseJson<CitationValidation>(row.citationValidationJson) : null,
    knowledgeBaseId: row.knowledgeBaseId,
    knowledgeBaseName: row.knowledgeBaseName,
    model: row.model,
    attachments: row.attachmentsJson ? parseJson<string[]>(row.attachmentsJson) : [],
    artifacts: row.artifactsJson ? parseJson<ChatMessage['artifacts']>(row.artifactsJson) : [],
    widgets: row.widgetsJson ? parseJson<ChatMessage['widgets']>(row.widgetsJson) : [],
    createdAt: row.createdAt,
  });
}

/** 使用 PostgreSQL + Drizzle 实现会话、消息及 Harness 完成事务。 */
export class PostgresConversationRepository implements ConversationRepository {
  constructor(private readonly database: PostgresDrizzleDatabase) {}

  private async loadKbNames(ids: string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await this.database.select({ id: knowledgeBases.id, name: knowledgeBases.name }).from(knowledgeBases).where(inArray(knowledgeBases.id, ids));
    return new Map(rows.map(r => [r.id, r.name]));
  }

  async list(workspaceId?: string): Promise<ChatThreadSummary[]> {
    try {
      const count = sql<number>`(SELECT count(*)::int FROM ${messages} WHERE ${messages.threadId} = ${threads.id})`;
      const query = this.database.select({ thread: threads, messageCount: count }).from(threads);
      const rows = workspaceId
        ? await query.where(eq(threads.workspaceId, workspaceId)).orderBy(desc(threads.updatedAt), desc(threads.id))
        : await query.orderBy(desc(threads.updatedAt), desc(threads.id));
      return rows.map(row => mapThread({ ...row.thread, messageCount: row.messageCount }));
    } catch (error) {
      throw new Error(`读取 PostgreSQL 会话列表失败${workspaceId ? `：${workspaceId}` : ''}`, { cause: error });
    }
  }

  async listPage(workspaceId: string, input: { offset: number; limit: number; query?: string }): Promise<ChatThreadSummaryPage> {
    const offset = Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Math.trunc(input.offset)));
    const limit = Math.max(1, Math.min(100, Math.trunc(input.limit)));
    const query = input.query?.trim() ?? '';
    try {
      const conditions = [eq(threads.workspaceId, workspaceId)];
      if (query) {
        const pattern = escapeLikeQuery(query);
        conditions.push(sql`${threads.title} ILIKE ${pattern} ESCAPE E'\\'` as typeof conditions[number]);
      }
      const whereClause = and(...conditions);
      const [countRow] = await this.database.select({ count: sql<number>`count(*)::int` }).from(threads).where(whereClause);
      const messageCount = sql<number>`(SELECT count(*)::int FROM ${messages} WHERE ${messages.threadId} = ${threads.id})`;
      const rows = await this.database.select({ thread: threads, messageCount }).from(threads).where(whereClause)
        .orderBy(desc(threads.updatedAt), desc(threads.id)).limit(limit).offset(offset);
      return {
        items: rows.map(row => mapThread({ ...row.thread, messageCount: row.messageCount })),
        total: Number(countRow?.count ?? 0),
        offset,
        limit,
      };
    } catch (error) {
      throw new Error(`搜索 PostgreSQL 会话失败：${workspaceId}`, { cause: error });
    }
  }

  async findById(id: string, workspaceId?: string): Promise<ChatThreadDetail | undefined> {
    try {
      const [result] = workspaceId
        ? await this.database.select({ thread: threads, messageCount: sql<number>`count(${messages.id})::int` })
          .from(threads).leftJoin(messages, eq(messages.threadId, threads.id))
          .where(and(eq(threads.id, id), eq(threads.workspaceId, workspaceId))).groupBy(threads.id).limit(1)
        : await this.database.select({ thread: threads, messageCount: sql<number>`count(${messages.id})::int` })
          .from(threads).leftJoin(messages, eq(messages.threadId, threads.id)).where(eq(threads.id, id)).groupBy(threads.id).limit(1);
      if (!result) return undefined;
      const rows = await this.database.select().from(messages).where(eq(messages.threadId, id)).orderBy(messages.createdAt, messages.id);
      const kbIds = new Set<string>();
      for (const id of parseKbIds(result.thread.knowledgeBaseIdsJson, result.thread.knowledgeBaseId)) kbIds.add(id);
      for (const r of rows) for (const id of parseKbIds(r.knowledgeBaseIdsJson, r.knowledgeBaseId)) kbIds.add(id);
      const kbNames = await this.loadKbNames([...kbIds]);
      return { ...mapThread({ ...result.thread, messageCount: result.messageCount }), messages: rows.map(r => mapMessage(r, kbNames)) };
    } catch (error) {
      throw new Error(`读取 PostgreSQL 会话详情失败：${id}`, { cause: error });
    }
  }

  async saveTurn(input: SaveConversationTurnInput): Promise<ChatThreadDetail> {
    const timestamp = new Date().toISOString();
    const workspaceId = input.workspaceId ?? 'default';
    const userId = input.userId ?? 'local-user';
    const userMessageId = randomUUID();
    const assistantMessageId = randomUUID();
    try {
      await this.database.transaction(async transaction => {
        const [existing] = await transaction.select().from(threads).where(eq(threads.id, input.threadId)).for('update');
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
          if (foundRows.length !== requestedIds.length) throw new Error('部分挂载的知识库不存在或不属于当前工作区');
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
        const primaryName = primaryKbId ? kbNamesInTx.get(primaryKbId) ?? null : null;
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
          currentStep: '回复已保存',
          updatedAt: timestamp,
        }).where(and(
          eq(harnessRuns.id, input.harnessRunId), eq(harnessRuns.workspaceId, workspaceId), eq(harnessRuns.status, 'running'),
        )).returning({ id: harnessRuns.id });
        if (!updatedRun) throw new Error(`Harness 运行状态不允许保存会话结果：${input.harnessRunId}`);
        await appendPostgresSyncChange(transaction, {
          workspaceId, entityType: 'thread', entityId: input.threadId, operation: 'upsert', updatedAt: timestamp,
          data: await readThreadSyncData(transaction, input.threadId),
        });
        await appendPostgresSyncChange(transaction, {
          workspaceId, entityType: 'message', entityId: userMessageId, operation: 'upsert', updatedAt: timestamp,
          data: await readMessageSyncData(transaction, userMessageId),
        });
        await appendPostgresSyncChange(transaction, {
          workspaceId, entityType: 'message', entityId: assistantMessageId, operation: 'upsert', updatedAt: new Date(Date.parse(timestamp) + 1).toISOString(),
          data: await readMessageSyncData(transaction, assistantMessageId),
        });
      });
    } catch (error) {
      throw new Error(`保存 PostgreSQL 会话轮次及同步日志失败：${input.threadId}`, { cause: error });
    }
    const result = await this.findById(input.threadId, workspaceId);
    if (!result) throw new Error(`PostgreSQL 会话保存后无法读取：${input.threadId}`);
    return result;
  }

  async importThreadDetail(detail: ChatThreadDetail, workspaceId: string, userId: string): Promise<void> {
    const threadId = randomUUID();
    const nowIso = detail.createdAt || new Date().toISOString();
    await this.database.transaction(async (transaction: any) => {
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
  }

  async updateArtifactSavedStatus(workspaceId: string, fileId: string, documentId: string): Promise<void> {
    const rows = await this.database.select({ id: messages.id, artifactsJson: messages.artifactsJson })
      .from(messages)
      .innerJoin(threads, eq(messages.threadId, threads.id))
      .where(and(eq(threads.workspaceId, workspaceId), sql`${messages.artifactsJson} LIKE ${'%' + fileId + '%'}`));
    for (const row of rows) {
      if (!row.artifactsJson) continue;
      const list = parseJson<ChatMessage['artifacts']>(row.artifactsJson);
      if (!Array.isArray(list) || !list.some(item => item && item.id === fileId)) continue;
      const next = list.map(item => item && item.id === fileId ? { ...item, savedDocumentId: documentId } : item);
      await this.database.update(messages).set({ artifactsJson: JSON.stringify(next) }).where(eq(messages.id, row.id));
    }
  }

  async delete(id: string, workspaceId?: string): Promise<boolean> {
    try {
      return await this.database.transaction(async transaction => {
        const [thread] = workspaceId
          ? await transaction.select().from(threads).where(and(eq(threads.id, id), eq(threads.workspaceId, workspaceId))).for('update')
          : await transaction.select().from(threads).where(eq(threads.id, id)).for('update');
        if (!thread) return false;
        const threadMessages = await transaction.select({ id: messages.id }).from(messages).where(eq(messages.threadId, id));
        for (const message of threadMessages) {
          await appendPostgresSyncChange(transaction, {
            workspaceId: thread.workspaceId, entityType: 'message', entityId: message.id, operation: 'delete', updatedAt: new Date().toISOString(),
          });
        }
        await appendPostgresSyncChange(transaction, {
          workspaceId: thread.workspaceId, entityType: 'thread', entityId: id, operation: 'delete', updatedAt: new Date().toISOString(),
        });
        await transaction.update(harnessRuns).set({ retryContextJson: 'null', checkpointJson: null, updatedAt: new Date().toISOString() })
          .where(and(eq(harnessRuns.threadId, id), eq(harnessRuns.workspaceId, thread.workspaceId)));
        const removed = await transaction.delete(threads).where(eq(threads.id, id)).returning({ id: threads.id });
        return removed.length === 1;
      });
    } catch (error) {
      throw new Error(`删除 PostgreSQL 会话并写入同步日志失败：${id}`, { cause: error });
    }
  }
}
