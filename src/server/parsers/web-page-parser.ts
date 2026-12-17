import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { Agent, buildConnector, fetch as undiciFetch, type RequestInit as UndiciRequestInit, type Response as UndiciResponse } from 'undici';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ContentParser, ContentParserInput, ParsedContent } from './types.ts';

function isPrivateIpv4(address: string): boolean {
  const octets = address.split('.').map(Number);
  if (octets.length !== 4 || octets.some(value => !Number.isInteger(value) || value < 0 || value > 255)) return true;
  const [first, second] = octets as [number, number, number, number];
  const third = octets[2] ?? -1;
  return first === 0 || first === 10 || first === 127 || (first === 100 && second >= 64 && second <= 127) || (first === 169 && second === 254) || (first === 172 && second >= 16 && second <= 31) || (first === 192 && (second === 0 || second === 2 || second === 88 && third === 99 || second === 168)) || (first === 198 && (second === 18 || second === 19 || second === 51 && third === 100)) || (first === 203 && second === 0 && third === 113) || first >= 224;
}

function isPrivateAddress(address: string): boolean {
  if (isIP(address) === 4) return isPrivateIpv4(address);
  const normalized = address.toLowerCase().split('%')[0] ?? '';
  if (isIP(normalized) !== 6) return true;
  if (normalized.startsWith('::ffff:')) return isPrivateIpv4(normalized.slice(7));
  if (normalized.startsWith('2001:db8:')) return true;
  return !/^[23]/u.test(normalized);
}

async function resolvePublicHttpTarget(target: URL, signal: AbortSignal): Promise<string> {
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) throw new Error('网址仅支持不含凭据的 HTTP 或 HTTPS 地址');
  if ((target.protocol === 'http:' && target.port && target.port !== '80') || (target.protocol === 'https:' && target.port && target.port !== '443')) {
    throw new Error('网页导入只允许 HTTP 80 和 HTTPS 443 端口');
  }
  const hostname = target.hostname.replace(/^\[|\]$/gu, '').toLowerCase();
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) throw new Error('不能导入本地网络地址');
  let removeAbortListener = (): void => undefined;
  const abortPromise = new Promise<never>((_resolve, reject) => {
    const rejectOnAbort = (): void => reject(signal.reason instanceof Error ? signal.reason : new Error('网页导入请求已取消'));
    signal.addEventListener('abort', rejectOnAbort, { once: true });
    removeAbortListener = () => signal.removeEventListener('abort', rejectOnAbort);
    if (signal.aborted) rejectOnAbort();
  });
  let addresses: Array<{ address: string }>;
  try {
    addresses = isIP(hostname) ? [{ address: hostname }] : await Promise.race([lookup(hostname, { all: true, verbatim: true }), abortPromise]);
  } finally {
    removeAbortListener();
  }
  if (addresses.length === 0 || addresses.some(item => isPrivateAddress(item.address))) throw new Error('不能导入指向本地或私有网络的地址');
  return addresses[0]!.address;
}

interface PinnedFetchResponse {
  response: UndiciResponse;
  dispatcher: Agent;
}

/** 校验 DNS 结果后固定底层连接地址，同时保留 URL 主机名供 Host 和 TLS 证书校验。 */
async function fetchPinnedPublicTarget(target: URL, signal: AbortSignal): Promise<PinnedFetchResponse> {
  const address = await resolvePublicHttpTarget(target, signal);
  const family = isIP(address);
  const connector = buildConnector({
    lookup(_hostname, options, callback) {
      const resolved = { address, family };
      if (typeof options === 'object' && options.all) callback(null, [resolved]);
      else callback(null, resolved.address, resolved.family);
    },
  });
  const dispatcher = new Agent({ connect: connector, maxResponseSize: 2 * 1024 * 1024 });
  const requestOptions: UndiciRequestInit = {
    signal,
    redirect: 'manual',
    headers: { Accept: 'text/html,text/plain' },
    dispatcher,
  };
  try {
    return { response: await undiciFetch(target, requestOptions), dispatcher };
  } catch (error) {
    await dispatcher.close();
    throw new Error(`连接网页失败：${target.hostname}`, { cause: error });
  }
}

async function readLimitedBody(response: UndiciResponse, maximumBytes: number): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximumBytes) throw new Error('网页内容超过 2 MiB 限制');
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel(error).catch(() => undefined);
    throw error;
  } finally { reader.releaseLock(); }
  const combined = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { combined.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(combined);
}

function decodeEntities(value: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return value.replace(/&(#x?[0-9a-f]+|[a-z]+);/giu, (match, entity: string) => {
    if (entity.toLowerCase().startsWith('#x')) return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
    if (entity.startsWith('#')) return String.fromCodePoint(Number.parseInt(entity.slice(1), 10));
    return named[entity.toLowerCase()] ?? match;
  });
}

export class WebPageParser implements ContentParser {
  readonly id = 'web-page-html-v1';

  supports(mimeType: string): boolean {
    return mimeType === 'text/html' || mimeType === 'text/uri-list';
  }

  async parse(input: ContentParserInput): Promise<ParsedContent> {
    const result = await fetchUrlAsText(input.source, input.services.signal);
    return { parserId: this.id, ...result, mimeType: 'text/plain' };
  }
}

export async function fetchUrlAsText(url: string, signal?: AbortSignal): Promise<{ title: string; content: string }> {
  let parsed: URL;
  try { parsed = new URL(url); } catch (error) { throw new Error('网址格式无效', { cause: error }); }
  const timeoutController = new AbortController();
  const requestSignal = signal ? AbortSignal.any([signal, timeoutController.signal]) : timeoutController.signal;
  const timeout = setTimeout(() => timeoutController.abort(new Error('网页导入请求超过 12 秒')) , 12000);
  timeout.unref();
  try {
    let target = parsed;
    let response: UndiciResponse | undefined;
    for (let redirectCount = 0; redirectCount <= 5; redirectCount += 1) {
      if (requestSignal.aborted) throw requestSignal.reason instanceof Error ? requestSignal.reason : new Error('网页导入任务已取消');
      const pinned = await fetchPinnedPublicTarget(target, requestSignal);
      response = pinned.response;
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location');
        await response.body?.cancel().catch(() => undefined);
        await pinned.dispatcher.close();
        if (!location || redirectCount === 5) throw new Error('网页重定向次数超出限制或缺少目标地址');
        try { target = new URL(location, target); }
        catch (error) { throw new Error('网页重定向目标地址无效', { cause: error }); }
        continue;
      }
      try {
        if (!response.ok) throw new Error(`网页请求失败（${response.status}）`);
        const contentType = response.headers.get('content-type') ?? '';
        if (!/^(text\/html|text\/plain)(?:\s*;|$)/iu.test(contentType)) throw new Error('网页只支持 HTML 或纯文本内容');
        const html = await readLimitedBody(response, 2 * 1024 * 1024);
        const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/iu.exec(html);
        const title = decodeEntities((titleMatch?.[1] ?? '').replace(/<[^>]+>/gu, '').trim()) || target.hostname;
        const content = decodeEntities(html.replace(/<script[\s\S]*?<\/script>/giu, ' ').replace(/<style[\s\S]*?<\/style>/giu, ' ').replace(/<[^>]+>/gu, ' ')).replace(/\s+/gu, ' ').trim();
        return { title, content };
      } finally {
        await response.body?.cancel().catch(() => undefined);
        await pinned.dispatcher.close();
      }
    }
    throw new Error('网页重定向次数超出限制');
  } finally { clearTimeout(timeout); }
}
