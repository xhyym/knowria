// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { streamChatCompletion } from '../ai.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { settingsRepository } from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { assertKnowledgeBaseAccess, authorizeWorkspaceAction, type RequestContext } from './access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { retrieveKnowledgeBase } from './retrieval-service.ts';

export type NoteAiAction =
  | 'polish'
  | 'expand'
  | 'summarize'
  | 'bullets'
  | 'continue'
  | 'outline'
  | 'translate'
  | 'custom';

export interface NoteAiAssistInput {
  action: NoteAiAction;
  noteTitle: string;
  noteContent: string;
  selectedText?: string;
  customPrompt?: string;
  knowledgeBaseId?: string;
}

export interface NoteAiSourceRef {
  documentId: string;
  documentTitle: string;
  chunkIndex: number;
}

const ACTION_INSTRUCTIONS: Record<NoteAiAction, string> = {
  polish: '请润色以下内容，使其表达更专业、自然、清晰，保持原意与 Markdown 结构，直接输出润色后的正文，不要添加开场白或解释。',
  expand: '请围绕以下内容进行深入扩写，补充具体逻辑、关键细节或可落地示例，使用清晰的 Markdown 排版，直接输出正文，不要添加多余寒暄。',
  summarize: '请提炼以下内容的核心结论与要点，去冗余、保关键数据与结论，直接输出精炼的 Markdown 正文。',
  bullets: '请将以下内容整理为结构清晰的 Markdown 分层要点列表（可适当加粗关键词），直接输出列表，不要添加解释。',
  continue: '请自然承接当前笔记的语境、语气与结构继续向下写作 2~4 段有价值的新内容，使用 Markdown 排版，不要重复已有段落，不要添加开场白。',
  outline: '请根据笔记主题和现有内容生成一份结构严谨、层次分明的 Markdown 章节大纲（包含二级/三级标题与关键子项），直接输出大纲。',
  translate: '请对以下内容进行高质量中英互译（中文译为地道英文，英文译为自然中文），保持原有 Markdown 格式与专有名词准确性，直接输出译文。',
  custom: '请严格按照用户指令完成写作或改写任务，使用干净的 Markdown 格式直接输出结果，不要输出客套开场白。',
};

export async function streamNoteAiAssist(
  input: NoteAiAssistInput,
  context: RequestContext,
  callbacks: {
    onSources?: (sources: NoteAiSourceRef[]) => void;
    onDelta: (text: string) => void;
    signal?: AbortSignal;
  },
): Promise<{ content: string; sources: NoteAiSourceRef[] }> {
  authorizeWorkspaceAction(context, 'write');
  const settings = await settingsRepository.readGlobal();
  if (!settings.chat?.baseUrl?.trim() || !settings.chat?.model?.trim()) {
    throw new Error('尚未配置全局对话模型，请前往管理后台「模型配置」中设置');
  }

  let sources: NoteAiSourceRef[] = [];
  let ragContextBlock = '';

  if (input.knowledgeBaseId?.trim()) {
    const kbId = input.knowledgeBaseId.trim();
    await assertKnowledgeBaseAccess(context, kbId, 'read');
    const querySeed = [input.customPrompt, input.selectedText, input.noteTitle]
      .map(part => (part ?? '').trim())
      .filter(Boolean)
      .join(' ')
      .slice(0, 400);
    if (querySeed) {
      try {
        const retrieved = await retrieveKnowledgeBase(kbId, {
          query: querySeed,
          topK: 5,
        });
        if (retrieved.chunks.length > 0) {
          sources = retrieved.chunks.map(chunk => ({
            documentId: chunk.documentId,
            documentTitle: chunk.documentTitle,
            chunkIndex: chunk.chunkIndex,
          }));
          callbacks.onSources?.(sources);
          ragContextBlock = retrieved.chunks
            .map((chunk, idx) => `[参考资料 ${idx + 1}：${chunk.documentTitle}]\n${chunk.content.slice(0, 900)}`)
            .join('\n\n');
        }
      } catch {
        // 检索失败时降级为纯模型写作，不阻断用户创作
      }
    }
  }

  const trimmedTitle = input.noteTitle.trim() || '未命名笔记';
  const trimmedSelected = (input.selectedText ?? '').trim().slice(0, 8000);
  const trimmedNote = (input.noteContent ?? '').trim().slice(-6000);
  const instruction = ACTION_INSTRUCTIONS[input.action] ?? ACTION_INSTRUCTIONS.custom;

  const userParts: string[] = [`笔记标题：${trimmedTitle}`];
  if (ragContextBlock) {
    userParts.push(`以下为关联知识库中检索到的真实参考资料，写作时请优先基于这些事实：\n\n${ragContextBlock}`);
  }
  if (trimmedSelected) {
    userParts.push(`目标段落（用户选中的内容）：\n${trimmedSelected}`);
    if (trimmedNote && trimmedNote !== trimmedSelected) {
      userParts.push(`笔记上下文参考（仅供保持风格一致）：\n${trimmedNote.slice(0, 2400)}`);
    }
  } else if (trimmedNote) {
    userParts.push(`当前笔记正文：\n${trimmedNote}`);
  }
  if (input.customPrompt?.trim()) {
    userParts.push(`用户指令：${input.customPrompt.trim()}`);
  }

  const messages = [
    {
      role: 'system' as const,
      content: `你是 Knowria 笔记的内置 AI 写作助手。${instruction}`,
    },
    {
      role: 'user' as const,
      content: userParts.join('\n\n'),
    },
  ];

  let fullText = '';
  for await (const event of streamChatCompletion(settings.chat, messages, { signal: callbacks.signal })) {
    if (event.type === 'delta' && event.delta) {
      fullText += event.delta;
      callbacks.onDelta(event.delta);
    }
  }

  return { content: fullText.trim(), sources };
}
