import type { HarnessToolRegistration } from '../../harness/tools.ts';
import type { KnowriaPluginDefinition } from '../types.ts';

const GUIDE_CHAPTERS: Record<string, string> = {
  overview: `# Knowria 产品定位
Knowria 是「本地优先、可信溯源的 AI 知识工作台」，面向个人知识工作者。
核心三大模块（左侧边栏）：智能对话、知识库、笔记。
特色能力：
1. 知识库支持多格式文件（PDF/Word/Excel/PPT/图片/音视频/文本/网页）与纯文本笔记；没配向量模型也能直接全文检索入库。
2. 对话可挂载最多 5 个知识库跨库提问，回答中的 [1][2] 引用可点击溯源原文。
3. 笔记与知识库互通：笔记可一键同步进知识库，知识库资料可「存为笔记」。
4. 支持接入外部 MCP 扩展（设置 → 连接与扩展），以及内置工具插件（设置 → 插件）。
5. 支持对象存储（阿里云 OSS、腾讯云 COS、Cloudflare R2、火山 TOS、S3 兼容）与本地存储互相迁移。
6. 支持一键全量备份与恢复（本地 zip 或上传云存储），以及跨电脑设备同步（需在设置 → 空间与同步中配置）。`,

  mac_install: `# Mac 未签名安装包打不开 / 提示「已损坏」或「无法验证开发者」解决方法
Knowria 桌面版未购买 Apple 开发者签名证书，因此：
1. 提示「已损坏，无法打开」：不要直接拖进废纸篓，打开 DMG 后双击里面的「首次打开Knowria双击我.command」脚本一键放行；或者先把 Knowria.app 拖入「应用程序」文件夹，然后打开「系统设置 → 隐私与安全性」，下拉到最底部点击「仍要打开」。
2. 也可以在终端执行：xattr -cr /Applications/Knowria.app 清除隔离属性后再打开。
3. 如果多次弹出「系统钥匙串需要密码」：请使用打包版桌面应用（Knowria.app 内运行），它默认把密钥加密保存在应用本地凭据文件而非 macOS 钥匙串，不会再频繁弹密码框。开发模式（npm run dev:desktop）仍会使用系统钥匙串。`,

  models: `# 模型服务配置指南
入口：设置 → 模型服务。
1. 模型配置全部在应用内完成，**不需要也不应该写进环境变量**（环境变量只放数据库、端口、目录等基础设施配置）。
2. 先「接入网关」：选择内置服务商预设（如 OpenAI 兼容、DeepSeek、通义千问、智谱、月之暗面、火山方舟等，支持 25+ 预设）或自定义 OpenAI 兼容网关地址，填入 API Key 和接口地址，点测试连通。
3. 添加模型：一个网关下可加多个不同模型。每个模型可指定用途角色：对话模型（主力聊天）、向量模型（Embedding，用于语义检索）、重排模型（Reranker，提升检索精度）、工具决策模型、视觉理解模型（用于图片/扫描件 OCR）、语音转写/合成。
4. 角色分配：在模型列表里点「设为主力对话」「用于向量」等快捷分配，右侧开关启用。
5. 如果向量模型没配置：上传资料依然会正常入库并建立全文检索（显示「可全文搜 · 待补语义」徽标），之后在知识库列表点「一键补建语义索引」即可给已入库资料补算向量。
6. 本地存储驱动注意：删除旧存储前必须先迁移完文件，否则系统会提示「仍有文件原件」防止误删。`,

  storage: `# 文件存储与第三方对象存储指南
入口：设置 → 文件存储。
- 默认使用本机文件夹（local-default）存原件。点「添加存储位置」可选阿里云 OSS、腾讯云 COS、Cloudflare R2、火山引擎 TOS、AWS S3、MinIO、七牛、华为 OBS。
- 火山引擎 TOS 的 Endpoint 必须填带 -s3 的域名，例如 https://tos-s3-cn-beijing.volces.com（不带 -s3 的是火山原生协议域名，S3 SDK 连不上）。
- Cloudflare R2 的 Region 填 auto，Endpoint 用形如 https://<accountid>.r2.cloudflarestorage.com 的 S3 端点。
- 添加新存储会执行真实的「写→读回→删」权限探针，若子账号缺 GetObject / PutObject / DeleteObject 权限会明确提示缺哪一项权限。
- 「数据迁移与备份」可以把旧位置的文件迁移到新存储；「全量备份与恢复」可以把整个工作空间（知识库、原件、笔记、对话与文件卡片）打包下载为 zip 或上传到云存储的 knowria-backups/ 目录。`,

  backup: `# 一键全量备份与恢复指南
入口：设置 → 文件存储 → 往下滚动找到「全量备份与恢复」。
- 备份内容：当前空间的知识库与检索配置、资料正文与切片、原始二进制文件（Word/PDF/Excel/PPT 原件）、全部笔记、全部对话（含引用来源）、插件生成的文件卡片和上传附件。
- 安全边界：备份包**不包含**模型 API Key 或对象存储密钥；有 512MB 单包上限与 CRC32 完整性校验。
- 恢复方式（恢复前会显示清单预览）：
  1. 恢复为新空间（推荐，默认）：自动新建一个独立空间，完全不改动现有任何数据。
  2. 合并到当前空间：同名知识库自动加「（恢复）」后缀，资料全部以新 ID 写入不覆盖原有内容。
- 恢复后的资料立即可全文检索；语义向量可按需到知识库点「一键补建语义索引」。`,

  plugins: `# 插件、MCP 与权限说明
- 「设置 → 插件」：Knowria 内置工具插件开关，包括 Word 文档、电子表格、演示文档、PDF、搜图、交互视图、网页阅读、Knowria 使用指南、本机代码沙箱。开启后直接在对话中说出需求即可触发，不用手动点特殊按钮。
- 生成或修改 Office/PDF 文件时，结果会作为卡片显示在回答下方，支持预览、下载到电脑和一键「存知识库」。修改已有文件默认生成「修订版」新文件，不会覆盖你的原件。
- 「本机代码沙箱」让 AI 能写 JS（内置 Excel 读写库）或本机已安装的 Python 脚本来做复杂数据计算与批量处理。沙箱断网运行、只能读写本会话专属沙箱目录、30 秒超时强杀，不会触碰知识库数据库和 API 密钥。Windows/Linux 无系统级断网沙箱，每次执行脚本前会弹确认框征求同意。
- 「设置 → 连接与扩展」：外部 MCP 服务连接（远程 HTTP 支持 OAuth / Token，本地 Stdio 命令）。默认策略是「只读工具自动执行，写入工具弹确认并可勾选本会话自动执行」，可在「设置 → 行为」里调整外部 MCP 确认策略。
- 「仅知识库回答」模式（ragOnly）：开启后所有插件、MCP 外部工具、笔记检索都会被屏蔽，AI 只能引用你挂载的知识库原文回答。`,

  sync: `# 空间与同步 / 设备信任说明
- 工作区（Workspace）是数据隔离单位，可以在左上角工作区菜单创建新空间或切换。
- 「空间与同步」里的设备信任机制是给「多台本地实例互相同步」用的白名单（例如家里电脑和公司电脑双向同步），不是官方云盘账号登录。
- 如果不配置同步服务端地址，不同步设备列表不会参与同步。`,
};

const CHAPTER_ALIASES: Record<string, string> = {
  '模型': 'models', '模型配置': 'models', 'api': 'models', 'key': 'models', '网关': 'models',
  '存储': 'storage', '文件存储': 'storage', 'oss': 'storage', 'r2': 'storage', 'tos': 'storage',
  '备份': 'backup', '恢复': 'backup', '导出': 'backup',
  '插件': 'plugins', 'mcp': 'plugins', '沙箱': 'plugins', '权限': 'plugins', '确认': 'plugins',
  '安装': 'mac_install', 'mac': 'mac_install', '打不开': 'mac_install', '钥匙串': 'mac_install', '签名': 'mac_install',
  '同步': 'sync', '工作区': 'sync', '空间': 'sync', '信任': 'sync',
};

export function createGuidePlugin(): KnowriaPluginDefinition {
  const guideTool: HarnessToolRegistration = {
    definition: {
      name: 'knowria_guide',
      description: '查询 Knowria 官方使用指南与常见问题解答。当用户问「Knowria 怎么用」「模型怎么配」「Mac 打不开/钥匙串弹窗」「怎么备份恢复」「插件怎么用」「存储迁移/同步」等产品自身使用问题时，**必须优先调用此工具**获取准确答案，不要凭常识猜测 Knowria 的菜单和步骤。',
      parameters: {
        type: 'object',
        properties: {
          topic: { type: 'string', description: '主题关键词：overview（总览）/ models（模型配置）/ storage（存储）/ backup（备份恢复）/ plugins（插件与沙箱）/ mac_install（Mac安装与钥匙串）/ sync（空间与同步）' },
        },
        required: ['topic'],
        additionalProperties: false,
      },
    },
    permission: 'read',
    scope: 'workspace',
    confirmation: 'none',
    async execute(input) {
      const raw = String(input.topic || '').trim().toLowerCase();
      let chapterKey = Object.prototype.hasOwnProperty.call(GUIDE_CHAPTERS, raw) ? raw : 'overview';
      if (chapterKey === 'overview') {
        for (const [alias, target] of Object.entries(CHAPTER_ALIASES)) {
          if (raw.includes(alias)) { chapterKey = target; break; }
        }
      }
      return {
        content: `${GUIDE_CHAPTERS[chapterKey]}\n\n（当前查询主题：${chapterKey}；可选其他主题：models, storage, backup, plugins, mac_install, sync, overview）`,
        summary: '已查阅 Knowria 使用指南',
      };
    },
  };

  return {
    manifest: {
      id: 'knowria-guide',
      name: 'Knowria 使用指南',
      tagline: '让 AI 准确解答 Knowria 自身的配置与使用问题',
      description: '内置 Knowria 官方使用手册。当你问「怎么配置模型」「Mac 打不开怎么办」「怎么备份」「插件怎么用」时，AI 会先查阅这份内置指南，给你精准的操作路径而不是泛泛猜测。',
      icon: 'book-open',
      version: '1.0.0',
      builtin: true,
      toolNames: [guideTool.definition.name],
    },
    tools: [guideTool],
    getPromptHints() {
      return '【使用指南插件】用户询问 Knowria 软件自身的配置、安装报错、备份恢复、插件或功能用法时，请调用 knowria_guide 工具查证后再作答，确保给出的入口路径准确。';
    },
  };
}
