import { createHash, randomUUID } from 'node:crypto';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { ingestDocumentToKb, prepareDocumentIndex, resolveEffectiveRagConfig, retryDocumentIndex } from './rag.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { parseContent } from './parsers/registry.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ContentParserServices } from './parsers/types.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { migrateLegacyDocumentSource, migrateStorageObject, readDocumentSource, replaceDocumentSource, storeDocumentSource } from './storage/service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { StorageObjectMigrationCheckpoint } from './storage/service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { backgroundTaskRepository, documentRepository, indexRepository, knowledgeBaseRepository, knowledgeEnrichmentRepository, settingsRepository, storageObjectRepository } from './repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { deleteStagedUpload, readStagedUpload } from './application/upload-staging-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { cleanupExtractedDocumentImages, generateDocumentMindMap, persistExtractedDocumentImages } from './application/knowledge-enrichment-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { createDocumentSummaryAndKeywords } from './application/document-enrichment-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { understandImage, transcribeAudio } from './ai.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { loadEnvConfig } from './env.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { extractVideoMedia } from './media/ffmpeg-video-processor.ts';

let workerActive = false;
let workerRequested = false;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface PersistedStorageMigrationProgress extends StorageObjectMigrationCheckpoint {
  completedBytes: number;
}

function objectRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function readStorageMigrationProgress(payload: Record<string, unknown>, documentId: string): PersistedStorageMigrationProgress | undefined {
  const value = objectRecord(objectRecord(payload.migrationProgress)?.[documentId]);
  if (!value || typeof value.sessionId !== 'string' || !/^[0-9a-f-]{36}$/iu.test(value.sessionId)) return undefined;
  const providerState = objectRecord(value.providerState);
  const completedBytes = typeof value.completedBytes === 'number' && Number.isSafeInteger(value.completedBytes) && value.completedBytes >= 0
    ? value.completedBytes
    : 0;
  return { sessionId: value.sessionId, ...(providerState ? { providerState } : {}), completedBytes };
}

/** 轮询持久化任务状态，让正在等待的模型请求和媒体进程也能及时响应取消。 */
function observeTaskCancellation(taskId: string): { signal: AbortSignal; dispose: () => void } {
  const controller = new AbortController();
  let checking = false;
  const cancelIfRequested = async (): Promise<void> => {
    if (checking) return;
    checking = true;
    try {
      if (await backgroundTaskRepository.getStatus(taskId) === 'cancelled' && !controller.signal.aborted) {
        controller.abort(new Error('后台任务已取消'));
      }
    } catch (error) {
      console.error(`检查后台任务取消状态失败，任务 ${taskId} 的当前工作会继续运行。`, error);
    } finally {
      checking = false;
    }
  };
  const timer = setInterval(() => { void cancelIfRequested(); }, 200);
  timer.unref();
  void cancelIfRequested();
  return { signal: controller.signal, dispose: () => clearInterval(timer) };
}

export function requestBackgroundTaskWorker(): void {
  workerRequested = true;
  if (!workerActive) void runBackgroundTaskWorker().catch(error => console.error('后台任务工作器意外退出，后续任务触发时会重新启动。', error));
}

/** 单进程串行消费任务，SQLite 的状态与负载负责进程重启后的恢复。 */
async function runBackgroundTaskWorker(): Promise<void> {
  if (workerActive) return;
  workerActive = true;
  try {
    do {
      workerRequested = false;
      let claimed = await backgroundTaskRepository.claimNext();
      while (claimed) {
        const { task, payload } = claimed;
        const cancellation = observeTaskCancellation(task.id);
        try {
          if (task.type === 'document-import') {
            const input = payload as { knowledgeBaseId?: string; title?: string; content?: string; url?: string; sourceType?: string; mimeType?: string; stagingFileId?: string; fileName?: string; folderPath?: string; replaceExisting?: boolean; expectedChecksum?: string; suppressSyncChange?: boolean };
            if (!input.knowledgeBaseId || (typeof input.content !== 'string' && typeof input.url !== 'string' && typeof input.stagingFileId !== 'string')) throw new Error('导入任务缺少知识库或文档内容');
            if (await backgroundTaskRepository.getStatus(task.id) === 'cancelled') {
              claimed = await backgroundTaskRepository.claimNext();
              continue;
            }
            const documentId = typeof payload.documentId === 'string' ? payload.documentId : randomUUID();
            if (payload.documentId !== documentId) await backgroundTaskRepository.update(task.id, { payload: { ...payload, documentId } });
            await backgroundTaskRepository.update(task.id, { progress: 5, message: '准备文档内容' });
            const sourceBytes = input.stagingFileId ? await readStagedUpload(input.stagingFileId) : undefined;
            if (input.expectedChecksum && sourceBytes) {
              const checksum = createHash('sha256').update(sourceBytes).digest('hex');
              if (checksum !== input.expectedChecksum) throw new Error(`同步文件校验失败：${documentId}，预期 ${input.expectedChecksum}，实际 ${checksum}`);
            }
            const { readEffectiveModelSettings } = await import('./application/model-config-service.ts');
            const globalSettings = await readEffectiveModelSettings();
            const imageConfig = globalSettings.imageUnderstanding;
            const audioConfig = globalSettings.audioTranscription;
            const mediaConfig = loadEnvConfig();
            const parserServices: ContentParserServices = {
              signal: cancellation.signal,
              shouldCancel: () => cancellation.signal.aborted,
              ...(imageConfig ? { understandImage: (bytes: Uint8Array, mimeType: string) => understandImage(imageConfig, bytes, mimeType, { signal: cancellation.signal }) } : {}),
              ...(audioConfig ? { transcribeAudio: (bytes: Uint8Array, mimeType: string, fileName: string) => transcribeAudio(audioConfig, bytes, mimeType, fileName, { signal: cancellation.signal }) } : {}),
              extractVideoMedia: (bytes, options) => extractVideoMedia(bytes, {
                ffmpegPath: mediaConfig.ffmpegPath,
                ffprobePath: mediaConfig.ffprobePath,
                ...options,
                signal: cancellation.signal,
              }),
            };
            let parsed: Awaited<ReturnType<typeof parseContent>>;
            try {
              parsed = input.url
                ? await parseContent(input.url, 'text/uri-list', undefined, parserServices)
                // 直接提交的文本正文必须优先于标题；二进制上传仍由解析器从 sourceBytes 读取内容。
                : await parseContent(input.content ?? input.fileName ?? input.title ?? '', input.mimeType ?? 'text/plain', sourceBytes, parserServices);
            } catch (error) {
              const sourceName = input.fileName ?? input.url ?? input.title ?? task.id;
              throw new Error(`解析文档失败（${sourceName}，${input.mimeType ?? 'text/plain'}）：${errorMessage(error)}`, { cause: error });
            }
            const parsedMimeType = input.sourceType === 'url' || input.url
              ? parsed.mimeType
              : input.mimeType ?? parsed.mimeType;
            if (cancellation.signal.aborted || await backgroundTaskRepository.getStatus(task.id) === 'cancelled') throw new Error('文档导入任务已取消');
            let document;
            let shouldRegenerateDocumentMindMap = false;
            const existingDocumentId = task.resultId ?? documentId;
            const currentDocument = await documentRepository.findById(existingDocumentId);
            const nextDocumentTitle = input.title && input.title !== '未命名文档'
              ? input.title
              : parsed.title ?? currentDocument?.title ?? input.title ?? '未命名文档';
            const enrichment = input.replaceExisting || !currentDocument
              ? await (async () => {
                await backgroundTaskRepository.update(task.id, { progress: 55, message: '正在整理资料摘要与关键词' });
                return createDocumentSummaryAndKeywords({
                  title: nextDocumentTitle,
                  content: parsed.content,
                  chatConfig: globalSettings.chat,
                  signal: cancellation.signal,
                });
              })()
              : undefined;
            if (input.replaceExisting && input.sourceType === 'note') {
              const existing = currentDocument;
              if (!existing || existing.knowledgeBaseId !== input.knowledgeBaseId) throw new Error(`覆盖更新找不到当前知识库中的笔记资料：${existingDocumentId}`);
              if (!parsed.content.trim()) throw new Error('笔记正文为空，未更新资料');
              await replaceDocumentSource({
                documentId: existing.id,
                knowledgeBaseId: existing.knowledgeBaseId,
                title: nextDocumentTitle,
                sourceType: 'note',
                sourceUrl: null,
                content: parsed.content,
                contentType: 'text/markdown',
                sourceBytes: new TextEncoder().encode(parsed.content),
                parserVersion: parsed.parserId,
                summary: enrichment?.summary ?? existing.summary ?? '',
                keywords: enrichment?.keywords ?? existing.keywords ?? [],
                ...(input.folderPath === undefined ? {} : { folderPath: input.folderPath }),
                recordSyncChange: true,
              });
              document = await retryDocumentIndex(existing.id, globalSettings, { signal: cancellation.signal });
            } else if (input.replaceExisting) {
              const existing = currentDocument;
              if (!existing || existing.knowledgeBaseId !== input.knowledgeBaseId) throw new Error(`覆盖更新任务找不到当前知识库中的目标资料：${existingDocumentId}`);
              if (!sourceBytes && input.sourceType !== 'url') throw new Error(`覆盖更新任务缺少原始文件字节：${input.fileName ?? existing.title}`);
              if (!parsed.content.trim()) throw new Error(`新文件解析结果为空，未替换旧资料：${input.fileName ?? existing.title}`);
              shouldRegenerateDocumentMindMap = Boolean(await knowledgeEnrichmentRepository.getDocumentMindMap(existing.id));
              const replacementBytes = sourceBytes ?? new TextEncoder().encode(parsed.content);
              await replaceDocumentSource({
                documentId: existing.id,
                knowledgeBaseId: existing.knowledgeBaseId,
                title: input.title && input.title !== '未命名文档' ? input.title : parsed.title ?? existing.title,
                sourceType: input.sourceType ?? 'file',
                sourceUrl: input.url ?? null,
                content: parsed.content,
                contentType: parsedMimeType,
                sourceBytes: replacementBytes,
                parserVersion: parsed.parserId,
                summary: enrichment?.summary ?? '',
                keywords: enrichment?.keywords ?? [],
                ...(input.folderPath === undefined ? {} : { folderPath: input.folderPath }),
                recordSyncChange: input.suppressSyncChange !== true,
              });
              await indexRepository.clearDocumentIndex(existing.id);
              await cleanupExtractedDocumentImages(existing.id);
              await knowledgeEnrichmentRepository.deleteDocumentMindMap(existing.id);
              document = await retryDocumentIndex(existing.id, globalSettings, { signal: cancellation.signal });
            } else if (await documentRepository.findById(existingDocumentId)) {
              if (input.content !== undefined || input.url || sourceBytes) {
                const existing = await documentRepository.findById(existingDocumentId);
                if (!existing) throw new Error(`重试文件导入时找不到文档：${task.resultId}`);
                if ((await storageObjectRepository.findByDocument(existing.id))?.status !== 'ready') {
                  await storeDocumentSource({ documentId: existing.id, knowledgeBaseId: existing.knowledgeBaseId, content: parsed.content, contentType: input.mimeType ?? parsed.mimeType, ...(sourceBytes ? { sourceBytes } : {}), recordSyncChange: input.suppressSyncChange !== true });
                }
              }
              document = await retryDocumentIndex(existingDocumentId, globalSettings, { signal: cancellation.signal });
            } else {
              if (!parsed.content.trim()) throw new Error('文档内容不能为空');
              document = await ingestDocumentToKb({ documentId, knowledgeBaseId: input.knowledgeBaseId, title: nextDocumentTitle, content: parsed.content, sourceType: input.sourceType ?? (input.url ? 'url' : 'text'), ...(input.url ? { sourceUrl: input.url } : {}), mimeType: parsedMimeType, parserVersion: parsed.parserId, ...(enrichment ? { summary: enrichment.summary, keywords: enrichment.keywords } : {}), ...(input.folderPath === undefined ? {} : { folderPath: input.folderPath }), ...(sourceBytes ? { sourceBytes } : {}), recordSyncChange: input.suppressSyncChange !== true, globalSettings, signal: cancellation.signal });
            }
            if (!document) throw new Error('任务执行后无法读取文档记录');
            if (document.status === 'ready' && input.replaceExisting) {
              if (parsed.extractedImages && parsed.extractedImages.length > 0) {
                await backgroundTaskRepository.update(task.id, { progress: 95, message: `正在提取文档内嵌图片（${parsed.extractedImages.length} 张）` });
              }
              await persistExtractedDocumentImages(document.id, document.knowledgeBaseId, parsed.extractedImages ?? []);
              if (shouldRegenerateDocumentMindMap) {
                try {
                  await generateDocumentMindMap(document.id, { signal: cancellation.signal });
                } catch (error) {
                  console.error(`资料「${document.title}」已更新，但原知识导图自动重算失败，可在详情中手动重试。`, error);
                }
              }
            } else if (document.status === 'ready' && parsed.extractedImages && parsed.extractedImages.length > 0) {
              await backgroundTaskRepository.update(task.id, { progress: 95, message: `正在提取文档内嵌图片（${parsed.extractedImages.length} 张）` });
              await persistExtractedDocumentImages(document.id, document.knowledgeBaseId, parsed.extractedImages);
            }
            const storedSource = await storageObjectRepository.findByDocument(document.id);
            const sourceReady = storedSource?.status === 'ready';
            if (await backgroundTaskRepository.getStatus(task.id) !== 'cancelled') {
              const succeeded = document.status === 'ready';
              const failedProgress = typeof (task as { progress?: number }).progress === 'number' ? Math.max(5, (task as { progress?: number }).progress!) : 50;
              await backgroundTaskRepository.update(task.id, {
                status: succeeded ? 'succeeded' : 'failed',
                progress: succeeded ? 100 : failedProgress,
                resultId: document.id,
                message: succeeded ? (document.embeddingModel ? '导入完成' : '已入库（全文检索可用，待补语义索引）') : '导入失败',
                errorMessage: document.errorMessage ?? null,
                ...(succeeded && sourceReady ? { payload: { workspaceId: typeof payload.workspaceId === 'string' ? payload.workspaceId : 'default', createdBy: typeof payload.createdBy === 'string' ? payload.createdBy : 'local-user' } } : {}),
              });
              if (input.stagingFileId && succeeded && sourceReady) {
                await deleteStagedUpload(input.stagingFileId).catch(error => console.error(`清理文件导入暂存数据失败，任务 ${task.id} 可继续完成。`, error));
              }
            }
          } else if (task.type === 'knowledge-base-reindex') {
            await runReindexTask(task.id, payload, cancellation.signal);
          } else if (task.type === 'legacy-source-migration') {
            await runLegacySourceMigration(task.id, payload);
          } else {
            await runStorageMigrationTask(task.id, payload, cancellation.signal);
          }
        } catch (error) {
          if (await backgroundTaskRepository.getStatus(task.id) === 'cancelled') {
            // 取消任务仍可在保留期内重试，因此暂存原件由定期孤儿清理统一回收。
          } else {
            await backgroundTaskRepository.update(task.id, { status: 'failed', message: '任务执行失败', errorMessage: errorMessage(error).slice(0, 2000) });
          }
        } finally {
          cancellation.dispose();
        }
        claimed = await backgroundTaskRepository.claimNext();
      }
    } while (workerRequested);
  } finally {
    workerActive = false;
    if (workerRequested) requestBackgroundTaskWorker();
  }
}

async function runStorageMigrationTask(taskId: string, payload: Record<string, unknown>, signal: AbortSignal): Promise<void> {
  const sourceProviderId = typeof payload.sourceProviderId === 'string' ? payload.sourceProviderId : '';
  const targetProviderId = typeof payload.targetProviderId === 'string' ? payload.targetProviderId : '';
  const documentIds = Array.isArray(payload.documentIds) ? payload.documentIds.filter((id): id is string => typeof id === 'string') : [];
  if (!sourceProviderId || !targetProviderId || sourceProviderId === targetProviderId) throw new Error('存储迁移任务的源或目标配置无效');

  let migrated = 0;
  let alreadyMigrated = 0;
  let failed = 0;
  const failureDetails: string[] = [];
  let taskPayload = payload;
  let progressByDocument = objectRecord(payload.migrationProgress) ?? {};
  for (let index = 0; index < documentIds.length; index += 1) {
    if (signal.aborted || await backgroundTaskRepository.getStatus(taskId) === 'cancelled') return;
    const documentId = documentIds[index]!;
    try {
      const savedCheckpoint = readStorageMigrationProgress(taskPayload, documentId);
      const checkpoint = savedCheckpoint ?? { sessionId: randomUUID(), completedBytes: 0, providerState: {} };
      if (!savedCheckpoint) {
        progressByDocument = { ...progressByDocument, [documentId]: checkpoint };
        taskPayload = { ...taskPayload, migrationProgress: progressByDocument };
        await backgroundTaskRepository.update(taskId, { payload: taskPayload });
      }
      const result = await migrateStorageObject(documentId, sourceProviderId, targetProviderId, {
        checkpoint,
        signal,
        onProgress: async (providerState, completedBytes): Promise<void> => {
          progressByDocument = {
            ...progressByDocument,
            [documentId]: { sessionId: checkpoint.sessionId, providerState, completedBytes },
          };
          taskPayload = { ...taskPayload, migrationProgress: progressByDocument };
          await backgroundTaskRepository.update(taskId, { payload: taskPayload });
        },
      });
      const remainingProgress = { ...progressByDocument };
      delete remainingProgress[documentId];
      progressByDocument = remainingProgress;
      taskPayload = { ...taskPayload, migrationProgress: progressByDocument };
      await backgroundTaskRepository.update(taskId, { payload: taskPayload });
      if (result === 'migrated') migrated += 1;
      else alreadyMigrated += 1;
    } catch (error) {
      if (signal.aborted || await backgroundTaskRepository.getStatus(taskId) === 'cancelled') return;
      failed += 1;
      if (failureDetails.length < 20) failureDetails.push(`${documentId}：${errorMessage(error).slice(0, 200)}`);
    }
    if (signal.aborted || await backgroundTaskRepository.getStatus(taskId) === 'cancelled') return;
    await backgroundTaskRepository.update(taskId, {
      progress: Math.round(((index + 1) / Math.max(1, documentIds.length)) * 100),
      message: `正在迁移 ${index + 1}/${documentIds.length} 个文件（成功 ${migrated + alreadyMigrated}${failed ? `、失败 ${failed}` : ''}）`,
    });
  }

  if (signal.aborted || await backgroundTaskRepository.getStatus(taskId) === 'cancelled') return;
  await backgroundTaskRepository.update(taskId, {
    status: failed === 0 ? 'succeeded' : 'failed',
    progress: 100,
    message: failed === 0
      ? `迁移完成：共 ${migrated + alreadyMigrated + failed} 个文件已就绪（新迁移 ${migrated} 个${alreadyMigrated ? `、此前已在目标位置 ${alreadyMigrated} 个` : ''}），旧位置副本将在后台安全清理。`
      : `迁移部分完成：成功 ${migrated} 个、失败 ${failed} 个，可点击重试。`,
    errorMessage: failed > 0 ? failureDetails.join('\n').slice(0, 2000) || `${failed} 个文件迁移失败，请重试任务` : null,
  });
  // 任务状态已落库为终态后，立即清理源存储上的旧文件副本，无需等待 60 秒定时器
  if (migrated + alreadyMigrated > 0) {
    try {
      const { processStorageCleanupTasks } = await import('./storage/service.ts');
      await processStorageCleanupTasks();
    } catch (error) {
      console.error('迁移完成后的旧文件副本清理失败，将由后台定时任务继续处理：', error);
    }
  }
}

async function runLegacySourceMigration(taskId: string, payload: Record<string, unknown>): Promise<void> {
  const ids = Array.isArray(payload.documentIds) ? payload.documentIds.filter((id): id is string => typeof id === 'string') : [];
  let succeeded = 0;
  let failed = 0;
  for (let index = 0; index < ids.length; index += 1) {
    if (await backgroundTaskRepository.getStatus(taskId) === 'cancelled') return;
    const documentId = ids[index]!;
    const document = await documentRepository.findById(documentId);
    try {
      if (!document || !await documentRepository.readContent(documentId)) {
        throw new Error('文档已删除、已迁移或不再包含 SQLite 正文');
      }
      const objectId = await migrateLegacyDocumentSource(document.id, document.knowledgeBaseId, document.mimeType);
      await backgroundTaskRepository.recordMigrationEvent({ taskId, documentId, outcome: 'succeeded', details: `对象记录 ${objectId} 已写入并校验` });
      succeeded += 1;
    } catch (error) {
      const message = errorMessage(error).slice(0, 1000);
      await backgroundTaskRepository.recordMigrationEvent({ taskId, documentId, outcome: 'failed', details: message });
      failed += 1;
    }
    await backgroundTaskRepository.update(taskId, { progress: Math.round(((index + 1) / Math.max(1, ids.length)) * 100), message: `迁移 ${index + 1}/${ids.length}，成功 ${succeeded}，失败 ${failed}` });
  }
  await backgroundTaskRepository.update(taskId, { status: failed === 0 ? 'succeeded' : 'failed', progress: 100, message: `迁移完成，成功 ${succeeded}，失败 ${failed}`, errorMessage: failed > 0 ? `${failed} 个正文未迁移，请查看审计记录后重试` : null });
}

async function runReindexTask(taskId: string, payload: Record<string, unknown>, signal: AbortSignal): Promise<void> {
  const knowledgeBaseId = typeof payload.knowledgeBaseId === 'string' ? payload.knowledgeBaseId : '';
  const knowledgeBase = await knowledgeBaseRepository.findById(knowledgeBaseId);
  if (!knowledgeBase) throw new Error('知识库不存在');
  const embedMissingOnly = payload.embedMissingOnly === true;
  const filterIds = Array.isArray(payload.documentIds) ? new Set(payload.documentIds.filter((v): v is string => typeof v === 'string')) : null;
  let documents = (await documentRepository.listByKnowledgeBase(knowledgeBaseId)).filter(document => document.status === 'ready' || document.status === 'error' || document.status === 'processing');
  if (filterIds) documents = documents.filter(d => filterIds.has(d.id));
  if (embedMissingOnly) documents = documents.filter(d => !d.embeddingModel);
  const { readEffectiveModelSettings } = await import('./application/model-config-service.ts');
  const effective = resolveEffectiveRagConfig(knowledgeBase, await readEffectiveModelSettings());
  if (!effective.embedding.baseUrl.trim() || !effective.embedding.model.trim()) {
    throw new Error('尚未配置向量模型，无法补建语义向量；可先到「设置 → 模型服务」配置向量服务');
  }

  if (embedMissingOnly) {
    // 逐篇用现有切片补算向量（保留人工修改过的切片与启用状态），单篇失败不影响其他资料
    let done = 0;
    let failed = 0;
    const failedTitles: string[] = [];
    for (let index = 0; index < documents.length; index += 1) {
      if (signal.aborted || await backgroundTaskRepository.getStatus(taskId) === 'cancelled') return;
      const doc = documents[index]!;
      try {
        const updated = await retryDocumentIndex(doc.id, undefined, { signal });
        if (updated && updated.status === 'ready' && updated.embeddingModel) {
          done += 1;
        } else {
          throw new Error(updated?.errorMessage || '向量补建未生效');
        }
      } catch (error) {
        if (signal?.aborted) throw error;
        failed += 1;
        failedTitles.push(doc.title);
      }
      await backgroundTaskRepository.update(taskId, {
        progress: Math.round(((index + 1) / Math.max(1, documents.length)) * 96),
        message: `正在补建语义索引 ${index + 1}/${documents.length}`,
      });
    }
    await backgroundTaskRepository.update(taskId, {
      status: failed === 0 ? 'succeeded' : 'failed',
      progress: 100,
      message: failed === 0
        ? (done > 0 ? `已为 ${done} 篇资料补建语义索引，支持语义检索了` : '当前没有需要补建语义索引的资料')
        : `成功补建 ${done} 篇，失败 ${failed} 篇（向量服务暂不可用，资料仍支持关键词检索）`,
      errorMessage: failed > 0 ? `以下资料补建向量失败（不影响关键词搜索）：${failedTitles.slice(0, 5).join('、')}` : null,
    });
    return;
  }

  const staged: Array<{ documentId: string; chunks: string[]; vectors: number[][]; embeddingKey: string; embeddingModel: string; dimensions: number; chunkerVersion: string }> = [];
  for (let index = 0; index < documents.length; index += 1) {
    if (signal.aborted || await backgroundTaskRepository.getStatus(taskId) === 'cancelled') return;
    const document = documents[index]!;
    const content = await documentRepository.readContent(document.id) ?? await readDocumentSource(document.id) ?? '';
    if (!content.trim()) throw new Error(`文档原文为空或不可读取：${document.title}（${document.id}）`);
    const documentIndex = await prepareDocumentIndex(document, content, effective, signal);
    staged.push({
      documentId: document.id,
      chunks: documentIndex.chunks,
      vectors: documentIndex.vectors,
      embeddingKey: documentIndex.embeddingKey,
      embeddingModel: documentIndex.embeddingModel,
      dimensions: documentIndex.dimensions,
      chunkerVersion: documentIndex.chunkerVersion,
      ...(documentIndex.enabledChunks ? { enabledChunks: documentIndex.enabledChunks } : {}),
    });
    await backgroundTaskRepository.update(taskId, { progress: Math.round(((index + 1) / Math.max(1, documents.length)) * 95), message: `正在重建 ${index + 1}/${documents.length}` });
  }
  if (signal.aborted || await backgroundTaskRepository.getStatus(taskId) === 'cancelled') return;
  await indexRepository.replaceKnowledgeBaseIndex(knowledgeBaseId, staged);
  await backgroundTaskRepository.update(taskId, { status: 'succeeded', progress: 100, message: '索引重建完成' });
}

export async function startBackgroundTaskRecovery(): Promise<void> {
  await backgroundTaskRepository.recoverRunning();
  requestBackgroundTaskWorker();
}
