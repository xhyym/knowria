import type { IncomingMessage, ServerResponse } from 'node:http';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ChatStreamEvent } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { runChatTurn } from '../application/chat-service.ts';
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
  const abortController = new AbortController();
  request.once('aborted', () => abortController.abort(new Error('客户端已断开连接')));
  response.once('close', () => {
    if (!response.writableEnded) abortController.abort(new Error('客户端已断开连接'));
  });
  try {
    const body = objectBody(await readBody(request));
    const attachments = Array.isArray(body.attachments)
      ? body.attachments.flatMap(item => {
        if (!item || typeof item !== 'object') return [];
        const attachment = item as Record<string, unknown>;
        if (typeof attachment.name !== 'string') return [];
        return [{
          name: attachment.name,
          ...(typeof attachment.content === 'string' ? { content: attachment.content } : {}),
          ...(typeof attachment.pluginFileId === 'string' && attachment.pluginFileId.trim() ? { pluginFileId: attachment.pluginFileId.trim() } : {}),
          ...(typeof attachment.mimeType === 'string' ? { mimeType: attachment.mimeType } : {}),
          ...(typeof attachment.sizeBytes === 'number' ? { sizeBytes: attachment.sizeBytes } : {}),
        }];
      })
      : [];
    const taskMode: 'answer' | 'research' | 'summary' = replay
      ? replay.taskMode
      : body.taskMode === 'research' || body.taskMode === 'summary'
        ? body.taskMode
        : 'answer';
    const input = {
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
      ...(replay?.resumeCheckpoint ? { resumeCheckpoint: replay.resumeCheckpoint } : {}),
      signal: abortController.signal,
    };
    const allRequestedKbIds = [...new Set([
      ...(input.knowledgeBaseIds ?? []),
      ...(input.knowledgeBaseId ? [input.knowledgeBaseId] : []),
    ])];
    if (input.ragOnly && allRequestedKbIds.length === 0) throw new HttpInputError('仅知识库模式需要先选择一个或多个知识库', 400);
    for (const kbId of allRequestedKbIds) await assertKnowledgeBaseAccess(context, kbId, 'read');
    if (input.threadId && !replay && !await readConversation(input.threadId, context)) throw new Error('会话不存在');
    request.socket?.setNoDelay(true);
    response.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    response.flushHeaders();
    for await (const event of runChatTurn({ ...input, context })) response.write(`data: ${JSON.stringify(event satisfies ChatStreamEvent)}\n\n`);
  } catch (error) {
    if (response.headersSent) response.write(`data: ${JSON.stringify({ type: 'error', message: errorMessage(error) })}\n\n`);
    else {
      const statusCode = error instanceof HttpInputError || error instanceof AccessControlError ? error.statusCode : 500;
      sendJson(response, statusCode, { error: errorMessage(error) });
    }
  }
  response.end();
}
