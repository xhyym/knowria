// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ChatMessageArtifact, ChatMessageWidget, ChatStreamEvent, CitationItem, HarnessRun, HarnessRunEvent, HarnessTaskMode } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ModelChatMessage, ModelToolCall } from '../models/types.ts';

export interface HarnessRetryContext {
  enableThinking: boolean;
  ragOnly: boolean;
  knowledgeBaseIds?: string[];
  taskMode: HarnessTaskMode;
  attachments: Array<{ name: string; content?: string; pluginFileId?: string; mimeType?: string; sizeBytes?: number }>;
  /** 初次对话失败时会话尚未落库，允许恢复时重新创建该会话。 */
  threadExisted?: boolean;
}

export interface HarnessToolApproval {
  id: string;
  runId: string;
  workspaceId: string;
  createdBy: string;
  toolCallId: string;
  toolName: string;
  summary: string;
  status: 'pending' | 'approved' | 'denied' | 'consumed' | 'interrupted';
  createdAt: string;
  updatedAt: string;
}

/** 可从已完成的 Harness 边界继续执行的私有上下文，不包含正在生成的半段回答。 */
export interface HarnessCheckpoint {
  version: 1;
  messages: ModelChatMessage[];
  citations: CitationItem[];
  answer: string;
  answerComplete: boolean;
  reasoning: string;
  usedModel: string;
  enableThinking: boolean;
  usesSeparateToolSelectionModel: boolean;
  toolInvocationCount: number;
  nextModelRound: number;
  pendingToolCalls: ModelToolCall[];
  nextToolIndex: number;
  currentToolCounted: boolean;
  generatedArtifacts?: ChatMessageArtifact[];
  generatedWidgets?: ChatMessageWidget[];
}

export interface HarnessCheckpointRecord {
  checkpoint: HarnessCheckpoint;
  eventSequence: number;
}

export interface HarnessRunInput {
  id: string;
  threadId: string;
  query: string;
  workspaceId?: string;
  createdBy?: string;
  knowledgeBaseId?: string;
  chatProviderId?: string;
  model?: string;
  retryContext: HarnessRetryContext;
}

export interface HarnessRunUpdate {
  currentStep?: string;
  status?: HarnessRun['status'];
  errorMessage?: string | null;
  model?: string;
  chatProviderId?: string;
}

export interface HarnessEventState {
  currentStep: string;
  status?: HarnessRun['status'];
  errorMessage?: string;
  model?: string;
  chatProviderId?: string;
}

/** Harness 执行记录与事件的数据访问端口。 */
export interface HarnessRepository {
  createRun(input: HarnessRunInput): Promise<HarnessRun>;
  findRun(id: string, workspaceId?: string): Promise<HarnessRun | undefined>;
  findRetryContext(id: string, workspaceId: string): Promise<HarnessRetryContext | undefined>;
  findCheckpoint(id: string, workspaceId: string): Promise<HarnessCheckpointRecord | undefined>;
  saveCheckpoint(id: string, checkpoint: HarnessCheckpoint): Promise<void>;
  createToolApproval(input: { id: string; runId: string; workspaceId: string; createdBy: string; toolCallId: string; toolName: string; summary: string }): Promise<HarnessToolApproval>;
  findToolApproval(id: string, workspaceId: string): Promise<HarnessToolApproval | undefined>;
  resolveToolApproval(id: string, runId: string, workspaceId: string, userId: string, decision: 'approved' | 'denied'): Promise<boolean>;
  completeToolApproval(id: string, status: 'consumed' | 'interrupted'): Promise<void>;
  interruptPendingToolApprovals(runId: string): Promise<void>;
  listRuns(limit?: number, workspaceId?: string): Promise<HarnessRun[]>;
  listRunningRuns(): Promise<HarnessRun[]>;
  updateRun(id: string, input: HarnessRunUpdate): Promise<HarnessRun | undefined>;
  appendEvent(runId: string, event: ChatStreamEvent, state: HarnessEventState): Promise<HarnessRunEvent>;
  listEvents(runId: string): Promise<HarnessRunEvent[]>;
}
