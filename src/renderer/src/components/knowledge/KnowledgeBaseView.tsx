import { motion } from 'framer-motion';
import { FilePlus2, Sparkles,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  FlaskConical,
  GitFork,
  Globe,
  Image as ImageIcon,
  Layers,
  List,
  Loader2,
  MessageSquare,
  MoreHorizontal,
  Music,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Share2,
  SlidersHorizontal,
  Settings2,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent } from 'react';
import type { ReactNode } from 'react';
import { Button, Dialog, Drawer, Dropdown, MessagePlugin, Select, Switch } from 'tdesign-react';
import { notifyError } from '../../lib/notify';
import type { DropdownOption } from 'tdesign-react';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import { NAV_PILL_SPRING, PAGE_TRANSITION } from '../../lib/motion';
import { FileTypeIcon, getFileTypeLabel } from '../icons/FileTypeIcon';
import {
  inferKnowledgeBaseIconId,
  KnowledgeBaseIcon,
  KnowledgeBaseIconPicker,
} from '../icons/KnowledgeBaseIcon';
import { DocumentPreviewModal, type DocumentPreviewTab } from './DocumentPreviewModal';
import { confirmAction } from '../ui/ConfirmDialogHost';
import {
  MiniHoppingUploadPill,
  UploadDocumentsModal,
  type UploadCompletionSummary,
  type UploadModalTab,
  type UploadQueueFileItem,
} from './UploadDocumentsModal';
import { KnowledgeBaseAccessDrawer } from './KnowledgeBaseAccessDrawer';
import { IngestionPipelineFlow } from './IngestionPipelineFlow';
import type { KnowledgeCategoryFilter } from './KnowledgeCompositionBar';
import { KnowledgeGalleryView } from './KnowledgeGalleryView';
import { KnowledgeMindMapView, type MindMapTargetId } from './KnowledgeMindMapView';
import { SUPPORTED_DOCUMENT_EXTENSIONS } from '../../../../shared/document-types';
import type {
  BackgroundTask,
  DocumentChunk,
  DocumentContentSearchResult,
  DocumentReaderResult,
  DuplicateDocumentConflict,
  DocumentMindMapRecord,
  DocumentMindMapStatusSummary,
  KnowledgeBase,
  KnowledgeBaseIconId,
  KnowledgeDocument,
  KnowledgeGalleryImage,
  KnowledgeMindMapRecord,
  MindMapGenerationProgress,
  RetrievalMode,
  RetrieveResponse,
} from '../../types/workspace';

export type KnowledgeBaseTab = 'documents' | 'retrieve' | 'config';

const DOCUMENT_FILE_ACCEPT = SUPPORTED_DOCUMENT_EXTENSIONS.map(extension => `.${extension}`).join(',');
const DOCUMENTS_PER_PAGE = 30;
const GALLERY_PAGE_SIZE = 24;

interface FileImportBatch {
  id: string;
  knowledgeBaseId: string;
  tasks: Array<{ id: string; fileName: string }>;
  uploadErrors: string[];
  skippedCount: number;
  nextTaskIndex: number;
  succeededCount: number;
  taskErrors: string[];
}

interface SelectedImportFile {
  name: string;
  folderPath?: string;
  read: () => Promise<File>;
}

type DuplicateResolution = 'replace' | 'copy' | 'skip';

function getContentSearchExcerpt(content: string, query: string): string {
  const tokens = query.trim().split(/\s+/u).filter(Boolean);
  const lowerContent = content.toLocaleLowerCase();
  const matchIndex = tokens
    .map((token) => lowerContent.indexOf(token.toLocaleLowerCase()))
    .filter((index) => index >= 0)
    .sort((left, right) => left - right)[0] ?? 0;
  const start = Math.max(0, matchIndex - 90);
  const end = Math.min(content.length, matchIndex + 240);
  return `${start > 0 ? '…' : ''}${content.slice(start, end).trim()}${end < content.length ? '…' : ''}`;
}

function highlightSearchText(content: string, query: string): ReactNode[] {
  const tokens = query.trim().split(/\s+/u).filter(Boolean).map((token) => token.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'));
  if (tokens.length === 0) return [content];
  const matcher = new RegExp(`(${tokens.join('|')})`, 'giu');
  return content.split(matcher).map((part, index) => {
    const isMatch = tokens.some((token) => part.toLocaleLowerCase() === token.replaceAll('\\', '').toLocaleLowerCase());
    return isMatch
      ? <mark key={index} className="rounded-sm bg-amber-200/80 px-0.5 text-ink dark:bg-amber-700/50">{part}</mark>
      : <span key={index}>{part}</span>;
  });
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** 递归读取拖入的文件夹条目，并保留相对目录用于知识库内整理。 */
async function readDroppedFileEntry(
  entry: FileSystemEntry,
  parentPath = '',
): Promise<Array<{ file: File; folderPath: string }>> {
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => {
      (entry as FileSystemFileEntry).file(resolve, reject);
    });
    return [{ file, folderPath: parentPath }];
  }
  if (!entry.isDirectory) return [];
  const directory = entry as FileSystemDirectoryEntry;
  const currentPath = parentPath ? `${parentPath}/${directory.name}` : directory.name;
  const reader = directory.createReader();
  const childEntries: FileSystemEntry[] = [];
  while (true) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (batch.length === 0) break;
    childEntries.push(...batch);
  }
  const descendants = await Promise.all(childEntries.map(child => readDroppedFileEntry(child, currentPath)));
  return descendants.flat();
}

function formatRelativeDate(iso?: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffMin = Math.floor((Date.now() - ts) / 60_000);
  if (diffMin < 1) return '刚刚更新';
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} 小时前`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays} 天前`;
  return new Date(ts).toLocaleDateString('zh-CN');
}

function documentTypeLabel(mimeType: string, sourceType?: string, title?: string): string {
  return getFileTypeLabel({ mimeType, sourceType, title });
}

interface KnowledgeBaseViewProps {
  knowledgeBases: KnowledgeBase[];
  canWrite: boolean;
  canManageWorkspace: boolean;
  selectedKbId: string | null;
  initialTab?: KnowledgeBaseTab;
  onSelectKb: (kbId: string | null) => void;
  onRefreshKnowledgeBases: () => Promise<void>;
  onOpenSavedNote?: (noteId: string) => void;
  onChatWithKnowledgeBase: (kbId: string, initialPrompt?: string) => void;
}

export function KnowledgeBaseView({
  knowledgeBases,
  canWrite,
  canManageWorkspace,
  selectedKbId,
  initialTab = 'documents',
  onSelectKb,
  onRefreshKnowledgeBases,
  onOpenSavedNote,
  onChatWithKnowledgeBase,
}: KnowledgeBaseViewProps) {
  // 格局 A：selectedKbId 为 null 时停留在「知识库广场」，点击某库进入单库大画布
  const activeKb = selectedKbId
    ? knowledgeBases.find((kb) => kb.id === selectedKbId) ?? null
    : null;
  const activeKbIdRef = useRef<string | null>(activeKb?.id ?? null);

  // 广场搜索、手动刷新 & 新建知识库弹窗
  const [hubSearch, setHubSearch] = useState('');
  const [isRefreshingHub, setIsRefreshingHub] = useState(false);
  const [isRefreshingActiveKb, setIsRefreshingActiveKb] = useState(false);
  const [isExportingKnowledgeBase, setIsExportingKnowledgeBase] = useState(false);
  const [isAccessDrawerOpen, setIsAccessDrawerOpen] = useState(false);
  const [isCreatingKb, setIsCreatingKb] = useState(false);
  const [editingKb, setEditingKb] = useState<KnowledgeBase | null>(null);
  const [organizingDocument, setOrganizingDocument] = useState<KnowledgeDocument | null>(null);
  const [organizationFolder, setOrganizationFolder] = useState('');
  const [organizationTags, setOrganizationTags] = useState('');
  const [isSavingOrganization, setIsSavingOrganization] = useState(false);
  const [movingDocument, setMovingDocument] = useState<KnowledgeDocument | null>(null);
  const [moveTargetKnowledgeBaseId, setMoveTargetKnowledgeBaseId] = useState('');
  const [isMovingDocument, setIsMovingDocument] = useState(false);
  const [isSubmittingKb, setIsSubmittingKb] = useState(false);
  const [createKbError, setCreateKbError] = useState<string | null>(null);
  const [newKbName, setNewKbName] = useState('');
  const [newKbDesc, setNewKbDesc] = useState('');
  const [newKbIcon, setNewKbIcon] = useState<KnowledgeBaseIconId>('folder');

  // 右侧「知识库设置与召回测试」抽屉
  const [settingsDrawerTab, setSettingsDrawerTab] = useState<'retrieve' | 'config' | null>(null);

  // 文档管理态
  const [documents, setDocuments] = useState<KnowledgeDocument[]>([]);
  const [matchingDocumentsCount, setMatchingDocumentsCount] = useState(0);
  const [documentsTotalCount, setDocumentsTotalCount] = useState(0);
  const [documentsLoadError, setDocumentsLoadError] = useState<string | null>(null);
  const [documentLoadAttempt, setDocumentLoadAttempt] = useState(0);
  const [documentSearch, setDocumentSearch] = useState('');
  const [folderFilter, setFolderFilter] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [isDocumentFilterPanelOpen, setIsDocumentFilterPanelOpen] = useState(false);
  const [documentContentResults, setDocumentContentResults] = useState<DocumentContentSearchResult[]>([]);
  const [documentContentTotal, setDocumentContentTotal] = useState(0);
  const [selectedDocumentIds, setSelectedDocumentIds] = useState<Set<string>>(() => new Set());
  const [isBatchDeletingDocuments, setIsBatchDeletingDocuments] = useState(false);
  const [batchMovingDocumentIds, setBatchMovingDocumentIds] = useState<string[] | null>(null);
  const [isBatchMovingDocuments, setIsBatchMovingDocuments] = useState(false);
  const [retryingDocumentIds, setRetryingDocumentIds] = useState<Set<string>>(() => new Set());
  const [refreshingUrlDocumentIds, setRefreshingUrlDocumentIds] = useState<Set<string>>(() => new Set());
  const [documentPage, setDocumentPage] = useState(0);
  const [isLoadingDocs, setIsLoadingDocs] = useState(false);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [uploadModalTab, setUploadModalTab] = useState<UploadModalTab>('files');
  const [uploadCompletion, setUploadCompletion] = useState<UploadCompletionSummary | null>(null);
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteContent, setPasteContent] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [isIngesting, setIsIngesting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isStatusProgress, setIsStatusProgress] = useState(false);
  const [pendingFileBatch, setPendingFileBatch] = useState<FileImportBatch | null>(null);
  const [fileImportErrors, setFileImportErrors] = useState<string[]>([]);
  const [duplicateConflict, setDuplicateConflict] = useState<DuplicateDocumentConflict | null>(null);
  const duplicateResolutionResolver = useRef<((resolution: DuplicateResolution) => void) | null>(null);
  const [expandedDocId, setExpandedDocId] = useState<string | null>(null);
  const [highlightedChunkIndex, setHighlightedChunkIndex] = useState<number | null>(null);
  const [readerDocument, setReaderDocument] = useState<KnowledgeDocument | null>(null);
  const [readerContent, setReaderContent] = useState<string | null>(null);
  const [readerLoading, setReaderLoading] = useState(false);
  const [readerError, setReaderError] = useState<string | null>(null);
  const [readerTab, setReaderTab] = useState<DocumentPreviewTab>('preview');
  const [docViewMode, setDocViewMode] = useState<'list' | 'gallery' | 'mindmap'>('list');
  const [categoryFilter, setCategoryFilter] = useState<KnowledgeCategoryFilter>('all');
  const [galleryImages, setGalleryImages] = useState<KnowledgeGalleryImage[]>([]);
  const [galleryTotal, setGalleryTotal] = useState(0);
  const [galleryHasMore, setGalleryHasMore] = useState(false);
  const [galleryDocImageCounts, setGalleryDocImageCounts] = useState<Record<string, number>>({});
  const [isLoadingGallery, setIsLoadingGallery] = useState(false);
  const [isLoadingMoreGallery, setIsLoadingMoreGallery] = useState(false);
  const [mindMapTargetId, setMindMapTargetId] = useState<MindMapTargetId>('kb');
  const mindMapTargetTouchedRef = useRef(false);
  const [mindMap, setMindMap] = useState<KnowledgeMindMapRecord | null>(null);
  const [isLoadingMindMap, setIsLoadingMindMap] = useState(false);
  const [isGeneratingMindMap, setIsGeneratingMindMap] = useState(false);
  const [kbMindMapProgress, setKbMindMapProgress] = useState<MindMapGenerationProgress | null>(null);
  const [mindMapError, setMindMapError] = useState<string | null>(null);
  const [docMindMaps, setDocMindMaps] = useState<Record<string, DocumentMindMapRecord | null>>({});
  const [docMindMapStatuses, setDocMindMapStatuses] = useState<Record<string, DocumentMindMapStatusSummary>>({});
  const [loadingDocMindMapIds, setLoadingDocMindMapIds] = useState<Record<string, boolean>>({});
  const [generatingDocMindMapIds, setGeneratingDocMindMapIds] = useState<Record<string, boolean>>({});
  const [docMindMapProgresses, setDocMindMapProgresses] = useState<
    Record<string, MindMapGenerationProgress | null>
  >({});
  const [docMindMapErrors, setDocMindMapErrors] = useState<Record<string, string | null>>({});
  const autoTriggeredDocIdsRef = useRef<Set<string>>(new Set());
  const loadingDocMindMapRef = useRef<Set<string>>(new Set());
  const generatingDocMindMapRef = useRef<Set<string>>(new Set());
  const kbMindMapAbortRef = useRef<AbortController | null>(null);
  const docMindMapAbortRefs = useRef<Map<string, AbortController>>(new Map());
  const [liveIngestionPercent, setLiveIngestionPercent] = useState<number | undefined>(undefined);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const dragDepthRef = useRef(0);
  const [docChunks, setDocChunks] = useState<Record<string, DocumentChunk[]>>({});
  const [docChunksLoading, setDocChunksLoading] = useState<Record<string, boolean>>({});
  const [docChunksErrors, setDocChunksErrors] = useState<Record<string, string>>({});
  const [editingChunkId, setEditingChunkId] = useState<string | null>(null);
  const [chunkEditContent, setChunkEditContent] = useState('');
  const [isSavingChunkEdit, setIsSavingChunkEdit] = useState(false);
  const [isAddingQuestionAnswerChunk, setIsAddingQuestionAnswerChunk] = useState(false);
  const [questionAnswerQuestion, setQuestionAnswerQuestion] = useState('');
  const [questionAnswerAnswer, setQuestionAnswerAnswer] = useState('');
  const [isSavingQuestionAnswerChunk, setIsSavingQuestionAnswerChunk] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const statusToastTimerRef = useRef<number | null>(null);

  // 召回测试态
  const [hitQuery, setHitQuery] = useState('');
  const [hitMode, setHitMode] = useState<RetrievalMode>('hybrid');
  const [hitUseReranker, setHitUseReranker] = useState(true);
  const [isRetrieving, setIsRetrieving] = useState(false);
  const [retrieveResult, setRetrieveResult] = useState<RetrieveResponse | null>(null);

  // 单库配置态
  const [configDraft, setConfigDraft] = useState<KnowledgeBase['rag'] | null>(null);
  const [isSavingConfig, setIsSavingConfig] = useState(false);
  const [modelEndpointTestFeedback, setModelEndpointTestFeedback] = useState<
    Partial<Record<'embedding' | 'reranker', string>>
  >({});
  const [testingModelEndpoint, setTestingModelEndpoint] = useState<'embedding' | 'reranker' | null>(null);
  const [isReindexing, setIsReindexing] = useState(false);

  useEffect(() => {
    activeKbIdRef.current = activeKb?.id ?? null;
  }, [activeKb?.id]);

  useEffect(() => () => {
    if (statusToastTimerRef.current !== null) window.clearTimeout(statusToastTimerRef.current);
  }, []);

  // 从管理后台「知识库运维 -> 调优」跳入时自动打开右侧配置抽屉
  useEffect(() => {
    if (activeKb && (initialTab === 'config' || initialTab === 'retrieve')) {
      setSettingsDrawerTab(initialTab);
    }
  }, [activeKb, initialTab]);

  useEffect(() => {
    setDocumentSearch('');
    setDocumentPage(0);
    setExpandedDocId(null);
    setHighlightedChunkIndex(null);
    setCategoryFilter('all');
    setMindMapError(null);
    setMindMapTargetId('kb');
    mindMapTargetTouchedRef.current = false;
    setDocMindMaps({});
    setDocMindMapStatuses({});
    setLoadingDocMindMapIds({});
    setGeneratingDocMindMapIds({});
    setDocMindMapProgresses({});
    setDocMindMapErrors({});
    setKbMindMapProgress(null);
    autoTriggeredDocIdsRef.current.clear();
    loadingDocMindMapRef.current.clear();
    generatingDocMindMapRef.current.clear();
    kbMindMapAbortRef.current?.abort();
    kbMindMapAbortRef.current = null;
    for (const ctrl of docMindMapAbortRefs.current.values()) ctrl.abort();
    docMindMapAbortRefs.current.clear();
  }, [activeKb?.id]);

  // 加载当前知识库的真实图片画廊、已缓存整库导图 & 单篇文档导图状态
  useEffect(() => {
    if (!activeKb) {
      setGalleryImages([]);
      setGalleryTotal(0);
      setGalleryHasMore(false);
      setGalleryDocImageCounts({});
      setMindMap(null);
      setDocMindMapStatuses({});
      return;
    }
    let cancelled = false;
    setIsLoadingGallery(true);
    setIsLoadingMoreGallery(false);
    setIsLoadingMindMap(true);
    void api
      .listKnowledgeBaseGallery(activeKb.id, { offset: 0, limit: GALLERY_PAGE_SIZE })
      .then((page) => {
        if (cancelled) return;
        setGalleryImages(page.items);
        setGalleryTotal(page.total);
        setGalleryHasMore(page.hasMore);
        setGalleryDocImageCounts(page.documentImageCounts);
      })
      .catch(() => {
        if (cancelled) return;
        setGalleryImages([]);
        setGalleryTotal(0);
        setGalleryHasMore(false);
        setGalleryDocImageCounts({});
      })
      .finally(() => {
        if (!cancelled) setIsLoadingGallery(false);
      });

    void api
      .getKnowledgeBaseMindMap(activeKb.id)
      .then((record) => {
        if (!cancelled) setMindMap(record);
      })
      .catch(() => {
        if (!cancelled) setMindMap(null);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingMindMap(false);
      });

    void api
      .listDocumentMindMapStatuses(activeKb.id)
      .then((statuses) => {
        if (cancelled) return;
        const next: Record<string, DocumentMindMapStatusSummary> = {};
        for (const item of statuses) next[item.documentId] = item;
        setDocMindMapStatuses(next);
      })
      .catch(() => {
        if (!cancelled) setDocMindMapStatuses({});
      });

    return () => {
      cancelled = true;
    };
  }, [activeKb?.id]);

  useEffect(() => {
    if (selectedKbId === null) {
      void onRefreshKnowledgeBases();
    }
  }, [selectedKbId, onRefreshKnowledgeBases]);

  const handleRefreshHub = async () => {
    if (isRefreshingHub) return;
    setIsRefreshingHub(true);
    try {
      await onRefreshKnowledgeBases();
    } finally {
      setIsRefreshingHub(false);
    }
  };

  // 切到「图片画廊」Tab 时顺带静默拉取一次最新画廊，避免删除/移动/上传后看到旧缓存
  useEffect(() => {
    if (!activeKb || docViewMode !== 'gallery') return;
    let cancelled = false;
    void api
      .listKnowledgeBaseGallery(activeKb.id, { offset: 0, limit: GALLERY_PAGE_SIZE })
      .then((galleryPage) => {
        if (cancelled || activeKbIdRef.current !== activeKb.id) return;
        setGalleryImages(galleryPage.items);
        setGalleryTotal(galleryPage.total);
        setGalleryHasMore(galleryPage.hasMore);
        setGalleryDocImageCounts(galleryPage.documentImageCounts);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeKb?.id, docViewMode]);

  const handleRefreshActiveKb = async () => {
    if (!activeKb || isRefreshingActiveKb) return;
    setIsRefreshingActiveKb(true);
    try {
      await onRefreshKnowledgeBases();
      setDocumentLoadAttempt((n) => n + 1);
      const [galleryPage, map, statuses] = await Promise.all([
        api.listKnowledgeBaseGallery(activeKb.id, { offset: 0, limit: GALLERY_PAGE_SIZE }).catch(() => null),
        api.getKnowledgeBaseMindMap(activeKb.id).catch(() => null),
        api.listDocumentMindMapStatuses(activeKb.id).catch(() => null),
      ]);
      if (activeKbIdRef.current === activeKb.id) {
        if (galleryPage) {
          setGalleryImages(galleryPage.items);
          setGalleryTotal(galleryPage.total);
          setGalleryHasMore(galleryPage.hasMore);
          setGalleryDocImageCounts(galleryPage.documentImageCounts);
        }
        if (map !== null) setMindMap(map);
        if (statuses) {
          const next: Record<string, DocumentMindMapStatusSummary> = {};
          for (const item of statuses) next[item.documentId] = item;
          setDocMindMapStatuses(next);
        }
      }
    } finally {
      setIsRefreshingActiveKb(false);
    }
  };

  useEffect(() => {
    if (!canWrite) {
      setIsCreatingKb(false);
      setEditingKb(null);
      setUploadModalOpen(false);
      setUploadCompletion(null);
    }
  }, [canWrite]);

  useEffect(() => {
    setSelectedDocumentIds(new Set());
    setReaderDocument(null);
    setReaderContent(null);
    setExpandedDocId(null);
    setUploadModalOpen(false);
    setUploadCompletion(null);
  }, [activeKb?.id]);

  useEffect(() => {
    if (!activeKb) {
      setDocuments([]);
      setDocumentContentResults([]);
      setMatchingDocumentsCount(0);
      setDocumentsTotalCount(0);
      setDocumentsLoadError(null);
      setConfigDraft(null);
      return;
    }
    setConfigDraft(activeKb.rag);
    setHitMode(activeKb.rag.retrievalMode);
    setRetrieveResult(null);
    setExpandedDocId(null);
    setReaderDocument(null);
    setReaderContent(null);

    let cancelled = false;
    setIsLoadingDocs(true);
    setDocumentsLoadError(null);
    const timer = window.setTimeout(() => {
      const loadDocuments = async (): Promise<void> => {
        try {
          const trimmedQuery = documentSearch.trim();
          const filterParams = {
            ...(categoryFilter === 'all' ? {} : { category: categoryFilter }),
            ...(folderFilter.trim() ? { folderPath: folderFilter.trim() } : {}),
            ...(tagFilter.trim() ? { tag: tagFilter.trim() } : {}),
          };
          const [page, contentPage] = await Promise.all([
            api.listDocuments(activeKb.id, {
              offset: documentPage * DOCUMENTS_PER_PAGE,
              limit: DOCUMENTS_PER_PAGE,
              query: trimmedQuery,
              ...filterParams,
            }),
            trimmedQuery
              ? api
                  .searchDocumentContent(activeKb.id, {
                    offset: 0,
                    limit: 20,
                    query: trimmedQuery,
                    ...filterParams,
                  })
                  .catch(() => ({ items: [] as DocumentContentSearchResult[], total: 0, offset: 0, limit: 20 }))
              : Promise.resolve(null),
          ]);
          if (cancelled) return;
          setDocuments(page.items);
          setMatchingDocumentsCount(page.total);
          setDocumentsTotalCount(page.totalCount);
          setDocumentContentResults(contentPage?.items ?? []);
          setDocumentContentTotal(contentPage?.total ?? 0);
        } catch (error) {
          if (cancelled) return;
          setDocuments([]);
          setDocumentContentResults([]);
          setDocumentContentTotal(0);
          setDocumentsLoadError(error instanceof Error ? error.message : '读取资料列表失败');
        } finally {
          if (!cancelled) setIsLoadingDocs(false);
        }
      };
      void loadDocuments();
    }, documentSearch ? 220 : 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeKb?.id, categoryFilter, documentLoadAttempt, documentPage, documentSearch, folderFilter, tagFilter]);

  const documentPageCount = Math.ceil(matchingDocumentsCount / DOCUMENTS_PER_PAGE);

  useEffect(() => {
    if (documentPageCount === 0 && documentPage !== 0) {
      setDocumentPage(0);
    } else if (documentPageCount > 0 && documentPage >= documentPageCount) {
      setDocumentPage(documentPageCount - 1);
    }
  }, [documentPage, documentPageCount]);

  const updateProgressStatus = (message: string | null): void => {
    if (statusToastTimerRef.current !== null) {
      window.clearTimeout(statusToastTimerRef.current);
      statusToastTimerRef.current = null;
    }
    setStatusMessage(message);
    setIsStatusProgress(message !== null);
  };

  const showToast = (msg: string, variant?: 'success' | 'error' | 'info') => {
    if (statusToastTimerRef.current !== null) window.clearTimeout(statusToastTimerRef.current);
    setStatusMessage(msg);
    setIsStatusProgress(false);
    statusToastTimerRef.current = window.setTimeout(() => {
      statusToastTimerRef.current = null;
      setStatusMessage(null);
    }, 3600);

    const inferredVariant =
      variant ??
      (/失败|错误|无权|无法|超时|无效|异常|未配置/u.test(msg) ? 'error' : 'success');
    if (inferredVariant === 'error') {
      notifyError(msg);
    } else if (inferredVariant === 'info') {
      void MessagePlugin.info({ content: msg, duration: 3000 });
    } else {
      void MessagePlugin.success({ content: msg, duration: 3000 });
    }
  };

  const handleCreateKb = async () => {
    if (isSubmittingKb) return;
    if (!canWrite) {
      const msg = '当前账号无权创建知识库';
      setCreateKbError(msg);
      showToast(msg, 'error');
      return;
    }
    if (!newKbName.trim()) {
      setCreateKbError('请先填写知识库名称');
      return;
    }
    setIsSubmittingKb(true);
    setCreateKbError(null);
    try {
      if (editingKb) {
        const updated = await api.updateKnowledgeBase(editingKb.id, {
          name: newKbName.trim(),
          description: newKbDesc.trim(),
          icon: newKbIcon,
        });
        await onRefreshKnowledgeBases();
        setIsCreatingKb(false);
        setEditingKb(null);
        showToast(`已更新知识库「${updated.name}」`, 'success');
        return;
      }
      const created = await api.createKnowledgeBase({
        name: newKbName.trim(),
        description: newKbDesc.trim() || '用于沉淀资料切片与向量检索',
        icon: newKbIcon,
      });
      await onRefreshKnowledgeBases();
      onSelectKb(created.id);
      setNewKbName('');
      setNewKbDesc('');
      setNewKbIcon('folder');
      setIsCreatingKb(false);
      setEditingKb(null);
      showToast(`已创建知识库「${created.name}」`, 'success');
    } catch (error) {
      const fallback = editingKb ? '保存知识库信息失败，请稍后重试' : '创建知识库失败，请稍后重试';
      const msg = error instanceof Error ? error.message : fallback;
      setCreateKbError(msg);
      showToast(msg, 'error');
    } finally {
      setIsSubmittingKb(false);
    }
  };

  const handleEditKnowledgeBase = (knowledgeBase: KnowledgeBase) => {
    if (!canWrite) return;
    setEditingKb(knowledgeBase);
    setNewKbName(knowledgeBase.name);
    setNewKbDesc(knowledgeBase.description);
    setNewKbIcon(knowledgeBase.icon ?? inferKnowledgeBaseIconId(knowledgeBase.name, knowledgeBase.id));
    setCreateKbError(null);
    setIsCreatingKb(true);
  };

  const handleOpenOrganization = (document: KnowledgeDocument) => {
    setOrganizingDocument(document);
    setOrganizationFolder(document.folderPath ?? '');
    setOrganizationTags((document.tags ?? []).join(', '));
  };

  const handleSaveOrganization = async () => {
    if (!organizingDocument || isSavingOrganization) return;
    setIsSavingOrganization(true);
    try {
      const tags = organizationTags.split(/[,，]/u).map(tag => tag.trim()).filter(Boolean);
      const updated = await api.updateDocumentOrganization(organizingDocument.id, {
        folderPath: organizationFolder,
        tags,
      });
      setDocuments((current) => current.map(document => document.id === updated.id ? updated : document));
      setOrganizingDocument(null);
      showToast('资料分类已保存', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '保存资料分类失败', 'error');
    } finally {
      setIsSavingOrganization(false);
    }
  };

  const handleMoveDocument = async () => {
    if (!movingDocument || !moveTargetKnowledgeBaseId || isMovingDocument) return;
    setIsMovingDocument(true);
    try {
      const result = await api.moveDocument(movingDocument.id, moveTargetKnowledgeBaseId);
      setMovingDocument(null);
      await refreshDocuments(activeKb?.id ?? movingDocument.knowledgeBaseId);
      await onRefreshKnowledgeBases();
      if (result.reindexWarning) showToast(`资料已移动，但索引未能自动排队重建：${result.reindexWarning}`, 'error');
      else if (result.reindexTask) showToast('资料已移动，正在重建目标知识库索引', 'info');
      else showToast('资料已移动到目标知识库', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '移动资料失败', 'error');
    } finally {
      setIsMovingDocument(false);
    }
  };

  const handleOpenBatchMoveDialog = () => {
    if (!activeKb || !canWrite || selectedDocumentIds.size === 0) return;
    if (selectedDocumentIds.size > 100) {
      showToast('一次最多移动 100 份资料，请减少选择数量', 'error');
      return;
    }
    const firstTarget = knowledgeBases.find((knowledgeBase) => knowledgeBase.id !== activeKb.id);
    if (!firstTarget) {
      showToast('当前工作区还没有其他可选知识库', 'error');
      return;
    }
    setMoveTargetKnowledgeBaseId(firstTarget.id);
    setBatchMovingDocumentIds([...selectedDocumentIds]);
  };

  const handleBatchMoveDocuments = async () => {
    if (!activeKb || !batchMovingDocumentIds || !moveTargetKnowledgeBaseId || isBatchMovingDocuments) return;
    setIsBatchMovingDocuments(true);
    try {
      const result = await api.moveDocuments(activeKb.id, batchMovingDocumentIds, moveTargetKnowledgeBaseId);
      const failedIds = new Set(result.failed.map((item) => item.documentId));
      setSelectedDocumentIds(failedIds);
      if (expandedDocId && result.movedIds.includes(expandedDocId)) {
        setExpandedDocId(null);
        setReaderDocument(null);
      }
      setBatchMovingDocumentIds(null);
      await refreshDocuments(activeKb.id);
      await onRefreshKnowledgeBases();
      if (result.failed.length > 0) {
        showToast(`已移动 ${result.movedIds.length} 份，${result.failed.length} 份失败：${result.failed[0]?.message ?? '请稍后重试'}`, 'error');
      } else if (result.reindexWarning) {
        showToast(`已移动 ${result.movedIds.length} 份，但索引未能自动排队重建：${result.reindexWarning}`, 'error');
      } else if (result.reindexTask) {
        showToast(`已移动 ${result.movedIds.length} 份，正在重建目标知识库索引`, 'info');
      } else {
        showToast(`已移动 ${result.movedIds.length} 份资料`, 'success');
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : '批量移动资料失败', 'error');
    } finally {
      setIsBatchMovingDocuments(false);
    }
  };

  const handleStartCreateKnowledgeBase = () => {
    setEditingKb(null);
    setNewKbName('');
    setNewKbDesc('');
    setNewKbIcon('folder');
    setCreateKbError(null);
    setIsCreatingKb(true);
  };

  const handleDeleteKb = async (kb: KnowledgeBase) => {
    if (!canManageWorkspace) return;
    const confirmed = await confirmAction({
      title: `删除知识库「${kb.name}」？`,
      description: '知识库里的所有资料和索引都会删除，无法找回。存储位置里的其他文件不受影响。',
      confirmText: '删除知识库',
      danger: true,
    });
    if (!confirmed) return;
    try {
      await api.deleteKnowledgeBase(kb.id);
      if (activeKb?.id === kb.id) onSelectKb(null);
      await onRefreshKnowledgeBases();
      showToast(`已删除知识库「${kb.name}」`);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '删除失败');
    }
  };

  const refreshDocuments = async (kbId: string) => {
    setDocumentsLoadError(null);
    const offset = documentPage * DOCUMENTS_PER_PAGE;
    const trimmedQuery = documentSearch.trim();
    const filterParams = {
      ...(categoryFilter === 'all' ? {} : { category: categoryFilter }),
      ...(folderFilter.trim() ? { folderPath: folderFilter.trim() } : {}),
      ...(tagFilter.trim() ? { tag: tagFilter.trim() } : {}),
    };
    const [page, contentPage, galleryPage] = await Promise.all([
      api.listDocuments(kbId, { offset, limit: DOCUMENTS_PER_PAGE, query: trimmedQuery, ...filterParams }),
      trimmedQuery
        ? api
            .searchDocumentContent(kbId, { offset: 0, limit: 20, query: trimmedQuery, ...filterParams })
            .catch(() => ({ items: [] as DocumentContentSearchResult[], total: 0, offset: 0, limit: 20 }))
        : Promise.resolve(null),
      api.listKnowledgeBaseGallery(kbId, { offset: 0, limit: GALLERY_PAGE_SIZE }).catch(() => null),
    ]);
    if (activeKbIdRef.current === kbId) {
      setDocuments(page.items);
      setDocumentContentResults(contentPage?.items ?? []);
      setDocumentContentTotal(contentPage?.total ?? 0);
      setMatchingDocumentsCount(page.total);
      setDocumentsTotalCount(page.totalCount);
      if (galleryPage) {
        setGalleryImages(galleryPage.items);
        setGalleryTotal(galleryPage.total);
        setGalleryHasMore(galleryPage.hasMore);
        setGalleryDocImageCounts(galleryPage.documentImageCounts);
      }
    }
    await onRefreshKnowledgeBases();
  };

  const handleLoadMoreGallery = async () => {
    if (!activeKb || isLoadingGallery || isLoadingMoreGallery || !galleryHasMore) return;
    const kbId = activeKb.id;
    const nextOffset = galleryImages.length;
    setIsLoadingMoreGallery(true);
    try {
      const page = await api.listKnowledgeBaseGallery(kbId, {
        offset: nextOffset,
        limit: GALLERY_PAGE_SIZE,
      });
      if (activeKbIdRef.current !== kbId) return;
      setGalleryImages((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        const appended = page.items.filter((item) => !seen.has(item.id));
        return [...prev, ...appended];
      });
      setGalleryTotal(page.total);
      setGalleryHasMore(page.hasMore);
      setGalleryDocImageCounts(page.documentImageCounts);
    } catch {
      // 静默忽略续加载失败，保留底部重试按钮
    } finally {
      if (activeKbIdRef.current === kbId) {
        setIsLoadingMoreGallery(false);
      }
    }
  };

  const handleCancelKbMindMap = () => {
    kbMindMapAbortRef.current?.abort();
    kbMindMapAbortRef.current = null;
  };

  const handleCancelDocMindMap = (documentId: string) => {
    const ctrl = docMindMapAbortRefs.current.get(documentId);
    ctrl?.abort();
    docMindMapAbortRefs.current.delete(documentId);
  };

  const handleGenerateMindMap = async () => {
    if (!canWrite || !activeKb || isGeneratingMindMap) return;
    const kbId = activeKb.id;
    const controller = new AbortController();
    kbMindMapAbortRef.current = controller;
    setIsGeneratingMindMap(true);
    setKbMindMapProgress({
      stage: 'reading',
      progress: 8,
      message: '正在准备读取知识库资料…',
    });
    setMindMapError(null);
    try {
      const generated = await api.generateKnowledgeBaseMindMap(kbId, {
        signal: controller.signal,
        onProgress: (progress) => {
          if (activeKbIdRef.current === kbId) {
            setKbMindMapProgress(progress);
          }
        },
      });
      if (activeKbIdRef.current === kbId) {
        setMindMap(generated);
        showToast('整库概览导图已生成');
      }
    } catch (error) {
      if (controller.signal.aborted) {
        if (activeKbIdRef.current === kbId) {
          showToast('已取消生成整库导图');
        }
      } else if (activeKbIdRef.current === kbId) {
        const msg = error instanceof Error ? error.message : 'AI 生成整库导图失败';
        setMindMapError(msg);
        showToast(msg, 'error');
      }
    } finally {
      if (kbMindMapAbortRef.current === controller) {
        kbMindMapAbortRef.current = null;
      }
      if (activeKbIdRef.current === kbId) {
        setIsGeneratingMindMap(false);
        setKbMindMapProgress(null);
      }
    }
  };

  const handleGenerateDocMindMap = async (documentId: string) => {
    if (!canWrite || !activeKb || generatingDocMindMapRef.current.has(documentId)) return;
    const kbId = activeKb.id;
    const controller = new AbortController();
    generatingDocMindMapRef.current.add(documentId);
    docMindMapAbortRefs.current.set(documentId, controller);
    setGeneratingDocMindMapIds((prev) => ({ ...prev, [documentId]: true }));
    setDocMindMapProgresses((prev) => ({
      ...prev,
      [documentId]: {
        stage: 'reading',
        progress: 8,
        message: '正在准备读取文档切片…',
      },
    }));
    setDocMindMapErrors((prev) => ({ ...prev, [documentId]: null }));
    try {
      const generated = await api.generateDocumentMindMap(documentId, {
        signal: controller.signal,
        onProgress: (progress) => {
          if (activeKbIdRef.current === kbId) {
            setDocMindMapProgresses((prev) => ({ ...prev, [documentId]: progress }));
          }
        },
      });
      if (activeKbIdRef.current === kbId) {
        setDocMindMaps((prev) => ({ ...prev, [documentId]: generated }));
        setDocMindMapStatuses((prev) => ({
          ...prev,
          [documentId]: {
            documentId,
            status: generated.status,
            chunkCount: generated.chunkCount,
            updatedAt: generated.updatedAt,
          },
        }));
        showToast(`《${generated.rootTitle}》导图已生成`);
      }
    } catch (error) {
      if (controller.signal.aborted) {
        if (activeKbIdRef.current === kbId) {
          showToast('已取消生成文档导图');
        }
      } else if (activeKbIdRef.current === kbId) {
        const msg = error instanceof Error ? error.message : 'AI 生成文档导图失败';
        setDocMindMapErrors((prev) => ({
          ...prev,
          [documentId]: msg,
        }));
        showToast(msg, 'error');
      }
    } finally {
      generatingDocMindMapRef.current.delete(documentId);
      if (docMindMapAbortRefs.current.get(documentId) === controller) {
        docMindMapAbortRefs.current.delete(documentId);
      }
      if (activeKbIdRef.current === kbId) {
        setGeneratingDocMindMapIds((prev) => ({ ...prev, [documentId]: false }));
        setDocMindMapProgresses((prev) => ({ ...prev, [documentId]: null }));
      }
    }
  };

  // 打开某篇文档导图时：先读缓存；若未生成则自动触发 AI 深度拆解（带实时 SSE 进度与流式节点）
  useEffect(() => {
    if (docViewMode !== 'mindmap' || !activeKb) return;

    // 首次切进知识导图 Tab 且尚未手动指定目标时，默认定位到第一篇已就绪文档
    if (!mindMapTargetTouchedRef.current && mindMapTargetId === 'kb') {
      const firstReady = documents.find((doc) => doc.status === 'ready');
      if (firstReady) {
        setMindMapTargetId(firstReady.id);
        return;
      }
    }

    if (mindMapTargetId === 'kb') return;
    const targetDoc = documents.find((doc) => doc.id === mindMapTargetId);
    if (!targetDoc || targetDoc.status !== 'ready') return;

    const docId = targetDoc.id;
    const kbId = activeKb.id;
    const alreadyLoaded = Object.prototype.hasOwnProperty.call(docMindMaps, docId);
    if (alreadyLoaded) {
      if (
        docMindMaps[docId] === null &&
        canWrite &&
        !generatingDocMindMapRef.current.has(docId) &&
        !autoTriggeredDocIdsRef.current.has(docId)
      ) {
        autoTriggeredDocIdsRef.current.add(docId);
        void handleGenerateDocMindMap(docId);
      }
      return;
    }

    if (loadingDocMindMapRef.current.has(docId) || generatingDocMindMapRef.current.has(docId)) {
      return;
    }

    loadingDocMindMapRef.current.add(docId);
    setLoadingDocMindMapIds((prev) => ({ ...prev, [docId]: true }));

    void api
      .getDocumentMindMap(docId)
      .then((record) => {
        if (activeKbIdRef.current !== kbId) return;
        setDocMindMaps((prev) => ({ ...prev, [docId]: record }));
        if (record) {
          setDocMindMapStatuses((prev) => ({
            ...prev,
            [docId]: {
              documentId: docId,
              status: record.status,
              chunkCount: record.chunkCount,
              updatedAt: record.updatedAt,
            },
          }));
        } else if (canWrite && !autoTriggeredDocIdsRef.current.has(docId)) {
          autoTriggeredDocIdsRef.current.add(docId);
          void handleGenerateDocMindMap(docId);
        }
      })
      .catch((error) => {
        if (activeKbIdRef.current === kbId) {
          const msg = error instanceof Error ? error.message : '读取文档导图失败';
          setDocMindMaps((prev) => ({ ...prev, [docId]: null }));
          setDocMindMapErrors((prev) => ({ ...prev, [docId]: msg }));
          showToast(msg, 'error');
        }
      })
      .finally(() => {
        loadingDocMindMapRef.current.delete(docId);
        if (activeKbIdRef.current === kbId) {
          setLoadingDocMindMapIds((prev) => ({ ...prev, [docId]: false }));
        }
      });
  }, [docViewMode, mindMapTargetId, activeKb?.id, documents, docMindMaps, canWrite]);

  const requestDuplicateResolution = (conflict: DuplicateDocumentConflict): Promise<DuplicateResolution> => new Promise((resolve) => {
    duplicateResolutionResolver.current = resolve;
    setDuplicateConflict(conflict);
  });

  const resolveDuplicateResolution = (resolution: DuplicateResolution): void => {
    const resolve = duplicateResolutionResolver.current;
    duplicateResolutionResolver.current = null;
    setDuplicateConflict(null);
    resolve?.(resolution);
  };

  const openUploadModal = (tab: UploadModalTab = 'files') => {
    setUploadModalTab(tab);
    if (!isIngesting && !pendingFileBatch) {
      setUploadCompletion(null);
    }
    setUploadModalOpen(true);
  };

  const importFiles = async (files: SelectedImportFile[]) => {
    if (!canWrite || files.length === 0 || !activeKb || pendingFileBatch) return;
    setUploadModalTab('files');
    setUploadModalOpen(true);
    setUploadCompletion(null);
    setIsIngesting(true);
    setFileImportErrors([]);
    const tasks: FileImportBatch['tasks'] = [];
    const uploadErrors: string[] = [];
    let skippedCount = 0;
    try {
      for (let index = 0; index < files.length; index += 1) {
        const selectedFile = files[index]!;
        setLiveIngestionPercent(Math.max(5, Math.round((index / files.length) * 35)));
        updateProgressStatus(`正在上传 ${index + 1}/${files.length}：${selectedFile.name}`);
        try {
          const file = await selectedFile.read();
          let uploadResult: Awaited<ReturnType<typeof api.uploadDocument>> | null = await api.uploadDocument(activeKb.id, file, {
            ...(selectedFile.folderPath ? { folderPath: selectedFile.folderPath } : {}),
          });
          let conflictAttempts = 0;
          while (uploadResult?.status === 'conflict' && conflictAttempts < 3) {
            conflictAttempts += 1;
            const conflict = uploadResult.conflict;
            const resolution = await requestDuplicateResolution(conflict);
            if (resolution === 'skip') {
              skippedCount += 1;
              uploadResult = null;
              break;
            }
            uploadResult = await api.uploadDocument(activeKb.id, file, {
              ...(selectedFile.folderPath ? { folderPath: selectedFile.folderPath } : {}),
              resolution: { action: resolution, documentId: conflict.documentId },
            });
          }
          if (uploadResult?.status === 'conflict') {
            throw new Error('重复资料状态连续变化，请刷新列表后重新上传');
          }
          if (uploadResult?.status === 'accepted') {
            tasks.push({ id: uploadResult.task.id, fileName: selectedFile.name });
          }
        } catch (error) {
          uploadErrors.push(
            `${selectedFile.name}：${error instanceof Error ? error.message : '文件读取或上传失败'}`,
          );
        }
      }
      setFileImportErrors(uploadErrors);
      if (tasks.length > 0) {
        setPendingFileBatch({
          id: window.crypto.randomUUID(),
          knowledgeBaseId: activeKb.id,
          tasks,
          uploadErrors,
          skippedCount,
          nextTaskIndex: 0,
          succeededCount: 0,
          taskErrors: [],
        });
      } else {
        setLiveIngestionPercent(undefined);
        const fallbackMsg = uploadErrors[0] ?? (skippedCount > 0 ? `已跳过 ${skippedCount} 份重复资料` : '没有文件成功上传');
        setUploadCompletion({
          succeededCount: 0,
          skippedCount,
          failedCount: uploadErrors.length,
          label: fallbackMsg,
        });
        showToast(fallbackMsg);
      }
    } catch (error) {
      setLiveIngestionPercent(undefined);
      showToast(error instanceof Error ? error.message : '文档导入失败');
    } finally {
      setIsIngesting(false);
    }
  };

  const activeBatchTaskId = pendingFileBatch?.tasks[pendingFileBatch.nextTaskIndex]?.id;

  useEffect(() => {
    const batch = pendingFileBatch;
    if (!batch || activeKb?.id !== batch.knowledgeBaseId) return undefined;

    let disposed = false;
    let timer: number | undefined;

    const finishBatch = async (): Promise<void> => {
      let refreshFailure: string | undefined;
      try {
        await refreshDocuments(batch.knowledgeBaseId);
      } catch (error) {
        refreshFailure = error instanceof Error ? error.message : '未知错误';
      }
      if (disposed) return;
      setLiveIngestionPercent(undefined);
      const failedCount = batch.uploadErrors.length + batch.taskErrors.length;
      const failures = [...batch.uploadErrors, ...batch.taskErrors];
      setFileImportErrors(failures);
      const refreshMessage = refreshFailure ? `，资料列表刷新失败：${refreshFailure}` : '';
      const summaryText = failedCount > 0
        ? `处理完成：成功 ${batch.succeededCount} 份，失败 ${failedCount} 份${batch.skippedCount > 0 ? `，跳过 ${batch.skippedCount} 份` : ''}${refreshMessage}`
        : `全部完成：已成功入库 ${batch.succeededCount} 份资料${batch.skippedCount > 0 ? `（跳过 ${batch.skippedCount} 份重复）` : ''}${refreshMessage}`;
      setUploadCompletion({
        succeededCount: batch.succeededCount,
        skippedCount: batch.skippedCount,
        failedCount,
        label: summaryText,
      });
      showToast(summaryText);
      setPendingFileBatch((current) => (current?.id === batch.id ? null : current));
    };

    const pollCurrentTask = async (): Promise<void> => {
      if (batch.nextTaskIndex >= batch.tasks.length) {
        await finishBatch();
        return;
      }
      const currentFile = batch.tasks[batch.nextTaskIndex]!;
      try {
        const task: BackgroundTask = await api.getTask(currentFile.id);
        if (disposed) return;
        if (task.status === 'succeeded' || task.status === 'failed' || task.status === 'cancelled') {
          setPendingFileBatch((current) => {
            if (!current || current.id !== batch.id || current.nextTaskIndex !== batch.nextTaskIndex) {
              return current;
            }
            const taskError =
              task.status === 'succeeded'
                ? []
                : [
                    `${currentFile.fileName}：${task.errorMessage || task.message || (task.status === 'cancelled' ? '任务已取消' : '处理失败')}`,
                  ];
            return {
              ...current,
              nextTaskIndex: current.nextTaskIndex + 1,
              succeededCount: current.succeededCount + (task.status === 'succeeded' ? 1 : 0),
              taskErrors: [...current.taskErrors, ...taskError],
            };
          });
          return;
        }
        const pct = Math.max(0, Math.min(100, Math.floor(task.progress)));
        setLiveIngestionPercent(pct);
        updateProgressStatus(
          `后台处理中 ${batch.nextTaskIndex + 1}/${batch.tasks.length}：${currentFile.fileName}（${pct}%）`,
        );
      } catch (error) {
        if (disposed) return;
        updateProgressStatus(
          error instanceof Error ? `正在读取导入进度：${error.message}` : '正在读取导入进度',
        );
      }
      if (!disposed) timer = window.setTimeout(() => void pollCurrentTask(), 2500);
    };

    void pollCurrentTask();
    return () => {
      disposed = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [activeBatchTaskId, activeKb?.id, pendingFileBatch]);

  const handleFileUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    await importFiles(selectedFiles.map((file) => ({ name: file.name, read: async () => file })));
  };

  const handleFolderUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    await importFiles(selectedFiles.map((file) => {
      const pathSegments = file.webkitRelativePath.split('/').filter(Boolean);
      return {
        name: file.name,
        ...(pathSegments.length > 1 ? { folderPath: pathSegments.slice(0, -1).join('/') } : {}),
        read: async () => file,
      };
    }));
  };

  const handleOpenFilePicker = async () => {
    if (!canWrite || !activeKb) return;
    const desktop = window.knowriaDesktop;
    if (!desktop?.selectDocumentFiles || !desktop.readSelectedDocumentFile) {
      fileInputRef.current?.click();
      return;
    }

    try {
      const selection = await desktop.selectDocumentFiles();
      if (selection.canceled || selection.files.length === 0) return;
      await importFiles(
        selection.files.map((selectedFile) => ({
          name: selectedFile.name,
          read: async () => {
            const bytes = await desktop.readSelectedDocumentFile!(selectedFile.id);
            const buffer = bytes.buffer.slice(
              bytes.byteOffset,
              bytes.byteOffset + bytes.byteLength,
            ) as ArrayBuffer;
            return new File([buffer], selectedFile.name, { type: selectedFile.mimeType });
          },
        })),
      );
    } catch (error) {
      showToast(error instanceof Error ? error.message : '打开系统文件选择器失败');
    }
  };

  const handleOpenFolderPicker = () => {
    if (!canWrite || !activeKb) return;
    folderInputRef.current?.click();
  };

  const handlePasteSubmit = async () => {
    if (!canWrite || !activeKb || !pasteTitle.trim() || !pasteContent.trim()) return;
    setUploadCompletion(null);
    setIsIngesting(true);
    setLiveIngestionPercent(12);
    updateProgressStatus(`正在提交文本：${pasteTitle.trim()}`);
    try {
      const task = await api.ingestDocument(activeKb.id, {
        title: pasteTitle.trim(),
        content: pasteContent,
        sourceType: 'text',
        mimeType: 'text/markdown',
      });
      await api.waitForTask(task.id, (current) => {
        if (typeof current.progress === 'number') setLiveIngestionPercent(Math.max(0, Math.min(100, Math.floor(current.progress))));
        updateProgressStatus(current.message ?? '正在处理文本');
      });
      await refreshDocuments(activeKb.id);
      const savedTitle = pasteTitle.trim();
      setPasteTitle('');
      setPasteContent('');
      setLiveIngestionPercent(undefined);
      setUploadCompletion({
        succeededCount: 1,
        skippedCount: 0,
        failedCount: 0,
        label: `「${savedTitle}」已切片并完成向量索引`,
      });
      showToast('文本已切片并完成向量索引');
    } catch (error) {
      setLiveIngestionPercent(undefined);
      showToast(error instanceof Error ? error.message : '文本入库失败');
    } finally {
      setIsIngesting(false);
    }
  };

  const handleUrlSubmit = async () => {
    if (!canWrite || !activeKb || !urlInput.trim()) return;
    setUploadCompletion(null);
    setIsIngesting(true);
    setLiveIngestionPercent(12);
    updateProgressStatus('正在抓取网页正文…');
    try {
      const task = await api.ingestDocument(activeKb.id, {
        title: '',
        url: urlInput.trim(),
        sourceType: 'url',
        mimeType: 'text/html',
      });
      await api.waitForTask(task.id, (current) => {
        if (typeof current.progress === 'number') setLiveIngestionPercent(Math.max(0, Math.min(100, Math.floor(current.progress))));
        updateProgressStatus(current.message ?? '正在抓取网页');
      });
      await refreshDocuments(activeKb.id);
      setUrlInput('');
      setLiveIngestionPercent(undefined);
      setUploadCompletion({
        succeededCount: 1,
        skippedCount: 0,
        failedCount: 0,
        label: '网页内容已抓取并完成向量索引',
      });
      showToast('网页内容已抓取并完成向量索引');
    } catch (error) {
      setLiveIngestionPercent(undefined);
      showToast(error instanceof Error ? error.message : '网页抓取失败');
    } finally {
      setIsIngesting(false);
    }
  };

  const pruneDeletedDocumentsFromLocalCaches = (deletedDocIds: string[]) => {
    if (deletedDocIds.length === 0) return;
    const deletedSet = new Set(deletedDocIds);
    setGalleryImages((prev) => prev.filter((img) => !deletedSet.has(img.documentId)));
    setGalleryDocImageCounts((prev) => {
      let removedCount = 0;
      const next = { ...prev };
      for (const id of deletedDocIds) {
        if (id in next) {
          removedCount += next[id] ?? 0;
          delete next[id];
        }
      }
      if (removedCount > 0) {
        setGalleryTotal((total) => Math.max(0, total - removedCount));
      }
      return next;
    });
    setDocMindMaps((prev) => {
      const next = { ...prev };
      for (const id of deletedDocIds) delete next[id];
      return next;
    });
    setDocMindMapStatuses((prev) => {
      const next = { ...prev };
      for (const id of deletedDocIds) delete next[id];
      return next;
    });
  };

  const handleDeleteDoc = async (docId: string) => {
    if (!canWrite || !activeKb) return;
    const targetDoc = documents.find((item) => item.id === docId);
    const confirmed = await confirmAction({
      title: targetDoc ? `删除资料「${targetDoc.title}」？` : '删除这份资料？',
      description: '文件原件和已生成的检索索引会一起删除，无法找回。',
      confirmText: '删除',
      danger: true,
    });
    if (!confirmed) return;
    try {
      await api.deleteDocument(docId);
      pruneDeletedDocumentsFromLocalCaches([docId]);
      setSelectedDocumentIds((current) => {
        const next = new Set(current);
        next.delete(docId);
        return next;
      });
      if (expandedDocId === docId) setExpandedDocId(null);
      await refreshDocuments(activeKb.id);
      showToast('文档及其切片已删除');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '删除文档失败');
    }
  };

  const handleToggleDocumentSelection = (docId: string) => {
    setSelectedDocumentIds((current) => {
      const next = new Set(current);
      if (next.has(docId)) next.delete(docId);
      else next.add(docId);
      return next;
    });
  };

  const handleToggleVisibleDocumentSelection = () => {
    const visibleIds = visibleDocuments.map((document) => document.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedDocumentIds.has(id));
    setSelectedDocumentIds((current) => {
      const next = new Set(current);
      for (const id of visibleIds) {
        if (allSelected) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  };

  const handleBatchDeleteDocuments = async () => {
    if (!activeKb || !canWrite || selectedDocumentIds.size === 0 || isBatchDeletingDocuments) return;
    const selectedIds = [...selectedDocumentIds];
    const confirmed = await confirmAction({
      title: `删除选中的 ${selectedIds.length} 份资料？`,
      description: '这些资料的原件和检索索引会一起删除，无法找回。',
      confirmText: `删除 ${selectedIds.length} 份`,
      danger: true,
    });
    if (!confirmed) return;
    setIsBatchDeletingDocuments(true);
    try {
      const result = await api.deleteDocuments(activeKb.id, selectedIds);
      pruneDeletedDocumentsFromLocalCaches(result.deletedIds);
      const failedIds = new Set(result.failed.map((item) => item.documentId));
      setSelectedDocumentIds(failedIds);
      if (expandedDocId && result.deletedIds.includes(expandedDocId)) {
        setExpandedDocId(null);
        setReaderDocument(null);
      }
      await refreshDocuments(activeKb.id);
      if (result.failed.length > 0) {
        showToast(`已删除 ${result.deletedIds.length} 份，${result.failed.length} 份失败：${result.failed[0]?.message ?? '请稍后重试'}`, 'error');
      } else {
        showToast(`已删除 ${result.deletedIds.length} 份资料`, 'success');
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : '批量删除资料失败', 'error');
    } finally {
      setIsBatchDeletingDocuments(false);
    }
  };

  const [savingNoteDocIds, setSavingNoteDocIds] = useState<Set<string>>(new Set());
  const [backfillingSemantic, setBackfillingSemantic] = useState(false);

  const pendingVectorDocs = useMemo(
    () => documents.filter(d => d.status === 'ready' && !d.embeddingModel),
    [documents],
  );

  const handleSaveDocAsNote = async (doc: KnowledgeDocument) => {
    if (savingNoteDocIds.has(doc.id)) return;
    setSavingNoteDocIds(prev => new Set(prev).add(doc.id));
    try {
      const note = await api.saveDocumentAsNote(doc.id);
      showToast(`已存为笔记「${note.title}」`, 'success');
      onOpenSavedNote?.(note.id);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '存为笔记失败', 'error');
    } finally {
      setSavingNoteDocIds(prev => {
        const next = new Set(prev);
        next.delete(doc.id);
        return next;
      });
    }
  };

  const handleBackfillSemantic = async (docId?: string) => {
    if (backfillingSemantic || !activeKb) return;
    setBackfillingSemantic(true);
    try {
      const task = await api.reindexKnowledgeBase(activeKb.id, { mode: 'embed-missing', ...(docId ? { documentIds: [docId] } : {}) });
      showToast(docId ? '正在补建本篇语义索引…' : `正在补建 ${pendingVectorDocs.length} 篇资料的语义索引…`, 'info');
      const finished = await api.waitForTask(task.id);
      await refreshDocuments(activeKb.id);
      await onRefreshKnowledgeBases();
      if (finished.status === 'succeeded') showToast(finished.message || '语义索引已补建完成', 'success');
      else showToast(finished.message || finished.errorMessage || '部分语义索引补建未完成（仍可使用关键词搜索）', 'error');
    } catch (error) {
      if (activeKb) await refreshDocuments(activeKb.id).catch(() => undefined);
      showToast(error instanceof Error ? error.message : '补建语义索引失败', 'error');
    } finally {
      setBackfillingSemantic(false);
    }
  };

  const handleRetryDocument = async (doc: KnowledgeDocument) => {
    if (!canWrite || retryingDocumentIds.has(doc.id)) return;
    setRetryingDocumentIds((current) => new Set(current).add(doc.id));
    try {
      const task = await api.retryDocument(doc.id);
      showToast(`正在重试「${doc.title}」`, 'info');
      await api.waitForTask(task.id, undefined);
      await refreshDocuments(doc.knowledgeBaseId);
      showToast(`「${doc.title}」已重新完成索引`, 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '重试资料失败', 'error');
      await refreshDocuments(doc.knowledgeBaseId).catch(() => undefined);
    } finally {
      setRetryingDocumentIds((current) => {
        const next = new Set(current);
        next.delete(doc.id);
        return next;
      });
    }
  };

  const handleRefreshUrlDocument = async (doc: KnowledgeDocument) => {
    if (!canWrite || doc.sourceType !== 'url' || !doc.sourceUrl || refreshingUrlDocumentIds.has(doc.id)) return;
    setRefreshingUrlDocumentIds((current) => new Set(current).add(doc.id));
    try {
      const task = await api.refreshUrlDocument(doc.id);
      showToast(`正在重新抓取「${doc.title}」`, 'info');
      await api.waitForTask(task.id, (current) => updateProgressStatus(current.message ?? '正在抓取网页'));
      if (activeKb) await refreshDocuments(activeKb.id);
      showToast(`「${doc.title}」已更新并重新完成索引`, 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '重新抓取网页失败', 'error');
      if (activeKb) await refreshDocuments(activeKb.id).catch(() => undefined);
    } finally {
      setRefreshingUrlDocumentIds((current) => {
        const next = new Set(current);
        next.delete(doc.id);
        return next;
      });
    }
  };

  const handleDownloadDoc = async (doc: KnowledgeDocument) => {
    try {
      const blob = await api.downloadDocumentSource(doc.id);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = doc.title;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
      showToast(`已开始下载「${doc.title}」`);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '下载原始文件失败');
    }
  };

  const handleExportKnowledgeBase = async () => {
    if (!activeKb || isExportingKnowledgeBase) return;
    setIsExportingKnowledgeBase(true);
    try {
      const blob = await api.exportKnowledgeBase(activeKb.id);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${activeKb.name.replace(/[<>:"|?*\\/\u0000-\u001f\u007f]/gu, '_')}.zip`;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
      showToast(`已开始导出「${activeKb.name}」`);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '导出知识库失败', 'error');
    } finally {
      setIsExportingKnowledgeBase(false);
    }
  };

  const loadDocumentChunks = async (docId: string): Promise<void> => {
    setDocChunksLoading((current) => ({ ...current, [docId]: true }));
    setDocChunksErrors((current) => {
      const next = { ...current };
      delete next[docId];
      return next;
    });
    try {
      const chunks = await api.listDocumentChunks(docId);
      setDocChunks((current) => ({ ...current, [docId]: chunks }));
    } catch (error) {
      setDocChunksErrors((current) => ({
        ...current,
        [docId]: error instanceof Error ? error.message : '读取文档切片失败',
      }));
    } finally {
      setDocChunksLoading((current) => ({ ...current, [docId]: false }));
    }
  };

  const handleSaveChunkEdit = async (docId: string, chunkId: string) => {
    if (!canWrite || isSavingChunkEdit) return;
    setIsSavingChunkEdit(true);
    try {
      const result = await api.updateDocumentChunk(docId, chunkId, { content: chunkEditContent });
      if (!Array.isArray(result)) throw new Error('服务器没有返回更新后的切片列表');
      setDocChunks((current) => ({ ...current, [docId]: result }));
      setEditingChunkId(null);
      setChunkEditContent('');
      showToast('切片内容已更新，相关向量已重新计算', 'success');
      if (activeKb) await refreshDocuments(activeKb.id);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '保存切片内容失败', 'error');
    } finally {
      setIsSavingChunkEdit(false);
    }
  };

  const handleToggleChunkEnabled = async (docId: string, chunk: DocumentChunk) => {
    if (!canWrite) return;
    try {
      const result = await api.updateDocumentChunk(docId, chunk.id, { enabled: !chunk.enabled });
      if (Array.isArray(result)) throw new Error('服务器返回了意外的切片列表');
      setDocChunks((current) => ({
        ...current,
        [docId]: (current[docId] ?? []).map(item => item.id === result.id ? result : item),
      }));
      showToast(result.enabled ? '切片已加入召回' : '切片已停用，不会参与召回', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '切换切片状态失败', 'error');
    }
  };

  const handleSaveQuestionAnswerChunk = async (docId: string) => {
    if (!canWrite || isSavingQuestionAnswerChunk) return;
    setIsSavingQuestionAnswerChunk(true);
    try {
      const chunks = await api.addDocumentQuestionAnswerChunk(docId, {
        question: questionAnswerQuestion,
        answer: questionAnswerAnswer,
      });
      setDocChunks((current) => ({ ...current, [docId]: chunks }));
      setQuestionAnswerQuestion('');
      setQuestionAnswerAnswer('');
      setIsAddingQuestionAnswerChunk(false);
      showToast('问答切片已添加并完成向量计算', 'success');
      if (activeKb) await refreshDocuments(activeKb.id);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '添加问答切片失败', 'error');
    } finally {
      setIsSavingQuestionAnswerChunk(false);
    }
  };

  const loadDocumentReader = async (docId: string): Promise<void> => {
    setReaderLoading(true);
    setReaderError(null);
    try {
      const result: DocumentReaderResult = await api.readDocument(docId);
      setReaderDocument(result.document);
      setReaderContent(result.content);
    } catch (error) {
      setReaderError(error instanceof Error ? error.message : '读取文档正文失败');
      setReaderContent(null);
    } finally {
      setReaderLoading(false);
    }
  };

  const handleOpenDocument = async (docId: string, highlightIndex?: number) => {
    const listedDocument = documents.find((document) => document.id === docId);
    setReaderDocument(listedDocument ?? null);
    setReaderContent(null);
    const nextTab: DocumentPreviewTab = highlightIndex !== undefined ? 'chunks' : 'preview';
    setReaderTab(nextTab);
    setExpandedDocId(docId);
    setHighlightedChunkIndex(highlightIndex ?? null);
    if (nextTab === 'chunks' && docChunks[docId] === undefined && !docChunksLoading[docId]) {
      void loadDocumentChunks(docId);
    }
    await loadDocumentReader(docId);
  };

  const handleToggleChunks = async (docId: string, highlightIndex?: number) => {
    if (expandedDocId === docId && highlightIndex === undefined) {
      setExpandedDocId(null);
      setHighlightedChunkIndex(null);
      return;
    }
    setExpandedDocId(docId);
    setReaderDocument(documents.find((document) => document.id === docId) ?? readerDocument);
    setReaderTab('chunks');
    setHighlightedChunkIndex(highlightIndex ?? null);
    if (docChunks[docId] === undefined && !docChunksLoading[docId]) {
      await loadDocumentChunks(docId);
    }
  };

  const handleOpenDocumentMindMap = (docId: string) => {
    mindMapTargetTouchedRef.current = true;
    setMindMapTargetId(docId);
    setDocViewMode('mindmap');
  };

  const handleRunHitTest = async () => {
    if (!activeKb || !hitQuery.trim()) return;
    setIsRetrieving(true);
    try {
      const result = await api.retrieveKnowledgeBase(activeKb.id, {
        query: hitQuery.trim(),
        retrievalMode: hitMode,
        useReranker: hitUseReranker,
      });
      setRetrieveResult(result);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '召回测试失败');
    } finally {
      setIsRetrieving(false);
    }
  };

  const handleSaveConfig = async () => {
    if (!canWrite || !activeKb || !configDraft) return;
    setIsSavingConfig(true);
    try {
      await api.updateKnowledgeBase(activeKb.id, { rag: configDraft });
      await onRefreshKnowledgeBases();
      showToast('知识库索引配置已保存');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '保存配置失败');
    } finally {
      setIsSavingConfig(false);
    }
  };

  const handleTestModelEndpoint = async (capability: 'embedding' | 'reranker') => {
    if (!activeKb || !configDraft) return;
    setTestingModelEndpoint(capability);
    setModelEndpointTestFeedback((current) => ({ ...current, [capability]: undefined }));
    try {
      const config = capability === 'embedding' ? configDraft.embedding : configDraft.reranker;
      const result = await api.testKnowledgeBaseModelEndpoint(activeKb.id, capability, config);
      if (result.capability === 'embedding') {
        setModelEndpointTestFeedback((current) => ({
          ...current,
          embedding: `连接成功，返回 ${result.dimensions} 维向量，耗时 ${result.durationMs} ms`,
        }));
      } else {
        setModelEndpointTestFeedback((current) => ({
          ...current,
          reranker: `连接成功，返回 ${result.returnedCandidates} 个排序结果，耗时 ${result.durationMs} ms`,
        }));
      }
    } catch (error) {
      setModelEndpointTestFeedback((current) => ({
        ...current,
        [capability]: error instanceof Error ? error.message : '模型服务连接检查失败',
      }));
    } finally {
      setTestingModelEndpoint(null);
    }
  };

  const handleReindex = async () => {
    if (!canWrite || !activeKb) return;
    setIsReindexing(true);
    try {
      if (configDraft) {
        await api.updateKnowledgeBase(activeKb.id, { rag: configDraft });
      }
      const task = await api.reindexKnowledgeBase(activeKb.id);
      await api.waitForTask(task.id, (current) =>
        updateProgressStatus(current.message ?? '正在重建索引'),
      );
      await refreshDocuments(activeKb.id);
      showToast('当前知识库已按新配置完成重建索引');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '重建索引失败');
    } finally {
      setIsReindexing(false);
    }
  };

  const handleDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (!canWrite || !activeKb) return;
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setIsDraggingFiles(true);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!canWrite || !activeKb) return;
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!canWrite || !activeKb) return;
    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDraggingFiles(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!canWrite || !activeKb) return;
    event.preventDefault();
    dragDepthRef.current = 0;
    setIsDraggingFiles(false);
    const dataTransfer = event.dataTransfer;
    const entries = Array.from(dataTransfer.items)
      .filter(item => item.kind === 'file')
      .map(item => item.webkitGetAsEntry())
      .filter((entry): entry is FileSystemEntry => entry !== null);
    if (entries.length > 0) {
      void Promise.all(entries.map(entry => readDroppedFileEntry(entry)))
        .then(async fileGroups => {
          const selectedFiles = fileGroups.flat().map(({ file, folderPath }) => ({
            name: file.name,
            ...(folderPath ? { folderPath } : {}),
            read: async () => file,
          }));
          if (selectedFiles.length > 0) await importFiles(selectedFiles);
        })
        .catch(error => showToast(error instanceof Error ? `读取拖入文件夹失败：${error.message}` : '读取拖入文件夹失败'));
      return;
    }
    const droppedFiles = Array.from(dataTransfer.files);
    if (droppedFiles.length === 0) return;
    void importFiles(droppedFiles.map(file => {
      const pathSegments = file.webkitRelativePath.split('/').filter(Boolean);
      return {
        name: file.name,
        ...(pathSegments.length > 1 ? { folderPath: pathSegments.slice(0, -1).join('/') } : {}),
        read: async () => file,
      };
    }));
  };

  const filteredHubKbs = useMemo(() => {
    const q = hubSearch.trim().toLowerCase();
    if (!q) return knowledgeBases;
    return knowledgeBases.filter(
      (kb) => kb.name.toLowerCase().includes(q) || kb.description.toLowerCase().includes(q),
    );
  }, [knowledgeBases, hubSearch]);

  const activeChunkDoc = expandedDocId
    ? (readerDocument?.id === expandedDocId ? readerDocument : documents.find((doc) => doc.id === expandedDocId) ?? null)
    : null;
  const activeDocChunks = activeChunkDoc ? (docChunks[activeChunkDoc.id] ?? []) : [];

  const visibleDocuments = documents;

  const extractedImageCountByDoc = useMemo(() => {
    const map = new Map<string, number>();
    for (const [docId, count] of Object.entries(galleryDocImageCounts)) {
      if (count > 0) map.set(docId, count);
    }
    return map;
  }, [galleryDocImageCounts]);

  const isPipelineActive = isIngesting || isReindexing || pendingFileBatch !== null;
  const isUploadBusy = isIngesting || pendingFileBatch !== null;

  const uploadQueueItems: UploadQueueFileItem[] = pendingFileBatch
    ? pendingFileBatch.tasks.map((task, idx) => {
        if (idx < pendingFileBatch.nextTaskIndex) {
          const failed = pendingFileBatch.taskErrors.some((msg) => msg.startsWith(`${task.fileName}：`));
          return { id: task.id, fileName: task.fileName, status: failed ? 'failed' : 'succeeded' };
        }
        if (idx === pendingFileBatch.nextTaskIndex) {
          return { id: task.id, fileName: task.fileName, status: 'processing' };
        }
        return { id: task.id, fileName: task.fileName, status: 'pending' };
      })
    : [];

  const kbSwitchOptions: DropdownOption[] = knowledgeBases.map((kb) => ({
    content: (
      <div className="flex items-center justify-between gap-3 py-0.5">
        <span className="max-w-[180px] truncate text-body-sm">{kb.name}</span>
        <span className="text-label tabular-nums text-muted">{kb.documentCount} 篇</span>
      </div>
    ),
    value: kb.id,
    active: kb.id === activeKb?.id,
  }));

  const kbMoreActionsOptions: DropdownOption[] = [
    ...(canWrite && activeKb
      ? [
          {
            content: (
              <div className="flex items-center gap-2 py-0.5 text-body-sm text-ink">
                <Pencil size={13.5} className="text-secondary" />
                <span>编辑图标、名称与简介</span>
              </div>
            ),
            value: 'edit',
          },
        ]
      : []),
    ...((canWrite || canManageWorkspace) && activeKb
      ? [
          {
            content: (
              <div className="flex items-center gap-2 py-0.5 text-body-sm text-ink">
                <Share2 size={13.5} className="text-secondary" />
                <span>权限与只读分享</span>
              </div>
            ),
            value: 'share',
          },
        ]
      : []),
    {
      content: (
        <div className="flex items-center gap-2 py-0.5 text-body-sm text-ink">
          <Download size={13.5} className="text-secondary" />
          <span>{isExportingKnowledgeBase ? '正在导出…' : '导出知识库 (ZIP)'}</span>
        </div>
      ),
      value: 'export',
      disabled: isExportingKnowledgeBase,
    },
    {
      content: (
        <div className="flex items-center gap-2 py-0.5 text-body-sm text-ink">
          <RefreshCw size={13.5} className={cn('text-secondary', isRefreshingActiveKb && 'animate-spin')} />
          <span>刷新资料与统计</span>
        </div>
      ),
      value: 'refresh',
      disabled: isRefreshingActiveKb,
      divider: true,
    },
  ];

  const handleKbMoreAction = (option: DropdownOption) => {
    const val = String(option.value ?? '');
    if (val === 'edit' && activeKb) handleEditKnowledgeBase(activeKb);
    else if (val === 'share') setIsAccessDrawerOpen(true);
    else if (val === 'export') void handleExportKnowledgeBase();
    else if (val === 'refresh') void handleRefreshActiveKb();
  };

  // 共享的新建 / 编辑知识库弹窗（同时支持广场与单库详情页调用，可自定义原创 SVG 图标、名称与简介）
  const kbFormDialog = (
    <Dialog
      visible={isCreatingKb}
      header={editingKb ? '编辑知识库' : '新建知识库'}
      width={500}
      confirmBtn={{
        content: isSubmittingKb
          ? editingKb
            ? '保存中…'
            : '创建中…'
          : editingKb
            ? '保存修改'
            : '创建知识库',
        loading: isSubmittingKb,
        disabled: isSubmittingKb || !newKbName.trim(),
        onClick: () => void handleCreateKb(),
      }}
      cancelBtn="取消"
      onClose={() => {
        if (!isSubmittingKb) {
          setCreateKbError(null);
          setIsCreatingKb(false);
          setEditingKb(null);
        }
      }}
    >
      <div className="space-y-4 py-1">
        {createKbError && (
          <div
            role="alert"
            className="rounded-lg border border-red-500/25 bg-red-500/[0.06] px-3 py-2 text-body-sm text-red-700 dark:text-red-300"
          >
            {createKbError}
          </div>
        )}

        {/* 图标预览 + 知识库名称 */}
        <div className="space-y-1.5">
          <span className="block text-body-sm font-medium text-ink">知识库名称</span>
          <div className="flex items-center gap-2.5">
            <KnowledgeBaseIcon name={newKbName || '知识库'} icon={newKbIcon} size="lg" />
            <input
              autoFocus
              value={newKbName}
              onChange={(event) => {
                setNewKbName(event.target.value);
                if (createKbError) setCreateKbError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && newKbName.trim()) void handleCreateKb();
              }}
              placeholder="例如：产品架构文档、客服知识库、个人读书笔记"
              className="h-10 min-w-0 flex-1 rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none focus:border-ink/60"
            />
          </div>
        </div>

        {/* 12 枚原创 SVG 图标选择器 */}
        <div className="space-y-2">
          <span className="block text-body-sm font-medium text-ink">选择图标</span>
          <KnowledgeBaseIconPicker value={newKbIcon} onChange={setNewKbIcon} />
        </div>

        {/* 简介 */}
        <label className="block space-y-1.5">
          <span className="block text-body-sm font-medium text-ink">简介（可选）</span>
          <textarea
            rows={3}
            value={newKbDesc}
            onChange={(event) => setNewKbDesc(event.target.value)}
            placeholder="说明这个知识库用来沉淀哪些内容…"
            className="w-full rounded-lg border border-line-strong bg-canvas p-3 text-body-sm leading-relaxed text-ink outline-none focus:border-ink/60"
          />
        </label>
      </div>
    </Dialog>
  );

  // =========================================================================
  // 第 1 级：知识库广场（宽敞卡片网格，无第二侧边栏）
  // =========================================================================
  if (!activeKb) {
    return (
      <motion.div
        key="kb-overview"
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={PAGE_TRANSITION}
        className="min-h-0 flex-1 overflow-y-auto px-6 py-5"
      >
        <div className="w-full space-y-5">
          {/* 单行清爽顶栏 */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <h1 className="text-heading-md font-semibold text-ink">全部知识库</h1>
              <span className="rounded-full bg-subtle px-2.5 py-0.5 text-label tabular-nums text-secondary">
                {knowledgeBases.length}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {knowledgeBases.length > 0 && (
                <label className="relative w-56">
                  <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                  <input
                    type="search"
                    value={hubSearch}
                    onChange={(event) => setHubSearch(event.target.value)}
                    placeholder="搜索知识库…"
                    className="h-9 w-full rounded-lg border border-line bg-surface pl-9 pr-3 text-body-sm text-ink outline-none transition-colors focus:border-line-strong"
                  />
                </label>
              )}
              <button
                type="button"
                onClick={() => void handleRefreshHub()}
                disabled={isRefreshingHub}
                title="刷新知识库列表与资料统计"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-body-sm text-secondary transition-colors hover:border-line-strong hover:bg-hover hover:text-ink disabled:opacity-60"
              >
                <RefreshCw size={14} className={cn(isRefreshingHub && 'animate-spin')} />
                <span>刷新</span>
              </button>
              {canWrite && (
                <button
                  type="button"
                  onClick={handleStartCreateKnowledgeBase}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-body-sm font-medium text-accent-fg transition-opacity hover:opacity-90"
                >
                  <Plus size={15} />
                  <span>新建知识库</span>
                </button>
              )}
            </div>
          </div>

          {/* 知识库卡片广场 */}
          {knowledgeBases.length === 0 ? (
            <div className="flex min-h-[360px] flex-col items-center justify-center rounded-2xl border border-dashed border-line-strong bg-surface/60 px-6 py-12 text-center">
              <div className="mb-4 flex items-center gap-2.5">
                <FileTypeIcon kind="pdf" size={34} />
                <FileTypeIcon kind="docx" size={34} />
                <FileTypeIcon kind="markdown" size={34} />
                <FileTypeIcon kind="image" size={34} />
                <FileTypeIcon kind="audio" size={34} />
                <FileTypeIcon kind="url" size={34} />
              </div>
              <h2 className="text-heading-sm font-semibold text-ink">创建你的第一个知识库</h2>
              {canWrite && (
                <button
                  type="button"
                  onClick={handleStartCreateKnowledgeBase}
                  className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-body-sm font-medium text-accent-fg transition-opacity hover:opacity-90"
                >
                  <Plus size={15} />
                  <span>新建知识库</span>
                </button>
              )}
            </div>
          ) : filteredHubKbs.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line-strong bg-surface px-6 py-14 text-center">
              <p className="text-body font-medium text-ink">没有匹配的知识库</p>
              <button
                type="button"
                onClick={() => setHubSearch('')}
                className="mt-2 rounded-md px-2.5 py-1 text-body-sm text-secondary hover:bg-hover hover:text-ink"
              >
                清除搜索
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(290px,1fr))] gap-4">
              {filteredHubKbs.map((kb) => (
                <div
                  key={kb.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectKb(kb.id)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onSelectKb(kb.id);
                    }
                  }}
                  className="group relative flex cursor-pointer flex-col justify-between rounded-xl border border-line bg-surface p-5 transition-all hover:border-line-strong hover:shadow-card-hover"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <KnowledgeBaseIcon name={kb.name} id={kb.id} icon={kb.icon} size="lg" />
                        <div className="min-w-0">
                          <h2 className="truncate text-body-lg font-semibold text-ink">
                            {kb.name}
                          </h2>
                          <div className="mt-0.5 flex items-center gap-1.5 text-label text-muted">
                            <span>{formatRelativeDate(kb.updatedAt) || '已就绪'}</span>
                            {!kb.rag.useGlobalEmbedding && (
                              <>
                                <span>·</span>
                                <span className="text-secondary">独立向量</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-0.5">
                        {canWrite && (
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              handleEditKnowledgeBase(kb);
                            }}
                            aria-label={`编辑知识库 ${kb.name}`}
                            title="编辑图标、名称与简介"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted opacity-60 transition-all hover:bg-hover hover:text-ink group-hover:opacity-100"
                          >
                            <Pencil size={13.5} />
                          </button>
                        )}
                        {canManageWorkspace && knowledgeBases.length > 1 && (
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              void handleDeleteKb(kb);
                            }}
                            aria-label={`删除知识库 ${kb.name}`}
                            title="删除知识库"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted opacity-0 transition-opacity hover:bg-hover hover:text-ink group-hover:opacity-100"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    </div>

                    {kb.description && (
                      <p className="mt-3 line-clamp-2 text-body-sm leading-5 text-muted">
                        {kb.description}
                      </p>
                    )}
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-line/80 pt-3.5">
                    <div className="text-label tabular-nums text-secondary">
                      <span className="font-medium text-ink">{kb.documentCount}</span> 篇资料
                      <span className="mx-1.5 text-muted">·</span>
                      <span>{kb.chunkCount} 切片</span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {canWrite && (
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            onChatWithKnowledgeBase(kb.id);
                          }}
                          className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-canvas px-2.5 text-label text-secondary transition-colors hover:border-line-strong hover:text-ink"
                        >
                          <MessageSquare size={12.5} />
                          <span>问问</span>
                        </button>
                      )}
                      <span className="inline-flex h-7 items-center gap-0.5 rounded-lg px-2 text-label font-medium text-secondary transition-colors group-hover:text-ink">
                        <span>进入</span>
                        <ArrowRight size={13} className="transition-transform group-hover:translate-x-0.5" />
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {kbFormDialog}
      </motion.div>
    );
  }

  // =========================================================================
  // 第 2 级：单知识库详情（整块宽敞大画布，顶部仅 1 组紧凑导航，运维收进右侧抽屉）
  // =========================================================================
  return (
    <motion.div
      key={`kb-detail-${activeKb.id}`}
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={PAGE_TRANSITION}
      className="relative flex min-h-0 flex-1 flex-col bg-canvas"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* 隐藏文件选择 input */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={DOCUMENT_FILE_ACCEPT}
        className="hidden"
        onChange={(event) => void handleFileUpload(event)}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        webkitdirectory=""
        accept={DOCUMENT_FILE_ACCEPT}
        className="hidden"
        onChange={(event) => void handleFolderUpload(event)}
      />

      {/* 整区拖拽上传提示浮层 */}
      {isDraggingFiles && (
        <div className="pointer-events-none absolute inset-4 z-30 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-ink/35 bg-canvas/92 backdrop-blur-sm">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-subtle text-ink">
            <Upload size={22} />
          </div>
          <p className="mt-3 text-body-lg font-semibold text-ink">
            松开上传到「{activeKb.name}」
          </p>
        </div>
      )}

      {/* 极简紧凑顶栏（面包屑 + 核心动作 + 视图切换） */}
      <div className="shrink-0 border-b border-line bg-surface/90 px-6 py-3 backdrop-blur-sm">
        <div className="flex w-full flex-col gap-3">
          {/* 行 1：← 知识库 / 当前库名 ▾   |   [+ 添加资料 ▾] [问问] [⚙] */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={() => onSelectKb(null)}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2 text-body-sm text-secondary transition-colors hover:bg-hover hover:text-ink"
              >
                <ArrowLeft size={15} />
                <span>知识库</span>
              </button>

              <span className="text-muted/60">/</span>

              <Dropdown
                options={kbSwitchOptions}
                onClick={(opt) => {
                  const id = String(opt.value ?? '');
                  if (id) onSelectKb(id);
                }}
                trigger="click"
                minColumnWidth={220}
              >
                <button
                  type="button"
                  className="inline-flex min-w-0 items-center gap-2 rounded-lg px-2 py-1 text-left transition-colors hover:bg-hover"
                >
                  <KnowledgeBaseIcon name={activeKb.name} id={activeKb.id} icon={activeKb.icon} size="sm" />
                  <span className="max-w-[240px] truncate text-body-lg font-semibold text-ink">
                    {activeKb.name}
                  </span>
                  <ChevronDown size={14} className="shrink-0 text-muted" />
                </button>
              </Dropdown>

              {canWrite && (
                <button
                  type="button"
                  onClick={() => handleEditKnowledgeBase(activeKb)}
                  title="编辑知识库图标、名称与简介"
                  aria-label="编辑知识库信息"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-ink"
                >
                  <Pencil size={13} />
                </button>
              )}

              <span className="hidden text-label tabular-nums text-muted sm:inline">
                {activeKb.documentCount} 篇 · {activeKb.chunkCount} 切片
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {statusMessage && (
                <span
                  role="status"
                  aria-live="polite"
                  className="hidden items-center gap-1.5 rounded-lg border border-line bg-subtle px-2.5 py-1 text-label text-ink md:inline-flex"
                >
                  {isStatusProgress ? (
                    <Loader2 size={12.5} className="animate-spin text-secondary" />
                  ) : (
                    <Check size={12.5} className="text-ink" />
                  )}
                  <span className="max-w-[220px] truncate">{statusMessage}</span>
                </span>
              )}

              {canWrite && (
                <button
                  type="button"
                  onClick={() => openUploadModal('files')}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-body-sm font-medium text-accent-fg transition-opacity hover:opacity-90"
                >
                  {isUploadBusy ? (
                    <Loader2 size={13.5} className="animate-spin" />
                  ) : (
                    <Plus size={14} />
                  )}
                  <span>{isUploadBusy ? '入库中' : '添加资料'}</span>
                </button>
              )}

              {canWrite && (
                <button
                  type="button"
                  onClick={() => onChatWithKnowledgeBase(activeKb.id)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-body-sm font-medium text-ink transition-colors hover:bg-hover"
                >
                  <MessageSquare size={13.5} />
                  <span>问问</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setSettingsDrawerTab('config')}
                title="知识库索引配置与召回测试"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-body-sm text-secondary transition-colors hover:border-line-strong hover:text-ink"
              >
                <Settings2 size={14} />
                <span className="hidden sm:inline">调试与配置</span>
              </button>

              <Dropdown
                options={kbMoreActionsOptions}
                onClick={handleKbMoreAction}
                trigger="click"
                minColumnWidth={200}
                placement="bottom-right"
              >
                <button
                  type="button"
                  title="更多操作（编辑、权限分享、导出、刷新）"
                  aria-label="更多操作"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-secondary transition-colors hover:border-line-strong hover:bg-hover hover:text-ink"
                >
                  <MoreHorizontal size={15} />
                </button>
              </Dropdown>
            </div>
          </div>

          {/* 行 2：三视图 Tab（下划线主导航） + 右侧搜索/筛选 */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-5">
              {(
                [
                  { id: 'list', label: '全部资料', icon: List, count: activeKb.documentCount },
                  { id: 'gallery', label: '图片画廊', icon: ImageIcon, count: galleryTotal },
                  { id: 'mindmap', label: '知识导图', icon: GitFork, count: undefined },
                ] as const
              ).map(({ id, label, icon: Icon, count }) => {
                const active = docViewMode === id;
                const isAnyMindMapGenerating =
                  isGeneratingMindMap || Object.values(generatingDocMindMapIds).some(Boolean);
                const showSpin = id === 'mindmap' && isAnyMindMapGenerating;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setDocViewMode(id)}
                    className={cn(
                      'relative inline-flex h-9 items-center gap-1.5 text-body font-medium transition-colors',
                      active
                        ? 'text-brand'
                        : 'text-secondary hover:text-ink',
                    )}
                  >
                    {showSpin ? (
                      <Loader2 size={15} className="animate-spin" />
                    ) : (
                      <Icon size={15} strokeWidth={1.75} />
                    )}
                    <span>{label}</span>
                    {count !== undefined && count > 0 && (
                      <span className={cn('rounded-full px-1.5 py-0.2 text-caption tabular-nums', active ? 'bg-brand-soft text-brand' : 'bg-subtle text-muted')}>
                        {count}
                      </span>
                    )}
                    {active && (
                      <motion.span
                        layoutId="kb-doc-view-underline"
                        transition={NAV_PILL_SPRING}
                        className="absolute right-0 -bottom-0.5 left-0 h-0.5 rounded-full bg-brand"
                      />
                    )}
                  </button>
                );
              })}
            </div>

            {docViewMode === 'list' && (
              <div className="flex w-full items-center gap-1.5 sm:w-auto">
                <label className="relative min-w-0 flex-1 sm:w-64 sm:flex-none">
                  <Search size={13.5} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
                  <input
                    type="search"
                    value={documentSearch}
                    onChange={(event) => {
                      setDocumentSearch(event.target.value);
                      setDocumentPage(0);
                      setSelectedDocumentIds(new Set());
                      setExpandedDocId(null);
                      setReaderDocument(null);
                    }}
                    placeholder="搜索资料标题或正文…"
                    aria-label="搜索资料标题或正文"
                    className="h-8 w-full rounded-lg border border-line bg-surface pl-8 pr-2.5 text-body-sm text-ink outline-none transition-colors focus:border-line-strong"
                  />
                </label>
                <div className="relative shrink-0">
                  <button
                    type="button"
                    aria-expanded={isDocumentFilterPanelOpen}
                    onClick={() => setIsDocumentFilterPanelOpen((open) => !open)}
                    className={cn(
                      'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-label transition-colors',
                      folderFilter.trim() || tagFilter.trim()
                        ? 'border-line-strong bg-active text-ink'
                        : 'border-line bg-surface text-secondary hover:bg-hover hover:text-ink',
                    )}
                  >
                    <SlidersHorizontal size={13} />
                    <span>筛选</span>
                    {(folderFilter.trim() || tagFilter.trim()) && (
                      <span className="rounded-full bg-canvas px-1.5 text-caption tabular-nums">
                        {Number(Boolean(folderFilter.trim())) + Number(Boolean(tagFilter.trim()))}
                      </span>
                    )}
                  </button>
                  {isDocumentFilterPanelOpen && (
                    <div className="absolute right-0 top-full z-30 mt-2 grid w-64 gap-3 rounded-xl border border-line bg-surface p-3 shadow-lg">
                      <label className="grid gap-1 text-label text-secondary">
                        <span>文件夹路径</span>
                        <input
                          value={folderFilter}
                          onChange={(event) => {
                            setFolderFilter(event.target.value);
                            setDocumentPage(0);
                            setSelectedDocumentIds(new Set());
                          }}
                          placeholder="例如 研发/架构"
                          className="h-8 rounded-lg border border-line bg-canvas px-2.5 text-body-sm text-ink outline-none focus:border-line-strong"
                        />
                      </label>
                      <label className="grid gap-1 text-label text-secondary">
                        <span>标签</span>
                        <input
                          value={tagFilter}
                          onChange={(event) => {
                            setTagFilter(event.target.value);
                            setDocumentPage(0);
                            setSelectedDocumentIds(new Set());
                          }}
                          placeholder="输入完整标签"
                          className="h-8 rounded-lg border border-line bg-canvas px-2.5 text-body-sm text-ink outline-none focus:border-line-strong"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setFolderFilter('');
                          setTagFilter('');
                          setDocumentPage(0);
                          setSelectedDocumentIds(new Set());
                        }}
                        disabled={!folderFilter.trim() && !tagFilter.trim()}
                        className="justify-self-end rounded-md px-2 py-1 text-label text-secondary hover:bg-hover hover:text-ink disabled:opacity-40"
                      >
                        清除筛选
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {docViewMode === 'list' && documentsTotalCount > 0 && (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: '全部', icon: Layers },
                  { id: 'document', label: '文档', icon: FileText },
                  { id: 'image', label: '图片', icon: ImageIcon },
                  { id: 'media', label: '音视频', icon: Music },
                  { id: 'web_note', label: '网页/笔记', icon: Globe },
                ] as const
              ).map((item) => {
                const CategoryIcon = item.icon;
                const active = categoryFilter === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setCategoryFilter(item.id);
                      setDocumentPage(0);
                      setSelectedDocumentIds(new Set());
                    }}
                    className={cn(
                      'inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-label transition-colors',
                      active
                        ? 'bg-brand-soft font-medium text-brand'
                        : 'text-secondary hover:bg-hover hover:text-ink',
                    )}
                  >
                    <CategoryIcon size={13} strokeWidth={1.75} />
                    {item.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 整块宽敞画布内容区 */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <div className="w-full space-y-4">
          {fileImportErrors.length > 0 && !uploadModalOpen && (
            <div role="alert" className="rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-4 py-3 text-label leading-5 text-amber-800 dark:text-amber-200">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-medium">部分文件未能完成导入</p>
                  <ul className="mt-1.5 list-inside list-disc space-y-1">
                    {fileImportErrors.map((message, index) => (
                      <li key={`${index}-${message}`} className="break-words">
                        {message}
                      </li>
                    ))}
                  </ul>
                </div>
                <button
                  type="button"
                  onClick={() => setFileImportErrors([])}
                  aria-label="关闭导入错误详情"
                  className="shrink-0 rounded-md p-1 opacity-70 hover:bg-amber-500/10 hover:opacity-100"
                >
                  <X size={14} />
                </button>
              </div>
            </div>
          )}

          <motion.div
            key={docViewMode}
            initial={{ opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            transition={PAGE_TRANSITION}
          >
          {docViewMode === 'gallery' ? (
            <KnowledgeGalleryView
              images={galleryImages}
              total={galleryTotal}
              hasMore={galleryHasMore}
              isLoading={isLoadingGallery}
              isLoadingMore={isLoadingMoreGallery}
              canWrite={canWrite}
              onLoadMore={() => void handleLoadMoreGallery()}
              onSelectDocument={(docId) => void handleToggleChunks(docId)}
              onUploadFiles={() => void handleOpenFilePicker()}
            />
          ) : docViewMode === 'mindmap' ? (
            <KnowledgeMindMapView
              knowledgeBase={activeKb}
              documents={documents}
              activeTargetId={mindMapTargetId}
              onSelectTarget={(targetId) => {
                mindMapTargetTouchedRef.current = true;
                setMindMapTargetId(targetId);
              }}
              kbMindMap={mindMap}
              isLoadingKbMindMap={isLoadingMindMap}
              isGeneratingKbMindMap={isGeneratingMindMap}
              kbGenerationProgress={kbMindMapProgress}
              kbGenerationError={mindMapError}
              onGenerateKbMindMap={() => void handleGenerateMindMap()}
              onCancelKbMindMap={handleCancelKbMindMap}
              docMindMaps={docMindMaps}
              docMindMapStatuses={docMindMapStatuses}
              loadingDocMindMapIds={loadingDocMindMapIds}
              generatingDocMindMapIds={generatingDocMindMapIds}
              docMindMapProgresses={docMindMapProgresses}
              docMindMapErrors={docMindMapErrors}
              onGenerateDocMindMap={(docId) => void handleGenerateDocMindMap(docId)}
              onCancelDocMindMap={handleCancelDocMindMap}
              selectedDocId={expandedDocId}
              canWrite={canWrite}
              onSelectDoc={(docId, chunkIndex) => void handleToggleChunks(docId, chunkIndex)}
              onAskQuestion={(prompt) => onChatWithKnowledgeBase(activeKb.id, prompt)}
            />
          ) : isLoadingDocs ? (
            <div className="flex items-center gap-2 py-16 text-body-sm text-muted">
              <Loader2 size={15} className="animate-spin" />
              <span>{documentSearch.trim() ? '正在搜索资料标题与正文…' : '正在加载资料…'}</span>
            </div>
          ) : documentsLoadError ? (
            <div role="alert" className="rounded-xl border border-red-500/20 bg-red-500/[0.05] px-5 py-8 text-center">
              <p className="text-body-sm font-medium text-red-700">资料列表读取失败</p>
              <p className="mt-1 break-words text-label leading-5 text-red-700/80">
                {documentsLoadError}
              </p>
              <button
                type="button"
                onClick={() => setDocumentLoadAttempt((attempt) => attempt + 1)}
                className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-lg border border-red-500/20 bg-surface px-3 text-label font-medium text-red-700 transition-colors hover:bg-red-500/[0.05]"
              >
                <RefreshCw size={13} />
                重新读取
              </button>
            </div>
          ) : documentsTotalCount === 0 && !documentSearch.trim() ? (
            <div className="flex min-h-[320px] flex-col items-center justify-center rounded-2xl border border-dashed border-line-strong bg-surface/50 px-6 py-12 text-center">
              <div className="mb-4 flex items-center gap-2.5">
                <FileTypeIcon kind="pdf" size={34} />
                <FileTypeIcon kind="docx" size={34} />
                <FileTypeIcon kind="markdown" size={34} />
                <FileTypeIcon kind="image" size={34} />
                <FileTypeIcon kind="audio" size={34} />
                <FileTypeIcon kind="url" size={34} />
              </div>
              <p className="text-heading-sm font-semibold text-ink">
                拖拽文件到这里，或点击添加第一份资料
              </p>
              {canWrite && (
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => openUploadModal('files')}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-body-sm font-medium text-accent-fg transition-opacity hover:opacity-90"
                  >
                    {isUploadBusy ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <Upload size={14} />
                    )}
                    <span>上传文件</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openUploadModal('url')}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3.5 text-body-sm text-ink hover:bg-hover"
                  >
                    <Globe size={14} />
                    <span>抓取网页</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openUploadModal('text')}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3.5 text-body-sm text-ink hover:bg-hover"
                  >
                    <FileText size={14} />
                    <span>粘贴文本</span>
                  </button>
                </div>
              )}
            </div>
          ) : matchingDocumentsCount === 0 && documentContentResults.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line-strong bg-surface px-6 py-12 text-center">
              <p className="text-body-sm font-medium text-ink">
                {documentSearch.trim() ? '没有找到匹配的资料标题或正文片段' : '当前筛选条件下暂无资料'}
              </p>
              <button
                type="button"
                onClick={() => {
                  setDocumentSearch('');
                  setFolderFilter('');
                  setTagFilter('');
                  setCategoryFilter('all');
                }}
                className="mt-2 rounded-md px-2.5 py-1 text-label text-secondary transition-colors hover:bg-hover hover:text-ink"
              >
                {documentSearch.trim() ? '清除搜索' : '重置筛选'}
              </button>
            </div>
          ) : visibleDocuments.length === 0 && documentContentResults.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line-strong bg-surface px-6 py-12 text-center">
              <p className="text-body-sm font-medium text-ink">当前分类下暂无资料</p>
              <button
                type="button"
                onClick={() => setCategoryFilter('all')}
                className="mt-2 rounded-md px-2.5 py-1 text-label text-secondary transition-colors hover:bg-hover hover:text-ink"
              >
                查看全部资料
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {visibleDocuments.length > 0 && (
              <div className="space-y-2.5">
                {documentSearch.trim() && (
                  <div className="flex items-center justify-between px-1 text-label text-muted">
                    <span className="font-medium text-secondary">标题匹配</span>
                    <span className="tabular-nums">{matchingDocumentsCount} 篇资料</span>
                  </div>
                )}
              {canWrite && visibleDocuments.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-1 py-1">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-label text-secondary">
                    <input
                      type="checkbox"
                      checked={visibleDocuments.length > 0 && visibleDocuments.every((document) => selectedDocumentIds.has(document.id))}
                      onChange={handleToggleVisibleDocumentSelection}
                      aria-label="选择当前页全部资料"
                      className="h-3.5 w-3.5 accent-current"
                    />
                    <span>选择当前页</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <span className="text-label tabular-nums text-muted">已选 {selectedDocumentIds.size} 份</span>
                    {knowledgeBases.length > 1 && (
                      <button
                        type="button"
                        onClick={handleOpenBatchMoveDialog}
                        disabled={selectedDocumentIds.size === 0 || isBatchDeletingDocuments || isBatchMovingDocuments}
                        className="inline-flex h-7 items-center gap-1.5 rounded-md border border-line-strong px-2.5 text-label font-medium text-secondary transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        {isBatchMovingDocuments ? <Loader2 size={12.5} className="animate-spin" /> : <ArrowRight size={12.5} />}
                        <span>{isBatchMovingDocuments ? '移动中…' : '批量移动'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleBatchDeleteDocuments()}
                      disabled={selectedDocumentIds.size === 0 || isBatchDeletingDocuments || isBatchMovingDocuments}
                      className="inline-flex h-7 items-center gap-1.5 rounded-md border border-line-strong px-2.5 text-label font-medium text-secondary transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      {isBatchDeletingDocuments ? <Loader2 size={12.5} className="animate-spin" /> : <Trash2 size={12.5} />}
                      <span>{isBatchDeletingDocuments ? '删除中…' : '批量删除'}</span>
                    </button>
                  </div>
                </div>
              )}
              {pendingVectorDocs.length > 0 && (
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/25 bg-warning-soft/40 px-3.5 py-2.5 text-body-sm text-secondary">
                  <span>
                    有 <strong className="text-ink">{pendingVectorDocs.length}</strong> 篇资料已支持全文关键词搜索，尚未生成语义向量（用于模糊语义理解）。
                  </span>
                  <button
                    type="button"
                    disabled={backfillingSemantic}
                    onClick={() => void handleBackfillSemantic()}
                    className="mc-btn mc-btn-secondary mc-btn-sm"
                  >
                    {backfillingSemantic ? <RefreshCw size={12} className="animate-spin" /> : <Sparkles size={12} />}
                    <span>{backfillingSemantic ? '正在补建…' : '一键补建语义索引'}</span>
                  </button>
                </div>
              )}

              <div className="overflow-hidden rounded-xl bg-surface/0">
                <div className="divide-y divide-line/80 border-y border-line/70">
                {visibleDocuments.map((doc) => {
                  const isSelected = expandedDocId === doc.id;
                  const isChecked = selectedDocumentIds.has(doc.id);
                  const extractedCount = extractedImageCountByDoc.get(doc.id) ?? 0;
                  return (
                    <div
                      key={doc.id}
                      className={cn(
                        'group flex items-center justify-between gap-3 px-4 py-3 transition-colors',
                        isSelected ? 'bg-active/65' : isChecked ? 'bg-subtle/70' : 'hover:bg-hover/70',
                      )}
                    >
                      {canWrite && (
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => handleToggleDocumentSelection(doc.id)}
                          aria-label={`选择「${doc.title}」`}
                          className="h-3.5 w-3.5 shrink-0 accent-current"
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => void handleOpenDocument(doc.id)}
                        className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      >
                        <FileTypeIcon
                          mimeType={doc.mimeType}
                          sourceType={doc.sourceType}
                          title={doc.title}
                          size={32}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-body font-medium text-ink">
                              {doc.title}
                            </span>
                            {extractedCount > 0 && (
                              <span
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setDocViewMode('gallery');
                                }}
                                title="点击前往图片画廊查看提取出的插图"
                                className="inline-flex shrink-0 items-center gap-1 rounded-md bg-subtle px-1.5 py-0.5 text-caption font-medium text-secondary hover:bg-active hover:text-ink"
                              >
                                <ImageIcon size={11} />
                                <span>含 {extractedCount} 张图</span>
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-label text-muted">
                            <span>{documentTypeLabel(doc.mimeType, doc.sourceType, doc.title)}</span>
                            <span>·</span>
                            <span className="tabular-nums">{formatFileSize(doc.sizeBytes)}</span>
                            <span>·</span>
                            <span className="tabular-nums">{doc.chunkCount} 个切片</span>
                            {doc.errorMessage && (
                              <span className="truncate text-red-500">· {doc.errorMessage}</span>
                            )}
                          </div>
                          {doc.summary && (
                            <p className="mt-1 line-clamp-2 text-label leading-relaxed text-secondary">
                              {doc.summary}
                            </p>
                          )}
                          {((doc.folderPath ?? '') || (doc.tags ?? []).length > 0) && (
                            <div className="mt-1 flex flex-wrap items-center gap-1">
                              {doc.folderPath && <span className="rounded bg-subtle px-1.5 py-0.5 text-caption text-secondary">📁 {doc.folderPath}</span>}
                              {(doc.tags ?? []).slice(0, 4).map((tag) => <span key={tag} className="rounded bg-subtle px-1.5 py-0.5 text-caption text-secondary">#{tag}</span>)}
                              {(doc.keywords ?? []).slice(0, 3).map((keyword) => <span key={`keyword-${keyword}`} className="rounded bg-canvas px-1.5 py-0.5 text-caption text-muted">{keyword}</span>)}
                            </div>
                          )}
                        </div>
                      </button>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <span
                          title={doc.status === 'ready' && !doc.embeddingModel ? '已支持全文关键词检索；配置向量模型后可补建语义向量，提升模糊语义搜索效果' : undefined}
                          className={cn(
                            'rounded-md px-2 py-0.5 text-caption font-medium',
                            doc.status === 'ready'
                              ? (doc.embeddingModel ? 'bg-success-soft text-success' : 'bg-warning-soft text-warning')
                              : doc.status === 'error'
                                ? 'bg-danger-soft text-danger'
                                : 'bg-warning-soft text-warning',
                          )}
                        >
                          {doc.status === 'ready' ? (doc.embeddingModel ? '已索引' : '可全文搜 · 待补语义') : doc.status === 'error' ? '解析失败' : '处理中'}
                        </span>

                        {doc.status === 'ready' && !doc.embeddingModel && (
                          <button
                            type="button"
                            disabled={backfillingSemantic}
                            onClick={() => void handleBackfillSemantic(doc.id)}
                            title="为此资料生成语义向量，增强语义理解搜索（当前已支持关键词搜索）"
                            aria-label={`为「${doc.title}」补建语义索引`}
                            className="flex h-7 items-center gap-1 rounded-md px-2 text-label text-brand-fg transition-colors hover:bg-brand-soft disabled:opacity-50"
                          >
                            <RefreshCw size={12.5} className={cn(backfillingSemantic && 'animate-spin')} />
                            <span className="hidden xl:inline">补语义</span>
                          </button>
                        )}

                        {doc.status === 'ready' && (
                          <button
                            type="button"
                            onClick={() => void handleSaveDocAsNote(doc)}
                            disabled={savingNoteDocIds.has(doc.id)}
                            title="把这篇资料的正文保存为笔记，方便继续编辑与引用"
                            aria-label={`将「${doc.title}」存为笔记`}
                            className="flex h-7 items-center gap-1 rounded-md px-2 text-label text-muted transition-colors hover:bg-surface hover:text-ink disabled:opacity-50"
                          >
                            <FilePlus2 size={12.5} />
                            <span className="hidden xl:inline">存笔记</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => handleOpenDocumentMindMap(doc.id)}
                          disabled={doc.status !== 'ready'}
                          title="查看或生成这篇文档的深度知识导图"
                          className="hidden h-7 items-center gap-1 rounded-md px-2 text-label text-muted transition-colors hover:bg-surface hover:text-ink disabled:cursor-not-allowed disabled:opacity-35 sm:inline-flex"
                        >
                          <GitFork size={13} />
                          <span>导图</span>
                        </button>

                        {canWrite && doc.status === 'error' && (
                          <button
                            type="button"
                            onClick={() => void handleRetryDocument(doc)}
                            disabled={retryingDocumentIds.has(doc.id)}
                            aria-label={`重试「${doc.title}」`}
                            title={doc.errorMessage ? `重试失败资料：${doc.errorMessage}` : '重新解析并索引'}
                            className="flex h-7 items-center gap-1 rounded-md px-2 text-label text-muted transition-colors hover:bg-surface hover:text-ink disabled:cursor-wait disabled:opacity-50"
                          >
                            <RefreshCw size={12.5} className={cn(retryingDocumentIds.has(doc.id) && 'animate-spin')} />
                            <span className="hidden lg:inline">重试</span>
                          </button>
                        )}

                        {canWrite && doc.sourceType === 'url' && doc.sourceUrl && (
                          <button
                            type="button"
                            onClick={() => void handleRefreshUrlDocument(doc)}
                            disabled={doc.status === 'processing' || refreshingUrlDocumentIds.has(doc.id)}
                            aria-label={`重新抓取「${doc.title}」`}
                            title={`从 ${doc.sourceUrl} 重新抓取最新内容`}
                            className="flex h-7 items-center gap-1 rounded-md px-2 text-label text-muted transition-colors hover:bg-surface hover:text-ink disabled:cursor-wait disabled:opacity-50"
                          >
                            <RefreshCw size={12.5} className={cn(refreshingUrlDocumentIds.has(doc.id) && 'animate-spin')} />
                            <span className="hidden lg:inline">同步网页</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => void handleToggleChunks(doc.id)}
                          title="查看切片"
                          className="hidden h-7 items-center gap-1 rounded-md px-2 text-label text-muted transition-colors hover:bg-surface hover:text-ink sm:inline-flex"
                        >
                          <Layers size={13} />
                          <span>切片</span>
                        </button>

                        {canWrite && (
                          <button
                            type="button"
                            onClick={() => handleOpenOrganization(doc)}
                            title="设置文件夹和标签"
                            aria-label={`整理「${doc.title}」`}
                            className="hidden h-7 items-center gap-1 rounded-md px-2 text-label text-muted transition-colors hover:bg-surface hover:text-ink sm:inline-flex"
                          >
                            <Tag size={12.5} />
                            <span>整理</span>
                          </button>
                        )}

                        {canWrite && knowledgeBases.length > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              setMovingDocument(doc);
                              setMoveTargetKnowledgeBaseId(knowledgeBases.find((knowledgeBase) => knowledgeBase.id !== activeKb?.id)?.id ?? '');
                            }}
                            title="移动到其他知识库"
                            aria-label={`移动「${doc.title}」`}
                            className="hidden h-7 items-center gap-1 rounded-md px-2 text-label text-muted transition-colors hover:bg-surface hover:text-ink xl:inline-flex"
                          >
                            <ArrowRight size={12.5} />
                            <span>移动</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => void handleDownloadDoc(doc)}
                          disabled={doc.status !== 'ready'}
                          aria-label={`下载「${doc.title}」的原始文件`}
                          title="下载原始文件"
                          className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface hover:text-ink disabled:cursor-not-allowed disabled:opacity-35"
                        >
                          <Download size={13.5} />
                        </button>

                        {canWrite && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteDoc(doc.id)}
                            aria-label={`删除「${doc.title}」`}
                            title="删除文档"
                            className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface hover:text-ink"
                          >
                            <Trash2 size={13.5} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            </div>
              )}

              {documentSearch.trim() && documentContentResults.length > 0 && (
                <div className="overflow-hidden rounded-xl border border-line bg-surface">
                  <div className="flex items-center justify-between border-b border-line px-4 py-2.5 text-label text-muted">
                    <span className="font-medium text-secondary">正文命中</span>
                    <span className="tabular-nums">
                      {documentContentTotal > documentContentResults.length
                        ? `前 ${documentContentResults.length} / 共 ${documentContentTotal} 个片段`
                        : `${documentContentTotal} 个片段`}
                    </span>
                  </div>
                  <div className="divide-y divide-line">
                    {documentContentResults.map((result) => {
                      const excerpt = getContentSearchExcerpt(result.content, documentSearch);
                      return (
                        <button
                          key={result.chunkId}
                          type="button"
                          onClick={() => void handleOpenDocument(result.documentId, result.chunkIndex)}
                          className="block w-full px-4 py-3.5 text-left transition-colors hover:bg-hover/70"
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <FileTypeIcon title={result.documentTitle} size={20} />
                            <span className="min-w-0 flex-1 truncate text-body-sm font-medium text-ink">
                              {result.documentTitle}
                            </span>
                            <span className="shrink-0 rounded-md bg-subtle px-1.5 py-0.5 text-caption tabular-nums text-muted">
                              片段 #{result.chunkIndex + 1}
                            </span>
                          </span>
                          <span className="mt-2 block line-clamp-3 pl-7 text-label leading-relaxed text-secondary">
                            {highlightSearchText(excerpt, documentSearch)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
          </motion.div>

          {docViewMode === 'list' && !isLoadingDocs && matchingDocumentsCount > DOCUMENTS_PER_PAGE && (
            <nav aria-label="资料分页" className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <span className="text-label tabular-nums text-muted">
                显示 {documentPage * DOCUMENTS_PER_PAGE + 1}–
                {Math.min((documentPage + 1) * DOCUMENTS_PER_PAGE, matchingDocumentsCount)} 项，共{' '}
                {matchingDocumentsCount} 项
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDocumentPage((page) => Math.max(0, page - 1));
                    setExpandedDocId(null);
                  }}
                  disabled={documentPage === 0}
                  aria-label="上一页资料"
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-secondary transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronLeft size={15} />
                </button>
                <span className="min-w-[74px] text-center text-label tabular-nums text-secondary">
                  第 {documentPage + 1} / {documentPageCount} 页
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setDocumentPage((page) => Math.min(documentPageCount - 1, page + 1));
                    setExpandedDocId(null);
                  }}
                  disabled={documentPage >= documentPageCount - 1}
                  aria-label="下一页资料"
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-secondary transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronRight size={15} />
                </button>
              </div>
            </nav>
          )}
        </div>
      </div>

      <Dialog
        visible={duplicateConflict !== null}
        header="发现重复资料"
        width={480}
        closeBtn={false}
        closeOnEscKeydown={false}
        closeOnOverlayClick={false}
        footer={(
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => resolveDuplicateResolution('skip')}
              className="mr-auto rounded-lg px-3 py-2 text-body-sm text-secondary transition-colors hover:bg-hover hover:text-ink"
            >
              跳过
            </button>
            <button
              type="button"
              onClick={() => resolveDuplicateResolution('copy')}
              className="rounded-lg border border-line-strong bg-surface px-3 py-2 text-body-sm font-medium text-ink transition-colors hover:bg-hover"
            >
              保留为副本
            </button>
            <button
              type="button"
              onClick={() => resolveDuplicateResolution('replace')}
              className="rounded-lg bg-accent px-3 py-2 text-body-sm font-medium text-accent-fg transition-opacity hover:opacity-90"
            >
              覆盖更新
            </button>
          </div>
        )}
        onClose={() => resolveDuplicateResolution('skip')}
      >
        <div className="space-y-3 py-1">
          <p className="text-body-sm text-ink">
            {duplicateConflict?.reason === 'same_name' ? '检测到同名资料' : '检测到内容相同的资料'}
          </p>
          <div className="rounded-lg bg-subtle px-3 py-2 text-body-sm font-medium text-ink">
            {duplicateConflict?.documentTitle}
          </div>
          <p className="text-label leading-relaxed text-secondary">
            覆盖更新会替换原件和解析正文，并重新建立切片与已有知识导图。保留为副本会新增一份资料，跳过则不导入当前文件。
          </p>
        </div>
      </Dialog>

      {/* 统一「添加资料」居中弹窗（拖拽 / ⌘V粘贴 / 选择文件与文件夹 / 纯文本 / 网页 + 底部小文件一跳一跳动画） */}
      <UploadDocumentsModal
        visible={uploadModalOpen}
        knowledgeBaseName={activeKb.name}
        activeTab={uploadModalTab}
        onTabChange={setUploadModalTab}
        onClose={() => setUploadModalOpen(false)}
        onPickFiles={() => void handleOpenFilePicker()}
        onPickFolder={handleOpenFolderPicker}
        onDropFiles={(event) => void handleDrop(event)}
        onPasteFiles={(files) =>
          void importFiles(files.map((file) => ({ name: file.name, read: async () => file })))
        }
        pasteTitle={pasteTitle}
        onPasteTitleChange={setPasteTitle}
        pasteContent={pasteContent}
        onPasteContentChange={setPasteContent}
        onSubmitPasteText={() => void handlePasteSubmit()}
        urlInput={urlInput}
        onUrlInputChange={setUrlInput}
        onSubmitUrl={() => void handleUrlSubmit()}
        isBusy={isUploadBusy}
        statusLabel={statusMessage || '文件正在排队进入知识库…'}
        progressPercent={liveIngestionPercent}
        queueItems={uploadQueueItems}
        errors={fileImportErrors}
        completionSummary={uploadCompletion}
        onClearCompletion={() => setUploadCompletion(null)}
      />

      {/* 关闭弹窗后若后台仍在入库，右下角保留一枚迷你跳跃小文件胶囊 */}
      {isUploadBusy && !uploadModalOpen && (
        <MiniHoppingUploadPill
          label={statusMessage || '资料正在后台入库…'}
          progressPercent={liveIngestionPercent}
          onClick={() => setUploadModalOpen(true)}
        />
      )}

      <Dialog
        visible={organizingDocument !== null}
        header="整理资料"
        width={480}
        confirmBtn={{
          content: isSavingOrganization ? '保存中…' : '保存',
          loading: isSavingOrganization,
          onClick: () => void handleSaveOrganization(),
        }}
        cancelBtn="取消"
        onClose={() => {
          if (!isSavingOrganization) setOrganizingDocument(null);
        }}
      >
        <div className="space-y-4 py-1">
          <div className="rounded-lg bg-subtle px-3 py-2 text-label text-secondary">
            {organizingDocument?.title}
          </div>
          <label className="block space-y-1.5">
            <span className="block text-body-sm font-medium text-ink">文件夹路径</span>
            <input
              value={organizationFolder}
              onChange={(event) => setOrganizationFolder(event.target.value)}
              placeholder="例如：研发 / 架构 / 2026"
              className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none focus:border-ink/60"
            />
          </label>
          <label className="block space-y-1.5">
            <span className="block text-body-sm font-medium text-ink">标签</span>
            <input
              value={organizationTags}
              onChange={(event) => setOrganizationTags(event.target.value)}
              placeholder="用逗号分隔，例如：API，架构，待复习"
              className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none focus:border-ink/60"
            />
            <span className="block text-caption text-muted">标签用于后续筛选和跨知识库整理。</span>
          </label>
        </div>
      </Dialog>

      <Dialog
        visible={movingDocument !== null || batchMovingDocumentIds !== null}
        header={batchMovingDocumentIds ? `移动 ${batchMovingDocumentIds.length} 份资料` : '移动资料'}
        width={460}
        confirmBtn={{
          content: isMovingDocument || isBatchMovingDocuments ? '移动中…' : '移动',
          loading: isMovingDocument || isBatchMovingDocuments,
          disabled: !moveTargetKnowledgeBaseId,
          onClick: () => void (batchMovingDocumentIds ? handleBatchMoveDocuments() : handleMoveDocument()),
        }}
        cancelBtn="取消"
        onClose={() => {
          if (!isMovingDocument && !isBatchMovingDocuments) {
            setMovingDocument(null);
            setBatchMovingDocumentIds(null);
          }
        }}
      >
        <div className="space-y-3 py-1">
          <div className="rounded-lg bg-subtle px-3 py-2 text-label text-secondary">
            {batchMovingDocumentIds
              ? `将选中的 ${batchMovingDocumentIds.length} 份资料移动到目标知识库。`
              : movingDocument?.title}
          </div>
          <label className="block space-y-1.5">
            <span className="block text-body-sm font-medium text-ink">目标知识库</span>
            <select
              value={moveTargetKnowledgeBaseId}
              onChange={(event) => setMoveTargetKnowledgeBaseId(event.target.value)}
              className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none focus:border-ink/60"
            >
              <option value="">请选择知识库</option>
              {knowledgeBases.filter((knowledgeBase) => knowledgeBase.id !== activeKb?.id).map((knowledgeBase) => (
                <option key={knowledgeBase.id} value={knowledgeBase.id}>{knowledgeBase.name}</option>
              ))}
            </select>
            <span className="block text-caption text-muted">资料正文、切片、向量和标签会一起移动。Embedding 配置不同时，系统会排队重建目标知识库索引。</span>
          </label>
        </div>
      </Dialog>

      {/* 居中大画布多格式文档预览弹窗（原件预览 / 解析正文与内嵌图 / 切片管理） */}
      <DocumentPreviewModal
        document={activeChunkDoc}
        activeTab={readerTab}
        onTabChange={(nextTab) => {
          setReaderTab(nextTab);
          if (!activeChunkDoc) return;
          if ((nextTab === 'content' || nextTab === 'preview') && readerDocument?.id !== activeChunkDoc.id && !readerLoading) {
            void loadDocumentReader(activeChunkDoc.id);
          }
          if (nextTab === 'chunks' && docChunks[activeChunkDoc.id] === undefined && !docChunksLoading[activeChunkDoc.id]) {
            void loadDocumentChunks(activeChunkDoc.id);
          }
        }}
        onClose={() => {
          setExpandedDocId(null);
          setReaderDocument(null);
          setHighlightedChunkIndex(null);
        }}
        readerContent={readerContent ?? ''}
        readerLoading={readerLoading}
        readerError={readerError}
        onReloadReader={(docId) => void loadDocumentReader(docId)}
        onDownloadDocument={(doc) => void handleDownloadDoc(doc)}
        onRefreshUrlDocument={(doc) => void handleRefreshUrlDocument(doc)}
        isRefreshingUrl={Boolean(activeChunkDoc && refreshingUrlDocumentIds.has(activeChunkDoc.id))}
        canWrite={canWrite}
        chunksPanel={
          activeChunkDoc ? (
            <div className="space-y-3">
              {canWrite && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-caption text-muted">
                    共 {activeDocChunks.length || activeChunkDoc.chunkCount} 段切片，可单独编辑、停用召回或补充问答切片
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsAddingQuestionAnswerChunk(current => !current)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-label font-medium text-secondary transition-colors hover:border-line-strong hover:text-ink"
                  >
                    {isAddingQuestionAnswerChunk ? <X size={13} /> : <Plus size={13} />}
                    {isAddingQuestionAnswerChunk ? '取消添加' : '新增问答切片'}
                  </button>
                </div>
              )}

              {isAddingQuestionAnswerChunk && canWrite && (
                <div className="space-y-2 rounded-xl border border-line bg-surface p-3.5 shadow-xs">
                  <input
                    value={questionAnswerQuestion}
                    onChange={(event) => setQuestionAnswerQuestion(event.target.value)}
                    maxLength={2000}
                    placeholder="问题，例如：如何配置本地存储？"
                    className="h-9 w-full rounded-lg border border-line bg-canvas px-3 text-label text-ink outline-none focus:border-ink/40"
                  />
                  <textarea
                    value={questionAnswerAnswer}
                    onChange={(event) => setQuestionAnswerAnswer(event.target.value)}
                    maxLength={16000}
                    rows={4}
                    placeholder="标准答案"
                    className="w-full resize-y rounded-lg border border-line bg-canvas px-3 py-2 text-label leading-relaxed text-ink outline-none focus:border-ink/40"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={isSavingQuestionAnswerChunk || !questionAnswerQuestion.trim() || !questionAnswerAnswer.trim()}
                      onClick={() => void handleSaveQuestionAnswerChunk(activeChunkDoc.id)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-ink px-3 text-label font-medium text-surface transition-opacity disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isSavingQuestionAnswerChunk && <Loader2 size={12} className="animate-spin" />}
                      添加到召回
                    </button>
                  </div>
                </div>
              )}

              {docChunksLoading[activeChunkDoc.id] ? (
                <div role="status" className="flex items-center justify-center gap-2 py-12 text-body-sm text-muted">
                  <Loader2 size={15} className="animate-spin" />
                  <span>正在读取文档切片…</span>
                </div>
              ) : docChunksErrors[activeChunkDoc.id] ? (
                <div role="alert" className="rounded-xl border border-red-500/20 bg-red-500/[0.05] p-4 text-label text-red-700">
                  <p>{docChunksErrors[activeChunkDoc.id]}</p>
                  <button
                    type="button"
                    onClick={() => void loadDocumentChunks(activeChunkDoc.id)}
                    className="mt-2 rounded-md px-2 py-1 font-medium hover:bg-red-500/10"
                  >
                    重试
                  </button>
                </div>
              ) : activeDocChunks.length === 0 ? (
                <p className="py-12 text-center text-body-sm text-muted">
                  这份资料当前没有可预览的切片。
                </p>
              ) : (
                activeDocChunks.map((chunk) => {
                  const isHighlighted = highlightedChunkIndex === chunk.chunkIndex;
                  return (
                    <div
                      key={chunk.id}
                      className={cn(
                        'rounded-xl border p-4 text-body-sm leading-relaxed text-secondary transition-colors',
                        isHighlighted
                          ? 'border-ink/45 bg-surface shadow-sm ring-1 ring-ink/15'
                          : 'border-line bg-surface',
                        !chunk.enabled && 'opacity-65',
                      )}
                    >
                      <div className="mb-2 flex items-center justify-between text-caption tabular-nums text-muted">
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium text-ink">切片 #{chunk.chunkIndex + 1}</span>
                          {isHighlighted && (
                            <span className="rounded bg-ink/10 px-1.5 py-0.5 text-micro font-medium text-ink">
                              定位片段
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          {!chunk.enabled && <span className="rounded-md bg-subtle px-1.5 py-0.5 text-micro font-medium text-muted">已停用</span>}
                          <span>约 {chunk.tokenEstimate} tokens</span>
                          {canWrite && (
                            <button
                              type="button"
                              aria-label={`编辑切片 #${chunk.chunkIndex + 1}`}
                              onClick={() => {
                                setEditingChunkId(chunk.id);
                                setChunkEditContent(chunk.content);
                              }}
                              className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-micro font-medium text-secondary hover:bg-hover hover:text-ink"
                            >
                              <Pencil size={11} />编辑
                            </button>
                          )}
                          {canWrite && (
                            <button
                              type="button"
                              aria-label={`${chunk.enabled ? '停用' : '启用'}切片 #${chunk.chunkIndex + 1}`}
                              onClick={() => void handleToggleChunkEnabled(activeChunkDoc.id, chunk)}
                              className="inline-flex h-6 items-center rounded-md px-1.5 text-micro font-medium text-secondary hover:bg-hover hover:text-ink"
                            >
                              {chunk.enabled ? '停用' : '启用'}
                            </button>
                          )}
                        </div>
                      </div>
                      {editingChunkId === chunk.id ? (
                        <div className="space-y-2">
                          <textarea
                            value={chunkEditContent}
                            onChange={(event) => setChunkEditContent(event.target.value)}
                            maxLength={20000}
                            rows={Math.max(4, Math.min(12, Math.ceil(chunk.content.length / 90)))}
                            className="w-full resize-y rounded-lg border border-line bg-canvas px-3 py-2 text-label leading-relaxed text-ink outline-none focus:border-ink/40"
                          />
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={isSavingChunkEdit}
                              onClick={() => {
                                setEditingChunkId(null);
                                setChunkEditContent('');
                              }}
                              className="inline-flex h-7 items-center rounded-md px-2 text-micro font-medium text-secondary hover:bg-hover disabled:opacity-50"
                            >取消</button>
                            <button
                              type="button"
                              disabled={isSavingChunkEdit || !chunkEditContent.trim()}
                              onClick={() => void handleSaveChunkEdit(activeChunkDoc.id, chunk.id)}
                              className="inline-flex h-7 items-center gap-1 rounded-md bg-ink px-2.5 text-micro font-medium text-surface disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {isSavingChunkEdit && <Loader2 size={11} className="animate-spin" />}
                              保存并重算
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="whitespace-pre-wrap break-words">{chunk.content}</div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          ) : null
        }
      />

      {/* 右侧浮层抽屉 2：知识库调试与配置（召回测试 + 索引与模型 + RAG 流程图） */}
      <Drawer
        visible={settingsDrawerTab !== null}
        onClose={() => setSettingsDrawerTab(null)}
        size="min(620px, 94vw)"
        footer={false}
        header={
          <div className="flex items-center gap-2">
            <span className="text-body-lg font-semibold text-ink">
              {activeKb.name} · 调试与配置
            </span>
          </div>
        }
      >
        <div className="space-y-5">
          {/* 抽屉内切换：索引与模型 / 召回测试 */}
          <div className="flex items-center gap-1.5 border-b border-line pb-3">
            <button
              type="button"
              onClick={() => setSettingsDrawerTab('config')}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-body-sm transition-colors',
                settingsDrawerTab === 'config'
                  ? 'bg-active font-medium text-ink'
                  : 'text-secondary hover:bg-hover hover:text-ink',
              )}
            >
              <Settings2 size={14} />
              <span>索引与模型配置</span>
            </button>
            <button
              type="button"
              onClick={() => setSettingsDrawerTab('retrieve')}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-body-sm transition-colors',
                settingsDrawerTab === 'retrieve'
                  ? 'bg-active font-medium text-ink'
                  : 'text-secondary hover:bg-hover hover:text-ink',
              )}
            >
              <FlaskConical size={14} />
              <span>召回测试台</span>
            </button>
          </div>

          {/* 抽屉内可视化 RAG 处理链路图 */}
          <IngestionPipelineFlow
            knowledgeBase={activeKb}
            ingestion={{
              active: isPipelineActive,
              label: statusMessage || '就绪',
              progress: liveIngestionPercent,
            }}
            onJumpToConfig={() => setSettingsDrawerTab('config')}
          />

          {/* 召回测试面板 */}
          {settingsDrawerTab === 'retrieve' && (
            <div className="space-y-4">
              <div className="space-y-3 rounded-xl border border-line bg-surface p-4">
                <textarea
                  rows={3}
                  value={hitQuery}
                  onChange={(event) => setHitQuery(event.target.value)}
                  placeholder="输入测试问题，检验当前知识库的向量召回、关键词召回与 Reranker 重排效果…"
                  className="w-full resize-none rounded-lg border border-line-strong bg-canvas p-3 text-body-sm text-ink outline-none focus:border-ink/50"
                />
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3 text-body-sm text-secondary">
                    <div className="w-48">
                      <Select
                        size="small"
                        value={hitMode}
                        onChange={(value) => setHitMode(String(value) as RetrievalMode)}
                        options={[
                          { label: '混合检索（向量 + 关键词）', value: 'hybrid' },
                          { label: '仅向量检索', value: 'vector' },
                          { label: '仅关键词检索 (FTS5)', value: 'keyword' },
                        ]}
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <Switch
                        size="small"
                        value={hitUseReranker}
                        onChange={(checked) => setHitUseReranker(Boolean(checked))}
                      />
                      <span>启用重排</span>
                    </div>
                  </div>
                  <Button
                    theme="primary"
                    size="small"
                    loading={isRetrieving}
                    disabled={!hitQuery.trim()}
                    onClick={() => void handleRunHitTest()}
                  >
                    运行测试
                  </Button>
                </div>
              </div>

              {retrieveResult && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between text-label text-muted">
                    <span>
                      命中 {retrieveResult.chunks.length} 个切片 · {retrieveResult.usedEmbeddingModel} (
                      {retrieveResult.usedEmbeddingDimensions}d)
                    </span>
                    <span className="tabular-nums">耗时 {retrieveResult.timingMs} ms</span>
                  </div>

                  {retrieveResult.chunks.length === 0 ? (
                    <div className="rounded-xl border border-line bg-surface py-8 text-center text-body-sm text-muted">
                      没有命中任何切片
                    </div>
                  ) : (
                    retrieveResult.chunks.map((chunk, idx) => (
                      <div key={chunk.chunkId} className="rounded-xl border border-line bg-surface p-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2 text-body-sm font-medium text-ink">
                            <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded bg-accent text-caption font-semibold text-accent-fg">
                              {idx + 1}
                            </span>
                            <FileTypeIcon title={chunk.documentTitle} size={20} />
                            <span className="truncate">{chunk.documentTitle}</span>
                          </div>
                          <span className="rounded bg-subtle px-2 py-0.5 text-caption font-medium tabular-nums text-ink">
                            {(chunk.finalScore * 100).toFixed(1)}%
                          </span>
                        </div>
                        <p className="mt-2 whitespace-pre-wrap text-body-sm leading-relaxed text-secondary">
                          {chunk.content}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}

          {/* 索引与模型配置面板 */}
          {settingsDrawerTab === 'config' && configDraft && (
            <fieldset disabled={!canWrite} className="space-y-4 disabled:opacity-75">
              <section className="space-y-3 rounded-xl border border-line bg-surface p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-body font-semibold text-ink">Embedding 向量配置</h3>
                    <p className="text-label text-muted">切换独立模型或维度后需重建索引</p>
                  </div>
                  <div className="flex items-center gap-2 text-body-sm text-secondary">
                    <Switch
                      size="small"
                      value={configDraft.useGlobalEmbedding}
                      onChange={(checked) =>
                        setConfigDraft({ ...configDraft, useGlobalEmbedding: Boolean(checked) })
                      }
                    />
                    <span>跟随全局</span>
                  </div>
                </div>

                {!configDraft.useGlobalEmbedding && (
                  <div className="grid gap-2.5 pt-1 sm:grid-cols-2">
                    <input
                      value={configDraft.embedding.baseUrl}
                      onChange={(event) =>
                        setConfigDraft({
                          ...configDraft,
                          embedding: { ...configDraft.embedding, baseUrl: event.target.value },
                        })
                      }
                      placeholder="Base URL"
                      className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none sm:col-span-2"
                    />
                    <input
                      value={configDraft.embedding.model}
                      onChange={(event) =>
                        setConfigDraft({
                          ...configDraft,
                          embedding: { ...configDraft.embedding, model: event.target.value },
                        })
                      }
                      placeholder="模型名，如 bge-m3"
                      className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none"
                    />
                    <input
                      type="number"
                      min={0}
                      max={4096}
                      value={configDraft.embedding.dimensions}
                      onChange={(event) =>
                        setConfigDraft({
                          ...configDraft,
                          embedding: {
                            ...configDraft.embedding,
                            dimensions: Number(event.target.value),
                          },
                        })
                      }
                      placeholder="维度 (0 为默认)"
                      className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-body-sm tabular-nums text-ink outline-none"
                    />
                    <input
                      type="password"
                      value={configDraft.embedding.apiKey}
                      onChange={(event) =>
                        setConfigDraft({
                          ...configDraft,
                          embedding: { ...configDraft.embedding, apiKey: event.target.value },
                        })
                      }
                      placeholder={
                        configDraft.embedding.apiKeyConfigured
                          ? '密钥已保存，留空不变'
                          : 'API Key（可选）'
                      }
                      className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none sm:col-span-2"
                    />
                    {modelEndpointTestFeedback.embedding && (
                      <p role="status" className="rounded-lg bg-subtle px-3 py-2 text-label text-secondary sm:col-span-2">
                        {modelEndpointTestFeedback.embedding}
                      </p>
                    )}
                    <div className="flex justify-end sm:col-span-2">
                      <button
                        type="button"
                        disabled={testingModelEndpoint !== null}
                        onClick={() => void handleTestModelEndpoint('embedding')}
                        className="h-8 rounded-lg border border-line-strong bg-canvas px-3 text-label text-ink hover:bg-hover disabled:opacity-50"
                      >
                        {testingModelEndpoint === 'embedding' ? '检查中…' : '检查 Embedding 连接'}
                      </button>
                    </div>
                  </div>
                )}
              </section>

              <section className="space-y-3 rounded-xl border border-line bg-surface p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-body font-semibold text-ink">Reranker 重排配置</h3>
                    <p className="text-label text-muted">修改后立即生效，无需重建索引</p>
                  </div>
                  <div className="flex items-center gap-2 text-body-sm text-secondary">
                    <Switch
                      size="small"
                      value={configDraft.useGlobalReranker}
                      onChange={(checked) =>
                        setConfigDraft({ ...configDraft, useGlobalReranker: Boolean(checked) })
                      }
                    />
                    <span>跟随全局</span>
                  </div>
                </div>

                {!configDraft.useGlobalReranker && (
                  <div className="grid gap-2.5 pt-1 sm:grid-cols-2">
                    <input
                      value={configDraft.reranker.baseUrl}
                      onChange={(event) =>
                        setConfigDraft({
                          ...configDraft,
                          reranker: { ...configDraft.reranker, baseUrl: event.target.value },
                        })
                      }
                      placeholder="Rerank URL"
                      className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none sm:col-span-2"
                    />
                    <input
                      value={configDraft.reranker.model}
                      onChange={(event) =>
                        setConfigDraft({
                          ...configDraft,
                          reranker: { ...configDraft.reranker, model: event.target.value },
                        })
                      }
                      placeholder="模型名，如 bge-reranker-v2-m3"
                      className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none"
                    />
                    <input
                      type="password"
                      value={configDraft.reranker.apiKey}
                      onChange={(event) =>
                        setConfigDraft({
                          ...configDraft,
                          reranker: { ...configDraft.reranker, apiKey: event.target.value },
                        })
                      }
                      placeholder={
                        configDraft.reranker.apiKeyConfigured
                          ? '密钥已保存，留空不变'
                          : 'API Key（可选）'
                      }
                      className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none"
                    />
                    {modelEndpointTestFeedback.reranker && (
                      <p role="status" className="rounded-lg bg-subtle px-3 py-2 text-label text-secondary sm:col-span-2">
                        {modelEndpointTestFeedback.reranker}
                      </p>
                    )}
                    <div className="flex justify-end sm:col-span-2">
                      <button
                        type="button"
                        disabled={testingModelEndpoint !== null}
                        onClick={() => void handleTestModelEndpoint('reranker')}
                        className="h-8 rounded-lg border border-line-strong bg-canvas px-3 text-label text-ink hover:bg-hover disabled:opacity-50"
                      >
                        {testingModelEndpoint === 'reranker' ? '检查中…' : '检查 Reranker 连接'}
                      </button>
                    </div>
                  </div>
                )}
              </section>

              <section className="space-y-3 rounded-xl border border-line bg-surface p-4">
                <h3 className="text-body font-semibold text-ink">切片与检索参数</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="block text-label text-secondary">切片长度</span>
                    <input
                      type="number"
                      min={128}
                      max={4000}
                      value={configDraft.chunkSize}
                      onChange={(event) =>
                        setConfigDraft({
                          ...configDraft,
                          chunkSize: Number(event.target.value) || 800,
                        })
                      }
                      className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-body-sm tabular-nums text-ink outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-label text-secondary">重叠字数</span>
                    <input
                      type="number"
                      min={0}
                      max={1000}
                      value={configDraft.chunkOverlap}
                      onChange={(event) =>
                        setConfigDraft({
                          ...configDraft,
                          chunkOverlap: Number(event.target.value) || 120,
                        })
                      }
                      className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-body-sm tabular-nums text-ink outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-label text-secondary">Top-K</span>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={configDraft.topK}
                      onChange={(event) =>
                        setConfigDraft({
                          ...configDraft,
                          topK: Number(event.target.value) || 5,
                        })
                      }
                      className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-body-sm tabular-nums text-ink outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-label text-secondary">检索模式</span>
                    <Select
                      value={configDraft.retrievalMode}
                      onChange={(value) =>
                        setConfigDraft({
                          ...configDraft,
                          retrievalMode: String(value) as RetrievalMode,
                        })
                      }
                      options={[
                        { label: '混合检索', value: 'hybrid' },
                        { label: '向量检索', value: 'vector' },
                        { label: '关键词检索', value: 'keyword' },
                      ]}
                    />
                  </label>
                </div>
              </section>

              {canWrite && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    disabled={isReindexing}
                    onClick={() => void handleReindex()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3.5 text-body-sm text-ink transition-colors hover:bg-hover disabled:opacity-50"
                  >
                    <RefreshCw size={13.5} className={isReindexing ? 'animate-spin' : undefined} />
                    <span>保存并重建索引</span>
                  </button>
                  <button
                    type="button"
                    disabled={isSavingConfig}
                    onClick={() => void handleSaveConfig()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-body-sm font-medium text-accent-fg disabled:opacity-50"
                  >
                    {isSavingConfig && <Loader2 size={13} className="animate-spin" />}
                    <span>保存配置</span>
                  </button>
                </div>
              )}
            </fieldset>
          )}
        </div>
      </Drawer>

      <KnowledgeBaseAccessDrawer
        visible={isAccessDrawerOpen}
        knowledgeBase={activeKb}
        canWrite={canWrite}
        canManageWorkspace={canManageWorkspace}
        onClose={() => setIsAccessDrawerOpen(false)}
      />

      {kbFormDialog}
    </motion.div>
  );
}
