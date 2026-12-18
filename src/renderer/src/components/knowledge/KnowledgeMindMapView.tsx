import { motion } from 'framer-motion';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  GitFork,
  Layers,
  Loader2,
  Maximize2,
  MessageSquare,
  Minus,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Dialog } from 'tdesign-react';
import { cn } from '../../lib/cn';
import {
  exportDocumentMindMapImage,
  exportKnowledgeBaseMindMapImage,
  type MindMapExportFormat,
} from './mindmap-export';
import type {
  DocumentMindMapNode,
  DocumentMindMapRecord,
  DocumentMindMapStatusSummary,
  KnowledgeBase,
  KnowledgeDocument,
  KnowledgeMindMapRecord,
  KnowledgeMindMapTopicNode,
  MindMapGenerationProgress,
} from '../../types/workspace';
import { FileTypeIcon } from '../icons/FileTypeIcon';
import { KnowledgeBaseIcon } from '../icons/KnowledgeBaseIcon';

export type MindMapTargetId = 'kb' | string;

interface KnowledgeMindMapViewProps {
  knowledgeBase: KnowledgeBase;
  documents: KnowledgeDocument[];
  /** 当前展示目标：'kb' 表示整库概览，否则为单篇文档 ID */
  activeTargetId: MindMapTargetId;
  onSelectTarget: (targetId: MindMapTargetId) => void;
  /** 整库级导图状态 */
  kbMindMap: KnowledgeMindMapRecord | null;
  isLoadingKbMindMap: boolean;
  isGeneratingKbMindMap: boolean;
  kbGenerationProgress: MindMapGenerationProgress | null;
  kbGenerationError: string | null;
  onGenerateKbMindMap: () => void;
  onCancelKbMindMap: () => void;
  /** 单篇文档导图缓存与状态 */
  docMindMaps: Record<string, DocumentMindMapRecord | null>;
  docMindMapStatuses: Record<string, DocumentMindMapStatusSummary>;
  loadingDocMindMapIds: Record<string, boolean>;
  generatingDocMindMapIds: Record<string, boolean>;
  docMindMapProgresses: Record<string, MindMapGenerationProgress | null>;
  docMindMapErrors: Record<string, string | null>;
  onGenerateDocMindMap: (documentId: string) => void;
  onCancelDocMindMap: (documentId: string) => void;
  /** 联动动作 */
  selectedDocId: string | null;
  canWrite: boolean;
  onSelectDoc: (docId: string, highlightChunkIndex?: number) => void;
  onAskQuestion: (prompt: string) => void;
}

const BRANCH_PALETTES = [
  {
    stroke: '#3f3f46',
    dot: 'bg-zinc-600 dark:bg-zinc-300',
    accentBorder: 'border-l-zinc-500 dark:border-l-zinc-400',
    badgeBg: 'bg-zinc-500/10 text-zinc-700 dark:text-zinc-300',
  },
  {
    stroke: '#2563eb',
    dot: 'bg-blue-500',
    accentBorder: 'border-l-blue-500',
    badgeBg: 'bg-blue-500/10 text-blue-700 dark:text-blue-300',
  },
  {
    stroke: '#059669',
    dot: 'bg-emerald-500',
    accentBorder: 'border-l-emerald-500',
    badgeBg: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  },
  {
    stroke: '#d97706',
    dot: 'bg-amber-500',
    accentBorder: 'border-l-amber-500',
    badgeBg: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
  },
  {
    stroke: '#7c3aed',
    dot: 'bg-violet-500',
    accentBorder: 'border-l-violet-500',
    badgeBg: 'bg-violet-500/10 text-violet-700 dark:text-violet-300',
  },
  {
    stroke: '#e11d48',
    dot: 'bg-rose-500',
    accentBorder: 'border-l-rose-500',
    badgeBg: 'bg-rose-500/10 text-rose-700 dark:text-rose-300',
  },
  {
    stroke: '#0284c7',
    dot: 'bg-sky-500',
    accentBorder: 'border-l-sky-500',
    badgeBg: 'bg-sky-500/10 text-sky-700 dark:text-sky-300',
  },
] as const;

function bezierPath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.max(28, (x2 - x1) * 0.48);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

// =========================================================================
// 整库级导图布局
// =========================================================================

interface KbLeafItem {
  key: string;
  doc: KnowledgeDocument;
  subtopicTitle?: string;
}

interface PositionedKbBranch {
  topic: KnowledgeMindMapTopicNode;
  palette: (typeof BRANCH_PALETTES)[number];
  x: number;
  y: number;
  centerY: number;
  leaves: KbLeafItem[];
  positionedLeaves: Array<{ leaf: KbLeafItem; x: number; y: number; centerY: number }>;
  collapsed: boolean;
}

function collectTopicLeaves(
  topic: KnowledgeMindMapTopicNode,
  docMap: Map<string, KnowledgeDocument>,
): KbLeafItem[] {
  const seen = new Set<string>();
  const leaves: KbLeafItem[] = [];
  for (const id of topic.documentIds) {
    const doc = docMap.get(id);
    if (!doc || seen.has(id)) continue;
    seen.add(id);
    leaves.push({ key: `${topic.id}:${id}`, doc });
  }
  for (const child of topic.children ?? []) {
    for (const id of child.documentIds) {
      const doc = docMap.get(id);
      if (!doc || seen.has(id)) continue;
      seen.add(id);
      leaves.push({ key: `${child.id}:${id}`, doc, subtopicTitle: child.title });
    }
  }
  return leaves;
}

// =========================================================================
// 单篇文档多层级思维导图布局引擎（支持 1/2/3 层自由展开折叠，零重叠）
// =========================================================================

interface PositionedDocNode {
  node: DocumentMindMapNode;
  depth: number;
  palette: (typeof BRANCH_PALETTES)[number];
  x: number;
  y: number;
  width: number;
  height: number;
  centerY: number;
  hasChildren: boolean;
  descendantCount: number;
  collapsed: boolean;
}

interface PositionedEdge {
  key: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  stroke: string;
  strokeWidth: number;
  strokeOpacity: number;
}

function countDescendants(node: DocumentMindMapNode): number {
  if (!node.children || node.children.length === 0) return 0;
  let total = node.children.length;
  for (const child of node.children) total += countDescendants(child);
  return total;
}

function estimateDocNodeBox(node: DocumentMindMapNode, depth: number): { width: number; height: number } {
  if (depth === 0) {
    const titleLines = Math.ceil(node.title.length / 13);
    const hasSummary = Boolean(node.summary);
    const summaryLines = node.summary ? Math.min(2, Math.ceil(node.summary.length / 18)) : 0;
    return {
      width: 236,
      height: Math.max(54, 24 + titleLines * 19 + (hasSummary ? 6 + summaryLines * 16 : 0)),
    };
  }
  if (depth === 1) {
    const titleLines = Math.ceil(node.title.length / 16);
    const hasSummary = Boolean(node.summary);
    const summaryLines = node.summary ? Math.min(2, Math.ceil(node.summary.length / 20)) : 0;
    return {
      width: 254,
      height: Math.max(44, 20 + titleLines * 18 + (hasSummary ? 5 + summaryLines * 15 : 0)),
    };
  }
  const titleLines = Math.ceil(node.title.length / 18);
  const hasSummary = Boolean(node.summary);
  return {
    width: 256,
    height: Math.max(38, 18 + titleLines * 17 + (hasSummary ? 18 : 0)),
  };
}

function layoutDocumentTree(
  nodes: DocumentMindMapNode[],
  collapsedIds: Record<string, boolean>,
): {
  rootX: number;
  rootY: number;
  rootW: number;
  rootH: number;
  rootCenterY: number;
  items: PositionedDocNode[];
  edges: PositionedEdge[];
  totalWidth: number;
  totalHeight: number;
} {
  const ROOT_X = 36;
  const ROOT_W = 248;
  const ROOT_H = 88;
  const LEVEL_X = [ROOT_X + ROOT_W + 76, ROOT_X + ROOT_W + 76 + 236 + 68, ROOT_X + ROOT_W + 76 + 236 + 68 + 254 + 62];
  const SIBLING_GAP = 12;
  const TOP_BRANCH_GAP = 26;
  const PAD_Y = 44;

  interface MeasureNode {
    node: DocumentMindMapNode;
    depth: number;
    palette: (typeof BRANCH_PALETTES)[number];
    width: number;
    height: number;
    collapsed: boolean;
    descendantCount: number;
    children: MeasureNode[];
    subtreeHeight: number;
  }

  const measure = (
    node: DocumentMindMapNode,
    depth: number,
    palette: (typeof BRANCH_PALETTES)[number],
  ): MeasureNode => {
    const { width, height } = estimateDocNodeBox(node, depth);
    const rawChildren = node.children ?? [];
    const collapsed = Boolean(collapsedIds[node.id]);
    const descendantCount = countDescendants(node);
    const visibleChildren = collapsed ? [] : rawChildren.map((child) => measure(child, depth + 1, palette));

    let childrenTotalHeight = 0;
    if (visibleChildren.length > 0) {
      childrenTotalHeight =
        visibleChildren.reduce((sum, item) => sum + item.subtreeHeight, 0) +
        (visibleChildren.length - 1) * SIBLING_GAP;
    }

    return {
      node,
      depth,
      palette,
      width,
      height,
      collapsed,
      descendantCount,
      children: visibleChildren,
      subtreeHeight: Math.max(height, childrenTotalHeight),
    };
  };

  const measuredRoots = nodes.map((node, idx) =>
    measure(node, 0, BRANCH_PALETTES[idx % BRANCH_PALETTES.length]!),
  );

  const items: PositionedDocNode[] = [];
  const edges: PositionedEdge[] = [];
  let maxX = ROOT_X + ROOT_W + 80;

  const place = (
    m: MeasureNode,
    topY: number,
    parentAnchor?: { x: number; y: number },
  ): { centerY: number } => {
    const x = LEVEL_X[Math.min(m.depth, LEVEL_X.length - 1)]!;
    const y = topY + (m.subtreeHeight - m.height) / 2;
    const centerY = y + m.height / 2;
    maxX = Math.max(maxX, x + m.width + 64);

    items.push({
      node: m.node,
      depth: m.depth,
      palette: m.palette,
      x,
      y,
      width: m.width,
      height: m.height,
      centerY,
      hasChildren: (m.node.children?.length ?? 0) > 0,
      descendantCount: m.descendantCount,
      collapsed: m.collapsed,
    });

    if (parentAnchor) {
      edges.push({
        key: `${parentAnchor.x}-${parentAnchor.y}-${m.node.id}`,
        x1: parentAnchor.x,
        y1: parentAnchor.y,
        x2: x,
        y2: centerY,
        stroke: m.palette.stroke,
        strokeWidth: m.depth === 0 ? 1.9 : m.depth === 1 ? 1.45 : 1.2,
        strokeOpacity: m.depth === 0 ? 0.5 : m.depth === 1 ? 0.42 : 0.34,
      });
    }

    if (m.children.length > 0) {
      const childrenTotalHeight =
        m.children.reduce((sum, item) => sum + item.subtreeHeight, 0) +
        (m.children.length - 1) * SIBLING_GAP;
      let cursorY = topY + (m.subtreeHeight - childrenTotalHeight) / 2;
      for (const child of m.children) {
        place(child, cursorY, { x: x + m.width, y: centerY });
        cursorY += child.subtreeHeight + SIBLING_GAP;
      }
    }

    return { centerY };
  };

  const totalTreeHeight =
    measuredRoots.reduce((sum, item) => sum + item.subtreeHeight, 0) +
    Math.max(0, measuredRoots.length - 1) * TOP_BRANCH_GAP;
  const totalHeight = Math.max(460, totalTreeHeight + PAD_Y * 2);
  const rootCenterY = totalHeight / 2;
  const rootY = rootCenterY - ROOT_H / 2;

  let branchCursorY = (totalHeight - totalTreeHeight) / 2;
  for (const branch of measuredRoots) {
    place(branch, branchCursorY, { x: ROOT_X + ROOT_W, y: rootCenterY });
    branchCursorY += branch.subtreeHeight + TOP_BRANCH_GAP;
  }

  return {
    rootX: ROOT_X,
    rootY,
    rootW: ROOT_W,
    rootH: ROOT_H,
    rootCenterY,
    items,
    edges,
    totalWidth: Math.max(920, maxX),
    totalHeight,
  };
}

// =========================================================================
// AI 导图实时流式构建画布（真实 SSE 阶段进度 + 实时生长出的真实节点预览 + 可取消）
// =========================================================================

const STAGE_ORDER: Record<MindMapGenerationProgress['stage'], number> = {
  reading: 0,
  analyzing: 1,
  streaming: 2,
  saving: 3,
};

function MindMapBuildingCanvas({
  mode,
  title,
  subtitle,
  iconNode,
  liveProgress,
  onCancel,
}: {
  mode: 'document' | 'kb';
  title: string;
  subtitle: string;
  iconNode: React.ReactNode;
  liveProgress: MindMapGenerationProgress | null;
  onCancel?: () => void;
}) {
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    setElapsedSec(0);
    const timer = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [title, mode]);

  const stages = [
    { key: 'reading' as const, label: mode === 'document' ? '读取切片' : '扫描资料' },
    { key: 'analyzing' as const, label: '模型理解' },
    { key: 'streaming' as const, label: '流式构图' },
    { key: 'saving' as const, label: '校验落库' },
  ];

  const activeStageIndex = liveProgress ? STAGE_ORDER[liveProgress.stage] : 0;
  const displayPercent = liveProgress?.progress ?? 8;
  const statusLine = liveProgress?.message || subtitle;

  // 将实时扫描出的节点按一级模块分组，直接在点阵画布上流式生长展示
  const liveBranches = useMemo(() => {
    const raw = liveProgress?.discoveredNodes ?? [];
    const groups: Array<{ title: string; subNodes: string[] }> = [];
    for (const item of raw) {
      if (item.depth === 0 || groups.length === 0) {
        groups.push({ title: item.title, subNodes: [] });
      } else {
        groups[groups.length - 1]!.subNodes.push(item.title);
      }
    }
    return groups;
  }, [liveProgress?.discoveredNodes]);

  const totalDiscoveredCount = liveProgress?.discoveredNodes?.length ?? 0;
  const skeletonBranches = [92, 168, 244, 320];

  // 迷你环形进度环参数（半径 8，周长 2*PI*8 ≈ 50.265）
  const RING_RADIUS = 8;
  const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
  const clampedPercent = Math.max(6, Math.min(100, displayPercent));
  const ringOffset = RING_CIRCUMFERENCE * (1 - clampedPercent / 100);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-canvas">
      {/* 极简单行顶栏 + 环形微进度 + 连线式四步引导 + 底部 2px 流光细线 */}
      <div className="relative flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface/90 px-4 py-2.5 backdrop-blur-sm">
        {/* 左侧：圆形进度环 + 实时状态 */}
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="relative flex h-6 w-6 shrink-0 items-center justify-center" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 22 22" className="-rotate-90">
              <circle
                cx="11"
                cy="11"
                r={RING_RADIUS}
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                className="text-line-strong"
              />
              <motion.circle
                cx="11"
                cy="11"
                r={RING_RADIUS}
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeDasharray={RING_CIRCUMFERENCE}
                initial={{ strokeDashoffset: RING_CIRCUMFERENCE * 0.9 }}
                animate={{ strokeDashoffset: ringOffset }}
                transition={{ duration: 0.45, ease: 'easeOut' }}
                className="text-ink"
              />
            </svg>
          </div>

          <div className="flex min-w-0 items-center gap-2 text-[12.5px]">
            <span className="truncate font-medium text-ink">{statusLine}</span>
            {liveProgress?.model && (
              <span className="hidden rounded bg-subtle px-1.5 py-0.5 font-mono text-[10.5px] text-muted md:inline">
                {liveProgress.model}
              </span>
            )}
            <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted">
              {elapsedSec}s
            </span>
          </div>
        </div>

        {/* 右侧：无边框极简步骤链 + 百分比 + 取消 */}
        <div className="flex shrink-0 items-center gap-3">
          <div className="hidden items-center gap-1.5 text-[11.5px] xl:flex">
            {stages.map((stage, idx) => {
              const done = idx < activeStageIndex;
              const current = idx === activeStageIndex;
              return (
                <div key={stage.key} className="flex items-center gap-1.5">
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 transition-colors',
                      done
                        ? 'text-secondary'
                        : current
                          ? 'font-medium text-ink'
                          : 'text-muted/60',
                    )}
                  >
                    {done ? (
                      <CheckCircle2 size={12} className="text-ink/70" />
                    ) : (
                      <span
                        className={cn(
                          'h-1.5 w-1.5 rounded-full',
                          current ? 'animate-pulse bg-ink' : 'bg-line-strong',
                        )}
                      />
                    )}
                    <span>{stage.label}</span>
                  </span>
                  {idx < stages.length - 1 && (
                    <span
                      className={cn(
                        'h-px w-4 transition-colors',
                        done ? 'bg-ink/40' : 'bg-line',
                      )}
                    />
                  )}
                </div>
              );
            })}
          </div>

          <span className="font-mono text-[11.5px] font-medium tabular-nums text-secondary">
            {clampedPercent}%
          </span>

          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex h-6.5 items-center gap-1 rounded-md px-2 text-[11.5px] text-muted transition-colors hover:bg-hover hover:text-ink"
            >
              <X size={12.5} />
              <span>取消</span>
            </button>
          )}
        </div>

        {/* 底部 2px 极细流光边线（替代传统粗黑进度条） */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] overflow-hidden bg-transparent">
          <motion.div
            className="relative h-full bg-gradient-to-r from-ink/25 via-ink/70 to-ink"
            initial={{ width: '6%' }}
            animate={{ width: `${clampedPercent}%` }}
            transition={{ duration: 0.45, ease: 'easeOut' }}
          >
            <motion.div
              className="absolute inset-y-0 right-0 w-16 bg-gradient-to-r from-transparent via-canvas/70 to-transparent"
              animate={{ x: ['-160%', '140%'] }}
              transition={{ duration: 1.5, repeat: Infinity, ease: 'easeInOut' }}
            />
          </motion.div>
        </div>
      </div>

      {/* 主体点阵画布：有真实节点时直接流式生长，尚未出节点时展示骨架呼吸 */}
      <div
        style={{
          backgroundImage: 'radial-gradient(circle, var(--border-line-strong) 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
        className="relative flex min-h-0 flex-1 flex-col overflow-auto p-6"
      >
        {/* 摘要悬浮浮条（模型吐出核心脉络后轻柔浮现） */}
        {liveProgress?.discoveredSummary && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            className="mx-auto mb-5 flex w-full max-w-[1040px] items-center gap-2 rounded-xl border border-line bg-surface/90 px-3.5 py-2 text-[12px] shadow-xs backdrop-blur-sm"
          >
            <Sparkles size={13} className="shrink-0 text-secondary" />
            <span className="shrink-0 font-medium text-muted">核心脉络</span>
            <span className="truncate text-ink">{liveProgress.discoveredSummary}</span>
          </motion.div>
        )}

        {liveBranches.length > 0 ? (
          <div className="m-auto flex w-full max-w-[1040px] flex-col gap-5 lg:flex-row lg:items-center">
            {/* 左侧真实根节点 */}
            <div className="flex w-full shrink-0 items-center gap-3 rounded-2xl border border-line-strong bg-surface px-4 py-3.5 shadow-sm lg:w-[252px]">
              {iconNode}
              <div className="min-w-0 flex-1">
                <div className="line-clamp-2 text-[13.5px] font-semibold text-ink" title={title}>
                  {title}
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-[11px] tabular-nums text-muted">
                  <Loader2 size={11} className="animate-spin text-secondary" />
                  <span>
                    已提炼 {liveBranches.length} 模块 · {totalDiscoveredCount} 节点
                  </span>
                </div>
              </div>
            </div>

            {/* 柔和扇形贝塞尔连接桥 */}
            <svg
              width="52"
              height={Math.max(120, liveBranches.length * 76)}
              viewBox={`0 0 52 ${Math.max(120, liveBranches.length * 76)}`}
              className="hidden shrink-0 text-line-strong lg:block"
              aria-hidden="true"
            >
              {liveBranches.map((_, idx) => {
                const totalH = Math.max(120, liveBranches.length * 76);
                const y1 = totalH / 2;
                const y2 =
                  liveBranches.length === 1
                    ? totalH / 2
                    : 36 + (idx * (totalH - 72)) / (liveBranches.length - 1);
                return (
                  <motion.path
                    key={idx}
                    d={`M 0 ${y1} C 24 ${y1}, 28 ${y2}, 52 ${y2}`}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    initial={{ pathLength: 0, opacity: 0.2 }}
                    animate={{ pathLength: 1, opacity: 0.75 }}
                    transition={{ duration: 0.35, ease: 'easeOut' }}
                  />
                );
              })}
            </svg>

            {/* 右侧实时生长的真实节点树 */}
            <div className="min-w-0 flex-1 space-y-2.5">
              {liveBranches.map((branch, idx) => {
                const palette = BRANCH_PALETTES[idx % BRANCH_PALETTES.length]!;
                return (
                  <motion.div
                    key={`${idx}-${branch.title}`}
                    initial={{ opacity: 0, x: -10 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ duration: 0.25, ease: 'easeOut' }}
                    className={cn(
                      'rounded-xl border border-l-[3px] border-line-strong bg-surface/95 p-3 shadow-xs',
                      palette.accentBorder,
                    )}
                  >
                    <div className="flex items-center gap-2">
                      <span className={cn('h-2 w-2 shrink-0 rounded-full', palette.dot)} />
                      <span className="text-[13px] font-semibold text-ink">{branch.title}</span>
                      <span className="ml-auto font-mono text-[10.5px] tabular-nums text-muted">
                        #{idx + 1}
                      </span>
                    </div>

                    {branch.subNodes.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5 pl-4">
                        {branch.subNodes.map((sub, subIdx) => (
                          <motion.span
                            key={`${subIdx}-${sub}`}
                            initial={{ opacity: 0, scale: 0.95 }}
                            animate={{ opacity: 1, scale: 1 }}
                            transition={{ duration: 0.18 }}
                            className="inline-flex items-center rounded-lg border border-line bg-canvas px-2.5 py-1 text-[11.5px] text-secondary"
                          >
                            {sub}
                          </motion.span>
                        ))}
                      </div>
                    )}
                  </motion.div>
                );
              })}

              {/* 仍在流式输出时的轻量状态提示 */}
              <div className="flex items-center gap-2 px-1 py-1 text-[11.5px] text-muted">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-ink/60" />
                <span>
                  {liveProgress?.stage === 'saving'
                    ? '节点提炼完成，正在校验原文切片溯源并渲染完整导图…'
                    : '正在继续拆解后续章节与关键要点…'}
                </span>
              </div>
            </div>
          </div>
        ) : (
          <div className="relative m-auto h-[410px] w-full max-w-[880px]">
            <svg
              viewBox="0 0 880 410"
              className="pointer-events-none absolute inset-0 h-full w-full"
              aria-hidden="true"
            >
              {skeletonBranches.map((y, idx) => {
                const d = bezierPath(252, 206, 356, y);
                const sub1 = bezierPath(548, y, 636, y - 16);
                const sub2 = bezierPath(548, y, 636, y + 16);
                return (
                  <g key={y}>
                    <motion.path
                      d={d}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      className="text-ink/25"
                      initial={{ pathLength: 0, opacity: 0.2 }}
                      animate={{ pathLength: 1, opacity: [0.25, 0.75, 0.35] }}
                      transition={{
                        pathLength: { duration: 1.1, delay: idx * 0.14, ease: 'easeOut' },
                        opacity: { duration: 2.2, repeat: Infinity, delay: idx * 0.2 },
                      }}
                    />
                    <motion.path
                      d={sub1}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.2"
                      strokeDasharray="4 4"
                      className="text-muted/50"
                      initial={{ pathLength: 0 }}
                      animate={{ pathLength: 1 }}
                      transition={{ duration: 0.85, delay: 0.5 + idx * 0.12 }}
                    />
                    <motion.path
                      d={sub2}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.2"
                      strokeDasharray="4 4"
                      className="text-muted/50"
                      initial={{ pathLength: 0 }}
                      animate={{ pathLength: 1 }}
                      transition={{ duration: 0.85, delay: 0.62 + idx * 0.12 }}
                    />
                  </g>
                );
              })}
            </svg>

            <div className="absolute top-[168px] left-5 flex h-[76px] w-[232px] items-center gap-3 rounded-2xl border border-ink/25 bg-surface px-3.5 shadow-sm">
              {iconNode}
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-semibold text-ink" title={title}>
                  {title}
                </div>
                <div className="mt-0.5 truncate text-[11px] text-muted">
                  {liveProgress?.inputChars
                    ? `已载入 ${liveProgress.inputChars} 字符，等待首字…`
                    : subtitle}
                </div>
              </div>
            </div>

            {skeletonBranches.map((y, idx) => (
              <motion.div
                key={y}
                initial={{ opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.45, delay: 0.22 + idx * 0.13 }}
                style={{ top: y - 24, left: 356 }}
                className="absolute flex h-[48px] w-[192px] flex-col justify-center gap-1.5 rounded-xl border border-line-strong bg-surface/90 px-3"
              >
                <div className="h-2.5 w-24 animate-pulse rounded-full bg-subtle" />
                <div className="h-2 w-32 animate-pulse rounded-full bg-subtle/75" />
              </motion.div>
            ))}

            {skeletonBranches.map((y, idx) => (
              <div key={`leaf-${y}`}>
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: [0.35, 0.85, 0.35] }}
                  transition={{ duration: 1.8, repeat: Infinity, delay: 0.4 + idx * 0.14 }}
                  style={{ top: y - 28, left: 636 }}
                  className="absolute h-[24px] w-[166px] rounded-lg border border-line bg-surface/80"
                />
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: [0.35, 0.85, 0.35] }}
                  transition={{ duration: 1.8, repeat: Infinity, delay: 0.65 + idx * 0.14 }}
                  style={{ top: y + 4, left: 636 }}
                  className="absolute h-[24px] w-[142px] rounded-lg border border-line bg-surface/80"
                />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** 知识导图工作台：左侧支持切换「整库概览」与任意「单篇文档深度导图」，右侧提供可缩放拖拽的多层级思维导图大画布 */
export function KnowledgeMindMapView({
  knowledgeBase,
  documents,
  activeTargetId,
  onSelectTarget,
  kbMindMap,
  isLoadingKbMindMap,
  isGeneratingKbMindMap,
  kbGenerationProgress,
  kbGenerationError,
  onGenerateKbMindMap,
  onCancelKbMindMap,
  docMindMaps,
  docMindMapStatuses,
  loadingDocMindMapIds,
  generatingDocMindMapIds,
  docMindMapProgresses,
  docMindMapErrors,
  onGenerateDocMindMap,
  onCancelDocMindMap,
  selectedDocId,
  canWrite,
  onSelectDoc,
  onAskQuestion,
}: KnowledgeMindMapViewProps) {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarSearch, setSidebarSearch] = useState('');
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDraggingCanvas, setIsDraggingCanvas] = useState(false);
  const [collapsedNodes, setCollapsedNodes] = useState<Record<string, boolean>>({});
  const dragOriginRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  // 导出图片弹窗状态（默认水印为当前知识库名称，可自定义）
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<MindMapExportFormat>('png');
  const [exportEnableWatermark, setExportEnableWatermark] = useState(true);
  const [exportWatermarkText, setExportWatermarkText] = useState(knowledgeBase.name);
  const [isExportingImage, setIsExportingImage] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  useEffect(() => {
    setExportWatermarkText(knowledgeBase.name);
  }, [knowledgeBase.id, knowledgeBase.name]);

  // 切换目标文档/整库时自动复位平移缩放与折叠态
  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setCollapsedNodes({});
  }, [activeTargetId]);

  const docMap = useMemo(() => new Map(documents.map((doc) => [doc.id, doc])), [documents]);
  const readyDocs = useMemo(() => documents.filter((doc) => doc.status === 'ready'), [documents]);

  const filteredSidebarDocs = useMemo(() => {
    const q = sidebarSearch.trim().toLowerCase();
    if (!q) return documents;
    return documents.filter((doc) => doc.title.toLowerCase().includes(q));
  }, [documents, sidebarSearch]);

  const isKbMode = activeTargetId === 'kb';
  const activeDoc = !isKbMode ? docMap.get(activeTargetId) ?? null : null;
  const activeDocMindMap = activeDoc ? docMindMaps[activeDoc.id] ?? null : null;
  const isLoadingActiveDoc = activeDoc ? Boolean(loadingDocMindMapIds[activeDoc.id]) : false;
  const isGeneratingActiveDoc = activeDoc ? Boolean(generatingDocMindMapIds[activeDoc.id]) : false;
  const activeDocProgress = activeDoc ? docMindMapProgresses[activeDoc.id] ?? null : null;
  const activeDocError = activeDoc ? docMindMapErrors[activeDoc.id] ?? null : null;

  // 整库导图布局
  const ROOT_X = 36;
  const ROOT_W = 228;
  const ROOT_H = 82;
  const TOPIC_X = ROOT_X + ROOT_W + 84;
  const TOPIC_W = 228;
  const TOPIC_H = 68;
  const LEAF_X = TOPIC_X + TOPIC_W + 78;
  const LEAF_W = 272;
  const LEAF_H = 44;

  const kbLayout = useMemo(() => {
    if (!kbMindMap || kbMindMap.topics.length === 0) return null;
    const LEAF_GAP = 10;
    const BRANCH_GAP = 26;
    const PAD_Y = 44;

    let cursorY = PAD_Y;
    const positionedTopics: PositionedKbBranch[] = [];

    kbMindMap.topics.forEach((topic, idx) => {
      const palette = BRANCH_PALETTES[idx % BRANCH_PALETTES.length]!;
      const leaves = collectTopicLeaves(topic, docMap);
      const collapsed = Boolean(collapsedNodes[topic.id]);
      const visibleLeaves = collapsed ? [] : leaves;

      const leavesHeight =
        visibleLeaves.length > 0
          ? visibleLeaves.length * LEAF_H + (visibleLeaves.length - 1) * LEAF_GAP
          : 0;
      const blockHeight = Math.max(TOPIC_H, leavesHeight);
      const topicY = cursorY + (blockHeight - TOPIC_H) / 2;
      const topicCenterY = topicY + TOPIC_H / 2;

      const leafStartY = cursorY + (blockHeight - leavesHeight) / 2;
      const positionedLeaves = visibleLeaves.map((leaf, leafIndex) => {
        const ly = leafStartY + leafIndex * (LEAF_H + LEAF_GAP);
        return { leaf, x: LEAF_X, y: ly, centerY: ly + LEAF_H / 2 };
      });

      positionedTopics.push({
        topic,
        palette,
        x: TOPIC_X,
        y: topicY,
        centerY: topicCenterY,
        leaves,
        positionedLeaves,
        collapsed,
      });
      cursorY += blockHeight + BRANCH_GAP;
    });

    const totalHeight = Math.max(440, cursorY - BRANCH_GAP + PAD_Y);
    const rootCenterY = totalHeight / 2;
    const rootY = rootCenterY - ROOT_H / 2;
    const hasAnyLeaf = positionedTopics.some((item) => item.positionedLeaves.length > 0);
    const totalWidth = hasAnyLeaf ? LEAF_X + LEAF_W + 64 : TOPIC_X + TOPIC_W + 64;

    return { positionedTopics, totalHeight, totalWidth, rootY, rootCenterY };
  }, [kbMindMap, docMap, collapsedNodes]);

  // 单文档多层级导图布局
  const docLayout = useMemo(() => {
    if (!activeDocMindMap || activeDocMindMap.nodes.length === 0) return null;
    return layoutDocumentTree(activeDocMindMap.nodes, collapsedNodes);
  }, [activeDocMindMap, collapsedNodes]);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('button')) return;
    setIsDraggingCanvas(true);
    dragOriginRef.current = {
      x: event.clientX,
      y: event.clientY,
      panX: pan.x,
      panY: pan.y,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingCanvas || !dragOriginRef.current) return;
    setPan({
      x: dragOriginRef.current.panX + (event.clientX - dragOriginRef.current.x),
      y: dragOriginRef.current.panY + (event.clientY - dragOriginRef.current.y),
    });
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingCanvas) return;
    setIsDraggingCanvas(false);
    dragOriginRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const toggleCollapseAll = () => {
    const hasCollapsed = Object.values(collapsedNodes).some(Boolean);
    if (hasCollapsed) {
      setCollapsedNodes({});
      return;
    }
    const next: Record<string, boolean> = {};
    if (isKbMode && kbMindMap) {
      for (const t of kbMindMap.topics) next[t.id] = true;
    } else if (activeDocMindMap) {
      for (const n of activeDocMindMap.nodes) {
        for (const c of n.children ?? []) {
          if (c.children && c.children.length > 0) next[c.id] = true;
        }
      }
      // 如果没有三级节点，则折叠一级分支
      if (Object.keys(next).length === 0) {
        for (const n of activeDocMindMap.nodes) {
          if (n.children && n.children.length > 0) next[n.id] = true;
        }
      }
    }
    setCollapsedNodes(next);
  };

  const handleOpenExportDialog = () => {
    setExportError(null);
    if (!exportWatermarkText.trim()) {
      setExportWatermarkText(knowledgeBase.name);
    }
    setExportDialogOpen(true);
  };

  const handleConfirmExportImage = async () => {
    setIsExportingImage(true);
    setExportError(null);
    const darkMode =
      typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
    const finalWatermarkText = exportWatermarkText.trim() || knowledgeBase.name;
    try {
      if (isKbMode) {
        if (!kbMindMap) throw new Error('当前整库概览导图尚未生成');
        await exportKnowledgeBaseMindMapImage(kbMindMap, knowledgeBase, documents, {
          format: exportFormat,
          enableWatermark: exportEnableWatermark,
          watermarkText: finalWatermarkText,
          darkMode,
        });
      } else {
        if (!activeDoc || !activeDocMindMap) throw new Error('当前文档导图尚未生成');
        await exportDocumentMindMapImage(activeDocMindMap, activeDoc, {
          format: exportFormat,
          enableWatermark: exportEnableWatermark,
          watermarkText: finalWatermarkText,
          darkMode,
        });
      }
      setExportDialogOpen(false);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : '导出图片失败，请重试');
    } finally {
      setIsExportingImage(false);
    }
  };

  const renderRightStage = () => {
    // 1. 知识库为空
    if (readyDocs.length === 0) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center px-6 py-14 text-center">
          <div className="mb-5 flex items-center gap-3 opacity-80" aria-hidden="true">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-line-strong bg-surface text-ink shadow-xs">
              <GitFork size={18} strokeWidth={1.7} />
            </div>
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-1.5">
                <span className="h-px w-6 bg-line-strong" />
                <span className="h-5 w-16 rounded-md border border-line bg-surface" />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="h-px w-6 bg-line-strong" />
                <span className="h-5 w-20 rounded-md border border-line bg-subtle/90" />
              </div>
            </div>
          </div>
          <h3 className="text-[15.5px] font-semibold text-ink">还没有可拆解的资料</h3>
          <p className="mt-1.5 max-w-[360px] text-[12.5px] leading-5 text-muted">
            上传并完成索引后，即可为每篇文档生成深度思维导图，并可查看整库主题概览。
          </p>
        </div>
      );
    }

    // 2. 整库概览模式
    if (isKbMode) {
      if (isGeneratingKbMindMap) {
        return (
          <MindMapBuildingCanvas
            mode="kb"
            title={knowledgeBase.name}
            subtitle={`正在归纳 ${readyDocs.length} 篇资料的主题脉络…`}
            iconNode={<KnowledgeBaseIcon name={knowledgeBase.name} id={knowledgeBase.id} size="md" />}
            liveProgress={kbGenerationProgress}
            onCancel={onCancelKbMindMap}
          />
        );
      }

      if (isLoadingKbMindMap) {
        return (
          <div className="flex flex-1 items-center justify-center gap-2 text-[13px] text-muted">
            <Loader2 size={15} className="animate-spin" />
            <span>正在读取整库概览导图…</span>
          </div>
        );
      }

      if (!kbMindMap || !kbLayout) {
        return (
          <div className="flex flex-1 flex-col items-center justify-center px-6 py-14 text-center">
            <div className="mb-5 flex items-center gap-3 opacity-85" aria-hidden="true">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-line-strong bg-surface text-ink shadow-xs">
                <GitFork size={18} strokeWidth={1.7} />
              </div>
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="h-px w-6 bg-line-strong" />
                  <span className="h-5 w-16 rounded-md border border-line bg-surface" />
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="h-px w-6 bg-line-strong" />
                  <span className="h-5 w-20 rounded-md border border-line bg-subtle/90" />
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="h-px w-6 bg-line-strong" />
                  <span className="h-5 w-14 rounded-md border border-line bg-surface" />
                </div>
              </div>
            </div>

            <h3 className="text-[15.5px] font-semibold text-ink">整库主题概览导图</h3>
            <p className="mt-1.5 max-w-[400px] text-[12.5px] leading-5 text-muted">
              跨文档归纳「{knowledgeBase.name}」的 {readyDocs.length} 份资料主题脉络；点击左侧具体文档则可查看单篇文档的深度章节拆解。
            </p>

            {kbGenerationError && (
              <div
                role="alert"
                className="mt-4 inline-flex max-w-[460px] items-center gap-2 rounded-xl border border-red-500/25 bg-red-500/[0.06] px-3.5 py-2 text-left text-[12px] text-red-700 dark:text-red-300"
              >
                <AlertCircle size={14} className="shrink-0" />
                <span>{kbGenerationError}</span>
              </div>
            )}

            {canWrite && (
              <button
                type="button"
                onClick={onGenerateKbMindMap}
                className="mt-5 inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-[13px] font-medium text-accent-fg transition-opacity hover:opacity-90"
              >
                <Sparkles size={14} />
                <span>生成整库概览导图</span>
              </button>
            )}
          </div>
        );
      }

      const isKbStale = kbMindMap.documentCount !== readyDocs.length;

      return (
        <>
          <div className="z-10 flex flex-wrap items-center justify-between gap-2.5 border-b border-line bg-surface/95 px-4 py-2.5 backdrop-blur-sm">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setSidebarOpen((v) => !v)}
                title={sidebarOpen ? '收起左侧文档栏' : '展开左侧文档栏'}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-canvas text-secondary transition-colors hover:bg-hover hover:text-ink"
              >
                {sidebarOpen ? <PanelLeftClose size={14} /> : <PanelLeftOpen size={14} />}
              </button>
              <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-ink">
                <Sparkles size={13.5} />
                <span>整库概览</span>
              </span>
              <span className="max-w-[420px] truncate text-[12px] text-secondary" title={kbMindMap.summary}>
                {kbMindMap.summary}
              </span>
              <span className="rounded-md bg-subtle px-1.5 py-0.5 font-mono text-[11px] text-muted">
                {kbMindMap.model}
              </span>
              {isKbStale && (
                <span className="rounded-md bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                  资料有更新，可重新生成
                </span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={handleOpenExportDialog}
                title="导出完整思维导图为 PNG / JPG 图片"
                className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-canvas px-2.5 text-[12px] text-secondary transition-colors hover:border-line-strong hover:bg-hover hover:text-ink"
              >
                <Download size={12.5} />
                <span>导出图片</span>
              </button>
              {canWrite && (
                <button
                  type="button"
                  onClick={onGenerateKbMindMap}
                  className="mr-1 inline-flex h-7 items-center gap-1 rounded-md border border-line-strong bg-canvas px-2.5 text-[12px] font-medium text-ink transition-colors hover:bg-hover"
                >
                  <RefreshCw size={12.5} />
                  <span>重新生成</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.55, Number((z - 0.1).toFixed(2))))}
                title="缩小"
                className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-canvas text-secondary hover:bg-hover hover:text-ink"
              >
                <Minus size={13} />
              </button>
              <span className="min-w-[42px] text-center font-mono text-[11.5px] tabular-nums text-secondary">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(1.5, Number((z + 0.1).toFixed(2))))}
                title="放大"
                className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-canvas text-secondary hover:bg-hover hover:text-ink"
              >
                <Plus size={13} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
                title="复位视图"
                className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-canvas px-2 text-[11.5px] text-secondary hover:bg-hover hover:text-ink"
              >
                <Maximize2 size={12} />
                <span>复位</span>
              </button>
            </div>
          </div>

          {kbGenerationError && (
            <div
              role="alert"
              className="border-b border-red-500/20 bg-red-500/[0.06] px-4 py-2 text-[12px] text-red-700 dark:text-red-300"
            >
              上次重新生成失败：{kbGenerationError}（当前仍展示已缓存导图）
            </div>
          )}

          <div
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            style={{
              backgroundImage: 'radial-gradient(circle, var(--border-line-strong) 1px, transparent 1px)',
              backgroundSize: '20px 20px',
            }}
            className={cn(
              'relative min-h-0 flex-1 overflow-auto select-none',
              isDraggingCanvas ? 'cursor-grabbing' : 'cursor-grab',
            )}
          >
            <div
              style={{
                width: kbLayout.totalWidth,
                height: kbLayout.totalHeight,
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                transformOrigin: '0 0',
              }}
              className="relative transition-transform duration-75"
            >
              <svg
                width={kbLayout.totalWidth}
                height={kbLayout.totalHeight}
                className="pointer-events-none absolute inset-0"
                aria-hidden="true"
              >
                {kbLayout.positionedTopics.map((branch) => (
                  <g key={branch.topic.id}>
                    <path
                      d={bezierPath(ROOT_X + ROOT_W, kbLayout.rootCenterY, branch.x, branch.centerY)}
                      fill="none"
                      stroke={branch.palette.stroke}
                      strokeWidth={1.8}
                      strokeOpacity={0.42}
                    />
                    {branch.positionedLeaves.map((item) => {
                      const isSelected = selectedDocId === item.leaf.doc.id;
                      return (
                        <path
                          key={item.leaf.key}
                          d={bezierPath(branch.x + TOPIC_W, branch.centerY, item.x, item.centerY)}
                          fill="none"
                          stroke={branch.palette.stroke}
                          strokeWidth={isSelected ? 2.2 : 1.35}
                          strokeOpacity={isSelected ? 0.9 : 0.35}
                        />
                      );
                    })}
                  </g>
                ))}
              </svg>

              {/* 根节点 */}
              <div
                style={{ left: ROOT_X, top: kbLayout.rootY, width: ROOT_W, height: ROOT_H }}
                className="absolute flex items-center gap-3 rounded-2xl border border-line-strong bg-surface px-4 shadow-sm"
              >
                <KnowledgeBaseIcon name={knowledgeBase.name} id={knowledgeBase.id} size="md" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px] font-semibold text-ink">{knowledgeBase.name}</div>
                  <div className="mt-0.5 text-[11.5px] tabular-nums text-muted">
                    {kbMindMap.topics.length} 个主题 · {readyDocs.length} 篇资料
                  </div>
                </div>
              </div>

              {/* 主题分支 + 文档叶子（支持一键钻取进单文档导图） */}
              {kbLayout.positionedTopics.map((branch) => (
                <div key={branch.topic.id}>
                  <div
                    style={{ left: branch.x, top: branch.y, width: TOPIC_W, minHeight: TOPIC_H }}
                    className={cn(
                      'group absolute flex flex-col justify-center rounded-xl border border-l-[3px] border-line-strong bg-surface px-3 py-2 shadow-xs transition-colors hover:bg-hover/60',
                      branch.palette.accentBorder,
                    )}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedNodes((prev) => ({
                            ...prev,
                            [branch.topic.id]: !prev[branch.topic.id],
                          }))
                        }
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                      >
                        <span className={cn('h-2 w-2 shrink-0 rounded-full', branch.palette.dot)} />
                        <span className="truncate text-[13px] font-semibold text-ink">
                          {branch.topic.title}
                        </span>
                        <span className="shrink-0 rounded-full bg-subtle px-1.5 py-0.5 text-[10.5px] tabular-nums text-secondary">
                          {branch.leaves.length}
                        </span>
                        {branch.collapsed ? (
                          <ChevronRight size={13} className="shrink-0 text-muted" />
                        ) : (
                          <ChevronDown size={13} className="shrink-0 text-muted" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          onAskQuestion(
                            `请围绕「${branch.topic.title}」这一主题，结合知识库《${knowledgeBase.name}》中的相关资料做系统梳理与总结。`,
                          )
                        }
                        title="围绕此主题向 AI 提问"
                        className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] text-muted opacity-0 transition-all group-hover:opacity-100 hover:bg-canvas hover:text-ink"
                      >
                        <MessageSquare size={11.5} />
                        <span>问问</span>
                      </button>
                    </div>
                    {branch.topic.summary && (
                      <div className="mt-0.5 line-clamp-1 text-[11px] text-muted">
                        {branch.topic.summary}
                      </div>
                    )}
                  </div>

                  {branch.positionedLeaves.map(({ leaf, x, y }) => {
                    const isSelected = selectedDocId === leaf.doc.id;
                    return (
                      <div
                        key={leaf.key}
                        style={{ left: x, top: y, width: LEAF_W, height: LEAF_H }}
                        className={cn(
                          'group/leaf absolute flex items-center gap-2 rounded-xl border px-2.5 text-left transition-all',
                          isSelected
                            ? 'border-ink/40 bg-subtle shadow-sm'
                            : 'border-line bg-surface hover:border-line-strong hover:bg-hover/50',
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => onSelectTarget(leaf.doc.id)}
                          title="点击展开这篇文档的深度知识导图"
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        >
                          <FileTypeIcon
                            mimeType={leaf.doc.mimeType}
                            sourceType={leaf.doc.sourceType}
                            title={leaf.doc.title}
                            size={20}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[12px] font-medium text-ink">
                              {leaf.doc.title}
                            </div>
                            <div className="truncate text-[10.5px] text-muted">
                              {leaf.subtopicTitle ? `${leaf.subtopicTitle} · ` : ''}
                              {leaf.doc.chunkCount} 切片
                            </div>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => onSelectTarget(leaf.doc.id)}
                          title="进入单篇文档导图"
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted opacity-0 transition-opacity group-hover/leaf:opacity-100 hover:bg-canvas hover:text-ink"
                        >
                          <GitFork size={12.5} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </>
      );
    }

    // 3. 单篇文档深度思维导图模式
    if (!activeDoc) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center px-6 py-14 text-center">
          <p className="text-[13.5px] font-medium text-ink">请从左侧选择一篇文档查看思维导图</p>
        </div>
      );
    }

    if (activeDoc.status !== 'ready') {
      return (
        <div className="flex flex-1 flex-col items-center justify-center px-6 py-14 text-center">
          <FileTypeIcon
            mimeType={activeDoc.mimeType}
            sourceType={activeDoc.sourceType}
            title={activeDoc.title}
            size={36}
          />
          <h3 className="mt-3 text-[15px] font-semibold text-ink">{activeDoc.title}</h3>
          <p className="mt-1.5 text-[12.5px] text-muted">
            {activeDoc.status === 'error'
              ? '该文档解析失败，无法生成知识导图。'
              : '该文档正在索引中，完成后将自动支持生成导图。'}
          </p>
        </div>
      );
    }

    if (isGeneratingActiveDoc) {
      return (
        <MindMapBuildingCanvas
          mode="document"
          title={activeDoc.title}
          subtitle={`正在深度拆解 ${activeDoc.chunkCount} 个切片的核心结构…`}
          iconNode={
            <FileTypeIcon
              mimeType={activeDoc.mimeType}
              sourceType={activeDoc.sourceType}
              title={activeDoc.title}
              size={30}
            />
          }
          liveProgress={activeDocProgress}
          onCancel={() => onCancelDocMindMap(activeDoc.id)}
        />
      );
    }

    if (isLoadingActiveDoc) {
      return (
        <div className="flex flex-1 items-center justify-center gap-2 text-[13px] text-muted">
          <Loader2 size={15} className="animate-spin" />
          <span>正在加载《{activeDoc.title}》的知识导图…</span>
        </div>
      );
    }

    if (!activeDocMindMap || !docLayout) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center px-6 py-14 text-center">
          <FileTypeIcon
            mimeType={activeDoc.mimeType}
            sourceType={activeDoc.sourceType}
            title={activeDoc.title}
            size={38}
          />
          <h3 className="mt-3.5 text-[15.5px] font-semibold text-ink">{activeDoc.title}</h3>
          <p className="mt-1.5 max-w-[380px] text-[12.5px] leading-5 text-muted">
            将整篇文档拆解为多层级知识脉络，支持点击节点直接溯源原文切片与追问。
          </p>

          {activeDocError && (
            <div
              role="alert"
              className="mt-4 inline-flex max-w-[460px] items-center gap-2 rounded-xl border border-red-500/25 bg-red-500/[0.06] px-3.5 py-2 text-left text-[12px] text-red-700 dark:text-red-300"
            >
              <AlertCircle size={14} className="shrink-0" />
              <span>{activeDocError}</span>
            </div>
          )}

          {canWrite && (
            <button
              type="button"
              onClick={() => onGenerateDocMindMap(activeDoc.id)}
              className="mt-5 inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-[13px] font-medium text-accent-fg transition-opacity hover:opacity-90"
            >
              <Sparkles size={14} />
              <span>{activeDocError ? '重试生成导图' : '生成文档知识导图'}</span>
            </button>
          )}
        </div>
      );
    }

    const isDocStale = activeDocMindMap.chunkCount !== activeDoc.chunkCount;
    const hasCollapsed = Object.values(collapsedNodes).some(Boolean);

    return (
      <>
        {/* 单文档导图顶栏 */}
        <div className="z-10 flex flex-wrap items-center justify-between gap-2.5 border-b border-line bg-surface/95 px-4 py-2.5 backdrop-blur-sm">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              title={sidebarOpen ? '收起左侧文档栏' : '展开左侧文档栏'}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-canvas text-secondary transition-colors hover:bg-hover hover:text-ink"
            >
              {sidebarOpen ? <PanelLeftClose size={14} /> : <PanelLeftOpen size={14} />}
            </button>
            <FileTypeIcon
              mimeType={activeDoc.mimeType}
              sourceType={activeDoc.sourceType}
              title={activeDoc.title}
              size={20}
            />
            <span className="max-w-[220px] truncate text-[13px] font-semibold text-ink" title={activeDoc.title}>
              {activeDocMindMap.rootTitle || activeDoc.title}
            </span>
            <span className="hidden max-w-[360px] truncate text-[12px] text-secondary xl:inline" title={activeDocMindMap.summary}>
              {activeDocMindMap.summary}
            </span>
            <span className="rounded-md bg-subtle px-1.5 py-0.5 font-mono text-[11px] text-muted">
              {activeDocMindMap.model}
            </span>
            {isDocStale && (
              <span className="rounded-md bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                文档已更新
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={handleOpenExportDialog}
              title="导出完整思维导图为 PNG / JPG 图片"
              className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-canvas px-2.5 text-[12px] text-secondary transition-colors hover:border-line-strong hover:bg-hover hover:text-ink"
            >
              <Download size={12.5} />
              <span>导出图片</span>
            </button>

            <button
              type="button"
              onClick={() => onSelectDoc(activeDoc.id)}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-canvas px-2.5 text-[12px] text-secondary transition-colors hover:border-line-strong hover:bg-hover hover:text-ink"
            >
              <Layers size={12.5} />
              <span>原文切片</span>
            </button>

            <button
              type="button"
              onClick={toggleCollapseAll}
              className="hidden h-7 items-center gap-1 rounded-md border border-line bg-canvas px-2 text-[11.5px] text-secondary transition-colors hover:bg-hover hover:text-ink sm:inline-flex"
            >
              <span>{hasCollapsed ? '全部展开' : '收起细节'}</span>
            </button>

            {canWrite && (
              <button
                type="button"
                onClick={() => onGenerateDocMindMap(activeDoc.id)}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-line-strong bg-canvas px-2.5 text-[12px] font-medium text-ink transition-colors hover:bg-hover"
              >
                <RefreshCw size={12.5} />
                <span>重新生成</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.1).toFixed(2))))}
              title="缩小"
              className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-canvas text-secondary hover:bg-hover hover:text-ink"
            >
              <Minus size={13} />
            </button>
            <span className="min-w-[42px] text-center font-mono text-[11.5px] tabular-nums text-secondary">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(1.6, Number((z + 0.1).toFixed(2))))}
              title="放大"
              className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-canvas text-secondary hover:bg-hover hover:text-ink"
            >
              <Plus size={13} />
            </button>
            <button
              type="button"
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              title="复位视图"
              className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-canvas px-2 text-[11.5px] text-secondary hover:bg-hover hover:text-ink"
            >
              <Maximize2 size={12} />
              <span>复位</span>
            </button>
          </div>
        </div>

        {activeDocError && (
          <div
            role="alert"
            className="border-b border-red-500/20 bg-red-500/[0.06] px-4 py-2 text-[12px] text-red-700 dark:text-red-300"
          >
            上次重新生成失败：{activeDocError}（当前仍展示已缓存导图）
          </div>
        )}

        {/* 单篇文档多层级思维导图点阵画布 */}
        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          style={{
            backgroundImage: 'radial-gradient(circle, var(--border-line-strong) 1px, transparent 1px)',
            backgroundSize: '20px 20px',
          }}
          className={cn(
            'relative min-h-0 flex-1 overflow-auto select-none',
            isDraggingCanvas ? 'cursor-grabbing' : 'cursor-grab',
          )}
        >
          <div
            style={{
              width: docLayout.totalWidth,
              height: docLayout.totalHeight,
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: '0 0',
            }}
            className="relative transition-transform duration-75"
          >
            {/* 贝塞尔曲线连接线 */}
            <svg
              width={docLayout.totalWidth}
              height={docLayout.totalHeight}
              className="pointer-events-none absolute inset-0"
              aria-hidden="true"
            >
              {docLayout.edges.map((edge) => (
                <path
                  key={edge.key}
                  d={bezierPath(edge.x1, edge.y1, edge.x2, edge.y2)}
                  fill="none"
                  stroke={edge.stroke}
                  strokeWidth={edge.strokeWidth}
                  strokeOpacity={edge.strokeOpacity}
                />
              ))}
            </svg>

            {/* 中心文档根节点 */}
            <div
              style={{
                left: docLayout.rootX,
                top: docLayout.rootY,
                width: docLayout.rootW,
                minHeight: docLayout.rootH,
              }}
              className="absolute flex flex-col justify-center rounded-2xl border-2 border-ink/25 bg-surface px-4 py-3 shadow-sm"
            >
              <div className="flex items-start gap-2.5">
                <FileTypeIcon
                  mimeType={activeDoc.mimeType}
                  sourceType={activeDoc.sourceType}
                  title={activeDoc.title}
                  size={24}
                  className="mt-0.5"
                />
                <div className="min-w-0 flex-1">
                  <div className="line-clamp-2 text-[13.5px] leading-snug font-semibold text-ink">
                    {activeDocMindMap.rootTitle || activeDoc.title}
                  </div>
                  <div className="mt-1 text-[11px] tabular-nums text-muted">
                    {activeDocMindMap.nodes.length} 大模块 · {activeDoc.chunkCount} 切片
                  </div>
                </div>
              </div>
            </div>

            {/* 递归渲染 1 / 2 / 3 级节点 */}
            {docLayout.items.map((item) => {
              const firstChunk = item.node.chunkIndices?.[0];
              const chunkLabel =
                item.node.chunkIndices && item.node.chunkIndices.length > 0
                  ? item.node.chunkIndices.length === 1
                    ? `#${item.node.chunkIndices[0]}`
                    : `#${item.node.chunkIndices[0]}~${item.node.chunkIndices[item.node.chunkIndices.length - 1]}`
                  : null;

              return (
                <div
                  key={item.node.id}
                  style={{
                    left: item.x,
                    top: item.y,
                    width: item.width,
                    minHeight: item.height,
                  }}
                  className={cn(
                    'group/node absolute flex flex-col justify-center rounded-xl border bg-surface px-3 py-2 transition-all hover:shadow-sm',
                    item.depth === 0
                      ? cn('border-l-[3px] border-line-strong shadow-xs', item.palette.accentBorder)
                      : item.depth === 1
                        ? 'border-line-strong/85 hover:border-line-strong'
                        : 'border-line bg-surface/95 hover:border-line-strong',
                  )}
                >
                  <div className="flex items-start justify-between gap-1.5">
                    <button
                      type="button"
                      onClick={() => onSelectDoc(activeDoc.id, firstChunk ? firstChunk - 1 : undefined)}
                      title="点击定位原文对应切片"
                      className="flex min-w-0 flex-1 items-start gap-1.5 text-left"
                    >
                      {item.depth <= 1 && (
                        <span
                          className={cn(
                            'mt-1.5 shrink-0 rounded-full',
                            item.depth === 0 ? 'h-2 w-2' : 'h-1.5 w-1.5 opacity-75',
                            item.palette.dot,
                          )}
                        />
                      )}
                      <span
                        className={cn(
                          'leading-snug text-ink',
                          item.depth === 0
                            ? 'text-[13px] font-semibold'
                            : item.depth === 1
                              ? 'text-[12.5px] font-medium'
                              : 'text-[12px] text-secondary group-hover/node:text-ink',
                        )}
                      >
                        {item.node.title}
                      </span>
                    </button>

                    <div className="flex shrink-0 items-center gap-0.5">
                      {chunkLabel && (
                        <button
                          type="button"
                          onClick={() => onSelectDoc(activeDoc.id, firstChunk ? firstChunk - 1 : undefined)}
                          title={`溯源原文切片 ${chunkLabel}`}
                          className="rounded px-1 py-0.5 font-mono text-[10px] text-muted transition-colors hover:bg-subtle hover:text-ink"
                        >
                          {chunkLabel}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          onAskQuestion(
                            `请结合文档《${activeDoc.title}》中关于「${item.node.title}」的内容，帮我详细展开讲解要点和实践细节。`,
                          )
                        }
                        title="针对此知识点向 AI 提问"
                        className="flex h-5 w-5 items-center justify-center rounded text-muted opacity-0 transition-opacity group-hover/node:opacity-100 hover:bg-hover hover:text-ink"
                      >
                        <MessageSquare size={11.5} />
                      </button>
                    </div>
                  </div>

                  {item.node.summary && (
                    <p className="mt-0.5 line-clamp-2 text-[11px] leading-4 text-muted">
                      {item.node.summary}
                    </p>
                  )}

                  {/* 右侧折叠/展开圆点开关 */}
                  {item.hasChildren && (
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedNodes((prev) => ({
                          ...prev,
                          [item.node.id]: !prev[item.node.id],
                        }))
                      }
                      title={item.collapsed ? `展开 ${item.descendantCount} 个子节点` : '折叠子节点'}
                      className={cn(
                        'absolute top-1/2 -right-3 flex h-5 min-w-5 -translate-y-1/2 items-center justify-center rounded-full border border-line-strong bg-canvas px-1 text-[10px] font-medium text-secondary shadow-xs transition-colors hover:border-ink/40 hover:text-ink',
                      )}
                    >
                      {item.collapsed ? (
                        <span className="tabular-nums">+{item.descendantCount}</span>
                      ) : (
                        <Minus size={10} />
                      )}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </>
    );
  };

  return (
    <div className="flex h-[calc(100vh-238px)] min-h-[540px] w-full overflow-hidden rounded-2xl border border-line bg-canvas">
      {/* 左侧轻量文档切换栏（顶部「整库概览」+ 下方每篇文档的深度导图） */}
      {sidebarOpen && (
        <aside className="flex w-[264px] shrink-0 flex-col border-r border-line bg-surface">
          {/* 顶部置顶：整库概览 */}
          <div className="border-b border-line p-2.5">
            <button
              type="button"
              onClick={() => onSelectTarget('kb')}
              className={cn(
                'flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors',
                isKbMode
                  ? 'bg-active text-ink shadow-[inset_0_0_0_1px_var(--border-line-strong)]'
                  : 'text-secondary hover:bg-hover hover:text-ink',
              )}
            >
              <KnowledgeBaseIcon name={knowledgeBase.name} id={knowledgeBase.id} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate text-[13px] font-semibold text-ink">整库概览</span>
                  {isGeneratingKbMindMap ? (
                    <Loader2 size={12.5} className="shrink-0 animate-spin text-secondary" />
                  ) : kbMindMap ? (
                    <CheckCircle2 size={13} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                  ) : null}
                </div>
                <div className="mt-0.5 truncate text-[11px] text-muted">
                  跨文档主题脉络 · {readyDocs.length} 篇
                </div>
              </div>
            </button>
          </div>

          {/* 单篇文档列表头 + 搜索 */}
          <div className="space-y-2 px-3 pt-3 pb-2">
            <div className="flex items-center justify-between text-[11.5px] font-medium text-muted">
              <span>单篇文档导图</span>
              <span className="tabular-nums">{documents.length}</span>
            </div>
            {documents.length > 5 && (
              <label className="relative block">
                <Search
                  size={12.5}
                  className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted"
                />
                <input
                  type="search"
                  value={sidebarSearch}
                  onChange={(event) => setSidebarSearch(event.target.value)}
                  placeholder="筛选文档…"
                  className="h-7.5 w-full rounded-lg border border-line bg-canvas pr-2.5 pl-7.5 text-[12px] text-ink outline-none focus:border-line-strong"
                />
              </label>
            )}
          </div>

          {/* 文档列表 */}
          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-3">
            {filteredSidebarDocs.length === 0 ? (
              <div className="px-2 py-8 text-center text-[12px] text-muted">
                {documents.length === 0 ? '暂无资料' : '未找到匹配文档'}
              </div>
            ) : (
              filteredSidebarDocs.map((doc) => {
                const isSelected = activeTargetId === doc.id;
                const isGen = Boolean(generatingDocMindMapIds[doc.id]);
                const genPct = docMindMapProgresses[doc.id]?.progress;
                const hasCached =
                  Boolean(docMindMaps[doc.id]) || docMindMapStatuses[doc.id]?.status === 'ready';

                return (
                  <button
                    key={doc.id}
                    type="button"
                    onClick={() => onSelectTarget(doc.id)}
                    className={cn(
                      'group flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left transition-colors',
                      isSelected
                        ? 'bg-active text-ink shadow-[inset_0_0_0_1px_var(--border-line-strong)]'
                        : 'text-secondary hover:bg-hover hover:text-ink',
                    )}
                  >
                    <FileTypeIcon
                      mimeType={doc.mimeType}
                      sourceType={doc.sourceType}
                      title={doc.title}
                      size={20}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12.5px] font-medium text-ink" title={doc.title}>
                        {doc.title}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-muted">
                        <span className="tabular-nums">{doc.chunkCount} 切片</span>
                        {doc.status !== 'ready' ? (
                          <span>· {doc.status === 'error' ? '解析失败' : '索引中'}</span>
                        ) : isGen ? (
                          <span className="tabular-nums text-ink">
                            · 生成中{genPct ? ` ${genPct}%` : '…'}
                          </span>
                        ) : hasCached ? (
                          <span>· 已生成</span>
                        ) : null}
                      </div>
                    </div>
                    <div className="shrink-0">
                      {isGen ? (
                        <Loader2 size={13} className="animate-spin text-ink" />
                      ) : hasCached ? (
                        <CheckCircle2 size={13} className="text-emerald-600 dark:text-emerald-400" />
                      ) : doc.status === 'ready' ? (
                        <Sparkles
                          size={12.5}
                          className="text-muted/50 opacity-0 transition-opacity group-hover:opacity-100"
                        />
                      ) : null}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>
      )}

      {/* 右侧交互大画布 */}
      <div className="flex min-w-0 flex-1 flex-col bg-canvas">
        {!sidebarOpen && (isKbMode ? !kbMindMap : !activeDocMindMap) && (
          <div className="flex items-center border-b border-line bg-surface/95 px-4 py-2">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-line bg-canvas px-2.5 text-[12px] text-secondary hover:bg-hover hover:text-ink"
            >
              <PanelLeftOpen size={13.5} />
              <span>展开文档列表</span>
            </button>
          </div>
        )}
        {renderRightStage()}
      </div>

      {/* 导出完整思维导图图片配置弹窗 */}
      <Dialog
        visible={exportDialogOpen}
        header="导出完整思维导图"
        width={440}
        confirmBtn={{
          content: isExportingImage ? '正在导出…' : `导出 ${exportFormat.toUpperCase()}`,
          loading: isExportingImage,
          disabled: isExportingImage,
          onClick: () => void handleConfirmExportImage(),
        }}
        cancelBtn="取消"
        onClose={() => {
          if (!isExportingImage) setExportDialogOpen(false);
        }}
      >
        <div className="space-y-4 py-1">
          {/* 图片格式选择 */}
          <div className="space-y-1.5">
            <div className="text-[12.5px] font-medium text-ink">导出格式</div>
            <div className="grid grid-cols-2 gap-2.5">
              {(
                [
                  { id: 'png', label: 'PNG', desc: '无损高清 · 适合存档与文档插入' },
                  { id: 'jpg', label: 'JPG', desc: '体积更小 · 适合群聊与社媒分享' },
                ] as const
              ).map((item) => {
                const selected = exportFormat === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setExportFormat(item.id)}
                    className={cn(
                      'flex flex-col items-start rounded-xl border px-3 py-2.5 text-left transition-colors',
                      selected
                        ? 'border-ink bg-subtle/80 text-ink'
                        : 'border-line bg-canvas text-secondary hover:border-line-strong hover:bg-hover/50',
                    )}
                  >
                    <span className="text-[13px] font-semibold text-ink">{item.label}</span>
                    <span className="mt-0.5 text-[11px] text-muted">{item.desc}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 水印开关与自定义文字 */}
          <div className="space-y-2.5 rounded-xl border border-line bg-surface/60 p-3.5">
            <label className="flex cursor-pointer items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={exportEnableWatermark}
                  onChange={(event) => setExportEnableWatermark(event.target.checked)}
                  className="h-4 w-4 rounded border-line-strong accent-ink"
                />
                <span className="text-[13px] font-medium text-ink">添加水印</span>
              </div>
              <span className="text-[11px] text-muted">斜向浅色平铺 + 右下角角标</span>
            </label>

            {exportEnableWatermark && (
              <div className="space-y-1">
                <input
                  type="text"
                  value={exportWatermarkText}
                  onChange={(event) => setExportWatermarkText(event.target.value)}
                  maxLength={60}
                  placeholder={`默认：${knowledgeBase.name}`}
                  className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-[13px] text-ink outline-none focus:border-ink/60"
                />
              </div>
            )}
          </div>

          <p className="text-[11.5px] leading-5 text-muted">
            无论当前画布是否缩放、拖拽或折叠节点，都会自动展开全部层级并导出整张高清思维导图（2× 分辨率）。
          </p>

          {exportError && (
            <div
              role="alert"
              className="rounded-lg border border-red-500/25 bg-red-500/[0.06] px-3 py-2 text-[12px] text-red-700 dark:text-red-300"
            >
              {exportError}
            </div>
          )}
        </div>
      </Dialog>
    </div>
  );
}
