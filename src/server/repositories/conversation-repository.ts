// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ChatMessageArtifact, ChatMessageWidget, ChatThreadDetail, ChatThreadSummary, ChatThreadSummaryPage, CitationItem, CitationValidation } from '../../shared/contracts.ts';

export interface SaveConversationTurnInput {
  threadId: string;
  title: string;
  knowledgeBaseId?: string | null;
  knowledgeBaseIds?: string[];
  model: string;
  userContent: string;
  userAttachments: string[];
  userArtifacts?: ChatMessageArtifact[];
  assistantContent: string;
  assistantArtifacts?: ChatMessageArtifact[];
  assistantWidgets?: ChatMessageWidget[];
  reasoning: string;
  citations: CitationItem[];
  citationValidation?: CitationValidation;
  harnessRunId: string;
  workspaceId?: string;
  userId?: string;
}

/** 会话与消息数据访问端口。 */
export interface ConversationRepository {
  list(workspaceId?: string): Promise<ChatThreadSummary[]>;
  listPage(workspaceId: string, input: { offset: number; limit: number; query?: string }): Promise<ChatThreadSummaryPage>;
  findById(id: string, workspaceId?: string): Promise<ChatThreadDetail | undefined>;
  saveTurn(input: SaveConversationTurnInput): Promise<ChatThreadDetail>;
  delete(id: string, workspaceId?: string): Promise<boolean>;
  /** 备份恢复专用：原样写入会话与消息列表（不校验运行中的 Harness 检查点） */
  importThreadDetail(detail: ChatThreadDetail, workspaceId: string, userId: string): Promise<void>;
  updateArtifactSavedStatus(workspaceId: string, fileId: string, documentId: string): Promise<void>;
}
