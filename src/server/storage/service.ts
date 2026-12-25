import { createHash, randomUUID } from 'node:crypto';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { StorageProviderConfig } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { LocalFilesystemProvider } from './local-provider.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { S3CompatibleProvider } from './s3-compatible-provider.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ResumableStoragePutOptions, StorageProvider, StoredObjectInfo } from './types.ts';
import type { StorageProviderFactory } from './types.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { documentRepository, knowledgeBaseRepository, storageMigrationRepository, storageObjectRepository, storageProviderRepository } from '../repositories/index.ts';

const storageProviderFactories = new Map<string, StorageProviderFactory>();
storageProviderFactories.set('local', config => new LocalFilesystemProvider(config));
storageProviderFactories.set('s3-compatible', config => new S3CompatibleProvider(config));

export function registerStorageProviderFactory(kind: string, factory: StorageProviderFactory): void {
  if (!kind.trim()) throw new Error('存储驱动类型不能为空');
  storageProviderFactories.set(kind, factory);
}

export function createStorageProvider(config: StorageProviderConfig): StorageProvider {
  const factory = storageProviderFactories.get(config.kind);
  if (!factory) throw new Error(`暂不支持存储类型：${String(config.kind)}`);
  return factory(config);
}

/** 从配置动态解析驱动，允许更新默认存储而不改动导入和 RAG 业务代码。 */
export async function getStorageDriver(providerId: string): Promise<StorageProvider> {
  const config = await storageProviderRepository.findById(providerId);
  if (!config) throw new Error(`存储驱动不存在：${providerId}`);
  return createStorageProvider(config);
}

/** 供应用服务读取对象删除队列状态，避免直接依赖 SQLite 模块。 */
export async function hasPendingStorageCleanupTasks(): Promise<boolean> {
  return storageObjectRepository.hasCleanupTasks();
}

export async function storeDocumentSource(input: {
  documentId: string;
  knowledgeBaseId: string;
  content: string;
  contentType: string;
  sourceBytes?: Uint8Array;
  recordSyncChange?: boolean;
}): Promise<string> {
  const previous = await storageObjectRepository.findByDocument(input.documentId);
  const config = previous
    ? await storageProviderRepository.findById(previous.providerId)
    : (await storageProviderRepository.list()).find(provider => provider.isDefault && provider.enabled);
  if (!config) throw new Error('尚未配置默认文件存储');
  const driver = await getStorageDriver(config.id);
  const objectId = previous?.id ?? randomUUID();
  const knowledgeBase = await knowledgeBaseRepository.findById(input.knowledgeBaseId);
  if (!knowledgeBase) throw new Error(`保存原始文件时找不到所属知识库：${input.knowledgeBaseId}`);
  const key = previous?.objectKey ?? `workspaces/${knowledgeBase.workspaceId}/knowledge-bases/${input.knowledgeBaseId}/documents/${input.documentId}/source`;
  const content = input.sourceBytes ?? new TextEncoder().encode(input.content);
  if (!previous) await storageObjectRepository.create({ id: objectId, documentId: input.documentId, knowledgeBaseId: input.knowledgeBaseId, providerId: config.id, objectKey: key, sizeBytes: 0, contentType: input.contentType, checksum: '', status: 'pending' });
  try {
    const info = await driver.put(key, content, input.contentType);
    const persisted = await driver.stat(key);
    if (persisted.sizeBytes !== info.sizeBytes || persisted.checksum && persisted.checksum !== info.checksum) {
      throw new Error('文件写入后校验失败，SQLite 原文已保留');
    }
    await storageObjectRepository.update(objectId, { ...info, status: 'pending' });
    await storageObjectRepository.attachToDocument(input.documentId, objectId, { recordSyncChange: input.recordSyncChange });
    return objectId;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await storageObjectRepository.update(objectId, { status: 'error', lastError: message });
    throw new Error(`源文件写入存储失败，文档 ${input.documentId} 的解析文本已保留，可稍后恢复：${message}`, { cause: error });
  }
}

/** 先写入并校验新对象，再原子切换文档引用，避免覆盖时损坏旧原件。 */
export async function replaceDocumentSource(input: {
  documentId: string;
  knowledgeBaseId: string;
  title: string;
  sourceType?: string;
  sourceUrl?: string | null;
  content: string;
  contentType: string;
  sourceBytes: Uint8Array;
  parserVersion: string;
  summary: string;
  keywords: string[];
  folderPath?: string;
  recordSyncChange?: boolean;
}): Promise<void> {
  const existing = await storageObjectRepository.findByDocument(input.documentId);
  const config = existing
    ? await storageProviderRepository.findById(existing.providerId)
    : (await storageProviderRepository.list()).find(provider => provider.isDefault && provider.enabled);
  if (!config || !config.enabled) throw new Error(`替换文档原件时找不到可用存储驱动：${input.documentId}`);
  const knowledgeBase = await knowledgeBaseRepository.findById(input.knowledgeBaseId);
  if (!knowledgeBase) throw new Error(`替换文档原件时找不到所属知识库：${input.knowledgeBaseId}`);
  const driver = await getStorageDriver(config.id);
  const bytes = input.sourceBytes;
  const checksum = createHash('sha256').update(bytes).digest('hex');
  const objectKey = `workspaces/${knowledgeBase.workspaceId}/knowledge-bases/${input.knowledgeBaseId}/documents/${input.documentId}/revisions/${randomUUID()}`;
  let writeAttempted = false;
  try {
    writeAttempted = true;
    const uploaded = await driver.put(objectKey, bytes, input.contentType);
    const persisted = await driver.stat(objectKey);
    if (uploaded.sizeBytes !== bytes.byteLength || persisted.sizeBytes !== bytes.byteLength) {
      throw new Error(`新原件大小校验失败：预期 ${bytes.byteLength} 字节，上传 ${uploaded.sizeBytes} 字节，存储 ${persisted.sizeBytes} 字节`);
    }
    if ((uploaded.checksum && uploaded.checksum !== checksum) || (persisted.checksum && persisted.checksum !== checksum)) {
      throw new Error('新原件 SHA-256 校验失败');
    }
    await storageObjectRepository.replaceDocumentSource({
      documentId: input.documentId,
      knowledgeBaseId: input.knowledgeBaseId,
      storageObjectId: existing?.id ?? randomUUID(),
      title: input.title,
      sourceType: input.sourceType ?? 'file',
      sourceUrl: input.sourceUrl ?? null,
      contentType: input.contentType,
      parsedContent: input.content,
      parserVersion: input.parserVersion,
      summary: input.summary,
      keywords: input.keywords,
      ...(input.folderPath === undefined ? {} : { folderPath: input.folderPath }),
      sizeBytes: bytes.byteLength,
      providerId: config.id,
      objectKey,
      checksum,
      recordSyncChange: input.recordSyncChange,
    });
  } catch (error) {
    if (writeAttempted) {
      try {
        await driver.delete(objectKey);
      } catch (cleanupError) {
        await storageObjectRepository.enqueueCleanup(config.id, objectKey).catch(queueError => {
          console.error(`替换资料 ${input.documentId} 失败后，新原件清理入队也失败。`, { cleanupError, queueError });
        });
      }
    }
    throw new Error(`安全替换文档原件失败：${input.documentId}（${input.title}）`, { cause: error });
  }
}

/** 迁移旧版 SQLite 正文时，沿用原子上传校验流程，成功后才清空本地副本。 */
export async function migrateLegacyDocumentSource(documentId: string, knowledgeBaseId: string, contentType: string): Promise<string> {
  const content = await documentRepository.readContent(documentId);
  if (content === undefined || content.length === 0) throw new Error(`旧版正文不存在或为空：${documentId}`);
  const existing = await storageObjectRepository.findByDocument(documentId);
  if (existing) {
    const driver = await getStorageDriver(existing.providerId);
    const bytes = new TextEncoder().encode(content);
    const info = await driver.put(existing.objectKey, bytes, existing.contentType || contentType);
    const persisted = await driver.stat(existing.objectKey);
    if (persisted.sizeBytes !== info.sizeBytes || persisted.checksum && persisted.checksum !== info.checksum) throw new Error(`正文迁移后校验失败：${documentId}`);
    await storageObjectRepository.update(existing.id, { ...info, status: 'pending' });
    await storageObjectRepository.attachToDocument(documentId, existing.id);
    return existing.id;
  }
  return storeDocumentSource({ documentId, knowledgeBaseId, content, contentType });
}

export async function readDocumentSource(documentId: string): Promise<string | undefined> {
  const source = await readDocumentSourceBytes(documentId);
  return source ? new TextDecoder().decode(source.bytes) : undefined;
}

/** 读取原始文件字节，下载接口和后续导出能力共用这条存储边界。 */
export async function readDocumentSourceBytes(documentId: string, options: { includeLegacyContent?: boolean } = {}): Promise<{
  bytes: Uint8Array;
  contentType: string;
  checksum: string;
  sizeBytes: number;
} | undefined> {
  const object = await storageObjectRepository.findByDocument(documentId);
  if (!object || object.status !== 'ready') {
    if (options.includeLegacyContent === false) return undefined;
    const content = await documentRepository.readContent(documentId);
    if (content === undefined) return undefined;
    const bytes = new TextEncoder().encode(content);
    return { bytes, contentType: 'text/plain; charset=utf-8', checksum: createHash('sha256').update(bytes).digest('hex'), sizeBytes: bytes.byteLength };
  }
  const driver = await getStorageDriver(object.providerId);
  const stream = await driver.get(object.objectKey);
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  const checksum = createHash('sha256').update(bytes).digest('hex');
  if (object.checksum && checksum !== object.checksum) throw new Error(`源文件校验失败：${documentId}`);
  return { bytes, contentType: object.contentType, checksum, sizeBytes: bytes.byteLength };
}

/** 将文档解析阶段自动提取的内嵌图片写入默认对象存储。 */
export async function storeExtractedDocumentImage(input: {
  imageId: string;
  documentId: string;
  knowledgeBaseId: string;
  bytes: Uint8Array;
  contentType: string;
}): Promise<{ providerId: string; objectKey: string; sizeBytes: number }> {
  const config = (await storageProviderRepository.list()).find(provider => provider.isDefault && provider.enabled);
  if (!config) throw new Error('尚未配置默认文件存储');
  const knowledgeBase = await knowledgeBaseRepository.findById(input.knowledgeBaseId);
  if (!knowledgeBase) throw new Error(`保存提取图片时找不到所属知识库：${input.knowledgeBaseId}`);
  const driver = await getStorageDriver(config.id);
  const objectKey = `workspaces/${knowledgeBase.workspaceId}/knowledge-bases/${input.knowledgeBaseId}/documents/${input.documentId}/images/${input.imageId}`;
  const info = await driver.put(objectKey, input.bytes, input.contentType);
  return { providerId: config.id, objectKey, sizeBytes: info.sizeBytes };
}

/** 按存储驱动和对象键读取提取图片的原始字节。 */
export async function readStoredObjectBytes(providerId: string, objectKey: string): Promise<Uint8Array> {
  const driver = await getStorageDriver(providerId);
  const stream = await driver.get(objectKey);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** 删除文档或覆盖提取图片时尽力回收对应存储对象。 */
export async function deleteStoredObjectBestEffort(providerId: string, objectKey: string): Promise<void> {
  try {
    const driver = await getStorageDriver(providerId);
    await driver.delete(objectKey);
  } catch {
    // 忽略对象已不存在或暂时不可达的清理异常
  }
}

/** 复制并校验单个对象后切换数据库引用，源对象由清理队列延后删除。 */
export interface StorageObjectMigrationCheckpoint {
  sessionId: string;
  providerState?: Record<string, unknown>;
}

export interface StorageObjectMigrationOptions {
  checkpoint?: StorageObjectMigrationCheckpoint;
  signal?: AbortSignal;
  onProgress?: (providerState: Record<string, unknown>, completedBytes: number) => Promise<void>;
}

export async function migrateStorageObject(
  documentId: string,
  sourceProviderId: string,
  targetProviderId: string,
  options: StorageObjectMigrationOptions = {},
): Promise<'migrated' | 'already-migrated'> {
  const object = await storageObjectRepository.findByDocument(documentId);
  if (!object) throw new Error(`迁移时找不到源文件对象：${documentId}`);
  if (object.providerId === targetProviderId) return 'already-migrated';
  if (object.providerId !== sourceProviderId) throw new Error(`文件存储位置已变化，预期 ${sourceProviderId}，实际 ${object.providerId}：${documentId}`);
  if (object.status !== 'ready') throw new Error(`源文件对象状态不是可迁移状态：${documentId}（${object.status}）`);

  const sourceDriver = await getStorageDriver(sourceProviderId);
  const targetDriver = await getStorageDriver(targetProviderId);
  const sourceStream = await sourceDriver.get(object.objectKey, { signal: options.signal });
  const sourceHash = createHash('sha256');
  let sourceBytesRead = 0;
  let sourceCompleted = false;
  const checkedSourceStream = sourceStream.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller): void {
      sourceBytesRead += chunk.byteLength;
      sourceHash.update(chunk);
      controller.enqueue(chunk);
    },
    flush(): void { sourceCompleted = true; },
  }));
  let usedResumableUpload = false;
  let invalidSourceContent = false;
  try {
    let uploaded: StoredObjectInfo;
    if (targetDriver.putResumable && options.checkpoint) {
      usedResumableUpload = true;
      const resumableOptions: ResumableStoragePutOptions = {
        sessionId: options.checkpoint.sessionId,
        expectedSize: object.sizeBytes,
        ...(object.checksum ? { expectedChecksum: object.checksum } : {}),
        ...(options.checkpoint.providerState ? { resumeState: options.checkpoint.providerState } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
        async onProgress(providerState, completedBytes): Promise<void> {
          await options.onProgress?.(providerState, completedBytes);
        },
      };
      uploaded = await targetDriver.putResumable(object.objectKey, checkedSourceStream, object.contentType, resumableOptions);
    } else {
      const bytes = new Uint8Array(await new Response(checkedSourceStream).arrayBuffer());
      uploaded = await targetDriver.put(object.objectKey, bytes, object.contentType);
    }

    const checksum = sourceHash.digest('hex');
    if (!sourceCompleted || sourceBytesRead !== object.sizeBytes) {
      invalidSourceContent = true;
      throw new Error(`源文件大小校验失败：${documentId}，预期 ${object.sizeBytes} 字节，读取 ${sourceBytesRead} 字节`);
    }
    if (object.checksum && object.checksum !== checksum) {
      invalidSourceContent = true;
      throw new Error(`源文件校验和不匹配：${documentId}`);
    }
    if (uploaded.checksum && uploaded.checksum !== checksum) {
      invalidSourceContent = true;
      throw new Error(`目标上传内容与源文件不一致：${documentId}`);
    }
    options.signal?.throwIfAborted();
    const persisted = await targetDriver.stat(object.objectKey);
    if (persisted.sizeBytes !== object.sizeBytes || uploaded.sizeBytes !== object.sizeBytes) throw new Error(`目标文件大小校验失败：${documentId}`);
    if (persisted.checksum && persisted.checksum !== checksum) throw new Error(`目标文件校验和不匹配：${documentId}`);
    await storageObjectRepository.switchProvider(object.id, {
      providerId: targetProviderId,
      objectKey: object.objectKey,
      sizeBytes: object.sizeBytes,
      contentType: uploaded.contentType || object.contentType,
      checksum,
    });
  } catch (error) {
    if ((!usedResumableUpload || invalidSourceContent) && !await storageObjectRepository.hasReference(targetProviderId, object.objectKey)) {
      try {
        await targetDriver.delete(object.objectKey);
      } catch (cleanupError) {
        await storageObjectRepository.enqueueCleanup(targetProviderId, object.objectKey);
        throw new Error(`文件已复制但数据库引用切换失败，目标副本已排入清理队列：${documentId}`, { cause: cleanupError });
      }
    }
    throw error;
  }
  return 'migrated';
}

export async function deleteDocumentSource(documentId: string): Promise<void> {
  const object = await storageObjectRepository.findByDocument(documentId);
  if (!object) return;
  const driver = await getStorageDriver(object.providerId);
  await driver.delete(object.objectKey);
}

/** 服务启动时恢复上传中断的源文件，并重试待清理对象。 */
export async function recoverStorageOperations(): Promise<void> {
  for (const object of await storageObjectRepository.listPending()) {
    try {
      const driver = await getStorageDriver(object.providerId);
      const document = await documentRepository.findById(object.documentId);
      if (document?.sourceType === 'file') throw new Error('原始文件需由对应导入任务从暂存文件恢复');
      const source = await documentRepository.readContent(object.documentId);
      if (source !== undefined && source.length > 0 && !object.contentType.startsWith('application/')) {
        const info = await driver.put(object.objectKey, new TextEncoder().encode(source), object.contentType);
        const persisted = await driver.stat(object.objectKey);
        if (persisted.sizeBytes !== info.sizeBytes || persisted.checksum && persisted.checksum !== info.checksum) throw new Error('恢复上传后文件校验失败');
        await storageObjectRepository.update(object.id, { ...info, status: 'pending' });
      } else if (object.contentType.startsWith('application/')) {
        throw new Error('原始二进制文件需由对应导入任务从暂存文件恢复');
      } else {
        const info = await driver.stat(object.objectKey);
        await storageObjectRepository.update(object.id, { ...info, status: 'pending' });
      }
      await storageObjectRepository.attachToDocument(object.documentId, object.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await storageObjectRepository.update(object.id, { status: 'error', lastError: message });
      await documentRepository.update(object.documentId, { status: 'error', errorMessage: `源文件存储恢复失败：${message}` });
    }
  }
  await processStorageCleanupTasks();
}

export async function processStorageCleanupTasks(): Promise<void> {
  for (const task of await storageObjectRepository.listCleanupTasks()) {
    if (await storageMigrationRepository.hasActiveTaskForProvider(task.providerId)) continue;
    if (await storageObjectRepository.hasReference(task.providerId, task.objectKey)) {
      await storageObjectRepository.completeCleanup(task.id);
      continue;
    }
    try {
      await (await getStorageDriver(task.providerId)).delete(task.objectKey);
      await storageObjectRepository.completeCleanup(task.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await storageObjectRepository.failCleanup(task.id, task.attempts, message);
    }
  }
}
