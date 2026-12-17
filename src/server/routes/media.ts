import type { IncomingMessage, ServerResponse } from 'node:http';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { isSupportedDocumentMimeType, MAX_AUDIO_TRANSCRIPTION_BYTES } from '../../shared/document-types.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { transcribeUserAudio } from '../application/audio-transcription-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { MAX_AUDIO_SPEECH_TEXT_CHARACTERS, synthesizeUserSpeech } from '../application/audio-speech-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { RequestContext } from '../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { authorizeWorkspaceAction } from '../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { HttpInputError, objectBody, readBinaryBody, readBody, sendJson, stringValue } from '../http.ts';

/** 分发录音转写与回答语音合成请求，生成的媒体不会写入文件存储。 */
export async function handleMediaRoute(request: IncomingMessage, response: ServerResponse, pathname: string, context: RequestContext): Promise<boolean> {
  if (request.method !== 'POST') return false;

  if (pathname === '/api/audio/speech') {
    authorizeWorkspaceAction(context, 'read');
    const body = objectBody(await readBody(request, 32 * 1024));
    const text = stringValue(body.text).trim();
    if (!text) throw new HttpInputError('语音朗读文本不能为空', 400);
    if (text.length > MAX_AUDIO_SPEECH_TEXT_CHARACTERS) {
      throw new HttpInputError(`语音朗读文本不能超过 ${MAX_AUDIO_SPEECH_TEXT_CHARACTERS} 个字符`, 400);
    }

    const controller = new AbortController();
    request.once('aborted', () => controller.abort(new Error('用户已中止语音合成')));
    response.once('close', () => {
      if (!response.writableFinished) controller.abort(new Error('语音合成连接已关闭'));
    });
    const audio = await synthesizeUserSpeech(text, { signal: controller.signal });
    response.writeHead(200, {
      'Content-Type': audio.mimeType,
      'Content-Length': audio.bytes.byteLength,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(Buffer.from(audio.bytes));
    return true;
  }

  if (pathname !== '/api/audio/transcriptions') return false;
  authorizeWorkspaceAction(context, 'write');

  const contentType = (request.headers['content-type'] ?? '').split(';', 1)[0]?.trim().toLowerCase() ?? '';
  const encodedFileName = request.headers['x-file-name'];
  if (typeof encodedFileName !== 'string' || !encodedFileName.trim()) throw new HttpInputError('录音请求缺少 X-File-Name 请求头', 400);
  let fileName: string;
  try {
    fileName = decodeURIComponent(encodedFileName).replaceAll('\\', '/').split('/').at(-1)?.trim() ?? '';
  } catch (error) {
    throw new HttpInputError('录音文件名编码无效', 400, { cause: error });
  }
  if (!fileName || fileName.length > 200 || /[\u0000-\u001f\u007f]/u.test(fileName)) throw new HttpInputError('录音文件名无效或超过 200 个字符', 400);
  if (!contentType.startsWith('audio/') || !isSupportedDocumentMimeType(fileName, contentType)) {
    throw new HttpInputError(`不支持此录音格式：${fileName}（${contentType || '未提供'}）`, 400);
  }
  const contentLength = request.headers['content-length'];
  if (contentLength !== undefined) {
    const size = Number(contentLength);
    if (!Number.isSafeInteger(size) || size < 0) throw new HttpInputError('Content-Length 请求头无效', 400);
    if (size > MAX_AUDIO_TRANSCRIPTION_BYTES) throw new HttpInputError('录音文件超过 24 MB 限制', 413);
  }

  const bytes = await readBinaryBody(request, MAX_AUDIO_TRANSCRIPTION_BYTES);
  const controller = new AbortController();
  request.once('aborted', () => controller.abort(new Error('用户已中止语音转写')));
  response.once('close', () => {
    if (!response.writableFinished) controller.abort(new Error('语音转写连接已关闭'));
  });
  const text = await transcribeUserAudio({ bytes, mimeType: contentType, fileName, signal: controller.signal });
  sendJson(response, 200, { text });
  return true;
}
