import { realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { requestBackgroundTaskWorker } from '../tasks.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { createStorageProvider } from '../storage/service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { BackgroundTask, StorageProviderConfig } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { storageMigrationRepository } from '../repositories/index.ts';

async function shareBackingLocation(source: StorageProviderConfig, target: StorageProviderConfig): Promise<boolean> {
  if (source.kind !== target.kind) return false;
  if (source.kind === 'local' && target.kind === 'local') {
    if (!source.rootPath || !target.rootPath) return false;
    const [sourcePath, targetPath] = await Promise.all([realpath(resolve(source.rootPath)), realpath(resolve(target.rootPath))]);
    return sourcePath === targetPath;
  }
  if (source.kind === 's3-compatible' && target.kind === 's3-compatible') {
    return Boolean(source.endpoint && target.endpoint && source.bucket && source.bucket === target.bucket
      && new URL(source.endpoint).origin === new URL(target.endpoint).origin
      && new URL(source.endpoint).pathname.replace(/\/$/u, '') === new URL(target.endpoint).pathname.replace(/\/$/u, ''));
  }
  return false;
}

/** 校验两端存储可用性后创建可恢复的文件迁移任务。 */
export async function enqueueStorageMigration(input: { sourceProviderId: string; targetProviderId: string }): Promise<{ task?: BackgroundTask; objectCount: number }> {
  const sourceProviderId = input.sourceProviderId.trim();
  const targetProviderId = input.targetProviderId.trim();
  if (!sourceProviderId || !targetProviderId) throw new Error('迁移需要指定源存储和目标存储');
  if (sourceProviderId.length > 200 || targetProviderId.length > 200) throw new Error('存储驱动标识不能超过 200 个字符');
  if (sourceProviderId === targetProviderId) throw new Error('源存储和目标存储不能相同');

  const source = await storageMigrationRepository.findProvider(sourceProviderId);
  const target = await storageMigrationRepository.findProvider(targetProviderId);
  if (!source || !target) throw new Error('源存储或目标存储不存在');
  if (!source.enabled || !target.enabled) throw new Error('源存储和目标存储都必须处于启用状态');
  if (await storageMigrationRepository.hasActiveTaskForProvider(sourceProviderId)) throw new Error(`此源存储已有迁移任务正在执行：${sourceProviderId}`);
  if (await storageMigrationRepository.hasActiveTaskForProvider(targetProviderId)) throw new Error(`此目标存储已有迁移任务正在执行：${targetProviderId}`);

  const objects = await storageMigrationRepository.listObjects(sourceProviderId);
  if (objects.length === 0) return { objectCount: 0 };
  const unavailable = objects.filter(object => object.status !== 'ready');
  if (unavailable.length > 0) throw new Error(`源存储有 ${unavailable.length} 个文件状态异常，请先处理后再迁移`);

  try {
    await Promise.all([
      createStorageProvider(source).checkHealth(),
      createStorageProvider(target).checkHealth(),
    ]);
  } catch (error) {
    throw new Error(`文件迁移前的存储连接检查失败：${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  if (await shareBackingLocation(source, target)) throw new Error('源存储和目标存储指向同一文件位置，无需迁移');

  const task = await storageMigrationRepository.createTask({
    sourceProviderId,
    targetProviderId,
    documentIds: objects.map(object => object.documentId),
  });
  if (!task) throw new Error(`此源存储已有迁移任务正在执行：${sourceProviderId}`);
  requestBackgroundTaskWorker();
  return { task, objectCount: objects.length };
}
