import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  FileSearch,
  GitBranch,
  Layers,
  Scissors,
  UploadCloud,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { cn } from '../../lib/cn';
import type { KnowledgeBase } from '../../types/workspace';

export interface ActiveIngestionProgress {
  active: boolean;
  label: string;
  progress?: number; // 0-100
  fileCount?: number;
  completedCount?: number;
}

interface IngestionPipelineFlowProps {
  knowledgeBase: KnowledgeBase;
  ingestion: ActiveIngestionProgress;
  onJumpToConfig: () => void;
}

const RETRIEVAL_LABELS: Record<string, string> = {
  hybrid: '向量 + 全文混合',
  vector: '纯向量检索',
  keyword: '关键词全文',
};

function resolveActiveStageIndex(ingestion: ActiveIngestionProgress): number {
  if (!ingestion.active) return -1;
  const text = ingestion.label;
  const pct = ingestion.progress ?? 0;
  if (text.includes('上传') || pct < 15) return 0;
  if (text.includes('解析') || text.includes('抓取') || pct < 40) return 1;
  if (text.includes('切片') || pct < 65) return 2;
  if (text.includes('向量') || text.includes('重建') || pct < 92) return 3;
  return 4;
}

/** ProcessOn 风格的可视化 RAG 入库与检索流水线图 */
export function IngestionPipelineFlow({
  knowledgeBase,
  ingestion,
  onJumpToConfig,
}: IngestionPipelineFlowProps) {
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    if (ingestion.active) {
      setIsOpen(true);
    }
  }, [ingestion.active]);

  const activeStage = resolveActiveStageIndex(ingestion);
  const embLabel = knowledgeBase.rag.useGlobalEmbedding
    ? '全局默认向量'
    : `${knowledgeBase.rag.embedding.model || '独立模型'}${knowledgeBase.rag.embedding.dimensions ? ` · ${knowledgeBase.rag.embedding.dimensions}d` : ''}`;
  const rerankLabel = knowledgeBase.rag.useGlobalReranker
    ? '全局重排'
    : knowledgeBase.rag.reranker.model || '未启用重排';

  const stages = [
    {
      step: '01',
      title: '原件接收',
      detail: '支持多模态 · ≤25MB',
      icon: UploadCloud,
      clickable: false,
    },
    {
      step: '02',
      title: '多模态解析',
      detail: 'PDF / OCR / 语音转写',
      icon: FileSearch,
      clickable: false,
    },
    {
      step: '03',
      title: '语义切片',
      detail: `${knowledgeBase.rag.chunkSize} 字 / 重叠 ${knowledgeBase.rag.chunkOverlap}`,
      icon: Scissors,
      clickable: true,
    },
    {
      step: '04',
      title: '向量计算',
      detail: embLabel,
      icon: Cpu,
      clickable: true,
    },
    {
      step: '05',
      title: '混合索引就绪',
      detail: `${RETRIEVAL_LABELS[knowledgeBase.rag.retrievalMode] ?? '混合'} · ${rerankLabel}`,
      icon: Layers,
      clickable: true,
    },
  ];

  return (
    <section className="overflow-hidden rounded-xl border border-line bg-surface">
      {/* 折叠摘要条 */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors hover:bg-hover/60"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-subtle text-ink">
            <GitBranch size={13.5} strokeWidth={1.9} />
          </span>
          <span className="text-[12.5px] font-medium text-ink">
            {ingestion.active ? '实时入库流水线' : '知识处理流水线（RAG 链路图）'}
          </span>
          {ingestion.active ? (
            <span className="inline-flex items-center gap-1.5 truncate rounded-full bg-ink px-2.5 py-0.5 text-[11px] font-medium text-canvas">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-canvas" />
              <span className="truncate">{ingestion.label}</span>
            </span>
          ) : (
            <span className="hidden truncate text-[12px] text-muted sm:inline">
              切片 {knowledgeBase.rag.chunkSize} · {embLabel} · Top-{knowledgeBase.rag.topK}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5 text-[12px] text-muted">
          <span>{isOpen ? '收起流程图' : '展开流程图'}</span>
          {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </div>
      </button>

      {/* 展开后的节点连线流程图 */}
      {isOpen && (
        <div className="border-t border-line bg-canvas/70 px-4 py-4">
          <div className="overflow-x-auto pb-1">
            <div className="flex min-w-[740px] items-center justify-between gap-1">
              {stages.map((stage, idx) => {
                const Icon = stage.icon;
                const isDone = ingestion.active && activeStage > idx;
                const isCurrent = ingestion.active && activeStage === idx;
                const connectorLit = ingestion.active && activeStage > idx;
                const connectorFlowing = ingestion.active && activeStage === idx + 1;

                return (
                  <div key={stage.step} className="flex min-w-0 flex-1 items-center">
                    <button
                      type="button"
                      disabled={!stage.clickable}
                      onClick={() => stage.clickable && onJumpToConfig()}
                      title={stage.clickable ? '点击前往调整此阶段参数' : undefined}
                      className={cn(
                        'relative flex min-w-0 flex-1 flex-col rounded-xl border px-3 py-2.5 text-left transition-all',
                        isCurrent
                          ? 'border-ink bg-surface shadow-[0_0_0_3px_rgba(24,24,27,0.08)] dark:shadow-[0_0_0_3px_rgba(255,255,255,0.08)]'
                          : isDone
                            ? 'border-line-strong bg-surface'
                            : 'border-line bg-surface/85',
                        stage.clickable && 'cursor-pointer hover:border-line-strong hover:bg-surface',
                      )}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            className={cn(
                              'inline-flex h-6 w-6 items-center justify-center rounded-md',
                              isCurrent
                                ? 'bg-accent text-accent-fg'
                                : 'bg-subtle text-secondary',
                            )}
                          >
                            {isDone ? (
                              <CheckCircle2 size={13.5} className="text-ink" />
                            ) : (
                              <Icon size={13.5} strokeWidth={1.85} />
                            )}
                          </span>
                          <span className="text-[12.5px] font-semibold text-ink">
                            {stage.title}
                          </span>
                        </span>
                        <span className="font-mono text-[10.5px] text-muted">{stage.step}</span>
                      </div>
                      <div className="mt-1.5 truncate text-[11px] text-muted">
                        {stage.detail}
                      </div>
                    </button>

                    {/* 节点间的 ProcessOn 风格流光连线 */}
                    {idx < stages.length - 1 && (
                      <div className="relative mx-1 flex w-8 shrink-0 items-center justify-center">
                        <svg width="32" height="16" viewBox="0 0 32 16" fill="none" aria-hidden="true">
                          <path
                            d="M1 8H28"
                            stroke="currentColor"
                            strokeWidth="1.4"
                            strokeDasharray={connectorFlowing ? '3 3' : undefined}
                            className={cn(
                              connectorLit || connectorFlowing
                                ? 'text-ink'
                                : 'text-line-strong',
                              connectorFlowing && 'animate-pulse',
                            )}
                          />
                          <path
                            d="M24 4.5L28.5 8L24 11.5"
                            stroke="currentColor"
                            strokeWidth="1.4"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            className={cn(
                              connectorLit || connectorFlowing
                                ? 'text-ink'
                                : 'text-line-strong',
                            )}
                          />
                          {isCurrent && (
                            <circle cx="14" cy="8" r="2.5" className="animate-ping fill-ink/60" />
                          )}
                        </svg>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {ingestion.active && ingestion.progress !== undefined && (
            <div className="mt-3 flex items-center gap-3">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-subtle">
                <div
                  className="h-full rounded-full bg-accent transition-all duration-300"
                  style={{ width: `${Math.max(4, Math.min(100, ingestion.progress))}%` }}
                />
              </div>
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-secondary">
                {Math.round(ingestion.progress)}%
              </span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
