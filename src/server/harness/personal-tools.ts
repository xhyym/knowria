// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { registerHarnessTool, type HarnessToolRegistration } from './tools.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import {
  listAuthorizedLocalDirectories,
  listFilesInAuthorizedDirectory,
  readFileInAuthorizedDirectory,
  writeFileInAuthorizedDirectory,
} from '../application/local-directory-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { assertPublicHttpUrl } from '../plugins/shared-media.ts';

const MAX_FETCH_BYTES = 1.5 * 1024 * 1024;
const MAX_EXTRACTED_TEXT_CHARS = 16_000;
const MAX_REDIRECT_HOPS = 5;

function htmlToReadableText(html: string): { title: string; text: string } {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/iu.exec(html);
  const title = (titleMatch?.[1] ?? '').replace(/<[^>]+>/gu, '').replace(/\s+/gu, ' ').trim();
  const stripped = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/giu, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/giu, ' ')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/giu, ' ')
    .replace(/<\/?(?:p|div|section|article|header|footer|li|tr|h[1-6]|br|hr)\b[^>]*>/giu, '\n')
    .replace(/<[^>]+>/gu, ' ')
    .replace(/&nbsp;/giu, ' ')
    .replace(/&amp;/giu, '&')
    .replace(/&lt;/giu, '<')
    .replace(/&gt;/giu, '>')
    .replace(/&quot;/giu, '"')
    .replace(/&#39;/giu, "'")
    .replace(/[ \t]+/gu, ' ')
    .replace(/\n[ \t]+/gu, '\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();
  return { title, text: stripped };
}

/** 受控网页抓取：逐跳校验公网地址，阻断内网/本机 SSRF，返回提纯后的正文。 */
export async function fetchControlledWebPage(
  rawUrl: string,
  signal?: AbortSignal,
): Promise<{ finalUrl: string; title: string; contentType: string; text: string; truncated: boolean }> {
  let currentUrl = rawUrl.trim();
  if (!currentUrl || currentUrl.length > 2048) throw new Error('网页地址无效或过长');

  let response: Response | undefined;
  const timeoutSignal = AbortSignal.timeout(12_000);
  const effectiveSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
    try {
      await assertPublicHttpUrl(currentUrl);
    } catch (error) {
      throw new Error('网页链接指向本机或私有网络地址，已拦截', { cause: error });
    }
    response = await fetch(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': 'Knowria/1.0 (Local Personal Workbench)',
        Accept: 'text/html, text/plain, text/markdown, application/json;q=0.9, */*;q=0.1',
      },
      signal: effectiveSignal,
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) break;
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }
    break;
  }

  if (!response) throw new Error('网页请求未返回响应');
  if (!response.ok) throw new Error(`网页请求失败（HTTP ${response.status}）`);

  const contentType = (response.headers.get('content-type') ?? 'text/plain').split(';', 1)[0]?.trim().toLowerCase() ?? 'text/plain';
  if (!contentType.startsWith('text/') && contentType !== 'application/json' && contentType !== 'application/xml' && contentType !== 'application/rss+xml' && contentType !== 'application/atom+xml') {
    throw new Error(`不支持直接抓取该内容类型：${contentType}`);
  }

  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  if (reader) {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_FETCH_BYTES) {
        chunks.push(value.subarray(0, Math.max(0, value.byteLength - (totalBytes - MAX_FETCH_BYTES))));
        await reader.cancel().catch(() => undefined);
        break;
      }
      chunks.push(value);
    }
  }
  const rawText = Buffer.concat(chunks).toString('utf8');
  let title = '';
  let extracted = rawText;
  if (contentType === 'text/html' || contentType === 'application/xhtml+xml') {
    const parsed = htmlToReadableText(rawText);
    title = parsed.title;
    extracted = parsed.text;
  }
  const truncated = extracted.length > MAX_EXTRACTED_TEXT_CHARS;
  return {
    finalUrl: currentUrl,
    title,
    contentType,
    text: truncated ? extracted.slice(0, MAX_EXTRACTED_TEXT_CHARS) : extracted,
    truncated,
  };
}

const localDirListTool: HarnessToolRegistration = {
  definition: {
    name: 'local_dir_list',
    description: '列出用户已显式授权给 Knowria 的本地目录清单，或查看其中某个授权目录里的文件列表。仅能访问用户明确授权的目录。',
    parameters: {
      type: 'object',
      properties: {
        directoryId: { type: 'string', description: '授权目录 ID（省略时返回所有已授权目录）' },
        subPath: { type: 'string', description: '目录内相对子路径（可选）' },
      },
      additionalProperties: false,
    },
  },
  permission: 'read',
  scope: 'workspace',
  confirmation: 'none',
  async execute(input, context) {
    const directoryId = typeof input.directoryId === 'string' ? input.directoryId.trim() : '';
    if (!directoryId) {
      const dirs = (await listAuthorizedLocalDirectories(context.workspaceId)).filter(item => item.enabled);
      return {
        content: JSON.stringify({
          directories: dirs.map(d => ({ id: d.id, label: d.label, folderPath: d.folderPath, accessMode: d.accessMode })),
        }),
        summary: dirs.length > 0 ? `找到 ${dirs.length} 个已授权本地目录` : '尚未授权本地目录',
      };
    }
    const subPath = typeof input.subPath === 'string' ? input.subPath : '';
    const result = await listFilesInAuthorizedDirectory(context.workspaceId, directoryId, subPath);
    return {
      content: JSON.stringify({
        directory: { id: result.directory.id, label: result.directory.label, accessMode: result.directory.accessMode },
        subPath: result.subPath,
        entries: result.entries,
      }),
      summary: `列出「${result.directory.label}${result.subPath ? `/${result.subPath}` : ''}」共 ${result.entries.length} 项`,
    };
  },
};

const localDirReadTool: HarnessToolRegistration = {
  definition: {
    name: 'local_dir_read',
    description: '读取用户已授权本地目录中的文本、Markdown、代码、JSON 或 CSV 文件内容（上限 64 KB）。',
    parameters: {
      type: 'object',
      properties: {
        directoryId: { type: 'string', description: '授权目录 ID（可先通过 local_dir_list 获取）' },
        relativePath: { type: 'string', description: '相对文件路径，如 notes/summary.md' },
      },
      required: ['directoryId', 'relativePath'],
      additionalProperties: false,
    },
  },
  permission: 'read',
  scope: 'workspace',
  confirmation: 'none',
  async execute(input, context) {
    const directoryId = typeof input.directoryId === 'string' ? input.directoryId.trim() : '';
    const relativePath = typeof input.relativePath === 'string' ? input.relativePath : '';
    const result = await readFileInAuthorizedDirectory(context.workspaceId, directoryId, relativePath);
    return {
      content: JSON.stringify({
        directory: result.directory.label,
        relativePath: result.relativePath,
        sizeBytes: result.sizeBytes,
        truncated: result.truncated,
        content: result.content,
      }),
      summary: `已读取本地文件「${result.relativePath}」`,
    };
  },
};

const localDirWriteTool: HarnessToolRegistration = {
  definition: {
    name: 'local_dir_write',
    description: '将文本、Markdown 或代码内容写入用户已授予「读写」权限的本地目录中。所有本地写入均会先弹出确认卡片由用户批准后执行。',
    parameters: {
      type: 'object',
      properties: {
        directoryId: { type: 'string', description: '具备读写权限的授权目录 ID' },
        relativePath: { type: 'string', description: '相对文件路径，如 reports/2026-weekly.md' },
        content: { type: 'string', description: '要写入的完整文本内容' },
      },
      required: ['directoryId', 'relativePath', 'content'],
      additionalProperties: false,
    },
  },
  permission: 'write',
  scope: 'workspace',
  confirmation: 'required',
  maxArgumentChars: 64_000,
  previewConfirmation(input) {
    const relPath = typeof input.relativePath === 'string' ? input.relativePath : '（未指定路径）';
    const content = typeof input.content === 'string' ? input.content : '';
    const bytes = Buffer.byteLength(content, 'utf8');
    const preview = content.slice(0, 600);
    return `写入本地授权目录文件\n相对路径：${relPath}\n大小：${bytes} 字节\n内容预览：\n${preview}${content.length > 600 ? '\n…（已截断）' : ''}`;
  },
  async execute(input, context) {
    const directoryId = typeof input.directoryId === 'string' ? input.directoryId.trim() : '';
    const relativePath = typeof input.relativePath === 'string' ? input.relativePath : '';
    const content = typeof input.content === 'string' ? input.content : '';
    const result = await writeFileInAuthorizedDirectory(context.workspaceId, directoryId, relativePath, content);
    return {
      content: JSON.stringify({
        directory: result.directory.label,
        relativePath: result.relativePath,
        sizeBytes: result.sizeBytes,
      }),
      summary: `已写入本地文件「${result.directory.label}/${result.relativePath}」`,
    };
  },
};

const webFetchPageTool: HarnessToolRegistration = {
  definition: {
    name: 'web_fetch_page',
    description: '抓取指定公开网页（HTTP/HTTPS）并提取正文文本。适合阅读公开文档、博客、公告或 RSS 页面。严禁访问内网或本机地址。',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: '公开网页 URL（http:// 或 https://）' },
      },
      required: ['url'],
      additionalProperties: false,
    },
  },
  permission: 'read',
  scope: 'workspace',
  confirmation: 'none',
  async execute(input, context) {
    const url = typeof input.url === 'string' ? input.url.trim() : '';
    const result = await fetchControlledWebPage(url, context.signal);
    return {
      content: JSON.stringify({
        url: result.finalUrl,
        title: result.title || undefined,
        truncated: result.truncated,
        text: result.text,
      }),
      summary: `已读取网页「${result.title || result.finalUrl.slice(0, 48)}」`,
    };
  },
};

let personalToolsRegistered = false;

/** 注册个人代理内置手脚工具（受控本地目录 + 受控网页读取）。 */
export function registerPersonalHarnessTools(): void {
  if (personalToolsRegistered) return;
  personalToolsRegistered = true;
  registerHarnessTool(localDirListTool);
  registerHarnessTool(localDirReadTool);
  registerHarnessTool(localDirWriteTool);
  registerHarnessTool(webFetchPageTool);
}
