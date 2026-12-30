import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { isPrivateAddress } from '../network/private-address.ts';

export interface ResolvedImageAsset {
  bytes: Uint8Array;
  width: number;
  height: number;
  format: 'png' | 'jpeg';
  title?: string;
  sourceUrl?: string;
  creator?: string;
  license?: string;
}

export async function assertPublicHttpUrl(rawUrl: string): Promise<void> {
  const u = new URL(rawUrl);
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('图片链接仅支持 HTTP/HTTPS');
  const host = u.hostname.replace(/^\[|\]$/gu, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) throw new Error('不允许下载本地地址');
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  if (addrs.length === 0 || addrs.some(a => isPrivateAddress(a.address))) throw new Error('图片链接指向私有网络，已拦截');
}

function sniffImageMeta(bytes: Uint8Array): { width: number; height: number; format: 'png' | 'jpeg' } | null {
  if (bytes.length < 24) return null;
  // PNG: 89 50 4E 47, IHDR at offset 16
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const width = ((bytes[16]! << 24) | (bytes[17]! << 16) | (bytes[18]! << 8) | bytes[19]!) >>> 0;
    const height = ((bytes[20]! << 24) | (bytes[21]! << 16) | (bytes[22]! << 8) | bytes[23]!) >>> 0;
    if (width > 0 && height > 0) return { width, height, format: 'png' };
    return null;
  }
  // JPEG: FF D8, find SOF0/2 marker
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let off = 2;
    while (off + 9 < bytes.length) {
      if (bytes[off] !== 0xff) { off++; continue; }
      const marker = bytes[off + 1]!;
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        const height = (bytes[off + 5]! << 8) | bytes[off + 6]!;
        const width = (bytes[off + 7]! << 8) | bytes[off + 8]!;
        if (width > 0 && height > 0) return { width, height, format: 'jpeg' };
      }
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        off += 2;
      } else {
        const segLen = (bytes[off + 2]! << 8) | bytes[off + 3]!;
        if (segLen < 2) break;
        off += 2 + segLen;
      }
    }
  }
  return null;
}

async function convertToPngOrJpegIfNeeded(bytes: Uint8Array): Promise<{ bytes: Uint8Array; width: number; height: number; format: 'png' | 'jpeg' }> {
  const direct = sniffImageMeta(bytes);
  if (direct) return { bytes, ...direct };
  // WebP / GIF / SVG 等用 @napi-rs/canvas 转码为 PNG（pptxgenjs 与 docx 直接嵌 PNG/JPEG 兼容性最好）
  const { createCanvas, loadImage } = await import('@napi-rs/canvas');
  const img = await loadImage(Buffer.from(bytes));
  const width = img.width || 800;
  const height = img.height || 600;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  return { bytes: canvas.toBuffer('image/png'), width, height, format: 'png' };
}

export async function fetchImageBytesSafe(url: string, timeoutMs = 12_000): Promise<Uint8Array> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let currentUrl = url;
    let res: Response | null = null;
    for (let hop = 0; hop <= 4; hop += 1) {
      await assertPublicHttpUrl(currentUrl);
      res = await fetch(currentUrl, {
        signal: controller.signal,
        redirect: 'manual',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        },
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location || hop === 4) throw new Error('图片重定向次数过多或地址无效');
        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }
      break;
    }
    if (!res || !res.ok) throw new Error(`下载图片失败（HTTP ${res?.status ?? 0}）`);
    const contentLength = Number(res.headers.get('content-length') || 0);
    if (contentLength > 15 * 1024 * 1024) throw new Error('图片文件过大（超过 15MB）');
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > 15 * 1024 * 1024) throw new Error('图片文件过大（超过 15MB）');
    return buf;
  } finally {
    clearTimeout(timer);
  }
}

export async function resolveImageFromSource(input: { imageUrl?: string; fileId?: string }, context: import('../application/access-control-service.ts').RequestContext): Promise<ResolvedImageAsset> {
  if (input.fileId) {
    const { requireOwnedPluginFile, readPluginFileBytes } = await import('../application/plugin-file-service.ts');
    const rec = await requireOwnedPluginFile(context, input.fileId);
    const raw = await readPluginFileBytes(rec);
    const converted = await convertToPngOrJpegIfNeeded(raw);
    return { ...converted, title: rec.fileName };
  }
  if (input.imageUrl) {
    const raw = await fetchImageBytesSafe(input.imageUrl);
    const converted = await convertToPngOrJpegIfNeeded(raw);
    return { ...converted, sourceUrl: input.imageUrl };
  }
  throw new Error('图片必须提供 imageUrl 或 fileId');
}
