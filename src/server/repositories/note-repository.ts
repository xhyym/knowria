// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { NoteItem, NoteSummaryPage } from '../../shared/contracts.ts';

/** 笔记数据访问端口。 */
export interface NoteRepository {
  list(workspaceId?: string): Promise<NoteItem[]>;
  listPage(workspaceId: string, input: { offset: number; limit: number; query?: string }): Promise<NoteSummaryPage>;
  findById(id: string, workspaceId?: string): Promise<NoteItem | undefined>;
  create(title: string, content: string, sourceThreadId?: string | null, workspaceId?: string, userId?: string): Promise<NoteItem>;
  update(id: string, values: { title?: string; content?: string }, workspaceId?: string): Promise<NoteItem | undefined>;
  linkToKnowledgeBase(id: string, knowledgeBaseId: string, workspaceId?: string): Promise<void>;
  delete(id: string, workspaceId?: string): Promise<boolean>;
}
