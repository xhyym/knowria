import { randomUUID } from 'node:crypto';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { StorageProviderConfig } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { createStorageProvider } from '../storage/service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { storageMigrationRepository, storageProviderRepository } from '../repositories/index.ts';

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function stringValue(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function publicStorageProvider(config: StorageProviderConfig): StorageProviderConfig {
  return { ...config, accessKeyId: '', secretAccessKey: '', credentialsConfigured: Boolean(config.accessKeyId && config.secretAccessKey) };
}

function mergeStorageProvider(input: unknown, current?: StorageProviderConfig): StorageProviderConfig {
  const source = objectValue(input);
  const kind = source.kind === 'local' || source.kind === 's3-compatible' ? source.kind : current?.kind;
  if (!kind) throw new Error('存储类型无效');
  if (current && kind !== current.kind) throw new Error('已创建的存储驱动不能更改类型');
  const id = current?.id ?? `storage-${randomUUID()}`;
  const name = stringValue(source.name, current?.name ?? '').trim();
  if (!name || name.length > 80) throw new Error('存储名称不能为空且不能超过 80 个字符');
  const config: StorageProviderConfig = { id, name, kind, enabled: typeof source.enabled === 'boolean' ? source.enabled : current?.enabled ?? true, isDefault: typeof source.isDefault === 'boolean' ? source.isDefault : current?.isDefault ?? false };
  if (kind === 'local') {
    const rootPath = stringValue(source.rootPath, current?.rootPath ?? '').trim();
    if (!rootPath) throw new Error('本地存储需要配置目录');
    config.rootPath = rootPath;
  } else {
    const endpoint = stringValue(source.endpoint, current?.endpoint ?? '').trim();
    const bucket = stringValue(source.bucket, current?.bucket ?? '').trim();
    const region = stringValue(source.region, current?.region ?? '').trim();
    if (!endpoint || endpoint.length > 2048) throw new Error('S3 Endpoint 不能为空且不能超过 2048 个字符');
    if (bucket.length > 255 || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(bucket)) throw new Error('Bucket 名称格式无效或超过 255 个字符');
    if (region.length > 100 || !/^[A-Za-z0-9._-]+$/u.test(region)) throw new Error('S3 地域只能包含字母、数字、点、下划线和短横线，且不能超过 100 个字符');
    let parsedEndpoint: URL;
    try { parsedEndpoint = new URL(endpoint); } catch (error) { throw new Error('S3 Endpoint 格式无效', { cause: error }); }
    if (!['http:', 'https:'].includes(parsedEndpoint.protocol) || !bucket || !region
      || parsedEndpoint.username || parsedEndpoint.password || parsedEndpoint.search || parsedEndpoint.hash) {
      throw new Error('S3 兼容存储需要有效 Endpoint、Bucket 和地域，Endpoint 不能包含凭据、查询参数或片段');
    }
    config.endpoint = parsedEndpoint.toString().replace(/\/$/u, '');
    config.bucket = bucket;
    config.region = region;
    config.accessKeyId = stringValue(source.accessKeyId, '').trim() || current?.accessKeyId || '';
    config.secretAccessKey = stringValue(source.secretAccessKey, '').trim() || current?.secretAccessKey || '';
    if (config.accessKeyId.length > 1000 || config.secretAccessKey.length > 4000
      || /[\u0000-\u001f\u007f]/u.test(config.accessKeyId) || /[\u0000-\u001f\u007f]/u.test(config.secretAccessKey)) {
      throw new Error('S3 访问密钥长度或字符格式无效');
    }
    if (typeof source.forcePathStyle === 'boolean') config.forcePathStyle = source.forcePathStyle;
    else if (current?.forcePathStyle !== undefined) config.forcePathStyle = current.forcePathStyle;
    if (!config.accessKeyId || !config.secretAccessKey) throw new Error('S3 兼容存储需要配置访问密钥');
  }
  if (current?.isDefault && !config.enabled) throw new Error('默认存储不能停用，请先切换默认存储');
  return config;
}

async function attachStorageStats(configs: StorageProviderConfig[]): Promise<StorageProviderConfig[]> {
  return Promise.all(configs.map(async (config) => {
    const pub = publicStorageProvider(config);
    try {
      const objects = await storageMigrationRepository.listObjects(config.id);
      const readyObjects = objects.filter(o => o.status === 'ready');
      pub.stats = {
        fileCount: readyObjects.length,
        totalBytes: readyObjects.reduce((sum, o) => sum + Math.max(0, Number(o.sizeBytes) || 0), 0),
      };
    } catch {
      pub.stats = { fileCount: 0, totalBytes: 0 };
    }
    try {
      const active = await storageMigrationRepository.findActiveTask(config.id);
      if (active) {
        pub.activeMigration = {
          taskId: active.id,
          ...(active.storageMigration ? {
            targetProviderId: active.storageMigration.targetProviderId,
            totalObjects: active.storageMigration.totalObjects,
          } : { totalObjects: 0 }),
          progress: active.progress,
          status: active.status,
        };
      }
    } catch {
      // 活动迁移查询失败不影响配置列表展示
    }
    return pub;
  }));
}

export async function listPublicStorageProviders(): Promise<StorageProviderConfig[]> {
  return attachStorageStats(await storageProviderRepository.list());
}

export async function listStorageProvidersWithHealthStats(): Promise<StorageProviderConfig[]> {
  return listPublicStorageProviders();
}

export async function createStorageProviderFromInput(input: unknown): Promise<StorageProviderConfig> {
  return publicStorageProvider(await storageProviderRepository.save(mergeStorageProvider(input)));
}

export async function updateStorageProviderFromInput(id: string, input: unknown): Promise<StorageProviderConfig | undefined> {
  const current = await storageProviderRepository.findById(id);
  if (!current) return undefined;
  return publicStorageProvider(await storageProviderRepository.save(mergeStorageProvider(input, current)));
}

export async function chooseDefaultStorageProvider(id: string): Promise<StorageProviderConfig | undefined> {
  const provider = await storageProviderRepository.setDefault(id);
  return provider ? publicStorageProvider(provider) : undefined;
}

export async function removeStorageProvider(id: string): Promise<boolean> {
  try {
    return await storageProviderRepository.delete(id);
  } catch (firstError) {
    const firstRaw = firstError instanceof Error ? firstError.message : String(firstError);
    const firstCause = (firstError as { cause?: unknown })?.cause instanceof Error ? (firstError as { cause: Error }).cause.message : '';
    // 若仅因还有少量待清理旧副本而暂时拦截，先主动执行一次清理（仍无文件引用时直接删干净）
    if (/待清理文件|清理旧文件/iu.test(firstRaw + firstCause)) {
      try {
        const { processStorageCleanupTasks } = await import('../storage/service.ts');
        await processStorageCleanupTasks();
        return await storageProviderRepository.delete(id);
      } catch { /* 清理未完成或仍有关联文档则走下方统一友好报错 */ }
    }
    const error = firstError;

    const raw = error instanceof Error ? error.message : String(error);
    const cause = (error as { cause?: unknown })?.cause instanceof Error ? (error as { cause: Error }).cause.message : '';
    const detail = `${raw} ${cause}`;
    if (/关联文档|待清理文件|参与文件迁移|正在参与文件迁移/iu.test(detail)) {
      const friendly = detail.includes('参与文件迁移') || detail.includes('正在参与文件迁移')
        ? '该存储正在参与文件迁移任务，请等迁移完成后再移除'
        : '该存储里还有未迁移走的文件，或后台正在清理旧文件副本，请稍等几秒或先迁移文件后再移除';
      throw new StorageConflictError(friendly);
    }
    throw error;
  }
}

export class StorageConflictError extends Error {
  readonly statusCode = 409;
  constructor(message: string) {
    super(message);
    this.name = 'StorageConflictError';
  }
}

export async function checkStorageProviderHealth(id: string): Promise<{ providerId: string; available: boolean; message: string } | undefined> {
  const provider = await storageProviderRepository.findById(id);
  if (!provider) return undefined;
  try {
    const message = await createStorageProvider(provider).checkHealth();
    return { providerId: id, available: true, message };
  } catch (error) {
    return { providerId: id, available: false, message: describeStorageHealthError(error, provider) };
  }
}

function describeStorageHealthError(error: unknown, provider: StorageProviderConfig): string {
  let cursor: unknown = error;
  const texts: string[] = [];
  const codes: string[] = [];
  for (let depth = 0; depth < 5 && cursor; depth++) {
    const e = cursor as { message?: unknown; cause?: unknown; Code?: unknown; name?: unknown; $metadata?: { httpStatusCode?: number } };
    if (typeof e.message === 'string') texts.push(e.message);
    if (typeof e.Code === 'string') codes.push(e.Code);
    if (typeof e.name === 'string' && e.name !== 'Error') codes.push(e.name);
    const status = e.$metadata?.httpStatusCode;
    if (status === 403) codes.push('403');
    if (status === 404) codes.push('404');
    if (status === 301) codes.push('301');
    cursor = e.cause;
  }
  const detailedHint = texts.find(m => /GetObject|DeleteObject|PutObject|下载权限|上传文件|删除文件|不兼容 S3 协议|不是标准 S3 格式/iu.test(m));
  if (detailedHint) return detailedHint;
  const blob = `${codes.join(' ')} ${texts.join(' ')}`.toLowerCase();
  const where = provider.kind === 'local' ? '本地目录' : `Bucket「${provider.bucket || ''}」`;
  if (/signaturedoesnotmatch|invalidaccesskeyid|403|accessdenied|forbidden/iu.test(blob)) {
    if (/nosuchbucket/iu.test(blob)) return `存储桶 ${where} 不存在，请检查 Bucket 名称`;
    return '访问密钥无效或没有权限（AccessKey 错误 / Secret 不匹配 / 权限不足），请检查密钥';
  }
  if (/nosuchbucket/iu.test(blob)) return `存储桶「${provider.bucket || ''}」不存在，请核对 Bucket 名称是否拼写正确`;
  if (/permanentredirect|301|authorizationheadermalformed/iu.test(blob)) return 'Bucket 地域（Region）或服务地址（Endpoint）不匹配，请到控制台复制该地域的外网 Endpoint';
  if (/enotfound|econnrefused|etimedout|fetch failed|network/iu.test(blob)) return '无法连接到对象存储服务器，请检查 Endpoint 地址与网络连接';
  if (/enoent|eacces|not a directory/iu.test(blob)) return `本地存储目录不可读写（${texts[texts.length - 1] || '权限不足'}）`;
  const lastClean = texts.filter(t => !t.includes('失败：')).pop();
  return lastClean ? `${lastClean.slice(0, 160)}` : `${where} 连接测试未通过`;
}
