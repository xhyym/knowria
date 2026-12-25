# Knowria

Knowria 是一款本地优先的个人与团队知识工作台，采用 Harness + RAG 产品方向。

## Web 开发

```bash
npm install
npm run dev
```

另开一个终端启动 Web API：

```bash
npm run dev:server
```

Web 开发页面运行在 `http://127.0.0.1:5188`，API 默认监听 `127.0.0.1:4879`。本地 Web 开发数据默认保存在项目的 `data` 目录。

## Electron 桌面开发

```bash
npm run dev:desktop
```

Electron 开发版和发布版都会自行启动本地 API，默认使用端口 `3880`，数据保存在系统应用数据目录下的 `data` 子目录。固定回调来源可供 OIDC 身份提供器预先登记。桌面 Renderer 与 Web 共用 `src/renderer`，主进程和 preload 位于 `src/main` 与 `src/preload`。Web 和 Electron 开发服务器可同时运行。

Electron 开发 Renderer 固定运行在 `http://127.0.0.1:5173`，供 OIDC 身份提供器登记开发回调。发布版回调地址默认是 `http://127.0.0.1:3880/`。设置 `KNOWRIA_DESKTOP_SERVER_PORT` 可以更换 Electron API 端口，桌面开发代理会读取相同环境变量，发布版 OIDC 回调也需同步调整。

桌面文件选择器只向 Renderer 返回已选择文件的临时标识和元信息，读取文件内容时由主进程校验路径、大小和文件类型。页面不能读取任意本地路径。

## 模型与媒体

模型配置不通过环境变量设置，统一由模型配置服务管理（在「模型服务」页面配置并持久化到数据库设置与凭据存储中，后续统一接入远端模型配置服务）。环境变量仅用于数据库连接、端口、存储目录、OIDC 认证等基础设施参数。支持单独配置对话、Embedding、重排、图像理解、音频转写和语音合成端点，模型 API 密钥保存在系统凭据库（PostgreSQL 模式为 AES-256-GCM 加密凭据文件）。Embedding 输出维度填写 `0` 时使用模型默认维度，填写具体值时服务端会校验实际输出。聊天输入栏的麦克风按钮会录音并将录音发送到配置的音频转写服务，识别结果插入输入框，录音本身不会保存。启用回答语音朗读后，可在回答操作栏开始或停止播放，服务端不会保存朗读文本或音频。使用语音转写前需要允许应用访问麦克风。

视频解析需要系统安装 FFmpeg 和 FFprobe，也可以分别通过 `KNOWRIA_FFMPEG_PATH`、`KNOWRIA_FFPROBE_PATH` 指定可执行文件路径。桌面安装包目前不会自动附带这两个媒体工具。

## 团队空间和任务

侧边栏的“团队与空间”页面可创建团队、查看成员和角色、管理邀请链接。邀请链接一次性使用，支持 1 至 30 天有效期；启用 OIDC 登录时，受邀成员完成登录后会自动加入对应空间。“任务中心”显示文件导入和索引任务，可取消进行中的任务或重试失败任务。

“团队与空间”页面也可为当前工作区配置另一台 Knowria 实例，手动双向同步或选择开启每分钟自动同步。首次使用前需在本机和云端信任同步设备。两端必须接受同一 OIDC 访问令牌，并将同一 `sub` 作为账号 ID；云端 `KNOWRIA_ALLOWED_ORIGINS` 还需包含当前 Web 或桌面应用来源。同步会传输已校验的文档原件，目标实例使用自己的文件存储和模型重新解析、建索引。当前不会同步团队成员角色，成员需在目标端通过邀请加入；工作区 ID 也必须相同，客户端暂不支持 ID 映射。默认本机身份 `local-user` 不能直接同步到 OIDC 账号，迁移旧本地资料前需要先完成账号关联方案。

“模型与全局设置”的文件存储区可添加本机目录或 S3 兼容服务。预设包括 AWS S3、Cloudflare R2、MinIO、腾讯 COS、阿里云 OSS 和火山引擎 TOS，并允许修改 Endpoint、地域和 Path Style。S3 兼容协议的厂商差异需要按目标账号的连接检查结果确认。访问密钥由 Knowria 服务端的系统凭据库保存，不会出现在普通配置响应中。切换默认驱动只影响新文件，已有文件可通过持久化迁移任务移动到另一驱动。

多文件上传会逐份提交为持久化后台任务，再由服务端队列处理。页面按顺序显示当前文件进度，单份文件上传或处理失败会记录原因并继续处理同批其余文件；也可以在任务中心查看、取消或重试任务。

上传原件先写入受限暂存目录，再由后台任务解析并交给当前文件存储驱动。服务重启时会保护仍被排队或执行的任务，以及最近 7 天内失败或取消任务引用的暂存文件，并清理超过 24 小时的其他中断遗留文件。超过保留期的文件导入任务会提示重新上传，任务中心会隐藏其重试入口。

资料列表由服务端按标题搜索并分页，每页最多返回 30 份资料，避免一次传输整个知识库的资料元数据。单份资料的检索切片按需读取，读取失败时可以查看原因并重试。

笔记列表由服务端按标题和正文搜索并分页，每页最多返回 25 篇，只传输正文预览；打开笔记编辑时再读取完整正文。快速跳转也会从服务端搜索历史笔记。

会话侧栏只读取当前工作区最近 30 条对话；快速跳转会在服务端按标题搜索完整历史。旧版 `/api/threads` 数组接口仍保留兼容。

桌面版会在后台任务完成、失败或取消时发送系统通知，并在顶部显示活动任务数量。正文迁移和存储迁移属于实例级任务，仅实例管理员可以查看和操作。

对话输入栏可以选择回答、研究或摘要任务模式，也可以开启“仅知识库”回答和思考模式。研究模式会提高首轮召回数量并提示模型补充检索，摘要模式会扩大资料窗口；任务模式会在重试和检查点续跑时保留。

## 文件导入 API

后端文件上传接口为 `POST /api/knowledge-bases/{知识库 ID}/documents/upload`。请求体直接发送文件二进制，`Content-Type` 使用文件 MIME 类型，文件名通过 URI 编码后的 `X-File-Name` 请求头传递。当前支持 PDF、DOCX、PNG、JPEG、WebP、TXT、Markdown、CSV、JSON、常见音频和视频格式，单文件上限为 25 MiB。接口返回持久化后台任务，上传成功后可通过 `/api/tasks/{任务 ID}` 查询状态。

图片和扫描 PDF 的 OCR 使用单独配置的图像理解服务。音频转写与回答朗读分别使用独立配置的 OpenAI 兼容服务。视频会在临时目录中提取音轨和最多 24 张画面样本，再调用已配置的转写或图像服务；导入原件仍由当前文件存储驱动管理。取消任务会中止模型请求和 FFmpeg 进程。

服务默认只监听 `127.0.0.1` 并使用本机固定身份。云端部署可通过 `KNOWRIA_SERVER_HOST` 绑定服务地址，但必须同时配置 OIDC issuer、公共客户端 ID、API audience 和 JWKS 地址。Web 客户端使用 Authorization Code + PKCE 登录，服务只接受使用 RS256、PS256 或 ES256 签名且 issuer、audience、有效期和 subject 均通过校验的 Bearer JWT。跨域网页来源通过 `KNOWRIA_ALLOWED_ORIGINS` 明确配置为 HTTPS origin。实例管理员由 `KNOWRIA_AUTH_INSTANCE_ADMIN_SUBJECTS` 中的 subject 白名单授予。

## 检索评估

先将 `docs/technical-proposal.md` 和 `docs/backend-roadmap.md` 导入一个知识库，再指定该知识库运行固定问题集：

```bash
npm run evaluate:retrieval -- --knowledge-base=<知识库 ID>
```

脚本将结果输出为 JSON。使用 `--output=reports/retrieval.json` 可保存报告，使用 `--dataset=<路径>` 可指定另一份问题集。报告包括 Recall@5、Recall@10、MRR 和 nDCG@10。评估按导入文档标题匹配标注来源，缺少标注文档时会报错退出。评估会根据知识库配置调用嵌入与重排服务，相关查询和分块文本会发送到对应服务；添加 `--without-reranker` 可测量不经过重排的结果。

## 构建

```bash
npm run build
npm run build:desktop
```

Web 与 Electron 均可构建。桌面安装包命令如下：

```bash
npm run package:mac
npm run package:win
npm run package:linux
```

打包前会从 `assets/brand/knowria-app-icon.svg` 生成 macOS、Windows 和 Linux 图标，并按目标平台与架构准备 `@napi-rs/keyring` 和 `@napi-rs/canvas` 原生模块；打包后会校验模块架构并确保其已从 ASAR 解包。macOS 生成 DMG 与 ZIP，Windows 生成 NSIS 安装程序，Linux 生成 AppImage。Linux `.deb` 等待正式项目主页和维护者邮箱确定后再接入。Electron 桌面应用会自行管理本地 API 和数据目录。

跨平台构建或离线打包时，可将 `KNOWRIA_ELECTRON_DIST` 指向对应版本与目标平台的已解压 Electron 发行目录，例如包含 `electron` 可执行文件的 Linux x64 目录；目标架构通过 `npm run package:linux -- --x64` 或 `--arm64` 指定。未设置时，electron-builder 会按目标平台和架构下载 Electron。

自动更新使用 electron-updater 和 HTTPS 通用静态更新源。打包时设置 `KNOWRIA_UPDATE_URL`，再将对应平台的安装包、`latest.yml`、`latest-mac.yml` 或 `latest-linux.yml` 上传到该目录，桌面设置页即可检查、下载并安装更新。macOS 发布更新需要 Developer ID 证书签名；Windows 签名可通过 `KNOWRIA_WINDOWS_CERTIFICATE_FILE` 与 `KNOWRIA_WINDOWS_CERTIFICATE_PASSWORD` 配置，macOS 签名身份通过 `KNOWRIA_MAC_SIGN_IDENTITY` 配置。AppImage 支持自动更新。`.deb` 发布和软件包仓库更新尚未接入。正式发布前仍需在各目标平台验证安装包、签名与 HeaderBar 安全区。

macOS 打包会自动发现当前钥匙串中的 Developer ID Application 证书，也可用 `KNOWRIA_MAC_SIGN_IDENTITY` 指定身份；启用签名时使用 Hardened Runtime。配置 Apple 公证凭据后，electron-builder 会在签名后使用 `notarytool` 提交并等待公证。推荐通过环境变量提供 `APPLE_API_KEY`（`.p8` 文件路径）、`APPLE_API_KEY_ID` 和 `APPLE_API_ISSUER`，也支持 `APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD`、`APPLE_TEAM_ID` 或已存入钥匙串的 `APPLE_KEYCHAIN_PROFILE`。凭据未配置时可生成未公证的本地验证包，不能作为面向用户的 macOS 正式发行包。
