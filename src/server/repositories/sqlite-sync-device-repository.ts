import { and, desc, eq, max, sql } from 'drizzle-orm';
import type { SyncCursorAcknowledgement, SyncDeviceRecord, SyncDeviceStatus } from '../../shared/contracts.ts';
import { sqliteDrizzle } from '../database/sqlite-drizzle.ts';
import { syncChanges, syncDeviceCursors, syncDevices } from '../database/schema/sqlite.ts';
import type { SyncDeviceRepository } from './sync-device-repository.ts';

type SqliteTransaction = Parameters<Parameters<typeof sqliteDrizzle.transaction>[0]>[0];
type SqliteQueryable = SqliteTransaction | typeof sqliteDrizzle;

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

async function findDevice(database: SqliteQueryable, userId: string, deviceId: string): Promise<SyncDeviceRecord | undefined> {
  const [row] = await database.select().from(syncDevices).where(and(
    eq(syncDevices.userId, userId), eq(syncDevices.deviceId, deviceId),
  )).limit(1);
  if (!row) return undefined;
  const [cursor] = await database.select({ lastAcknowledgedAt: max(syncDeviceCursors.acknowledgedAt) })
    .from(syncDeviceCursors).where(and(
      eq(syncDeviceCursors.userId, userId), eq(syncDeviceCursors.deviceId, deviceId),
    ));
  return mapDevice(row, cursor?.lastAcknowledgedAt);
}

async function requireTrustedDevice(database: SqliteQueryable, userId: string, deviceId: string): Promise<void> {
  const [device] = await database.select({ status: syncDevices.status }).from(syncDevices).where(and(
    eq(syncDevices.userId, userId), eq(syncDevices.deviceId, deviceId),
  )).limit(1);
  if (device?.status !== 'trusted') throw new Error(`同步设备尚未获信任或已撤销：${deviceId}`);
}

async function latestPosition(database: SqliteQueryable, workspaceId: string): Promise<number> {
  const [row] = await database.select({ position: max(syncChanges.sequence) }).from(syncChanges)
    .where(eq(syncChanges.workspaceId, workspaceId));
  return Number(row?.position ?? 0);
}

async function readCursorInTransaction(database: SqliteQueryable, userId: string, deviceId: string, workspaceId: string): Promise<SyncCursorAcknowledgement | undefined> {
  const [row] = await database.select().from(syncDeviceCursors).where(and(
    eq(syncDeviceCursors.userId, userId), eq(syncDeviceCursors.deviceId, deviceId), eq(syncDeviceCursors.workspaceId, workspaceId),
  )).limit(1);
  return row ? mapCursor(row) : undefined;
}

/** 使用 Drizzle 管理设备信任和单调游标，所有游标检查在同一事务中执行。 */
export class SqliteSyncDeviceRepository implements SyncDeviceRepository {
  async observe(input: { id: string; userId: string; name: string; observedAt: string }): Promise<SyncDeviceRecord> {
    try {
      await sqliteDrizzle.insert(syncDevices).values({
        deviceId: input.id,
        userId: input.userId,
        name: input.name,
        status: 'pending',
        createdAt: input.observedAt,
        lastSeenAt: input.observedAt,
      }).onConflictDoNothing();
      await sqliteDrizzle.update(syncDevices).set({ name: input.name, lastSeenAt: input.observedAt }).where(and(
        eq(syncDevices.deviceId, input.id), eq(syncDevices.userId, input.userId), sql`${syncDevices.status} <> 'revoked'`,
      ));
      const device = await this.findForUser(input.userId, input.id);
      if (!device) throw new Error('设备登记后无法读取');
      return device;
    } catch (error) {
      throw new Error(`登记 SQLite 同步设备失败：${input.userId}/${input.id}`, { cause: error });
    }
  }

  async listForUser(userId: string): Promise<SyncDeviceRecord[]> {
    try {
      const rows = await sqliteDrizzle.select({
        device: syncDevices,
        lastAcknowledgedAt: max(syncDeviceCursors.acknowledgedAt),
      }).from(syncDevices).leftJoin(syncDeviceCursors, and(
        eq(syncDeviceCursors.deviceId, syncDevices.deviceId), eq(syncDeviceCursors.userId, syncDevices.userId),
      )).where(eq(syncDevices.userId, userId))
        .groupBy(syncDevices.deviceId, syncDevices.userId).orderBy(desc(syncDevices.lastSeenAt));
      return rows.map(row => mapDevice(row.device, row.lastAcknowledgedAt));
    } catch (error) {
      throw new Error(`读取 SQLite 用户同步设备失败：${userId}`, { cause: error });
    }
  }

  async findForUser(userId: string, deviceId: string): Promise<SyncDeviceRecord | undefined> {
    try {
      return await findDevice(sqliteDrizzle, userId, deviceId);
    } catch (error) {
      throw new Error(`读取 SQLite 同步设备失败：${userId}/${deviceId}`, { cause: error });
    }
  }

  async trustForUser(userId: string, deviceId: string, trustedAt: string, trustingDeviceId?: string): Promise<SyncDeviceRecord | undefined> {
    try {
      return await sqliteDrizzle.transaction(async transaction => {
        const device = await findDevice(transaction, userId, deviceId);
        if (!device || device.status === 'revoked') return undefined;
        if (device.status === 'pending') {
          const [trusted] = await transaction.select({ count: sql<number>`count(*)` }).from(syncDevices).where(and(
            eq(syncDevices.userId, userId), eq(syncDevices.status, 'trusted'),
          ));
          if (Number(trusted?.count ?? 0) > 0) {
            if (!trustingDeviceId) return device;
            const [authorizer] = await transaction.select({ deviceId: syncDevices.deviceId }).from(syncDevices).where(and(
              eq(syncDevices.userId, userId), eq(syncDevices.deviceId, trustingDeviceId), eq(syncDevices.status, 'trusted'),
            )).limit(1);
            if (!authorizer) return device;
          }
          await transaction.update(syncDevices).set({ status: 'trusted', trustedAt, revokedAt: null }).where(and(
            eq(syncDevices.userId, userId), eq(syncDevices.deviceId, deviceId), eq(syncDevices.status, 'pending'),
          ));
        }
        return findDevice(transaction, userId, deviceId);
      });
    } catch (error) {
      throw new Error(`确认 SQLite 同步设备失败：${userId}/${deviceId}`, { cause: error });
    }
  }

  async revokeForUser(userId: string, deviceId: string, revokedAt: string): Promise<SyncDeviceRecord | undefined> {
    try {
      await sqliteDrizzle.update(syncDevices).set({ status: 'revoked', revokedAt }).where(and(
        eq(syncDevices.userId, userId), eq(syncDevices.deviceId, deviceId), sql`${syncDevices.status} <> 'revoked'`,
      ));
      return this.findForUser(userId, deviceId);
    } catch (error) {
      throw new Error(`撤销 SQLite 同步设备失败：${userId}/${deviceId}`, { cause: error });
    }
  }

  async acknowledgeCursor(input: { userId: string; deviceId: string; workspaceId: string; position: number; acknowledgedAt: string }): Promise<SyncCursorAcknowledgement> {
    try {
      return await sqliteDrizzle.transaction(async transaction => {
        await requireTrustedDevice(transaction, input.userId, input.deviceId);
        const latest = await latestPosition(transaction, input.workspaceId);
        const cursor = await readCursorInTransaction(transaction, input.userId, input.deviceId, input.workspaceId);
        if (input.position > latest) throw new Error(`同步游标超出工作区最新变更位置：收到 ${input.position}，当前 ${latest}`);
        if (input.position > Number(cursor?.deliveredPosition ?? '0')) throw new Error(`同步游标超过此设备已拉取的位置：收到 ${input.position}，已下发 ${cursor?.deliveredPosition ?? '0'}`);
        if (input.position < Number(cursor?.position ?? '0')) throw new Error(`同步游标不能倒退：当前 ${cursor?.position ?? '0'}，收到 ${input.position}`);
        const [row] = await transaction.insert(syncDeviceCursors).values({
          deviceId: input.deviceId,
          userId: input.userId,
          workspaceId: input.workspaceId,
          position: input.position,
          deliveredPosition: Number(cursor?.deliveredPosition ?? '0'),
          acknowledgedAt: input.acknowledgedAt,
        }).onConflictDoUpdate({
          target: [syncDeviceCursors.deviceId, syncDeviceCursors.userId, syncDeviceCursors.workspaceId],
          set: { position: input.position, acknowledgedAt: input.acknowledgedAt },
        }).returning();
        if (!row) throw new Error('写入游标后无法读取');
        return mapCursor(row);
      });
    } catch (error) {
      throw new Error(`确认 SQLite 同步游标失败：${input.userId}/${input.deviceId}/${input.workspaceId}`, { cause: error });
    }
  }

  async recordDeliveredCursor(input: { userId: string; deviceId: string; workspaceId: string; requestedPosition: number; deliveredPosition: number }): Promise<SyncCursorAcknowledgement> {
    try {
      return await sqliteDrizzle.transaction(async transaction => {
        await requireTrustedDevice(transaction, input.userId, input.deviceId);
        const current = await readCursorInTransaction(transaction, input.userId, input.deviceId, input.workspaceId);
        const maximumRequestPosition = Math.max(Number(current?.position ?? '0'), Number(current?.deliveredPosition ?? '0'));
        if (input.requestedPosition > maximumRequestPosition) throw new Error(`请求游标超过此设备已确认或已下发的位置：收到 ${input.requestedPosition}，允许至 ${maximumRequestPosition}`);
        if (input.deliveredPosition < input.requestedPosition) throw new Error('服务端返回的同步游标早于请求游标');
        const latest = await latestPosition(transaction, input.workspaceId);
        if (input.deliveredPosition > latest) throw new Error(`下发同步游标超出工作区最新变更位置：${input.deliveredPosition}`);
        const deliveredPosition = Math.max(Number(current?.deliveredPosition ?? '0'), input.deliveredPosition);
        const [row] = await transaction.insert(syncDeviceCursors).values({
          deviceId: input.deviceId,
          userId: input.userId,
          workspaceId: input.workspaceId,
          position: Number(current?.position ?? '0'),
          deliveredPosition,
          acknowledgedAt: current?.acknowledgedAt ?? '',
        }).onConflictDoUpdate({
          target: [syncDeviceCursors.deviceId, syncDeviceCursors.userId, syncDeviceCursors.workspaceId],
          set: { deliveredPosition: sql`max(${syncDeviceCursors.deliveredPosition}, ${deliveredPosition})` },
        }).returning();
        if (!row) throw new Error('写入下发游标后无法读取');
        return mapCursor(row);
      });
    } catch (error) {
      throw new Error(`记录 SQLite 已下发游标失败：${input.userId}/${input.deviceId}/${input.workspaceId}`, { cause: error });
    }
  }

  async readCursor(userId: string, deviceId: string, workspaceId: string): Promise<SyncCursorAcknowledgement | undefined> {
    try {
      return await readCursorInTransaction(sqliteDrizzle, userId, deviceId, workspaceId);
    } catch (error) {
      throw new Error(`读取 SQLite 同步游标失败：${userId}/${deviceId}/${workspaceId}`, { cause: error });
    }
  }
}
