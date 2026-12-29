<div align="center">

<img src="assets/brand/knowria-app-icon.svg" alt="Knowria Logo" width="108" height="108" />

# Knowria

**本地优先、可信溯源的个人 AI 知识工作台**  
**Local-First · Verifiable RAG · Agentic Office Workbench**

把散落在你电脑里的文档、表格、PPT 和笔记，变成一个**能读懂、能溯源、能直接动手改文件**的 AI 工作空间。  
数据留在本地，文件在你自己的沙箱里生成与修改，回答里的每一句引用都能点回原页原文。

<p>
  <a href="https://github.com/xhyym/knowria/stargazers"><img src="https://img.shields.io/github/stars/xhyym/knowria?style=for-the-badge&logo=github&color=5b4ce6&labelColor=1e1e2e" alt="GitHub Stars" /></a>
  <a href="https://github.com/xhyym/knowria/network/members"><img src="https://img.shields.io/github/forks/xhyym/knowria?style=for-the-badge&logo=github&color=5b4ce6&labelColor=1e1e2e" alt="GitHub Forks" /></a>
  <a href="https://github.com/xhyym/knowria/issues"><img src="https://img.shields.io/github/issues/xhyym/knowria?style=for-the-badge&logo=github&color=5b4ce6&labelColor=1e1e2e" alt="GitHub Issues" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-22c55e?style=for-the-badge&labelColor=1e1e2e" alt="License MIT" /></a>
</p>

<p>
  <img src="https://img.shields.io/badge/TypeScript-5.x-3178c6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/React-19-61dafb?style=flat-square&logo=react&logoColor=black" alt="React 19" />
  <img src="https://img.shields.io/badge/Electron-35-47848f?style=flat-square&logo=electron&logoColor=white" alt="Electron 35" />
  <img src="https://img.shields.io/badge/Node.js-22%2B-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js 22+" />
  <img src="https://img.shields.io/badge/Vite-6-646cff?style=flat-square&logo=vite&logoColor=white" alt="Vite 6" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-4-06b6d4?style=flat-square&logo=tailwindcss&logoColor=white" alt="Tailwind CSS 4" />
</p>

<p>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey?style=flat-square" alt="Platform" />
  <img src="https://img.shields.io/github/last-commit/xhyym/knowria/main?style=flat-square&color=blueviolet" alt="Last Commit" />
  <img src="https://img.shields.io/github/repo-size/xhyym/knowria?style=flat-square&color=informational" alt="Repo Size" />
  <img src="https://img.shields.io/badge/PRs-welcome-brightgreen.svg?style=flat-square" alt="PRs Welcome" />
</p>

**项目标签（Topics）**

<p>
  <a href="https://github.com/topics/local-first"><img src="https://img.shields.io/badge/local--first-5b4ce6?style=flat-square" alt="local-first" /></a>
  <a href="https://github.com/topics/rag"><img src="https://img.shields.io/badge/rag-7c3aed?style=flat-square" alt="rag" /></a>
  <a href="https://github.com/topics/knowledge-base"><img src="https://img.shields.io/badge/knowledge--base-2563eb?style=flat-square" alt="knowledge-base" /></a>
  <a href="https://github.com/topics/ai-agent"><img src="https://img.shields.io/badge/ai--agent-0891b2?style=flat-square" alt="ai-agent" /></a>
  <a href="https://github.com/topics/electron"><img src="https://img.shields.io/badge/electron-475569?style=flat-square" alt="electron" /></a>
  <a href="https://github.com/topics/mcp"><img src="https://img.shields.io/badge/mcp-ea580c?style=flat-square" alt="mcp" /></a>
  <a href="https://github.com/topics/office"><img src="https://img.shields.io/badge/office-16a34a?style=flat-square" alt="office" /></a>
  <a href="https://github.com/topics/sandbox"><img src="https://img.shields.io/badge/sandbox-dc2626?style=flat-square" alt="sandbox" /></a>
  <a href="https://github.com/topics/llm"><img src="https://img.shields.io/badge/llm-9333ea?style=flat-square" alt="llm" /></a>
  <a href="https://github.com/topics/self-hosted"><img src="https://img.shields.io/badge/self--hosted-0f766e?style=flat-square" alt="self-hosted" /></a>
</p>

[快速上手](#-快速上手) · [核心特性](#-核心特性) · [评测排名](#-检索评测排名) · [插件与沙箱](#-插件与四道锁沙箱) · [架构设计](#-架构设计) · [开发脚本](#-开发脚本)

</div>

---

## ✨ 核心特性

### 1. 可信溯源的知识检索（Hybrid RAG）
- **混合检索三阶段管线**：BM25 关键词召回 + Dense Vector 语义召回 → RRF（倒数排名融合，`k=60`）→ Cross-Encoder Reranker 重排。
- **无向量也能用**：未配置 Embedding 服务时自动降级为全文关键词索引（含中文 2-gram 子词兜底），入库立即可搜；配置向量模型后支持「一键补建语义索引」，不丢原切片。
- **多知识库挂载与严格边界**：一次挂载最多 5 个知识库联合检索，引用胶囊标明来源知识库与文档；「仅知识库」模式严格只依据库内证据回答并隐藏非检索工具，自由对话默认**不主动检索你的知识库**。
- **多模态资料入库**：支持 PDF、DOCX、XLSX、PPTX、Markdown、TXT、CSV、JSON、图片（PNG/JPG/WebP，走视觉模型 OCR）、音频（转写）与视频（FFmpeg 抽音轨与画面帧），单文件上限 **25 MiB**。
- **引用可点回原处**：回答中的 `[1]` 引用胶囊点击即在右侧分栏定位到对应切片并高亮，随时核对原文防止幻觉。

### 2. 对话内办公插件：说句话就把文件做好、改好
不靠输入框旁边的复杂按钮，直接用自然语言触发。内置 **9 个可独立开关的插件**（在「设置 → 插件」中管理）：

| 插件 | 核心工具 | 能做什么 |
| :--- | :--- | :--- |
| **Word 文档** | `word_read` / `word_create` / `word_revise` | 新建精美报告；**在原文件 XML 上原位修改文字**，完整保留原字体、颜色、表格样式、图片与页眉页脚 |
| **电子表格** | `sheet_read` / `sheet_create` / `sheet_edit` | 多表读取与区间读取、按条件改值、追加行、增删 Sheet，**保留原有公式与格式** |
| **演示文档** | `slide_read` / `slide_create` / `slide_revise` | 生成 16:9 宽屏幻灯片（封面/目录/双栏/表格/配图版式）、改标题要点、插入或删页，**修订保留原配图** |
| **PDF 工具** | `pdf_read` / `pdf_merge` / `pdf_extract_pages` / `pdf_export_images` | 按页读 PDF、合并多份 PDF、提取指定页码、把页面导出为高清图片 |
| **搜图配图** | `image_search` / `image_download` | 搜索真实网络图片（Bing 优先 + Openverse 兜底 + 魔数校验），直接嵌入 Word/PPT |
| **交互视图** | `chart_render` | 在对话里直接渲染**可交互图表卡片**（柱/线/面积/饼/环/雷达切换 + 数据表查看） |
| **网页阅读** | `web_read_url` / `web_save_to_kb` | 抓取网页正文（自带 SSRF DNS 固定防护）、一键剪藏进知识库 |
| **使用指南** | `knowria_guide` | 内置 Knowria 使用手册，随时问「怎么配置模型 / 怎么用」 |
| **本机代码沙箱** | `sandbox_run` / `list_recent_files` | 让 AI 现写 JS / Python 脚本清洗数据、批量处理文件，跨会话找到之前生成的文件继续改 |

所有修改旧文件的操作都**另存为「修订版」新文件，绝不覆盖你的原件**。生成的文件以卡片挂在 AI 回复下方，可下载、预览或一键「存入知识库」。

### 3. 专业级文件预览器（零外部软件依赖）
默认全部使用**内置纯 Web / WASM 引擎**渲染，发给别人电脑、对方没装 Office 或 LibreOffice 也一样能看：

| 格式 | 内置渲染引擎 | 体验亮点 |
| :--- | :--- | :--- |
| **Excel / CSV** | `@extend-ai/react-xlsx`（Canvas + WASM 计算） | 保留原表格配色、边框、合并单元格、冻结窗格与图片图表，WASM 重算公式；带 `fx` 公式栏、Sheet 标签与缩放控制 |
| **Word** | `@extend-ai/react-docx`（WASM 分页排版） | 原样式 A4 纸张排版、页边距与表格边框还原，支持分页 / 连续阅读切换与目录大纲侧栏 |
| **PDF** | `pdfjs-dist`（Canvas + 可选中文字层 + CMap） | 连续滚动多页、左侧缩略图导航、全文搜索带上下文摘要、`Ctrl/Cmd + 滚轮` 光标锚点缩放 |
| **PPT** | `@aiden0z/pptx-renderer` | 矢量 DOM 渲染、单页 / 连续 / 网格总览、缩略图侧栏跳页 |
| **其他** | 内置 Markdown / HTML / 代码 / 音视频 | Markdown 富文本渲染、HTML 沙箱 iframe 预览、图片、音频、视频 |

- **全局唯一右侧分栏接管**：对话文件卡片、知识库资料、搜索命中、引用来源**全部在同一个右侧面板以多标签打开**，跨「对话 / 知识库 / 笔记」页面持续保留。知识库资料保留「原版 / 解析正文 / 切片」切换与切片启停/编辑能力。
- **选中即问 AI**：在 Word、PDF 里选中文字，或在 Excel 里选中单元格，一键「引用到对话」，自动把 `《文件名》+ 页码/单元格位置 + 原文引用` 填入输入框。
- **LibreOffice 排版增强（默认关闭）**：本机装有 LibreOffice 且追求复杂文档极致排版还原的用户，可在「设置 → 行为」中手动开启。

### 4. 桌面级体验与可定制皮肤
- **现代 AI 质感（默认「星雾紫」）**：居中设置弹窗（11 个分区，全部管理与运维收进 `⌘,` 不污染日常界面）、`ModelSelect` 自研下拉、全局轻提示与统一确认框。
- **节日氛围主题（农历自动排期）**：内置 14 套预设（春节、元宵、端午、七夕、中秋、国庆、圣诞等），基于 2024–2035 农历表**到节日自动换装**，支持按钮/输入框染色、挂 SVG 小装饰与 AI DIY 配色，日常非节日自动恢复干净画布。
- **笔记互通与全量备份恢复**：笔记一键同步入库、资料一键存为笔记；支持**本地 Zip 全量备份与云存储备份/恢复**（带 CRC32 与原件 SHA-256 校验、新空间隔离恢复或合并恢复，文件与引用自动重映射）。

### 5. 模型与生态连接
- **统一模型服务**：内置 **25 家服务商预设**（DeepSeek、OpenAI、通义、硅基流动、OpenRouter、Ollama、LM Studio 等），对话 / 向量 / 重排 / 视觉 / 语音转写 / 语音朗读可分别配置不同网关与模型，支持自定义对话模型列表、备用模型与逐模型网关路由。
- **凭据安全**：**模型端点与密钥绝不放环境变量**，统一存应用内「模型服务」并用系统钥匙串（macOS Keychain）或本地 AES-256-GCM 加密文件保存。
- **双向 MCP Hub**：支持外部 MCP 连接器（SSE / Streamable HTTP / Stdio）与 OAuth 2.1 授权；默认策略为**只读工具自动执行、写入工具弹窗确认（支持「本会话自动执行」）**，可在行为设置中调整。
- **团队协作与多实例同步**：工作区成员邀请、角色权限、单库权限例外、只读问答分享链接；两台 Knowria 实例之间基于可信设备的增量同步与冲突处理。

---

## 🏆 检索评测排名

Knowria 内置可复现的检索评测脚本（`npm run evaluate:retrieval`），评测问题集与原始结果 JSON 存放在 `docs/evaluation/` 中。下表为同一问题集（12 题，`bge-m3` 向量 + `bge-reranker-v2-m3` 重排配置）下的**真实基线成绩排名**：

| 🏅 排名 | 检索方案 | Recall@5 | Recall@10 | MRR | nDCG@10 | 数据来源 |
| :---: | :--- | :---: | :---: | :---: | :---: | :--- |
| **🥇 #1** | **混合检索（BM25 + 向量 + RRF + Rerank）** | **1.000（100%）** | **1.000（100%）** | **0.917** | **0.938** | [`first-local-baseline.json`](docs/evaluation/first-local-baseline.json) |
| 🥈 #2 | 纯关键词检索（Keyword Only） | 0.417（41.67%） | 0.417（41.67%） | 0.417 | 0.400 | [`keyword-baseline.json`](docs/evaluation/keyword-baseline.json) |

> 注：混合检索基线快照生成于 2026-12-17，纯关键词快照为历史回归参考；数字直接引自仓库内 JSON，未做修饰。

**自己复现排名**：

```bash
# 1. 启动本地服务并在「模型服务」配置好对话与向量模型
# 2. 新建一个知识库，导入 docs/technical-proposal.md 与 docs/backend-roadmap.md
# 3. 运行固定问题集评估
npm run evaluate:retrieval -- --knowledge-base=<知识库 ID>

# 保存报告 / 关闭重排对比纯召回效果
npm run evaluate:retrieval -- --knowledge-base=<知识库 ID> --output=reports/retrieval.json
npm run evaluate:retrieval -- --knowledge-base=<知识库 ID> --without-reranker
```

输出指标包括 `Recall@5`、`Recall@10`、`MRR` 与 `nDCG@10`。

### 📈 Star History（增长趋势）

<a href="https://star-history.com/#xhyym/knowria&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=xhyym/knowria&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=xhyym/knowria&type=Date" />
    <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=xhyym/knowria&type=Date" width="80%" />
  </picture>
</a>

---

## 🧩 插件与四道锁沙箱

不可信或 AI 现写的代码绝不直接跑在主进程里。Knowria 内置**零外部依赖、不需要 Docker 的进程级沙箱**（`src/server/sandbox/`）：

1. **操作系统内核隔离（macOS Seatbelt）**：外层使用 `/usr/bin/sandbox-exec` 配置 `(deny network*)` 全面断网，只允许写当前会话沙箱目录，并精确封死数据库与凭据文件读取。
2. **Node.js 运行时权限模型**：JS 子进程开启 `--permission` 与 `--allow-fs-read` / `--allow-fs-write` 白名单（仅沙箱目录与受控运行时目录），CJS `require` 与 ESM `import` 双路拦截网络、子进程、Worker 与调试器模块（返回**调用即抛错的安全桩模块**，不阻断 Office 库的预加载特性检测）。
3. **最小化环境变量与预置桥**：不继承主进程 `process.env` 中的任何密钥；沙箱内通过预加载 `bridge.cjs` 暴露受控 `knowria` 全局对象：
   - `knowria.docx`（预打包 `docx` 库）与 `knowria.PptxGenJS`（预打包 `pptxgenjs` 库）——脚本内直接调用生成 Office，不需要访问沙箱外的 `node_modules`；
   - `knowria.readExcel`（公式安全读取）与 `knowria.writeExcel`（自带表头样式/边框/列宽写入）、`knowria.parseCsv`。
4. **超时与整组回收**：支持用户中断与超时控制（默认 30s，可配 5–120s），超时使用 `SIGKILL` 杀掉整个进程组；只有写入 `outputs/` 且符合白名单扩展名与大小限制（单文件 ≤25MB、总量 ≤100MB）的产物才会被主进程回收交付。

- **语言支持**：JavaScript 始终内置可用；检测到本机有 `python3` 时自动支持 Python（`python3 -I -B` 隔离模式运行，外层同样受 OS 沙箱断网保护）。
- **非 macOS 平台**：Windows / Linux 无系统级断网沙箱时，`sandbox_run` 自动切换为每次弹窗确认后执行。

---

## 🏗 架构设计

```text
┌──────────────────────────────────────────────────────────────────────┐
│                   Renderer (React 19 + Tailwind 4 + Vite)            │
│  ChatWorkspace · KnowledgeBaseView · NotesView · SettingsDialog       │
│  GlobalPreviewProvider（右侧面板多标签：WASM Office / pdf.js / PPT）     │
└───────────────┬──────────────────────────────────────────────────────┘
                │ HTTP / SSE (/api/*)
┌───────────────▼──────────────────────────────────────────────────────┐
│                 Application Server (Node 22+, TS ESM)                │
│  chat-service（SSE 流式 + Harness 工具循环 + DSML 实时过滤 + 预算保护）    │
│  plugin-file-service · office-render-service · workspace-backup      │
├───────────────────────┬──────────────────────────────┬───────────────┤
│  Plugin Registry      │  Retrieval & RAG             │ Model Service │
│  9 Builtin Plugins    │  BM25 + Vector + RRF+Rerank  │ 25 Presets    │
│  Sandbox Runner       │  FTS5 / Embedding / Chunks   │ Keychain/AES  │
├───────────────────────┴──────────────────────────────┴───────────────┤
│   SQLite (node:sqlite) 或 PostgreSQL (Drizzle ORM)   ·   Storage Driver│
│   本机目录 / S3 兼容（OSS、COS、R2、TOS、MinIO）      ·   Plugin Files  │
└──────────────────────────────────────────────────────────────────────┘
         ▲                                    ▲
         │ Electron Main + Preload IPC        │ 子进程沙箱 (sandbox-exec)
┌────────┴─────────┐                ┌─────────┴──────────┐
│ Electron 35 桌面端 │                │  AI 现写 JS / Python │
│ 本地内嵌 API 服务   │                │  outputs/ 交付产物   │
└──────────────────┘                └────────────────────┘
```

```text
src/
├── main/                    # Electron 主进程（窗口、IPC、安全外部跳转、内嵌后端）
├── preload/                 # 安全桥（contextBridge）
├── shared/                  # 前后端共享类型、契约、文档格式与模型预设
├── server/
│   ├── index.ts             # HTTP 服务入口、路由分发、静态资源与 MIME
│   ├── application/         # 对话、检索、插件文件、备份恢复、权限与模型配置服务
│   ├── harness/             # 工具注册表、参数上限与别名归一、工具执行保护
│   ├── plugins/             # 9 个内置插件（office / pdf / image-search / visuals / web / guide / sandbox）
│   ├── sandbox/             # 四道锁沙箱 runner 与 runtime bridge
│   ├── models/              # OpenAI 兼容流式客户端、模型路由、DSML 标记实时解析
│   ├── parsers/             # PDF / DOCX / XLSX / PPTX / 网页 / 音视频解析器
│   ├── repositories/        # SQLite 与 PostgreSQL 双仓储实现
│   └── routes/              # REST / SSE 路由
└── renderer/                # React 前端（Web 与 Electron 共用）
    └── src/components/preview/  # 全局预览面板与四大格式渲染引擎
```

---

## 🚀 快速上手

### 环境要求
- **Node.js ≥ 22.16**（开发环境推荐 Node 22.16+ 或 Node 24，沙箱权限模型 `--permission` 依赖 Node 20.6+/22+）
- 可选：**FFmpeg / FFprobe**（仅导入视频提取音轨与画面时需要）
- 可选：**LibreOffice**（默认完全不需要；仅手动开启「本机 LibreOffice 排版增强」或给 `.doc` 老格式转换时需要）

### 1. 安装依赖

```bash
npm install
```

### 2. 启动 Web 开发模式（浏览器访问）

开两个终端：

```bash
# 终端 A：启动本地后端 API（默认 http://127.0.0.1:4879）
npm run dev:server

# 终端 B：启动前端开发服务器（http://127.0.0.1:5188，自动代理 /api）
npm run dev
```

打开浏览器访问 `http://127.0.0.1:5188`，首次进入点「**去配置模型**」填入你的 OpenAI 兼容网关地址、API Key 和模型名即可开始对话。

> **模型配置纪律**：Knowria 的模型地址、模型名、API Key **一律在应用内「设置 → 模型服务」中配置**，不会从环境变量读取模型密钥。

### 3. 启动桌面开发模式（Electron）

```bash
npm run dev:desktop
```

Electron 会自动拉起内置本地 API（默认端口 `3880`，可通过环境变量 `KNOWRIA_DESKTOP_SERVER_PORT` 修改）并打开桌面窗口。桌面开发版与 Web 开发版可同时运行。

### 4. 桌面数据存放位置

| 模式 | 数据库与文件位置 | 密钥保存位置 |
| :--- | :--- | :--- |
| Web 开发 / 生产服务 | 项目目录 `data/`（可用 `KNOWRIA_DB_PATH`、`KNOWRIA_STORAGE_ROOT` 指定） | 系统钥匙串（Keychain） |
| Electron 桌面安装版 | 系统应用数据目录（macOS `~/Library/Application Support/...`） | 本地 AES-256-GCM 加密凭据文件（免钥匙串弹窗） |

---

## 🛠 开发脚本

| 命令 | 说明 |
| :--- | :--- |
| `npm run dev` | 启动前端 Vite 开发服务器（`127.0.0.1:5188`） |
| `npm run dev:server` | 启动后端开发 API（`127.0.0.1:4879`，直接运行 TypeScript 源码） |
| `npm run dev:desktop` | 启动 Electron 桌面开发模式 |
| `npm run build` | 类型检查 `tsc -b` + 构建 Web 生产包 |
| `npm run build:desktop` | 构建沙箱预置库 + Electron 主进程/Preload/Renderer 生产包 |
| `npm run build:sandbox-libs` | 单独重打沙箱预置库 `sandbox-libs.cjs`（exceljs / docx / pptxgenjs） |
| `npm run package:mac` | 打包 macOS 桌面安装包（DMG / ZIP） |
| `npm run package:win` | 打包 Windows NSIS 安装包 |
| `npm run package:linux` | 打包 Linux AppImage |
| `npm run evaluate:retrieval` | 运行知识库检索评测并输出 Recall / MRR / nDCG |

### 构建与打包说明
- 桌面构建会自动从 `assets/brand/knowria-app-icon.svg` 生成各平台图标，并按平台准备 `@napi-rs/keyring` 与 `@napi-rs/canvas` 原生模块。
- 沙箱运行时（`bridge.cjs` 与 `sandbox-libs.cjs`）会被复制到 `out/main/runtime` 并通过 `asarUnpack` 解包，确保桌面打包版子进程可以正常加载。
- 跨平台打包时，如离线环境已下载对应 Electron 发行包，可设置 `KNOWRIA_ELECTRON_DIST` 指向解压目录；架构通过 `-- --x64` 或 `-- --arm64` 指定。
- 自动更新基于 `electron-updater`，打包时设置 `KNOWRIA_UPDATE_URL` 指向你的 HTTPS 静态更新目录即可。

---

## 🔌 常用 API 速查

Knowria 后端同样提供标准 HTTP API，方便脚本或第三方集成（本地默认身份免 Token，跨机/云端需配置 OIDC Bearer JWT）：

| 接口 | 方法 | 说明 |
| :--- | :--- | :--- |
| `/api/health` | GET | 健康检查 |
| `/api/knowledge-bases` | GET / POST | 列出或创建知识库 |
| `/api/knowledge-bases/:id/documents/upload` | POST | 二进制直传资料入库（`X-File-Name` 传 URI 编码文件名，上限 25 MiB） |
| `/api/knowledge-bases/:id/retrieve` | POST | 知识库检索测试 |
| `/api/plugin-files` | GET / POST | 列出最近文件或上传对话附件（`?filename=` 查询参数） |
| `/api/plugin-files/:id/download` | GET | 下载生成或上传的文件原件 |
| `/api/plugins` | GET | 列出内置插件、启停状态与沙箱运行时环境 |
| `/api/chat/stream` | POST | SSE 流式对话（含工具调用、`artifact` 文件事件、`widget` 图表事件、`answer_reset`） |
| `/api/workspace-backup/download` | GET | 下载当前工作区全量备份 Zip |

支持入库的文件扩展名：`pdf`、`docx`、`xlsx`、`pptx`、`txt`、`md`、`csv`、`json`、`png`、`jpg`、`jpeg`，以及常见音视频（`mp3`、`wav`、`m4a`、`flac`、`ogg`、`mp4`、`mov`、`webm` 等）。旧版 `.doc` / `.xls` / `.ppt` 建议先另存为 OpenXML 格式再导入。

### 基础设施环境变量（仅限基础设施）

| 变量 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `KNOWRIA_SERVER_PORT` | `4879` | 本地 API 监听端口 |
| `KNOWRIA_SERVER_HOST` | `127.0.0.1` | 监听地址（对外绑定必须同时配置 OIDC） |
| `KNOWRIA_DATABASE_DRIVER` | `sqlite` | `sqlite` 或 `postgres` |
| `KNOWRIA_DB_PATH` | `data/knowria.db` | SQLite 文件路径 |
| `KNOWRIA_DATABASE_URL` | — | PostgreSQL 连接串 |
| `KNOWRIA_STORAGE_ROOT` | `data/files` | 本地文件存储根目录 |
| `KNOWRIA_FFMPEG_PATH` / `KNOWRIA_FFPROBE_PATH` | 系统 PATH | 自定义 FFmpeg / FFprobe 路径 |
| `KNOWRIA_ALLOWED_ORIGINS` | 本机来源 | 跨域允许的 HTTPS Origin 白名单 |

---

## 🔐 安全设计

- **密钥不落明文库**：API Key 与存储访问密钥存入系统钥匙串或 AES-256-GCM 加密凭据文件，接口响应永不返回明文密钥；备份恢复包**不包含任何密钥**。
- **SSRF 防护**：网页抓取、图片下载与存储连通性检查均做内网 IP / 协议校验与 DNS 固定防重绑定。
- **Electron 安全基线**：`contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`；外部 `http(s)` 链接一律交给系统默认浏览器打开（仅保留 MCP OAuth 专用窗口白名单）。
- **云端访问控制**：公网部署必须配置 OIDC（RS256/PS256/ES256 签名校验、issuer/audience 校验）、API audience 与实例管理员 subject 白名单。

---

## 🗺 Roadmap 与已知边界

- [x] 本地优先知识库（无向量全文可搜 + 向量补建 + 混合检索溯源）
- [x] 多知识库挂载、严格知识库模式、自由对话边界
- [x] 插件框架 + 四道锁沙箱 + 9 个内置办公与效率插件
- [x] 全量备份与云备份恢复（含插件产物与图表小部件）
- [x] 纯 Web / WASM 全局文件预览器与「引用到对话」联动
- [ ] 知识场景技能包（Markdown Skill）与自定义子智能体（Subagent）
- [ ] 桌面端交互式文档原位编辑（在预览面板里直接改字并写回修订版）

**当前已验证与未覆盖边界（如实说明）**：
- 主链路在 **macOS + SQLite** 上经过完整真实模型与隔离端到端测试。
- PostgreSQL 的 schema、双仓储实现与迁移文件（`0009`/`0010`）均已同步维护，但 PG 模式未做全量真机 E2E 回归。
- Windows / Linux 平台沙箱缺少 macOS `sandbox-exec` 内核断网能力，已默认改为每次确认执行，但跨平台桌面打包安装仍需在各目标 OS 实机验证。

---

## 🤝 贡献与反馈

欢迎提交 Issue 或 Pull Request！

1. Fork 本仓库并创建特性分支：`git checkout -b feat/your-feature`。
2. 修改代码后请确保类型检查与构建通过：
   ```bash
   npx tsc -b
   npm run build
   npm run build:desktop
   ```
3. **请勿提交任何真实 API Key、数据库文件（`data/`）或个人凭据**。测试时请使用临时数据库路径。
4. 提交清晰的小步 Commit 并发起 Pull Request。

如果 Knowria 对你有帮助，欢迎点一个 ⭐ Star 支持一下！

---

## 📄 License

本项目基于 [MIT License](./LICENSE) 开源。第三方依赖（React、Electron、pdfjs-dist、SheetJS、`@aiden0z/pptx-renderer`、`@extend-ai/react-docx`、`@extend-ai/react-xlsx` 等）遵循其各自的 MIT / Apache-2.0 开源协议。
