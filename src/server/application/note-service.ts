// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { CreateNoteRequest, UpdateNoteRequest } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { noteRepository } from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { RequestContext } from './access-control-service.ts';

export function listWorkspaceNotes(context: RequestContext) {
  return noteRepository.list(context.workspaceId);
}

/** 按当前工作区读取单篇笔记正文，供编辑器打开时按需加载。 */
export function readWorkspaceNote(noteId: string, context: RequestContext) {
  return noteRepository.findById(noteId, context.workspaceId);
}

/** 返回笔记列表摘要，完整正文由单篇笔记接口按需读取。 */
export function listWorkspaceNotePage(context: RequestContext, input: { offset: number; limit: number; query?: string }) {
  return noteRepository.listPage(context.workspaceId, input);
}

export function createNoteFromInput(input: CreateNoteRequest, context: RequestContext) {
  const title = input.title.trim();
  if (!title || title.length > 200) throw new Error('笔记标题不能为空且不能超过 200 个字符');
  if (input.content.length > 200_000) throw new Error('笔记内容不能超过 200000 个字符');
  return noteRepository.create(title, input.content, input.sourceThreadId, context.workspaceId, context.userId);
}

export function updateNoteFromInput(id: string, input: UpdateNoteRequest, context: RequestContext) {
  if (input.title !== undefined && (!input.title.trim() || input.title.length > 200)) throw new Error('笔记标题不能为空且不能超过 200 个字符');
  if (input.content !== undefined && input.content.length > 200_000) throw new Error('笔记内容不能超过 200000 个字符');
  return noteRepository.update(id, { title: input.title?.trim(), content: input.content }, context.workspaceId);
}

export async function removeNote(id: string, context: RequestContext): Promise<boolean> {
  return noteRepository.delete(id, context.workspaceId);
}
