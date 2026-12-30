export type RetrievalMode = 'hybrid' | 'vector' | 'keyword';

/** Harness 运行面向用户的任务类型。 */
export type HarnessTaskMode = 'answer' | 'research' | 'summary';

export interface ProviderEndpointConfig {
  providerId?: string;
  baseUrl: string;
  apiKey: string;
  apiKeyConfigured?: boolean;
  model: string;
  requestTimeoutMs?: number;
}

export interface DesktopSelectedFile {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
}

export interface DesktopFilePickerResult {
  canceled: boolean;
  files: DesktopSelectedFile[];
}

export type DesktopUpdateStatus = 'idle' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error' | 'unsupported';

/** Renderer 可展示的更新状态，只包含版本和下载进度，不暴露更新源地址。 */
export interface DesktopUpdateState {
  status: DesktopUpdateStatus;
  currentVersion: string;
  version?: string;
  percent?: number;
  transferredBytes?: number;
  totalBytes?: number;
  message?: string;
}

export type SyncJsonValue = string | number | boolean | null | SyncJsonValue[] | { [key: string]: SyncJsonValue };
export type SyncEntityType = 'workspace' | 'workspace-member' | 'knowledge-base' | 'knowledge-base-permission' | 'document' | 'note' | 'thread' | 'message';
export type SyncOperation = 'upsert' | 'delete';
export type SyncDeviceStatus = 'pending' | 'trusted' | 'revoked';

/** 当前认证用户登记的同步设备，不包含认证令牌或设备密钥。 */
export interface SyncDeviceRecord {
  id: string;
  name: string;
  status: SyncDeviceStatus;
  createdAt: string;
  lastSeenAt: string;
  trustedAt?: string;
  revokedAt?: string;
  lastAcknowledgedAt?: string;
}

/** 单台设备已持久化处理的工作区变更位置。 */
export interface SyncCursorAcknowledgement {
  workspaceId: string;
  position: string;
  deliveredPosition: string;
  acknowledgedAt?: string;
}

export interface SyncRevision {
  revision: number;
  deviceId: string;
  updatedAt: string;
}

export interface SyncChange {
  changeId: string;
  workspaceId: string;
  entityType: SyncEntityType;
  entityId: string;
  operation: SyncOperation;
  baseRevision: number;
  revision: SyncRevision;
  data?: { [key: string]: SyncJsonValue };
}

export interface SyncCursor {
  workspaceId: string;
  position: string;
}

export interface SyncBatch {
  cursor: SyncCursor;
  changes: SyncChange[];
  hasMore: boolean;
}

export interface SyncConflict {
  conflictId: string;
  workspaceId: string;
  entityType: SyncEntityType;
  entityId: string;
  local: SyncChange;
  remote: SyncChange;
  detectedAt: string;
  resolvedAt?: string;
  resolution?: 'local' | 'remote' | 'merged' | 'manual';
}

export type SyncApplyResult =
  | { status: 'applied' | 'duplicate'; currentRevision: number }
  | { status: 'conflict'; current: SyncChange; conflictId?: string }
  | { status: 'error'; error: string };

export interface SyncSubmissionResult {
  changeId: string;
  result: SyncApplyResult;
}

/** 原件同步成功时直接完成，首次接收时返回持久化导入任务。 */
export type SyncObjectUploadResult =
  | { status: 'ready'; documentId: string; checksum: string }
  | BackgroundTask;

/** 同步原件分块会话状态，偏移量仅表示已持久化到本机暂存文件的数据。 */
export type SyncObjectUploadSessionState =
  | { status: 'uploading'; uploadId: string; totalBytes: number; receivedBytes: number }
  | { status: 'processing'; uploadId: string; totalBytes: number; receivedBytes: number; task: BackgroundTask }
  | { status: 'ready'; documentId: string; checksum: string };

export interface SyncConflictResolutionResult {
  conflict: SyncConflict;
  change: SyncChange;
}

export interface EmbeddingConfig extends ProviderEndpointConfig {
  dimensions: number;
}

export interface AudioSpeechConfig extends ProviderEndpointConfig {
  voice: string;
}

export interface GlobalModelSettings {
  chat: ProviderEndpointConfig;
  chatFallback?: ProviderEndpointConfig;
  toolSelectionModel?: ProviderEndpointConfig;
  imageUnderstanding?: ProviderEndpointConfig;
  audioTranscription?: ProviderEndpointConfig;
  audioSpeech?: AudioSpeechConfig;
  chatRetryCount?: number;
  chatTimeoutMs?: number;
  embedding: EmbeddingConfig;
  reranker: ProviderEndpointConfig;
}

/** 设置更新接口允许用 null 清除可选的媒体服务配置。 */
export type UpdateGlobalModelSettings = Omit<GlobalModelSettings, 'imageUnderstanding' | 'audioTranscription' | 'audioSpeech'> & {
  imageUnderstanding?: ProviderEndpointConfig | null;
  audioTranscription?: ProviderEndpointConfig | null;
  audioSpeech?: AudioSpeechConfig | null;
};

export interface RemoteModelInfo {
  id: string;
  name?: string;
  ownedBy?: string;
  description?: string;
  supportsReasoning?: boolean;
  supportsVision?: boolean;
}

export type RagModelEndpointCapability = 'embedding' | 'reranker';

export type RagModelEndpointTestResult =
  | { capability: 'embedding'; providerId: string; model: string; durationMs: number; dimensions: number }
  | { capability: 'reranker'; providerId: string; model: string; durationMs: number; returnedCandidates: number };

export type BuiltinKnowledgeBaseIconId =
  | 'book'
  | 'folder'
  | 'code'
  | 'layers'
  | 'compass'
  | 'bulb'
  | 'shield'
  | 'chart'
  | 'chat'
  | 'globe'
  | 'cpu'
  | 'briefcase';

export type KnowledgeBaseIconId = BuiltinKnowledgeBaseIconId | `asset:${string}`;

export interface KnowledgeBaseRagConfig {
  useGlobalEmbedding: boolean;
  embedding: EmbeddingConfig;
  useGlobalReranker: boolean;
  reranker: ProviderEndpointConfig;
  chunkSize: number;
  chunkOverlap: number;
  topK: number;
  scoreThreshold: number;
  retrievalMode: RetrievalMode;
  icon?: KnowledgeBaseIconId;
}

export interface KnowledgeBase {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  icon?: KnowledgeBaseIconId;
  documentCount: number;
  chunkCount: number;
  rag: KnowledgeBaseRagConfig;
  createdAt: string;
  updatedAt: string;
}

export interface CreateKnowledgeBaseRequest {
  name: string;
  description?: string;
  icon?: KnowledgeBaseIconId;
  rag?: Partial<KnowledgeBaseRagConfig>;
}

export interface UpdateKnowledgeBaseRequest {
  name?: string;
  description?: string;
  icon?: KnowledgeBaseIconId;
  rag?: KnowledgeBaseRagConfig;
}

export type KnowledgeBasePermission = 'viewer' | 'editor' | 'blocked';

export interface KnowledgeBasePermissionRecord {
  knowledgeBaseId: string;
  userId: string;
  permission: KnowledgeBasePermission;
  updatedAt: string;
}

export interface KnowledgeBaseShareLinkRecord {
  id: string;
  knowledgeBaseId: string;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
}

export interface SharedKnowledgeBaseInfo {
  name: string;
  description: string;
}

export interface SharedKnowledgeAnswerCitation {
  index: number;
  documentTitle: string;
  content: string;
}

export interface SharedKnowledgeAnswer {
  answer: string;
  citations: SharedKnowledgeAnswerCitation[];
}

export type DocumentStatus = 'processing' | 'ready' | 'error';

export type BackgroundTaskStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
export type BackgroundTaskType = 'document-import' | 'knowledge-base-reindex' | 'legacy-source-migration' | 'storage-migration';

export interface BackgroundTask {
  id: string;
  type: BackgroundTaskType;
  status: BackgroundTaskStatus;
  progress: number;
  message?: string;
  errorMessage?: string;
  resultId?: string;
  retryable?: boolean;
  retryBlockedReason?: string;
  storageMigration?: {
    sourceProviderId: string;
    targetProviderId: string;
    totalObjects: number;
  };
  createdAt: string;
  updatedAt: string;
}

export interface SourceMigrationEvent {
  id: string;
  taskId: string;
  documentId: string;
  outcome: 'succeeded' | 'failed';
  details?: string;
  createdAt: string;
}

export type DocumentSourceType = 'file' | 'text' | 'url' | 'note';

/** 文件上传发现同名资料或同内容资料时返回的冲突信息。 */
export interface DuplicateDocumentConflict {
  code: 'DUPLICATE_DOCUMENT';
  documentId: string;
  documentTitle: string;
  reason: 'same_name' | 'same_content';
  message: string;
}

export interface KnowledgeDocument {
  id: string;
  knowledgeBaseId: string;
  title: string;
  sourceType: DocumentSourceType;
  sourceUrl?: string;
  mimeType: string;
  sizeBytes: number;
  chunkCount: number;
  status: DocumentStatus;
  errorMessage?: string;
  embeddingModel?: string;
  embeddingDimensions?: number;
  parserVersion?: string;
  chunkerVersion?: string;
  summary: string;
  keywords: string[];
  folderPath: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface UpdateDocumentOrganizationRequest {
  folderPath?: string;
  tags?: string[];
}

/** 知识库资料分页结果，total 为当前搜索条件下的结果数量。 */
export interface KnowledgeDocumentPage {
  items: KnowledgeDocument[];
  total: number;
  totalCount: number;
  offset: number;
  limit: number;
}

export type KnowledgeDocumentCategory = 'document' | 'image' | 'media' | 'web_note';

/** 服务端资料列表和全文搜索共用的类型、文件夹与标签筛选条件。 */
export interface KnowledgeDocumentFilters {
  category?: KnowledgeDocumentCategory;
  folderPath?: string;
  tag?: string;
}

export interface DocumentChunk {
  id: string;
  documentId: string;
  knowledgeBaseId: string;
  chunkIndex: number;
  content: string;
  tokenEstimate: number;
  createdAt: string;
  /** 禁用切片仍保留在资料中供人工检查，但不会参与全文或向量召回。 */
  enabled: boolean;
}

/** 正文检索命中项，保留原切片供界面定位和展示上下文。 */
export interface DocumentContentSearchResult {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  chunkIndex: number;
  content: string;
  score: number;
}

/** 知识库正文检索分页结果，total 统计命中的切片数。 */
export interface DocumentContentSearchPage {
  items: DocumentContentSearchResult[];
  total: number;
  offset: number;
  limit: number;
}

/** 阅读器需要的解析正文和资料元信息。 */
export interface DocumentReaderResult {
  document: KnowledgeDocument;
  content: string | null;
}

export interface IngestDocumentRequest {
  title: string;
  content?: string;
  url?: string;
  sourceType?: DocumentSourceType;
  mimeType?: string;
}

export type StorageProviderKind = 'local' | 's3-compatible';

export interface StorageProviderStats {
  fileCount: number;
  totalBytes: number;
}

export interface StorageActiveMigration {
  taskId: string;
  targetProviderId?: string;
  sourceProviderId?: string;
  progress: number;
  status: string;
  totalObjects: number;
}

export interface StorageProviderConfig {
  id: string;
  name: string;
  kind: StorageProviderKind;
  enabled: boolean;
  isDefault: boolean;
  stats?: StorageProviderStats;
  activeMigration?: StorageActiveMigration;
  rootPath?: string;
  endpoint?: string;
  region?: string;
  bucket?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  forcePathStyle?: boolean;
  credentialsConfigured?: boolean;
}

export interface StorageProviderHealth {
  providerId: string;
  available: boolean;
  message: string;
}

export interface CreateStorageMigrationRequest {
  sourceProviderId: string;
  targetProviderId: string;
}

export interface RetrievedChunk {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  knowledgeBaseId: string;
  knowledgeBaseName?: string;
  chunkIndex: number;
  content: string;
  vectorScore?: number;
  keywordScore?: number;
  rerankScore?: number;
  sources?: Array<'vector' | 'keyword'>;
  finalScore: number;
}

export interface RetrievalStageTrace {
  name: 'vector' | 'keyword' | 'fusion' | 'rerank';
  candidateCount: number;
  durationMs: number;
  providerId?: string;
  model?: string;
}

export interface RetrieveRequest {
  query: string;
  topK?: number;
  useReranker?: boolean;
  retrievalMode?: RetrievalMode;
}

export interface RetrieveResponse {
  query: string;
  chunks: RetrievedChunk[];
  usedEmbeddingModel: string;
  usedEmbeddingDimensions: number;
  usedRerankerModel?: string;
  usedEmbeddingProviderId?: string;
  retrievalMode: RetrievalMode;
  stages: RetrievalStageTrace[];
  timingMs: number;
}

export interface CitationItem {
  index: number;
  chunkId: string;
  documentId: string;
  documentTitle: string;
  knowledgeBaseId: string;
  /** 所属知识库名称，多知识库对比问答时用于标明引用来源库 */
  knowledgeBaseName?: string;
  chunkIndex: number;
  content: string;
  score: number;
  vectorScore?: number;
  keywordScore?: number;
  rerankScore?: number;
  sources?: Array<'vector' | 'keyword'>;
}

export interface CitationValidation {
  valid: boolean;
  checkedReferenceCount: number;
  referencedIndexes: number[];
  invalidIndexes: number[];
}

export interface ChatMessageArtifact {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'upload' | 'artifact';
  savedDocumentId?: string;
}

export interface PluginFileRecord {
  id: string;
  workspaceId: string;
  threadId?: string | null;
  messageId?: string | null;
  kind: 'upload' | 'artifact';
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  checksum: string;
  providerId: string;
  objectKey: string;
  savedDocumentId?: string | null;
  createdAt: string;
}

export interface ChatMessageWidget {
  id: string;
  kind: 'chart';
  title?: string;
  subtitle?: string;
  chartType: 'bar' | 'line' | 'area' | 'pie' | 'radar' | 'doughnut';
  categories: string[];
  series: Array<{ name: string; values: number[]; color?: string }>;
  unit?: string;
  allowTypeSwitch?: boolean;
}

export interface ChatMessage {
  id: string;
  threadId: string;
  role: 'user' | 'assistant';
  content: string;
  reasoning?: string;
  citations?: CitationItem[];
  citationValidation?: CitationValidation;
  knowledgeBaseId?: string | null;
  knowledgeBaseName?: string;
  /** 本轮对话挂载的全部知识库 ID 列表 */
  knowledgeBaseIds?: string[];
  /** 本轮对话挂载的全部知识库名称列表 */
  knowledgeBaseNames?: string[];
  model?: string;
  attachments?: string[];
  artifacts?: ChatMessageArtifact[];
  widgets?: ChatMessageWidget[];
  createdAt: string;
}

export interface ChatThreadSummary {
  id: string;
  title: string;
  knowledgeBaseId: string | null;
  /** 会话挂载的知识库 ID 列表（包含单库兼容场景） */
  knowledgeBaseIds?: string[];
  model?: string;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

/** 会话摘要分页结果，避免侧边栏一次载入工作区的全部历史记录。 */
export interface ChatThreadSummaryPage {
  items: ChatThreadSummary[];
  total: number;
  offset: number;
  limit: number;
}

export interface ChatThreadDetail extends ChatThreadSummary {
  messages: ChatMessage[];
}

export interface ChatStreamRequest {
  threadId?: string | null;
  message: string;
  knowledgeBaseId?: string | null;
  /** 多知识库同时挂载（最多 5 个）；与 knowledgeBaseId 合并去重 */
  knowledgeBaseIds?: string[];
  /** 关联个人场景空间 ID（自动应用空间专属指令与绑定知识库） */
  spaceId?: string | null;
  model?: string;
  /** 仅依据已选知识库资料回答，资料不足时要求模型明确说明。 */
  ragOnly?: boolean;
  /** 请求模型端点启用思考能力，最终是否生效由提供方和模型决定。 */
  enableThinking?: boolean;
  /** 选择直接回答、研究分析或资料摘要流程。 */
  taskMode?: HarnessTaskMode;
  /** 本轮对话临时停用的外部 MCP 扩展 ID 列表（不影响工作区全局开关）。 */
  disabledMcpServerIds?: string[];
  attachments?: Array<{ name: string; content?: string; pluginFileId?: string; mimeType?: string; sizeBytes?: number }>;
}

export type ChatStreamEvent =
  | { type: 'meta'; runId: string; threadId: string; title: string; model: string; resumeAnswer?: string; resumeReasoning?: string }
  | { type: 'model_route'; phase: 'attempt' | 'retry' | 'fallback'; task?: 'tool_selection' | 'answer'; providerId: string; model: string; attempt: number; reason?: string }
  | { type: 'tool_execution'; toolCallId: string; toolName: string; status: 'started' | 'awaiting_confirmation' | 'succeeded' | 'denied' | 'failed'; permission?: 'read' | 'write'; durationMs?: number; message?: string; confirmationId?: string; confirmationSummary?: string }
  | { type: 'citations'; citations: CitationItem[] }
  | { type: 'citation_validation'; validation: CitationValidation }
  | { type: 'retrieval_trace'; query?: string; retrievalMode: RetrievalMode; usedEmbeddingProviderId: string; usedEmbeddingModel: string; usedEmbeddingDimensions: number; usedRerankerModel?: string; stages: RetrievalStageTrace[]; timingMs: number; degradedKnowledgeBases?: string[] }
  | { type: 'answer_reset' }
  | { type: 'reasoning'; delta: string }
  | { type: 'delta'; delta: string }
  | { type: 'artifact'; artifacts: ChatMessageArtifact[] }
  | { type: 'widget'; widget: ChatMessageWidget }
  | { type: 'done'; thread: ChatThreadSummary; message: ChatMessage }
  | { type: 'error'; message: string };

export interface HarnessToolConfirmationRequest {
  runId: string;
  approvalId: string;
  toolCallId: string;
  toolName: string;
  summary: string;
  decision: 'approved' | 'denied' | null;
  error?: string;
}

export type HarnessRunStatus = 'running' | 'succeeded' | 'failed' | 'cancelled';

/** 一次可追溯的 Harness 执行摘要。 */
export interface HarnessRun {
  id: string;
  threadId: string;
  status: HarnessRunStatus;
  currentStep: string;
  query: string;
  knowledgeBaseId?: string;
  chatProviderId?: string;
  model?: string;
  taskMode: HarnessTaskMode;
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

/** Harness 执行期间持久化的事件，可按顺序还原执行轨迹。 */
export interface HarnessRunEvent {
  id: string;
  runId: string;
  sequence: number;
  event: ChatStreamEvent;
  createdAt: string;
}

/** 有权访问的 Harness 运行及可安全执行的恢复操作。 */
export interface HarnessRunDetail {
  run: HarnessRun;
  events: HarnessRunEvent[];
  actions: { canResume: boolean; canRetry: boolean };
}

export interface NoteItem {
  id: string;
  workspaceId: string;
  title: string;
  content: string;
  sourceThreadId?: string | null;
  linkedKnowledgeBaseId?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** 笔记列表使用的轻量摘要，正文只在打开单篇笔记时读取。 */
export interface NoteSummary {
  id: string;
  workspaceId: string;
  title: string;
  contentPreview: string;
  sourceThreadId?: string | null;
  linkedKnowledgeBaseId?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** 笔记摘要分页结果。 */
export interface NoteSummaryPage {
  items: NoteSummary[];
  total: number;
  offset: number;
  limit: number;
}

export interface CreateNoteRequest {
  title: string;
  content: string;
  sourceThreadId?: string | null;
}

export interface UpdateNoteRequest {
  title?: string;
  content?: string;
}

export interface IngestNoteRequest {
  knowledgeBaseId: string;
}

/** 知识库图片画廊条目（支持文档自动提取配图与独立上传图片）。 */
export interface KnowledgeGalleryImage {
  id: string;
  kind: 'extracted' | 'document';
  knowledgeBaseId: string;
  documentId: string;
  documentTitle: string;
  documentMimeType: string;
  documentSourceType: DocumentSourceType;
  imageIndex: number;
  pageNumber?: number;
  mimeType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  caption?: string;
  createdAt: string;
}

/** 知识库图片画廊分页结果，支持触底式无限加载。 */
export interface KnowledgeGalleryPage {
  items: KnowledgeGalleryImage[];
  total: number;
  offset: number;
  limit: number;
  hasMore: boolean;
  /** 按文档汇总的自动提取配图数量，用于在资料列表标注「含 N 张图」。 */
  documentImageCounts: Record<string, number>;
}

/** AI 知识导图主题分支节点。 */
export interface KnowledgeMindMapTopicNode {
  id: string;
  title: string;
  summary?: string;
  documentIds: string[];
  children?: KnowledgeMindMapTopicNode[];
}

/** 知识库级 AI 主题导图持久化记录。 */
export interface KnowledgeMindMapRecord {
  knowledgeBaseId: string;
  status: 'ready' | 'error';
  model: string;
  documentCount: number;
  summary: string;
  topics: KnowledgeMindMapTopicNode[];
  errorMessage?: string;
  updatedAt: string;
}

/** 单篇文档 AI 深度思维导图节点（支持多层级递归拆解与原文切片溯源）。 */
export interface DocumentMindMapNode {
  id: string;
  title: string;
  summary?: string;
  chunkIndices?: number[];
  children?: DocumentMindMapNode[];
}

/** 单篇文档 AI 深度思维导图持久化记录。 */
export interface DocumentMindMapRecord {
  documentId: string;
  knowledgeBaseId: string;
  status: 'ready' | 'error';
  model: string;
  chunkCount: number;
  rootTitle: string;
  summary: string;
  nodes: DocumentMindMapNode[];
  errorMessage?: string;
  updatedAt: string;
}

/** 知识库内单篇文档导图缓存状态摘要（用于左侧切换栏标识已生成状态）。 */
export interface DocumentMindMapStatusSummary {
  documentId: string;
  status: 'ready' | 'error';
  chunkCount: number;
  updatedAt: string;
}

/** 知识导图流式生成阶段。 */
export type MindMapStreamStage = 'reading' | 'analyzing' | 'streaming' | 'saving';

/** 知识导图流式生成实时进度载荷。 */
export interface MindMapGenerationProgress {
  stage: MindMapStreamStage;
  progress: number;
  message: string;
  model?: string;
  chunkCount?: number;
  inputChars?: number;
  charsGenerated?: number;
  discoveredSummary?: string;
  discoveredNodes?: Array<{ title: string; depth: number }>;
}

/** 知识导图流式生成 SSE 事件。 */
export type MindMapStreamEvent<TRecord = DocumentMindMapRecord | KnowledgeMindMapRecord> =
  | { type: 'progress'; progress: MindMapGenerationProgress }
  | { type: 'done'; mindMap: TRecord }
  | { type: 'error'; message: string };

/** MCP 外部扩展按业务领域分类（覆盖办公、搜索网页、财务、法务、教育、研发与自定义场景）。 */
export type McpDomainCategory = 'office' | 'search' | 'finance' | 'legal' | 'education' | 'engineering' | 'custom';

/** MCP 传输协议：Streamable HTTP 或本机 Stdio 子进程。 */
export type McpTransportType = 'http' | 'stdio';

/** MCP 身份认证方式：免密直连、密钥/Token 或 OAuth 2.1 账号授权登录。 */
export type McpAuthType = 'none' | 'token' | 'oauth';

/** OAuth 2.1 授权状态。 */
export type McpOAuthStatus = 'unauthenticated' | 'authorized' | 'expired';

/** 外部 MCP Server 暴露的单条工具定义。 */
export interface McpDiscoveredTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** 只读工具标记（来自 MCP readOnlyHint 或名称动词推断）：只读工具默认自动执行无需逐次确认 */
  readOnly?: boolean;
}

/** 工作区已配置的外部 MCP Server 记录（敏感 Header/Env/OAuth Token 值仅存加密凭据库，此处只返回元数据）。 */
export interface McpServerRecord {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  category: McpDomainCategory;
  transport: McpTransportType;
  authType: McpAuthType;
  oauthStatus: McpOAuthStatus;
  oauthExpiresAt?: string | null;
  oauthScope?: string | null;
  oauthClientId?: string | null;
  enabled: boolean;
  endpointUrl?: string;
  command?: string;
  args: string[];
  headerNames: string[];
  envKeys: string[];
  /** 为空表示工作区全局可用；非空时仅在挂载对应知识库时自动注入对话。 */
  boundKnowledgeBaseIds: string[];
  /** 为空表示启用全部已发现工具；非空时仅启用勾选白名单工具以防 Token 膨胀。 */
  enabledTools: string[];
  /** 调用该外部 MCP 工具前是否需要用户点击确认弹窗。 */
  requireConfirmation: boolean;
  discoveredTools: McpDiscoveredTool[];
  lastConnectedAt?: string | null;
  lastError?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateMcpServerRequest {
  name: string;
  description?: string;
  category: McpDomainCategory;
  transport: McpTransportType;
  authType?: McpAuthType;
  oauthClientId?: string;
  oauthClientSecret?: string;
  oauthScope?: string;
  enabled?: boolean;
  endpointUrl?: string;
  command?: string;
  args?: string[];
  headers?: Record<string, string>;
  env?: Record<string, string>;
  boundKnowledgeBaseIds?: string[];
  enabledTools?: string[];
  requireConfirmation?: boolean;
}

export interface UpdateMcpServerRequest {
  name?: string;
  description?: string;
  category?: McpDomainCategory;
  transport?: McpTransportType;
  authType?: McpAuthType;
  oauthClientId?: string;
  oauthClientSecret?: string;
  oauthScope?: string;
  enabled?: boolean;
  endpointUrl?: string;
  command?: string;
  args?: string[];
  /** 仅在显式提供时覆盖更新对应加密凭据；未提供则保留原凭据。 */
  headers?: Record<string, string>;
  env?: Record<string, string>;
  boundKnowledgeBaseIds?: string[];
  enabledTools?: string[];
  requireConfirmation?: boolean;
}

export interface McpOAuthStartResult {
  authorizationUrl: string;
  state: string;
  redirectUri: string;
  authorizationServer?: string;
}

export interface McpServerTestResult {
  ok: boolean;
  serverName?: string;
  serverVersion?: string;
  tools: McpDiscoveredTool[];
  durationMs: number;
  error?: string;
}

/** 对外开放（Knowria MCP Server / OpenAPI）API Key 权限范围。 */
export type ApiKeyScope = 'read' | 'read_write';

/** 对外开放 API Key 持久化元数据（不返回明文密钥）。 */
export interface ApiKeyRecord {
  id: string;
  workspaceId: string;
  name: string;
  keyPrefix: string;
  scope: ApiKeyScope;
  /** 为空表示可访问当前工作区全部知识库；非空时仅限访问指定知识库。 */
  allowedKnowledgeBaseIds: string[];
  createdBy: string;
  createdAt: string;
  expiresAt?: string | null;
  revokedAt?: string | null;
  lastUsedAt?: string | null;
}

export interface CreateApiKeyRequest {
  name: string;
  scope?: ApiKeyScope;
  allowedKnowledgeBaseIds?: string[];
  expiresInDays?: number | null;
}

export interface CreatedApiKeyResult {
  apiKey: ApiKeyRecord;
  /** 仅在创建瞬间返回一次明文 Bearer 密钥，服务端只存 SHA-256 哈希。 */
  secretKey: string;
}

/** 阿里云百炼 MCP 广场连接配置状态（API Key 仅加密存于服务端，不返回明文）。 */
export type IconAssetCategory = 'kb' | 'file_type' | 'mcp' | 'admin' | 'custom';

export type IconAssetSource = 'ai' | 'upload' | 'builtin_override';

export type IconSvgStyle = 'feishu-flat' | 'apple-minimal' | 'duotone-badge' | 'line-clean';

export interface IconAssetRecord {
  id: string;
  workspaceId: string;
  name: string;
  category: IconAssetCategory;
  /** 可选系统图标槽位，例如 kb:book / file:pdf / mcp:notion / admin:overview；设置后全站自动热替换 */
  slotKey?: string | null;
  svgContent: string;
  prompt?: string | null;
  modelUsed?: string | null;
  source: IconAssetSource;
  createdAt: string;
  updatedAt: string;
}

export interface CreateIconAssetRequest {
  name: string;
  category: IconAssetCategory;
  slotKey?: string | null;
  svgContent: string;
  prompt?: string | null;
  modelUsed?: string | null;
  source?: IconAssetSource;
}

export interface UpdateIconAssetRequest {
  name?: string;
  category?: IconAssetCategory;
  slotKey?: string | null;
  svgContent?: string;
  prompt?: string | null;
  modelUsed?: string | null;
}

export interface GenerateIconSvgRequest {
  prompt: string;
  style?: IconSvgStyle;
  primaryColor?: string;
  /** 允许从当前已配置的任意对话模型中自由切换 */
  model?: string;
  /** 可选指定模型端点，默认 chat */
  endpoint?: 'chat' | 'chatFallback' | 'toolSelection';
  /** 多轮微调时传入上一次生成的 SVG */
  previousSvg?: string;
  /** 多轮微调指令，如“线条更圆润、主色换飞书蓝” */
  refinement?: string;
}

export interface GenerateIconSvgResponse {
  svgContent: string;
  modelUsed: string;
  suggestedName?: string;
}

/* -------------------------------------------------------------------------- */
/* 统一模型配置服务（Model Configuration Service）契约                            */
/* 模型配置不再来自环境变量，统一由模型配置服务提供：                             */
/* - Profile：可复用的模型服务档案（端点 + 凭据引用 + 能力声明）                     */
/* - Binding：将 Profile 与具体模型绑定到 8 种运行角色                              */
/* - Runtime：运行参数（重试、超时等）                                             */
/* -------------------------------------------------------------------------- */

/** 运行时可绑定的模型角色 */
export type ModelRole =
  | 'chat'
  | 'chatFallback'
  | 'toolSelectionModel'
  | 'embedding'
  | 'reranker'
  | 'imageUnderstanding'
  | 'audioTranscription'
  | 'audioSpeech';

/** 端点能力声明（与模型适配器注册能力对齐） */
export type ModelEndpointCapability =
  | 'chat'
  | 'model-list'
  | 'embedding'
  | 'reranker'
  | 'image-understanding'
  | 'audio-transcription'
  | 'audio-speech';

/** 配置作用域（预留用户级/空间级覆盖；当前持久化为 instance 作用域，工作区可查看） */
export type ModelConfigScope = 'instance' | 'workspace';

/** 统一配置来源：本地持久化配置或远端统一配置服务 */
export type ModelConfigSourceKind = 'local' | 'remote';

/** 模型服务档案：一组服务地址、认证凭据与协议能力的组合，可绑定到多个角色 */
export interface ModelServiceProfile {
  id: string;
  name: string;
  providerId: string;
  baseUrl: string;
  /** 凭据是否已写入凭据存储；公开接口不返回 apiKey 明文 */
  apiKeyConfigured?: boolean;
  /** 仅写入/内部运行时使用；对外读取恒为空字符串 */
  apiKey?: string;
  /** 该服务档案支持的能力 */
  capabilities: ModelEndpointCapability[];
  /** 已保存/已拉取过的可用模型 ID 列表（供角色下拉直接选择） */
  availableModels?: string[];
  requestTimeoutMs?: number;
  /** 凭据在凭据存储中的命名空间标识（远端托管模式可为远端凭据引用） */
  credentialRef?: string;
  createdAt?: string;
  updatedAt?: string;
}

/** 某个角色对模型服务档案的绑定 */
export interface ModelRoleBinding {
  profileId: string;
  model: string;
  /** 仅 embedding 角色使用：0 表示自动维度 */
  dimensions?: number;
  /** 仅 audioSpeech 角色使用：音色 */
  voice?: string;
}

/** 外部 MCP 工具确认策略（行为设置）：read_only_auto 只读自动执行、全部写入按需确认；confirm_all 含读取也全部确认；auto_all 全部信任自动执行。 */
export type ExternalMcpConfirmationPolicy = 'read_only_auto' | 'confirm_all' | 'auto_all';

/** Agent 行为偏好：真实作用于对话 Harness 循环（语言、上下文、思考、预算、溯源、引用、补充检索、MCP 确认）。 */
export interface AgentBehaviorSettings {
  /** 回复语言：留空自动跟随用户提问语言 */
  replyLanguage: string;
  /** 保留更多对话上下文（开启带最近 20 条消息，关闭精简为最近 6 条以节省 token） */
  fullConversationContext: boolean;
  /** 显示思考过程（开启模型思考与消息内思考折叠卡，关闭则跳过深度思考直接作答） */
  showReasoning: boolean;
  /** 工具调用预算提醒（只提醒不硬截断：向模型提示工具预算并在工具回包后附带已用次数） */
  toolBudgetReminder: boolean;
  /** 默认严格依据资料回答（即使未手动打开「仅知识库」，也要求优先引用挂载资料并明确说明资料缺口） */
  strictKnowledgeGrounding: boolean;
  /** 引用编号核验提示（检查回答中的 [n] 是否对应真实检索到的资料并记录校验结果） */
  citationValidation: boolean;
  /** 允许主动补充检索（开启后模型可在首轮资料不足时调用工具继续查证；关闭后仅基于首轮资料作答，响应更快） */
  proactiveRetrieval: boolean;
  /** 外部 MCP 工具确认策略 */
  externalMcpConfirmation: ExternalMcpConfirmationPolicy;
}

export const DEFAULT_AGENT_BEHAVIOR_SETTINGS: AgentBehaviorSettings = {
  replyLanguage: '',
  fullConversationContext: true,
  showReasoning: true,
  toolBudgetReminder: false,
  strictKnowledgeGrounding: false,
  citationValidation: true,
  proactiveRetrieval: true,
  externalMcpConfirmation: 'read_only_auto',
};

export interface ModelRuntimeParameters {
  chatRetryCount: number;
  chatTimeoutMs: number;
}

/** 自定义对话模型条目：将某个模型名绑定到指定的模型服务网关（Profile），支持同一网关挂多个模型并在聊天中切换。 */
export interface CustomChatModelEntry {
  id: string;
  model: string;
  profileId: string;
}

export interface ModelConfiguration {
  version: 1;
  scope: ModelConfigScope;
  source: ModelConfigSourceKind;
  profiles: ModelServiceProfile[];
  bindings: Partial<Record<ModelRole, ModelRoleBinding>>;
  runtime: ModelRuntimeParameters;
  behavior?: AgentBehaviorSettings;
  customChatModels?: CustomChatModelEntry[];
  updatedAt: string;
}

/** 角色绑定校验与更新说明 */
export interface UpdateModelConfigurationRequest {
  profiles: Array<Partial<ModelServiceProfile> & { id: string; name: string; baseUrl: string; providerId?: string }>;
  bindings: Partial<Record<ModelRole, ModelRoleBinding | null>>;
  runtime?: Partial<ModelRuntimeParameters>;
  scope?: ModelConfigScope;
}

export const MODEL_ROLE_LABELS: Record<ModelRole, string> = {
  chat: '主对话模型',
  chatFallback: '备用对话模型',
  toolSelectionModel: '工具决策模型',
  embedding: '向量模型 (Embedding)',
  reranker: '重排模型 (Reranker)',
  imageUnderstanding: '图像理解 / OCR',
  audioTranscription: '语音转写 (STT)',
  audioSpeech: '语音朗读 (TTS)',
};

/** 每个角色所需满足的模型能力 */
export const MODEL_ROLE_CAPABILITIES: Record<ModelRole, ModelEndpointCapability> = {
  chat: 'chat',
  chatFallback: 'chat',
  toolSelectionModel: 'chat',
  embedding: 'embedding',
  reranker: 'reranker',
  imageUnderstanding: 'image-understanding',
  audioTranscription: 'audio-transcription',
  audioSpeech: 'audio-speech',
};

/** 角色端点连通性测试请求（按 Profile + 角色能力测试） */
export interface TestModelRoleEndpointRequest {
  profileId?: string;
  profile?: {
    providerId?: string;
    baseUrl: string;
    apiKey?: string;
    requestTimeoutMs?: number;
  };
  role: ModelRole;
  model: string;
  dimensions?: number;
  voice?: string;
}

export type ModelRoleEndpointTestResult =
  | { ok: true; role: ModelRole; kind: 'chat'; durationMs: number; model: string; sample: string }
  | { ok: true; role: ModelRole; kind: 'embedding'; durationMs: number; model: string; dimensions: number }
  | { ok: true; role: ModelRole; kind: 'reranker'; durationMs: number; model: string; returnedCandidates: number };

/** 按 Profile 拉取模型列表请求 */
export interface ListProfileModelsRequest {
  profileId?: string;
  profile?: { providerId?: string; baseUrl: string; apiKey?: string; requestTimeoutMs?: number };
}

/** 新手初始化向导完成状态（按 userId 持久化在 app_settings） */
export interface OnboardingStatus {
  completed: boolean;
  skipped: boolean;
  completedAt?: string;
  updatedAt?: string;
}

export interface OnboardingStorageCheck {
  providerName: string;
  kind: 'local' | 's3-compatible' | 'unknown';
  pathOrBucket: string;
  writable: boolean;
  message: string;
  fileCount?: number;
}

export interface OnboardingCheckItem {
  available: boolean;
  label: string;
  detail: string;
}

/** 初始化向导第 1 步本机环境自检快照 */
export interface OnboardingEnvironmentSnapshot {
  storage: OnboardingStorageCheck;
  credential: OnboardingCheckItem;
  sandbox: OnboardingCheckItem & {
    pythonAvailable: boolean;
    pythonVersion?: string;
    osSandboxAvailable: boolean;
  };
  ffmpeg: OnboardingCheckItem;
  libreOffice: OnboardingCheckItem;
  checkedAt: string;
}

/** 个人长期记忆分类（按日常工作维度划分） */
export type UserMemoryCategory = 'preference' | 'profile' | 'project' | 'rule';

export interface UserMemoryItem {
  id: string;
  category: UserMemoryCategory;
  content: string;
  source: 'auto' | 'manual';
  sourceThreadId?: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UserMemoryStore {
  enabled: boolean;
  autoExtract: boolean;
  items: UserMemoryItem[];
  updatedAt: string;
}

/** 本地目录自动监听同步配置 */
export type FolderWatchStatus = 'watching' | 'syncing' | 'paused' | 'error';

export interface FolderWatchBinding {
  id: string;
  workspaceId: string;
  knowledgeBaseId: string;
  folderPath: string;
  recursive: boolean;
  enabled: boolean;
  syncDeletes: boolean;
  status: FolderWatchStatus;
  lastError?: string;
  lastSyncedAt?: string;
  trackedFileCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface FolderWatchSyncSummary {
  binding: FolderWatchBinding;
  addedCount: number;
  updatedCount: number;
  deletedCount: number;
  skippedCount: number;
}

/** 桌面全局快捷浮窗跳转主窗口目标 */
export interface DesktopNavigateTarget {
  section: 'chat' | 'notes' | 'knowledge';
  threadId?: string;
  noteId?: string;
  knowledgeBaseId?: string;
}

export interface DesktopQuickBarStatus {
  supported: boolean;
  enabled: boolean;
  accelerator: string;
  registered: boolean;
}

/** 受控本地目录授权（供对话 Agent 与自动化任务读写本机指定目录） */
export type LocalDirectoryAccessMode = 'read' | 'read_write';

export interface AuthorizedLocalDirectory {
  id: string;
  workspaceId: string;
  label: string;
  folderPath: string;
  accessMode: LocalDirectoryAccessMode;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

/** 后台自动化规则与运行记录 */
export type AutomationTriggerType = 'schedule' | 'folder_event';
export type AutomationScheduleKind = 'interval' | 'daily' | 'weekly';
export type AutomationDeliveryTarget = 'note' | 'thread' | 'local_file';
export type AutomationRunStatus = 'running' | 'succeeded' | 'failed';

export interface AutomationScheduleConfig {
  kind: AutomationScheduleKind;
  /** interval 模式下每隔多少分钟执行一次（15 ~ 10080） */
  intervalMinutes?: number;
  /** daily / weekly 模式的小时（0 ~ 23） */
  hour?: number;
  /** daily / weekly 模式的分钟（0 ~ 59） */
  minute?: number;
  /** weekly 模式的星期几（0=周日 .. 6=周六） */
  weekday?: number;
}

export interface AutomationRule {
  id: string;
  workspaceId: string;
  createdBy: string;
  name: string;
  description?: string;
  prompt: string;
  triggerType: AutomationTriggerType;
  schedule?: AutomationScheduleConfig;
  folderWatchId?: string;
  spaceId?: string;
  knowledgeBaseIds: string[];
  deliveryTarget: AutomationDeliveryTarget;
  localDirectoryId?: string;
  localFilePattern?: string;
  enabled: boolean;
  lastRunAt?: string;
  nextRunAt?: string;
  lastRunStatus?: AutomationRunStatus;
  lastError?: string;
  runCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AutomationRunRecord {
  id: string;
  automationId: string;
  automationName: string;
  workspaceId: string;
  triggerReason: 'schedule' | 'folder_event' | 'manual';
  status: AutomationRunStatus;
  summary?: string;
  outputNoteId?: string;
  outputThreadId?: string;
  outputFilePath?: string;
  error?: string;
  startedAt: string;
  finishedAt?: string;
}

/** 个人场景空间（Spaces）与场景模板（Playbooks） */
export type SpaceAccentTone = 'blue' | 'slate' | 'emerald' | 'amber' | 'rose';

export interface SpaceRecord {
  id: string;
  workspaceId: string;
  createdBy: string;
  name: string;
  description: string;
  tone: SpaceAccentTone;
  instructions: string;
  knowledgeBaseIds: string[];
  folderWatchIds: string[];
  authorizedDirectoryIds: string[];
  mcpServerIds: string[];
  pinnedNoteIds: string[];
  defaultModel?: string;
  defaultTaskMode?: HarnessTaskMode;
  templateId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SpacePlaybookTemplate {
  id: string;
  name: string;
  category: string;
  description: string;
  tone: SpaceAccentTone;
  instructions: string;
  defaultTaskMode: HarnessTaskMode;
  suggestedAutomation?: {
    name: string;
    prompt: string;
    triggerType: AutomationTriggerType;
    schedule?: AutomationScheduleConfig;
    deliveryTarget: AutomationDeliveryTarget;
  };
}

/** 随身伴侣页待确认项摘要 */
export interface PendingApprovalSummary {
  runId: string;
  threadId: string;
  query: string;
  approvalId: string;
  toolName: string;
  summary: string;
  createdAt: string;
}

