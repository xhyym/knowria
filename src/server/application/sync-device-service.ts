// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { syncDeviceRepository } from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { RequestContext } from './access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { SyncCursorAcknowledgement, SyncDeviceRecord } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { AccessControlError } from './access-control-service.ts';

/** 返回当前认证账号的设备，身份和设备归属都由服务端校验。 */
export async function listCurrentSyncDevices(context: RequestContext): Promise<SyncDeviceRecord[]> {
  return syncDeviceRepository.listForUser(context.userId);
}

/** 首台设备可完成账户初始化，后续设备必须由已信任设备确认。 */
export async function trustCurrentSyncDevice(deviceId: string, context: RequestContext): Promise<SyncDeviceRecord | undefined> {
  const device = await syncDeviceRepository.trustForUser(context.userId, deviceId, new Date().toISOString(), context.syncDeviceId);
  if (!device) return undefined;
  if (device.status !== 'trusted') throw new AccessControlError('已有受信设备时，必须由受信设备确认新设备', 403);
  return device;
}

/** 撤销立即阻断该设备的同步接口访问，已有应用数据保持不变。 */
export async function revokeCurrentSyncDevice(deviceId: string, context: RequestContext): Promise<SyncDeviceRecord | undefined> {
  return syncDeviceRepository.revokeForUser(context.userId, deviceId, new Date().toISOString());
}

/** 同步读写必须来自当前用户已登记且明确确认的设备。 */
export async function requireTrustedSyncDevice(context: RequestContext): Promise<string> {
  if (!context.syncDeviceId) throw new AccessControlError('此同步请求缺少设备标识，请刷新客户端后重试', 403);
  const device = await syncDeviceRepository.findForUser(context.userId, context.syncDeviceId);
  if (!device || device.status !== 'trusted') {
    const message = device?.status === 'revoked'
      ? '此设备已撤销同步权限，请在本机重新登记后使用同步功能'
      : '此设备尚未获信任，请先在「同步设备」设置中确认';
    throw new AccessControlError(message, 403);
  }
  return device.id;
}

/** 按当前设备和已授权工作区确认游标，数据库仓储会拒绝越界或倒退位置。 */
export async function acknowledgeCurrentSyncCursor(position: number, context: RequestContext): Promise<SyncCursorAcknowledgement> {
  const deviceId = await requireTrustedSyncDevice(context);
  try {
    return await syncDeviceRepository.acknowledgeCursor({
      userId: context.userId,
      deviceId,
      workspaceId: context.workspaceId,
      position,
      acknowledgedAt: new Date().toISOString(),
    });
  } catch (error) {
    throw new AccessControlError(error instanceof Error ? error.message : '确认同步游标失败', 409, { cause: error });
  }
}
