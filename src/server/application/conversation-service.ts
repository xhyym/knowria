// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ChatMessageArtifact, ChatMessageWidget, CitationItem, CitationValidation } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { conversationRepository } from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { RequestContext } from './access-control-service.ts';

/** 查询最近活跃的会话摘要。 */
export function listConversations(context: RequestContext) {
  return conversationRepository.list(context.workspaceId);
}

/** 按工作区分页搜索会话标题，让长期积累的历史记录保持轻量读取。 */
export function listConversationPage(context: RequestContext, input: { offset: number; limit: number; query?: string }) {
  return conversationRepository.listPage(context.workspaceId, input);
}

/** 查询会话及其消息记录。 */
export function readConversation(threadId: string, context: RequestContext) {
  return conversationRepository.findById(threadId, context.workspaceId);
}

/** 删除会话及数据库级联关联的消息。 */
export async function removeConversation(threadId: string, context: RequestContext): Promise<boolean> {
  return conversationRepository.delete(threadId, context.workspaceId);
}

/** 在一个数据库事务中保存本轮用户消息与助手回答。 */
export function persistChatTurn(input: {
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
  context: RequestContext;
}) {
  return conversationRepository.saveTurn({ ...input, workspaceId: input.context.workspaceId, userId: input.context.userId });
}
