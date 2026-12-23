/**
 * SVG 图标安全净化与规范化工具。
 * 严格按矢量白名单清理 AI 生成或用户粘贴/上传的 SVG，防止 XSS、脚本执行与外链资源泄漏，
 * 并统一 viewBox 与自适应尺寸，保证在 16px~64px 全站场景下清晰一致。
 */

const MAX_SVG_BYTES = 48 * 1024;

const ALLOWED_TAGS = new Set([
  'svg',
  'g',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'defs',
  'lineargradient',
  'radialgradient',
  'stop',
  'clippath',
  'mask',
  'title',
]);

const DANGEROUS_BLOCK_TAGS = [
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'foreignobject',
  'image',
  'audio',
  'video',
  'animate',
  'animatemotion',
  'animatetransform',
  'set',
  'handler',
  'feimage',
  'use',
];

const ALLOWED_ATTRS = new Set([
  'xmlns',
  'viewbox',
  'fill',
  'fill-opacity',
  'fill-rule',
  'clip-rule',
  'clip-path',
  'mask',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-opacity',
  'opacity',
  'd',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'width',
  'height',
  'points',
  'transform',
  'id',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientunits',
  'gradienttransform',
  'spreadmethod',
  'fx',
  'fy',
  'fr',
  'preserveaspectratio',
]);

const CANONICAL_ATTR_NAMES: Record<string, string> = {
  viewbox: 'viewBox',
  gradientunits: 'gradientUnits',
  gradienttransform: 'gradientTransform',
  spreadmethod: 'spreadMethod',
  preserveaspectratio: 'preserveAspectRatio',
};

const CANONICAL_TAG_NAMES: Record<string, string> = {
  lineargradient: 'linearGradient',
  radialgradient: 'radialGradient',
  clippath: 'clipPath',
};

function isSafeAttrValue(attrLower: string, value: string): boolean {
  const trimmed = value.trim();
  const lower = trimmed.toLowerCase();
  if (!trimmed) return false;
  // 禁止脚本伪协议、CSS expression 与任何外部 URL
  if (/(?:javascript|vbscript|data):/iu.test(lower)) return false;
  if (/expression\s*\(/iu.test(lower)) return false;
  if (/https?:\/\//iu.test(lower)) return false;
  if (/url\s*\(/iu.test(lower)) {
    // 仅允许内部锚点引用 url(#id)
    return /^url\(\s*#[-_a-zA-Z0-9]+\s*\)$/u.test(trimmed);
  }
  if (attrLower === 'viewbox') {
    return /^-?\d+(?:\.\d+)?(?:\s+|,\s*)-?\d+(?:\.\d+)?(?:\s+|,\s*)\d+(?:\.\d+)?(?:\s+|,\s*)\d+(?:\.\d+)?$/u.test(trimmed);
  }
  if (attrLower === 'id') {
    return /^[a-zA-Z_][a-zA-Z0-9_.-]{0,63}$/u.test(trimmed);
  }
  if (attrLower === 'xmlns') {
    return trimmed === 'http://www.w3.org/2000/svg';
  }
  return trimmed.length <= 2048;
}

/** 从原始文本或 Markdown 代码块中提取首个 `<svg>...</svg>` 片段。 */
export function extractSvgSnippet(raw: string): string {
  const cleaned = raw
    .replace(/^\s*```(?:svg|xml|html)?\s*/iu, '')
    .replace(/\s*```\s*$/u, '')
    .trim();
  const match = /<svg\b[\s\S]*?<\/svg>/iu.exec(cleaned);
  return match ? match[0].trim() : '';
}

/** 净化并规范化 SVG 字符串；非法或危险输入会抛出可读错误。 */
export function sanitizeIconSvg(rawInput: string): string {
  if (typeof rawInput !== 'string' || !rawInput.trim()) {
    throw new Error('SVG 内容不能为空');
  }
  if (Buffer.byteLength(rawInput, 'utf8') > MAX_SVG_BYTES) {
    throw new Error('SVG 内容过大，请控制在 48 KB 以内');
  }

  let svg = extractSvgSnippet(rawInput);
  if (!svg) {
    throw new Error('未识别到有效的 <svg>...</svg> 代码');
  }

  // 移除注释、XML 声明、DOCTYPE 及危险容器标签
  svg = svg
    .replace(/<!--[\s\S]*?-->/gu, '')
    .replace(/<\?[\s\S]*?\?>/gu, '')
    .replace(/<!DOCTYPE[\s\S]*?>/giu, '');

  for (const tag of DANGEROUS_BLOCK_TAGS) {
    const pairRe = new RegExp(`<${tag}\\b[\\s\\S]*?<\\/${tag}>`, 'giu');
    const selfRe = new RegExp(`<${tag}\\b[^>]*\\/?>`, 'giu');
    svg = svg.replace(pairRe, '').replace(selfRe, '');
  }

  // 逐标签白名单重写
  let rootViewBox = '';
  let rootWidthNum = 0;
  let rootHeightNum = 0;
  let vectorNodeCount = 0;

  const rewritten = svg.replace(/<(\/?)\s*([a-zA-Z][a-zA-Z0-9:_-]*)([^>]*)>/gu, (_full, closing: string, rawTag: string, rawAttrs: string) => {
    const tagLower = rawTag.toLowerCase();
    if (!ALLOWED_TAGS.has(tagLower)) {
      return '';
    }
    const canonicalTag = CANONICAL_TAG_NAMES[tagLower] ?? tagLower;
    if (closing === '/') {
      return `</${canonicalTag}>`;
    }

    const selfClosing = /\/\s*$/u.test(rawAttrs);
    const attrSource = selfClosing ? rawAttrs.replace(/\/\s*$/u, '') : rawAttrs;

    if (['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon'].includes(tagLower)) {
      vectorNodeCount += 1;
    }

    const keptAttrs: string[] = [];
    const attrRegex = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/gu;
    let attrMatch: RegExpExecArray | null;
    while ((attrMatch = attrRegex.exec(attrSource)) !== null) {
      const attrName = attrMatch[1]!;
      const attrLower = attrName.toLowerCase();
      const attrVal = (attrMatch[2] ?? attrMatch[3] ?? '').trim();

      if (attrLower.startsWith('on')) continue;
      if (!ALLOWED_ATTRS.has(attrLower)) continue;

      if (tagLower === 'svg') {
        if (attrLower === 'viewbox' && isSafeAttrValue('viewbox', attrVal)) {
          rootViewBox = attrVal.replace(/,/gu, ' ').replace(/\s+/gu, ' ').trim();
          continue;
        }
        if (attrLower === 'width') {
          const parsed = Number.parseFloat(attrVal);
          if (Number.isFinite(parsed) && parsed > 0) rootWidthNum = parsed;
          continue;
        }
        if (attrLower === 'height') {
          const parsed = Number.parseFloat(attrVal);
          if (Number.isFinite(parsed) && parsed > 0) rootHeightNum = parsed;
          continue;
        }
        if (attrLower === 'xmlns') continue;
      }

      if (!isSafeAttrValue(attrLower, attrVal)) continue;

      const canonicalAttr = CANONICAL_ATTR_NAMES[attrLower] ?? attrLower;
      const escapedVal = attrVal.replace(/"/gu, '&quot;');
      keptAttrs.push(`${canonicalAttr}="${escapedVal}"`);
    }

    if (tagLower === 'svg') {
      const resolvedViewBox =
        rootViewBox ||
        (rootWidthNum > 0 && rootHeightNum > 0 ? `0 0 ${rootWidthNum} ${rootHeightNum}` : '0 0 36 36');
      const hasFill = keptAttrs.some(item => item.startsWith('fill='));
      const rootAttrs = [
        'xmlns="http://www.w3.org/2000/svg"',
        `viewBox="${resolvedViewBox}"`,
        ...(hasFill ? [] : ['fill="none"']),
        ...keptAttrs,
      ];
      return `<svg ${rootAttrs.join(' ')}${selfClosing ? ' />' : '>'}`;
    }

    const attrPart = keptAttrs.length > 0 ? ` ${keptAttrs.join(' ')}` : '';
    return `<${canonicalTag}${attrPart}${selfClosing ? ' />' : '>'}`;
  });

  const finalSvg = rewritten.trim();
  if (!finalSvg.startsWith('<svg') || !finalSvg.endsWith('</svg>')) {
    throw new Error('SVG 结构不完整，无法安全渲染');
  }
  if (vectorNodeCount === 0) {
    throw new Error('SVG 中没有包含任何有效矢量图形元素（如 path / rect / circle）');
  }
  return finalSvg;
}
