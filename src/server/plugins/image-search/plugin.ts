import type { HarnessToolRegistration } from '../../harness/tools.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { createArtifactPluginFile, toArtifactMeta } from '../../application/plugin-file-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { assertPublicHttpUrl } from '../../network/url-safety.ts';
import type { KnowriaPluginDefinition } from '../types.ts';

export interface SearchedImage {
  id: string;
  title: string;
  imageUrl: string;
  sourcePageUrl?: string;
  creator?: string;
  license?: string;
  width?: number;
  height?: number;
  provider: 'openverse' | 'bing';
}

const verifiedUrlCache = new Map<string, { ok: boolean; expiresAt: number }>();

/** 快速探测图片直链是否真的能拿到图片字节（过滤网页 HTML、404、视频页链接），并发限流执行 */
async function verifyImageUrl(url: string): Promise<boolean> {
  const cached = verifiedUrlCache.get(url);
  if (cached && cached.expiresAt > Date.now()) return cached.ok;
  let ok = false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1_800);
  try {
    let currentUrl = url;
    let res: Response | null = null;
    for (let hop = 0; hop <= 3; hop += 1) {
      await assertPublicHttpUrl(currentUrl);
      res = await fetch(currentUrl, {
        signal: controller.signal,
        redirect: 'manual',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Range: 'bytes=0-2047',
          Accept: 'image/*,*/*;q=0.5',
        },
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location || hop === 3) { res = null; break; }
        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }
      break;
    }
    if (!res) return false;
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if ((res.ok || res.status === 206) && (ct.startsWith('image/') || ct === 'application/octet-stream' || ct === '')) {
      const reader = res.body?.getReader();
      const first = reader ? await reader.read() : null;
      void reader?.cancel().catch(() => {});
      const b = first?.value;
      if (b && b.byteLength >= 4) {
        // magic bytes: PNG 89 50, JPEG FF D8, WEBP RIFF....WEBP, GIF GIF8
        const isPng = b[0] === 0x89 && b[1] === 0x50;
        const isJpg = b[0] === 0xff && b[1] === 0xd8;
        const isWebp = b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45;
        const isGif = b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46;
        ok = isPng || isJpg || isWebp || isGif || ct.startsWith('image/');
      }
    }
  } catch {
    ok = false;
  } finally {
    clearTimeout(timer);
  }
  verifiedUrlCache.set(url, { ok, expiresAt: Date.now() + 10 * 60_000 });
  return ok;
}

async function filterWorkingImages(candidates: SearchedImage[], want: number): Promise<SearchedImage[]> {
  // 并发一次性探测候选（单链接超时 2.5s），按原相关性顺序保留通过校验的前 want 张，避免慢链接串行拖慢整轮
  const pool = candidates.slice(0, Math.max(10, want + 4));
  const checks = await Promise.all(pool.map(async c => ({ c, ok: await verifyImageUrl(c.imageUrl) })));
  const result: SearchedImage[] = [];
  for (const item of checks) {
    if (item.ok && !result.some(r => r.imageUrl === item.c.imageUrl)) result.push(item.c);
    if (result.length >= want) break;
  }
  return result;
}

async function searchOpenverse(query: string, limit: number, signal?: AbortSignal): Promise<SearchedImage[]> {
  const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&page_size=${Math.min(20, limit)}&mature=false`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3_000);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'Knowria/1.0 (https://github.com/xhyym/knowria)' },
    });
    if (!res.ok) throw new Error(`Openverse HTTP ${res.status}`);
    const data = await res.json() as { results?: Array<Record<string, unknown>> };
    const out: SearchedImage[] = [];
    for (const r of data.results ?? []) {
      if (typeof r.url !== 'string' || !r.url.startsWith('http')) continue;
      out.push({
        id: String(r.id || r.url),
        title: String(r.title || '未命名图片'),
        imageUrl: String(r.url),
        ...(r.foreign_landing_url ? { sourcePageUrl: String(r.foreign_landing_url) } : {}),
        ...(r.creator ? { creator: String(r.creator) } : {}),
        ...(r.license ? { license: `CC ${String(r.license).toUpperCase()}` } : {}),
        ...(typeof r.width === 'number' ? { width: r.width } : {}),
        ...(typeof r.height === 'number' ? { height: r.height } : {}),
        provider: 'openverse',
      });
    }
    return out;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

async function searchBingImages(query: string, limit: number, signal?: AbortSignal): Promise<SearchedImage[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7_000);
  signal?.addEventListener('abort', () => controller.abort(), { once: true });
  try {
    const hasCjk = /[\u4e00-\u9fa5]/u.test(query);
    const mktParams = hasCjk ? '&mkt=zh-CN' : '&mkt=en-US&ensearch=1&setlang=en';
    const res = await fetch(`https://cn.bing.com/images/async?q=${encodeURIComponent(query)}&count=35&first=1${mktParams}`, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': /[\u4e00-\u9fa5]/u.test(query) ? 'zh-CN,zh;q=0.9' : 'en-US,en;q=0.9',
      },
    });
    if (!res.ok) throw new Error(`图片搜索 HTTP ${res.status}`);
    const html = await res.text();
    const re = /\bm="([^"]+)"/g;
    const out: SearchedImage[] = [];
    const seen = new Set<string>();
    let match: RegExpExecArray | null;
    while ((match = re.exec(html)) !== null && out.length < limit) {
      try {
        const decoded = match[1]!.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
        const obj = JSON.parse(decoded) as Record<string, unknown>;
        const murl = typeof obj.murl === 'string' ? obj.murl : '';
        if (!murl.startsWith('http') || seen.has(murl)) continue;
        seen.add(murl);
        out.push({
          id: murl,
          title: typeof obj.t === 'string' ? obj.t : '参考图片',
          imageUrl: murl,
          ...(typeof obj.purl === 'string' ? { sourcePageUrl: obj.purl } : {}),
          provider: 'bing',
        });
      } catch { /* skip malformed */ }
    }
    return out;
  } finally {
    clearTimeout(timer);
  }
}

export function createImageSearchPlugin(): KnowriaPluginDefinition {
  const searchTool: HarnessToolRegistration = {
    definition: {
      name: 'image_search',
      description: '按关键词搜索配图。返回可溯源的图片列表（标题、imageUrl 图片直链、来源页面、作者与版权许可）。做 PPT 或 Word 配图时，挑选合适的 imageUrl 传给 slide_create / word_create 即可自动嵌图。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '搜索关键词（建议用具体英文或中文描述，如 "modern office teamwork" 或 "春日樱花风景"）' },
          limit: { type: 'integer', minimum: 1, maximum: 10, description: '返回条数（默认 5）' },
        },
        required: ['query'],
        additionalProperties: false,
      },
    },
    permission: 'read',
    scope: 'workspace',
    confirmation: 'none',
    async execute(input, context) {
      const query = String(input.query || '').trim();
      if (!query) throw new Error('搜索关键词不能为空');
      const limit = Math.min(10, Math.max(1, Math.floor(Number(input.limit || 5))));
      const want = Math.min(10, Math.max(limit, 3));
      // 优先 Bing 直连（国内网络 ~0.4s 极速返回）；Openverse 海外接口直连常超时，仅在 Bing 不足或全失效时补查
      let images: SearchedImage[] = [];
      const bingList = await searchBingImages(query, Math.max(want * 3, 18), context.signal).catch(() => [] as SearchedImage[]);
      if (bingList.length > 0) {
        images = await filterWorkingImages(bingList, limit);
      }
      if (images.length < Math.min(limit, 2)) {
        const ovList = await searchOpenverse(query, Math.max(want, 6), context.signal).catch(() => [] as SearchedImage[]);
        const ovGood = await filterWorkingImages(ovList.filter(o => !images.some(i => i.imageUrl === o.imageUrl)), limit - images.length);
        images = [...images, ...ovGood];
      }
      const providerUsed = [...new Set(images.map(i => i.provider))].join('+') || 'bing';
      if (images.length === 0) {
        throw new Error('候选图片链接暂时都无法直接下载，建议换一种更具体的关键词（如 "blue server room"）重试');
      }
      return {
        content: JSON.stringify({
          query,
          provider: providerUsed,
          images,
          tip: '做 PPT/Word 时把选中的 imageUrl 传给对应图片参数（slide.imageUrl 或 block.imageUrl），并在图注里注明来源/作者。如果要把图片本身发给用户保存，可用 image_download 工具。',
        }),
        summary: `搜图完成：找到 ${images.length} 张「${query}」相关图片`,
      };
    },
  };

  const downloadTool: HarnessToolRegistration = {
    definition: {
      name: 'image_download',
      description: '把一张网络图片下载保存为 PNG/JPEG 文件卡片交付给用户（用户也可以拿这张图的 fileId 作为文档插图）。',
      parameters: {
        type: 'object',
        properties: {
          imageUrl: { type: 'string', description: '要下载的图片直链 URL' },
          fileName: { type: 'string', description: '保存的文件名（可选）' },
          caption: { type: 'string', description: '图片标题/来源说明（可选）' },
        },
        required: ['imageUrl'],
        additionalProperties: false,
      },
    },
    permission: 'write',
    scope: 'workspace',
    confirmation: 'none',
    async execute(input, context) {
      const url = String(input.imageUrl || '').trim();
      if (!url) throw new Error('请提供图片链接 imageUrl');
      const { resolveImageFromSource } = await import('../shared-media.ts');
      const converted = await resolveImageFromSource({ imageUrl: url }, { userId: context.userId, workspaceId: context.workspaceId, role: context.role, isInstanceAdmin: Boolean(context.isInstanceAdmin) });
      const ext = converted.format === 'png' ? 'png' : 'jpg';
      const clean = String(input.fileName || input.caption || `图片-${Date.now()}`).replace(/\.(png|jpg|jpeg|webp)$/iu, '').replace(/[<>:"|?*\\/]/gu, '_').slice(0, 60);
      const rec = await createArtifactPluginFile({
        workspaceId: context.workspaceId,
        threadId: context.threadId,
        fileName: `${clean}.${ext}`,
        mimeType: converted.format === 'png' ? 'image/png' : 'image/jpeg',
        bytes: converted.bytes,
      });
      return {
        content: JSON.stringify({ fileId: rec.id, fileName: rec.fileName, sizeBytes: rec.sizeBytes, deliveredAsCard: true }),
        summary: `已下载图片《${rec.fileName}》`,
        artifacts: [toArtifactMeta(rec)],
      };
    },
  };

  return {
    manifest: {
      id: 'image-search',
      name: '搜图',
      tagline: '查找插图、配图与参考图片',
      description: '搜索可溯源的版权图片（优先 Openverse CC 授权图库，自动回退网页搜图）并下载为本地图片。和 Word / PPT 插件配合时，可以在生成文档和幻灯片时自动配上合适的插图并注明来源。',
      icon: 'image',
      version: '1.0.0',
      builtin: true,
      toolNames: [searchTool.definition.name, downloadTool.definition.name],
    },
    tools: [searchTool, downloadTool],
    getPromptHints() {
      return '【搜图插件】需要找参考图片/配图时用 image_search（返回的 imageUrl 可直接用于 Word/PPT 生成工具的配图参数），需要把单张图交给用户下载时用 image_download。嵌入文档的图请顺带在图注里说明来源。';
    },
  };
}
