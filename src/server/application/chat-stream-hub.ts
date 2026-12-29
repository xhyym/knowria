/**
 * 会话级后台流注册表：
 * - 将 runChatTurn 的生命周期与单个 HTTP SSE 连接解耦（浏览器切走/刷新只断开订阅，不打断后台生成与落库）；
 * - 同一会话同时只允许一个正在执行的 turn（避免上下文交错），不同会话可完全并行；
 * - 支持订阅者中途接入：先从 events 缓存按游标补齐漏掉的事件，再接收实时事件；
 * - 支持用户显式点击「停止」按会话中止对应任务（互不影响其他会话）。
 */
import { randomUUID } from 'node:crypto';
// @ts-ignore
import type { ChatStreamEvent } from '../../shared/contracts.ts';
// @ts-ignore
import { runChatTurn, type ChatRunInput } from './chat-service.ts';
// @ts-ignore
import type { RequestContext } from './access-control-service.ts';
// @ts-ignore
import { errorMessage } from '../http.ts';
// @ts-ignore
import type { HarnessReplayInput } from '../routes/chat.ts';

export interface ActiveTurn {
  id: string;
  threadId?: string;
  workspaceId: string;
  userId: string;
  abortController: AbortController;
  events: ChatStreamEvent[];
  finished: boolean;
  startedAt: number;
  listeners: Map<string, (event: ChatStreamEvent | null) => void>;
}

// 按 threadId 索引正在运行的 turn（key 带 workspaceId 防跨空间串数据）
const turnsByKey = new Map<string, ActiveTurn>();

function keyOf(workspaceId: string, threadId: string): string {
  return `${workspaceId}:${threadId}`;
}

function broadcast(turn: ActiveTurn, event: ChatStreamEvent | null): void {
  for (const listener of Array.from(turn.listeners.values())) {
    try { listener(event); } catch { /* ignore broken listener */ }
  }
}

export function findActiveTurnForThread(workspaceId: string, threadId: string): ActiveTurn | undefined {
  const turn = turnsByKey.get(keyOf(workspaceId, threadId));
  if (!turn || turn.finished) return undefined;
  return turn;
}

export function listActiveTurns(workspaceId: string): Array<{ threadId: string; startedAt: number; finished: boolean }> {
  const out: Array<{ threadId: string; startedAt: number; finished: boolean }> = [];
  for (const turn of turnsByKey.values()) {
    if (turn.workspaceId === workspaceId && turn.threadId && !turn.finished) {
      out.push({ threadId: turn.threadId, startedAt: turn.startedAt, finished: turn.finished });
    }
  }
  return out;
}

export function stopTurnForThread(workspaceId: string, threadId: string): boolean {
  const turn = findActiveTurnForThread(workspaceId, threadId);
  if (!turn) return false;
  turn.abortController.abort(new Error('用户手动停止了本次回答'));
  return true;
}

function buildInputFromReplay(
  replay: HarnessReplayInput,
  context: RequestContext,
  signal: AbortSignal,
): ChatRunInput {
  return {
    threadId: replay.threadId,
    message: replay.message,
    knowledgeBaseId: replay.knowledgeBaseId,
    knowledgeBaseIds: replay.knowledgeBaseIds,
    model: replay.model,
    enableThinking: replay.enableThinking,
    ragOnly: replay.ragOnly,
    taskMode: replay.taskMode,
    attachments: replay.attachments,
    resumeCheckpoint: replay.resumeCheckpoint,
    context,
    signal,
  } as ChatRunInput;
}

/** 启动新的后台 turn（同会话已在运行时抛错，由路由层返回友好 409 提示） */
export function startBackgroundTurn(
  baseInput: Omit<ChatRunInput, 'signal' | 'context'>,
  replay: HarnessReplayInput | undefined,
  context: RequestContext,
): ActiveTurn {
  const threadId = baseInput.threadId;
  if (threadId) {
    const existing = findActiveTurnForThread(context.workspaceId, threadId);
    if (existing) {
      throw new Error('当前会话正在生成回答，请等待完成或先点击停止后再发送新消息');
    }
  }

  const abortController = new AbortController();
  const turn: ActiveTurn = {
    id: randomUUID(),
    ...(threadId ? { threadId } : {}),
    workspaceId: context.workspaceId,
    userId: context.userId,
    abortController,
    events: [],
    finished: false,
    startedAt: Date.now(),
    listeners: new Map(),
  };

  // 使用独立的 ChatRunInput，signal 只来自用户显式停止（不随 HTTP 断连中止）
  const input: ChatRunInput = replay
    ? buildInputFromReplay(replay, context, abortController.signal)
    : ({ ...baseInput, context, signal: abortController.signal } as ChatRunInput);

  const pump = async () => {
    try {
      for await (const event of runChatTurn(input)) {
        if (event.type === 'meta' && event.threadId && !turn.threadId) {
          // 新会话拿到真实 threadId 后建立索引，方便跨会话查询与重订阅
          turn.threadId = event.threadId;
          const mapKey = keyOf(context.workspaceId, event.threadId);
          const existing = turnsByKey.get(mapKey);
          if (!existing || existing.finished || existing.id === turn.id) {
            turnsByKey.set(mapKey, turn);
          }
        }
        turn.events.push(event);
        if (turn.events.length > 4000) {
          // 防止超长工具循环无限占内存：仅保留前 500 个（含 meta/结构事件）+ 最近 3000 个
          turn.events = [...turn.events.slice(0, 500), ...turn.events.slice(-3000)];
        }
        broadcast(turn, event);
      }
    } catch (error) {
      const msg = errorMessage(error);
      turn.events.push({ type: 'error', message: msg });
      broadcast(turn, { type: 'error', message: msg });
    } finally {
      turn.finished = true;
      broadcast(turn, null);
      // 保留已完成事件缓存 30 秒供刚好断线的订阅者收尾拉取 done 事件
      const currentThreadId = turn.threadId;
      setTimeout(() => {
        if (currentThreadId && turnsByKey.get(keyOf(context.workspaceId, currentThreadId))?.id === turn.id && turn.finished) {
          turnsByKey.delete(keyOf(context.workspaceId, currentThreadId));
        }
      }, 30_000).unref?.();
    }
  };
  void pump();
  return turn;
}

/**
 * 把一个 SSE HTTP 响应绑定到一个后台 turn 上，从缓存第 fromIndex 个事件开始回放并续接实时流。
 * 客户端断开（response close）仅注销订阅者，绝不中止后台 turn。
 */
export function pipeTurnToSse(turn: ActiveTurn, response: import('node:http').ServerResponse, fromIndex = 0): void {
  if (!response.headersSent) {
    response.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    response.flushHeaders?.();
  }

  const sendSafe = (event: ChatStreamEvent): void => {
    try {
      if (!response.writableEnded && !response.destroyed) {
        response.write(`data: ${JSON.stringify(event)}\n\n`);
      }
    } catch { /* ignore broken pipe */ }
  };

  // 先同步把缓存里已有的事件补齐（不会丢实时事件，因为 JS 单线程同步执行到注册完 listener）
  const snapshot = turn.events.slice(Math.max(0, fromIndex));
  const finishCleanup = () => {
    turn.listeners.delete(subId);
    if (!response.writableEnded && !response.destroyed) {
      try { response.end(); } catch { /* ignore */ }
    }
  };
  const subId = randomUUID();

  // 如果 turn 已经结束，直接把剩余事件发完并结束响应
  if (turn.finished) {
    for (const e of snapshot) sendSafe(e);
    finishCleanup();
    return;
  }

  let cursor = fromIndex + snapshot.length;
  for (const e of snapshot) sendSafe(e);

  turn.listeners.set(subId, (event) => {
    if (event === null) {
      // turn 结束信号：确认缓存里所有事件都已发出
      while (cursor < turn.events.length) {
        const pending = turn.events[cursor]!;
        cursor += 1;
        sendSafe(pending);
      }
      finishCleanup();
      return;
    }
    cursor += 1;
    sendSafe(event);
  });

  const onClose = () => {
    // 仅当连接尚未正常结束时移除订阅（不影响后台生成）
    turn.listeners.delete(subId);
  };
  response.once('close', onClose);
}
