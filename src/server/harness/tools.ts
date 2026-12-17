// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { CreateNoteRequest, RetrievedChunk, RetrieveResponse } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ModelToolCall, ModelToolDefinition } from '../models/types.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { retrieveKnowledgeBase } from '../application/retrieval-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { createNoteFromInput } from '../application/note-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { WorkspaceRole } from '../repositories/workspace-repository.ts';

export interface HarnessToolContext {
  runId: string;
  threadId: string;
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
  canWriteWorkspace: boolean;
  knowledgeBaseId?: string;
  signal?: AbortSignal;
}

export interface HarnessToolResult {
  content: string;
  summary: string;
  retrievedChunks?: RetrievedChunk[];
  retrieval?: RetrieveResponse;
}

export interface HarnessToolRegistration {
  definition: ModelToolDefinition;
  permission: 'read' | 'write';
  confirmation: 'none' | 'required';
  previewConfirmation?: (input: Record<string, unknown>) => string;
  execute: (input: Record<string, unknown>, context: HarnessToolContext) => Promise<HarnessToolResult>;
}

export class HarnessToolAuthorizationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HarnessToolAuthorizationError';
  }
}

const searchKnowledgeBaseTool: HarnessToolRegistration = {
  definition: {
    name: 'search_knowledge_base',
    description: '在当前会话已选择的知识库中补充检索资料。仅在现有上下文不足以回答时调用。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '用于补充检索的简短问题' },
        topK: { type: 'integer', minimum: 1, maximum: 5, description: '最多返回的资料片段数' },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  permission: 'read',
  confirmation: 'none',
  async execute(input, context) {
    if (!context.knowledgeBaseId) throw new Error('当前 Harness 运行没有可访问的知识库');
    const query = typeof input.query === 'string' ? input.query.trim() : '';
    if (!query || query.length > 1000) throw new Error('补充检索问题必须为 1 到 1000 个字符');
    if (input.topK !== undefined && (typeof input.topK !== 'number' || !Number.isInteger(input.topK))) throw new Error('topK 必须是整数');
    const topK = typeof input.topK === 'number' ? Math.max(1, Math.min(5, input.topK)) : 3;
    const timeoutSignal = AbortSignal.timeout(60_000);
    const signal = context.signal ? AbortSignal.any([context.signal, timeoutSignal]) : timeoutSignal;
    const retrieved = await retrieveKnowledgeBase(context.knowledgeBaseId, { query, topK, useReranker: true }, { signal });
    return formatRetrievalResult(retrieved);
  },
};

function readNoteInput(input: Record<string, unknown>): CreateNoteRequest {
  if (typeof input.title !== 'string') throw new Error('笔记标题必须是文本');
  if (typeof input.content !== 'string') throw new Error('笔记内容必须是文本');
  const title = input.title.trim();
  if (!title || title.length > 200) throw new Error('笔记标题不能为空且不能超过 200 个字符');
  if (input.content.length > 10_000) throw new Error('本次工具请求的笔记内容不能超过 10000 个字符');
  return { title, content: input.content };
}

const createNoteTool: HarnessToolRegistration = {
  definition: {
    name: 'create_note',
    description: '将本轮回答或用户指定内容保存为当前工作区笔记。调用前必须说明要保存的准确标题和内容，并等待用户确认。',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', minLength: 1, maxLength: 200, description: '新笔记标题' },
        content: { type: 'string', maxLength: 10_000, description: '需要保存的完整笔记内容' },
      },
      required: ['title', 'content'],
      additionalProperties: false,
    },
  },
  permission: 'write',
  confirmation: 'required',
  previewConfirmation(input) {
    const note = readNoteInput(input);
    return `保存笔记到当前工作区\n标题：${note.title}\n内容：\n${note.content}`;
  },
  async execute(input, context) {
    if (!context.canWriteWorkspace) throw new HarnessToolAuthorizationError('当前运行没有工作区写入权限');
    const noteInput = readNoteInput(input);
    const note = await createNoteFromInput({ ...noteInput, sourceThreadId: context.threadId }, {
      userId: context.userId,
      workspaceId: context.workspaceId,
      role: context.role,
      isInstanceAdmin: false,
    });
    return { content: JSON.stringify({ noteId: note.id, title: note.title }), summary: `已保存笔记“${note.title}”` };
  },
};

const registeredTools = new Map<string, HarnessToolRegistration>([
  [searchKnowledgeBaseTool.definition.name, searchKnowledgeBaseTool],
  [createNoteTool.definition.name, createNoteTool],
]);

/** 注册新的 Harness 工具，重复名称会失败，调用方需声明权限与确认要求。 */
export function registerHarnessTool(tool: HarnessToolRegistration): void {
  if (!/^[a-z][a-z0-9_]{1,63}$/u.test(tool.definition.name)) throw new Error(`Harness 工具名称格式无效：${tool.definition.name}`);
  if (registeredTools.has(tool.definition.name)) throw new Error(`Harness 工具名称已注册：${tool.definition.name}`);
  registeredTools.set(tool.definition.name, tool);
}

/** 仅向模型公开当前运行具备权限的工具。 */
export function listAvailableHarnessTools(context: HarnessToolContext): ModelToolDefinition[] {
  return [...registeredTools.values()]
    .filter(tool => tool.permission === 'read' ? context.knowledgeBaseId !== undefined : context.canWriteWorkspace)
    .map(tool => tool.definition);
}

export function requiresHarnessToolConfirmation(toolName: string): boolean {
  return registeredTools.get(toolName)?.confirmation === 'required';
}

export function isHarnessToolWrite(toolName: string): boolean {
  return registeredTools.get(toolName)?.permission === 'write';
}

/** 校验需要人工确认的工具参数并生成可直接展示给发起者的操作摘要。 */
export function describeHarnessToolConfirmation(call: ModelToolCall): { toolName: string; summary: string } {
  const tool = registeredTools.get(call.name);
  if (!tool || tool.confirmation !== 'required' || !tool.previewConfirmation) throw new HarnessToolAuthorizationError(`工具没有可确认的操作摘要：${call.name}`);
  const input = parseHarnessToolInput(call);
  return { toolName: tool.definition.name, summary: tool.previewConfirmation(input) };
}

/** 校验工具名、确认策略、权限范围和参数，再执行注册工具。 */
export async function executeHarnessTool(call: ModelToolCall, context: HarnessToolContext, confirmationGranted = false): Promise<HarnessToolResult> {
  if (!call.id || call.id.length > 200) throw new Error('模型工具调用 ID 无效');
  if (call.arguments.length > 16_000) throw new Error('模型工具调用参数超过 16 KiB 限制');
  const tool = registeredTools.get(call.name);
  if (!tool) throw new HarnessToolAuthorizationError(`工具未注册：${call.name}`);
  if (tool.confirmation === 'required' && !confirmationGranted) throw new HarnessToolAuthorizationError(`工具调用需要用户确认，当前没有可用的确认记录：${call.name}`);
  if (tool.permission === 'write' && !context.canWriteWorkspace) throw new HarnessToolAuthorizationError(`当前运行没有写入权限：${call.name}`);
  if (tool.permission === 'read' && !context.knowledgeBaseId) throw new HarnessToolAuthorizationError(`当前运行没有知识库读取权限：${call.name}`);
  const argumentsValue = parseHarnessToolInput(call);
  return tool.execute(argumentsValue, context);
}

function parseHarnessToolInput(call: ModelToolCall): Record<string, unknown> {
  if (!call.id || call.id.length > 200) throw new Error('模型工具调用 ID 无效');
  if (call.arguments.length > 16_000) throw new Error('模型工具调用参数超过 16 KiB 限制');
  let argumentsValue: unknown;
  try {
    argumentsValue = JSON.parse(call.arguments) as unknown;
  } catch (error) {
    throw new Error(`模型工具参数不是有效 JSON：${call.name}`, { cause: error });
  }
  if (!argumentsValue || typeof argumentsValue !== 'object' || Array.isArray(argumentsValue)) throw new Error(`工具参数必须是 JSON 对象：${call.name}`);
  return argumentsValue as Record<string, unknown>;
}

function formatRetrievalResult(retrieval: RetrieveResponse): HarnessToolResult {
  const snippets = retrieval.chunks.map((chunk, index) => ({
    index: index + 1,
    documentTitle: chunk.documentTitle,
    chunkIndex: chunk.chunkIndex,
    content: chunk.content.slice(0, 1800),
    score: chunk.finalScore,
  }));
  let includedSnippetCount = snippets.length;
  let content = JSON.stringify({ query: retrieval.query, snippets: snippets.slice(0, includedSnippetCount) });
  while (content.length > 12_000 && includedSnippetCount > 0) {
    includedSnippetCount -= 1;
    content = JSON.stringify({ query: retrieval.query, snippets: snippets.slice(0, includedSnippetCount) });
  }
  return {
    content,
    summary: `补充检索返回 ${includedSnippetCount} 个资料片段`,
    retrievedChunks: retrieval.chunks.slice(0, includedSnippetCount),
    retrieval,
  };
}
