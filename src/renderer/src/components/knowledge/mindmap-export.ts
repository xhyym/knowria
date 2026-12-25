import type {
  DocumentMindMapNode,
  DocumentMindMapRecord,
  KnowledgeBase,
  KnowledgeDocument,
  KnowledgeMindMapRecord,
  KnowledgeMindMapTopicNode,
} from '../../types/workspace';

export type MindMapExportFormat = 'png' | 'jpg';

export interface MindMapExportOptions {
  format: MindMapExportFormat;
  enableWatermark: boolean;
  watermarkText: string;
  darkMode?: boolean;
}

const BRANCH_COLORS = [
  { stroke: '#52525b', dot: '#52525b' },
  { stroke: '#2563eb', dot: '#3b82f6' },
  { stroke: '#059669', dot: '#10b981' },
  { stroke: '#d97706', dot: '#f59e0b' },
  { stroke: '#7c3aed', dot: '#8b5cf6' },
  { stroke: '#e11d48', dot: '#f43f5e' },
  { stroke: '#0284c7', dot: '#0ea5e9' },
] as const;

const FONT_STACK =
  '"HarmonyOS Sans SC", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC", sans-serif';

interface PaletteTheme {
  bg: string;
  dotGrid: string;
  cardBg: string;
  cardSubtleBg: string;
  border: string;
  borderStrong: string;
  ink: string;
  secondary: string;
  muted: string;
  badgeBg: string;
  watermarkColor: string;
  shadowColor: string;
}

function getTheme(darkMode: boolean): PaletteTheme {
  if (darkMode) {
    return {
      bg: '#09090b',
      dotGrid: '#27272a',
      cardBg: '#18181b',
      cardSubtleBg: '#1f1f23',
      border: '#27272a',
      borderStrong: '#3f3f46',
      ink: '#f4f4f5',
      secondary: '#d4d4d8',
      muted: '#a1a1aa',
      badgeBg: '#27272a',
      watermarkColor: 'rgba(244, 244, 245, 0.075)',
      shadowColor: 'rgba(0, 0, 0, 0.35)',
    };
  }
  return {
    bg: '#fafafb',
    dotGrid: '#e4e4e7',
    cardBg: '#ffffff',
    cardSubtleBg: '#f4f4f5',
    border: '#e4e4e7',
    borderStrong: '#d4d4d8',
    ink: '#18181b',
    secondary: '#3f3f46',
    muted: '#71717a',
    badgeBg: '#f4f4f5',
    watermarkColor: 'rgba(24, 24, 27, 0.065)',
    shadowColor: 'rgba(15, 23, 42, 0.06)',
  };
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const clean = text.replace(/\s+/gu, ' ').trim();
  if (!clean) return [];
  const lines: string[] = [];
  let current = '';

  for (const ch of Array.from(clean)) {
    const candidate = current + ch;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      if (lines.length >= maxLines) {
        let last = lines[maxLines - 1]!;
        while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
          last = last.slice(0, -1);
        }
        lines[maxLines - 1] = `${last}…`;
        return lines;
      }
      current = ch;
    }
  }
  if (current) {
    lines.push(current);
  }
  return lines.slice(0, maxLines);
}

function drawRoundedCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string,
  stroke: string,
  lineWidth = 1,
  shadowColor?: string,
) {
  ctx.save();
  if (shadowColor) {
    ctx.shadowColor = shadowColor;
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 2;
  }
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();

  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

function drawBezierEdge(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  lineWidth: number,
  alpha: number,
) {
  const dx = Math.max(28, (x2 - x1) * 0.48);
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.bezierCurveTo(x1 + dx, y1, x2 - dx, y2, x2, y2);
  ctx.strokeStyle = color;
  ctx.globalAlpha = alpha;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
  ctx.restore();
}

function drawBackgroundAndWatermark(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  theme: PaletteTheme,
  watermarkText: string | null,
) {
  // 1. 实色背景（确保 JPG 不会透明变黑）
  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, width, height);

  // 2. 20px 点阵背景
  ctx.fillStyle = theme.dotGrid;
  for (let x = 16; x < width; x += 20) {
    for (let y = 16; y < height; y += 20) {
      ctx.fillRect(x, y, 1.5, 1.5);
    }
  }

  // 3. 铺底斜向半透明水印（绘制在背景与节点下方或最顶层极低透明度，这里置于最顶层函数单独调用）
  void watermarkText;
}

function drawWatermarkOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  theme: PaletteTheme,
  watermarkText: string,
) {
  const text = watermarkText.trim();
  if (!text) return;

  ctx.save();
  ctx.font = `500 17px ${FONT_STACK}`;
  ctx.fillStyle = theme.watermarkColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const textWidth = Math.max(120, ctx.measureText(text).width);
  const stepX = Math.max(240, textWidth + 130);
  const stepY = 155;
  const angle = (-24 * Math.PI) / 180;

  ctx.translate(width / 2, height / 2);
  ctx.rotate(angle);

  const diag = Math.hypot(width, height);
  for (let y = -diag / 2; y <= diag / 2; y += stepY) {
    const rowOffset = Math.round(y / stepY) % 2 === 0 ? 0 : stepX / 2;
    for (let x = -diag / 2 - stepX; x <= diag / 2 + stepX; x += stepX) {
      ctx.fillText(text, x + rowOffset, y);
    }
  }
  ctx.restore();

  // 右下角精致水印角标
  ctx.save();
  ctx.font = `500 12px ${FONT_STACK}`;
  ctx.fillStyle = theme.muted;
  ctx.globalAlpha = 0.65;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.fillText(text, width - 24, height - 16);
  ctx.restore();
}

function drawExportHeader(
  ctx: CanvasRenderingContext2D,
  title: string,
  summary: string,
  meta: string,
  width: number,
  theme: PaletteTheme,
) {
  ctx.save();
  ctx.fillStyle = theme.ink;
  ctx.font = `600 17px ${FONT_STACK}`;
  ctx.textBaseline = 'top';
  ctx.fillText(title, 40, 24, width - 220);

  if (summary) {
    ctx.fillStyle = theme.muted;
    ctx.font = `400 12.5px ${FONT_STACK}`;
    const summaryLine = wrapTextLines(ctx, summary, width - 120, 1)[0] ?? '';
    ctx.fillText(summaryLine, 40, 49);
  }

  ctx.fillStyle = theme.muted;
  ctx.font = `400 11.5px ${FONT_STACK}`;
  ctx.textAlign = 'right';
  ctx.fillText(meta, width - 40, 28);

  ctx.beginPath();
  ctx.moveTo(40, 74);
  ctx.lineTo(width - 40, 74);
  ctx.strokeStyle = theme.border;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

function createExportCanvas(logicalWidth: number, logicalHeight: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  scale: number;
} {
  // 高清 2x 导出，同时自动限制超大导图尺寸防止超过浏览器 Canvas 像素上限
  const maxDim = 11000;
  const maxPixels = 56_000_000;
  let scale = 2;
  if (logicalWidth * scale > maxDim) scale = Math.min(scale, maxDim / logicalWidth);
  if (logicalHeight * scale > maxDim) scale = Math.min(scale, maxDim / logicalHeight);
  if (logicalWidth * logicalHeight * scale * scale > maxPixels) {
    scale = Math.min(scale, Math.sqrt(maxPixels / (logicalWidth * logicalHeight)));
  }
  scale = Math.max(1, Number(scale.toFixed(2)));

  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(logicalWidth * scale);
  canvas.height = Math.ceil(logicalHeight * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('浏览器不支持 Canvas 2D 渲染');
  ctx.scale(scale, scale);
  return { canvas, ctx, scale };
}

function sanitizeFileName(name: string): string {
  return (
    name
      .replace(/\.(md|markdown|docx|doc|pdf|txt|csv|json|html)$/iu, '')
      .replace(/[\\/:*?"<>|\u0000-\u001f]/gu, '_')
      .trim()
      .slice(0, 80) || 'knowria-mindmap'
  );
}

async function triggerCanvasDownload(
  canvas: HTMLCanvasElement,
  fileName: string,
  format: MindMapExportFormat,
): Promise<void> {
  const mime = format === 'jpg' ? 'image/jpeg' : 'image/png';
  const quality = format === 'jpg' ? 0.92 : undefined;

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) resolve(result);
        else reject(new Error('导出图片生成失败'));
      },
      mime,
      quality,
    );
  });

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${sanitizeFileName(fileName)}-知识导图.${format}`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 200);
}

// =========================================================================
// 导出 1：单篇文档完整深度思维导图（强制全部展开，导出整张导图）
// =========================================================================

export async function exportDocumentMindMapImage(
  mindMap: DocumentMindMapRecord,
  doc: KnowledgeDocument,
  options: MindMapExportOptions,
): Promise<void> {
  const darkMode = options.darkMode ?? false;
  const theme = getTheme(darkMode);

  // 用临时离屏 Canvas 精确测量每张卡片的文字折行与真实高度，保证导出零裁切、零重叠
  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');
  if (!mctx) throw new Error('无法初始化文本测量画布');

  const HEADER_H = 88;
  const PAD_X = 44;
  const PAD_BOTTOM = 44;
  const ROOT_W = 256;
  const COL_W = [244, 268, 272];
  const COL_GAP = [74, 68, 62];
  const LEVEL_X = [
    PAD_X + ROOT_W + COL_GAP[0]!,
    PAD_X + ROOT_W + COL_GAP[0]! + COL_W[0]! + COL_GAP[1]!,
    PAD_X + ROOT_W + COL_GAP[0]! + COL_W[0]! + COL_GAP[1]! + COL_W[1]! + COL_GAP[2]!,
  ];
  const SIBLING_GAP = 14;
  const TOP_BRANCH_GAP = 28;

  interface MeasuredNode {
    node: DocumentMindMapNode;
    depth: number;
    color: (typeof BRANCH_COLORS)[number];
    width: number;
    height: number;
    titleLines: string[];
    summaryLines: string[];
    chunkLabel: string | null;
    children: MeasuredNode[];
    subtreeHeight: number;
  }

  const measureNode = (
    node: DocumentMindMapNode,
    depth: number,
    color: (typeof BRANCH_COLORS)[number],
  ): MeasuredNode => {
    const width = COL_W[Math.min(depth, COL_W.length - 1)]!;
    const chunkLabel =
      node.chunkIndices && node.chunkIndices.length > 0
        ? node.chunkIndices.length === 1
          ? `#${node.chunkIndices[0]}`
          : `#${node.chunkIndices[0]}~${node.chunkIndices[node.chunkIndices.length - 1]}`
        : null;
    const badgeReserve = chunkLabel ? 40 : 0;
    const dotReserve = depth <= 1 ? 14 : 0;
    const titleMaxW = width - 28 - dotReserve - badgeReserve;

    mctx.font =
      depth === 0
        ? `600 13.5px ${FONT_STACK}`
        : depth === 1
          ? `500 12.5px ${FONT_STACK}`
          : `400 12px ${FONT_STACK}`;
    const titleLines = wrapTextLines(mctx, node.title, titleMaxW, 3);

    mctx.font = `400 11px ${FONT_STACK}`;
    const summaryLines = node.summary ? wrapTextLines(mctx, node.summary, width - 28, 3) : [];

    const titleH = Math.max(1, titleLines.length) * (depth === 0 ? 19 : 17.5);
    const summaryH = summaryLines.length > 0 ? 5 + summaryLines.length * 15.5 : 0;
    const height = Math.max(depth === 0 ? 50 : 38, 22 + titleH + summaryH);

    const children = (node.children ?? []).map((child) => measureNode(child, depth + 1, color));
    const childrenTotalH =
      children.length > 0
        ? children.reduce((sum, item) => sum + item.subtreeHeight, 0) +
          (children.length - 1) * SIBLING_GAP
        : 0;

    return {
      node,
      depth,
      color,
      width,
      height,
      titleLines,
      summaryLines,
      chunkLabel,
      children,
      subtreeHeight: Math.max(height, childrenTotalH),
    };
  };

  const measuredRoots = mindMap.nodes.map((node, idx) =>
    measureNode(node, 0, BRANCH_COLORS[idx % BRANCH_COLORS.length]!),
  );

  // 测量根节点
  const rootTitle = mindMap.rootTitle || doc.title;
  mctx.font = `600 14.5px ${FONT_STACK}`;
  const rootTitleLines = wrapTextLines(mctx, rootTitle, ROOT_W - 32, 3);
  const ROOT_H = Math.max(82, 46 + rootTitleLines.length * 20);

  const totalTreeHeight =
    measuredRoots.reduce((sum, item) => sum + item.subtreeHeight, 0) +
    Math.max(0, measuredRoots.length - 1) * TOP_BRANCH_GAP;

  let maxRight = PAD_X + ROOT_W + 64;
  interface PlacedNode {
    m: MeasuredNode;
    x: number;
    y: number;
    centerY: number;
  }
  interface PlacedEdge {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    color: string;
    width: number;
    alpha: number;
  }

  const placedNodes: PlacedNode[] = [];
  const placedEdges: PlacedEdge[] = [];

  const bodyTop = HEADER_H + 28;
  const contentHeight = Math.max(360, totalTreeHeight);
  const logicalHeight = bodyTop + contentHeight + PAD_BOTTOM;
  const rootCenterY = bodyTop + contentHeight / 2;
  const rootY = rootCenterY - ROOT_H / 2;

  const place = (m: MeasuredNode, topY: number, parentAnchor: { x: number; y: number }) => {
    const x = LEVEL_X[Math.min(m.depth, LEVEL_X.length - 1)]!;
    const y = topY + (m.subtreeHeight - m.height) / 2;
    const centerY = y + m.height / 2;
    maxRight = Math.max(maxRight, x + m.width + PAD_X);

    placedNodes.push({ m, x, y, centerY });
    placedEdges.push({
      x1: parentAnchor.x,
      y1: parentAnchor.y,
      x2: x,
      y2: centerY,
      color: m.color.stroke,
      width: m.depth === 0 ? 2 : m.depth === 1 ? 1.5 : 1.2,
      alpha: m.depth === 0 ? 0.55 : m.depth === 1 ? 0.44 : 0.36,
    });

    if (m.children.length > 0) {
      const childrenTotalH =
        m.children.reduce((sum, item) => sum + item.subtreeHeight, 0) +
        (m.children.length - 1) * SIBLING_GAP;
      let cursorY = topY + (m.subtreeHeight - childrenTotalH) / 2;
      for (const child of m.children) {
        place(child, cursorY, { x: x + m.width, y: centerY });
        cursorY += child.subtreeHeight + SIBLING_GAP;
      }
    }
  };

  let branchCursorY = bodyTop + (contentHeight - totalTreeHeight) / 2;
  for (const branch of measuredRoots) {
    place(branch, branchCursorY, { x: PAD_X + ROOT_W, y: rootCenterY });
    branchCursorY += branch.subtreeHeight + TOP_BRANCH_GAP;
  }

  const logicalWidth = Math.max(960, maxRight);
  const { canvas, ctx } = createExportCanvas(logicalWidth, logicalHeight);

  // 背景 + 顶部信息栏
  drawBackgroundAndWatermark(ctx, logicalWidth, logicalHeight, theme, null);
  drawExportHeader(
    ctx,
    rootTitle,
    mindMap.summary,
    `${mindMap.nodes.length} 大模块 · ${doc.chunkCount} 切片 · ${mindMap.model}`,
    logicalWidth,
    theme,
  );

  // 绘制全部贝塞尔连线
  for (const edge of placedEdges) {
    drawBezierEdge(ctx, edge.x1, edge.y1, edge.x2, edge.y2, edge.color, edge.width, edge.alpha);
  }

  // 绘制中心文档根节点
  drawRoundedCard(
    ctx,
    PAD_X,
    rootY,
    ROOT_W,
    ROOT_H,
    16,
    theme.cardBg,
    theme.borderStrong,
    2,
    theme.shadowColor,
  );
  ctx.fillStyle = theme.ink;
  ctx.font = `600 14.5px ${FONT_STACK}`;
  ctx.textBaseline = 'top';
  rootTitleLines.forEach((line, idx) => {
    ctx.fillText(line, PAD_X + 16, rootY + 16 + idx * 20);
  });
  ctx.fillStyle = theme.muted;
  ctx.font = `400 11.5px ${FONT_STACK}`;
  ctx.fillText(
    `${mindMap.nodes.length} 大模块 · ${doc.chunkCount} 个切片`,
    PAD_X + 16,
    rootY + ROOT_H - 24,
  );

  // 绘制全部 1/2/3 级节点卡片
  for (const { m, x, y } of placedNodes) {
    drawRoundedCard(
      ctx,
      x,
      y,
      m.width,
      m.height,
      12,
      theme.cardBg,
      m.depth === 0 ? theme.borderStrong : theme.border,
      1,
      m.depth <= 1 ? theme.shadowColor : undefined,
    );

    // 一级模块左侧色条
    if (m.depth === 0) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(x + 1, y + 6, 3.5, m.height - 12, 2);
      ctx.fillStyle = m.color.stroke;
      ctx.fill();
      ctx.restore();
    }

    // 彩色圆点
    let textLeft = x + 14;
    if (m.depth <= 1) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(x + 16, y + 19, m.depth === 0 ? 3.5 : 2.8, 0, Math.PI * 2);
      ctx.fillStyle = m.color.dot;
      if (m.depth === 1) ctx.globalAlpha = 0.8;
      ctx.fill();
      ctx.restore();
      textLeft = x + 26;
    }

    // 节点标题
    ctx.fillStyle = m.depth === 2 ? theme.secondary : theme.ink;
    ctx.font =
      m.depth === 0
        ? `600 13.5px ${FONT_STACK}`
        : m.depth === 1
          ? `500 12.5px ${FONT_STACK}`
          : `400 12px ${FONT_STACK}`;
    ctx.textBaseline = 'top';
    const titleStep = m.depth === 0 ? 19 : 17.5;
    m.titleLines.forEach((line, idx) => {
      ctx.fillText(line, textLeft, y + 11 + idx * titleStep);
    });

    // 右上角切片溯源标号
    if (m.chunkLabel) {
      ctx.save();
      ctx.font = `400 10px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.fillStyle = theme.muted;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.fillText(m.chunkLabel, x + m.width - 10, y + 12);
      ctx.restore();
    }

    // 节点摘要
    if (m.summaryLines.length > 0) {
      ctx.fillStyle = theme.muted;
      ctx.font = `400 11px ${FONT_STACK}`;
      const summaryTop = y + 11 + m.titleLines.length * titleStep + 4;
      m.summaryLines.forEach((line, idx) => {
        ctx.fillText(line, x + 14, summaryTop + idx * 15.5);
      });
    }
  }

  // 水印层
  if (options.enableWatermark && options.watermarkText.trim()) {
    drawWatermarkOverlay(ctx, logicalWidth, logicalHeight, theme, options.watermarkText);
  }

  await triggerCanvasDownload(canvas, rootTitle, options.format);
}

// =========================================================================
// 导出 2：整库概览思维导图（强制全部展开，导出整张导图）
// =========================================================================

export async function exportKnowledgeBaseMindMapImage(
  mindMap: KnowledgeMindMapRecord,
  knowledgeBase: KnowledgeBase,
  documents: KnowledgeDocument[],
  options: MindMapExportOptions,
): Promise<void> {
  const darkMode = options.darkMode ?? false;
  const theme = getTheme(darkMode);
  const docMap = new Map(documents.map((doc) => [doc.id, doc]));

  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');
  if (!mctx) throw new Error('无法初始化文本测量画布');

  const HEADER_H = 88;
  const PAD_X = 44;
  const PAD_BOTTOM = 44;
  const ROOT_W = 240;
  const ROOT_H = 84;
  const TOPIC_X = PAD_X + ROOT_W + 84;
  const TOPIC_W = 244;
  const LEAF_X = TOPIC_X + TOPIC_W + 78;
  const LEAF_W = 296;
  const LEAF_H = 48;
  const LEAF_GAP = 10;
  const BRANCH_GAP = 26;

  interface KbLeaf {
    doc: KnowledgeDocument;
    subtopicTitle?: string;
  }

  const collectLeaves = (topic: KnowledgeMindMapTopicNode): KbLeaf[] => {
    const seen = new Set<string>();
    const leaves: KbLeaf[] = [];
    for (const id of topic.documentIds) {
      const doc = docMap.get(id);
      if (!doc || seen.has(id)) continue;
      seen.add(id);
      leaves.push({ doc });
    }
    for (const child of topic.children ?? []) {
      for (const id of child.documentIds) {
        const doc = docMap.get(id);
        if (!doc || seen.has(id)) continue;
        seen.add(id);
        leaves.push({ doc, subtopicTitle: child.title });
      }
    }
    return leaves;
  };

  let cursorY = HEADER_H + 28;
  const positionedBranches = mindMap.topics.map((topic, idx) => {
    const color = BRANCH_COLORS[idx % BRANCH_COLORS.length]!;
    const leaves = collectLeaves(topic);

    mctx.font = `600 13.5px ${FONT_STACK}`;
    const titleLines = wrapTextLines(mctx, topic.title, TOPIC_W - 56, 2);
    mctx.font = `400 11px ${FONT_STACK}`;
    const summaryLines = topic.summary ? wrapTextLines(mctx, topic.summary, TOPIC_W - 28, 2) : [];
    const topicH = Math.max(
      62,
      22 + titleLines.length * 19 + (summaryLines.length > 0 ? 5 + summaryLines.length * 15 : 0),
    );

    const leavesH =
      leaves.length > 0 ? leaves.length * LEAF_H + (leaves.length - 1) * LEAF_GAP : 0;
    const blockH = Math.max(topicH, leavesH);
    const topicY = cursorY + (blockH - topicH) / 2;
    const topicCenterY = topicY + topicH / 2;
    const leafStartY = cursorY + (blockH - leavesH) / 2;
    const placedLeaves = leaves.map((leaf, i) => {
      const ly = leafStartY + i * (LEAF_H + LEAF_GAP);
      return { leaf, y: ly, centerY: ly + LEAF_H / 2 };
    });

    cursorY += blockH + BRANCH_GAP;
    return { topic, color, titleLines, summaryLines, topicY, topicH, topicCenterY, placedLeaves };
  });

  const hasLeaves = positionedBranches.some((b) => b.placedLeaves.length > 0);
  const logicalWidth = hasLeaves ? LEAF_X + LEAF_W + PAD_X : TOPIC_X + TOPIC_W + PAD_X;
  const logicalHeight = Math.max(460, cursorY - BRANCH_GAP + PAD_BOTTOM);
  const bodyCenterY = (HEADER_H + 28 + logicalHeight - PAD_BOTTOM) / 2;
  const rootY = bodyCenterY - ROOT_H / 2;

  const { canvas, ctx } = createExportCanvas(logicalWidth, logicalHeight);

  drawBackgroundAndWatermark(ctx, logicalWidth, logicalHeight, theme, null);
  drawExportHeader(
    ctx,
    `${knowledgeBase.name} · 整库知识概览`,
    mindMap.summary,
    `${mindMap.topics.length} 个主题 · ${documents.filter((d) => d.status === 'ready').length} 篇资料 · ${mindMap.model}`,
    logicalWidth,
    theme,
  );

  // 连线
  for (const branch of positionedBranches) {
    drawBezierEdge(
      ctx,
      PAD_X + ROOT_W,
      bodyCenterY,
      TOPIC_X,
      branch.topicCenterY,
      branch.color.stroke,
      2,
      0.52,
    );
    for (const item of branch.placedLeaves) {
      drawBezierEdge(
        ctx,
        TOPIC_X + TOPIC_W,
        branch.topicCenterY,
        LEAF_X,
        item.centerY,
        branch.color.stroke,
        1.4,
        0.38,
      );
    }
  }

  // 根节点
  drawRoundedCard(
    ctx,
    PAD_X,
    rootY,
    ROOT_W,
    ROOT_H,
    16,
    theme.cardBg,
    theme.borderStrong,
    2,
    theme.shadowColor,
  );
  ctx.fillStyle = theme.ink;
  ctx.font = `600 15px ${FONT_STACK}`;
  ctx.textBaseline = 'top';
  const kbTitle = wrapTextLines(ctx, knowledgeBase.name, ROOT_W - 32, 2);
  kbTitle.forEach((line, idx) => ctx.fillText(line, PAD_X + 16, rootY + 18 + idx * 20));
  ctx.fillStyle = theme.muted;
  ctx.font = `400 11.5px ${FONT_STACK}`;
  ctx.fillText(
    `${mindMap.topics.length} 个主题 · ${mindMap.documentCount} 篇资料`,
    PAD_X + 16,
    rootY + ROOT_H - 24,
  );

  // 分支与文档叶子
  for (const branch of positionedBranches) {
    drawRoundedCard(
      ctx,
      TOPIC_X,
      branch.topicY,
      TOPIC_W,
      branch.topicH,
      12,
      theme.cardBg,
      theme.borderStrong,
      1,
      theme.shadowColor,
    );

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(TOPIC_X + 1, branch.topicY + 6, 3.5, branch.topicH - 12, 2);
    ctx.fillStyle = branch.color.stroke;
    ctx.fill();
    ctx.restore();

    ctx.beginPath();
    ctx.arc(TOPIC_X + 16, branch.topicY + 19, 3.5, 0, Math.PI * 2);
    ctx.fillStyle = branch.color.dot;
    ctx.fill();

    ctx.fillStyle = theme.ink;
    ctx.font = `600 13.5px ${FONT_STACK}`;
    ctx.textBaseline = 'top';
    branch.titleLines.forEach((line, idx) => {
      ctx.fillText(line, TOPIC_X + 26, branch.topicY + 11 + idx * 19);
    });

    ctx.save();
    ctx.fillStyle = theme.muted;
    ctx.font = `500 11px ${FONT_STACK}`;
    ctx.textAlign = 'right';
    ctx.fillText(`${branch.placedLeaves.length}`, TOPIC_X + TOPIC_W - 12, branch.topicY + 12);
    ctx.restore();

    if (branch.summaryLines.length > 0) {
      ctx.fillStyle = theme.muted;
      ctx.font = `400 11px ${FONT_STACK}`;
      const summaryTop = branch.topicY + 11 + branch.titleLines.length * 19 + 4;
      branch.summaryLines.forEach((line, idx) => {
        ctx.fillText(line, TOPIC_X + 14, summaryTop + idx * 15);
      });
    }

    for (const { leaf, y } of branch.placedLeaves) {
      drawRoundedCard(ctx, LEAF_X, y, LEAF_W, LEAF_H, 10, theme.cardBg, theme.border, 1);
      ctx.fillStyle = theme.ink;
      ctx.font = `500 12px ${FONT_STACK}`;
      ctx.textBaseline = 'top';
      const docTitle = wrapTextLines(ctx, leaf.doc.title, LEAF_W - 28, 1)[0] ?? leaf.doc.title;
      ctx.fillText(docTitle, LEAF_X + 14, y + 10);

      ctx.fillStyle = theme.muted;
      ctx.font = `400 10.5px ${FONT_STACK}`;
      const subMeta = `${leaf.subtopicTitle ? `${leaf.subtopicTitle} · ` : ''}${leaf.doc.chunkCount} 切片`;
      ctx.fillText(wrapTextLines(ctx, subMeta, LEAF_W - 28, 1)[0] ?? subMeta, LEAF_X + 14, y + 28);
    }
  }

  if (options.enableWatermark && options.watermarkText.trim()) {
    drawWatermarkOverlay(ctx, logicalWidth, logicalHeight, theme, options.watermarkText);
  }

  await triggerCanvasDownload(canvas, `${knowledgeBase.name}-整库概览`, options.format);
}
