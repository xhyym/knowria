/**
 * 会话级后台流注册表：
 * - 将 runChatTurn 的生命周期与单个 HTTP SSE 连接解耦（浏览器切走/刷新只断开订阅，不打断后台生成与落库）；
 * - 同一会话同时只允许一个正在执行的 turn（避免上下文交错），不同会话可完全并行；
 * - 支持订阅者中途接入：通过单调递增事件序号补齐漏掉的事件并续接实时流（压缩旧事件不破坏游标）；
 * - 支持用户显式点击「停止」按会话中止对应任务，并校验用户归属与知识库 ACL 防止跨用户窃听/中断。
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

export interface SequencedStreamEvent {
  seq: number;
  event: ChatStreamEvent;
}

export interface ActiveTurn {
  id: string;
  threadId?: string;
  workspaceId: string;
  userId: string;
  knowledgeBaseIds: string[];
  abortController: AbortController;
  /** 首个 meta 事件单独保留，避免滑动窗口压缩时丢失会话元信息 */
  metaEvent?: SequencedStreamEvent;
  events: SequencedStreamEvent[];
  nextSeq: number;
  finished: boolean;
  startedAt: number;
  listeners: Map<string, (entry: SequencedStreamEvent | null) => void>;
}

const MAX_RETAINED_EVENTS = 3500;

// 按 threadId 索引正在运行（或 30 秒宽限期内刚结束）的 turn（key 带 workspaceId 防跨空间串数据）
const turnsByKey = new Map<string, ActiveTurn>();

function keyOf(workspaceId: string, threadId: string): string {
  return `${workspaceId}:${threadId}`;
}

function broadcast(turn: ActiveTurn, entry: SequencedStreamEvent | null): void {
  for (const listener of Array.from(turn.listeners.values())) {
    try { listener(entry); } catch { /* ignore broken listener */ }
  }
}

export function findActiveTurnForThread(workspaceId: string, threadId: string): ActiveTurn | undefined {
  const turn = turnsByKey.get(keyOf(workspaceId, threadId));
  if (!turn || turn.finished) return undefined;
  return turn;
}

/** 供订阅重连使用：包含正在运行的 turn，以及 30 秒宽限期内刚结束的 turn（避免刚好结束时 404 漏收 done）。 */
export function findTurnForAttach(workspaceId: string, threadId: string): ActiveTurn | undefined {
  return turnsByKey.get(keyOf(workspaceId, threadId));
}

export function listActiveTurns(workspaceId: string): ActiveTurn[] {
  const out: ActiveTurn[] = [];
  for (const turn of turnsByKey.values()) {
    if (turn.workspaceId === workspaceId && turn.threadId && !turn.finished) {
      out.push(turn);
    }
  }
  return out;
}

export function canControlTurn(turn: ActiveTurn, context: RequestContext): boolean {
  return turn.userId === context.userId || context.role === 'owner' || context.role === 'admin' || context.isInstanceAdmin;
}

export function stopTurnForThread(workspaceId: string, threadId: string, context: RequestContext): { stopped: boolean; forbidden?: boolean } {
  const turn = findActiveTurnForThread(workspaceId, threadId);
  if (!turn) return { stopped: false };
  if (!canControlTurn(turn, context)) return { stopped: false, forbidden: true };
  turn.abortController.abort(new Error('用户手动停止了本次回答'));
  return { stopped: true };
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
  const threadId = replay?.threadId ?? baseInput.threadId;
  if (threadId) {
    const existing = findActiveTurnForThread(context.workspaceId, threadId);
    if (existing) {
      throw new Error('当前会话正在生成回答，请等待完成或先点击停止后再发送新消息');
    }
  }

  const kbIds = [...new Set([
    ...(replay?.knowledgeBaseIds ?? baseInput.knowledgeBaseIds ?? []),
    ...((replay?.knowledgeBaseId ?? baseInput.knowledgeBaseId) ? [replay?.knowledgeBaseId ?? baseInput.knowledgeBaseId!] : []),
  ])];

  const abortController = new AbortController();
  const turn: ActiveTurn = {
    id: randomUUID(),
    ...(threadId ? { threadId } : {}),
    workspaceId: context.workspaceId,
    userId: context.userId,
    knowledgeBaseIds: kbIds,
    abortController,
    events: [],
    nextSeq: 0,
    finished: false,
    startedAt: Date.now(),
    listeners: new Map(),
  };

  // 既有会话立即同步注册到 turnsByKey，保证并发互斥锁、active 查询、重连与手动停止即时生效
  if (threadId) {
    turnsByKey.set(keyOf(context.workspaceId, threadId), turn);
  }

  const pushEvent = (event: ChatStreamEvent): SequencedStreamEvent => {
    const entry: SequencedStreamEvent = { seq: turn.nextSeq++, event };
    if (event.type === 'meta' && !turn.metaEvent) {
      turn.metaEvent = entry;
    }
    turn.events.push(entry);
    if (turn.events.length > MAX_RETAINED_EVENTS) {
      turn.events.splice(0, turn.events.length - MAX_RETAINED_EVENTS);
    }
    return entry;
  };

  // 使用独立的 ChatRunInput，signal 只来自用户显式停止（不随 HTTP 断连中止）
  const input: ChatRunInput = replay
    ? buildInputFromReplay(replay, context, abortController.signal)
    : ({ ...baseInput, context, signal: abortController.signal } as ChatRunInput);

  const pump = async () => {
    try {
      for await (const event of runChatTurn(input)) {
        if (event.type === 'meta' && event.threadId) {
          if (!turn.threadId) {
            // 新会话拿到真实 threadId 后建立索引，方便跨会话查询与重订阅
            turn.threadId = event.threadId;
          }
          const mapKey = keyOf(context.workspaceId, event.threadId);
          const existing = turnsByKey.get(mapKey);
          if (!existing || existing.finished || existing.id === turn.id) {
            turnsByKey.set(mapKey, turn);
          }
        }
        const entry = pushEvent(event);
        broadcast(turn, entry);
      }
    } catch (error) {
      const msg = errorMessage(error);
      const entry = pushEvent({ type: 'error', message: msg });
      broadcast(turn, entry);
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
 * 把一个 SSE HTTP 响应绑定到一个后台 turn 上，从序号 >= fromIndex 的事件开始回放并续接实时流。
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

  const minSeq = Math.max(0, Math.floor(fromIndex));
  const snapshot: SequencedStreamEvent[] = [];
  if (turn.metaEvent && turn.metaEvent.seq >= minSeq && !turn.events.some(e => e.seq === turn.metaEvent!.seq)) {
    snapshot.push(turn.metaEvent);
  }
  for (const entry of turn.events) {
    if (entry.seq >= minSeq) snapshot.push(entry);
  }

  const subId = randomUUID();
  const finishCleanup = () => {
    turn.listeners.delete(subId);
    if (!response.writableEnded && !response.destroyed) {
      try { response.end(); } catch { /* ignore */ }
    }
  };

  if (turn.finished) {
    for (const entry of snapshot) sendSafe(entry.event);
    finishCleanup();
    return;
  }

  let lastSentSeq = minSeq - 1;
  for (const entry of snapshot) {
    sendSafe(entry.event);
    lastSentSeq = Math.max(lastSentSeq, entry.seq);
  }

  turn.listeners.set(subId, (entry) => {
    if (entry === null) {
      for (const pending of turn.events) {
        if (pending.seq > lastSentSeq) {
          sendSafe(pending.event);
          lastSentSeq = pending.seq;
        }
      }
      finishCleanup();
      return;
    }
    if (entry.seq > lastSentSeq) {
      sendSafe(entry.event);
      lastSentSeq = entry.seq;
    }
  });

  const onClose = () => {
    turn.listeners.delete(subId);
  };
  response.once('close', onClose);
}
