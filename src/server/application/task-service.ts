// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { requestBackgroundTaskWorker } from '../tasks.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { BackgroundTask } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { backgroundTaskRepository, documentRepository, knowledgeBaseRepository, noteRepository } from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { RequestContext } from './access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { assertKnowledgeBaseAccess, authorizeWorkspaceAction } from './access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { SyncApplicationError } from '../sync/errors.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。

export async function enqueueDocumentImport(input: { knowledgeBaseId: string; title: string; content?: string; url?: string; stagingFileId?: string; fileName?: string; folderPath?: string; documentId?: string; replaceExisting?: boolean; expectedChecksum?: string; suppressSyncChange?: boolean; sourceType: string; mimeType: string }, context: RequestContext): Promise<BackgroundTask> {
  if (!await knowledgeBaseRepository.findById(input.knowledgeBaseId, context.workspaceId)) throw new Error('知识库不存在');
  if (!input.url && !input.content?.trim() && !input.stagingFileId) throw new Error('文档内容不能为空');
  if (input.url && input.url.length > 2048) throw new Error('网址不能超过 2048 个字符');
  if (input.title.length > 200) throw new Error('文档标题不能超过 200 个字符');
  if (!['file', 'text', 'url', 'note'].includes(input.sourceType)) throw new Error('文档来源类型无效');
  if (input.mimeType.length > 200) throw new Error('MIME 类型不能超过 200 个字符');
  if (input.stagingFileId && !/^[0-9a-f-]{36}$/iu.test(input.stagingFileId)) throw new Error('上传暂存 ID 无效');
  if (input.fileName && input.fileName.length > 200) throw new Error('文件名不能超过 200 个字符');
  if (input.folderPath !== undefined && (input.folderPath.length > 500
    || /[\u0000-\u001f\u007f]/u.test(input.folderPath)
    || input.folderPath.split('/').some(segment => segment === '.' || segment === '..'))) {
    throw new Error('导入文件夹路径无效或超过 500 个字符');
  }
  if (input.documentId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(input.documentId)) throw new Error('文档 ID 无效');
  if (input.replaceExisting) {
    const validFileReplacement = input.sourceType === 'file' && Boolean(input.stagingFileId);
    const validUrlReplacement = input.sourceType === 'url' && Boolean(input.url);
    const validNoteReplacement = input.sourceType === 'note' && Boolean(input.content?.trim());
    if (!input.documentId || (!validFileReplacement && !validUrlReplacement && !validNoteReplacement)) throw new Error('覆盖更新任务缺少目标文档或可重新抓取的来源');
    const existingDocument = await documentRepository.findById(input.documentId);
    if (!existingDocument || existingDocument.knowledgeBaseId !== input.knowledgeBaseId) throw new Error('覆盖更新目标不属于当前知识库');
  }
  if (input.expectedChecksum && !/^[a-f0-9]{64}$/iu.test(input.expectedChecksum)) throw new Error('原始文件 SHA-256 无效');
  if (input.suppressSyncChange && (!input.documentId || !input.expectedChecksum || !input.stagingFileId)) throw new Error('同步原件任务缺少文档标识、校验值或暂存文件');
  const task = await backgroundTaskRepository.create('document-import', { ...input, workspaceId: context.workspaceId, createdBy: context.userId });
  requestBackgroundTaskWorker();
  return task;
}

/** 按稳定文档 ID 和校验值幂等排队同步原件解析，接收端不抢先写入同步修订。 */
export async function enqueueSynchronizedDocumentImport(input: { knowledgeBaseId: string; documentId: string; title: string; stagingFileId: string; fileName: string; mimeType: string; expectedChecksum: string }, context: RequestContext): Promise<{ task: BackgroundTask; reused: boolean }> {
  const existing = await backgroundTaskRepository.findActiveSyncDocumentImport(input.documentId);
  if (existing) {
    const payload = await backgroundTaskRepository.getPayload(existing.id);
    if (payload?.workspaceId !== context.workspaceId) throw new SyncApplicationError('此文档暂时无法接受新的原件传输');
    if (payload.expectedChecksum !== input.expectedChecksum || payload.knowledgeBaseId !== input.knowledgeBaseId || payload.mimeType !== input.mimeType) {
      throw new SyncApplicationError('此文档已有不同内容或目标位置的原件传输正在处理');
    }
    requestBackgroundTaskWorker();
    return { task: existing, reused: true };
  }
  const task = await enqueueDocumentImport({
    ...input,
    sourceType: 'file',
    documentId: input.documentId,
    expectedChecksum: input.expectedChecksum,
    suppressSyncChange: true,
  }, context);
  return { task, reused: false };
}

/** 上传正文前校验目标知识库，避免无效 ID 消耗暂存空间。 */
export async function assertDocumentImportTarget(knowledgeBaseId: string, context: RequestContext): Promise<void> {
  await assertKnowledgeBaseAccess(context, knowledgeBaseId, 'write');
}

export async function enqueueKnowledgeBaseReindex(
  knowledgeBaseId: string,
  context: RequestContext,
  options?: { embedMissingOnly?: boolean; documentIds?: string[] },
): Promise<BackgroundTask> {
  if (!await knowledgeBaseRepository.findById(knowledgeBaseId, context.workspaceId)) throw new Error('知识库不存在');
  const task = await backgroundTaskRepository.create('knowledge-base-reindex', {
    knowledgeBaseId,
    workspaceId: context.workspaceId,
    createdBy: context.userId,
    ...(options?.embedMissingOnly ? { embedMissingOnly: true } : {}),
    ...(options?.documentIds?.length ? { documentIds: options.documentIds.slice(0, 500) } : {}),
  });
  requestBackgroundTaskWorker();
  return task;
}

export async function enqueueLegacySourceMigration(): Promise<BackgroundTask | undefined> {
  const activeTask = (await backgroundTaskRepository.list(500)).find(task => task.type === 'legacy-source-migration' && ['queued', 'running'].includes(task.status));
  if (activeTask) return activeTask;
  const documents = await backgroundTaskRepository.listLegacySourceDocuments();
  if (documents.length === 0) return undefined;
  const task = await backgroundTaskRepository.create('legacy-source-migration', { documentIds: documents.map(document => document.id) });
  requestBackgroundTaskWorker();
  return task;
}

export async function enqueueNoteImport(noteId: string, knowledgeBaseId: string, context: RequestContext): Promise<BackgroundTask> {
  const note = await noteRepository.findById(noteId, context.workspaceId);
  if (!note) throw new Error('笔记不存在');
  if (!await knowledgeBaseRepository.findById(knowledgeBaseId, context.workspaceId)) throw new Error('知识库不存在');
  // 幂等更新：如果这篇笔记（关联笔记或同名的笔记类资料）已在目标知识库中存在，覆盖更新原资料，不再产生重复副本
  const existingDocs = await documentRepository.listByKnowledgeBase(knowledgeBaseId);
  const existingNoteDoc = existingDocs.find(d => d.sourceType === 'note' && d.title.trim() === note.title.trim());
  // 先建立关联，再排队导入任务：既避免后台 worker 并发写锁竞争导致 linkToKnowledgeBase 报错，也保证导入完成前状态已就绪
  await noteRepository.linkToKnowledgeBase(note.id, knowledgeBaseId, context.workspaceId);
  const task = await enqueueDocumentImport({
    knowledgeBaseId,
    title: note.title,
    content: note.content,
    sourceType: 'note',
    mimeType: 'text/plain',
    ...(existingNoteDoc ? { documentId: existingNoteDoc.id, replaceExisting: true } : {}),
  }, context);
  return task;
}

/** 将知识库中的资料正文保存为工作区笔记（支持超长正文分段追加或截取前 18 万字符），返回新建的笔记。 */
export async function saveDocumentAsNote(documentId: string, context: RequestContext) {
  const document = await documentRepository.findById(documentId);
  if (!document) throw new Error('资料不存在');
  const kb = await knowledgeBaseRepository.findById(document.knowledgeBaseId, context.workspaceId);
  if (!kb || kb.workspaceId !== context.workspaceId) throw new Error('资料不属于当前工作区');
  await assertKnowledgeBaseAccess(context, document.knowledgeBaseId, 'read');
  authorizeWorkspaceAction(context, 'write');

  const { readDocumentSource } = await import('../storage/service.ts');
  let bodyText = await documentRepository.readContent(document.id) || '';
  if (!bodyText.trim()) {
    try { bodyText = await readDocumentSource(document.id) || ''; } catch { bodyText = ''; }
  }
  if (!bodyText.trim()) throw new Error('该资料尚未解析出正文内容，暂时无法转为笔记');
  const maxChars = 180_000;
  if (bodyText.length > maxChars) {
    bodyText = `${bodyText.slice(0, maxChars)}\n\n（正文较长，已截取前 ${maxChars} 字；完整原文请查看原资料）`;
  }
  const sourceLine = document.sourceUrl ? `> 来源：${document.sourceUrl}（知识库：${kb.name}）` : `> 转存自知识库「${kb.name}」资料《${document.title}》`;
  const markdown = `${sourceLine}\n\n---\n\n${bodyText}`;
  const title = document.title.length > 180 ? document.title.slice(0, 180) : document.title;
  const { createNoteFromInput } = await import('./note-service.ts');
  return createNoteFromInput({ title, content: markdown }, context);
}

export async function retryTask(taskId: string, context: RequestContext): Promise<BackgroundTask | undefined> {
  const workspaceTask = await backgroundTaskRepository.findById(taskId, context.workspaceId);
  if (workspaceTask) {
    authorizeWorkspaceAction(context, 'write');
  } else {
    const instanceTask = context.isInstanceAdmin ? await backgroundTaskRepository.findById(taskId) : undefined;
    if (!instanceTask || !['legacy-source-migration', 'storage-migration'].includes(instanceTask.type)
      || (await backgroundTaskRepository.getPayload(taskId))?.workspaceId !== undefined) return undefined;
    authorizeWorkspaceAction(context, 'manage-instance');
  }
  const task = workspaceTask
    ? await backgroundTaskRepository.retry(taskId, context.workspaceId)
    : await backgroundTaskRepository.retry(taskId);
  if (task) requestBackgroundTaskWorker();
  return task;
}

/** 按文档 ID 查找同工作区的失败导入任务，供资料列表的单篇重试操作使用。 */
export async function retryDocumentImport(documentId: string, context: RequestContext): Promise<{
  task?: BackgroundTask;
  blockedReason?: string;
}> {
  const document = await documentRepository.findById(documentId);
  if (!document || !await knowledgeBaseRepository.findById(document.knowledgeBaseId, context.workspaceId)) {
    return { blockedReason: '文档不存在或不属于当前工作区' };
  }
  authorizeWorkspaceAction(context, 'write');
  const task = await backgroundTaskRepository.findLatestDocumentImport(documentId, context.workspaceId);
  if (!task) return { blockedReason: '没有可重试的导入任务，请重新上传这份资料' };
  if (task.retryable === false) return { blockedReason: task.retryBlockedReason ?? '此导入任务已超过可重试期限，请重新上传原文件' };
  const retried = await retryTask(task.id, context);
  if (!retried) return { blockedReason: '任务状态已变化，请刷新后重试' };
  return { task: retried };
}

/** 用知识库内保存的来源网址创建一次覆盖更新任务，原页面失败时保留现有资料和索引。 */
export async function refreshUrlDocument(documentId: string, context: RequestContext): Promise<BackgroundTask | undefined> {
  const document = await documentRepository.findById(documentId);
  if (!document || !await knowledgeBaseRepository.findById(document.knowledgeBaseId, context.workspaceId)) return undefined;
  authorizeWorkspaceAction(context, 'write');
  if (document.sourceType !== 'url' || !document.sourceUrl) throw new Error('这份资料没有可用的原始网页地址，无法重新抓取');
  return enqueueDocumentImport({
    knowledgeBaseId: document.knowledgeBaseId,
    documentId: document.id,
    title: document.title,
    url: document.sourceUrl,
    replaceExisting: true,
    sourceType: 'url',
    mimeType: 'text/html',
  }, context);
}

export async function readTask(taskId: string, context: RequestContext): Promise<BackgroundTask | undefined> {
  const workspaceTask = await backgroundTaskRepository.findById(taskId, context.workspaceId);
  if (workspaceTask) return workspaceTask;
  if (!context.isInstanceAdmin) return undefined;
  const instanceTask = await backgroundTaskRepository.findById(taskId);
  if (!instanceTask || !['legacy-source-migration', 'storage-migration'].includes(instanceTask.type)
    || (await backgroundTaskRepository.getPayload(taskId))?.workspaceId !== undefined) return undefined;
  authorizeWorkspaceAction(context, 'manage-instance');
  return instanceTask;
}

/** 提供任务中心使用的有限数量任务列表。 */
export async function readTasks(context: RequestContext): Promise<BackgroundTask[]> {
  const workspaceTasks = await backgroundTaskRepository.list(100, context.workspaceId);
  if (!context.isInstanceAdmin) return workspaceTasks;
  const instanceTasks = await backgroundTaskRepository.listInstanceTasks(100);
  const tasksById = new Map([...workspaceTasks, ...instanceTasks].map(task => [task.id, task]));
  return [...tasksById.values()].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)).slice(0, 100);
}

/** 取消仍处于可取消状态的持久化任务。 */
export async function cancelTask(taskId: string, context: RequestContext): Promise<BackgroundTask | undefined> {
  const workspaceTask = await backgroundTaskRepository.findById(taskId, context.workspaceId);
  const currentTask = workspaceTask ?? (context.isInstanceAdmin ? await backgroundTaskRepository.findById(taskId) : undefined);
  if (!currentTask) return undefined;
  if (!workspaceTask) {
    if (!['legacy-source-migration', 'storage-migration'].includes(currentTask.type)
      || (await backgroundTaskRepository.getPayload(taskId))?.workspaceId !== undefined) return undefined;
    authorizeWorkspaceAction(context, 'manage-instance');
  } else {
    authorizeWorkspaceAction(context, 'write');
  }
  if (!await backgroundTaskRepository.cancel(taskId, workspaceTask ? context.workspaceId : undefined)) return undefined;
  // 取消的文件导入仍允许在七天保留期内重试，暂存原件交由清理器到期回收。
  return backgroundTaskRepository.findById(taskId, workspaceTask ? context.workspaceId : undefined);
}

/** 查询旧正文迁移任务，并阻止读取其他任务类型的迁移审计信息。 */
export async function readMigrationEvents(taskId: string, context: RequestContext) {
  authorizeWorkspaceAction(context, 'manage-instance');
  const task = await backgroundTaskRepository.findById(taskId);
  if (!task || task.type !== 'legacy-source-migration' || (await backgroundTaskRepository.getPayload(taskId))?.workspaceId !== undefined) return undefined;
  return backgroundTaskRepository.listMigrationEvents(task.id);
}

/** 返回迁移预览所需的最小字段，避免 HTTP 层暴露数据访问模型。 */
export async function readLegacySourceMigrationPreview() {
  const documents = await backgroundTaskRepository.listLegacySourceDocuments();
  return {
    count: documents.length,
    documents: documents.map(document => ({
      id: document.id,
      knowledgeBaseId: document.knowledgeBaseId,
      title: document.title,
      sizeBytes: document.sizeBytes,
      createdAt: document.createdAt,
    })),
  };
}
