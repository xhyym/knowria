import { ArrowUpRight, Database, Loader2, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Tag } from 'tdesign-react';
import { api } from '../../lib/api';
import type { GlobalModelSettings, KnowledgeBase } from '../../types/workspace';
import { KnowledgeBaseIcon } from '../icons/KnowledgeBaseIcon';

interface KnowledgeOpsViewProps {
  knowledgeBases: KnowledgeBase[];
  globalSettings: GlobalModelSettings;
  canWrite: boolean;
  onRefreshKnowledgeBases: () => Promise<void>;
  onOpenKnowledgeConfig: (kbId: string) => void;
  onNotify: (message: string) => void;
}

const RETRIEVAL_MODE_LABELS: Record<string, string> = {
  hybrid: '混合检索',
  vector: '纯向量',
  keyword: '关键词',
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

  const handleReindex = async (kb: KnowledgeBase) => {
    if (!canWrite || reindexingId) return;
    setReindexingId(kb.id);
    try {
      await api.reindexKnowledgeBase(kb.id);
      onNotify(`已提交「${kb.name}」的重建索引任务，可在任务中心查看进度。`);
      await onRefreshKnowledgeBases();
    } catch (error) {
      onNotify(error instanceof Error ? error.message : '提交重建索引任务失败');
    } finally {
      setReindexingId(null);
    }
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
      <div className="w-full space-y-5">
        <div>
          <h1 className="text-heading font-semibold text-ink">知识库运维总览</h1>
          <p className="mt-1 text-body text-muted">
            统一排查当前工作区下各知识库的 Embedding 模型、向量维度、Reranker 覆写策略与切分参数，支持单库一键重建索引。
          </p>
        </div>

        {knowledgeBases.length === 0 ? (
          <div className="rounded-xl border border-line bg-surface px-6 py-12 text-center">
            <Database size={28} className="mx-auto text-muted" />
            <p className="mt-3 text-body font-medium text-ink">当前工作区暂无知识库</p>
            <p className="mt-1 text-body-sm text-muted">
              返回工作台的「知识库」页面创建第一个知识库并上传文档。
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-line bg-surface">
            <table className="w-full min-w-[780px] border-collapse text-left text-body-sm">
              <thead>
                <tr className="border-b border-line bg-subtle/50 text-label text-muted">
                  <th className="px-4 py-3 font-medium">知识库</th>
                  <th className="px-4 py-3 font-medium">文档 / 切片</th>
                  <th className="px-4 py-3 font-medium">Embedding（维度）</th>
                  <th className="px-4 py-3 font-medium">Reranker</th>
                  <th className="px-4 py-3 font-medium">切分与召回</th>
                  <th className="px-4 py-3 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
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
                    <tr key={kb.id} className="transition-colors hover:bg-subtle/35">
                      <td className="px-4 py-3.5 align-top">
                        <div className="flex items-start gap-2.5">
                          <KnowledgeBaseIcon name={kb.name} id={kb.id} icon={kb.icon} size="sm" className="mt-0.5" />
                          <div className="min-w-0">
                            <div className="font-medium text-ink">{kb.name}</div>
                            {kb.description && (
                              <div className="mt-0.5 max-w-[200px] truncate text-label text-muted">
                                {kb.description}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3.5 align-top tabular-nums text-secondary">
                        <div>{kb.documentCount} 篇文档</div>
                        <div className="mt-0.5 text-label text-muted">{kb.chunkCount} 个切片</div>
                      </td>
                      <td className="px-4 py-3.5 align-top">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-body-sm text-ink">{embModel}</span>
                          <Tag size="small" variant="light">
                            {kb.rag.useGlobalEmbedding ? '全局' : '独立'}
                          </Tag>
                        </div>
                        <div className="mt-0.5 text-label tabular-nums text-muted">
                          维度：{embDim > 0 ? `${embDim}d` : '默认'}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 align-top">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-body-sm text-ink">{rerankModel}</span>
                          <Tag size="small" variant="light">
                            {kb.rag.useGlobalReranker ? '全局' : '独立'}
                          </Tag>
                        </div>
                      </td>
                      <td className="px-4 py-3.5 align-top text-label tabular-nums text-secondary">
                        <div>{RETRIEVAL_MODE_LABELS[kb.rag.retrievalMode] ?? kb.rag.retrievalMode} · Top {kb.rag.topK}</div>
                        <div className="mt-0.5 text-muted">
                          切分 {kb.rag.chunkSize} / 重叠 {kb.rag.chunkOverlap}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-right align-top">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {canWrite && (
                            <button
                              type="button"
                              disabled={reindexingId !== null}
                              onClick={() => void handleReindex(kb)}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-line-strong bg-canvas px-2.5 text-label text-secondary transition-colors hover:bg-hover hover:text-ink disabled:opacity-50"
                            >
                              {reindexingId === kb.id ? (
                                <Loader2 size={12.5} className="animate-spin" />
                              ) : (
                                <RefreshCw size={12.5} />
                              )}
                              <span>重建索引</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onOpenKnowledgeConfig(kb.id)}
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-line-strong bg-canvas px-2.5 text-label text-ink transition-colors hover:bg-hover"
                          >
                            <span>调优</span>
                            <ArrowUpRight size={12.5} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
