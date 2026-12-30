import type { IncomingMessage, ServerResponse } from 'node:http';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { hasHarnessWriteExecution, hasUncheckpointedHarnessWrite, listRecentHarnessRuns, readHarnessCheckpoint, readHarnessRetryContext, readHarnessRun } from '../application/harness-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { HttpInputError, objectBody, readBody, sendJson, stringValue } from '../http.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { handleAdminRoute } from './admin.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { handleActiveStreamsQuery, handleAttachThreadStream, handleChatStream, handleStopThreadStream } from './chat.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { handleKnowledgeRoute } from './knowledge.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { handleWorkspaceRoute } from './workspace.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { RequestContext } from '../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { authorizeWorkspaceAction } from '../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { assertKnowledgeBaseAccess } from '../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { readConversation } from '../application/conversation-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { listPendingHarnessApprovals, readHarnessToolConfirmation, resolveHarnessToolConfirmation } from '../application/harness-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { handleMediaRoute } from './media.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { handleSyncRoute } from './sync.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { handleMcpIntegrationRoute } from './mcp.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { handleIconAssetRoute } from './icon-assets.ts';
import { handleFestivalThemeRoute } from './festival-themes.ts';
// @ts-ignore
import { handleOnboardingRoute } from './onboarding.ts';
import { handleWorkspaceBackupRoute } from './workspace-backup.ts';
import { handlePluginFilesRoute } from './plugin-files.ts';
import { handlePluginsRoute } from './plugins.ts';
import { handleModelConfigRoute } from './model-config.ts';
// @ts-ignore
import { handleUserMemoryRoute } from './user-memory.ts';
// @ts-ignore
import { handleFolderWatchRoute } from './folder-watch.ts';
// @ts-ignore
import { handleLocalDirectoriesRoute } from './local-directories.ts';
// @ts-ignore
import { handleAutomationsRoute } from './automations.ts';
// @ts-ignore
import { handleSpacesRoute } from './spaces.ts';

/** 按领域分发 API 请求，返回 false 表示没有匹配的路由。 */
export async function dispatchApiRequest(request: IncomingMessage, response: ServerResponse, pathname: string, context: RequestContext): Promise<boolean> {
  if (request.method === 'GET' && pathname === '/api/session/capabilities') {
    // 客户端用服务端确认的账号范围隔离本地同步游标。
    sendJson(response, 200, { userId: context.userId, canManageInstance: context.isInstanceAdmin });
    return true;
  }
  if (request.method === 'GET' && pathname === '/api/health') {
    sendJson(response, 200, { ok: true, service: 'knowria-server' });
    return true;
  }
  if (request.method === 'GET' && pathname === '/api/harness/runs') {
    authorizeWorkspaceAction(context, 'read');
    sendJson(response, 200, await listRecentHarnessRuns(context.workspaceId));
    return true;
  }
  if (request.method === 'GET' && pathname === '/api/harness/approvals/pending') {
    authorizeWorkspaceAction(context, 'read');
    const pendingList = await listPendingHarnessApprovals({
      workspaceId: context.workspaceId,
      userId: context.userId,
      isInstanceAdmin: context.isInstanceAdmin,
    });
    sendJson(response, 200, pendingList);
    return true;
  }
  const approvalMatch = /^\/api\/harness\/runs\/([^/]+)\/approvals\/([^/]+)$/u.exec(pathname);
  if (approvalMatch && request.method === 'GET') {
    authorizeWorkspaceAction(context, 'read');
    const approval = await readHarnessToolConfirmation({
      approvalId: approvalMatch[2]!,
      runId: approvalMatch[1]!,
      workspaceId: context.workspaceId,
      userId: context.userId,
    });
    if (!approval) sendJson(response, 404, { error: '确认记录不存在' });
    else sendJson(response, 200, {
      id: approval.id,
      runId: approval.runId,
      toolCallId: approval.toolCallId,
      toolName: approval.toolName,
      summary: approval.summary,
      status: approval.status,
      createdAt: approval.createdAt,
      updatedAt: approval.updatedAt,
    });
    return true;
  }
  if (approvalMatch && request.method === 'POST') {
    authorizeWorkspaceAction(context, 'write');
    const body = objectBody(await readBody(request));
    const decision = stringValue(body.decision);
    if (decision !== 'approved' && decision !== 'denied') {
      sendJson(response, 400, { error: '确认决定必须是 approved 或 denied' });
      return true;
    }
    const resolved = await resolveHarnessToolConfirmation({
      approvalId: approvalMatch[2]!,
      runId: approvalMatch[1]!,
      workspaceId: context.workspaceId,
      userId: context.userId,
      decision,
      rememberForThread: body.rememberForThread === true,
    });
    sendJson(response, resolved ? 200 : 409, { resolved });
    return true;
  }
  const resumeRunMatch = /^\/api\/harness\/runs\/([^/]+)\/resume$/u.exec(pathname);
  if (resumeRunMatch && request.method === 'POST') {
    authorizeWorkspaceAction(context, 'write');
    const previous = (await readHarnessRun(resumeRunMatch[1]!, context.workspaceId))?.run;
    if (!previous) {
      sendJson(response, 404, { error: 'Harness 运行记录不存在' });
      return true;
    }
    if (!['failed', 'cancelled'].includes(previous.status)) {
      sendJson(response, 409, { error: '只有失败或已取消的运行可以续跑' });
      return true;
    }
    const persisted = await readHarnessCheckpoint(previous.id, context.workspaceId);
    if (!persisted) {
      sendJson(response, 409, { error: '此运行没有可用的安全检查点，请使用普通重试' });
      return true;
    }
    if (await hasUncheckpointedHarnessWrite(previous.id, context.workspaceId, persisted.eventSequence)) {
      sendJson(response, 409, { error: '检查点之后的写入结果无法确认，系统已阻止自动重放。请先检查工作区笔记，再重新发起问答' });
      return true;
    }
    const retryContext = await readHarnessRetryContext(previous.id, context.workspaceId);
    if (!retryContext) {
      sendJson(response, 409, { error: '此运行缺少续跑所需的上下文' });
      return true;
    }
    const replayKbIds = retryContext.knowledgeBaseIds?.length ? retryContext.knowledgeBaseIds : (previous.knowledgeBaseId ? [previous.knowledgeBaseId] : []);
    for (const kbId of replayKbIds) await assertKnowledgeBaseAccess(context, kbId, 'read');
    if (!await readConversation(previous.threadId, context) && retryContext.threadExisted !== false) {
      sendJson(response, 409, { error: '原会话已删除或当前用户无权访问' });
      return true;
    }
    await handleChatStream(request, response, context, {
      threadId: previous.threadId,
      message: previous.query,
      ...(previous.knowledgeBaseId ? { knowledgeBaseId: previous.knowledgeBaseId } : {}),
      ...(replayKbIds.length > 0 ? { knowledgeBaseIds: replayKbIds } : {}),
      ...(previous.model ? { model: previous.model } : {}),
      enableThinking: retryContext.enableThinking,
      ragOnly: retryContext.ragOnly,
      taskMode: retryContext.taskMode,
      attachments: retryContext.attachments,
      resumeCheckpoint: persisted.checkpoint,
    });
    return true;
  }
  const retryRunMatch = /^\/api\/harness\/runs\/([^/]+)\/retry$/u.exec(pathname);
  if (retryRunMatch && request.method === 'POST') {
    authorizeWorkspaceAction(context, 'write');
    const previous = (await readHarnessRun(retryRunMatch[1]!, context.workspaceId))?.run;
    if (!previous) {
      sendJson(response, 404, { error: 'Harness 运行记录不存在' });
      return true;
    }
    const retryContext = await readHarnessRetryContext(previous.id, context.workspaceId);
    if (!retryContext) {
      sendJson(response, 409, { error: '此运行缺少可用的重跑上下文' });
      return true;
    }
    if (!['failed', 'cancelled'].includes(previous.status)) {
      sendJson(response, 409, { error: '只有失败或已取消的运行可以重新执行' });
      return true;
    }
    if (await hasHarnessWriteExecution(previous.id, context.workspaceId)) {
      sendJson(response, 409, { error: '此运行已开始写入操作，整轮重试可能重复产生副作用。请检查工作区后重新发起问答' });
      return true;
    }
    const replayKbIds = retryContext.knowledgeBaseIds?.length ? retryContext.knowledgeBaseIds : (previous.knowledgeBaseId ? [previous.knowledgeBaseId] : []);
    for (const kbId of replayKbIds) await assertKnowledgeBaseAccess(context, kbId, 'read');
    if (!await readConversation(previous.threadId, context) && retryContext.threadExisted !== false) {
      sendJson(response, 409, { error: '原会话已删除或当前用户无权访问' });
      return true;
    }
    await handleChatStream(request, response, context, {
      threadId: previous.threadId,
      message: previous.query,
      ...(previous.knowledgeBaseId ? { knowledgeBaseId: previous.knowledgeBaseId } : {}),
      ...(replayKbIds.length > 0 ? { knowledgeBaseIds: replayKbIds } : {}),
      ...(previous.model ? { model: previous.model } : {}),
      enableThinking: retryContext.enableThinking,
      ragOnly: retryContext.ragOnly,
      taskMode: retryContext.taskMode,
      attachments: retryContext.attachments,
    });
    return true;
  }
  const runMatch = /^\/api\/harness\/runs\/([^/]+)$/u.exec(pathname);
  if (runMatch && request.method === 'GET') {
    authorizeWorkspaceAction(context, 'read');
    const detail = await readHarnessRun(runMatch[1]!, context.workspaceId);
    if (!detail) {
      sendJson(response, 404, { error: 'Harness 运行记录不存在' });
      return true;
    }
    const retryContext = await readHarnessRetryContext(detail.run.id, context.workspaceId);
    const hasThreadAccess = Boolean(await readConversation(detail.run.threadId, context)) || retryContext?.threadExisted === false;
    const canRetry = context.role !== 'viewer'
      && ['failed', 'cancelled'].includes(detail.run.status)
      && retryContext !== undefined
      && hasThreadAccess
      && !await hasHarnessWriteExecution(detail.run.id, context.workspaceId);
    const checkpoint = await readHarnessCheckpoint(detail.run.id, context.workspaceId);
    const canResume = context.role !== 'viewer'
      && ['failed', 'cancelled'].includes(detail.run.status)
      && retryContext !== undefined
      && hasThreadAccess
      && checkpoint !== undefined
      && !await hasUncheckpointedHarnessWrite(detail.run.id, context.workspaceId, checkpoint.eventSequence);
    sendJson(response, 200, { ...detail, actions: { canResume, canRetry } });
    return true;
  }
  if (await handleModelConfigRoute(request, response, pathname, context)) return true;
  if (await handleAdminRoute(request, response, pathname, context)) return true;
  if (await handleMcpIntegrationRoute(request, response, pathname, context)) return true;
  if (await handleWorkspaceBackupRoute(request, response, pathname, context)) return true;
  if (await handlePluginFilesRoute(request, response, pathname, context)) return true;
  if (await handlePluginsRoute(request, response, pathname, context)) return true;
  if (await handleOnboardingRoute(request, response, pathname, context)) return true;
  if (await handleUserMemoryRoute(request, response, pathname, context)) return true;
  if (await handleFolderWatchRoute(request, response, pathname, context)) return true;
  if (await handleLocalDirectoriesRoute(request, response, pathname, context)) return true;
  if (await handleAutomationsRoute(request, response, pathname, context)) return true;
  if (await handleSpacesRoute(request, response, pathname, context)) return true;
  if (await handleFestivalThemeRoute(request, response, pathname, context)) return true;
  if (await handleIconAssetRoute(request, response, pathname, context)) return true;
  if (await handleMediaRoute(request, response, pathname, context)) return true;
  if (await handleKnowledgeRoute(request, response, pathname, context)) return true;
  if (await handleSyncRoute(request, response, pathname, context)) return true;
  if (request.method === 'GET' && pathname === '/api/chat/streams/active') {
    authorizeWorkspaceAction(context, 'read');
    const tid = (new URL(request.url || '/', 'http://localhost')).searchParams.get('threadId') || undefined;
    await handleActiveStreamsQuery(response, context, tid);
    return true;
  }
  if (request.method === 'POST' && pathname === '/api/chat/streams/attach') {
    authorizeWorkspaceAction(context, 'read');
    const body = objectBody(await readBody(request));
    const tid = stringValue(body.threadId);
    if (!tid) throw new HttpInputError('请提供要接入的会话 threadId', 400);
    const fromIndex = typeof body.fromIndex === 'number' && body.fromIndex >= 0 ? Math.floor(body.fromIndex) : 0;
    await handleAttachThreadStream(response, context, tid, fromIndex);
    return true;
  }
  if (request.method === 'POST' && pathname === '/api/chat/streams/stop') {
    authorizeWorkspaceAction(context, 'write');
    const body = objectBody(await readBody(request));
    const tid = stringValue(body.threadId);
    if (!tid) throw new HttpInputError('请提供要停止的会话 threadId', 400);
    handleStopThreadStream(response, context, tid);
    return true;
  }
  if (request.method === 'POST' && pathname === '/api/chat/stream') {
    authorizeWorkspaceAction(context, 'write');
    await handleChatStream(request, response, context);
    return true;
  }
  return handleWorkspaceRoute(request, response, pathname, context);
}
