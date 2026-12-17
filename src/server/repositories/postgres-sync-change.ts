import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { PostgresDrizzleDatabase } from '../database/postgres-drizzle.ts';
import { syncChanges, syncEntityVersions } from '../database/schema/postgres.ts';
import type { SyncChange, SyncEntityType, SyncJsonValue, SyncOperation } from '../sync/types.ts';

type PostgresTransaction = Parameters<Parameters<PostgresDrizzleDatabase['transaction']>[0]>[0];

/** PostgreSQL 用户和工作区事务使用同一版本日志格式，供后续云端同步仓储读取。 */
export async function appendPostgresSyncChange(
  transaction: PostgresTransaction,
  input: {
    workspaceId: string;
    entityType: SyncEntityType;
    entityId: string;
    operation: SyncOperation;
    data?: Record<string, SyncJsonValue>;
    baseRevision?: number;
    deviceId?: string;
    updatedAt: string;
  },
): Promise<SyncChange> {
  const versionKey = `${input.workspaceId}:${input.entityType}:${input.entityId}`;
  await transaction.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${versionKey}, 0))`);
  const [current] = await transaction.select({
    revision: syncEntityVersions.revision,
  }).from(syncEntityVersions).where(and(
    eq(syncEntityVersions.workspaceId, input.workspaceId),
    eq(syncEntityVersions.entityType, input.entityType),
    eq(syncEntityVersions.entityId, input.entityId),
  ))
    .for('update');
  const baseRevision = current?.revision ?? 0;
  if (input.baseRevision !== undefined && input.baseRevision !== baseRevision) {
    throw new Error(`同步变更基线已过期：${input.entityType}/${input.entityId}，期望 ${baseRevision}，收到 ${input.baseRevision}`);
  }
  const revision = baseRevision + 1;
  const changeId = randomUUID();
  const deviceId = input.deviceId ?? 'cloud-server';
  const dataJson = input.data ? JSON.stringify(input.data) : null;

  await transaction.insert(syncChanges).values({
    changeId,
    workspaceId: input.workspaceId,
    entityType: input.entityType,
    entityId: input.entityId,
    operation: input.operation,
    baseRevision,
    revision,
    deviceId,
    updatedAt: input.updatedAt,
    dataJson,
  });
  await transaction.insert(syncEntityVersions).values({
    workspaceId: input.workspaceId,
    entityType: input.entityType,
    entityId: input.entityId,
    revision,
    deviceId,
    operation: input.operation,
    updatedAt: input.updatedAt,
    dataJson,
    changeId,
  }).onConflictDoUpdate({
    target: [syncEntityVersions.workspaceId, syncEntityVersions.entityType, syncEntityVersions.entityId],
    set: { revision, deviceId, operation: input.operation, updatedAt: input.updatedAt, dataJson, changeId },
  });
  return {
    changeId,
    workspaceId: input.workspaceId,
    entityType: input.entityType,
    entityId: input.entityId,
    operation: input.operation,
    baseRevision,
    revision: { revision, deviceId, updatedAt: input.updatedAt },
    ...(input.data ? { data: input.data } : {}),
  };
}
