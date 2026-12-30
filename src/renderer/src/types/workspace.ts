export type {
  ApiKeyRecord,
  ApiKeyScope,
  AudioSpeechConfig,
  BackgroundTask,
  BackgroundTaskStatus,
  BackgroundTaskType,
  BuiltinKnowledgeBaseIconId,
  ChatMessage,
  ChatStreamEvent,
  ChatStreamRequest,
  ChatThreadDetail,
  ChatThreadSummary,
  ChatThreadSummaryPage,
  CitationItem,
  CreateApiKeyRequest,
  CreatedApiKeyResult,
  CreateIconAssetRequest,
  CreateKnowledgeBaseRequest,
  CreateMcpServerRequest,
  CreateStorageMigrationRequest,
  CreateNoteRequest,
  DocumentChunk,
  DocumentContentSearchPage,
  DocumentContentSearchResult,
  DuplicateDocumentConflict,
  DocumentReaderResult,
  DocumentMindMapNode,
  DocumentMindMapRecord,
  DocumentMindMapStatusSummary,
  DocumentSourceType,
  DocumentStatus,
  EmbeddingConfig,
  GlobalModelSettings,
  GenerateIconSvgRequest,
  GenerateIconSvgResponse,
  UpdateGlobalModelSettings,
  HarnessRun,
  HarnessRunDetail,
  HarnessRunEvent,
  HarnessTaskMode,
  HarnessToolConfirmationRequest,
  IconAssetCategory,
  IconAssetRecord,
  IconAssetSource,
  IconSvgStyle,
  IngestDocumentRequest,
  IngestNoteRequest,
  KnowledgeBase,
  KnowledgeBaseIconId,
  KnowledgeBasePermission,
  KnowledgeBasePermissionRecord,
  KnowledgeBaseRagConfig,
  KnowledgeBaseShareLinkRecord,
  KnowledgeDocumentCategory,
  KnowledgeDocumentFilters,
  KnowledgeDocument,
  KnowledgeDocumentPage,
  KnowledgeGalleryImage,
  KnowledgeGalleryPage,
  KnowledgeMindMapRecord,
  KnowledgeMindMapTopicNode,
  McpAuthType,
  McpDiscoveredTool,
  McpDomainCategory,
  McpOAuthStartResult,
  McpOAuthStatus,
  McpServerRecord,
  McpServerTestResult,
  McpTransportType,
  MindMapGenerationProgress,
  MindMapStreamEvent,
  MindMapStreamStage,
  NoteItem,
  NoteSummary,
  NoteSummaryPage,
  ProviderEndpointConfig,
  RagModelEndpointCapability,
  RagModelEndpointTestResult,
  RemoteModelInfo,
  RetrievalMode,
  RetrieveRequest,
  RetrieveResponse,
  RetrievedChunk,
  StorageProviderConfig,
  StorageProviderHealth,
  UpdateIconAssetRequest,
  UpdateKnowledgeBaseRequest,
  UpdateMcpServerRequest,
  UpdateDocumentOrganizationRequest,
  SharedKnowledgeAnswer,
  SharedKnowledgeBaseInfo,
  UpdateNoteRequest,
  SyncApplyResult,
  SyncBatch,
  SyncChange,
  SyncConflict,
  SyncConflictResolutionResult,
  SyncCursor,
  SyncCursorAcknowledgement,
  SyncDeviceRecord,
  SyncDeviceStatus,
  SyncObjectUploadResult,
  SyncObjectUploadSessionState,
  SyncJsonValue,
  SyncSubmissionResult,
} from '../../../shared/contracts';

export interface WorkspaceRecord {
  id: string;
  name: string;
  kind: 'personal' | 'team';
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  role?: WorkspaceRole;
}

export type WorkspaceRole = 'owner' | 'admin' | 'member' | 'viewer';

export interface WorkspaceMemberRecord {
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
  joinedAt: string;
  displayName: string;
  status: 'active' | 'disabled';
  isCurrentUser?: boolean;
}

export interface WorkspaceInvitationRecord {
  id: string;
  workspaceId: string;
  role: WorkspaceRole;
  createdBy: string;
  createdAt: string;
  expiresAt: string;
  acceptedBy?: string;
  acceptedAt?: string;
  revokedAt?: string;
  status: 'pending' | 'accepted' | 'expired' | 'revoked';
}

export type ActiveSection = 'chat' | 'spaces' | 'knowledge' | 'notes';

export type ThemeMode = 'light' | 'dark';

export interface ComposerAttachment {
  name: string;
  content?: string;
  sizeBytes?: number;
  pluginFileId?: string;
  mimeType?: string;
}

export interface HarnessTraceStep {
  id: string;
  kind: 'retrieval' | 'tool' | 'route' | 'citation_check';
  title: string;
  detail?: string;
  status: 'running' | 'succeeded' | 'failed' | 'denied' | 'awaiting_confirmation';
  durationMs?: number;
  toolName?: string;
}

export interface HarnessMessageTrace {
  runId?: string;
  startedAt: number;
  finishedAt?: number;
  steps: HarnessTraceStep[];
}
export type {
  ModelRole,
  ModelEndpointCapability,
  ModelConfigScope,
  ModelConfigSourceKind,
  ModelServiceProfile,
  ModelRoleBinding,
  ModelRuntimeParameters,
  ModelConfiguration,
  UpdateModelConfigurationRequest,
  ModelRoleEndpointTestResult,
  TestModelRoleEndpointRequest,
  ListProfileModelsRequest,
  UserMemoryCategory,
  UserMemoryItem,
  UserMemoryStore,
  FolderWatchBinding,
  FolderWatchSyncSummary,
  DesktopNavigateTarget,
  DesktopQuickBarStatus,
  LocalDirectoryAccessMode,
  AuthorizedLocalDirectory,
  AutomationTriggerType,
  AutomationScheduleKind,
  AutomationDeliveryTarget,
  AutomationRunStatus,
  AutomationScheduleConfig,
  AutomationRule,
  AutomationRunRecord,
  SpaceAccentTone,
  SpaceRecord,
  SpacePlaybookTemplate,
  PendingApprovalSummary,
} from '../../../shared/contracts';
export { MODEL_ROLE_LABELS, MODEL_ROLE_CAPABILITIES } from '../../../shared/contracts';
