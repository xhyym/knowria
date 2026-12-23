import type { McpAuthType, McpDomainCategory, McpTransportType } from '../../types/workspace';
import type { AdminIconKind } from '../icons/AdminIcons';
import type { ConnectorBrandId } from '../icons/ConnectorBrandIcons';

export interface DomainMeta {
  id: McpDomainCategory;
  label: string;
  iconKind: AdminIconKind;
  recommendedKbHint: string;
}

export const DOMAIN_CATEGORIES: DomainMeta[] = [
  { id: 'office', label: '办公协作', iconKind: 'channels', recommendedKbHint: '团队文档与项目库' },
  { id: 'finance', label: '财务金融', iconKind: 'finance', recommendedKbHint: '财务制度与投研库' },
  { id: 'legal', label: '法务合规', iconKind: 'legal', recommendedKbHint: '合同范本与法规库' },
  { id: 'education', label: '教育教研', iconKind: 'education', recommendedKbHint: '论文笔记与题库' },
  { id: 'engineering', label: '研发数据', iconKind: 'engineering', recommendedKbHint: '架构与接口文档库' },
  { id: 'custom', label: '自定义扩展', iconKind: 'webhook', recommendedKbHint: '任意知识库' },
];

export const DOMAIN_MAP = Object.fromEntries(
  DOMAIN_CATEGORIES.map((item) => [item.id, item]),
) as Record<McpDomainCategory, DomainMeta>;

export interface ConnectorCredentialField {
  key: string;
  label: string;
  placeholder: string;
  secret?: boolean;
  target: 'header' | 'env';
  /** 例如 Authorization 头自动拼 Bearer 前缀 */
  prefix?: string;
}

export interface CatalogConnector {
  id: string;
  name: string;
  tagline: string;
  category: McpDomainCategory;
  brand: ConnectorBrandId;
  providerBadge: '官方远程' | '官方插件' | '开源生态';
  authType: McpAuthType;
  /** 若该服务同时支持 OAuth 登录与手动 Token，允许用户在抽屉中切换 */
  supportsTokenFallback?: boolean;
  transport: McpTransportType;
  endpointUrl?: string;
  command?: string;
  args?: string[];
  credentialFields: ConnectorCredentialField[];
  docsUrl: string;
  pairingHint: string;
  /** OAuth 或免密直连时的简短引导文案 */
  authHelperText?: string;
}

/**
 * 真实可接入的第三方 MCP 服务目录（覆盖办公协作、财务金融、法务合规、教育教研、研发数据五大场景），
 * 包含官方 OAuth 2.1 账号登录型远程 MCP、官方密钥型 MCP 以及开源免密直连 MCP。
 */
export const CONNECTOR_CATALOG: CatalogConnector[] = [
  /* ===================== 办公协作 (office) ===================== */
  {
    id: 'notion',
    name: 'Notion',
    tagline: '直接检索、阅读与更新 Notion 页面、数据库和团队 Wiki',
    category: 'office',
    brand: 'notion',
    providerBadge: '官方远程',
    authType: 'oauth',
    transport: 'http',
    endpointUrl: 'https://mcp.notion.com/mcp',
    credentialFields: [],
    docsUrl: 'https://developers.notion.com/docs/mcp',
    pairingHint: '适合搭配：个人笔记与团队 Wiki',
    authHelperText: '使用你的 Notion 账号一键授权，无需手动复制 Integration Token。',
  },
  {
    id: 'feishu',
    name: '飞书',
    tagline: '查阅飞书云文档、多维表格、日程安排与发送群协作消息',
    category: 'office',
    brand: 'feishu',
    providerBadge: '官方插件',
    authType: 'token',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@larksuiteoapi/lark-mcp', 'mcp'],
    credentialFields: [
      { key: 'APP_ID', label: '飞书 App ID', placeholder: 'cli_xxxxxxxxxx', target: 'env' },
      { key: 'APP_SECRET', label: '飞书 App Secret', placeholder: '在飞书开放平台获取应用密钥', secret: true, target: 'env' },
    ],
    docsUrl: 'https://open.feishu.cn/',
    pairingHint: '适合搭配：团队制度与办公知识库',
  },
  {
    id: 'dingtalk',
    name: '钉钉',
    tagline: '连接钉钉通讯录、AI 表格、待办审批流与群机器人通知',
    category: 'office',
    brand: 'dingtalk',
    providerBadge: '官方插件',
    authType: 'token',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', 'dingtalk-mcp@latest'],
    credentialFields: [
      { key: 'DINGTALK_Client_ID', label: '钉钉 Client ID', placeholder: 'dingxxxxxxxx', target: 'env' },
      { key: 'DINGTALK_Client_Secret', label: '钉钉 Client Secret', placeholder: '在钉钉开放平台获取密钥', secret: true, target: 'env' },
    ],
    docsUrl: 'https://open.dingtalk.com/',
    pairingHint: '适合搭配：行政流程与日常协作库',
  },
  {
    id: 'linear',
    name: 'Linear',
    tagline: '在对话里检索项目 Issue、周期迭代进度与直接创建跟进任务',
    category: 'office',
    brand: 'linear',
    providerBadge: '官方远程',
    authType: 'oauth',
    transport: 'http',
    endpointUrl: 'https://mcp.linear.app/mcp',
    credentialFields: [],
    docsUrl: 'https://linear.app/docs/mcp',
    pairingHint: '适合搭配：产品需求与迭代文档库',
    authHelperText: '点击授权登录 Linear 账号，自动同步有权限访问的团队与项目。',
  },
  {
    id: 'slack',
    name: 'Slack',
    tagline: '检索团队频道历史讨论、汇总未读消息并向指定频道同步结论',
    category: 'office',
    brand: 'slack',
    providerBadge: '官方远程',
    authType: 'oauth',
    transport: 'http',
    endpointUrl: 'https://mcp.slack.com/mcp',
    credentialFields: [],
    docsUrl: 'https://api.slack.com/',
    pairingHint: '适合搭配：会议纪要与项目协作库',
    authHelperText: '登录你的 Slack 工作区即可按当前账号权限检索频道与消息。',
  },
  {
    id: 'atlassian',
    name: 'Atlassian (Jira / Confluence)',
    tagline: '一站式查阅 Confluence 知识页与检索、更新 Jira 工单状态',
    category: 'office',
    brand: 'atlassian',
    providerBadge: '官方远程',
    authType: 'oauth',
    transport: 'http',
    endpointUrl: 'https://mcp.atlassian.com/v2/mcp',
    credentialFields: [],
    docsUrl: 'https://www.atlassian.com/',
    pairingHint: '适合搭配：企业项目与流程手册库',
    authHelperText: '通过 Atlassian 官方账号授权登录，直接访问你有权的站点。',
  },

  /* ===================== 财务金融 (finance) ===================== */
  {
    id: 'stripe',
    name: 'Stripe',
    tagline: '查询账单流水、客户订阅、发票明细与退款状态，辅助财务对账',
    category: 'finance',
    brand: 'stripe',
    providerBadge: '官方远程',
    authType: 'oauth',
    supportsTokenFallback: true,
    transport: 'http',
    endpointUrl: 'https://mcp.stripe.com',
    credentialFields: [
      { key: 'Authorization', label: 'Stripe Restricted Key（可选）', placeholder: 'rk_live_... 或 rk_test_...', secret: true, target: 'header', prefix: 'Bearer ' },
    ],
    docsUrl: 'https://docs.stripe.com/mcp',
    pairingHint: '适合搭配：财务对账与收款台账库',
    authHelperText: '推荐使用 Stripe 官方账号 OAuth 授权登录，也支持在高级选项改用受限 API Key。',
  },
  {
    id: 'alipay',
    name: '支付宝 Alipay',
    tagline: '官方支付 MCP：查询交易订单状态、核对退款与生成收款链接',
    category: 'finance',
    brand: 'alipay',
    providerBadge: '官方插件',
    authType: 'token',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@alipay/mcp-server-alipay'],
    credentialFields: [
      { key: 'AP_APP_ID', label: '支付宝 App ID', placeholder: '202100xxxxxxxxxx', target: 'env' },
      { key: 'AP_APP_KEY', label: '应用私钥 (Private Key)', placeholder: '填写商户应用私钥', secret: true, target: 'env' },
      { key: 'AP_PUB_KEY', label: '支付宝公钥 (Public Key)', placeholder: '填写支付宝公钥', secret: true, target: 'env' },
    ],
    docsUrl: 'https://opendocs.alipay.com/',
    pairingHint: '适合搭配：收单对账与财务审核库',
  },
  {
    id: 'alphavantage',
    name: 'Alpha Vantage',
    tagline: '获取全球股票行情、上市公司利润表/资产负债表、外汇与宏观指标',
    category: 'finance',
    brand: 'alphavantage',
    providerBadge: '官方远程',
    authType: 'token',
    transport: 'http',
    endpointUrl: 'https://mcp.alphavantage.co/mcp',
    credentialFields: [
      { key: 'Authorization', label: 'Alpha Vantage API Key', placeholder: '填写免费申请的 API Key', secret: true, target: 'header', prefix: 'Bearer ' },
    ],
    docsUrl: 'https://www.alphavantage.co/',
    pairingHint: '适合搭配：财报研报与投研分析库',
  },
  {
    id: 'financemcp',
    name: 'FinanceMCP (Tushare / 东财 / 同花顺)',
    tagline: '查询 A 股历史行情、财务指标、利润表、同花顺板块指数与资金流向',
    category: 'finance',
    brand: 'financemcp',
    providerBadge: '开源生态',
    authType: 'token',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', 'financemcp-dcths'],
    credentialFields: [
      { key: 'TUSHARE_TOKEN', label: 'Tushare Pro Token', placeholder: '在 tushare.pro 个人主页复制 Token', secret: true, target: 'env' },
    ],
    docsUrl: 'https://tushare.pro/',
    pairingHint: '适合搭配：A 股年报与行业研究库',
  },
  {
    id: 'xero',
    name: 'Xero 财务总账',
    tagline: '对接企业云会计系统，查询总账科目、应收应付发票与往来对账单',
    category: 'finance',
    brand: 'xero',
    providerBadge: '官方插件',
    authType: 'token',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@xeroapi/xero-mcp-server'],
    credentialFields: [
      { key: 'XERO_CLIENT_ID', label: 'Xero Client ID', placeholder: '填写 Xero 应用 Client ID', target: 'env' },
      { key: 'XERO_CLIENT_SECRET', label: 'Xero Client Secret', placeholder: '填写 Xero 应用密钥', secret: true, target: 'env' },
    ],
    docsUrl: 'https://github.com/XeroAPI/xero-mcp-server',
    pairingHint: '适合搭配：税务合规与会计准则库',
  },

  /* ===================== 法务合规 (legal) ===================== */
  {
    id: 'tianyancha',
    name: '天眼查',
    tagline: '企业工商信息、股权穿透、司法涉诉、失信风险与招投标尽职调查',
    category: 'legal',
    brand: 'tianyancha',
    providerBadge: '官方远程',
    authType: 'oauth',
    supportsTokenFallback: true,
    transport: 'http',
    endpointUrl: 'https://mcp.tianyancha.com/v1',
    credentialFields: [
      { key: 'Authorization', label: '天眼查 Token（可选）', placeholder: '若不使用账号登录，可填开放平台 Token', secret: true, target: 'header', prefix: 'Bearer ' },
    ],
    docsUrl: 'https://open.tianyancha.com/',
    pairingHint: '适合搭配：供应商尽调与合同审查库',
    authHelperText: '支持天眼查账号授权登录，或展开高级选项改用开放平台 Token。',
  },
  {
    id: 'qichacha',
    name: '企查查',
    tagline: '核查企业工商基座、司法风险大脑、知产专利、董监高画像与 KYB 背调',
    category: 'legal',
    brand: 'qichacha',
    providerBadge: '官方远程',
    authType: 'token',
    transport: 'http',
    endpointUrl: 'https://agent.qcc.com/mcp',
    credentialFields: [
      { key: 'Authorization', label: '企查查开放平台 Token', placeholder: '在 agent.qcc.com 获取访问凭证', secret: true, target: 'header', prefix: 'Bearer ' },
    ],
    docsUrl: 'https://agent.qcc.com/',
    pairingHint: '适合搭配：风控合规与法务审查库',
  },
  {
    id: 'courtlistener',
    name: 'CourtListener 判例库',
    tagline: '检索美国联邦与州法院公开判例、诉讼案卷与法律引证核验',
    category: 'legal',
    brand: 'courtlistener',
    providerBadge: '开源生态',
    authType: 'token',
    transport: 'http',
    endpointUrl: 'https://www.courtlistener.com/mcp',
    credentialFields: [
      { key: 'Authorization', label: 'CourtListener API Token', placeholder: '在 courtlistener.com 账户页获取 Token', secret: true, target: 'header', prefix: 'Token ' },
    ],
    docsUrl: 'https://www.courtlistener.com/',
    pairingHint: '适合搭配：涉外法务与跨境合同库',
  },
  {
    id: 'openlaw',
    name: 'OpenLaw 官方法规',
    tagline: '直连英国与欧盟官方公开法规、司法判例（EUR-Lex / HUDOC）并支持溯源引用',
    category: 'legal',
    brand: 'openlaw',
    providerBadge: '开源生态',
    authType: 'none',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', 'openlaw-mcp'],
    credentialFields: [],
    docsUrl: 'https://github.com/damankaur-dev/openlaw-mcp',
    pairingHint: '适合搭配：GDPR 与海外合规知识库',
    authHelperText: '免密直连公开官方法规源，点击保存并连接即可直接使用。',
  },

  /* ===================== 教育教研 (education) ===================== */
  {
    id: 'arxiv',
    name: 'arXiv 学术论文',
    tagline: '按主题、作者与学科检索 arXiv 预印本论文，读取摘要全文与导出 BibTeX',
    category: 'education',
    brand: 'arxiv',
    providerBadge: '开源生态',
    authType: 'none',
    transport: 'stdio',
    command: 'uvx',
    args: ['arxiv-mcp-server'],
    credentialFields: [],
    docsUrl: 'https://arxiv.org/',
    pairingHint: '适合搭配：科研论文与文献精读库',
    authHelperText: '免密直连，无需注册或 Token（本机需已安装 uv / uvx）。',
  },
  {
    id: 'pubmed',
    name: 'PubMed 生物医学',
    tagline: '直连 NCBI PubMed 与 PMC 文献库，辅助生命科学检索、综述与循证分析',
    category: 'education',
    brand: 'pubmed',
    providerBadge: '开源生态',
    authType: 'none',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', 'pubmed-mcp-server'],
    credentialFields: [],
    docsUrl: 'https://pubmed.ncbi.nlm.nih.gov/',
    pairingHint: '适合搭配：医学文献与临床指南库',
    authHelperText: '免密直连 NCBI 公开学术接口，开箱即用。',
  },
  {
    id: 'zotero',
    name: 'Zotero 文献库',
    tagline: '直连本机 Zotero 7+ 文献管理器，检索题录、笔记批注、标签与 PDF 附件',
    category: 'education',
    brand: 'zotero',
    providerBadge: '开源生态',
    authType: 'none',
    transport: 'stdio',
    command: 'uvx',
    args: ['zotero-mcp'],
    credentialFields: [],
    docsUrl: 'https://github.com/54yyyu/zotero-mcp',
    pairingHint: '适合搭配：学位论文与个人研究库',
    authHelperText: '连接本机 Zotero 桌面端（需在 Zotero 设置中开启本地 API 通信），无需云端密钥。',
  },
  {
    id: 'context7',
    name: 'Context7 实时文档',
    tagline: '实时拉取最新版本的编程框架、教材与工具官方文档与代码示例',
    category: 'education',
    brand: 'context7',
    providerBadge: '官方远程',
    authType: 'none',
    supportsTokenFallback: true,
    transport: 'http',
    endpointUrl: 'https://mcp.context7.com/mcp',
    credentialFields: [
      { key: 'Authorization', label: 'Context7 API Key（可选，提高配额）', placeholder: 'ctx7sk_...', secret: true, target: 'header', prefix: 'Bearer ' },
    ],
    docsUrl: 'https://context7.com/',
    pairingHint: '适合搭配：技术学习笔记与课程资料库',
    authHelperText: '支持免密直接连接；若调用频率较高，可在高级选项填入免费 API Key 提升额度。',
  },

  /* ===================== 研发数据 (engineering) ===================== */
  {
    id: 'github',
    name: 'GitHub',
    tagline: '检索代码仓库、审查 Pull Request、追踪 Issue 与查看 CI/CD 构建状态',
    category: 'engineering',
    brand: 'github',
    providerBadge: '官方远程',
    authType: 'oauth',
    supportsTokenFallback: true,
    transport: 'http',
    endpointUrl: 'https://api.githubcopilot.com/mcp/',
    credentialFields: [
      { key: 'Authorization', label: 'GitHub Personal Access Token（可选）', placeholder: 'ghp_xxxxxxxxxxxx', secret: true, target: 'header', prefix: 'Bearer ' },
    ],
    docsUrl: 'https://github.com/github/github-mcp-server',
    pairingHint: '适合搭配：研发架构与代码设计库',
    authHelperText: '支持 GitHub 账号 OAuth 授权登录，也支持改用 Personal Access Token。',
  },
  {
    id: 'supabase',
    name: 'Supabase',
    tagline: '查询项目数据库表结构、排查服务日志、管理迁移记录与 Edge Functions',
    category: 'engineering',
    brand: 'supabase',
    providerBadge: '官方远程',
    authType: 'oauth',
    transport: 'http',
    endpointUrl: 'https://mcp.supabase.com/mcp',
    credentialFields: [],
    docsUrl: 'https://supabase.com/docs/guides/getting-started/mcp',
    pairingHint: '适合搭配：数据库 Schema 与后端设计库',
    authHelperText: '使用 Supabase 账号一键授权登录，选择可访问的组织与项目。',
  },
  {
    id: 'sentry',
    name: 'Sentry',
    tagline: '定位线上异常堆栈、分析报错频次与关联最近发布版本定位根因',
    category: 'engineering',
    brand: 'sentry',
    providerBadge: '官方远程',
    authType: 'oauth',
    transport: 'http',
    endpointUrl: 'https://mcp.sentry.dev/mcp',
    credentialFields: [],
    docsUrl: 'https://docs.sentry.io/product/sentry-mcp/',
    pairingHint: '适合搭配：运维排障与事故复盘库',
    authHelperText: '点击登录 Sentry 官方账号授权，即可在对话中直查线上异常。',
  },
  {
    id: 'figma',
    name: 'Figma',
    tagline: '读取设计稿画板结构、组件规范、字体间距与样式变量 Token',
    category: 'engineering',
    brand: 'figma',
    providerBadge: '开源生态',
    authType: 'token',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', 'figma-developer-mcp', '--stdio'],
    credentialFields: [
      { key: 'FIGMA_API_KEY', label: 'Figma Personal Access Token', placeholder: 'figd_xxxxxxxxxxxx（在 Figma 账户设置中生成）', secret: true, target: 'env' },
    ],
    docsUrl: 'https://help.figma.com/hc/en-us/articles/8085703771159-Manage-personal-access-tokens',
    pairingHint: '适合搭配：UI 设计系统与前端规范库',
    authHelperText: '注：Figma 官方远程 OAuth 仅对白名单 IDE 开放，推荐使用官方个人令牌接入（或连接 Figma Desktop 本地服务 http://127.0.0.1:3845/mcp）。',
  },
  {
    id: 'vercel',
    name: 'Vercel',
    tagline: '查看线上部署记录、构建报错日志、域名配置与预览环境状态',
    category: 'engineering',
    brand: 'vercel',
    providerBadge: '官方远程',
    authType: 'oauth',
    transport: 'http',
    endpointUrl: 'https://mcp.vercel.com',
    credentialFields: [],
    docsUrl: 'https://vercel.com/docs/mcp',
    pairingHint: '适合搭配：发布部署与前端工程库',
    authHelperText: '登录 Vercel 账号即可直接查询项目与部署诊断日志。',
  },
  {
    id: 'amap',
    name: '高德地图 Amap',
    tagline: '官方地理 MCP：地址解析、周边 POI 检索、实时天气与跨城出行路线规划',
    category: 'engineering',
    brand: 'amap',
    providerBadge: '官方远程',
    authType: 'token',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@amap/amap-maps-mcp-server'],
    credentialFields: [
      { key: 'AMAP_MAPS_API_KEY', label: '高德开放平台 API Key', placeholder: '在 lbs.amap.com 控制台创建 Web 服务 Key', secret: true, target: 'env' },
    ],
    docsUrl: 'https://lbs.amap.com/api/mcp-server/summary',
    pairingHint: '适合搭配：差旅规划与本地生活知识库',
  },
];
