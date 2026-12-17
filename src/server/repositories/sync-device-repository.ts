// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { SyncCursorAcknowledgement, SyncDeviceRecord } from '../../shared/contracts.ts';

/** 同步设备端口负责设备信任状态与每个工作区的已确认游标。 */
export interface SyncDeviceRepository {
  /** 新设备以待确认状态登记，旧设备只更新名称和最近活动时间。 */
  observe(input: { id: string; userId: string; name: string; observedAt: string }): Promise<SyncDeviceRecord>;
  listForUser(userId: string): Promise<SyncDeviceRecord[]>;
  findForUser(userId: string, deviceId: string): Promise<SyncDeviceRecord | undefined>;
  trustForUser(userId: string, deviceId: string, trustedAt: string, trustingDeviceId?: string): Promise<SyncDeviceRecord | undefined>;
  revokeForUser(userId: string, deviceId: string, revokedAt: string): Promise<SyncDeviceRecord | undefined>;
  acknowledgeCursor(input: { userId: string; deviceId: string; workspaceId: string; position: number; acknowledgedAt: string }): Promise<SyncCursorAcknowledgement>;
  recordDeliveredCursor(input: { userId: string; deviceId: string; workspaceId: string; requestedPosition: number; deliveredPosition: number }): Promise<SyncCursorAcknowledgement>;
  readCursor(userId: string, deviceId: string, workspaceId: string): Promise<SyncCursorAcknowledgement | undefined>;
}
