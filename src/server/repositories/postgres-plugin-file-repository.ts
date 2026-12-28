import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray } from 'drizzle-orm';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { PluginFileRecord } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { PostgresDrizzleDatabase } from '../database/postgres-drizzle.ts';
import { pluginFiles } from '../database/schema/postgres.ts';
import type { CreatePluginFileInput, PluginFileRepository } from './plugin-file-repository.ts';

function mapPluginFile(row: typeof pluginFiles.$inferSelect): PluginFileRecord {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    threadId: row.threadId ?? null,
    messageId: row.messageId ?? null,
    kind: row.kind === 'artifact' ? 'artifact' : 'upload',
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    checksum: row.checksum,
    providerId: row.providerId,
    objectKey: row.objectKey,
    savedDocumentId: row.savedDocumentId ?? null,
    createdAt: row.createdAt,
  };
}

export class PostgresPluginFileRepository implements PluginFileRepository {
  constructor(private readonly database: PostgresDrizzleDatabase) {}

  async create(input: CreatePluginFileInput): Promise<PluginFileRecord> {
    const values = {
      id: input.id ?? randomUUID(),
      workspaceId: input.workspaceId,
      threadId: input.threadId ?? null,
      messageId: input.messageId ?? null,
      kind: input.kind,
      fileName: input.fileName,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      checksum: input.checksum ?? '',
      providerId: input.providerId,
      objectKey: input.objectKey,
      savedDocumentId: input.savedDocumentId ?? null,
      createdAt: new Date().toISOString(),
    };
    await this.database.insert(pluginFiles).values(values);
    return { ...values, kind: values.kind as 'upload' | 'artifact' };
  }

  async findById(workspaceId: string, id: string): Promise<PluginFileRecord | undefined> {
    const [row] = await this.database.select().from(pluginFiles)
      .where(and(eq(pluginFiles.workspaceId, workspaceId), eq(pluginFiles.id, id))).limit(1);
    return row ? mapPluginFile(row) : undefined;
  }

  async findByIds(workspaceId: string, ids: string[]): Promise<PluginFileRecord[]> {
    if (ids.length === 0) return [];
    const rows = await this.database.select().from(pluginFiles)
      .where(and(eq(pluginFiles.workspaceId, workspaceId), inArray(pluginFiles.id, [...new Set(ids)].slice(0, 500))));
    return rows.map(mapPluginFile);
  }

  async listByWorkspace(workspaceId: string): Promise<PluginFileRecord[]> {
    const rows = await this.database.select().from(pluginFiles)
      .where(eq(pluginFiles.workspaceId, workspaceId)).orderBy(desc(pluginFiles.createdAt));
    return rows.map(mapPluginFile);
  }

  async update(workspaceId: string, id: string, values: { savedDocumentId?: string | null; messageId?: string | null }): Promise<void> {
    const patch: Record<string, string | null> = {};
    if (values.savedDocumentId !== undefined) patch.savedDocumentId = values.savedDocumentId;
    if (values.messageId !== undefined) patch.messageId = values.messageId;
    if (Object.keys(patch).length === 0) return;
    await this.database.update(pluginFiles).set(patch).where(and(eq(pluginFiles.workspaceId, workspaceId), eq(pluginFiles.id, id)));
  }

  async markSavedDocumentByFileId(fileId: string, documentId: string): Promise<void> {
    await this.database.update(pluginFiles).set({ savedDocumentId: documentId }).where(eq(pluginFiles.id, fileId));
  }
}
