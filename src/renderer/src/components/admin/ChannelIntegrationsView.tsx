import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import type { KnowledgeBase } from '../../types/workspace';
import { AdminModuleIcon } from '../icons/AdminIcons';
import { DingTalkIcon, FeishuIcon, McpApiIcon, WeComIcon } from '../icons/BrandIcons';

interface ChannelIntegrationsViewProps {
  knowledgeBases: KnowledgeBase[];
}

interface ChannelCardSpec {
  id: 'wecom' | 'feishu' | 'dingtalk' | 'openapi';
  name: string;
  subtitle: string;
  mode: string;
  capabilities: string[];
  requiredFields: string[];
  callbackPath: string;
}

const CHANNELS: ChannelCardSpec[] = [
  {
    id: 'wecom',
    name: '企业微信（WeCom）',
    subtitle: '接入自建应用或内部群机器人，员工在企微会话中直接 @Knowria 检索公司知识库。',
    mode: '回调验签 / 自建应用消息',
    capabilities: [
      '私聊与群聊 @机器人问答，附带引用来源标题',
      '按部门 / 群组绑定指定知识库与严格按资料作答策略',
      '配合 OIDC / 企微网页授权实现员工身份免密映射',
    ],
    requiredFields: ['CorpID', 'AgentID', 'Secret', 'Token', 'EncodingAESKey'],
    callbackPath: '/api/integrations/wecom/callback',
  },
  {
    id: 'feishu',
    name: '飞书（Feishu / Lark）',
    subtitle: '支持飞书长连接（WebSocket）或事件订阅，免公网域名即可在私有化内网启用机器人。',
    mode: '长连接 Stream / 互动卡片流式更新',
    capabilities: [
      '飞书流式卡片逐段输出回答与折叠引用来源',
      '支持单聊、话题群与多知识库快捷切换指令',
      '私有化内网优先推荐长连接模式，无需暴露回调端口',
    ],
    requiredFields: ['App ID', 'App Secret', 'Verification Token（可选）', 'Encrypt Key（可选）'],
    callbackPath: '/api/integrations/feishu/events',
  },
  {
    id: 'dingtalk',
    name: '钉钉（DingTalk）',
    subtitle: '通过钉钉 Stream 模式接入企业内部机器人，支持 AI 互动卡片流式回答。',
    mode: 'Stream 长连接 / AI 卡片',
    capabilities: [
      '无需公网回调 URL，内网部署直接建立长连接',
      '群内 @机器人查资料并展示命中的文档出处',
      '支持绑定专属知识库并按需限制仅依据知识库作答',
    ],
    requiredFields: ['Client ID (AppKey)', 'Client Secret (AppSecret)', 'Card Template ID（可选）'],
    callbackPath: '/api/integrations/dingtalk/stream',
  },
  {
    id: 'openapi',
    name: 'OpenAPI / MCP 对外集成',
    subtitle: '为公司内部业务系统、工单平台或研发 AI IDE 提供标准 HTTP 检索接口与 MCP Server。',
    mode: 'Bearer API Key / MCP',
    capabilities: [
      '按知识库签发只读检索 Key，支持限流与审计',
      '供客服系统、内部门户直接调用 RAG 检索与问答',
      '通过 MCP 协议让 Cursor / Claude 等客户端直接查内部库',
    ],
    requiredFields: ['API Key 名称', '授权知识库范围', '只读 / 读写权限'],
    callbackPath: '/api/v1/retrieve',
  },
];

export function ChannelIntegrationsView({ knowledgeBases }: ChannelIntegrationsViewProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopyPath = async (id: string, path: string) => {
    const fullUrl = `${window.location.origin}${path}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1600);
    } catch {
      // 忽略剪贴板权限拒绝
    }
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
      <div className="w-full space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <AdminModuleIcon kind="channels" size={40} />
            <div>
              <h1 className="text-heading font-semibold text-ink">渠道集成中心</h1>
              <p className="mt-0.5 text-body text-muted">
                面向公司私有化部署场景：将 Knowria 知识库接入企业微信、飞书、钉钉或内部系统，员工无需离开日常办公软件即可查资料。
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-teal-500/25 bg-teal-500/10 px-3 py-1 text-body-sm font-medium text-teal-700 dark:text-teal-300">
            <span className="h-1.5 w-1.5 rounded-full bg-teal-500" />
            <span>当前空间可绑定 {knowledgeBases.length} 个知识库</span>
          </span>
        </div>

        {/* 架构说明条 */}
        <section className="grid gap-3 rounded-xl border border-line bg-surface p-4 md:grid-cols-3">
          <div className="flex items-center gap-3 rounded-lg bg-canvas/70 px-3 py-2.5">
            <AdminModuleIcon kind="shield" size={30} />
            <div>
              <div className="text-body-sm font-medium text-ink">凭据本地加密托管</div>
              <div className="text-label text-muted">仅存于私有化服务端安全存储</div>
            </div>
          </div>
          <div className="flex items-center gap-3 rounded-lg bg-canvas/70 px-3 py-2.5">
            <AdminModuleIcon kind="chat-model" size={30} />
            <div>
              <div className="text-body-sm font-medium text-ink">复用知识库混合检索</div>
              <div className="text-label text-muted">自动携带原文溯源与重排排序</div>
            </div>
          </div>
          <div className="flex items-center gap-3 rounded-lg bg-canvas/70 px-3 py-2.5">
            <AdminModuleIcon kind="webhook" size={30} />
            <div>
              <div className="text-body-sm font-medium text-ink">内网长连接免公网</div>
              <div className="text-label text-muted">飞书 / 钉钉原生 Stream 模式</div>
            </div>
          </div>
        </section>

        {/* 四大集成卡片 */}
        <div className="grid grid-cols-[repeat(auto-fill,minmax(360px,1fr))] gap-4">
          {CHANNELS.map((channel) => (
            <section
              key={channel.id}
              className="flex flex-col justify-between rounded-xl border border-line bg-surface p-5 transition-colors hover:border-line-strong"
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    {channel.id === 'wecom' ? (
                      <WeComIcon size={40} />
                    ) : channel.id === 'feishu' ? (
                      <FeishuIcon size={40} />
                    ) : channel.id === 'dingtalk' ? (
                      <DingTalkIcon size={40} />
                    ) : (
                      <McpApiIcon size={40} />
                    )}
                    <div>
                      <h2 className="text-body-lg font-semibold text-ink">{channel.name}</h2>
                      <div className="text-label text-muted">{channel.mode}</div>
                    </div>
                  </div>
                  <span className="shrink-0 rounded-full border border-line-strong bg-subtle px-2.5 py-0.5 text-caption font-medium text-secondary">
                    待接入
                  </span>
                </div>

                <p className="mt-3 text-body-sm leading-6 text-secondary">
                  {channel.subtitle}
                </p>

                <ul className="mt-3 space-y-1.5 text-body-sm text-muted">
                  {channel.capabilities.map((cap) => (
                    <li key={cap} className="flex items-start gap-2">
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-teal-500/70" />
                      <span>{cap}</span>
                    </li>
                  ))}
                </ul>

                <div className="mt-4 rounded-lg border border-line bg-canvas p-3">
                  <div className="text-label font-medium text-muted">所需接入凭据</div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {channel.requiredFields.map((field) => (
                      <span
                        key={field}
                        className="rounded-md bg-subtle px-2 py-0.5 font-mono text-label text-secondary"
                      >
                        {field}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between gap-2 border-t border-line pt-3.5">
                <code className="min-w-0 flex-1 truncate text-label text-muted">
                  {channel.callbackPath}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopyPath(channel.id, channel.callbackPath)}
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-line-strong bg-canvas px-2.5 text-label text-secondary transition-colors hover:bg-hover hover:text-ink"
                >
                  {copiedId === channel.id ? (
                    <Check size={12.5} className="text-emerald-600" />
                  ) : (
                    <Copy size={12.5} />
                  )}
                  <span>{copiedId === channel.id ? '已复制' : '复制端点'}</span>
                </button>
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
