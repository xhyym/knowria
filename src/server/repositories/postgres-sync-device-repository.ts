import { and, desc, eq, max, sql } from 'drizzle-orm';
import type { SyncCursorAcknowledgement, SyncDeviceRecord, SyncDeviceStatus } from '../../shared/contracts.ts';
import type { PostgresDrizzleDatabase } from '../database/postgres-drizzle.ts';
import { syncChanges, syncDeviceCursors, syncDevices } from '../database/schema/postgres.ts';
import type { SyncDeviceRepository } from './sync-device-repository.ts';

type PostgresTransaction = Parameters<Parameters<PostgresDrizzleDatabase['transaction']>[0]>[0];
type PostgresQueryable = PostgresTransaction | PostgresDrizzleDatabase;

function mapDevice(row: typeof syncDevices.$inferSelect, lastAcknowledgedAt?: string | null): SyncDeviceRecord {
  return {
    id: row.deviceId,
    name: row.name,
    status: row.status as SyncDeviceStatus,
    createdAt: row.createdAt,
    lastSeenAt: row.lastSeenAt,
    ...(row.trustedAt ? { trustedAt: row.trustedAt } : {}),
    ...(row.revokedAt ? { revokedAt: row.revokedAt } : {}),
    ...(lastAcknowledgedAt ? { lastAcknowledgedAt } : {}),
  };
}

function mapCursor(row: typeof syncDeviceCursors.$inferSelect): SyncCursorAcknowledgement {
  return {
    workspaceId: row.workspaceId,
    position: String(row.position),
    deliveredPosition: String(row.deliveredPosition),
    ...(row.acknowledgedAt ? { acknowledgedAt: row.acknowledgedAt } : {}),
  };
}

async function findDevice(transaction: PostgresQueryable, userId: string, deviceId: string): Promise<SyncDeviceRecord | undefined> {
  const [row] = await transaction.select().from(syncDevices).where(and(
    eq(syncDevices.userId, userId), eq(syncDevices.deviceId, deviceId),
  )).limit(1);
  if (!row) return undefined;
  const [cursor] = await transaction.select({ lastAcknowledgedAt: sql<string | null>`max(${syncDeviceCursors.acknowledgedAt})` })
    .from(syncDeviceCursors).where(and(
      eq(syncDeviceCursors.userId, userId), eq(syncDeviceCursors.deviceId, deviceId),
    ));
  return mapDevice(row, cursor?.lastAcknowledgedAt);
}

/** PostgreSQL 设备登记和游标仓储，保留待确认、信任、撤销生命周期。 */
export class PostgresSyncDeviceRepository implements SyncDeviceRepository {
  constructor(private readonly database: PostgresDrizzleDatabase) {}

  async observe(input: { id: string; userId: string; name: string; observedAt: string }): Promise<SyncDeviceRecord> {
    try {
      await this.database.insert(syncDevices).values({
        deviceId: input.id, userId: input.userId, name: input.name, status: 'pending',
        createdAt: input.observedAt, lastSeenAt: input.observedAt,
      }).onConflictDoNothing();
      await this.database.update(syncDevices).set({ name: input.name, lastSeenAt: input.observedAt })
        .where(and(eq(syncDevices.deviceId, input.id), eq(syncDevices.userId, input.userId), sql`${syncDevices.status} <> 'revoked'`));
      const record = await this.findForUser(input.userId, input.id);
      if (!record) throw new Error('设备登记后无法读取');
      return record;
    } catch (error) {
      throw new Error(`登记 PostgreSQL 同步设备失败：${input.userId}/${input.id}`, { cause: error });
    }
  }

  async listForUser(userId: string): Promise<SyncDeviceRecord[]> {
    try {
      const rows = await this.database.select({
        device: syncDevices,
        lastAcknowledgedAt: sql<string | null>`max(${syncDeviceCursors.acknowledgedAt})`,
      }).from(syncDevices).leftJoin(syncDeviceCursors, and(
        eq(syncDeviceCursors.deviceId, syncDevices.deviceId), eq(syncDeviceCursors.userId, syncDevices.userId),
      )).where(eq(syncDevices.userId, userId)).groupBy(syncDevices.deviceId, syncDevices.userId)
        .orderBy(desc(syncDevices.lastSeenAt));
      return rows.map(row => mapDevice(row.device, row.lastAcknowledgedAt));
    } catch (error) {
      throw new Error(`读取 PostgreSQL 用户同步设备失败：${userId}`, { cause: error });
    }
  }

  async findForUser(userId: string, deviceId: string): Promise<SyncDeviceRecord | undefined> {
    try {
      return await findDevice(this.database, userId, deviceId);
    } catch (error) {
      throw new Error(`读取 PostgreSQL 同步设备失败：${userId}/${deviceId}`, { cause: error });
    }
  }

  async trustForUser(userId: string, deviceId: string, trustedAt: string, trustingDeviceId?: string): Promise<SyncDeviceRecord | undefined> {
    try {
      return await this.database.transaction(async transaction => {
        await transaction.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${userId}, 0))`);
        const device = await findDevice(transaction, userId, deviceId);
        if (!device || device.status === 'revoked') return undefined;
        if (device.status === 'pending') {
          const [trusted] = await transaction.select({ count: sql<number>`count(*)::int` }).from(syncDevices).where(and(
            eq(syncDevices.userId, userId), eq(syncDevices.status, 'trusted'),
          ));
          if (Number(trusted?.count ?? 0) > 0) {
            if (!trustingDeviceId) return device;
            const [authorizer] = await transaction.select({ deviceId: syncDevices.deviceId }).from(syncDevices).where(and(
              eq(syncDevices.userId, userId), eq(syncDevices.deviceId, trustingDeviceId), eq(syncDevices.status, 'trusted'),
            )).limit(1);
            if (!authorizer) return device;
          }
          await transaction.update(syncDevices).set({ status: 'trusted', trustedAt, revokedAt: null })
            .where(and(eq(syncDevices.userId, userId), eq(syncDevices.deviceId, deviceId), eq(syncDevices.status, 'pending')));
        }
        return findDevice(transaction, userId, deviceId);
      });
    } catch (error) {
      throw new Error(`确认 PostgreSQL 同步设备失败：${userId}/${deviceId}`, { cause: error });
    }
  }

  async revokeForUser(userId: string, deviceId: string, revokedAt: string): Promise<SyncDeviceRecord | undefined> {
    try {
      await this.database.update(syncDevices).set({ status: 'revoked', revokedAt }).where(and(
        eq(syncDevices.userId, userId), eq(syncDevices.deviceId, deviceId), sql`${syncDevices.status} <> 'revoked'`,
      ));
      return this.findForUser(userId, deviceId);
    } catch (error) {
      throw new Error(`撤销 PostgreSQL 同步设备失败：${userId}/${deviceId}`, { cause: error });
    }
  }

  async acknowledgeCursor(input: { userId: string; deviceId: string; workspaceId: string; position: number; acknowledgedAt: string }): Promise<SyncCursorAcknowledgement> {
    try {
      return await this.database.transaction(async transaction => {
        await this.requireTrustedDevice(transaction, input.userId, input.deviceId);
        await this.lockCursor(transaction, input.userId, input.deviceId, input.workspaceId);
        const latest = await this.latestPosition(transaction, input.workspaceId);
        const cursor = await this.readCursorInTransaction(transaction, input.userId, input.deviceId, input.workspaceId);
        if (input.position > latest) throw new Error(`游标超出最新变更位置：${input.position}/${latest}`);
        if (input.position > Number(cursor?.deliveredPosition ?? 0)) throw new Error('游标超过此设备已下发的位置');
        if (input.position < Number(cursor?.position ?? 0)) throw new Error('游标不能倒退');
        const [row] = await transaction.insert(syncDeviceCursors).values({
          userId: input.userId, deviceId: input.deviceId, workspaceId: input.workspaceId,
          position: input.position, deliveredPosition: Number(cursor?.deliveredPosition ?? 0), acknowledgedAt: input.acknowledgedAt,
        }).onConflictDoUpdate({
          target: [syncDeviceCursors.deviceId, syncDeviceCursors.userId, syncDeviceCursors.workspaceId],
          set: { position: input.position, acknowledgedAt: input.acknowledgedAt },
        }).returning();
        if (!row) throw new Error('写入游标后无法读取');
        return mapCursor(row);
      });
    } catch (error) {
      throw new Error(`确认 PostgreSQL 同步游标失败：${input.userId}/${input.deviceId}/${input.workspaceId}`, { cause: error });
    }
  }

  async recordDeliveredCursor(input: { userId: string; deviceId: string; workspaceId: string; requestedPosition: number; deliveredPosition: number }): Promise<SyncCursorAcknowledgement> {
    try {
      return await this.database.transaction(async transaction => {
        await this.requireTrustedDevice(transaction, input.userId, input.deviceId);
        await this.lockCursor(transaction, input.userId, input.deviceId, input.workspaceId);
        const current = await this.readCursorInTransaction(transaction, input.userId, input.deviceId, input.workspaceId);
        const maximumRequestPosition = Math.max(Number(current?.position ?? 0), Number(current?.deliveredPosition ?? 0));
        if (input.requestedPosition > maximumRequestPosition) throw new Error('请求游标超过此设备已确认或已下发的位置');
        if (input.deliveredPosition < input.requestedPosition) throw new Error('服务端返回游标早于请求游标');
        const latest = await this.latestPosition(transaction, input.workspaceId);
        if (input.deliveredPosition > latest) throw new Error('下发游标超出工作区最新变更位置');
        const deliveredPosition = Math.max(Number(current?.deliveredPosition ?? 0), input.deliveredPosition);
        const [row] = await transaction.insert(syncDeviceCursors).values({
          userId: input.userId, deviceId: input.deviceId, workspaceId: input.workspaceId,
          position: Number(current?.position ?? 0), deliveredPosition,
          acknowledgedAt: current?.acknowledgedAt ?? '',
        }).onConflictDoUpdate({
          target: [syncDeviceCursors.deviceId, syncDeviceCursors.userId, syncDeviceCursors.workspaceId],
          set: { deliveredPosition: sql`greatest(${syncDeviceCursors.deliveredPosition}, ${deliveredPosition})` },
        }).returning();
        if (!row) throw new Error('写入下发游标后无法读取');
        return mapCursor(row);
      });
    } catch (error) {
      throw new Error(`记录 PostgreSQL 已下发游标失败：${input.userId}/${input.deviceId}/${input.workspaceId}`, { cause: error });
    }
  }

  async readCursor(userId: string, deviceId: string, workspaceId: string): Promise<SyncCursorAcknowledgement | undefined> {
    try {
      return await this.readCursorInTransaction(this.database, userId, deviceId, workspaceId);
    } catch (error) {
      throw new Error(`读取 PostgreSQL 同步游标失败：${userId}/${deviceId}/${workspaceId}`, { cause: error });
    }
  }

  private async requireTrustedDevice(transaction: PostgresTransaction, userId: string, deviceId: string): Promise<void> {
    const [device] = await transaction.select({ status: syncDevices.status }).from(syncDevices).where(and(
      eq(syncDevices.userId, userId), eq(syncDevices.deviceId, deviceId),
    )).limit(1);
    if (device?.status !== 'trusted') throw new Error(`同步设备尚未获信任或已撤销：${deviceId}`);
  }

  /** SQLite 的写事务会串行化游标更新，PostgreSQL 需用事务锁维持相同的单调性。 */
  private async lockCursor(transaction: PostgresTransaction, userId: string, deviceId: string, workspaceId: string): Promise<void> {
    const lockKey = `${userId}:${deviceId}:${workspaceId}`;
    await transaction.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`);
  }

  private async latestPosition(transaction: PostgresTransaction, workspaceId: string): Promise<number> {
    const [row] = await transaction.select({ position: max(syncChanges.sequence) }).from(syncChanges)
      .where(eq(syncChanges.workspaceId, workspaceId));
    return Number(row?.position ?? 0);
  }

  private async readCursorInTransaction(database: PostgresTransaction | PostgresDrizzleDatabase, userId: string, deviceId: string, workspaceId: string): Promise<SyncCursorAcknowledgement | undefined> {
    const [row] = await database.select().from(syncDeviceCursors).where(and(
      eq(syncDeviceCursors.userId, userId), eq(syncDeviceCursors.deviceId, deviceId), eq(syncDeviceCursors.workspaceId, workspaceId),
    )).limit(1);
    return row ? mapCursor(row) : undefined;
  }
}
