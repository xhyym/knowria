import { ArrowRight } from 'lucide-react';
import { cn } from '../../lib/cn';
import type {
  AdminSection,
  BackgroundTask,
  GlobalModelSettings,
  KnowledgeBase,
  WorkspaceRecord,
} from '../../types/workspace';
import { AdminModuleIcon, type AdminIconKind } from '../icons/AdminIcons';

interface AdminOverviewViewProps {
  workspaces: WorkspaceRecord[];
  activeWorkspaceId: string;
  knowledgeBases: KnowledgeBase[];
  noteCount: number;
  backgroundTasks: BackgroundTask[];
  globalSettings: GlobalModelSettings;
  canManageInstance: boolean;
  onNavigateAdmin: (section: AdminSection) => void;
}

export function AdminOverviewView({
  workspaces,
  activeWorkspaceId,
  knowledgeBases,
  noteCount,
  backgroundTasks,
  globalSettings,
  canManageInstance,
  onNavigateAdmin,
}: AdminOverviewViewProps) {
  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0];
  const totalDocs = knowledgeBases.reduce((sum, kb) => sum + kb.documentCount, 0);
  const totalChunks = knowledgeBases.reduce((sum, kb) => sum + kb.chunkCount, 0);
  const runningTasks = backgroundTasks.filter(
    (t) => t.status === 'queued' || t.status === 'running',
  ).length;
  const failedTasks = backgroundTasks.filter((t) => t.status === 'failed').length;
  const customEmbeddingKbs = knowledgeBases.filter((kb) => !kb.rag.useGlobalEmbedding).length;

  const stats: Array<{
    label: string;
    value: string;
    hint: string;
    iconKind: AdminIconKind;
    target: AdminSection;
  }> = [
    {
      label: '工作区总数',
      value: String(workspaces.length),
      hint: activeWorkspace ? `当前：${activeWorkspace.name}` : '本地空间',
      iconKind: 'workspace',
      target: 'workspace',
    },
    {
      label: '知识库 / 文档',
      value: `${knowledgeBases.length} / ${totalDocs}`,
      hint: `共 ${totalChunks} 个向量切片 · ${customEmbeddingKbs} 个独立模型库`,
      iconKind: 'knowledge',
      target: 'knowledge-ops',
    },
    {
      label: '笔记沉淀',
      value: String(noteCount),
      hint: '支持一键入库参与检索',
      iconKind: 'notes',
      target: 'knowledge-ops',
    },
    {
      label: '后台任务',
      value: runningTasks > 0 ? `${runningTasks} 进行中` : '空闲',
      hint: failedTasks > 0 ? `${failedTasks} 条失败待处理` : `最近记录 ${backgroundTasks.length} 条`,
      iconKind: 'tasks',
      target: 'tasks',
    },
  ];

  const serviceCards: Array<{
    label: string;
    badge: string;
    model: string;
    detail: string;
    configured: boolean;
    iconKind: AdminIconKind;
  }> = [
    {
      label: '默认对话模型',
      badge: 'Chat',
      model: globalSettings.chat.model || '尚未配置',
      detail: globalSettings.chat.baseUrl || '未填写端点',
      configured: Boolean(globalSettings.chat.model && globalSettings.chat.baseUrl),
      iconKind: 'chat-model',
    },
    {
      label: '全局向量模型',
      badge: 'Embedding',
      model: globalSettings.embedding.model || '尚未配置',
      detail: `向量维度：${globalSettings.embedding.dimensions || '模型默认'}`,
      configured: Boolean(globalSettings.embedding.model && globalSettings.embedding.baseUrl),
      iconKind: 'embedding-model',
    },
    {
      label: '全局重排模型',
      badge: 'Reranker',
      model: globalSettings.reranker.model || '尚未配置',
      detail: globalSettings.reranker.baseUrl || '未填写端点',
      configured: Boolean(globalSettings.reranker.model && globalSettings.reranker.baseUrl),
      iconKind: 'reranker-model',
    },
  ];

  const shortcuts: Array<{
    section: AdminSection;
    title: string;
    description: string;
    iconKind: AdminIconKind;
    tag?: string;
    tagTone?: string;
    adminOnly?: boolean;
  }> = [
    {
      section: 'channels',
      title: 'MCP 扩展与对外接入',
      description: '按场景接入办公（飞书/钉钉/企微）、财务、法务、教育等 MCP 扩展，并签发 API Key 对外开放知识库。',
      iconKind: 'channels',
      tag: '双向 MCP',
      tagTone: 'bg-teal-500/12 text-teal-700 dark:text-teal-300',
    },
    {
      section: 'models',
      title: '全局模型与多模态服务',
      description: `对话：${globalSettings.chat.model || '未配置'} · 向量：${globalSettings.embedding.model || '未配置'} · 重排：${globalSettings.reranker.model || '未配置'}`,
      iconKind: 'models',
      adminOnly: true,
    },
    {
      section: 'knowledge-ops',
      title: '知识库运维总览',
      description: '按库查看 Embedding 维度、切分策略与 Reranker 配置，一键触发重建索引。',
      iconKind: 'knowledge',
    },
    {
      section: 'storage',
      title: '文件存储与对象迁移',
      description: '管理本地目录与 S3 / COS / OSS / R2 / MinIO 对象存储，支持存量文件安全迁移。',
      iconKind: 'storage',
      adminOnly: true,
    },
    {
      section: 'harness',
      title: 'Agent 运行审计与恢复',
      description: '追溯每轮 AI 工具调用、审批确认记录与引用校验结果，支持中断恢复。',
      iconKind: 'harness',
    },
    {
      section: 'workspace',
      title: '团队成员、权限与多端同步',
      description: '管理工作区成员角色（Owner/Admin/Member/Viewer）、邀请码与跨设备同步冲突。',
      iconKind: 'workspace',
    },
  ];

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
      <div className="w-full space-y-6">
        <div className="flex items-center gap-3">
          <AdminModuleIcon kind="overview" size={40} />
          <div>
            <h1 className="text-heading font-semibold text-ink">系统概览</h1>
            <p className="mt-0.5 text-body text-muted">
              统一管理 Knowria 的模型端点、知识库索引、企业 IM 渠道、存储迁移与运行审计。
            </p>
          </div>
        </div>

        {/* 关键指标卡 */}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-3.5">
          {stats.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => onNavigateAdmin(item.target)}
              className="group rounded-xl border border-line bg-surface p-4 text-left transition-all hover:border-line-strong hover:bg-subtle/35"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-body-sm font-medium text-secondary">{item.label}</span>
                <AdminModuleIcon
                  kind={item.iconKind}
                  size={30}
                  className="transition-transform duration-150 group-hover:scale-105"
                />
              </div>
              <div className="mt-2.5 text-display-sm font-semibold tabular-nums text-ink">
                {item.value}
              </div>
              <div className="mt-1 truncate text-label text-muted">{item.hint}</div>
            </button>
          ))}
        </div>

        {/* 当前全局模型配置摘要 */}
        <section className="rounded-xl border border-line bg-surface p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <AdminModuleIcon kind="models" size={34} />
              <div>
                <h2 className="text-body-lg font-semibold text-ink">当前全局服务状态</h2>
                <p className="mt-0.5 text-body-sm text-muted">
                  个人本地版默认基于 SQLite 运行；公司私有化部署可通过环境变量切换为 PostgreSQL + OIDC。
                </p>
              </div>
            </div>
            {canManageInstance && (
              <button
                type="button"
                onClick={() => onNavigateAdmin('models')}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-canvas px-3 text-body-sm font-medium text-ink transition-colors hover:bg-hover"
              >
                <span>配置模型端点</span>
                <ArrowRight size={13.5} />
              </button>
            )}
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {serviceCards.map((service) => (
              <div
                key={service.badge}
                className="rounded-xl border border-line bg-canvas p-3.5 transition-colors hover:border-line-strong"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AdminModuleIcon kind={service.iconKind} size={26} />
                    <span className="text-label font-medium text-secondary">
                      {service.label}
                    </span>
                  </div>
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-caption font-medium',
                      service.configured
                        ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                        : 'bg-amber-500/12 text-amber-700 dark:text-amber-300',
                    )}
                  >
                    <span
                      className={cn(
                        'h-1.5 w-1.5 rounded-full',
                        service.configured ? 'bg-emerald-500' : 'bg-amber-500',
                      )}
                    />
                    <span>{service.configured ? '已就绪' : '待配置'}</span>
                  </span>
                </div>
                <div className="mt-2.5 truncate font-mono text-body font-medium text-ink">
                  {service.model}
                </div>
                <div className="mt-0.5 truncate text-label text-muted">{service.detail}</div>
              </div>
            ))}
          </div>
        </section>

        {/* 功能快捷入口 */}
        <div>
          <h2 className="mb-3 text-body font-semibold text-ink">运维模块</h2>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(285px,1fr))] gap-3.5">
            {shortcuts
              .filter((item) => !item.adminOnly || canManageInstance)
              .map((item) => (
                <button
                  key={item.section}
                  type="button"
                  onClick={() => onNavigateAdmin(item.section)}
                  className="group flex flex-col justify-between rounded-xl border border-line bg-surface p-4 text-left transition-all hover:border-line-strong hover:bg-subtle/35"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <AdminModuleIcon
                        kind={item.iconKind}
                        size={36}
                        className="transition-transform duration-150 group-hover:scale-105"
                      />
                      {item.tag && (
                        <span
                          className={cn(
                            'rounded-full px-2.5 py-0.5 text-caption font-medium',
                            item.tagTone ?? 'bg-subtle text-secondary',
                          )}
                        >
                          {item.tag}
                        </span>
                      )}
                    </div>
                    <h3 className="mt-3 text-body font-semibold text-ink">{item.title}</h3>
                    <p className="mt-1 text-body-sm leading-5 text-muted">
                      {item.description}
                    </p>
                  </div>
                  <div className="mt-3.5 flex items-center gap-1 text-label font-medium text-secondary transition-colors group-hover:text-ink">
                    <span>进入管理</span>
                    <ArrowRight size={13} className="transition-transform group-hover:translate-x-0.5" />
                  </div>
                </button>
              ))}
          </div>
        </div>
      </div>
    </div>
  );
}
