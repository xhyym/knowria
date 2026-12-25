import { useState } from 'react';
import { ArrowUpRight, Loader2, RefreshCw, Search, SlidersHorizontal } from 'lucide-react';
import { confirmAction } from '../ui/ConfirmDialogHost';
import { api } from '../../lib/api';
import type { GlobalModelSettings, KnowledgeBase } from '../../types/workspace';
import { KnowledgeBaseIcon } from '../icons/KnowledgeBaseIcon';

interface KnowledgeOpsViewProps {
  knowledgeBases: KnowledgeBase[];
  globalSettings: GlobalModelSettings;
  canWrite: boolean;
  onRefreshKnowledgeBases: () => Promise<void>;
  onOpenKnowledgeConfig: (kbId: string) => void;
  onNotify: (message: string, variant?: 'success' | 'error' | 'info') => void;
}

const RETRIEVAL_MODE_LABELS: Record<string, string> = {
  hybrid: '关键词 + 语义混合',
  vector: '纯语义检索',
  keyword: '纯关键词检索',
};

export function KnowledgeOpsView({
  knowledgeBases,
  globalSettings,
  canWrite,
  onRefreshKnowledgeBases,
  onOpenKnowledgeConfig,
  onNotify,
}: KnowledgeOpsViewProps) {
  const [reindexingId, setReindexingId] = useState<string | null>(null);
  const totalDocs = knowledgeBases.reduce((sum, kb) => sum + kb.documentCount, 0);
  const totalChunks = knowledgeBases.reduce((sum, kb) => sum + kb.chunkCount, 0);

  const handleReindex = async (kb: KnowledgeBase) => {
    if (!canWrite || reindexingId) return;
    const ok = await confirmAction({
      title: `重建「${kb.name}」的检索索引？`,
      description: '会用当前的向量模型和分段设置重新处理库内资料。重建期间原文不会删除，只是索引更新需要一点时间。',
      confirmText: '开始重建',
      danger: false,
    });
    if (!ok) return;
    setReindexingId(kb.id);
    try {
      await api.reindexKnowledgeBase(kb.id);
      onNotify(`已开始为「${kb.name}」重建索引，进度可在「后台任务」中查看`, 'success');
      await onRefreshKnowledgeBases();
    } catch (error) {
      onNotify(error instanceof Error ? error.message : '提交重建索引任务失败', 'error');
    } finally {
      setReindexingId(null);
    }
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-canvas px-6 py-5">
      <div className="mx-auto w-full max-w-[820px] space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-heading-sm font-semibold text-ink">知识库索引</h2>
            <p className="mt-1 text-body-sm text-muted">查看每个知识库的检索模型与分段设置，换过模型后在这里一键重建索引。</p>
          </div>
          <div className="text-caption text-muted">
            共 <strong className="text-ink">{knowledgeBases.length}</strong> 个知识库 · {totalDocs} 篇资料 · {totalChunks.toLocaleString()} 个分段
          </div>
        </div>

        {knowledgeBases.length === 0 ? (
          <div className="flex flex-col items-center rounded-2xl border border-dashed border-line-strong px-6 py-14 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-soft text-brand-fg">
              <Search size={20} />
            </span>
            <p className="mt-3 text-body font-semibold text-ink">还没有知识库</p>
            <p className="mt-1 text-body-sm text-muted">先到「知识库」页面创建知识库并上传资料。</p>
          </div>
        ) : (
          <div className="space-y-3">
            {knowledgeBases.map((kb) => {
              const embModel = kb.rag.useGlobalEmbedding
                ? globalSettings.embedding.model || '未配置'
                : kb.rag.embedding.model || '未配置';
              const embDim = kb.rag.useGlobalEmbedding
                ? globalSettings.embedding.dimensions
                : kb.rag.embedding.dimensions;
              const rerankModel = kb.rag.useGlobalReranker
                ? globalSettings.reranker.model || '未启用'
                : kb.rag.reranker.model || '未启用';

              return (
                <div key={kb.id} className="rounded-2xl border border-line bg-surface p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <KnowledgeBaseIcon name={kb.name} id={kb.id} icon={kb.icon} size="md" className="shrink-0" />
                      <div className="min-w-0">
                        <h3 className="truncate text-body-lg font-semibold text-ink">{kb.name}</h3>
                        <p className="mt-0.5 text-body-sm text-muted">
                          {kb.documentCount} 篇资料 · {kb.chunkCount.toLocaleString()} 个分段
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {canWrite && (
                        <button
                          type="button"
                          disabled={reindexingId !== null}
                          onClick={() => void handleReindex(kb)}
                          className="mc-btn mc-btn-secondary mc-btn-sm"
                        >
                          {reindexingId === kb.id ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                          <span>重建索引</span>
                        </button>
                      )}
                      <button type="button" onClick={() => onOpenKnowledgeConfig(kb.id)} className="mc-btn mc-btn-secondary mc-btn-sm">
                        <SlidersHorizontal size={13} />
                        <span>检索设置</span>
                        <ArrowUpRight size={12} />
                      </button>
                    </div>
                  </div>

                  <div className="mt-4 grid gap-x-6 gap-y-2.5 rounded-xl bg-subtle/45 px-4 py-3 sm:grid-cols-2">
                    <div className="flex items-center justify-between gap-3 text-body-sm">
                      <span className="shrink-0 text-muted">向量模型</span>
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate font-medium text-ink" title={embModel}>{embModel}</span>
                        {embDim > 0 && <span className="shrink-0 text-caption text-muted">({embDim} 维)</span>}
                        {!kb.rag.useGlobalEmbedding && <span className="shrink-0 rounded bg-brand-soft px-1.5 py-0.5 text-caption text-brand-fg">单独设置</span>}
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-3 text-body-sm">
                      <span className="shrink-0 text-muted">结果重排</span>
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate font-medium text-ink" title={rerankModel}>{rerankModel}</span>
                        {!kb.rag.useGlobalReranker && <span className="shrink-0 rounded bg-brand-soft px-1.5 py-0.5 text-caption text-brand-fg">单独设置</span>}
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-3 text-body-sm">
                      <span className="shrink-0 text-muted">检索方式</span>
                      <span className="text-secondary">
                        {RETRIEVAL_MODE_LABELS[kb.rag.retrievalMode] ?? kb.rag.retrievalMode} · 取前 {kb.rag.topK} 条
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3 text-body-sm">
                      <span className="shrink-0 text-muted">分段规则</span>
                      <span className="text-secondary">每段 {kb.rag.chunkSize} 字 · 重叠 {kb.rag.chunkOverlap} 字</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
