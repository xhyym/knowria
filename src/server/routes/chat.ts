import type { IncomingMessage, ServerResponse } from 'node:http';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ChatStreamEvent } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { startBackgroundTurn, pipeTurnToSse, findActiveTurnForThread, stopTurnForThread } from '../application/chat-stream-hub.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { errorMessage, HttpInputError, objectBody, readBody, sendJson, stringValue } from '../http.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { RequestContext } from '../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { AccessControlError, assertKnowledgeBaseAccess } from '../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { readConversation } from '../application/conversation-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { HarnessCheckpoint } from '../repositories/harness-repository.ts';

export interface HarnessReplayInput {
  threadId: string;
  message: string;
  knowledgeBaseId?: string;
  knowledgeBaseIds?: string[];
  model?: string;
  enableThinking: boolean;
  ragOnly: boolean;
  taskMode: 'answer' | 'research' | 'summary';
  attachments: Array<{ name: string; content?: string; pluginFileId?: string; mimeType?: string; sizeBytes?: number }>;
  resumeCheckpoint?: HarnessCheckpoint;
}

/** 通过 SSE 输出 Harness 运行事件，并在客户端断开时取消当前运行。 */
export async function handleChatStream(request: IncomingMessage, response: ServerResponse, context: RequestContext, replay?: HarnessReplayInput): Promise<void> {
  try {
    const body = replay ? {} : objectBody(await readBody(request));
    const attachments = Array.isArray(body.attachments)
      ? body.attachments.flatMap(item => {
        if (!item || typeof item !== 'object') return [];
        const attachment = item as Record<string, unknown>;
        if (typeof attachment.name !== 'string') return [];
        return [{
          name: attachment.name,
          ...(typeof attachment.content === 'string' ? { content: attachment.content } : {}),
          ...(typeof attachment.pluginFileId === 'string' && attachment.pluginFileId.trim() ? { pluginFileId: attachment.pluginFileId.trim() } : {}),
          ...(typeof attachment.mimeType === 'string' && attachment.mimeType ? { mimeType: attachment.mimeType } : {}),
          ...(typeof attachment.sizeBytes === 'number' && attachment.sizeBytes > 0 ? { sizeBytes: attachment.sizeBytes } : {}),
        }];
      })
      : [];
    const taskMode: 'answer' | 'research' | 'summary' = replay
      ? replay.taskMode
      : body.taskMode === 'research' || body.taskMode === 'summary'
        ? body.taskMode
        : 'answer';
    const baseInput = {
      ...(replay?.threadId ? { threadId: replay.threadId } : typeof body.threadId === 'string' ? { threadId: body.threadId } : {}),
      message: replay?.message ?? stringValue(body.message),
      ...(replay?.knowledgeBaseId ? { knowledgeBaseId: replay.knowledgeBaseId } : typeof body.knowledgeBaseId === 'string' ? { knowledgeBaseId: body.knowledgeBaseId } : {}),
      ...(() => {
        if (replay) return replay.knowledgeBaseIds && replay.knowledgeBaseIds.length > 0 ? { knowledgeBaseIds: replay.knowledgeBaseIds } : {};
        if (!Array.isArray(body.knowledgeBaseIds)) return {};
        const ids = [...new Set(body.knowledgeBaseIds.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map(v => v.trim()))].slice(0, 5);
        return ids.length > 0 ? { knowledgeBaseIds: ids } : {};
      })(),
      ...(replay?.model ? { model: replay.model } : typeof body.model === 'string' ? { model: body.model } : {}),
      enableThinking: replay ? replay.enableThinking : typeof body.enableThinking === 'boolean' ? body.enableThinking : taskMode === 'research',
      ragOnly: replay ? replay.ragOnly : body.ragOnly === true,
      taskMode,
      ...(Array.isArray(body.disabledMcpServerIds)
        ? { disabledMcpServerIds: body.disabledMcpServerIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0) }
        : {}),
      attachments: replay ? replay.attachments : attachments,
    };
    const allRequestedKbIds = [...new Set([
      ...(baseInput.knowledgeBaseIds ?? []),
      ...(baseInput.knowledgeBaseId ? [baseInput.knowledgeBaseId] : []),
    ])];
    if (baseInput.ragOnly && allRequestedKbIds.length === 0) throw new HttpInputError('仅知识库模式需要先选择一个或多个知识库', 400);
    for (const kbId of allRequestedKbIds) await assertKnowledgeBaseAccess(context, kbId, 'read');
    if (baseInput.threadId && !replay && !await readConversation(baseInput.threadId, context)) throw new Error('会话不存在');

    request.socket?.setNoDelay(true);

    // 委托给后台流注册表：浏览器断开只摘订阅，生成与落库继续执行
    const turn = startBackgroundTurn(baseInput, replay, context);
    pipeTurnToSse(turn, response, 0);
  } catch (error) {
    const statusCode = error instanceof HttpInputError || error instanceof AccessControlError
      ? error.statusCode
      : (error instanceof Error && error.message.includes('当前会话正在生成回答') ? 409 : 500);
    if (response.headersSent) {
      response.write(`data: ${JSON.stringify({ type: 'error', message: errorMessage(error) })}\n\n`);
      response.end();
    } else {
      sendJson(response, statusCode, { error: errorMessage(error) });
    }
  }
}

/** 查询当前工作区有后台流正在运行的会话（供侧边栏实时转圈与刷新后恢复用） */
export function handleActiveStreamsQuery(response: ServerResponse, context: RequestContext, threadId?: string): void {
  if (threadId) {
    const turn = findActiveTurnForThread(context.workspaceId, threadId);
    sendJson(response, 200, {
      running: Boolean(turn),
      threadId,
      ...(turn ? { startedAt: turn.startedAt, eventCount: turn.events.length } : {}),
    });
    return;
  }
  const runningThreadIds: string[] = [];
  // 遍历通过导入的集合查询
  for (const tid of listRunningThreadIds(context.workspaceId)) runningThreadIds.push(tid);
  sendJson(response, 200, { runningThreadIds });
}

import { listActiveTurns as listRunningFromHub } from '../application/chat-stream-hub.ts';
function listRunningThreadIds(workspaceId: string): string[] {
  return listRunningFromHub(workspaceId).map(x => x.threadId);
}

export function handleStopThreadStream(response: ServerResponse, context: RequestContext, threadId: string): void {
  const stopped = stopTurnForThread(context.workspaceId, threadId);
  sendJson(response, 200, { stopped });
}

/** 订阅指定会话正在后台运行的流：支持按 fromIndex 续传漏掉的事件 */
export function handleAttachThreadStream(response: ServerResponse, context: RequestContext, threadId: string, fromIndex = 0): void {
  const turn = findActiveTurnForThread(context.workspaceId, threadId);
  if (!turn) {
    sendJson(response, 404, { error: '该会话当前没有正在运行的回答' });
    return;
  }
  pipeTurnToSse(turn, response, fromIndex);
}
