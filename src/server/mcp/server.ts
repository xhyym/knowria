import type { IncomingMessage, ServerResponse } from 'node:http';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { authenticateApiKey } from '../application/mcp-integration-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { listDocumentChunks, listKnowledgeBaseDocumentsPage, readDocumentForReader } from '../application/document-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { listKnowledgeBaseSummaries } from '../application/knowledge-base-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { createNoteFromInput, listWorkspaceNotePage, readWorkspaceNote } from '../application/note-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { addUserMemoryItem, readUserMemoryStore } from '../application/user-memory-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { getSpaceById, listSpaces } from '../application/space-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { retrieveKnowledgeBase } from '../application/retrieval-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { RequestContext } from '../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { objectBody, readBody, sendJson } from '../http.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { StoredApiKey } from '../repositories/mcp-integration-repository.ts';

const MCP_PROTOCOL_VERSION = '2025-03-26';

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

function sendRpcResult(response: ServerResponse, id: string | number | null | undefined, result: unknown): void {
  sendJson(response, 200, { jsonrpc: '2.0', id: id ?? null, result });
}

function sendRpcError(response: ServerResponse, id: string | number | null | undefined, code: number, message: string): void {
  sendJson(response, 200, { jsonrpc: '2.0', id: id ?? null, error: { code, message } });
}

function toApiKeyRequestContext(apiKey: StoredApiKey): RequestContext {
  return {
    userId: apiKey.createdBy,
    workspaceId: apiKey.workspaceId,
    role: apiKey.scope === 'read_write' ? 'member' : 'viewer',
    isInstanceAdmin: false,
  };
}

function isKnowledgeBaseAllowed(apiKey: StoredApiKey, kbId: string): boolean {
  if (apiKey.allowedKnowledgeBaseIds.length === 0) return true;
  return apiKey.allowedKnowledgeBaseIds.includes(kbId);
}

function listExposedKnowriaTools(apiKey: StoredApiKey) {
  const tools = [
    {
      name: 'list_knowledge_bases',
      description: '列出当前 API Key 有权访问的 Knowria 知识库及文档统计。',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    },
    {
      name: 'list_documents',
      description: '列出指定知识库（或全部授权知识库）中的文档列表，支持按标题关键词筛选。',
      inputSchema: {
        type: 'object',
        properties: {
          knowledgeBaseId: { type: 'string', description: '目标知识库 ID（省略时自动扫描授权知识库）' },
          query: { type: 'string', description: '标题关键词筛选' },
          limit: { type: 'integer', minimum: 1, maximum: 20, description: '返回数量上限，默认 12' },
        },
        additionalProperties: false,
      },
    },
    {
      name: 'search_knowledge_base',
      description: '在指定 Knowria 知识库中进行混合语义 + 全文检索，返回相关文档片段与分数。',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '检索查询词或自然语言问题' },
          knowledgeBaseId: { type: 'string', description: '目标知识库 ID（省略时自动检索主授权知识库）' },
          topK: { type: 'integer', minimum: 1, maximum: 12, description: '返回片段上限，默认 6' },
        },
        required: ['query'],
        additionalProperties: false,
      },
    },
    {
      name: 'read_document_overview',
      description: '精读指定文档的摘要、关键词及前若干段原文切片。',
      inputSchema: {
        type: 'object',
        properties: {
          documentId: { type: 'string', description: '文档 ID' },
          maxChunks: { type: 'integer', minimum: 1, maximum: 8, description: '切片数量上限，默认 4' },
        },
        required: ['documentId'],
        additionalProperties: false,
      },
    },
    {
      name: 'search_notes',
      description: '搜索当前工作区笔记（匹配标题与正文，留空返回最近更新笔记）。',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '关键词（可选）' },
          limit: { type: 'integer', minimum: 1, maximum: 10, description: '返回数量上限，默认 5' },
        },
        additionalProperties: false,
      },
    },
    {
      name: 'read_personal_memory',
      description: '读取当前用户在 Knowria 中沉淀的个人记忆（背景、偏好习惯、进行中的事与常用规则），供外部 AI 工具同步上下文。',
      inputSchema: {
        type: 'object',
        properties: {
          category: { type: 'string', enum: ['preference', 'profile', 'project', 'rule'], description: '按分类筛选（可选）' },
        },
        additionalProperties: false,
      },
    },
    {
      name: 'list_spaces',
      description: '列出当前 Knowria 工作区的个人场景空间（Spaces），包含空间定位、专属指令摘要与关联知识库。',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    },
    {
      name: 'get_space',
      description: '读取指定个人场景空间（Space）的完整工作指令与关联知识库 ID。',
      inputSchema: {
        type: 'object',
        properties: {
          spaceId: { type: 'string', description: '场景空间 ID' },
        },
        required: ['spaceId'],
        additionalProperties: false,
      },
    },
  ];
  if (apiKey.scope === 'read_write') {
    tools.push(
      {
        name: 'create_note',
        description: '在当前 Knowria 工作区中新建一篇 Markdown 笔记。',
        inputSchema: {
          type: 'object',
          properties: {
            title: { type: 'string', description: '笔记标题' },
            content: { type: 'string', description: 'Markdown 正文' },
          },
          required: ['title', 'content'],
          additionalProperties: false,
        } as never,
      },
      {
        name: 'add_personal_memory',
        description: '向用户的 Knowria 个人记忆中追加一条值得长期记住的偏好、背景或项目事实（不会保存密码与密钥）。',
        inputSchema: {
          type: 'object',
          properties: {
            category: { type: 'string', enum: ['preference', 'profile', 'project', 'rule'], description: '记忆分类' },
            content: { type: 'string', description: '简短客观的一句话记忆内容' },
          },
          required: ['content'],
          additionalProperties: false,
        } as never,
      },
    );
  }
  return tools;
}

async function callKnowriaMcpTool(
  apiKey: StoredApiKey,
  toolName: string,
  args: Record<string, unknown>,
): Promise<{ content: Array<{ type: 'text'; text: string }>; isError?: boolean }> {
  const reqCtx = toApiKeyRequestContext(apiKey);
  const allKbs = await listKnowledgeBaseSummaries(reqCtx);
  const allowedKbs = allKbs.filter(kb => isKnowledgeBaseAllowed(apiKey, kb.id));

  if (toolName === 'list_knowledge_bases') {
    const items = allowedKbs.map(kb => ({
      id: kb.id,
      name: kb.name,
      description: kb.description,
      documentCount: kb.documentCount,
      chunkCount: kb.chunkCount,
    }));
    return { content: [{ type: 'text', text: JSON.stringify({ knowledgeBases: items }, null, 2) }] };
  }

  if (toolName === 'list_documents') {
    const query = typeof args.query === 'string' ? args.query.trim().slice(0, 200) : '';
    const limit = typeof args.limit === 'number' && Number.isInteger(args.limit) ? Math.max(1, Math.min(20, args.limit)) : 12;
    const explicitKbId = typeof args.knowledgeBaseId === 'string' && args.knowledgeBaseId.trim() ? args.knowledgeBaseId.trim() : undefined;
    if (explicitKbId) {
      if (!allowedKbs.some(kb => kb.id === explicitKbId)) {
        return { isError: true, content: [{ type: 'text', text: `当前 API Key 无权访问知识库：${explicitKbId}` }] };
      }
      const page = await listKnowledgeBaseDocumentsPage(explicitKbId, { offset: 0, limit, query });
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            knowledgeBaseId: explicitKbId,
            total: page.total,
            documents: page.items.map(doc => ({
              documentId: doc.id,
              title: doc.title,
              mimeType: doc.mimeType,
              status: doc.status,
              chunkCount: doc.chunkCount,
              summary: doc.summary?.slice(0, 240) || undefined,
            })),
          }, null, 2),
        }],
      };
    }
    const targetKbs = allowedKbs.filter(kb => kb.documentCount > 0).slice(0, 5);
    const pages = await Promise.all(targetKbs.map(async kb => {
      const page = await listKnowledgeBaseDocumentsPage(kb.id, { offset: 0, limit, query });
      return page.items.map(doc => ({
        documentId: doc.id,
        knowledgeBaseId: kb.id,
        knowledgeBaseName: kb.name,
        title: doc.title,
        mimeType: doc.mimeType,
        status: doc.status,
        chunkCount: doc.chunkCount,
      }));
    }));
    const documents = pages.flat().slice(0, limit);
    return { content: [{ type: 'text', text: JSON.stringify({ total: documents.length, documents }, null, 2) }] };
  }

  if (toolName === 'search_knowledge_base') {
    const query = typeof args.query === 'string' ? args.query.trim() : '';
    if (!query || query.length > 1000) {
      return { isError: true, content: [{ type: 'text', text: 'query 必须为 1 到 1000 个字符' }] };
    }
    let targetKbId = typeof args.knowledgeBaseId === 'string' && args.knowledgeBaseId.trim() ? args.knowledgeBaseId.trim() : undefined;
    if (targetKbId) {
      if (!allowedKbs.some(kb => kb.id === targetKbId)) {
        return { isError: true, content: [{ type: 'text', text: `当前 API Key 无权检索知识库：${targetKbId}` }] };
      }
    } else {
      const sorted = [...allowedKbs].filter(kb => kb.documentCount > 0).sort((a, b) => b.documentCount - a.documentCount);
      targetKbId = sorted[0]?.id ?? allowedKbs[0]?.id;
    }
    if (!targetKbId) {
      return { isError: true, content: [{ type: 'text', text: '当前 API Key 没有可检索的授权知识库' }] };
    }
    const topK = typeof args.topK === 'number' && Number.isInteger(args.topK) ? Math.max(1, Math.min(12, args.topK)) : 6;
    const retrieved = await retrieveKnowledgeBase(targetKbId, { query, topK, useReranker: true });
    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          knowledgeBaseId: targetKbId,
          query: retrieved.query,
          retrievalMode: retrieved.retrievalMode,
          chunks: retrieved.chunks.map(chunk => ({
            documentId: chunk.documentId,
            documentTitle: chunk.documentTitle,
            chunkIndex: chunk.chunkIndex,
            score: Number(chunk.finalScore.toFixed(4)),
            content: chunk.content,
          })),
        }, null, 2),
      }],
    };
  }

  if (toolName === 'read_document_overview') {
    const documentId = typeof args.documentId === 'string' ? args.documentId.trim() : '';
    if (!documentId) return { isError: true, content: [{ type: 'text', text: 'documentId 不能为空' }] };
    const reader = await readDocumentForReader(documentId);
    if (!reader || !allowedKbs.some(kb => kb.id === reader.document.knowledgeBaseId)) {
      return { isError: true, content: [{ type: 'text', text: '文档不存在或当前 API Key 无权访问' }] };
    }
    const maxChunks = typeof args.maxChunks === 'number' && Number.isInteger(args.maxChunks) ? Math.max(1, Math.min(8, args.maxChunks)) : 4;
    const allChunks = await listDocumentChunks(reader.document.id);
    const enabled = allChunks.filter(c => c.enabled).slice(0, maxChunks);
    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          documentId: reader.document.id,
          title: reader.document.title,
          summary: reader.document.summary || undefined,
          keywords: reader.document.keywords,
          totalChunks: allChunks.length,
          chunks: enabled.map(c => ({ chunkIndex: c.chunkIndex, content: c.content.slice(0, 2000) })),
        }, null, 2),
      }],
    };
  }

  if (toolName === 'search_notes') {
    const query = typeof args.query === 'string' ? args.query.trim().slice(0, 200) : '';
    const limit = typeof args.limit === 'number' && Number.isInteger(args.limit) ? Math.max(1, Math.min(10, args.limit)) : 5;
    const page = await listWorkspaceNotePage(reqCtx, { offset: 0, limit, query });
    const notes = await Promise.all(page.items.map(async item => {
      const full = await readWorkspaceNote(item.id, reqCtx);
      return {
        noteId: item.id,
        title: item.title,
        updatedAt: item.updatedAt,
        content: (full?.content ?? item.contentPreview).slice(0, 2000),
      };
    }));
    return { content: [{ type: 'text', text: JSON.stringify({ total: page.total, notes }, null, 2) }] };
  }

  if (toolName === 'read_personal_memory') {
    const store = await readUserMemoryStore(apiKey.createdBy);
    const category = typeof args.category === 'string' ? args.category : undefined;
    const items = store.enabled
      ? store.items.filter(item => item.enabled && (!category || item.category === category))
      : [];
    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          enabled: store.enabled,
          items: items.map(item => ({ id: item.id, category: item.category, content: item.content, updatedAt: item.updatedAt })),
        }, null, 2),
      }],
    };
  }

  if (toolName === 'add_personal_memory') {
    if (apiKey.scope !== 'read_write') {
      return { isError: true, content: [{ type: 'text', text: '当前 API Key 为只读权限，禁止写入个人记忆' }] };
    }
    const content = typeof args.content === 'string' ? args.content.trim() : '';
    const category = args.category === 'preference' || args.category === 'profile' || args.category === 'project' || args.category === 'rule'
      ? args.category
      : 'preference';
    if (!content) return { isError: true, content: [{ type: 'text', text: 'content 不能为空' }] };
    try {
      const { item } = await addUserMemoryItem(apiKey.createdBy, { category, content, source: 'manual' });
      return { content: [{ type: 'text', text: JSON.stringify({ id: item.id, category: item.category, content: item.content }, null, 2) }] };
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : '写入个人记忆失败' }] };
    }
  }

  if (toolName === 'list_spaces') {
    const spaces = await listSpaces(apiKey.workspaceId);
    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          spaces: spaces.map(space => ({
            id: space.id,
            name: space.name,
            description: space.description,
            knowledgeBaseIds: space.knowledgeBaseIds.filter(kbId => isKnowledgeBaseAllowed(apiKey, kbId)),
            hasInstructions: Boolean(space.instructions),
            updatedAt: space.updatedAt,
          })),
        }, null, 2),
      }],
    };
  }

  if (toolName === 'get_space') {
    const spaceId = typeof args.spaceId === 'string' ? args.spaceId.trim() : '';
    if (!spaceId) return { isError: true, content: [{ type: 'text', text: 'spaceId 不能为空' }] };
    const space = await getSpaceById(apiKey.workspaceId, spaceId);
    if (!space) return { isError: true, content: [{ type: 'text', text: `空间不存在：${spaceId}` }] };
    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          id: space.id,
          name: space.name,
          description: space.description,
          instructions: space.instructions,
          knowledgeBaseIds: space.knowledgeBaseIds.filter(kbId => isKnowledgeBaseAllowed(apiKey, kbId)),
          defaultTaskMode: space.defaultTaskMode,
          updatedAt: space.updatedAt,
        }, null, 2),
      }],
    };
  }

  if (toolName === 'create_note') {
    if (apiKey.scope !== 'read_write') {
      return { isError: true, content: [{ type: 'text', text: '当前 API Key 为只读权限，禁止创建笔记' }] };
    }
    const title = typeof args.title === 'string' ? args.title.trim() : '';
    const content = typeof args.content === 'string' ? args.content.trim() : '';
    if (!title || !content) return { isError: true, content: [{ type: 'text', text: 'title 和 content 不能为空' }] };
    const note = await createNoteFromInput({ title: title.slice(0, 200), content: content.slice(0, 50_000) }, reqCtx);
    return { content: [{ type: 'text', text: JSON.stringify({ noteId: note.id, title: note.title }, null, 2) }] };
  }

  return { isError: true, content: [{ type: 'text', text: `未知工具：${toolName}` }] };
}

/** 处理对外开放的 Streamable HTTP MCP 协议（POST /api/mcp）与 OpenAPI 检索端点（POST /api/v1/retrieve）。 */
export async function handlePublicMcpOrOpenApiRequest(
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
): Promise<boolean> {
  if (pathname !== '/api/mcp' && pathname !== '/api/v1/retrieve') return false;

  const apiKey = await authenticateApiKey(request.headers.authorization);
  if (!apiKey) {
    sendJson(response, 401, { error: '缺少有效 API Key，请在请求头传入 Authorization: Bearer knw_...' });
    return true;
  }

  if (pathname === '/api/v1/retrieve') {
    if (request.method !== 'POST') {
      sendJson(response, 405, { error: '请使用 POST 请求调用 /api/v1/retrieve' });
      return true;
    }
    const body = objectBody(await readBody(request));
    const query = typeof body.query === 'string' ? body.query.trim() : '';
    if (!query || query.length > 1000) {
      sendJson(response, 400, { error: 'query 必须为 1 到 1000 个字符' });
      return true;
    }
    const reqCtx = toApiKeyRequestContext(apiKey);
    const allowedKbs = (await listKnowledgeBaseSummaries(reqCtx)).filter(kb => isKnowledgeBaseAllowed(apiKey, kb.id));
    let targetKbId = typeof body.knowledgeBaseId === 'string' && body.knowledgeBaseId.trim() ? body.knowledgeBaseId.trim() : undefined;
    if (targetKbId) {
      if (!allowedKbs.some(kb => kb.id === targetKbId)) {
        sendJson(response, 403, { error: `当前 API Key 无权访问知识库：${targetKbId}` });
        return true;
      }
    } else {
      const sorted = [...allowedKbs].filter(kb => kb.documentCount > 0).sort((a, b) => b.documentCount - a.documentCount);
      targetKbId = sorted[0]?.id ?? allowedKbs[0]?.id;
    }
    if (!targetKbId) {
      sendJson(response, 404, { error: '当前 API Key 下没有可检索的知识库' });
      return true;
    }
    const topK = typeof body.topK === 'number' && Number.isInteger(body.topK) ? Math.max(1, Math.min(20, body.topK)) : 6;
    const retrieved = await retrieveKnowledgeBase(targetKbId, {
      query,
      topK,
      useReranker: body.useReranker !== false,
    });
    sendJson(response, 200, { knowledgeBaseId: targetKbId, ...retrieved });
    return true;
  }

  // POST /api/mcp (Streamable HTTP MCP JSON-RPC 2.0)
  if (request.method === 'GET') {
    sendJson(response, 200, {
      name: 'knowria-mcp',
      version: '0.1.0',
      protocolVersion: MCP_PROTOCOL_VERSION,
      transport: 'streamable-http',
      endpoint: '/api/mcp',
      scope: apiKey.scope,
    });
    return true;
  }
  if (request.method !== 'POST') {
    sendJson(response, 405, { error: 'MCP 端点仅支持 POST（JSON-RPC 2.0）或 GET（服务元信息）' });
    return true;
  }

  const rawBody = await readBody(request);
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    sendRpcError(response, null, -32600, 'Invalid JSON-RPC request');
    return true;
  }
  const rpc = rawBody as JsonRpcRequest;
  const method = typeof rpc.method === 'string' ? rpc.method : '';

  if (method === 'notifications/initialized' || method.startsWith('notifications/')) {
    response.writeHead(202);
    response.end();
    return true;
  }
  if (method === 'ping') {
    sendRpcResult(response, rpc.id, {});
    return true;
  }
  if (method === 'initialize') {
    sendRpcResult(response, rpc.id, {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'knowria-mcp', version: '0.1.0' },
    });
    return true;
  }
  if (method === 'tools/list') {
    sendRpcResult(response, rpc.id, { tools: listExposedKnowriaTools(apiKey) });
    return true;
  }
  if (method === 'tools/call') {
    const params = rpc.params && typeof rpc.params === 'object' ? rpc.params : {};
    const toolName = typeof params.name === 'string' ? params.name : '';
    const args = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
      ? (params.arguments as Record<string, unknown>)
      : {};
    if (!toolName) {
      sendRpcError(response, rpc.id, -32602, 'Missing tool name');
      return true;
    }
    try {
      const result = await callKnowriaMcpTool(apiKey, toolName, args);
      sendRpcResult(response, rpc.id, result);
    } catch (error) {
      sendRpcResult(response, rpc.id, {
        isError: true,
        content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
      });
    }
    return true;
  }

  sendRpcError(response, rpc.id, -32601, `Method not found: ${method}`);
  return true;
}
