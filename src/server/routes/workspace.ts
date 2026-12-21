import type { IncomingMessage, ServerResponse } from 'node:http';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { IngestNoteRequest } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { listConversationPage, listConversations, readConversation, removeConversation } from '../application/conversation-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { createNoteFromInput, listWorkspaceNotePage, listWorkspaceNotes, readWorkspaceNote, removeNote, updateNoteFromInput } from '../application/note-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { streamNoteAiAssist, type NoteAiAction } from '../application/note-ai-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { enqueueNoteImport } from '../application/task-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { HttpInputError, objectBody, optionalString, readBody, sendJson, stringValue } from '../http.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { assertKnowledgeBaseAccess, authorizeWorkspaceAction } from '../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { workspaceRepository } from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { createTeamWorkspace, listAvailableWorkspaces, listCurrentWorkspaceMembers, removeWorkspaceMember, setWorkspaceMemberRole } from '../application/workspace-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { acceptWorkspaceInvitation, createWorkspaceInvitation, listWorkspaceInvitations, revokeWorkspaceInvitation } from '../application/workspace-invitation-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { WorkspaceRole } from '../repositories/workspace-repository.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { RequestContext } from '../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { RequestIdentity } from '../application/access-control-service.ts';

function decodePathSegment(value: string | undefined, label: string): string {
  if (!value) throw new HttpInputError(`${label}不能为空`, 400);
  try {
    const decoded = decodeURIComponent(value);
    if (!decoded || decoded.length > 200 || /[\u0000-\u001f\u007f]/u.test(decoded)) throw new Error('路径参数超出允许范围');
    return decoded;
  } catch (error) {
    throw new HttpInputError(`${label}编码无效`, 400, { cause: error });
  }
}

/** 工作区列表只依赖已认证身份，便于用户在首次选择工作区前建立请求上下文。 */
export async function handleWorkspaceList(request: IncomingMessage, response: ServerResponse, pathname: string, identity: RequestIdentity): Promise<boolean> {
  if (request.method !== 'GET' || pathname !== '/api/workspaces') return false;
  sendJson(response, 200, await listAvailableWorkspaces(identity));
  return true;
}

/** 在无需预先加入工作区的认证请求中接受邀请。 */
export async function handleWorkspaceInvitationAcceptance(request: IncomingMessage, response: ServerResponse, pathname: string, identity: RequestIdentity): Promise<boolean> {
  if (request.method !== 'POST' || pathname !== '/api/workspace-invitations/accept') return false;
  const body = objectBody(await readBody(request));
  sendJson(response, 200, await acceptWorkspaceInvitation(body.token, identity));
  return true;
}

/** 分发工作区、成员、会话和笔记接口。 */
export async function handleWorkspaceRoute(request: IncomingMessage, response: ServerResponse, pathname: string, context: RequestContext): Promise<boolean> {
  if (request.method === 'POST' && pathname === '/api/workspaces') { sendJson(response, 201, await createTeamWorkspace(await readBody(request), context)); return true; }
  const membersMatch = /^\/api\/workspaces\/([^/]+)\/members$/u.exec(pathname);
  if (membersMatch && request.method === 'GET') {
    sendJson(response, 200, await listCurrentWorkspaceMembers(decodePathSegment(membersMatch[1], '工作区标识'), context));
    return true;
  }
  const memberMatch = /^\/api\/workspaces\/([^/]+)\/members\/([^/]+)$/u.exec(pathname);
  if (memberMatch && request.method === 'PUT') {
    const body = objectBody(await readBody(request));
    const role = stringValue(body.role) as WorkspaceRole;
    sendJson(response, 200, await setWorkspaceMemberRole(decodePathSegment(memberMatch[1], '工作区标识'), decodePathSegment(memberMatch[2], '成员标识'), role, context));
    return true;
  }
  if (memberMatch && request.method === 'DELETE') {
    const removed = await removeWorkspaceMember(decodePathSegment(memberMatch[1], '工作区标识'), decodePathSegment(memberMatch[2], '成员标识'), context);
    sendJson(response, removed ? 200 : 404, { removed });
    return true;
  }
  const invitationsMatch = /^\/api\/workspaces\/([^/]+)\/invitations$/u.exec(pathname);
  if (invitationsMatch && request.method === 'GET') {
    sendJson(response, 200, await listWorkspaceInvitations(decodePathSegment(invitationsMatch[1], '工作区标识'), context));
    return true;
  }
  if (invitationsMatch && request.method === 'POST') {
    const body = objectBody(await readBody(request));
    const role = stringValue(body.role) as WorkspaceRole;
    if (!['owner', 'admin', 'member', 'viewer'].includes(role)) throw new HttpInputError('邀请角色无效', 400);
    if (body.expiresInDays !== undefined && (typeof body.expiresInDays !== 'number' || !Number.isInteger(body.expiresInDays))) {
      throw new HttpInputError('邀请有效期必须是整数天数', 400);
    }
    const expiresInDays = body.expiresInDays as number | undefined;
    if (expiresInDays !== undefined && (expiresInDays < 1 || expiresInDays > 30)) throw new HttpInputError('邀请有效期必须是 1 到 30 天', 400);
    sendJson(response, 201, await createWorkspaceInvitation({ workspaceId: decodePathSegment(invitationsMatch[1], '工作区标识'), role, ...(expiresInDays === undefined ? {} : { expiresInDays }) }, context));
    return true;
  }
  const invitationMatch = /^\/api\/workspaces\/([^/]+)\/invitations\/([^/]+)$/u.exec(pathname);
  if (invitationMatch && request.method === 'DELETE') {
    const revoked = await revokeWorkspaceInvitation(decodePathSegment(invitationMatch[1], '工作区标识'), decodePathSegment(invitationMatch[2], '邀请标识'), context);
    sendJson(response, revoked ? 200 : 404, { revoked });
    return true;
  }
  if (request.method === 'GET' && pathname === '/api/threads') { sendJson(response, 200, await listConversations(context)); return true; }
  if (request.method === 'GET' && pathname === '/api/threads/page') {
    authorizeWorkspaceAction(context, 'read');
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
    const readInteger = (key: string, fallback: number, minimum: number, maximum: number): number => {
      const value = url.searchParams.get(key);
      if (value === null) return fallback;
      if (!/^(0|[1-9]\d*)$/u.test(value)) throw new HttpInputError(`${key} 必须是非负整数`, 400);
      const parsed = Number(value);
      if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) throw new HttpInputError(`${key} 超出允许范围`, 400);
      return parsed;
    };
    const query = url.searchParams.get('q') ?? '';
    if (query.length > 200 || /[\u0000-\u001f\u007f]/u.test(query)) throw new HttpInputError('会话搜索词无效或超过 200 个字符', 400);
    sendJson(response, 200, await listConversationPage(context, {
      offset: readInteger('offset', 0, 0, Number.MAX_SAFE_INTEGER),
      limit: readInteger('limit', 30, 1, 100),
      query,
    }));
    return true;
  }
  const threadMatch = /^\/api\/threads\/([^/]+)$/u.exec(pathname);
  if (threadMatch && request.method === 'GET') {
    const thread = await readConversation(threadMatch[1]!, context);
    if (!thread) sendJson(response, 404, { error: '会话不存在' });
    else sendJson(response, 200, thread);
    return true;
  }
  if (threadMatch && request.method === 'DELETE') {
    authorizeWorkspaceAction(context, 'write');
    sendJson(response, await removeConversation(threadMatch[1]!, context) ? 200 : 404, { ok: true });
    return true;
  }
  if (request.method === 'GET' && pathname === '/api/notes') { sendJson(response, 200, await listWorkspaceNotes(context)); return true; }
  if (request.method === 'GET' && pathname === '/api/notes/page') {
    authorizeWorkspaceAction(context, 'read');
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
    const readInteger = (key: string, fallback: number, minimum: number, maximum: number): number => {
      const value = url.searchParams.get(key);
      if (value === null) return fallback;
      if (!/^(0|[1-9]\d*)$/u.test(value)) throw new HttpInputError(`${key} 必须是非负整数`, 400);
      const parsed = Number(value);
      if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) throw new HttpInputError(`${key} 超出允许范围`, 400);
      return parsed;
    };
    const query = url.searchParams.get('q') ?? '';
    if (query.length > 200 || /[\u0000-\u001f\u007f]/u.test(query)) throw new HttpInputError('笔记搜索词无效或超过 200 个字符', 400);
    sendJson(response, 200, await listWorkspaceNotePage(context, {
      offset: readInteger('offset', 0, 0, Number.MAX_SAFE_INTEGER),
      limit: readInteger('limit', 25, 1, 100),
      query,
    }));
    return true;
  }
  if (request.method === 'POST' && pathname === '/api/notes/ai-assist') {
    const body = objectBody(await readBody(request));
    const allowedActions = new Set<NoteAiAction>(['polish', 'expand', 'summarize', 'bullets', 'continue', 'outline', 'translate', 'custom']);
    const rawAction = stringValue(body.action, 'custom') as NoteAiAction;
    const action: NoteAiAction = allowedActions.has(rawAction) ? rawAction : 'custom';
    const abortController = new AbortController();
    request.on('close', () => abortController.abort());
    request.socket?.setNoDelay(true);
    response.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    try {
      const result = await streamNoteAiAssist(
        {
          action,
          noteTitle: stringValue(body.noteTitle, '未命名笔记'),
          noteContent: stringValue(body.noteContent),
          selectedText: optionalString(body.selectedText),
          customPrompt: optionalString(body.customPrompt),
          knowledgeBaseId: optionalString(body.knowledgeBaseId),
        },
        context,
        {
          signal: abortController.signal,
          onSources: (sources) => {
            if (!response.writableEnded) {
              response.write(`data: ${JSON.stringify({ type: 'sources', sources })}\n\n`);
            }
          },
          onDelta: (text) => {
            if (!response.writableEnded) {
              response.write(`data: ${JSON.stringify({ type: 'delta', text })}\n\n`);
            }
          },
        },
      );
      if (!response.writableEnded) {
        response.write(`data: ${JSON.stringify({ type: 'done', content: result.content, sources: result.sources })}\n\n`);
      }
    } catch (error) {
      if (!abortController.signal.aborted && !response.writableEnded) {
        const message = error instanceof Error ? error.message : 'AI 写作助手调用失败';
        response.write(`data: ${JSON.stringify({ type: 'error', message })}\n\n`);
      }
    }
    response.end();
    return true;
  }
  if (request.method === 'POST' && pathname === '/api/notes') {
    const body = objectBody(await readBody(request));
    authorizeWorkspaceAction(context, 'write');
    const note = await createNoteFromInput({ title: stringValue(body.title, '未命名笔记'), content: stringValue(body.content), sourceThreadId: optionalString(body.sourceThreadId) }, context);
    sendJson(response, 201, note);
    return true;
  }
  const noteIngestMatch = /^\/api\/notes\/([^/]+)\/ingest$/u.exec(pathname);
  if (noteIngestMatch && request.method === 'POST') {
    const body = objectBody(await readBody(request)) as unknown as IngestNoteRequest;
    await assertKnowledgeBaseAccess(context, body.knowledgeBaseId, 'write');
    sendJson(response, 202, await enqueueNoteImport(noteIngestMatch[1]!, body.knowledgeBaseId, context));
    return true;
  }
  const noteMatch = /^\/api\/notes\/([^/]+)$/u.exec(pathname);
  if (noteMatch && request.method === 'GET') {
    authorizeWorkspaceAction(context, 'read');
    const note = await readWorkspaceNote(decodePathSegment(noteMatch[1], '笔记标识'), context);
    if (!note) sendJson(response, 404, { error: '笔记不存在' });
    else sendJson(response, 200, note);
    return true;
  }
  if (noteMatch && request.method === 'PATCH') {
    const body = objectBody(await readBody(request));
    authorizeWorkspaceAction(context, 'write');
    const note = await updateNoteFromInput(noteMatch[1]!, { title: optionalString(body.title), content: optionalString(body.content) }, context);
    if (!note) sendJson(response, 404, { error: '笔记不存在' });
    else sendJson(response, 200, note);
    return true;
  }
  if (noteMatch && request.method === 'DELETE') {
    authorizeWorkspaceAction(context, 'write');
    sendJson(response, await removeNote(noteMatch[1]!, context) ? 200 : 404, { ok: true });
    return true;
  }
  return false;
}
