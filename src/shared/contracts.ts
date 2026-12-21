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

export type KnowledgeBaseIconId =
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

export interface StorageProviderConfig {
  id: string;
  name: string;
  kind: StorageProviderKind;
  enabled: boolean;
  isDefault: boolean;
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
  model?: string;
  attachments?: string[];
  createdAt: string;
}

export interface ChatThreadSummary {
  id: string;
  title: string;
  knowledgeBaseId: string | null;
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
  model?: string;
  /** 仅依据已选知识库资料回答，资料不足时要求模型明确说明。 */
  ragOnly?: boolean;
  /** 请求模型端点启用思考能力，最终是否生效由提供方和模型决定。 */
  enableThinking?: boolean;
  /** 选择直接回答、研究分析或资料摘要流程。 */
  taskMode?: HarnessTaskMode;
  attachments?: Array<{ name: string; content?: string }>;
}

export type ChatStreamEvent =
  | { type: 'meta'; runId: string; threadId: string; title: string; model: string; resumeAnswer?: string; resumeReasoning?: string }
  | { type: 'model_route'; phase: 'attempt' | 'retry' | 'fallback'; task?: 'tool_selection' | 'answer'; providerId: string; model: string; attempt: number; reason?: string }
  | { type: 'tool_execution'; toolCallId: string; toolName: string; status: 'started' | 'awaiting_confirmation' | 'succeeded' | 'denied' | 'failed'; permission?: 'read' | 'write'; durationMs?: number; message?: string; confirmationId?: string; confirmationSummary?: string }
  | { type: 'citations'; citations: CitationItem[] }
  | { type: 'citation_validation'; validation: CitationValidation }
  | { type: 'retrieval_trace'; query?: string; retrievalMode: RetrievalMode; usedEmbeddingProviderId: string; usedEmbeddingModel: string; usedEmbeddingDimensions: number; usedRerankerModel?: string; stages: RetrievalStageTrace[]; timingMs: number }
  | { type: 'reasoning'; delta: string }
  | { type: 'delta'; delta: string }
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
