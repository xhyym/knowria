import type { IncomingMessage, ServerResponse } from 'node:http';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { answerSharedKnowledgeQuestion, readSharedKnowledgeBase, SharedKnowledgeRateLimitError } from '../application/knowledge-base-sharing-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { HttpInputError, objectBody, readBody, sendJson, stringValue } from '../http.ts';

/** 只开放分享令牌所授权的知识库名称和只读问答，不建立工作区会话。 */
export async function handleSharedKnowledgeRoute(
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
): Promise<boolean> {
  const shareMatch = /^\/api\/shared\/knowledge-bases\/([A-Za-z0-9_-]{1,128})(\/query)?$/u.exec(pathname);
  if (!shareMatch) return false;
  response.setHeader('Cache-Control', 'no-store');
  const token = shareMatch[1]!;
  const isQuestionRoute = shareMatch[2] === '/query';
  if (!isQuestionRoute && request.method === 'GET') {
    const knowledgeBase = await readSharedKnowledgeBase(token);
    if (!knowledgeBase) sendJson(response, 404, { error: '分享链接无效、已撤销或已过期' });
    else sendJson(response, 200, knowledgeBase);
    return true;
  }
  if (isQuestionRoute && request.method === 'POST') {
    const body = objectBody(await readBody(request, 32 * 1024));
    const question = stringValue(body.question).trim();
    if (!question) throw new HttpInputError('问题不能为空', 400);
    const controller = new AbortController();
    const abortQuestion = (): void => controller.abort();
    const abortOnResponseClose = (): void => {
      if (!response.writableEnded) controller.abort();
    };
    request.once('aborted', abortQuestion);
    response.once('close', abortOnResponseClose);
    try {
      const answer = await answerSharedKnowledgeQuestion(token, question, controller.signal);
      if (!answer) sendJson(response, 404, { error: '分享链接无效、已撤销或已过期' });
      else sendJson(response, 200, answer);
    } catch (error) {
      if (controller.signal.aborted || request.aborted || response.destroyed) return true;
      if (error instanceof SharedKnowledgeRateLimitError) {
        sendJson(response, 429, { error: error.message });
        return true;
      }
      if (error instanceof Error && /^(问题不能为空|问题不能)/u.test(error.message)) {
        sendJson(response, 400, { error: error.message });
        return true;
      }
      console.error('只读知识库分享问答失败，未写入会话或知识库数据。', error);
      sendJson(response, 502, { error: '知识库暂时无法回答，请稍后再试' });
    } finally {
      request.off('aborted', abortQuestion);
      response.off('close', abortOnResponseClose);
    }
    return true;
  }
  sendJson(response, 405, { error: isQuestionRoute ? '分享问答只支持 POST' : '分享信息只支持 GET' });
  return true;
}
