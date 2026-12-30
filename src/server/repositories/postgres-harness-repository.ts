import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { PostgresDrizzleDatabase } from '../database/postgres-drizzle.ts';
import { harnessRunEvents, harnessRuns, harnessToolApprovals } from '../database/schema/postgres.ts';
import type { ChatStreamEvent, HarnessRun, HarnessRunEvent, HarnessTaskMode } from '../../shared/contracts.ts';
import type {
  HarnessCheckpoint,
  HarnessCheckpointRecord,
  HarnessEventState,
  HarnessRepository,
  HarnessRetryContext,
  HarnessRunInput,
  HarnessRunUpdate,
  HarnessToolApproval,
} from './harness-repository.ts';

type HarnessRunRow = typeof harnessRuns.$inferSelect;

function parseJson<Value>(json: string, context: string): Value {
  try {
    return JSON.parse(json) as Value;
  } catch (error) {
    throw new Error(`解析 PostgreSQL ${context} JSON 失败`, { cause: error });
  }
}

function mapRun(row: HarnessRunRow): HarnessRun {
  const parsedContext = parseJson<unknown>(row.retryContextJson, `Harness 重试上下文 ${row.id}`);
  const context = parsedContext && typeof parsedContext === 'object' && !Array.isArray(parsedContext)
    ? parsedContext as Record<string, unknown>
    : {};
  const taskMode: HarnessTaskMode = context.taskMode === 'research' || context.taskMode === 'summary' ? context.taskMode : 'answer';
  return {
    id: row.id,
    threadId: row.threadId,
    status: row.status as HarnessRun['status'],
    currentStep: row.currentStep,
    query: row.query,
    ...(row.knowledgeBaseId ? { knowledgeBaseId: row.knowledgeBaseId } : {}),
    ...(row.chatProviderId ? { chatProviderId: row.chatProviderId } : {}),
    ...(row.model ? { model: row.model } : {}),
    taskMode,
    ...(row.errorMessage ? { errorMessage: row.errorMessage } : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(row.completedAt ? { completedAt: row.completedAt } : {}),
  };
}

function mapEvent(row: typeof harnessRunEvents.$inferSelect): HarnessRunEvent {
  return {
    id: row.id,
    runId: row.runId,
    sequence: row.sequence,
    event: parseJson<ChatStreamEvent>(row.eventJson, `Harness 事件 ${row.id}`),
    createdAt: row.createdAt,
  };
}

function mapApproval(row: typeof harnessToolApprovals.$inferSelect): HarnessToolApproval {
  return {
    id: row.id,
    runId: row.runId,
    workspaceId: row.workspaceId,
    createdBy: row.createdBy,
    toolCallId: row.toolCallId,
    toolName: row.toolName,
    summary: row.summary,
    status: row.status as HarnessToolApproval['status'],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function isHarnessCheckpoint(value: unknown): value is HarnessCheckpoint & { eventSequence?: number } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const checkpoint = value as Record<string, unknown>;
  if (checkpoint.version !== 1 || !Array.isArray(checkpoint.messages) || !Array.isArray(checkpoint.citations) || !Array.isArray(checkpoint.pendingToolCalls)) return false;
  if (typeof checkpoint.answer !== 'string' || typeof checkpoint.answerComplete !== 'boolean' || typeof checkpoint.reasoning !== 'string' || typeof checkpoint.usedModel !== 'string') return false;
  if (typeof checkpoint.enableThinking !== 'boolean' || typeof checkpoint.usesSeparateToolSelectionModel !== 'boolean') return false;
  if (!Number.isInteger(checkpoint.toolInvocationCount) || !Number.isInteger(checkpoint.nextModelRound) || !Number.isInteger(checkpoint.nextToolIndex)) return false;
  if (typeof checkpoint.currentToolCounted !== 'boolean') return false;
  if (checkpoint.eventSequence !== undefined && !Number.isSafeInteger(checkpoint.eventSequence)) return false;
  return checkpoint.messages.every((message: unknown) => Boolean(message && typeof message === 'object' && !Array.isArray(message)))
    && checkpoint.pendingToolCalls.every((call: unknown) => Boolean(call && typeof call === 'object' && !Array.isArray(call)));
}

function mapRetryContext(json: string): HarnessRetryContext | undefined {
  const value = parseJson<unknown>(json, 'Harness 重试上下文');
  if (value === null) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { enableThinking: false, ragOnly: false, taskMode: 'answer', attachments: [] };
  }
  const context = value as Record<string, unknown>;
  const attachments = Array.isArray(context.attachments)
    ? context.attachments.flatMap((item: unknown) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
      const attachment = item as Record<string, unknown>;
      if (typeof attachment.name !== 'string') return [];
      return [{ name: attachment.name, ...(typeof attachment.content === 'string' ? { content: attachment.content } : {}), ...(typeof attachment.pluginFileId === 'string' ? { pluginFileId: attachment.pluginFileId } : {}), ...(typeof attachment.mimeType === 'string' ? { mimeType: attachment.mimeType } : {}), ...(typeof attachment.sizeBytes === 'number' ? { sizeBytes: attachment.sizeBytes } : {}) }];
    })
    : [];
  const taskMode: HarnessTaskMode = context.taskMode === 'research' || context.taskMode === 'summary' ? context.taskMode : 'answer';
  const knowledgeBaseIds = Array.isArray(context.knowledgeBaseIds)
    ? [...new Set(context.knowledgeBaseIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0).map(id => id.trim()))]
    : [];
  return {
    enableThinking: context.enableThinking === true,
    ragOnly: context.ragOnly === true,
    ...(knowledgeBaseIds.length > 0 ? { knowledgeBaseIds } : {}),
    taskMode,
    attachments,
    ...(typeof context.threadExisted === 'boolean' ? { threadExisted: context.threadExisted } : {}),
  };
}

/** 使用 PostgreSQL + Drizzle 保存 Harness 状态、事件、检查点及人工确认。 */
export class PostgresHarnessRepository implements HarnessRepository {
  constructor(private readonly database: PostgresDrizzleDatabase) {}

  async createRun(input: HarnessRunInput): Promise<HarnessRun> {
    const timestamp = new Date().toISOString();
    const retryContext = input.retryContext ?? { enableThinking: false, ragOnly: false, taskMode: 'answer', attachments: [] };
    try {
      const [row] = await this.database.insert(harnessRuns).values({
        id: input.id,
        threadId: input.threadId,
        status: 'running',
        currentStep: 'accepted',
        query: input.query,
        knowledgeBaseId: input.knowledgeBaseId ?? null,
        chatProviderId: input.chatProviderId ?? null,
        model: input.model ?? null,
        workspaceId: input.workspaceId ?? 'default',
        createdBy: input.createdBy ?? 'local-user',
        retryContextJson: JSON.stringify(retryContext),
        createdAt: timestamp,
        updatedAt: timestamp,
      }).returning();
      if (!row) throw new Error('INSERT RETURNING 未返回运行记录');
      return mapRun(row);
    } catch (error) {
      throw new Error(`创建 PostgreSQL Harness 运行失败：${input.id}`, { cause: error });
    }
  }

  async findRun(id: string, workspaceId?: string): Promise<HarnessRun | undefined> {
    try {
      const [row] = workspaceId
        ? await this.database.select().from(harnessRuns).where(and(eq(harnessRuns.id, id), eq(harnessRuns.workspaceId, workspaceId))).limit(1)
        : await this.database.select().from(harnessRuns).where(eq(harnessRuns.id, id)).limit(1);
      return row ? mapRun(row) : undefined;
    } catch (error) {
      throw new Error(`读取 PostgreSQL Harness 运行失败：${id}`, { cause: error });
    }
  }

  async findRetryContext(id: string, workspaceId: string): Promise<HarnessRetryContext | undefined> {
    try {
      const [row] = await this.database.select({ value: harnessRuns.retryContextJson }).from(harnessRuns).where(and(
        eq(harnessRuns.id, id), eq(harnessRuns.workspaceId, workspaceId),
      )).limit(1);
      return row ? mapRetryContext(row.value) : undefined;
    } catch (error) {
      throw new Error(`读取 PostgreSQL Harness 重试上下文失败：${id}`, { cause: error });
    }
  }

  async findCheckpoint(id: string, workspaceId: string): Promise<HarnessCheckpointRecord | undefined> {
    try {
      const [row] = await this.database.select({ value: harnessRuns.checkpointJson }).from(harnessRuns).where(and(
        eq(harnessRuns.id, id), eq(harnessRuns.workspaceId, workspaceId),
      )).limit(1);
      if (!row?.value) return undefined;
      const value = parseJson<unknown>(row.value, `Harness 检查点 ${id}`);
      if (!isHarnessCheckpoint(value)) return undefined;
      return { checkpoint: value, eventSequence: Number.isSafeInteger(value.eventSequence) ? Number(value.eventSequence) : 0 };
    } catch (error) {
      throw new Error(`读取 PostgreSQL Harness 检查点失败：${id}`, { cause: error });
    }
  }

  async saveCheckpoint(id: string, checkpoint: HarnessCheckpoint): Promise<void> {
    const serialized = JSON.stringify(checkpoint);
    if (Buffer.byteLength(serialized, 'utf8') > 4 * 1024 * 1024) throw new Error(`Harness 检查点超过 4 MiB 限制：${id}`);
    try {
      await this.database.transaction(async transaction => {
        const [run] = await transaction.select({ id: harnessRuns.id }).from(harnessRuns).where(eq(harnessRuns.id, id)).for('update');
        if (!run) throw new Error(`Harness 运行不存在：${id}`);
        const [latest] = await transaction.select({ sequence: sql<number>`coalesce(max(${harnessRunEvents.sequence}), 0)::int` })
          .from(harnessRunEvents).where(eq(harnessRunEvents.runId, id));
        const value = JSON.stringify({ ...checkpoint, eventSequence: Number(latest?.sequence ?? 0) });
        const rows = await transaction.update(harnessRuns).set({ checkpointJson: value, updatedAt: new Date().toISOString() })
          .where(and(eq(harnessRuns.id, id), eq(harnessRuns.status, 'running'))).returning({ id: harnessRuns.id });
        if (!rows.length) throw new Error(`Harness 运行已结束，不能更新检查点：${id}`);
      });
    } catch (error) {
      throw new Error(`保存 PostgreSQL Harness 检查点失败：${id}`, { cause: error });
    }
  }

  async createToolApproval(input: { id: string; runId: string; workspaceId: string; createdBy: string; toolCallId: string; toolName: string; summary: string }): Promise<HarnessToolApproval> {
    const timestamp = new Date().toISOString();
    try {
      const [row] = await this.database.insert(harnessToolApprovals).values({ ...input, status: 'pending', createdAt: timestamp, updatedAt: timestamp }).returning();
      if (!row) throw new Error('INSERT RETURNING 未返回工具确认记录');
      return mapApproval(row);
    } catch (error) {
      throw new Error(`创建 PostgreSQL Harness 工具确认失败：${input.id}`, { cause: error });
    }
  }

  async findToolApproval(id: string, workspaceId: string): Promise<HarnessToolApproval | undefined> {
    try {
      const [row] = await this.database.select().from(harnessToolApprovals).where(and(
        eq(harnessToolApprovals.id, id), eq(harnessToolApprovals.workspaceId, workspaceId),
      )).limit(1);
      return row ? mapApproval(row) : undefined;
    } catch (error) {
      throw new Error(`读取 PostgreSQL Harness 工具确认失败：${id}`, { cause: error });
    }
  }

  async resolveToolApproval(id: string, runId: string, workspaceId: string, userId: string, decision: 'approved' | 'denied'): Promise<boolean> {
    try {
      return await this.database.transaction(async transaction => {
        const [run] = await transaction.select({ id: harnessRuns.id, status: harnessRuns.status }).from(harnessRuns)
          .where(and(eq(harnessRuns.id, runId), eq(harnessRuns.workspaceId, workspaceId))).for('update');
        const [approval] = await transaction.select().from(harnessToolApprovals).where(and(
          eq(harnessToolApprovals.id, id), eq(harnessToolApprovals.runId, runId), eq(harnessToolApprovals.workspaceId, workspaceId),
        )).for('update');
        if (!run || run.status !== 'running' || !approval || approval.createdBy !== userId || approval.status !== 'pending') return false;
        const updated = await transaction.update(harnessToolApprovals).set({ status: decision, updatedAt: new Date().toISOString() })
          .where(and(eq(harnessToolApprovals.id, id), eq(harnessToolApprovals.status, 'pending'))).returning({ id: harnessToolApprovals.id });
        return updated.length === 1;
      });
    } catch (error) {
      throw new Error(`处理 PostgreSQL Harness 工具确认失败：${id}`, { cause: error });
    }
  }

  async completeToolApproval(id: string, status: 'consumed' | 'interrupted'): Promise<void> {
    try {
      await this.database.update(harnessToolApprovals).set({ status, updatedAt: new Date().toISOString() }).where(and(
        eq(harnessToolApprovals.id, id), sql`${harnessToolApprovals.status} IN ('pending', 'approved', 'denied')`,
      ));
    } catch (error) {
      throw new Error(`完成 PostgreSQL Harness 工具确认失败：${id}`, { cause: error });
    }
  }

  async interruptPendingToolApprovals(runId: string): Promise<void> {
    try {
      await this.database.update(harnessToolApprovals).set({ status: 'interrupted', updatedAt: new Date().toISOString() }).where(and(
        eq(harnessToolApprovals.runId, runId), sql`${harnessToolApprovals.status} IN ('pending', 'approved')`,
      ));
    } catch (error) {
      throw new Error(`中断 PostgreSQL Harness 待处理工具确认失败：${runId}`, { cause: error });
    }
  }

  async listRuns(limit = 100, workspaceId?: string): Promise<HarnessRun[]> {
    const boundedLimit = Math.max(1, Math.min(Math.trunc(limit), 500));
    try {
      const rows = workspaceId
        ? await this.database.select().from(harnessRuns).where(eq(harnessRuns.workspaceId, workspaceId)).orderBy(desc(harnessRuns.createdAt)).limit(boundedLimit)
        : await this.database.select().from(harnessRuns).orderBy(desc(harnessRuns.createdAt)).limit(boundedLimit);
      return rows.map(mapRun);
    } catch (error) {
      throw new Error(`读取 PostgreSQL Harness 运行列表失败${workspaceId ? `：${workspaceId}` : ''}`, { cause: error });
    }
  }

  async listRunningRuns(): Promise<HarnessRun[]> {
    try {
      const rows = await this.database.select().from(harnessRuns).where(eq(harnessRuns.status, 'running')).orderBy(asc(harnessRuns.createdAt));
      return rows.map(mapRun);
    } catch (error) {
      throw new Error('读取 PostgreSQL 运行中的 Harness 列表失败', { cause: error });
    }
  }

  async updateRun(id: string, input: HarnessRunUpdate): Promise<HarnessRun | undefined> {
    try {
      return await this.database.transaction(async transaction => {
        const [current] = await transaction.select().from(harnessRuns).where(eq(harnessRuns.id, id)).for('update');
        if (!current) return undefined;
        const status = input.status ?? current.status;
        const completedAt = ['succeeded', 'failed', 'cancelled'].includes(status) ? new Date().toISOString() : null;
        const [updated] = await transaction.update(harnessRuns).set({
          status,
          currentStep: input.currentStep ?? current.currentStep,
          errorMessage: input.errorMessage === undefined ? current.errorMessage : input.errorMessage,
          model: input.model ?? current.model,
          chatProviderId: input.chatProviderId ?? current.chatProviderId,
          updatedAt: new Date().toISOString(),
          completedAt,
        }).where(eq(harnessRuns.id, id)).returning();
        return updated ? mapRun(updated) : undefined;
      });
    } catch (error) {
      throw new Error(`更新 PostgreSQL Harness 运行失败：${id}`, { cause: error });
    }
  }

  async appendEvent(runId: string, event: ChatStreamEvent, state: HarnessEventState): Promise<HarnessRunEvent> {
    try {
      return await this.database.transaction(async transaction => {
        const [run] = await transaction.select().from(harnessRuns).where(eq(harnessRuns.id, runId)).for('update');
        if (!run) throw new Error(`Harness 运行不存在：${runId}`);
        const [latest] = await transaction.select({ sequence: sql<number>`coalesce(max(${harnessRunEvents.sequence}), 0)::int` })
          .from(harnessRunEvents).where(eq(harnessRunEvents.runId, runId));
        const sequence = Number(latest?.sequence ?? 0) + 1;
        const id = randomUUID();
        const createdAt = new Date().toISOString();
        const [eventRow] = await transaction.insert(harnessRunEvents).values({
          id, runId, sequence, eventJson: JSON.stringify(event), createdAt,
        }).returning();
        if (!eventRow) throw new Error(`Harness 事件写入后无法读取：${id}`);
        const status = state.status ?? 'running';
        const isTerminal = ['succeeded', 'failed', 'cancelled'].includes(status);
        const isDone = event.type === 'done';
        await transaction.update(harnessRuns).set({
          status,
          currentStep: state.currentStep,
          errorMessage: state.errorMessage ?? null,
          model: state.model ?? run.model,
          chatProviderId: state.chatProviderId ?? run.chatProviderId,
          ...(isDone ? { retryContextJson: '{}', checkpointJson: null } : {}),
          updatedAt: createdAt,
          completedAt: isTerminal ? createdAt : null,
        }).where(eq(harnessRuns.id, runId));
        return mapEvent(eventRow);
      });
    } catch (error) {
      throw new Error(`追加 PostgreSQL Harness 事件失败：${runId}`, { cause: error });
    }
  }

  async listEvents(runId: string): Promise<HarnessRunEvent[]> {
    try {
      const rows = await this.database.select().from(harnessRunEvents).where(eq(harnessRunEvents.runId, runId)).orderBy(asc(harnessRunEvents.sequence));
      return rows.map(mapEvent);
    } catch (error) {
      throw new Error(`读取 PostgreSQL Harness 事件失败：${runId}`, { cause: error });
    }
  }
}
