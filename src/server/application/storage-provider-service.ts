import { randomUUID } from 'node:crypto';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { StorageProviderConfig } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { createStorageProvider } from '../storage/service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { storageProviderRepository } from '../repositories/index.ts';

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

export async function listPublicStorageProviders(): Promise<StorageProviderConfig[]> {
  return (await storageProviderRepository.list()).map(publicStorageProvider);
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
  return storageProviderRepository.delete(id);
}

export async function checkStorageProviderHealth(id: string): Promise<{ providerId: string; available: boolean; message: string } | undefined> {
  const provider = await storageProviderRepository.findById(id);
  if (!provider) return undefined;
  try {
    const message = await createStorageProvider(provider).checkHealth();
    return { providerId: id, available: true, message };
  } catch (error) {
    return { providerId: id, available: false, message: error instanceof Error ? error.message : String(error) };
  }
}
