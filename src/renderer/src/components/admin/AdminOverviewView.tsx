import {
  Activity,
  ArrowRight,
  Bot,
  Cpu,
  Database,
  FileText,
  HardDrive,
  ListTodo,
  UsersRound,
} from 'lucide-react';
import type {
  AdminSection,
  BackgroundTask,
  GlobalModelSettings,
  KnowledgeBase,
  WorkspaceRecord,
} from '../../types/workspace';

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

  const stats = [
    {
      label: '工作区总数',
      value: String(workspaces.length),
      hint: activeWorkspace ? `当前：${activeWorkspace.name}` : '本地空间',
      icon: UsersRound,
      target: 'workspace' as AdminSection,
    },
    {
      label: '知识库 / 文档',
      value: `${knowledgeBases.length} / ${totalDocs}`,
      hint: `共 ${totalChunks} 个向量切片 · ${customEmbeddingKbs} 个独立模型库`,
      icon: Database,
      target: 'knowledge-ops' as AdminSection,
    },
    {
      label: '笔记沉淀',
      value: String(noteCount),
      hint: '支持一键入库参与检索',
      icon: FileText,
      target: 'knowledge-ops' as AdminSection,
    },
    {
      label: '后台任务',
      value: runningTasks > 0 ? `${runningTasks} 进行中` : '空闲',
      hint: failedTasks > 0 ? `${failedTasks} 条失败待处理` : `最近记录 ${backgroundTasks.length} 条`,
      icon: ListTodo,
      target: 'tasks' as AdminSection,
    },
  ];

  const shortcuts: Array<{
    section: AdminSection;
    title: string;
    description: string;
    icon: typeof Bot;
    tag?: string;
    adminOnly?: boolean;
  }> = [
    {
      section: 'channels',
      title: '企微 / 飞书 / 钉钉渠道集成',
      description: '配置企业内部 IM 机器人、事件回调与默认知识库绑定，支持员工在群内直接查资料。',
      icon: Bot,
      tag: 'B 端接入',
    },
    {
      section: 'models',
      title: '全局模型与多模态服务',
      description: `对话：${globalSettings.chat.model || '未配置'} · 向量：${globalSettings.embedding.model || '未配置'} · 重排：${globalSettings.reranker.model || '未配置'}`,
      icon: Cpu,
      adminOnly: true,
    },
    {
      section: 'knowledge-ops',
      title: '知识库运维总览',
      description: '按库查看 Embedding 维度、切分策略与 Reranker 配置，一键触发重建索引。',
      icon: Database,
    },
    {
      section: 'storage',
      title: '文件存储与对象迁移',
      description: '管理本地目录与 S3 / COS / OSS / R2 / MinIO 对象存储，支持存量文件安全迁移。',
      icon: HardDrive,
      adminOnly: true,
    },
    {
      section: 'harness',
      title: 'Agent 运行审计与恢复',
      description: '追溯每轮 AI 工具调用、审批确认记录与引用校验结果，支持中断恢复。',
      icon: Activity,
    },
    {
      section: 'workspace',
      title: '团队成员、权限与多端同步',
      description: '管理工作区成员角色（Owner/Admin/Member/Viewer）、邀请码与跨设备同步冲突。',
      icon: UsersRound,
    },
  ];

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
      <div className="w-full space-y-6">
        <div>
          <h1 className="text-[20px] font-semibold text-ink">系统概览</h1>
          <p className="mt-1 text-[13.5px] text-muted">
            统一管理 Knowria 的模型端点、知识库索引、企业 IM 渠道、存储迁移与运行审计。
          </p>
        </div>

        {/* 关键指标卡 */}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(210px,1fr))] gap-3.5">
          {stats.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.label}
                type="button"
                onClick={() => onNavigateAdmin(item.target)}
                className="group rounded-xl border border-line bg-surface p-4 text-left transition-colors hover:border-line-strong hover:bg-subtle/40"
              >
                <div className="flex items-center justify-between text-muted">
                  <span className="text-[12.5px] font-medium">{item.label}</span>
                  <Icon size={15} className="text-muted transition-colors group-hover:text-ink" />
                </div>
                <div className="mt-2.5 text-[22px] font-semibold tabular-nums text-ink">
                  {item.value}
                </div>
                <div className="mt-1 truncate text-[12px] text-muted">{item.hint}</div>
              </button>
            );
          })}
        </div>

        {/* 当前全局模型配置摘要 */}
        <section className="rounded-xl border border-line bg-surface p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[14.5px] font-semibold text-ink">当前全局服务状态</h2>
              <p className="mt-0.5 text-[12.5px] text-muted">
                个人本地版默认基于 SQLite 运行；公司私有化部署可通过环境变量切换为 PostgreSQL + OIDC。
              </p>
            </div>
            {canManageInstance && (
              <button
                type="button"
                onClick={() => onNavigateAdmin('models')}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-canvas px-3 text-[12.5px] font-medium text-ink transition-colors hover:bg-hover"
              >
                <span>配置模型端点</span>
                <ArrowRight size={13.5} />
              </button>
            )}
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-line bg-canvas px-3.5 py-3">
              <div className="text-[12px] text-muted">默认对话模型（Chat）</div>
              <div className="mt-1 truncate text-[13.5px] font-medium text-ink">
                {globalSettings.chat.model || '尚未配置'}
              </div>
              <div className="mt-0.5 truncate text-[11.5px] text-muted">
                {globalSettings.chat.baseUrl || '未填写端点'}
              </div>
            </div>

            <div className="rounded-lg border border-line bg-canvas px-3.5 py-3">
              <div className="text-[12px] text-muted">全局向量模型（Embedding）</div>
              <div className="mt-1 truncate text-[13.5px] font-medium text-ink">
                {globalSettings.embedding.model || '尚未配置'}
              </div>
              <div className="mt-0.5 truncate text-[11.5px] text-muted">
                维度：{globalSettings.embedding.dimensions || '模型默认'}
              </div>
            </div>

            <div className="rounded-lg border border-line bg-canvas px-3.5 py-3">
              <div className="text-[12px] text-muted">全局重排模型（Reranker）</div>
              <div className="mt-1 truncate text-[13.5px] font-medium text-ink">
                {globalSettings.reranker.model || '尚未配置'}
              </div>
              <div className="mt-0.5 truncate text-[11.5px] text-muted">
                {globalSettings.reranker.baseUrl || '未填写端点'}
              </div>
            </div>
          </div>
        </section>

        {/* 功能快捷入口 */}
        <div>
          <h2 className="mb-3 text-[14px] font-semibold text-ink">运维模块</h2>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-3.5">
            {shortcuts
              .filter((item) => !item.adminOnly || canManageInstance)
              .map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.section}
                    type="button"
                    onClick={() => onNavigateAdmin(item.section)}
                    className="group flex flex-col justify-between rounded-xl border border-line bg-surface p-4 text-left transition-colors hover:border-line-strong hover:bg-subtle/40"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-subtle text-ink">
                          <Icon size={16} strokeWidth={1.8} />
                        </span>
                        {item.tag && (
                          <span className="rounded-md bg-subtle px-2 py-0.5 text-[11px] font-medium text-secondary">
                            {item.tag}
                          </span>
                        )}
                      </div>
                      <h3 className="mt-3 text-[14px] font-semibold text-ink">
                        {item.title}
                      </h3>
                      <p className="mt-1 text-[12.5px] leading-5 text-muted">
                        {item.description}
                      </p>
                    </div>
                    <div className="mt-3 flex items-center gap-1 text-[12px] font-medium text-secondary group-hover:text-ink">
                      <span>进入管理</span>
                      <ArrowRight size={13} />
                    </div>
                  </button>
                );
              })}
          </div>
        </div>
      </div>
    </div>
  );
}
