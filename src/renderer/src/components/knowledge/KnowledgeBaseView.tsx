import {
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
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent } from 'react';
import { Button, Dialog, Drawer, Dropdown, MessagePlugin, Select, Switch } from 'tdesign-react';
import type { DropdownOption } from 'tdesign-react';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import { FileTypeIcon } from '../icons/FileTypeIcon';
import { KnowledgeBaseIcon } from '../icons/KnowledgeBaseIcon';
import { IngestionPipelineFlow } from './IngestionPipelineFlow';
import {
  classifyDocumentCategory,
  type KnowledgeCategoryFilter,
} from './KnowledgeCompositionBar';
import { KnowledgeGalleryView } from './KnowledgeGalleryView';
import { KnowledgeMindMapView, type MindMapTargetId } from './KnowledgeMindMapView';
import { SUPPORTED_DOCUMENT_EXTENSIONS } from '../../../../shared/document-types';
import type {
  BackgroundTask,
  DocumentChunk,
  DocumentMindMapRecord,
  DocumentMindMapStatusSummary,
  KnowledgeBase,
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
  nextTaskIndex: number;
  succeededCount: number;
  taskErrors: string[];
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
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

function documentTypeLabel(mimeType: string, sourceType?: string): string {
  if (sourceType === 'url') return '网页';
  if (sourceType === 'note') return '笔记';
  if (mimeType.includes('markdown')) return 'Markdown';
  if (mimeType.startsWith('image/')) return '图片';
  if (mimeType.startsWith('audio/')) return '音频';
  if (mimeType.startsWith('video/')) return '视频';
  if (mimeType === 'application/pdf') return 'PDF';
  if (mimeType.includes('wordprocessingml')) return 'Word';
  if (mimeType.includes('csv')) return 'CSV';
  if (mimeType.includes('json')) return 'JSON';
  return '文本';
}

interface KnowledgeBaseViewProps {
  knowledgeBases: KnowledgeBase[];
  canWrite: boolean;
  canManageWorkspace: boolean;
  selectedKbId: string | null;
  initialTab?: KnowledgeBaseTab;
  onSelectKb: (kbId: string | null) => void;
  onRefreshKnowledgeBases: () => Promise<void>;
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
  const [isCreatingKb, setIsCreatingKb] = useState(false);
  const [isSubmittingKb, setIsSubmittingKb] = useState(false);
  const [createKbError, setCreateKbError] = useState<string | null>(null);
  const [newKbName, setNewKbName] = useState('');
  const [newKbDesc, setNewKbDesc] = useState('');

  // 右侧「知识库设置与召回测试」抽屉
  const [settingsDrawerTab, setSettingsDrawerTab] = useState<'retrieve' | 'config' | null>(null);

  // 文档管理态
  const [documents, setDocuments] = useState<KnowledgeDocument[]>([]);
  const [matchingDocumentsCount, setMatchingDocumentsCount] = useState(0);
  const [documentsTotalCount, setDocumentsTotalCount] = useState(0);
  const [documentsLoadError, setDocumentsLoadError] = useState<string | null>(null);
  const [documentLoadAttempt, setDocumentLoadAttempt] = useState(0);
  const [documentSearch, setDocumentSearch] = useState('');
  const [documentPage, setDocumentPage] = useState(0);
  const [isLoadingDocs, setIsLoadingDocs] = useState(false);
  const [ingestModalMode, setIngestModalMode] = useState<'text' | 'url' | null>(null);
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteContent, setPasteContent] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [isIngesting, setIsIngesting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isStatusProgress, setIsStatusProgress] = useState(false);
  const [pendingFileBatch, setPendingFileBatch] = useState<FileImportBatch | null>(null);
  const [fileImportErrors, setFileImportErrors] = useState<string[]>([]);
  const [expandedDocId, setExpandedDocId] = useState<string | null>(null);
  const [highlightedChunkIndex, setHighlightedChunkIndex] = useState<number | null>(null);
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
  const fileInputRef = useRef<HTMLInputElement>(null);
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
      setIngestModalMode(null);
    }
  }, [canWrite]);

  useEffect(() => {
    if (!activeKb) {
      setDocuments([]);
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

    let cancelled = false;
    setIsLoadingDocs(true);
    setDocumentsLoadError(null);
    const timer = window.setTimeout(() => {
      void api
        .listDocuments(activeKb.id, {
          offset: documentPage * DOCUMENTS_PER_PAGE,
          limit: DOCUMENTS_PER_PAGE,
          query: documentSearch.trim(),
        })
        .then((page) => {
          if (cancelled) return;
          setDocuments(page.items);
          setMatchingDocumentsCount(page.total);
          setDocumentsTotalCount(page.totalCount);
        })
        .catch((error: unknown) => {
          if (cancelled) return;
          setDocuments([]);
          setDocumentsLoadError(error instanceof Error ? error.message : '读取资料列表失败');
        })
        .finally(() => {
          if (!cancelled) setIsLoadingDocs(false);
        });
    }, documentSearch ? 220 : 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeKb?.id, documentLoadAttempt, documentPage, documentSearch]);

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
      void MessagePlugin.error({ content: msg, duration: 5000, closeBtn: true });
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
      const created = await api.createKnowledgeBase({
        name: newKbName.trim(),
        description: newKbDesc.trim() || '用于沉淀资料切片与向量检索',
      });
      await onRefreshKnowledgeBases();
      onSelectKb(created.id);
      setNewKbName('');
      setNewKbDesc('');
      setIsCreatingKb(false);
      showToast(`已创建知识库「${created.name}」`, 'success');
    } catch (error) {
      const msg = error instanceof Error ? error.message : '创建知识库失败，请稍后重试';
      setCreateKbError(msg);
      showToast(msg, 'error');
    } finally {
      setIsSubmittingKb(false);
    }
  };

  const handleDeleteKb = async (kb: KnowledgeBase) => {
    if (
      !canManageWorkspace ||
      !window.confirm(`删除知识库「${kb.name}」及其资料后无法恢复，确定继续吗？`)
    ) {
      return;
    }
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
    const page = await api.listDocuments(kbId, {
      offset: documentPage * DOCUMENTS_PER_PAGE,
      limit: DOCUMENTS_PER_PAGE,
      query: documentSearch.trim(),
    });
    if (activeKbIdRef.current === kbId) {
      setDocuments(page.items);
      setMatchingDocumentsCount(page.total);
      setDocumentsTotalCount(page.totalCount);
      void api
        .listKnowledgeBaseGallery(kbId, { offset: 0, limit: GALLERY_PAGE_SIZE })
        .then((galleryPage) => {
          if (activeKbIdRef.current !== kbId) return;
          setGalleryImages(galleryPage.items);
          setGalleryTotal(galleryPage.total);
          setGalleryHasMore(galleryPage.hasMore);
          setGalleryDocImageCounts(galleryPage.documentImageCounts);
        })
        .catch(() => {});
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

  const importFiles = async (files: Array<{ name: string; read: () => Promise<File> }>) => {
    if (!canWrite || files.length === 0 || !activeKb || pendingFileBatch) return;
    setIsIngesting(true);
    setFileImportErrors([]);
    const tasks: FileImportBatch['tasks'] = [];
    const uploadErrors: string[] = [];
    try {
      for (let index = 0; index < files.length; index += 1) {
        const selectedFile = files[index]!;
        updateProgressStatus(`正在上传 ${index + 1}/${files.length}：${selectedFile.name}`);
        try {
          const file = await selectedFile.read();
          const task = await api.uploadDocument(activeKb.id, file);
          tasks.push({ id: task.id, fileName: selectedFile.name });
        } catch (error) {
          uploadErrors.push(
            `${selectedFile.name}：${error instanceof Error ? error.message : '文件读取或上传失败'}`,
          );
        }
      }
      setFileImportErrors(uploadErrors);
      setIngestModalMode(null);
      if (tasks.length > 0) {
        setPendingFileBatch({
          id: window.crypto.randomUUID(),
          knowledgeBaseId: activeKb.id,
          tasks,
          uploadErrors,
          nextTaskIndex: 0,
          succeededCount: 0,
          taskErrors: [],
        });
        showToast(
          `已提交 ${tasks.length} 份资料，后台会继续处理${uploadErrors.length > 0 ? `，另有 ${uploadErrors.length} 份上传失败` : ''}`,
        );
      } else {
        showToast(uploadErrors[0] ?? '没有文件成功上传');
      }
    } catch (error) {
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
      showToast(`批次处理完成：成功 ${batch.succeededCount} 份，失败 ${failedCount} 份${refreshMessage}`);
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

  const handlePasteSubmit = async () => {
    if (!canWrite || !activeKb || !pasteTitle.trim() || !pasteContent.trim()) return;
    setIsIngesting(true);
    try {
      const task = await api.ingestDocument(activeKb.id, {
        title: pasteTitle.trim(),
        content: pasteContent,
        sourceType: 'text',
        mimeType: 'text/markdown',
      });
      await api.waitForTask(task.id, (current) =>
        updateProgressStatus(current.message ?? '正在处理文本'),
      );
      await refreshDocuments(activeKb.id);
      setPasteTitle('');
      setPasteContent('');
      setIngestModalMode(null);
      showToast('文本已切片并完成向量索引');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '文本入库失败');
    } finally {
      setIsIngesting(false);
    }
  };

  const handleUrlSubmit = async () => {
    if (!canWrite || !activeKb || !urlInput.trim()) return;
    setIsIngesting(true);
    try {
      const task = await api.ingestDocument(activeKb.id, {
        title: '',
        url: urlInput.trim(),
        sourceType: 'url',
        mimeType: 'text/html',
      });
      await api.waitForTask(task.id, (current) =>
        updateProgressStatus(current.message ?? '正在抓取网页'),
      );
      await refreshDocuments(activeKb.id);
      setUrlInput('');
      setIngestModalMode(null);
      showToast('网页内容已抓取并完成向量索引');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '网页抓取失败');
    } finally {
      setIsIngesting(false);
    }
  };

  const handleDeleteDoc = async (docId: string) => {
    if (!canWrite || !activeKb || !window.confirm('删除这份资料及其切片后无法恢复，确定继续吗？')) {
      return;
    }
    try {
      await api.deleteDocument(docId);
      if (expandedDocId === docId) setExpandedDocId(null);
      await refreshDocuments(activeKb.id);
      showToast('文档及其切片已删除');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '删除文档失败');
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

  const handleToggleChunks = async (docId: string, highlightIndex?: number) => {
    if (expandedDocId === docId && highlightIndex === undefined) {
      setExpandedDocId(null);
      setHighlightedChunkIndex(null);
      return;
    }
    setExpandedDocId(docId);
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
    const droppedFiles = Array.from(event.dataTransfer?.files ?? []);
    if (droppedFiles.length === 0) return;
    void importFiles(droppedFiles.map((file) => ({ name: file.name, read: async () => file })));
  };

  const filteredHubKbs = useMemo(() => {
    const q = hubSearch.trim().toLowerCase();
    if (!q) return knowledgeBases;
    return knowledgeBases.filter(
      (kb) => kb.name.toLowerCase().includes(q) || kb.description.toLowerCase().includes(q),
    );
  }, [knowledgeBases, hubSearch]);

  const activeChunkDoc = expandedDocId
    ? documents.find((doc) => doc.id === expandedDocId) ?? null
    : null;
  const activeDocChunks = activeChunkDoc ? (docChunks[activeChunkDoc.id] ?? []) : [];

  const visibleDocuments = useMemo(
    () =>
      categoryFilter === 'all'
        ? documents
        : documents.filter((doc) => classifyDocumentCategory(doc) === categoryFilter),
    [documents, categoryFilter],
  );

  const extractedImageCountByDoc = useMemo(() => {
    const map = new Map<string, number>();
    for (const [docId, count] of Object.entries(galleryDocImageCounts)) {
      if (count > 0) map.set(docId, count);
    }
    return map;
  }, [galleryDocImageCounts]);

  const isPipelineActive = isIngesting || isReindexing || pendingFileBatch !== null;

  const addDataDropdownOptions: DropdownOption[] = [
    {
      content: (
        <div className="flex items-center gap-2 py-0.5 text-[13px] text-ink">
          <Upload size={14} className="text-secondary" />
          <span>上传本地文件</span>
        </div>
      ),
      value: 'file',
    },
    {
      content: (
        <div className="flex items-center gap-2 py-0.5 text-[13px] text-ink">
          <FileText size={14} className="text-secondary" />
          <span>粘贴文本 / Markdown</span>
        </div>
      ),
      value: 'text',
    },
    {
      content: (
        <div className="flex items-center gap-2 py-0.5 text-[13px] text-ink">
          <Globe size={14} className="text-secondary" />
          <span>抓取网页 URL</span>
        </div>
      ),
      value: 'url',
    },
  ];

  const handleAddDataDropdown = (data: DropdownOption) => {
    const val = String(data.value ?? '');
    if (val === 'file') void handleOpenFilePicker();
    else if (val === 'text') setIngestModalMode('text');
    else if (val === 'url') setIngestModalMode('url');
  };

  const kbSwitchOptions: DropdownOption[] = knowledgeBases.map((kb) => ({
    content: (
      <div className="flex items-center justify-between gap-3 py-0.5">
        <span className="max-w-[180px] truncate text-[13px]">{kb.name}</span>
        <span className="text-[11.5px] tabular-nums text-muted">{kb.documentCount} 篇</span>
      </div>
    ),
    value: kb.id,
    active: kb.id === activeKb?.id,
  }));

  // =========================================================================
  // 第 1 级：知识库广场（宽敞卡片网格，无第二侧边栏）
  // =========================================================================
  if (!activeKb) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <div className="w-full space-y-5">
          {/* 单行清爽顶栏 */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <h1 className="text-[18px] font-semibold text-ink">全部知识库</h1>
              <span className="rounded-full bg-subtle px-2.5 py-0.5 text-[12px] tabular-nums text-secondary">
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
                    className="h-9 w-full rounded-lg border border-line bg-surface pl-9 pr-3 text-[13px] text-ink outline-none transition-colors focus:border-line-strong"
                  />
                </label>
              )}
              <button
                type="button"
                onClick={() => void handleRefreshHub()}
                disabled={isRefreshingHub}
                title="刷新知识库列表与资料统计"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-[13px] text-secondary transition-colors hover:border-line-strong hover:bg-hover hover:text-ink disabled:opacity-60"
              >
                <RefreshCw size={14} className={cn(isRefreshingHub && 'animate-spin')} />
                <span>刷新</span>
              </button>
              {canWrite && (
                <button
                  type="button"
                  onClick={() => setIsCreatingKb(true)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-[13px] font-medium text-accent-fg transition-opacity hover:opacity-90"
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
              <div className="mb-4 flex items-center gap-2">
                <FileTypeIcon kind="pdf" size={34} />
                <FileTypeIcon kind="docx" size={34} />
                <FileTypeIcon kind="markdown" size={34} />
                <FileTypeIcon kind="image" size={34} />
              </div>
              <h2 className="text-[16px] font-semibold text-ink">创建你的第一个知识库</h2>
              {canWrite && (
                <button
                  type="button"
                  onClick={() => setIsCreatingKb(true)}
                  className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-[13px] font-medium text-accent-fg transition-opacity hover:opacity-90"
                >
                  <Plus size={15} />
                  <span>新建知识库</span>
                </button>
              )}
            </div>
          ) : filteredHubKbs.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line-strong bg-surface px-6 py-14 text-center">
              <p className="text-[13.5px] font-medium text-ink">没有匹配的知识库</p>
              <button
                type="button"
                onClick={() => setHubSearch('')}
                className="mt-2 rounded-md px-2.5 py-1 text-[12.5px] text-secondary hover:bg-hover hover:text-ink"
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
                  className="group relative flex cursor-pointer flex-col justify-between rounded-2xl border border-line bg-surface p-5 transition-all hover:-translate-y-0.5 hover:border-line-strong hover:shadow-[0_12px_30px_-16px_rgba(0,0,0,0.14)]"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <KnowledgeBaseIcon name={kb.name} id={kb.id} size="lg" />
                        <div className="min-w-0">
                          <h2 className="truncate text-[15px] font-semibold text-ink">
                            {kb.name}
                          </h2>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-muted">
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

                    {kb.description && (
                      <p className="mt-3 line-clamp-2 text-[13px] leading-5 text-muted">
                        {kb.description}
                      </p>
                    )}
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-line/80 pt-3.5">
                    <div className="text-[12px] tabular-nums text-secondary">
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
                          className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-canvas px-2.5 text-[12px] text-secondary transition-colors hover:border-line-strong hover:text-ink"
                        >
                          <MessageSquare size={12.5} />
                          <span>问问</span>
                        </button>
                      )}
                      <span className="inline-flex h-7 items-center gap-0.5 rounded-lg px-2 text-[12px] font-medium text-secondary transition-colors group-hover:text-ink">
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

        {/* 新建知识库弹窗 */}
        <Dialog
          visible={isCreatingKb}
          header="新建知识库"
          width={460}
          confirmBtn={{
            content: isSubmittingKb ? '创建中…' : '创建知识库',
            loading: isSubmittingKb,
            disabled: isSubmittingKb || !newKbName.trim(),
            onClick: () => void handleCreateKb(),
          }}
          cancelBtn="取消"
          onClose={() => {
            if (!isSubmittingKb) {
              setCreateKbError(null);
              setIsCreatingKb(false);
            }
          }}
        >
          <div className="space-y-4 py-1">
            {createKbError && (
              <div
                role="alert"
                className="rounded-lg border border-red-500/25 bg-red-500/[0.06] px-3 py-2 text-[12.5px] text-red-700 dark:text-red-300"
              >
                {createKbError}
              </div>
            )}
            <label className="block space-y-1.5">
              <span className="block text-[13px] font-medium text-ink">知识库名称</span>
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
                className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-[13px] text-ink outline-none focus:border-ink/60"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="block text-[13px] font-medium text-ink">简介（可选）</span>
              <textarea
                rows={3}
                value={newKbDesc}
                onChange={(event) => setNewKbDesc(event.target.value)}
                placeholder="说明这个知识库用来沉淀哪些内容…"
                className="w-full rounded-lg border border-line-strong bg-canvas p-3 text-[13px] leading-relaxed text-ink outline-none focus:border-ink/60"
              />
            </label>
          </div>
        </Dialog>
      </div>
    );
  }

  // =========================================================================
  // 第 2 级：单知识库详情（整块宽敞大画布，顶部仅 1 组紧凑导航，运维收进右侧抽屉）
  // =========================================================================
  return (
    <div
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

      {/* 整区拖拽上传提示浮层 */}
      {isDraggingFiles && (
        <div className="pointer-events-none absolute inset-4 z-30 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-ink/35 bg-canvas/92 backdrop-blur-sm">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-subtle text-ink">
            <Upload size={22} />
          </div>
          <p className="mt-3 text-[15px] font-semibold text-ink">
            松开上传到「{activeKb.name}」
          </p>
        </div>
      )}

      {/* 极简紧凑顶栏（面包屑 + 核心动作 + 视图切换） */}
      <div className="shrink-0 border-b border-line px-6 py-3">
        <div className="flex w-full flex-col gap-3">
          {/* 行 1：← 知识库 / 当前库名 ▾   |   [+ 添加资料 ▾] [问问] [⚙] */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={() => onSelectKb(null)}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2 text-[13px] text-secondary transition-colors hover:bg-hover hover:text-ink"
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
                  <KnowledgeBaseIcon name={activeKb.name} id={activeKb.id} size="sm" />
                  <span className="max-w-[240px] truncate text-[15px] font-semibold text-ink">
                    {activeKb.name}
                  </span>
                  <ChevronDown size={14} className="shrink-0 text-muted" />
                </button>
              </Dropdown>

              <span className="hidden text-[12px] tabular-nums text-muted sm:inline">
                {activeKb.documentCount} 篇 · {activeKb.chunkCount} 切片
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {statusMessage && (
                <span
                  role="status"
                  aria-live="polite"
                  className="hidden items-center gap-1.5 rounded-lg border border-line bg-subtle px-2.5 py-1 text-[12px] text-ink md:inline-flex"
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
                <Dropdown
                  options={addDataDropdownOptions}
                  onClick={handleAddDataDropdown}
                  trigger="click"
                  minColumnWidth={240}
                  placement="bottom-right"
                >
                  <button
                    type="button"
                    disabled={isIngesting || pendingFileBatch !== null}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-[12.5px] font-medium text-accent-fg transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    {isIngesting || pendingFileBatch ? (
                      <Loader2 size={13.5} className="animate-spin" />
                    ) : (
                      <Plus size={14} />
                    )}
                    <span>{isIngesting || pendingFileBatch ? '处理中' : '添加资料'}</span>
                    <ChevronDown size={13} className="opacity-80" />
                  </button>
                </Dropdown>
              )}

              {canWrite && (
                <button
                  type="button"
                  onClick={() => onChatWithKnowledgeBase(activeKb.id)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-ink transition-colors hover:bg-hover"
                >
                  <MessageSquare size={13.5} />
                  <span>问问</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleRefreshActiveKb()}
                disabled={isRefreshingActiveKb}
                title="刷新资料列表、画廊与统计"
                aria-label="刷新当前知识库"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-secondary transition-colors hover:border-line-strong hover:bg-hover hover:text-ink disabled:opacity-60"
              >
                <RefreshCw size={14} className={cn(isRefreshingActiveKb && 'animate-spin')} />
              </button>

              <button
                type="button"
                onClick={() => setSettingsDrawerTab('config')}
                title="知识库索引配置与召回测试"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[12.5px] text-secondary transition-colors hover:border-line-strong hover:text-ink"
              >
                <Settings2 size={14} />
                <span className="hidden sm:inline">调试与配置</span>
              </button>
            </div>
          </div>

          {/* 行 2：三视图 Tab（全部资料 / 图片画廊 / 知识导图） + 轻量搜索 */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1">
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
                      'inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[13px] transition-colors',
                      active
                        ? 'bg-active font-medium text-ink'
                        : 'text-secondary hover:bg-hover hover:text-ink',
                    )}
                  >
                    {showSpin ? (
                      <Loader2 size={13.5} className="animate-spin text-ink" />
                    ) : (
                      <Icon size={14} strokeWidth={1.85} />
                    )}
                    <span>{label}</span>
                    {count !== undefined && count > 0 && (
                      <span className="rounded-full bg-subtle px-1.5 py-0.2 text-[11px] tabular-nums text-muted">
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}

              {/* 仅在「全部资料」视图且有文档时展示轻量分类筛选 */}
              {docViewMode === 'list' && documents.length > 0 && (
                <div className="ml-2 hidden items-center gap-1 border-l border-line pl-3 md:flex">
                  {(
                    [
                      { id: 'all', label: '全部' },
                      { id: 'document', label: '文档' },
                      { id: 'image', label: '图片' },
                      { id: 'media', label: '音视频' },
                      { id: 'web_note', label: '网页/笔记' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setCategoryFilter(item.id)}
                      className={cn(
                        'rounded-md px-2 py-0.5 text-[12px] transition-colors',
                        categoryFilter === item.id
                          ? 'bg-subtle font-medium text-ink'
                          : 'text-muted hover:text-ink',
                      )}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {docViewMode === 'list' && (
              <label className="relative w-full sm:w-56">
                <Search size={13.5} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
                <input
                  type="search"
                  value={documentSearch}
                  onChange={(event) => {
                    setDocumentSearch(event.target.value);
                    setDocumentPage(0);
                    setExpandedDocId(null);
                  }}
                  placeholder="搜索资料标题…"
                  aria-label="按资料标题搜索"
                  className="h-8 w-full rounded-lg border border-line bg-surface pl-8 pr-2.5 text-[12.5px] text-ink outline-none transition-colors focus:border-line-strong"
                />
              </label>
            )}
          </div>
        </div>
      </div>

      {/* 整块宽敞画布内容区 */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <div className="w-full space-y-4">
          {/* 仅在实际入库/重建索引时自动浮现实时流程图，平时完全隐身不占空间 */}
          {isPipelineActive && (
            <IngestionPipelineFlow
              knowledgeBase={activeKb}
              ingestion={{
                active: true,
                label: statusMessage || (isReindexing ? '正在重建向量索引…' : '正在处理上传资料…'),
                progress: liveIngestionPercent,
              }}
              onJumpToConfig={() => setSettingsDrawerTab('config')}
            />
          )}

          {fileImportErrors.length > 0 && (
            <div role="alert" className="rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-4 py-3 text-[12px] leading-5 text-amber-800 dark:text-amber-200">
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
            <div className="flex items-center gap-2 py-16 text-[13px] text-muted">
              <Loader2 size={15} className="animate-spin" />
              <span>正在加载资料…</span>
            </div>
          ) : documentsLoadError ? (
            <div role="alert" className="rounded-xl border border-red-500/20 bg-red-500/[0.05] px-5 py-8 text-center">
              <p className="text-[13px] font-medium text-red-700">资料列表读取失败</p>
              <p className="mt-1 break-words text-[12px] leading-5 text-red-700/80">
                {documentsLoadError}
              </p>
              <button
                type="button"
                onClick={() => setDocumentLoadAttempt((attempt) => attempt + 1)}
                className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-lg border border-red-500/20 bg-surface px-3 text-[12px] font-medium text-red-700 transition-colors hover:bg-red-500/[0.05]"
              >
                <RefreshCw size={13} />
                重新读取
              </button>
            </div>
          ) : documentsTotalCount === 0 && !documentSearch.trim() ? (
            <div className="flex min-h-[320px] flex-col items-center justify-center rounded-2xl border border-dashed border-line-strong bg-surface/50 px-6 py-12 text-center">
              <div className="mb-4 flex items-center gap-2">
                <FileTypeIcon kind="pdf" size={34} />
                <FileTypeIcon kind="docx" size={34} />
                <FileTypeIcon kind="markdown" size={34} />
                <FileTypeIcon kind="image" size={34} />
              </div>
              <p className="text-[15.5px] font-semibold text-ink">
                拖拽文件到这里，或点击添加第一份资料
              </p>
              {canWrite && (
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleOpenFilePicker()}
                    disabled={isIngesting || pendingFileBatch !== null}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-[13px] font-medium text-accent-fg transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    {isIngesting || pendingFileBatch ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <Upload size={14} />
                    )}
                    <span>上传文件</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIngestModalMode('url')}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3.5 text-[13px] text-ink hover:bg-hover"
                  >
                    <Globe size={14} />
                    <span>抓取网页</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIngestModalMode('text')}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3.5 text-[13px] text-ink hover:bg-hover"
                  >
                    <FileText size={14} />
                    <span>粘贴文本</span>
                  </button>
                </div>
              )}
            </div>
          ) : matchingDocumentsCount === 0 ? (
            <div className="rounded-xl border border-dashed border-line-strong bg-surface px-6 py-12 text-center">
              <p className="text-[13px] font-medium text-ink">没有找到匹配的资料</p>
              <button
                type="button"
                onClick={() => setDocumentSearch('')}
                className="mt-2 rounded-md px-2.5 py-1 text-[12px] text-secondary transition-colors hover:bg-hover hover:text-ink"
              >
                清除搜索
              </button>
            </div>
          ) : visibleDocuments.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line-strong bg-surface px-6 py-12 text-center">
              <p className="text-[13px] font-medium text-ink">当前分类下暂无资料</p>
              <button
                type="button"
                onClick={() => setCategoryFilter('all')}
                className="mt-2 rounded-md px-2.5 py-1 text-[12px] text-secondary transition-colors hover:bg-hover hover:text-ink"
              >
                查看全部资料
              </button>
            </div>
          ) : (
            <div className="overflow-hidden rounded-xl border border-line bg-surface">
              <div className="divide-y divide-line">
                {visibleDocuments.map((doc) => {
                  const isSelected = expandedDocId === doc.id;
                  const extractedCount = extractedImageCountByDoc.get(doc.id) ?? 0;
                  return (
                    <div
                      key={doc.id}
                      className={cn(
                        'group flex items-center justify-between gap-3 px-4 py-3 transition-colors',
                        isSelected ? 'bg-active/65' : 'hover:bg-hover/70',
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => void handleToggleChunks(doc.id)}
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
                            <span className="truncate text-[13.5px] font-medium text-ink">
                              {doc.title}
                            </span>
                            {extractedCount > 0 && (
                              <span
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setDocViewMode('gallery');
                                }}
                                title="点击前往图片画廊查看提取出的插图"
                                className="inline-flex shrink-0 items-center gap-1 rounded-md bg-subtle px-1.5 py-0.5 text-[11px] font-medium text-secondary hover:bg-active hover:text-ink"
                              >
                                <ImageIcon size={11} />
                                <span>含 {extractedCount} 张图</span>
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted">
                            <span>{documentTypeLabel(doc.mimeType, doc.sourceType)}</span>
                            <span>·</span>
                            <span className="tabular-nums">{formatFileSize(doc.sizeBytes)}</span>
                            <span>·</span>
                            <span className="tabular-nums">{doc.chunkCount} 个切片</span>
                            {doc.errorMessage && (
                              <span className="truncate text-red-500">· {doc.errorMessage}</span>
                            )}
                          </div>
                        </div>
                      </button>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <span
                          className={cn(
                            'rounded-md px-2 py-0.5 text-[11px] font-medium',
                            doc.status === 'ready'
                              ? 'bg-subtle text-secondary'
                              : doc.status === 'error'
                                ? 'bg-red-500/10 text-red-600 dark:text-red-400'
                                : 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
                          )}
                        >
                          {doc.status === 'ready' ? '已索引' : doc.status === 'error' ? '解析失败' : '处理中'}
                        </span>

                        <button
                          type="button"
                          onClick={() => handleOpenDocumentMindMap(doc.id)}
                          disabled={doc.status !== 'ready'}
                          title="查看或生成这篇文档的深度知识导图"
                          className="hidden h-7 items-center gap-1 rounded-md px-2 text-[12px] text-muted transition-colors hover:bg-surface hover:text-ink disabled:cursor-not-allowed disabled:opacity-35 sm:inline-flex"
                        >
                          <GitFork size={13} />
                          <span>导图</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleToggleChunks(doc.id)}
                          title="查看切片"
                          className="hidden h-7 items-center gap-1 rounded-md px-2 text-[12px] text-muted transition-colors hover:bg-surface hover:text-ink sm:inline-flex"
                        >
                          <Layers size={13} />
                          <span>切片</span>
                        </button>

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
          )}

          {docViewMode === 'list' && !isLoadingDocs && matchingDocumentsCount > DOCUMENTS_PER_PAGE && (
            <nav aria-label="资料分页" className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <span className="text-[12px] tabular-nums text-muted">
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
                <span className="min-w-[74px] text-center text-[12px] tabular-nums text-secondary">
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

      {/* 粘贴文本 / 抓取网页 弹窗（不再把主界面撑出大块表单） */}
      <Dialog
        visible={ingestModalMode === 'text'}
        header="粘贴文本或 Markdown 入库"
        width={560}
        confirmBtn={{
          content: '切片并入库',
          loading: isIngesting,
          disabled: !pasteTitle.trim() || !pasteContent.trim(),
          onClick: () => void handlePasteSubmit(),
        }}
        cancelBtn="取消"
        onClose={() => setIngestModalMode(null)}
      >
        <div className="space-y-3 py-1">
          <input
            autoFocus
            value={pasteTitle}
            onChange={(event) => setPasteTitle(event.target.value)}
            placeholder="文档标题，例如：Knowria 私有化部署指南"
            className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-[13px] text-ink outline-none focus:border-ink/60"
          />
          <textarea
            rows={8}
            value={pasteContent}
            onChange={(event) => setPasteContent(event.target.value)}
            placeholder="粘贴正文内容，提交后会自动按当前知识库策略切片并向量化入库…"
            className="w-full rounded-lg border border-line-strong bg-canvas p-3 text-[13px] leading-relaxed text-ink outline-none focus:border-ink/60"
          />
        </div>
      </Dialog>

      <Dialog
        visible={ingestModalMode === 'url'}
        header="抓取网页正文并入库"
        width={520}
        confirmBtn={{
          content: '抓取入库',
          loading: isIngesting,
          disabled: !urlInput.trim(),
          onClick: () => void handleUrlSubmit(),
        }}
        cancelBtn="取消"
        onClose={() => setIngestModalMode(null)}
      >
        <div className="py-1">
          <input
            autoFocus
            value={urlInput}
            onChange={(event) => setUrlInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && urlInput.trim()) void handleUrlSubmit();
            }}
            placeholder="https://example.com/article"
            className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-[13px] text-ink outline-none focus:border-ink/60"
          />
        </div>
      </Dialog>

      {/* 右侧浮层抽屉 1：文档切片预览（不挤压主画布） */}
      <Drawer
        visible={Boolean(activeChunkDoc)}
        onClose={() => setExpandedDocId(null)}
        size="min(460px, 92vw)"
        footer={false}
        header={
          activeChunkDoc ? (
            <div className="flex min-w-0 items-center gap-2.5 pr-4">
              <FileTypeIcon
                mimeType={activeChunkDoc.mimeType}
                sourceType={activeChunkDoc.sourceType}
                title={activeChunkDoc.title}
                size={26}
              />
              <div className="min-w-0">
                <div className="truncate text-[14px] font-semibold text-ink">
                  {activeChunkDoc.title}
                </div>
                <div className="text-[11.5px] font-normal text-muted">
                  {activeDocChunks.length || activeChunkDoc.chunkCount} 段切片
                  {activeChunkDoc.embeddingModel ? ` · ${activeChunkDoc.embeddingModel}` : ''}
                  {activeChunkDoc.embeddingDimensions ? ` (${activeChunkDoc.embeddingDimensions}d)` : ''}
                </div>
              </div>
            </div>
          ) : null
        }
      >
        {activeChunkDoc && (
          <div className="space-y-2.5">
            {docChunksLoading[activeChunkDoc.id] ? (
              <div role="status" className="flex items-center gap-2 py-8 text-[12.5px] text-muted">
                <Loader2 size={14} className="animate-spin" />
                <span>正在读取文档切片…</span>
              </div>
            ) : docChunksErrors[activeChunkDoc.id] ? (
              <div role="alert" className="rounded-lg border border-red-500/20 bg-red-500/[0.05] p-3 text-[12px] text-red-700">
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
              <p className="py-8 text-center text-[12.5px] text-muted">
                这份资料当前没有可预览的切片。
              </p>
            ) : (
              activeDocChunks.map((chunk) => {
                const isHighlighted = highlightedChunkIndex === chunk.chunkIndex;
                return (
                  <div
                    key={chunk.id}
                    className={cn(
                      'rounded-xl border p-3.5 text-[12.5px] leading-relaxed text-secondary transition-colors',
                      isHighlighted
                        ? 'border-ink/45 bg-subtle/80 shadow-xs'
                        : 'border-line bg-surface',
                    )}
                  >
                    <div className="mb-1.5 flex items-center justify-between text-[11px] tabular-nums text-muted">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium text-ink">切片 #{chunk.chunkIndex + 1}</span>
                        {isHighlighted && (
                          <span className="rounded bg-ink/10 px-1.5 py-0.5 text-[10.5px] font-medium text-ink">
                            导图定位
                          </span>
                        )}
                      </div>
                      <span>约 {chunk.tokenEstimate} tokens</span>
                    </div>
                    <div className="whitespace-pre-wrap break-words">{chunk.content}</div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </Drawer>

      {/* 右侧浮层抽屉 2：知识库调试与配置（召回测试 + 索引与模型 + RAG 流程图） */}
      <Drawer
        visible={settingsDrawerTab !== null}
        onClose={() => setSettingsDrawerTab(null)}
        size="min(620px, 94vw)"
        footer={false}
        header={
          <div className="flex items-center gap-2">
            <span className="text-[15px] font-semibold text-ink">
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
                'inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[13px] transition-colors',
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
                'inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[13px] transition-colors',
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
                  className="w-full resize-none rounded-lg border border-line-strong bg-canvas p-3 text-[13px] text-ink outline-none focus:border-ink/50"
                />
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3 text-[12.5px] text-secondary">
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
                  <div className="flex flex-wrap items-center justify-between text-[12px] text-muted">
                    <span>
                      命中 {retrieveResult.chunks.length} 个切片 · {retrieveResult.usedEmbeddingModel} (
                      {retrieveResult.usedEmbeddingDimensions}d)
                    </span>
                    <span className="tabular-nums">耗时 {retrieveResult.timingMs} ms</span>
                  </div>

                  {retrieveResult.chunks.length === 0 ? (
                    <div className="rounded-xl border border-line bg-surface py-8 text-center text-[13px] text-muted">
                      没有命中任何切片
                    </div>
                  ) : (
                    retrieveResult.chunks.map((chunk, idx) => (
                      <div key={chunk.chunkId} className="rounded-xl border border-line bg-surface p-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2 text-[12.5px] font-medium text-ink">
                            <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded bg-accent text-[11px] font-semibold text-accent-fg">
                              {idx + 1}
                            </span>
                            <FileTypeIcon title={chunk.documentTitle} size={20} />
                            <span className="truncate">{chunk.documentTitle}</span>
                          </div>
                          <span className="rounded bg-subtle px-2 py-0.5 text-[11px] font-medium tabular-nums text-ink">
                            {(chunk.finalScore * 100).toFixed(1)}%
                          </span>
                        </div>
                        <p className="mt-2 whitespace-pre-wrap text-[12.5px] leading-relaxed text-secondary">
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
                    <h3 className="text-[13.5px] font-semibold text-ink">Embedding 向量配置</h3>
                    <p className="text-[12px] text-muted">切换独立模型或维度后需重建索引</p>
                  </div>
                  <div className="flex items-center gap-2 text-[12.5px] text-secondary">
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
                      className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-[13px] text-ink outline-none sm:col-span-2"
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
                      className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-[13px] text-ink outline-none"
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
                      className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-[13px] tabular-nums text-ink outline-none"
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
                      className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-[13px] text-ink outline-none sm:col-span-2"
                    />
                    {modelEndpointTestFeedback.embedding && (
                      <p role="status" className="rounded-lg bg-subtle px-3 py-2 text-[12px] text-secondary sm:col-span-2">
                        {modelEndpointTestFeedback.embedding}
                      </p>
                    )}
                    <div className="flex justify-end sm:col-span-2">
                      <button
                        type="button"
                        disabled={testingModelEndpoint !== null}
                        onClick={() => void handleTestModelEndpoint('embedding')}
                        className="h-8 rounded-lg border border-line-strong bg-canvas px-3 text-[12px] text-ink hover:bg-hover disabled:opacity-50"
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
                    <h3 className="text-[13.5px] font-semibold text-ink">Reranker 重排配置</h3>
                    <p className="text-[12px] text-muted">修改后立即生效，无需重建索引</p>
                  </div>
                  <div className="flex items-center gap-2 text-[12.5px] text-secondary">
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
                      className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-[13px] text-ink outline-none sm:col-span-2"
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
                      className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-[13px] text-ink outline-none"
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
                      className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-[13px] text-ink outline-none"
                    />
                    {modelEndpointTestFeedback.reranker && (
                      <p role="status" className="rounded-lg bg-subtle px-3 py-2 text-[12px] text-secondary sm:col-span-2">
                        {modelEndpointTestFeedback.reranker}
                      </p>
                    )}
                    <div className="flex justify-end sm:col-span-2">
                      <button
                        type="button"
                        disabled={testingModelEndpoint !== null}
                        onClick={() => void handleTestModelEndpoint('reranker')}
                        className="h-8 rounded-lg border border-line-strong bg-canvas px-3 text-[12px] text-ink hover:bg-hover disabled:opacity-50"
                      >
                        {testingModelEndpoint === 'reranker' ? '检查中…' : '检查 Reranker 连接'}
                      </button>
                    </div>
                  </div>
                )}
              </section>

              <section className="space-y-3 rounded-xl border border-line bg-surface p-4">
                <h3 className="text-[13.5px] font-semibold text-ink">切片与检索参数</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="block text-[12px] text-secondary">切片长度</span>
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
                      className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-[13px] tabular-nums text-ink outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[12px] text-secondary">重叠字数</span>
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
                      className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-[13px] tabular-nums text-ink outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[12px] text-secondary">Top-K</span>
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
                      className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-[13px] tabular-nums text-ink outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[12px] text-secondary">检索模式</span>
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
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3.5 text-[12.5px] text-ink transition-colors hover:bg-hover disabled:opacity-50"
                  >
                    <RefreshCw size={13.5} className={isReindexing ? 'animate-spin' : undefined} />
                    <span>保存并重建索引</span>
                  </button>
                  <button
                    type="button"
                    disabled={isSavingConfig}
                    onClick={() => void handleSaveConfig()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-[13px] font-medium text-accent-fg disabled:opacity-50"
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
    </div>
  );
}
