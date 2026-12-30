import { randomUUID } from 'node:crypto';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ChatStreamEvent, HarnessRun, HarnessRunEvent } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { harnessRepository } from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { HarnessCheckpoint, HarnessCheckpointRecord, HarnessRetryContext, HarnessToolApproval } from '../repositories/harness-repository.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { isHarnessToolWrite, type HarnessToolContext } from '../harness/tools.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { listScopedExternalMcpTools } from './mcp-integration-service.ts';

const confirmationWaiters = new Map<string, (approved: boolean) => void>();
const pendingApprovalsMeta = new Map<string, {
  runId: string;
  workspaceId: string;
  userId: string;
  approvalId: string;
  toolName: string;
  summary: string;
  createdAt: string;
}>();
const HARNESS_CONFIRMATION_TIMEOUT_MS = 15 * 60 * 1000;

/** 创建一次问答的持久化执行记录。 */
export async function startHarnessRun(input: { threadId: string; query: string; knowledgeBaseId?: string; chatProviderId?: string; model?: string; workspaceId: string; createdBy: string; retryContext: HarnessRetryContext }): Promise<HarnessRun> {
  return harnessRepository.createRun({ id: `run-${randomUUID()}`, ...input });
}

/** 读取由工作区授权的运行重放上下文，不向通用运行详情接口泄露附件正文。 */
export async function readHarnessRetryContext(runId: string, workspaceId: string): Promise<HarnessRetryContext | undefined> {
  return harnessRepository.findRetryContext(runId, workspaceId);
}

export async function readHarnessCheckpoint(runId: string, workspaceId: string): Promise<HarnessCheckpointRecord | undefined> {
  return harnessRepository.findCheckpoint(runId, workspaceId);
}

export async function saveHarnessCheckpoint(runId: string, checkpoint: HarnessCheckpoint): Promise<void> {
  await harnessRepository.saveCheckpoint(runId, checkpoint);
}

/** 检查点之后启动过的写入可能已产生副作用，禁止自动重放。 */
export async function hasUncheckpointedHarnessWrite(runId: string, workspaceId: string, checkpointSequence: number): Promise<boolean> {
  if (!await harnessRepository.findRun(runId, workspaceId)) return false;
  return (await harnessRepository.listEvents(runId)).some(item => item.sequence > checkpointSequence
    && item.event.type === 'tool_execution'
    && (item.event.permission === 'write' || isHarnessToolWrite(item.event.toolName))
    && (item.event.status === 'started' || item.event.status === 'succeeded'));
}

/** 整条问答重试可能重复执行先前写入，因此出现写入开始记录后需先人工检查。 */
export async function hasHarnessWriteExecution(runId: string, workspaceId: string): Promise<boolean> {
  if (!await harnessRepository.findRun(runId, workspaceId)) return false;
  return (await harnessRepository.listEvents(runId)).some(item => item.event.type === 'tool_execution'
    && (item.event.permission === 'write' || isHarnessToolWrite(item.event.toolName))
    && (item.event.status === 'started' || item.event.status === 'succeeded'));
}

/** 建立工作区内的一次性确认并等待发起者答复，进程恢复后不会重放待确认写入。 */
export async function requestHarnessToolConfirmation(input: {
  runId: string;
  workspaceId: string;
  userId: string;
  toolCallId: string;
  toolName: string;
  summary: string;
  signal?: AbortSignal;
}): Promise<{ approval: HarnessToolApproval; result: Promise<boolean> }> {
  const { signal, userId, ...approvalInput } = input;
  const approval = await harnessRepository.createToolApproval({ id: `approval-${randomUUID()}`, createdBy: userId, ...approvalInput });
  let settleResult: (approved: boolean) => void = () => undefined;
  const result = new Promise<boolean>(resolve => { settleResult = resolve; });
  let settled = false;
  const settle = (approved: boolean): void => {
    if (settled) return;
    settled = true;
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abortRequest);
    confirmationWaiters.delete(approval.id);
    pendingApprovalsMeta.delete(approval.id);
    settleResult(approved);
  };
  const abortRequest = (): void => {
    void Promise.resolve(harnessRepository.completeToolApproval(approval.id, 'interrupted')).catch(error => {
      console.error(`中断 Harness 工具确认记录失败，确认记录 ${approval.id}。`, error);
    });
    settle(false);
  };
  const timeout = setTimeout(abortRequest, HARNESS_CONFIRMATION_TIMEOUT_MS);
  timeout.unref();
  confirmationWaiters.set(approval.id, settle);
  pendingApprovalsMeta.set(approval.id, {
    runId: input.runId,
    workspaceId: input.workspaceId,
    userId,
    approvalId: approval.id,
    toolName: input.toolName,
    summary: input.summary,
    createdAt: approval.createdAt,
  });
  if (signal?.aborted) abortRequest();
  else signal?.addEventListener('abort', abortRequest, { once: true });
  return { approval, result };
}

/**
 * 会话级「自动执行此扩展」记忆（仅存内存，重启即失效；键为 `${workspaceId}:${threadId}`）：
 * 用户在确认卡片上点「本会话自动执行」后，该会话后续对同一外部扩展的写操作不再弹确认。
 * 只影响确认提示，不修改数据库中扩展的 requireConfirmation 配置。
 */
const MAX_REMEMBERED_THREADS = 2000;
const threadAutoApprovedServers = new Map<string, Set<string>>();

export function getThreadAutoApprovedExternalServers(workspaceId: string, threadId: string): ReadonlySet<string> {
  return threadAutoApprovedServers.get(`${workspaceId}:${threadId}`) ?? new Set<string>();
}

export function clearThreadAutoApprovedExternalServers(workspaceId: string, threadId: string): void {
  threadAutoApprovedServers.delete(`${workspaceId}:${threadId}`);
}

export async function listPendingHarnessApprovals(input: {
  workspaceId: string;
  userId: string;
  isInstanceAdmin?: boolean;
}): Promise<Array<{ runId: string; threadId: string; query: string; approvalId: string; toolName: string; summary: string; createdAt: string }>> {
  const results: Array<{ runId: string; threadId: string; query: string; approvalId: string; toolName: string; summary: string; createdAt: string }> = [];
  for (const meta of pendingApprovalsMeta.values()) {
    if (meta.workspaceId !== input.workspaceId) continue;
    if (meta.userId !== input.userId && !input.isInstanceAdmin) continue;
    const runDetail = await readHarnessRun(meta.runId, input.workspaceId).catch(() => undefined);
    results.push({
      runId: meta.runId,
      threadId: runDetail?.run.threadId ?? '',
      query: runDetail?.run.query ?? '后台对话任务',
      approvalId: meta.approvalId,
      toolName: meta.toolName,
      summary: meta.summary,
      createdAt: meta.createdAt,
    });
  }
  results.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return results;
}

/** 仅确认发起者可答复，且必须命中当前进程中实际等待的执行。 */
export async function resolveHarnessToolConfirmation(input: {
  approvalId: string;
  runId: string;
  workspaceId: string;
  userId: string;
  decision: 'approved' | 'denied';
  rememberForThread?: boolean;
}): Promise<boolean> {
  const settle = confirmationWaiters.get(input.approvalId);
  if (!settle) return false;

  // 用户选择「本会话自动执行」：记录当前外部扩展 serverId 到本会话白名单
  if (input.decision === 'approved' && input.rememberForThread) {
    const approval = await harnessRepository.findToolApproval(input.approvalId, input.workspaceId);
    const run = await harnessRepository.findRun(input.runId, input.workspaceId);
    if (approval && run && approval.toolName.startsWith('mcp_')) {
      const scoped = await listScopedExternalMcpTools(input.workspaceId);
      const matched = scoped.find(t => t.qualifiedName === approval.toolName);
      if (matched) {
        const key = `${input.workspaceId}:${run.threadId}`;
        const existing = threadAutoApprovedServers.get(key) ?? new Set<string>();
        existing.add(matched.serverId);
        if (threadAutoApprovedServers.size >= MAX_REMEMBERED_THREADS) {
          const oldest = threadAutoApprovedServers.keys().next().value;
          if (oldest !== undefined) threadAutoApprovedServers.delete(oldest);
        }
        threadAutoApprovedServers.set(key, existing);
      }
    }
  }

  if (!await harnessRepository.resolveToolApproval(input.approvalId, input.runId, input.workspaceId, input.userId, input.decision)) return false;
  settle(input.decision === 'approved');
  return true;
}

/** 确认内容可能包含写入正文，只允许发起该运行的用户读取。 */
export async function readHarnessToolConfirmation(input: { approvalId: string; runId: string; workspaceId: string; userId: string }): Promise<HarnessToolApproval | undefined> {
  const approval = await harnessRepository.findToolApproval(input.approvalId, input.workspaceId);
  if (!approval || approval.runId !== input.runId || approval.createdBy !== input.userId) return undefined;
  return approval;
}

export async function completeHarnessToolConfirmation(approvalId: string, status: 'consumed' | 'interrupted'): Promise<void> {
  await harnessRepository.completeToolApproval(approvalId, status);
}

/** 保存事件并同步运行阶段，终态由 done 和 error 事件驱动。外部 MCP 工具的读写属性只能从本轮上下文判定，须一并传入。 */
export async function recordHarnessEvent(
  runId: string,
  event: ChatStreamEvent,
  toolContext?: Pick<HarnessToolContext, 'externalMcpTools'>,
): Promise<HarnessRunEvent | undefined> {
  if (event.type === 'delta' || event.type === 'reasoning') return undefined;
  const persistedEvent: ChatStreamEvent = event.type === 'tool_execution' && event.status === 'awaiting_confirmation'
    ? { ...event, permission: isHarnessToolWrite(event.toolName, toolContext) ? 'write' : 'read', confirmationSummary: '等待发起者确认此操作' }
    : event.type === 'tool_execution'
      ? { ...event, permission: isHarnessToolWrite(event.toolName, toolContext) ? 'write' : 'read' }
    : event;
  const currentStep = getStepForEvent(event);
  const status = event.type === 'done' ? 'succeeded' : event.type === 'error' ? 'failed' : undefined;
  return harnessRepository.appendEvent(runId, persistedEvent, {
    currentStep,
    ...(status ? { status } : {}),
    ...(event.type === 'error' ? { errorMessage: event.message } : {}),
    ...(event.type === 'model_route' ? { model: event.model, chatProviderId: event.providerId } : {}),
  });
}

/** 在模型流开始前切换运行阶段，避免每个输出片段都写入数据库。 */
export async function setHarnessRunStep(runId: string, currentStep: string): Promise<void> {
  await harnessRepository.updateRun(runId, { currentStep });
}

/** 当调用方关闭事件流时，将未结束的运行标记为取消。 */
export async function cancelHarnessRun(runId: string): Promise<void> {
  const run = await harnessRepository.findRun(runId);
  if (run?.status === 'running') await harnessRepository.updateRun(runId, { status: 'cancelled', currentStep: '调用方已中断' });
}

/** 查询最近的 Harness 执行摘要。 */
export async function listRecentHarnessRuns(workspaceId: string, limit = 100): Promise<HarnessRun[]> {
  return harnessRepository.listRuns(limit, workspaceId);
}

/** 查询运行及其按序排列的持久化事件。 */
export async function readHarnessRun(runId: string, workspaceId: string): Promise<{ run: HarnessRun; events: HarnessRunEvent[] } | undefined> {
  const run = await harnessRepository.findRun(runId, workspaceId);
  if (!run) return undefined;
  return { run, events: await harnessRepository.listEvents(runId) };
}

/** 重启后关闭无法继续执行的生成流，保留记录并明确标记为中断。 */
export async function recoverInterruptedHarnessRuns(): Promise<number> {
  const runs = await harnessRepository.listRunningRuns();
  for (const run of runs) {
    if (run.currentStep === '回复已保存') {
      await harnessRepository.updateRun(run.id, { status: 'succeeded', currentStep: '运行已保存' });
      continue;
    }
    await harnessRepository.interruptPendingToolApprovals(run.id);
    const events = await harnessRepository.listEvents(run.id);
    const startedTools = new Map<string, string>();
    for (const event of events) {
      if (event.event.type !== 'tool_execution') continue;
      if (event.event.status === 'started') startedTools.set(event.event.toolCallId, event.event.toolName);
      else startedTools.delete(event.event.toolCallId);
    }
    for (const [toolCallId, toolName] of startedTools) {
      await recordHarnessEvent(run.id, {
        type: 'tool_execution',
        toolCallId,
        toolName,
        status: 'failed',
        message: '服务在工具执行期间退出，结果无法确认',
      });
    }
    await harnessRepository.updateRun(run.id, {
      status: 'failed',
      currentStep: '进程中断',
      errorMessage: '服务在 Harness 运行期间退出，当前模型流无法续接，请重新发起请求',
    });
  }
  return runs.length;
}

function getStepForEvent(event: ChatStreamEvent): string {
  switch (event.type) {
    case 'meta': return '准备请求';
    case 'model_route': return event.phase === 'fallback' ? '切换备用模型' : event.phase === 'retry' ? '重试模型请求' : '请求聊天模型';
    case 'retrieval_trace': return '完成知识检索';
    case 'tool_execution': return event.status === 'started' ? `调用工具 ${event.toolName}` : event.status === 'awaiting_confirmation' ? `等待确认 ${event.toolName}` : `工具 ${event.toolName} ${event.status === 'succeeded' ? '完成' : event.status === 'denied' ? '被拒绝' : '失败'}`;
    case 'citations': return '整理检索上下文';
    case 'answer_reset': return '整理工具执行计划';
    case 'reasoning':
    case 'delta': return '生成回答';
    case 'citation_validation': return '校验引用';
    case 'artifact': return '生成文件';
    case 'widget': return '生成交互图表';
    case 'done': return '运行完成';
    case 'error': return '运行失败';
  }
}
