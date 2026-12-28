// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ChatMessageArtifact, ChatMessageWidget, CreateNoteRequest, ExternalMcpConfirmationPolicy, RetrievedChunk, RetrieveResponse } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ModelToolCall, ModelToolDefinition } from '../models/types.ts';
import { LARGE_ARGUMENT_TOOLS } from './tool-limits.ts';
import { normalizeHarnessToolArguments } from './normalize-args.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { assertDocumentAccess, assertKnowledgeBaseAccess, type RequestContext } from '../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { listDocumentChunks, listKnowledgeBaseDocumentsPage, readDocumentForReader } from '../application/document-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { listKnowledgeBaseSummaries } from '../application/knowledge-base-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { createNoteFromInput, listWorkspaceNotePage, readWorkspaceNote } from '../application/note-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { retrieveKnowledgeBase } from '../application/retrieval-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { executeScopedExternalMcpTool, type ScopedExternalMcpTool } from '../application/mcp-integration-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { isMcpToolReadOnly } from '../mcp/tool-risk.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { WorkspaceRole } from '../repositories/workspace-repository.ts';

export interface HarnessToolContext {
  runId: string;
  threadId: string;
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
  isInstanceAdmin?: boolean;
  canWriteWorkspace: boolean;
  knowledgeBaseId?: string;
  /** 当前会话挂载的知识库 ID 集合（支持多库） */
  knowledgeBaseIds?: string[];
  /** 仅知识库回答：只开放当前挂载知识库的只读检索/精读工具，禁用外部 MCP、跨库检索、笔记与写工具。 */
  ragOnly?: boolean;
  externalMcpTools?: ScopedExternalMcpTool[];
  /** 本次会话中用户已选择「本会话自动执行」的外部 MCP serverId 集合（内存态，仅跳过写操作确认） */
  autoApprovedExternalServerIds?: ReadonlySet<string>;
  /** 外部 MCP 工具确认策略（来自「设置 → 行为」） */
  externalMcpConfirmationPolicy?: ExternalMcpConfirmationPolicy;
  /** 禁止主动补充检索（行为设置关闭 proactiveRetrieval 时生效） */
  disableProactiveSearch?: boolean;
  /** 本轮被用户或全局禁用的插件 ID 集合（对应工具的 pluginId） */
  disabledPluginIds?: ReadonlySet<string>;
  signal?: AbortSignal;
}

export interface HarnessToolResult {
  content: string;
  summary: string;
  retrievedChunks?: RetrievedChunk[];
  retrieval?: RetrieveResponse;
  artifacts?: ChatMessageArtifact[];
  widgets?: ChatMessageWidget[];
}

export interface HarnessToolRegistration {
  definition: ModelToolDefinition;
  permission: 'read' | 'write';
  scope?: 'knowledge_base' | 'workspace';
  confirmation: 'none' | 'required';
  /** 所属插件 ID（内置插件注册时自动填入，供启停过滤使用） */
  pluginId?: string;
  /** 单次调用允许的参数 JSON 最大字符数（默认 16,000） */
  maxArgumentChars?: number;
  previewConfirmation?: (input: Record<string, unknown>) => string;
  execute: (input: Record<string, unknown>, context: HarnessToolContext) => Promise<HarnessToolResult>;
}

export class HarnessToolAuthorizationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HarnessToolAuthorizationError';
  }
}

function toRequestContext(context: HarnessToolContext): RequestContext {
  return {
    userId: context.userId,
    workspaceId: context.workspaceId,
    role: context.role,
    isInstanceAdmin: Boolean(context.isInstanceAdmin),
  };
}

/** 1. 列出当前工作区可访问的所有知识库 */
const listKnowledgeBasesTool: HarnessToolRegistration = {
  definition: {
    name: 'list_knowledge_bases',
    description: '列出当前工作区中用户有权限访问的所有知识库及其文档数与简介。当用户询问有哪些知识库、或未指定具体知识库需要跨库查找时调用。',
    parameters: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  permission: 'read',
  scope: 'workspace',
  confirmation: 'none',
  async execute(_input, context) {
    const kbs = await listKnowledgeBaseSummaries(toRequestContext(context));
    const items = kbs.slice(0, 30).map((kb) => ({
      id: kb.id,
      name: kb.name,
      description: kb.description,
      documentCount: kb.documentCount,
      chunkCount: kb.chunkCount,
    }));
    return {
      content: JSON.stringify({ knowledgeBases: items }),
      summary: `发现 ${items.length} 个可访问知识库`,
    };
  },
};

/** 2. 列出指定知识库内的文档清单 */
const listDocumentsTool: HarnessToolRegistration = {
  definition: {
    name: 'list_documents',
    description: '列出指定知识库（或当前已挂载知识库）中的文档列表，支持按标题关键词筛选。当用户询问知识库里有哪些文档、或需要定位特定文档 ID 以便精读时调用。',
    parameters: {
      type: 'object',
      properties: {
        knowledgeBaseId: { type: 'string', description: '目标知识库 ID（省略时使用当前会话挂载的知识库）' },
        query: { type: 'string', description: '按文件名/标题筛选的可选关键词' },
        limit: { type: 'integer', minimum: 1, maximum: 20, description: '返回文档数量上限，默认 12' },
      },
      additionalProperties: false,
    },
  },
  permission: 'read',
  scope: 'workspace',
  confirmation: 'none',
  async execute(input, context) {
    const reqCtx = toRequestContext(context);
    const query = typeof input.query === 'string' ? input.query.trim().slice(0, 200) : '';
    const limit = typeof input.limit === 'number' && Number.isInteger(input.limit)
      ? Math.max(1, Math.min(20, input.limit))
      : 12;

    const explicitKbId = typeof input.knowledgeBaseId === 'string' && input.knowledgeBaseId.trim()
      ? input.knowledgeBaseId.trim()
      : context.knowledgeBaseId;

    if (explicitKbId) {
      await assertKnowledgeBaseAccess(reqCtx, explicitKbId, 'read');
      const page = await listKnowledgeBaseDocumentsPage(explicitKbId, { offset: 0, limit, query });
      const items = page.items.map((doc) => ({
        documentId: doc.id,
        knowledgeBaseId: explicitKbId,
        title: doc.title,
        mimeType: doc.mimeType,
        status: doc.status,
        chunkCount: doc.chunkCount,
        folderPath: doc.folderPath || undefined,
        tags: doc.tags.length > 0 ? doc.tags : undefined,
        summary: doc.summary ? doc.summary.slice(0, 240) : undefined,
      }));
      return {
        content: JSON.stringify({ knowledgeBaseId: explicitKbId, total: page.total, documents: items }),
        summary: query ? `按「${query}」找到 ${items.length} 篇资料` : `读取到 ${items.length}/${page.total} 篇资料清单`,
      };
    }

    const allowedKbIds = Array.isArray(input.__allowedKbIds) ? input.__allowedKbIds.filter((v): v is string => typeof v === 'string') : [];
    if (allowedKbIds.length > 1) {
      const pages = await Promise.all(allowedKbIds.map(async (kbId) => {
        await assertKnowledgeBaseAccess(reqCtx, kbId, 'read');
        const page = await listKnowledgeBaseDocumentsPage(kbId, { offset: 0, limit: Math.min(limit, 20), query });
        return page.items.map((doc) => ({ documentId: doc.id, knowledgeBaseId: kbId, title: doc.title, mimeType: doc.mimeType, chunkCount: doc.chunkCount, summary: doc.summary ? doc.summary.slice(0, 200) : undefined }));
      }));
      const combined = pages.flat().slice(0, limit);
      return {
        content: JSON.stringify({ knowledgeBaseIds: allowedKbIds, total: combined.length, documents: combined }),
        summary: `在 ${allowedKbIds.length} 个挂载知识库中找到 ${combined.length} 篇资料`,
      };
    }

    // 未指定知识库且当前会话未挂载时，自动汇总可访问知识库下的文档，避免首轮报错浪费往返
    const accessibleKbs = await listKnowledgeBaseSummaries(reqCtx);
    const targetKbs = accessibleKbs.filter((kb) => kb.documentCount > 0).slice(0, 5);
    const pages = await Promise.all(
      targetKbs.map(async (kb) => {
        const page = await listKnowledgeBaseDocumentsPage(kb.id, { offset: 0, limit, query });
        return page.items.map((doc) => ({
          documentId: doc.id,
          knowledgeBaseId: kb.id,
          knowledgeBaseName: kb.name,
          title: doc.title,
          mimeType: doc.mimeType,
          status: doc.status,
          chunkCount: doc.chunkCount,
          folderPath: doc.folderPath || undefined,
          tags: doc.tags.length > 0 ? doc.tags : undefined,
          summary: doc.summary ? doc.summary.slice(0, 240) : undefined,
        }));
      }),
    );
    const combined = pages.flat().slice(0, limit);
    return {
      content: JSON.stringify({
        scannedKnowledgeBases: targetKbs.map((kb) => ({ id: kb.id, name: kb.name })),
        total: combined.length,
        documents: combined,
      }),
      summary: query
        ? `跨 ${targetKbs.length} 个知识库按「${query}」找到 ${combined.length} 篇资料`
        : `跨 ${targetKbs.length} 个知识库读取到 ${combined.length} 篇资料`,
    };
  },
};

/** 3. 精读单篇文档的摘要、关键词与关键切片 */
const readDocumentOverviewTool: HarnessToolRegistration = {
  definition: {
    name: 'read_document_overview',
    description: '读取某篇具体文档的元数据、自动摘要、关键词及前若干段原文切片，用于精读指定文档。调用前可通过 list_documents 或检索结果获得 documentId。',
    parameters: {
      type: 'object',
      properties: {
        documentId: { type: 'string', description: '要读取的文档 ID' },
        maxChunks: { type: 'integer', minimum: 1, maximum: 6, description: '读取的切片数量，默认 4' },
      },
      required: ['documentId'],
      additionalProperties: false,
    },
  },
  permission: 'read',
  scope: 'workspace',
  confirmation: 'none',
  async execute(input, context) {
    const documentId = typeof input.documentId === 'string' ? input.documentId.trim() : '';
    if (!documentId) throw new Error('documentId 不能为空');
    await assertDocumentAccess(toRequestContext(context), documentId, 'read');
    const reader = await readDocumentForReader(documentId);
    if (!reader) throw new Error('目标文档不存在或已被删除');
    const doc = reader.document;
    const maxChunks = typeof input.maxChunks === 'number' && Number.isInteger(input.maxChunks)
      ? Math.max(1, Math.min(6, input.maxChunks))
      : 4;
    const allChunks = await listDocumentChunks(doc.id);
    const enabledChunks = allChunks.filter((c) => c.enabled).slice(0, maxChunks);

    const retrievedChunks: RetrievedChunk[] = enabledChunks.map((chunk) => ({
      chunkId: chunk.id,
      documentId: doc.id,
      documentTitle: doc.title,
      knowledgeBaseId: doc.knowledgeBaseId,
      chunkIndex: chunk.chunkIndex,
      content: chunk.content,
      finalScore: 0.92,
      sources: ['keyword'],
    }));

    const payload = {
      documentId: doc.id,
      title: doc.title,
      summary: doc.summary || undefined,
      keywords: doc.keywords.length > 0 ? doc.keywords : undefined,
      totalChunks: allChunks.length,
      chunks: enabledChunks.map((c) => ({
        chunkIndex: c.chunkIndex,
        content: c.content.slice(0, 1600),
      })),
    };
    return {
      content: JSON.stringify(payload),
      summary: `已精读《${doc.title}》（${enabledChunks.length}/${allChunks.length} 切片）`,
      retrievedChunks,
    };
  },
};

/** 4. 在知识库中进行混合语义 + 词法补充检索（支持跨库指定 knowledgeBaseId） */
const searchKnowledgeBaseTool: HarnessToolRegistration = {
  definition: {
    name: 'search_knowledge_base',
    description: '在指定知识库（或当前会话已挂载的知识库）中进行混合语义+全文补充检索。当现有上下文不足、需要验证细节或跨库查证时调用。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '用于补充检索的精准查询词或简短问题' },
        knowledgeBaseId: { type: 'string', description: '可选：目标知识库 ID（省略时使用当前会话挂载的知识库）' },
        topK: { type: 'integer', minimum: 1, maximum: 6, description: '最多返回的资料片段数，默认 4' },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  permission: 'read',
  scope: 'workspace',
  confirmation: 'none',
  async execute(input, context) {
    const reqCtx = toRequestContext(context);
    const allowedKbIds = Array.isArray(input.__allowedKbIds) ? input.__allowedKbIds.filter((v): v is string => typeof v === 'string') : [];
    if (allowedKbIds.length > 1 && !(typeof input.knowledgeBaseId === 'string' && input.knowledgeBaseId.trim())) {
      const { retrieveAcrossKnowledgeBases } = await import('../application/multi-kb-retrieval-service.ts');
      const queryRaw = typeof input.query === 'string' ? input.query.trim() : '';
      if (!queryRaw || queryRaw.length > 1000) throw new Error('补充检索问题必须为 1 到 1000 个字符');
      const topKRaw = typeof input.topK === 'number' && Number.isInteger(input.topK) ? Math.max(1, Math.min(6, input.topK)) : 4;
      const multi = await retrieveAcrossKnowledgeBases({ context: reqCtx, knowledgeBaseIds: allowedKbIds, query: queryRaw, topK: topKRaw, useReranker: true, signal: context.signal });
      const mapped: RetrievedChunk[] = multi.chunks.map(c => ({
        ...c,
        knowledgeBaseName: c.knowledgeBaseName,
        finalScore: c.rerankScore ?? c.finalScore,
      }));
      return formatRetrievalResult({
        query: queryRaw, chunks: mapped, usedEmbeddingModel: 'multi-kb', usedEmbeddingDimensions: 0,
        retrievalMode: multi.retrievalMode ?? 'hybrid', stages: multi.stages, timingMs: multi.timingMs,
      });
    }
    let targetKbId = (typeof input.knowledgeBaseId === 'string' && input.knowledgeBaseId.trim())
      ? input.knowledgeBaseId.trim()
      : context.knowledgeBaseId;
    if (!targetKbId) {
      const kbs = await listKnowledgeBaseSummaries(reqCtx);
      const nonEmpty = [...kbs].filter((kb) => kb.documentCount > 0).sort((a, b) => b.documentCount - a.documentCount);
      targetKbId = nonEmpty[0]?.id ?? kbs[0]?.id;
    }
    if (!targetKbId) {
      throw new Error('当前工作区暂无可检索的知识库');
    }
    await assertKnowledgeBaseAccess(reqCtx, targetKbId, 'read');
    const query = typeof input.query === 'string' ? input.query.trim() : '';
    if (!query || query.length > 1000) throw new Error('补充检索问题必须为 1 到 1000 个字符');
    if (input.topK !== undefined && (typeof input.topK !== 'number' || !Number.isInteger(input.topK))) {
      throw new Error('topK 必须是整数');
    }
    const topK = typeof input.topK === 'number' ? Math.max(1, Math.min(6, input.topK)) : 4;
    const timeoutSignal = AbortSignal.timeout(60_000);
    const signal = context.signal ? AbortSignal.any([context.signal, timeoutSignal]) : timeoutSignal;
    const retrieved = await retrieveKnowledgeBase(targetKbId, { query, topK, useReranker: true }, { signal });
    return formatRetrievalResult(retrieved);
  },
};

/** 5. 检索当前工作区的个人/团队笔记 */
const searchNotesTool: HarnessToolRegistration = {
  definition: {
    name: 'search_notes',
    description: '搜索当前工作区的笔记（匹配标题与正文，或留空列出最近更新的笔记）。当用户提到“我之前的笔记”、“会议纪要”或需要结合已有笔记回答时调用。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '可选搜索关键词；留空则返回最近更新的笔记' },
        limit: { type: 'integer', minimum: 1, maximum: 8, description: '返回笔记数量上限，默认 5' },
      },
      additionalProperties: false,
    },
  },
  permission: 'read',
  scope: 'workspace',
  confirmation: 'none',
  async execute(input, context) {
    const reqCtx = toRequestContext(context);
    const query = typeof input.query === 'string' ? input.query.trim().slice(0, 200) : '';
    const limit = typeof input.limit === 'number' && Number.isInteger(input.limit)
      ? Math.max(1, Math.min(8, input.limit))
      : 5;
    const page = await listWorkspaceNotePage(reqCtx, { offset: 0, limit, query });
    const detailed = await Promise.all(
      page.items.map(async (summary) => {
        const full = await readWorkspaceNote(summary.id, reqCtx);
        return {
          noteId: summary.id,
          title: summary.title,
          updatedAt: summary.updatedAt,
          content: (full?.content ?? summary.contentPreview).slice(0, 1800),
        };
      }),
    );
    return {
      content: JSON.stringify({ query: query || undefined, total: page.total, notes: detailed }),
      summary: query ? `搜索笔记「${query}」命中 ${detailed.length} 篇` : `读取到最近 ${detailed.length} 篇笔记`,
    };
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

/** 6. 将内容保存为工作区笔记（写入操作，需人工确认） */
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
  scope: 'workspace',
  confirmation: 'required',
  previewConfirmation(input) {
    const note = readNoteInput(input);
    return `保存笔记到当前工作区\n标题：${note.title}\n内容：\n${note.content}`;
  },
  async execute(input, context) {
    if (!context.canWriteWorkspace) throw new HarnessToolAuthorizationError('当前运行没有工作区写入权限');
    const noteInput = readNoteInput(input);
    const note = await createNoteFromInput({ ...noteInput, sourceThreadId: context.threadId }, toRequestContext(context));
    return { content: JSON.stringify({ noteId: note.id, title: note.title }), summary: `已保存笔记“${note.title}”` };
  },
};

const registeredTools = new Map<string, HarnessToolRegistration>([
  [listKnowledgeBasesTool.definition.name, listKnowledgeBasesTool],
  [listDocumentsTool.definition.name, listDocumentsTool],
  [readDocumentOverviewTool.definition.name, readDocumentOverviewTool],
  [searchKnowledgeBaseTool.definition.name, searchKnowledgeBaseTool],
  [searchNotesTool.definition.name, searchNotesTool],
  [createNoteTool.definition.name, createNoteTool],
]);

/** 注册新的 Harness 工具，重复名称会失败，调用方需声明权限与确认要求。 */
export function registerHarnessTool(tool: HarnessToolRegistration): void {
  if (!/^[a-z][a-z0-9_]{1,63}$/u.test(tool.definition.name)) throw new Error(`Harness 工具名称格式无效：${tool.definition.name}`);
  const existing = registeredTools.get(tool.definition.name);
  if (existing) {
    if (tool.pluginId && existing.pluginId === tool.pluginId) { registeredTools.set(tool.definition.name, tool); return; }
    throw new Error(`Harness 工具名称已注册：${tool.definition.name}`);
  }
  registeredTools.set(tool.definition.name, tool);
}

function findExternalMcpTool(toolName: string, context?: Pick<HarnessToolContext, 'externalMcpTools'>): ScopedExternalMcpTool | undefined {
  return context?.externalMcpTools?.find(item => item.qualifiedName === toolName);
}

const RAG_ONLY_ALLOWED_TOOL_NAMES = new Set(['list_documents', 'read_document_overview', 'search_knowledge_base']);

/** 仅向模型公开当前运行具备权限的内置工具 + 匹配当前工作区/知识库作用域的外部 MCP 工具。 */
export function listAvailableHarnessTools(context: HarnessToolContext): ModelToolDefinition[] {
  const ragOnly = context.ragOnly === true && Boolean(context.knowledgeBaseId);
  const builtin = [...registeredTools.values()]
    .filter((tool) => {
      if (ragOnly) return RAG_ONLY_ALLOWED_TOOL_NAMES.has(tool.definition.name);
      if (tool.pluginId && context.disabledPluginIds?.has(tool.pluginId)) return false;
      if (context.disableProactiveSearch && tool.definition.name === 'search_knowledge_base') return false;
      if (tool.permission === 'write') return context.canWriteWorkspace;
      if (tool.scope === 'knowledge_base') return context.knowledgeBaseId !== undefined;
      return true;
    })
    .map((tool) => tool.definition);

  const external: ModelToolDefinition[] = (ragOnly ? [] : (context.externalMcpTools ?? [])).map((item) => ({
    name: item.qualifiedName,
    description: `[扩展·${item.serverName}] ${item.tool.description || item.tool.name}`,
    parameters: item.tool.inputSchema && typeof item.tool.inputSchema === 'object'
      ? item.tool.inputSchema
      : { type: 'object', properties: {} },
  }));

  return [...builtin, ...external];
}

export function isHarnessToolAllowedInRagOnly(toolName: string): boolean {
  return RAG_ONLY_ALLOWED_TOOL_NAMES.has(toolName);
}

export function requiresHarnessToolConfirmation(
  toolName: string,
  context?: Pick<HarnessToolContext, 'externalMcpTools' | 'ragOnly' | 'autoApprovedExternalServerIds' | 'externalMcpConfirmationPolicy'>,
): boolean {
  if (context?.ragOnly === true) return false;
  const external = findExternalMcpTool(toolName, context);
  if (external) {
    const policy = context?.externalMcpConfirmationPolicy ?? 'read_only_auto';
    if (policy === 'auto_all') return false;
    if (policy === 'confirm_all') {
      if (context?.autoApprovedExternalServerIds?.has(external.serverId)) return false;
      return true;
    }
    // 默认策略 read_only_auto：只读工具自动执行，写入按需确认
    if (isMcpToolReadOnly(external.tool)) return false;
    // 用户已在当前会话中选择过「本会话自动执行」此扩展
    if (context?.autoApprovedExternalServerIds?.has(external.serverId)) return false;
    return external.requireConfirmation;
  }
  return registeredTools.get(toolName)?.confirmation === 'required';
}

export function isHarnessToolWrite(toolName: string, context?: Pick<HarnessToolContext, 'externalMcpTools'>): boolean {
  const external = findExternalMcpTool(toolName, context);
  // 写入判定必须按工具本身的只读/写入属性，不能因用户关闭确认而把删除/写入当成只读（否则失去防重放保护）
  if (external) return !isMcpToolReadOnly(external.tool);
  return registeredTools.get(toolName)?.permission === 'write';
}

/** 校验需要人工确认的工具参数并生成可直接展示给发起者的操作摘要。 */
export function describeHarnessToolConfirmation(call: ModelToolCall, context?: Pick<HarnessToolContext, 'externalMcpTools'>): { toolName: string; summary: string } {
  const external = findExternalMcpTool(call.name, context);
  if (external) {
    const input = parseHarnessToolInput(call);
    const previewArgs = JSON.stringify(input, null, 2);
    return {
      toolName: external.qualifiedName,
      summary: `调用外部 MCP 扩展「${external.serverName}」的工具 ${external.tool.name}\n参数：\n${previewArgs.slice(0, 1200)}`,
    };
  }
  const tool = registeredTools.get(call.name);
  if (!tool || tool.confirmation !== 'required' || !tool.previewConfirmation) throw new HarnessToolAuthorizationError(`工具没有可确认的操作摘要：${call.name}`);
  const input = parseHarnessToolInput(call);
  return { toolName: tool.definition.name, summary: tool.previewConfirmation(input) };
}

/** 校验工具名、确认策略、权限范围和参数，再执行注册工具或外部 MCP 工具。 */
export async function executeHarnessTool(call: ModelToolCall, context: HarnessToolContext, confirmationGranted = false): Promise<HarnessToolResult> {
  if (context.disableProactiveSearch && call.name === 'search_knowledge_base') {
    throw new HarnessToolAuthorizationError('当前已在「设置 → 行为」中关闭主动补充检索，请仅依据首轮检索资料回答');
  }
  if (!call.id || call.id.length > 200) throw new Error('模型工具调用 ID 无效');
  const toolRegForLimit = registeredTools.get(call.name);
  const maxArgChars = toolRegForLimit?.maxArgumentChars ?? (LARGE_ARGUMENT_TOOLS.has(call.name) ? 64_000 : 16_000);
  if (call.arguments.length > maxArgChars) throw new Error(`模型工具调用参数超过 ${maxArgChars} 字符限制`);
  if (toolRegForLimit?.pluginId && context.disabledPluginIds?.has(toolRegForLimit.pluginId)) throw new HarnessToolAuthorizationError('该插件已被禁用，不能在对话中调用');
  if (context.ragOnly === true) {
    const allowedKbIds = context.knowledgeBaseIds?.length ? context.knowledgeBaseIds : (context.knowledgeBaseId ? [context.knowledgeBaseId] : []);
    if (allowedKbIds.length === 0) throw new HarnessToolAuthorizationError('仅知识库模式未关联有效的知识库');
    if (!RAG_ONLY_ALLOWED_TOOL_NAMES.has(call.name)) {
      throw new HarnessToolAuthorizationError('当前已开启「仅知识库回答」，不能调用外部扩展、笔记、写操作或其他知识库工具');
    }
  }
  const external = findExternalMcpTool(call.name, context);
  if (external) {
    if (requiresHarnessToolConfirmation(call.name, context) && !confirmationGranted) {
      throw new HarnessToolAuthorizationError(`外部 MCP 工具需要用户确认后才能执行：${external.serverName} / ${external.tool.name}`);
    }
    const argumentsValue = parseHarnessToolInput(call);
    const result = await executeScopedExternalMcpTool(
      context.workspaceId,
      external.serverId,
      external.tool.name,
      argumentsValue,
      context.signal,
    );
    if (result.isError) {
      throw new Error(`外部扩展「${external.serverName}」返回错误：${result.text.slice(0, 300)}`);
    }
    return {
      content: result.text,
      summary: `已调用「${external.serverName} · ${external.tool.name}」`,
    };
  }
  const tool = registeredTools.get(call.name);
  if (!tool) throw new HarnessToolAuthorizationError(`工具未注册：${call.name}`);
  if (tool.confirmation === 'required' && !confirmationGranted) throw new HarnessToolAuthorizationError(`工具调用需要用户确认，当前没有可用的确认记录：${call.name}`);
  if (tool.permission === 'write' && !context.canWriteWorkspace) throw new HarnessToolAuthorizationError(`当前运行没有写入权限：${call.name}`);
  if (tool.permission === 'read' && tool.scope === 'knowledge_base' && !context.knowledgeBaseId) {
    throw new HarnessToolAuthorizationError(`当前运行没有知识库读取权限：${call.name}`);
  }
  const argumentsValue = parseHarnessToolInput(call);
  if (context.ragOnly === true) {
    const allowedKbIds = context.knowledgeBaseIds?.length ? context.knowledgeBaseIds : (context.knowledgeBaseId ? [context.knowledgeBaseId] : []);
    if (call.name === 'search_knowledge_base' || call.name === 'list_documents') {
      if (typeof argumentsValue.knowledgeBaseId === 'string' && argumentsValue.knowledgeBaseId.trim() && !allowedKbIds.includes(argumentsValue.knowledgeBaseId.trim())) {
        throw new HarnessToolAuthorizationError('仅知识库模式只允许检索本次已挂载的知识库范围');
      }
      if (allowedKbIds.length === 1) argumentsValue.knowledgeBaseId = allowedKbIds[0];
      else delete argumentsValue.knowledgeBaseId;
      (argumentsValue as Record<string, unknown>).__allowedKbIds = allowedKbIds;
    } else if (call.name === 'read_document_overview') {
      const reader = await readDocumentForReader(String(argumentsValue.documentId ?? ''));
      if (reader && !allowedKbIds.includes(reader.document.knowledgeBaseId)) {
        throw new HarnessToolAuthorizationError('仅知识库模式只允许读取本次已挂载知识库内的文档');
      }
    }
  } else if ((call.name === 'search_knowledge_base' || call.name === 'list_documents') && context.knowledgeBaseIds && context.knowledgeBaseIds.length > 1) {
    if (typeof argumentsValue.knowledgeBaseId !== 'string' || !argumentsValue.knowledgeBaseId.trim()) {
      (argumentsValue as Record<string, unknown>).__allowedKbIds = context.knowledgeBaseIds;
    }
  }
  return tool.execute(argumentsValue, context);
}

function parseHarnessToolInput(call: ModelToolCall): Record<string, unknown> {
  if (!call.id || call.id.length > 200) throw new Error('模型工具调用 ID 无效');
  const maxArgChars = registeredTools.get(call.name)?.maxArgumentChars ?? (LARGE_ARGUMENT_TOOLS.has(call.name) ? 64_000 : 16_000);
  if (call.arguments.length > maxArgChars) throw new Error(`模型工具调用参数超过 ${maxArgChars} 字符限制`);
  let argumentsValue: unknown;
  try {
    argumentsValue = JSON.parse(call.arguments) as unknown;
  } catch (error) {
    throw new Error(`模型工具参数不是有效 JSON：${call.name}`, { cause: error });
  }
  if (!argumentsValue || typeof argumentsValue !== 'object' || Array.isArray(argumentsValue)) throw new Error(`工具参数必须是 JSON 对象：${call.name}`);
  return normalizeHarnessToolArguments(call.name, argumentsValue as Record<string, unknown>);
}

function formatRetrievalResult(retrieval: RetrieveResponse): HarnessToolResult {
  const snippets = retrieval.chunks.map((chunk, index) => ({
    index: index + 1,
    documentTitle: chunk.documentTitle,
    ...(chunk.knowledgeBaseName ? { knowledgeBaseName: chunk.knowledgeBaseName } : {}),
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
    summary: `补充检索「${retrieval.query.slice(0, 24)}」返回 ${includedSnippetCount} 个片段`,
    retrievedChunks: retrieval.chunks.slice(0, includedSnippetCount),
    retrieval,
  };
}
