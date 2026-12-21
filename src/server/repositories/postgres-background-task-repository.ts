import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { PostgresDrizzleDatabase } from '../database/postgres-drizzle.ts';
import { backgroundTasks, documents, sourceMigrationEvents, storageObjects } from '../database/schema/postgres.ts';
import type { BackgroundTask, KnowledgeDocument, SourceMigrationEvent } from '../../shared/contracts.ts';
import type { BackgroundTaskRepository, BackgroundTaskUpdate } from './background-task-repository.ts';

type BackgroundTaskRow = typeof backgroundTasks.$inferSelect;

function parsePayload(json: string, taskId: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json) as unknown;
  } catch (error) {
    throw new Error(`解析 PostgreSQL 后台任务负载失败：${taskId}`, { cause: error });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`PostgreSQL 后台任务负载不是对象：${taskId}`);
  return parsed as Record<string, unknown>;
}

function mapTask(row: BackgroundTaskRow): BackgroundTask {
  const payload = parsePayload(row.payloadJson, row.id);
  const isExpiredStagedFile = row.type === 'document-import'
    && typeof payload.stagingFileId === 'string'
    && payload.content === undefined
    && payload.url === undefined
    && ['failed', 'cancelled'].includes(row.status)
    && (!row.updatedAt || Date.parse(row.updatedAt) < Date.now() - 7 * 24 * 60 * 60 * 1000);
  const documentIds = Array.isArray(payload.documentIds) ? payload.documentIds : [];
  return {
    id: row.id,
    type: row.type as BackgroundTask['type'],
    status: row.status as BackgroundTask['status'],
    progress: row.progress,
    ...(row.message ? { message: row.message } : {}),
    ...(row.errorMessage ? { errorMessage: row.errorMessage } : {}),
    ...(row.resultId ? { resultId: row.resultId } : {}),
    ...(['failed', 'cancelled'].includes(row.status) ? { retryable: !isExpiredStagedFile } : {}),
    ...(isExpiredStagedFile ? { retryBlockedReason: '原始文件暂存已超过 7 天保留期，请重新上传后再试。' } : {}),
    ...(typeof payload.sourceProviderId === 'string' && typeof payload.targetProviderId === 'string' ? {
      storageMigration: {
        sourceProviderId: payload.sourceProviderId,
        targetProviderId: payload.targetProviderId,
        totalObjects: documentIds.length,
      },
    } : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapLegacyDocument(row: typeof documents.$inferSelect): KnowledgeDocument {
  let tags: string[] = [];
  let keywords: string[] = [];
  try {
    const parsed = JSON.parse(row.tagsJson) as unknown;
    if (Array.isArray(parsed) && parsed.every(tag => typeof tag === 'string')) tags = parsed;
  } catch {
    console.warn(`读取 PostgreSQL 迁移文档标签失败，已使用空标签：${row.id}`);
  }
  try {
    const parsed = JSON.parse(row.keywordsJson) as unknown;
    if (Array.isArray(parsed) && parsed.every(keyword => typeof keyword === 'string')) keywords = parsed;
  } catch {
    console.warn(`读取 PostgreSQL 迁移文档关键词失败，已使用空关键词：${row.id}`);
  }
  return {
    id: row.id,
    knowledgeBaseId: row.knowledgeBaseId,
    title: row.title,
    sourceType: row.sourceType as KnowledgeDocument['sourceType'],
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    chunkCount: row.chunkCount,
    status: row.status as KnowledgeDocument['status'],
    ...(row.errorMessage ? { errorMessage: row.errorMessage } : {}),
    ...(row.embeddingModel ? { embeddingModel: row.embeddingModel } : {}),
    ...(row.embeddingDimensions === null ? {} : { embeddingDimensions: row.embeddingDimensions }),
    ...(row.parserVersion ? { parserVersion: row.parserVersion } : {}),
    ...(row.chunkerVersion ? { chunkerVersion: row.chunkerVersion } : {}),
    summary: row.summary,
    keywords,
    folderPath: row.folderPath,
    tags,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function workspaceTaskFilter(workspaceId: string) {
  return and(
    sql`coalesce(${backgroundTasks.payloadJson}::jsonb ->> 'workspaceId', 'default') = ${workspaceId}`,
    sql`${backgroundTasks.type} NOT IN ('legacy-source-migration', 'storage-migration')`,
  );
}

function boundedLimit(limit: number): number {
  return Math.max(1, Math.min(Math.trunc(limit), 500));
}

/** 使用 PostgreSQL 原子领取任务，并保留重试、恢复和旧源迁移审计语义。 */
export class PostgresBackgroundTaskRepository implements BackgroundTaskRepository {
  constructor(private readonly database: PostgresDrizzleDatabase) {}

  async create(type: BackgroundTask['type'], payload: Record<string, unknown>): Promise<BackgroundTask> {
    const id = randomUUID();
    const timestamp = new Date().toISOString();
    try {
      const [row] = await this.database.insert(backgroundTasks).values({
        id, type, status: 'queued', payloadJson: JSON.stringify(payload), progress: 0,
        createdAt: timestamp, updatedAt: timestamp,
      }).returning();
      if (!row) throw new Error('INSERT RETURNING 未返回后台任务');
      return mapTask(row);
    } catch (error) {
      throw new Error(`创建 PostgreSQL 后台任务失败：${id}`, { cause: error });
    }
  }

  async findById(id: string, workspaceId?: string): Promise<BackgroundTask | undefined> {
    try {
      const [row] = workspaceId
        ? await this.database.select().from(backgroundTasks).where(and(eq(backgroundTasks.id, id), workspaceTaskFilter(workspaceId))).limit(1)
        : await this.database.select().from(backgroundTasks).where(eq(backgroundTasks.id, id)).limit(1);
      return row ? mapTask(row) : undefined;
    } catch (error) {
      throw new Error(`读取 PostgreSQL 后台任务失败：${id}`, { cause: error });
    }
  }

  async findActiveSyncDocumentImport(documentId: string): Promise<BackgroundTask | undefined> {
    try {
      const [row] = await this.database.select().from(backgroundTasks).where(and(
        eq(backgroundTasks.type, 'document-import'),
        sql`${backgroundTasks.status} IN ('queued', 'running')`,
        sql`${backgroundTasks.payloadJson}::jsonb ->> 'suppressSyncChange' = 'true'`,
        sql`${backgroundTasks.payloadJson}::jsonb ->> 'documentId' = ${documentId}`,
      )).orderBy(desc(backgroundTasks.createdAt)).limit(1);
      return row ? mapTask(row) : undefined;
    } catch (error) {
      throw new Error(`查找 PostgreSQL 同步文档导入任务失败：${documentId}`, { cause: error });
    }
  }

  async findLatestDocumentImport(documentId: string, workspaceId: string): Promise<BackgroundTask | undefined> {
    try {
      const [row] = await this.database.select().from(backgroundTasks).where(and(
        eq(backgroundTasks.type, 'document-import'),
        eq(backgroundTasks.resultId, documentId),
        sql`${backgroundTasks.status} IN ('failed', 'cancelled')`,
        workspaceTaskFilter(workspaceId),
      )).orderBy(desc(backgroundTasks.updatedAt), desc(backgroundTasks.createdAt)).limit(1);
      return row ? mapTask(row) : undefined;
    } catch (error) {
      throw new Error(`查找 PostgreSQL 文档导入重试任务失败：${documentId}`, { cause: error });
    }
  }

  async getPayload(id: string): Promise<Record<string, unknown> | undefined> {
    try {
      const [row] = await this.database.select({ payloadJson: backgroundTasks.payloadJson }).from(backgroundTasks)
        .where(eq(backgroundTasks.id, id)).limit(1);
      return row ? parsePayload(row.payloadJson, id) : undefined;
    } catch (error) {
      throw new Error(`读取 PostgreSQL 后台任务负载失败：${id}`, { cause: error });
    }
  }

  async list(limit = 100, workspaceId?: string): Promise<BackgroundTask[]> {
    try {
      const maximum = boundedLimit(limit);
      const rows = workspaceId
        ? await this.database.select().from(backgroundTasks).where(workspaceTaskFilter(workspaceId)).orderBy(desc(backgroundTasks.createdAt)).limit(maximum)
        : await this.database.select().from(backgroundTasks).orderBy(desc(backgroundTasks.createdAt)).limit(maximum);
      return rows.map(mapTask);
    } catch (error) {
      throw new Error(`读取 PostgreSQL 后台任务列表失败${workspaceId ? `：${workspaceId}` : ''}`, { cause: error });
    }
  }

  async listInstanceTasks(limit = 100): Promise<BackgroundTask[]> {
    try {
      const rows = await this.database.select().from(backgroundTasks).where(and(
        sql`${backgroundTasks.type} IN ('legacy-source-migration', 'storage-migration')`,
        sql`${backgroundTasks.payloadJson}::jsonb ->> 'workspaceId' IS NULL`,
      )).orderBy(desc(backgroundTasks.createdAt)).limit(boundedLimit(limit));
      return rows.map(mapTask);
    } catch (error) {
      throw new Error('读取 PostgreSQL 实例级后台任务列表失败', { cause: error });
    }
  }

  async update(id: string, values: BackgroundTaskUpdate): Promise<void> {
    try {
      await this.database.transaction(async transaction => {
        const [current] = await transaction.select().from(backgroundTasks).where(eq(backgroundTasks.id, id)).for('update');
        if (!current) throw new Error(`后台任务不存在：${id}`);
        await transaction.update(backgroundTasks).set({
          status: values.status ?? current.status,
          progress: values.progress ?? current.progress,
          message: values.message === undefined ? current.message : values.message,
          errorMessage: values.errorMessage === undefined ? current.errorMessage : values.errorMessage,
          resultId: values.resultId === undefined ? current.resultId : values.resultId,
          payloadJson: values.payload === undefined ? current.payloadJson : JSON.stringify(values.payload),
          updatedAt: new Date().toISOString(),
        }).where(eq(backgroundTasks.id, id));
      });
    } catch (error) {
      throw new Error(`更新 PostgreSQL 后台任务失败：${id}`, { cause: error });
    }
  }

  async cancel(id: string, workspaceId?: string): Promise<boolean> {
    try {
      const conditions = [
        eq(backgroundTasks.id, id),
        sql`${backgroundTasks.status} IN ('queued', 'running')`,
      ];
      if (workspaceId) conditions.push(workspaceTaskFilter(workspaceId)!);
      const rows = await this.database.update(backgroundTasks).set({
        status: 'cancelled', message: '已取消', updatedAt: new Date().toISOString(),
      }).where(and(...conditions)).returning({ id: backgroundTasks.id });
      return rows.length > 0;
    } catch (error) {
      throw new Error(`取消 PostgreSQL 后台任务失败：${id}`, { cause: error });
    }
  }

  async retry(id: string, workspaceId?: string): Promise<BackgroundTask | undefined> {
    try {
      return await this.database.transaction(async transaction => {
        const conditions = [eq(backgroundTasks.id, id)];
        if (workspaceId) conditions.push(workspaceTaskFilter(workspaceId)!);
        const [row] = await transaction.select().from(backgroundTasks).where(and(...conditions)).for('update');
        if (!row || !['failed', 'cancelled'].includes(row.status)) return undefined;
        const payload = parsePayload(row.payloadJson, id);
        const needsStagedUpload = row.type === 'document-import'
          && typeof payload.stagingFileId === 'string'
          && payload.content === undefined
          && payload.url === undefined;
        if (needsStagedUpload && (!row.updatedAt || Date.parse(row.updatedAt) < Date.now() - 7 * 24 * 60 * 60 * 1000)) return undefined;
        const [updated] = await transaction.update(backgroundTasks).set({
          status: 'queued', progress: 0, message: '等待重试', errorMessage: null, updatedAt: new Date().toISOString(),
        }).where(and(eq(backgroundTasks.id, id), sql`${backgroundTasks.status} IN ('failed', 'cancelled')`)).returning();
        return updated ? mapTask(updated) : undefined;
      });
    } catch (error) {
      throw new Error(`重试 PostgreSQL 后台任务失败：${id}`, { cause: error });
    }
  }

  async getStatus(id: string): Promise<BackgroundTask['status'] | undefined> {
    try {
      const [row] = await this.database.select({ status: backgroundTasks.status }).from(backgroundTasks)
        .where(eq(backgroundTasks.id, id)).limit(1);
      return row?.status as BackgroundTask['status'] | undefined;
    } catch (error) {
      throw new Error(`读取 PostgreSQL 后台任务状态失败：${id}`, { cause: error });
    }
  }

  async listProtectedUploadStagingIds(): Promise<Set<string>> {
    try {
      const rows = await this.database.select({ status: backgroundTasks.status, payloadJson: backgroundTasks.payloadJson, updatedAt: backgroundTasks.updatedAt })
        .from(backgroundTasks).where(sql`${backgroundTasks.status} IN ('queued', 'running', 'failed', 'cancelled')`);
      const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
      const ids = new Set<string>();
      for (const row of rows) {
        if ((row.status === 'failed' || row.status === 'cancelled') && (!row.updatedAt || Date.parse(row.updatedAt) < cutoff)) continue;
        const payload = parsePayload(row.payloadJson, 'staging-protection');
        if (typeof payload.stagingFileId === 'string' && /^[0-9a-f-]{36}$/iu.test(payload.stagingFileId)) ids.add(payload.stagingFileId);
      }
      return ids;
    } catch (error) {
      throw new Error('读取 PostgreSQL 受保护上传暂存列表失败', { cause: error });
    }
  }

  async claimNext(): Promise<{ task: BackgroundTask; payload: Record<string, unknown> } | undefined> {
    try {
      return await this.database.transaction(async transaction => {
        const [row] = await transaction.select().from(backgroundTasks).where(eq(backgroundTasks.status, 'queued'))
          .orderBy(asc(backgroundTasks.createdAt)).limit(1).for('update', { skipLocked: true });
        if (!row) return undefined;
        const timestamp = new Date().toISOString();
        const [claimed] = await transaction.update(backgroundTasks).set({
          status: 'running', message: '正在处理', updatedAt: timestamp,
        }).where(and(eq(backgroundTasks.id, row.id), eq(backgroundTasks.status, 'queued'))).returning();
        if (!claimed) return undefined;
        return { task: mapTask(claimed), payload: parsePayload(claimed.payloadJson, claimed.id) };
      });
    } catch (error) {
      throw new Error('领取 PostgreSQL 下一个后台任务失败', { cause: error });
    }
  }

  async recoverRunning(): Promise<void> {
    try {
      await this.database.update(backgroundTasks).set({
        status: 'queued', message: '服务重启后继续执行', updatedAt: new Date().toISOString(),
      }).where(eq(backgroundTasks.status, 'running'));
    } catch (error) {
      throw new Error('恢复 PostgreSQL 中断的后台任务失败', { cause: error });
    }
  }

  async recordMigrationEvent(input: { taskId: string; documentId: string; outcome: 'succeeded' | 'failed'; details?: string }): Promise<void> {
    try {
      await this.database.insert(sourceMigrationEvents).values({
        id: randomUUID(), taskId: input.taskId, documentId: input.documentId, outcome: input.outcome,
        details: input.details ?? null, createdAt: new Date().toISOString(),
      });
    } catch (error) {
      throw new Error(`记录 PostgreSQL 源文件迁移事件失败：${input.taskId}/${input.documentId}`, { cause: error });
    }
  }

  async listLegacySourceDocuments(knowledgeBaseId?: string): Promise<KnowledgeDocument[]> {
    try {
      const hasRawContent = sql`length(${documents.rawContent}) > 0`;
      const withoutObject = sql`NOT EXISTS (SELECT 1 FROM ${storageObjects} WHERE ${storageObjects.documentId} = ${documents.id})`;
      const rows = knowledgeBaseId
        ? await this.database.select().from(documents).where(and(
          eq(documents.knowledgeBaseId, knowledgeBaseId), hasRawContent, withoutObject,
        )).orderBy(asc(documents.createdAt))
        : await this.database.select().from(documents).where(and(hasRawContent, withoutObject)).orderBy(asc(documents.createdAt));
      return rows.map(mapLegacyDocument);
    } catch (error) {
      throw new Error(`读取 PostgreSQL 旧正文文档失败${knowledgeBaseId ? `：${knowledgeBaseId}` : ''}`, { cause: error });
    }
  }

  async listMigrationEvents(taskId: string): Promise<SourceMigrationEvent[]> {
    try {
      const rows = await this.database.select().from(sourceMigrationEvents)
        .where(eq(sourceMigrationEvents.taskId, taskId)).orderBy(asc(sourceMigrationEvents.createdAt));
      return rows.map(row => ({
        id: row.id,
        taskId: row.taskId,
        documentId: row.documentId,
        outcome: row.outcome as SourceMigrationEvent['outcome'],
        ...(row.details ? { details: row.details } : {}),
        createdAt: row.createdAt,
      }));
    } catch (error) {
      throw new Error(`读取 PostgreSQL 源文件迁移事件失败：${taskId}`, { cause: error });
    }
  }
}
