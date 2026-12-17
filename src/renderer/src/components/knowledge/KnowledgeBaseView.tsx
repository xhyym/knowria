import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  FlaskConical,
  Globe,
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
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import { SUPPORTED_DOCUMENT_EXTENSIONS } from '../../../../shared/document-types';
import type {
  BackgroundTask,
  DocumentChunk,
  KnowledgeBase,
  KnowledgeDocument,
  RetrievalMode,
  RetrieveResponse,
} from '../../types/workspace';

export type KnowledgeBaseTab = 'documents' | 'retrieve' | 'config';

const DOCUMENT_FILE_ACCEPT = SUPPORTED_DOCUMENT_EXTENSIONS.map(extension => `.${extension}`).join(',');
const DOCUMENTS_PER_PAGE = 30;

interface FileImportBatch {
  id: string;
  knowledgeBaseId: string;
  tasks: Array<{ id: string; fileName: string }>;
  uploadErrors: string[];
  nextTaskIndex: number;
  succeededCount: number;
  taskErrors: string[];
}

function documentTypeLabel(mimeType: string): string {
  if (mimeType.includes('markdown')) return 'Markdown';
  if (mimeType.startsWith('image/')) return '图片资料';
  if (mimeType.startsWith('audio/')) return '音频资料';
  if (mimeType.startsWith('video/')) return '视频资料';
  if (mimeType === 'application/pdf') return 'PDF 文档';
  if (mimeType.includes('wordprocessingml')) return 'Word 文档';
  return '文本资料';
}

interface KnowledgeBaseViewProps {
  knowledgeBases: KnowledgeBase[];
  canWrite: boolean;
  canManageWorkspace: boolean;
  selectedKbId: string | null;
  initialTab?: KnowledgeBaseTab;
  onSelectKb: (kbId: string) => void;
  onRefreshKnowledgeBases: () => Promise<void>;
  onChatWithKnowledgeBase: (kbId: string) => void;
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
  const activeKb =
    knowledgeBases.find((kb) => kb.id === selectedKbId) ?? knowledgeBases[0] ?? null;
  const activeKbIdRef = useRef<string | null>(activeKb?.id ?? null);

  const [activeTab, setActiveTab] = useState<KnowledgeBaseTab>(initialTab);
  const [isCreatingKb, setIsCreatingKb] = useState(false);
  const [newKbName, setNewKbName] = useState('');
  const [newKbDesc, setNewKbDesc] = useState('');

  // 文档管理态
  const [documents, setDocuments] = useState<KnowledgeDocument[]>([]);
  const [matchingDocumentsCount, setMatchingDocumentsCount] = useState(0);
  const [documentsTotalCount, setDocumentsTotalCount] = useState(0);
  const [documentsLoadError, setDocumentsLoadError] = useState<string | null>(null);
  const [documentLoadAttempt, setDocumentLoadAttempt] = useState(0);
  const [documentSearch, setDocumentSearch] = useState('');
  const [documentPage, setDocumentPage] = useState(0);
  const [isLoadingDocs, setIsLoadingDocs] = useState(false);
  const [ingestMode, setIngestMode] = useState<'file' | 'text' | 'url' | null>(null);
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteContent, setPasteContent] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [isIngesting, setIsIngesting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isStatusProgress, setIsStatusProgress] = useState(false);
  const [pendingFileBatch, setPendingFileBatch] = useState<FileImportBatch | null>(null);
  const [fileImportErrors, setFileImportErrors] = useState<string[]>([]);
  const [expandedDocId, setExpandedDocId] = useState<string | null>(null);
  const [docChunks, setDocChunks] = useState<Record<string, DocumentChunk[]>>({});
  const [docChunksLoading, setDocChunksLoading] = useState<Record<string, boolean>>({});
  const [docChunksErrors, setDocChunksErrors] = useState<Record<string, string>>({});
  const fileInputRef = useRef<HTMLInputElement>(null);
  const statusToastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    activeKbIdRef.current = activeKb?.id ?? null;
  }, [activeKb?.id]);

  useEffect(() => () => {
    if (statusToastTimerRef.current !== null) window.clearTimeout(statusToastTimerRef.current);
  }, []);

  // 召回测试态
  const [hitQuery, setHitQuery] = useState('');
  const [hitMode, setHitMode] = useState<RetrievalMode>('hybrid');
  const [hitUseReranker, setHitUseReranker] = useState(true);
  const [isRetrieving, setIsRetrieving] = useState(false);
  const [retrieveResult, setRetrieveResult] = useState<RetrieveResponse | null>(null);

  // 单库配置态
  const [configDraft, setConfigDraft] = useState<KnowledgeBase['rag'] | null>(null);
  const [isSavingConfig, setIsSavingConfig] = useState(false);
  const [modelEndpointTestFeedback, setModelEndpointTestFeedback] = useState<Partial<Record<'embedding' | 'reranker', string>>>({});
  const [testingModelEndpoint, setTestingModelEndpoint] = useState<'embedding' | 'reranker' | null>(null);
  const [isReindexing, setIsReindexing] = useState(false);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    setDocumentSearch('');
    setDocumentPage(0);
    setExpandedDocId(null);
  }, [activeKb?.id]);

  useEffect(() => {
    if (!canWrite) {
      setIsCreatingKb(false);
      setIngestMode(null);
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
      void api.listDocuments(activeKb.id, {
        offset: documentPage * DOCUMENTS_PER_PAGE,
        limit: DOCUMENTS_PER_PAGE,
        query: documentSearch.trim(),
      }).then((page) => {
        if (cancelled) return;
        setDocuments(page.items);
        setMatchingDocumentsCount(page.total);
        setDocumentsTotalCount(page.totalCount);
      }).catch((error: unknown) => {
        if (cancelled) return;
        setDocuments([]);
        setDocumentsLoadError(error instanceof Error ? error.message : '读取资料列表失败');
      }).finally(() => {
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

  const showToast = (msg: string) => {
    if (statusToastTimerRef.current !== null) window.clearTimeout(statusToastTimerRef.current);
    setStatusMessage(msg);
    setIsStatusProgress(false);
    statusToastTimerRef.current = window.setTimeout(() => {
      statusToastTimerRef.current = null;
      setStatusMessage(null);
    }, 3200);
  };

  const handleCreateKb = async () => {
    if (!canWrite || !newKbName.trim()) {
      return;
    }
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
      showToast(`已创建知识库「${created.name}」`);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '创建失败');
    }
  };

  const handleDeleteKb = async (kb: KnowledgeBase) => {
    if (!canManageWorkspace || !window.confirm(`删除知识库「${kb.name}」及其资料后无法恢复，确定继续吗？`)) return;
    try {
      await api.deleteKnowledgeBase(kb.id);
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
    }
    await onRefreshKnowledgeBases();
  };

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
          uploadErrors.push(`${selectedFile.name}：${error instanceof Error ? error.message : '文件读取或上传失败'}`);
        }
      }
      setFileImportErrors(uploadErrors);
      setIngestMode(null);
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
        showToast(`已提交 ${tasks.length} 份资料，后台会继续处理${uploadErrors.length > 0 ? `，另有 ${uploadErrors.length} 份上传失败` : ''}`);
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
      const failedCount = batch.uploadErrors.length + batch.taskErrors.length;
      const failures = [...batch.uploadErrors, ...batch.taskErrors];
      setFileImportErrors(failures);
      const refreshMessage = refreshFailure ? `，资料列表刷新失败：${refreshFailure}` : '';
      showToast(`批次处理完成：成功 ${batch.succeededCount} 份，失败 ${failedCount} 份${refreshMessage}`);
      setPendingFileBatch(current => current?.id === batch.id ? null : current);
    };

    /** 后端按队列串行处理导入，逐个查询当前任务可避免大量并发状态请求。 */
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
          setPendingFileBatch(current => {
            if (!current || current.id !== batch.id || current.nextTaskIndex !== batch.nextTaskIndex) return current;
            const taskError = task.status === 'succeeded'
              ? []
              : [`${currentFile.fileName}：${task.errorMessage || task.message || (task.status === 'cancelled' ? '任务已取消' : '处理失败')}`];
            return {
              ...current,
              nextTaskIndex: current.nextTaskIndex + 1,
              succeededCount: current.succeededCount + (task.status === 'succeeded' ? 1 : 0),
              taskErrors: [...current.taskErrors, ...taskError],
            };
          });
          return;
        }
        updateProgressStatus(`后台处理中 ${batch.nextTaskIndex + 1}/${batch.tasks.length}：${currentFile.fileName}（${Math.max(0, Math.min(100, Math.floor(task.progress)))}%）`);
      } catch (error) {
        if (disposed) return;
        updateProgressStatus(error instanceof Error ? `正在读取导入进度：${error.message}` : '正在读取导入进度');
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
    await importFiles(selectedFiles.map(file => ({ name: file.name, read: async () => file })));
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
      await importFiles(selection.files.map(selectedFile => ({
        name: selectedFile.name,
        read: async () => {
          const bytes = await desktop.readSelectedDocumentFile!(selectedFile.id);
          const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
          return new File([buffer], selectedFile.name, { type: selectedFile.mimeType });
        },
      })));
    } catch (error) {
      showToast(error instanceof Error ? error.message : '打开系统文件选择器失败');
    }
  };

  const handlePasteSubmit = async () => {
    if (!canWrite || !activeKb || !pasteTitle.trim() || !pasteContent.trim()) {
      return;
    }
    setIsIngesting(true);
    try {
      const task = await api.ingestDocument(activeKb.id, {
        title: pasteTitle.trim(),
        content: pasteContent,
        sourceType: 'text',
        mimeType: 'text/markdown',
      });
      await api.waitForTask(task.id, current => updateProgressStatus(current.message ?? '正在处理文本'));
      await refreshDocuments(activeKb.id);
      setPasteTitle('');
      setPasteContent('');
      setIngestMode(null);
      showToast('文本已切片并完成向量索引');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '文本入库失败');
    } finally {
      setIsIngesting(false);
    }
  };

  const handleUrlSubmit = async () => {
    if (!canWrite || !activeKb || !urlInput.trim()) {
      return;
    }
    setIsIngesting(true);
    try {
      const task = await api.ingestDocument(activeKb.id, {
        title: '',
        url: urlInput.trim(),
        sourceType: 'url',
        mimeType: 'text/html',
      });
      await api.waitForTask(task.id, current => updateProgressStatus(current.message ?? '正在抓取网页'));
      await refreshDocuments(activeKb.id);
      setUrlInput('');
      setIngestMode(null);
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
    setDocChunksLoading(current => ({ ...current, [docId]: true }));
    setDocChunksErrors(current => {
      const next = { ...current };
      delete next[docId];
      return next;
    });
    try {
      const chunks = await api.listDocumentChunks(docId);
      setDocChunks(current => ({ ...current, [docId]: chunks }));
    } catch (error) {
      setDocChunksErrors(current => ({
        ...current,
        [docId]: error instanceof Error ? error.message : '读取文档切片失败',
      }));
    } finally {
      setDocChunksLoading(current => ({ ...current, [docId]: false }));
    }
  };

  const handleToggleChunks = async (docId: string) => {
    if (expandedDocId === docId) {
      setExpandedDocId(null);
      return;
    }
    setExpandedDocId(docId);
    if (docChunks[docId] === undefined && !docChunksLoading[docId]) await loadDocumentChunks(docId);
  };

  const handleRunHitTest = async () => {
    if (!activeKb || !hitQuery.trim()) {
      return;
    }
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
    if (!canWrite || !activeKb || !configDraft) {
      return;
    }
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
    setModelEndpointTestFeedback(current => ({ ...current, [capability]: undefined }));
    try {
      const config = capability === 'embedding' ? configDraft.embedding : configDraft.reranker;
      const result = await api.testKnowledgeBaseModelEndpoint(activeKb.id, capability, config);
      if (result.capability === 'embedding') {
        setModelEndpointTestFeedback(current => ({ ...current, embedding: `连接成功，返回 ${result.dimensions} 维向量，耗时 ${result.durationMs} ms` }));
      } else {
        setModelEndpointTestFeedback(current => ({ ...current, reranker: `连接成功，返回 ${result.returnedCandidates} 个排序结果，耗时 ${result.durationMs} ms` }));
      }
    } catch (error) {
      setModelEndpointTestFeedback(current => ({ ...current, [capability]: error instanceof Error ? error.message : '模型服务连接检查失败' }));
    } finally {
      setTestingModelEndpoint(null);
    }
  };

  const handleReindex = async () => {
    if (!canWrite || !activeKb) {
      return;
    }
    setIsReindexing(true);
    try {
      if (configDraft) {
        await api.updateKnowledgeBase(activeKb.id, { rag: configDraft });
      }
      const task = await api.reindexKnowledgeBase(activeKb.id);
      await api.waitForTask(task.id, current => updateProgressStatus(current.message ?? '正在重建索引'));
      await refreshDocuments(activeKb.id);
      showToast('当前知识库已按新配置完成重建索引');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '重建索引失败');
    } finally {
      setIsReindexing(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="w-full border-b border-line bg-canvas px-5 py-4 sm:px-8">
        <div className="mx-auto flex max-w-[1040px] flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#f3efe7] text-[#6c5e45] dark:bg-[#29261f] dark:text-[#d9c8a5]">
              <BookOpen size={17} strokeWidth={1.7} />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] text-muted">我的空间</p>
              <div className="flex items-center gap-1.5">
                <select
                  value={activeKb?.id ?? ''}
                  onChange={(event) => onSelectKb(event.target.value)}
                  aria-label="选择资料空间"
                  className="max-w-[220px] truncate border-0 bg-transparent p-0 pr-5 text-[15px] font-semibold text-ink outline-none focus:ring-0"
                >
                  {knowledgeBases.map((kb) => <option key={kb.id} value={kb.id}>{kb.name}</option>)}
                </select>
                {canManageWorkspace && knowledgeBases.length > 1 && (
                  <button type="button" onClick={() => activeKb && void handleDeleteKb(activeKb)} title="删除当前空间" className="rounded-md p-1 text-muted opacity-70 hover:bg-hover hover:text-ink">
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            </div>
          </div>
          {canWrite && <button
            type="button"
            onClick={() => setIsCreatingKb((open) => !open)}
            className="flex h-9 items-center gap-1.5 rounded-xl border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-ink transition-colors hover:bg-hover"
          >
            <Plus size={14} /><span>新建空间</span>
          </button>}
        </div>
        {canWrite && isCreatingKb && (
          <div className="mx-auto mt-3 grid max-w-[1040px] gap-2 rounded-xl border border-line bg-surface p-3 sm:grid-cols-[1fr_1.3fr_auto]">
            <input autoFocus value={newKbName} onChange={(event) => setNewKbName(event.target.value)} placeholder="给这个空间起个名字" className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-[12.5px] text-ink outline-none focus:border-ink/50" />
            <input value={newKbDesc} onChange={(event) => setNewKbDesc(event.target.value)} placeholder="它会用来收藏什么？（可选）" className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-[12.5px] text-ink outline-none focus:border-ink/50" />
            <div className="flex justify-end gap-1.5">
              <button type="button" onClick={() => setIsCreatingKb(false)} className="h-9 rounded-lg px-3 text-[12px] text-muted hover:bg-hover">取消</button>
              <button type="button" onClick={() => void handleCreateKb()} disabled={!newKbName.trim()} className="h-9 rounded-lg bg-accent px-3.5 text-[12px] font-medium text-accent-fg disabled:opacity-40">创建空间</button>
            </div>
          </div>
        )}
      </div>

      {/* 空间内容以资料为主，检索和索引配置作为次级功能。 */}
      {activeKb ? (
        <div className="mx-auto flex min-h-0 w-full max-w-[1120px] flex-1 flex-col bg-canvas">
          {/* 顶部信息 + Tab */}
          <div className="shrink-0 border-b border-line px-5 pt-5 pb-3 sm:px-8">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2.5">
                  <h1 className="truncate text-[22px] font-semibold tracking-[-0.03em] text-ink">
                    {activeKb.name}
                  </h1>
                </div>
                <p className="mt-1 max-w-[560px] text-[13px] leading-relaxed text-muted">
                  {activeKb.description || '把重要的资料、想法和灵感放在一起。需要时，Knowria 会帮你找回来。'}
                </p>
              {!canWrite && <p className="mt-2 text-[11.5px] text-muted">你当前拥有只读权限，可以查看资料和运行检索。</p>}
              </div>

              {canWrite && <button
                type="button"
                onClick={() => onChatWithKnowledgeBase(activeKb.id)}
                className="flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-[12.5px] font-medium text-accent-fg transition-opacity hover:opacity-90"
              >
                <MessageSquare size={13.5} />
                <span>问问这个空间</span>
              </button>}
            </div>

            <div className="mt-4 flex items-center justify-between gap-4">
              <div className="flex items-center gap-1">
                {(
                  [
                    { id: 'documents', label: '资料', icon: FileText },
                    { id: 'retrieve', label: '查找资料', icon: FlaskConical },
                    { id: 'config', label: '更多设置', icon: Settings2 },
                  ] as const
                ).map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setActiveTab(id)}
                    className={cn(
                      'flex h-9 items-center gap-1.5 rounded-t-lg border-b-2 px-3 text-[12.5px] transition-colors',
                      activeTab === id
                        ? 'border-ink font-medium text-ink'
                        : 'border-transparent text-secondary hover:text-ink',
                    )}
                  >
                    <Icon size={13.5} strokeWidth={1.8} />
                    <span>{label}</span>
                  </button>
                ))}
              </div>

              {statusMessage && (
                <span role="status" aria-live="polite" className="inline-flex items-center gap-1.5 rounded-lg bg-subtle px-2.5 py-1 text-[12px] text-ink">
                  {isStatusProgress ? <Loader2 size={13} className="animate-spin text-secondary" /> : <Check size={13} className="text-status" />}
                  {statusMessage}
                </span>
              )}
            </div>
          </div>

          {/* Tab 1: 资料与切片 */}
          {activeTab === 'documents' && (
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-8">
              <div className="mx-auto max-w-[860px] space-y-4">
                {fileImportErrors.length > 0 && (
                  <div role="alert" className="rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-4 py-3 text-[12px] leading-5 text-amber-800">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-medium">部分文件未能完成导入</p>
                        <ul className="mt-1.5 list-inside list-disc space-y-1">
                          {fileImportErrors.map((message, index) => <li key={`${index}-${message}`} className="break-words">{message}</li>)}
                        </ul>
                      </div>
                      <button type="button" onClick={() => setFileImportErrors([])} aria-label="关闭导入错误详情" className="shrink-0 rounded-md p-1 text-amber-800/70 hover:bg-amber-500/10 hover:text-amber-900">
                        <X size={14} />
                      </button>
                    </div>
                  </div>
                )}
                {/* 导入动作栏 */}
                {canWrite && <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept={DOCUMENT_FILE_ACCEPT}
                    className="hidden"
                    onChange={(event) => void handleFileUpload(event)}
                  />
                  <button
                    type="button"
                    disabled={isIngesting || pendingFileBatch !== null}
                    onClick={() => void handleOpenFilePicker()}
                    className="flex h-9 items-center gap-1.5 rounded-xl border border-line-strong bg-surface px-3.5 text-[12.5px] font-medium text-ink transition-colors hover:bg-hover disabled:opacity-50"
                  >
                    {isIngesting || pendingFileBatch ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <Upload size={14} />
                    )}
                    <span>{isIngesting ? '正在上传' : pendingFileBatch ? '后台处理中' : '上传资料'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setIngestMode((m) => (m === 'text' ? null : 'text'))
                    }
                    className={cn(
                      'flex h-9 items-center gap-1.5 rounded-lg border px-3.5 text-[12.5px] transition-colors',
                      ingestMode === 'text'
                        ? 'border-ink/40 bg-subtle text-ink'
                        : 'border-line bg-surface text-secondary hover:bg-hover hover:text-ink',
                    )}
                  >
                    <FileText size={14} />
                    <span>粘贴文本</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setIngestMode((m) => (m === 'url' ? null : 'url'))
                    }
                    className={cn(
                      'flex h-9 items-center gap-1.5 rounded-lg border px-3.5 text-[12.5px] transition-colors',
                      ingestMode === 'url'
                        ? 'border-ink/40 bg-subtle text-ink'
                        : 'border-line bg-surface text-secondary hover:bg-hover hover:text-ink',
                    )}
                  >
                    <Globe size={14} />
                    <span>抓取网页 URL</span>
                  </button>
                </div>}

                {/* 粘贴文本面板 */}
                {canWrite && ingestMode === 'text' && (
                  <div className="space-y-2.5 rounded-xl border border-line-strong bg-surface p-4">
                    <div className="flex items-center justify-between">
                      <span className="text-[13px] font-medium text-ink">
                        粘贴文档或 Markdown 内容
                      </span>
                      <button
                        type="button"
                        onClick={() => setIngestMode(null)}
                        className="text-muted hover:text-ink"
                      >
                        <X size={15} />
                      </button>
                    </div>
                    <input
                      value={pasteTitle}
                      onChange={(event) => setPasteTitle(event.target.value)}
                      placeholder="文档标题，例如：Knowria 架构设计说明"
                      className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-[13px] text-ink outline-none focus:border-ink/50"
                    />
                    <textarea
                      rows={5}
                      value={pasteContent}
                      onChange={(event) => setPasteContent(event.target.value)}
                      placeholder="粘贴正文内容，提交后会自动按当前知识库策略切片并调用外部 Embedding 入库..."
                      className="w-full rounded-lg border border-line-strong bg-canvas p-3 text-[13px] leading-relaxed text-ink outline-none focus:border-ink/50"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setIngestMode(null)}
                        className="h-8 rounded-lg px-3 text-[12.5px] text-secondary hover:bg-hover"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        disabled={isIngesting || !pasteTitle.trim() || !pasteContent.trim()}
                        onClick={() => void handlePasteSubmit()}
                        className="flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-[12.5px] font-medium text-accent-fg disabled:opacity-40"
                      >
                        {isIngesting && <Loader2 size={13} className="animate-spin" />}
                        <span>切片并入库</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* 网页抓取面板 */}
                {canWrite && ingestMode === 'url' && (
                  <div className="space-y-2.5 rounded-xl border border-line-strong bg-surface p-4">
                    <div className="flex items-center justify-between">
                      <span className="text-[13px] font-medium text-ink">
                        抓取网页正文并入库
                      </span>
                      <button
                        type="button"
                        onClick={() => setIngestMode(null)}
                        className="text-muted hover:text-ink"
                      >
                        <X size={15} />
                      </button>
                    </div>
                    <div className="flex gap-2">
                      <input
                        value={urlInput}
                        onChange={(event) => setUrlInput(event.target.value)}
                        placeholder="https://example.com/article"
                        className="h-9 flex-1 rounded-lg border border-line-strong bg-canvas px-3 text-[13px] text-ink outline-none focus:border-ink/50"
                      />
                      <button
                        type="button"
                        disabled={isIngesting || !urlInput.trim()}
                        onClick={() => void handleUrlSubmit()}
                        className="flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-[12.5px] font-medium text-accent-fg disabled:opacity-40"
                      >
                        {isIngesting && <Loader2 size={13} className="animate-spin" />}
                        <span>抓取入库</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* 文档列表 */}
                {!isLoadingDocs && (documentsTotalCount > 0 || documentSearch.trim()) && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="relative min-w-[220px] flex-1 sm:max-w-[420px]">
                      <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                      <input
                        type="search"
                        value={documentSearch}
                        onChange={(event) => {
                          setDocumentSearch(event.target.value);
                          setDocumentPage(0);
                          setExpandedDocId(null);
                        }}
                        placeholder="按资料标题搜索"
                        aria-label="按资料标题搜索"
                        className="h-9 w-full rounded-lg border border-line-strong bg-surface pl-9 pr-3 text-[12.5px] text-ink outline-none transition-colors focus:border-ink/50"
                      />
                    </label>
                    <span className="text-[11.5px] tabular-nums text-muted">{matchingDocumentsCount} / {documentsTotalCount} 份资料</span>
                  </div>
                )}
                {isLoadingDocs ? (
                  <div className="flex items-center gap-2 py-12 text-[13px] text-muted">
                    <Loader2 size={15} className="animate-spin" />
                    <span>加载资料列表...</span>
                  </div>
                ) : documentsLoadError ? (
                  <div role="alert" className="rounded-2xl border border-red-500/20 bg-red-500/[0.05] px-5 py-8 text-center">
                    <p className="text-[13px] font-medium text-red-700">资料列表读取失败</p>
                    <p className="mt-1 break-words text-[12px] leading-5 text-red-700/80">{documentsLoadError}</p>
                    <button type="button" onClick={() => setDocumentLoadAttempt(attempt => attempt + 1)} className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-lg border border-red-500/20 bg-surface px-3 text-[12px] font-medium text-red-700 transition-colors hover:bg-red-500/[0.05]">
                      <RefreshCw size={13} />重新读取
                    </button>
                  </div>
                ) : documentsTotalCount === 0 && !documentSearch.trim() ? (
                  <div className="flex min-h-[300px] flex-col items-center justify-center rounded-2xl border border-dashed border-line-strong bg-surface px-6 py-12 text-center">
                    <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#f3efe7] text-[#6c5e45] dark:bg-[#29261f] dark:text-[#d9c8a5]">
                      <BookOpen size={21} strokeWidth={1.6} />
                    </div>
                    <p className="text-[15px] font-semibold tracking-[-0.01em] text-ink">
                      让这个空间先有点内容
                    </p>
                    <p className="mx-auto mt-1.5 max-w-[420px] text-[12.5px] leading-relaxed text-muted">
                      保存你想留住的资料和想法。需要时，可以直接向 Knowria 提问，答案会附上出处。
                    </p>
                    {canWrite ? (
                      <button type="button" onClick={() => void handleOpenFilePicker()} disabled={isIngesting || pendingFileBatch !== null} className="mt-5 flex h-9 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-[12.5px] font-medium text-accent-fg transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50">
                        {isIngesting || pendingFileBatch ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                        <span>{isIngesting ? '正在上传' : pendingFileBatch ? '正在整理资料' : '添加第一份资料'}</span>
                      </button>
                    ) : <p className="mt-4 text-[12px] text-muted">当前空间还没有资料，请联系可编辑成员添加内容。</p>}
                    <p className="mt-2.5 text-[11px] text-muted">支持 PDF、Word、Markdown、文本、图片、音频和视频</p>
                  </div>
                ) : matchingDocumentsCount === 0 ? (
                  <div className="rounded-2xl border border-dashed border-line-strong bg-surface px-6 py-12 text-center">
                    <p className="text-[13px] font-medium text-ink">没有找到匹配的资料</p>
                    <button type="button" onClick={() => setDocumentSearch('')} className="mt-2 rounded-md px-2 py-1 text-[12px] text-secondary transition-colors hover:bg-hover hover:text-ink">清除搜索</button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {documents.map((doc) => {
                      const isExpanded = expandedDocId === doc.id;
                      const chunks = docChunks[doc.id] ?? [];
                      return (
                        <div
                          key={doc.id}
                          className="rounded-xl border border-line bg-surface transition-colors hover:border-line-strong"
                        >
                          <div className="flex items-center justify-between gap-3 px-4 py-3">
                            <button
                              type="button"
                              onClick={() => void handleToggleChunks(doc.id)}
                              aria-expanded={isExpanded}
                              aria-label={`${isExpanded ? '收起' : '展开'}「${doc.title}」的资料切片`}
                              className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                            >
                              {isExpanded ? (
                                <ChevronDown size={14} className="shrink-0 text-muted" />
                              ) : (
                                <ChevronRight size={14} className="shrink-0 text-muted" />
                              )}
                              <FileText
                                size={15}
                                strokeWidth={1.8}
                                className="shrink-0 text-secondary"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="truncate text-[13.5px] font-medium text-ink">
                                  {doc.title}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11.5px] text-muted">
                                  <span>{documentTypeLabel(doc.mimeType)}</span>
                                  <span>·</span>
                                  <span>{doc.status === 'ready' ? '已添加' : doc.status === 'error' ? '需要检查' : '正在整理'}</span>
                                  {doc.errorMessage && (
                                    <span className="text-red-500">
                                      · {doc.errorMessage}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </button>

                            <div className="flex shrink-0 items-center gap-2">
                              <span
                                className={cn(
                                  'rounded-full px-2 py-0.5 text-[11px]',
                                  doc.status === 'ready'
                                    ? 'bg-subtle text-secondary'
                                    : doc.status === 'error'
                                      ? 'bg-red-500/10 text-red-500'
                                      : 'bg-amber-500/10 text-amber-600',
                                )}
                              >
                                {doc.status === 'ready'
                                  ? '已索引'
                                  : doc.status === 'error'
                                    ? '失败'
                                    : '处理中'}
                              </span>
                              <button
                                type="button"
                                onClick={() => void handleDownloadDoc(doc)}
                                disabled={doc.status !== 'ready'}
                                aria-label={`下载「${doc.title}」的原始文件`}
                                title="下载原始文件"
                                className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-35"
                              >
                                <Download size={13.5} />
                              </button>
                              {canWrite && <button
                                type="button"
                                onClick={() => void handleDeleteDoc(doc.id)}
                                aria-label={`删除「${doc.title}」`}
                                title="删除文档"
                                className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-ink"
                              >
                                <Trash2 size={13.5} />
                              </button>}
                            </div>
                          </div>

                          {isExpanded && (
                            <div id={`document-chunks-${doc.id}`} className="space-y-2 border-t border-line bg-sidebar/50 px-4 py-3">
                              <div className="text-[11.5px] font-medium text-muted">
                                {docChunksLoading[doc.id] ? '正在读取文档切片…' : docChunksErrors[doc.id] ? '读取文档切片失败' : `文档切片预览（共 ${chunks.length} 段）`}
                              </div>
                              {docChunksLoading[doc.id] ? (
                                <div role="status" className="flex items-center gap-2 py-2 text-[12px] text-muted">
                                  <Loader2 size={13} className="animate-spin" /> 正在从工作区读取切片
                                </div>
                              ) : docChunksErrors[doc.id] ? (
                                <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-500/20 bg-red-500/[0.05] px-3 py-2 text-[11.5px] text-red-700">
                                  <span>{docChunksErrors[doc.id]}</span>
                                  <button type="button" onClick={() => void loadDocumentChunks(doc.id)} className="rounded-md px-2 py-1 font-medium hover:bg-red-500/10">重试</button>
                                </div>
                              ) : chunks.length === 0 ? (
                                <p className="py-2 text-[12px] text-muted">这份资料当前没有可预览的切片。</p>
                              ) : chunks.map((chunk) => (
                                <div
                                  key={chunk.id}
                                  className="rounded-lg border border-line bg-surface p-3 text-[12.5px] leading-relaxed text-secondary"
                                >
                                  <div className="mb-1 flex items-center justify-between text-[11px] tabular-nums text-muted">
                                    <span>切片 #{chunk.chunkIndex + 1}</span>
                                    <span>约 {chunk.tokenEstimate} tokens</span>
                                  </div>
                                  <div className="whitespace-pre-wrap">{chunk.content}</div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
                {!isLoadingDocs && matchingDocumentsCount > 0 && (
                  <nav aria-label="资料分页" className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
                    <span className="text-[11.5px] tabular-nums text-muted">
                      显示 {documentPage * DOCUMENTS_PER_PAGE + 1}–{Math.min((documentPage + 1) * DOCUMENTS_PER_PAGE, matchingDocumentsCount)} 项，共 {matchingDocumentsCount} 项
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => { setDocumentPage(page => Math.max(0, page - 1)); setExpandedDocId(null); }}
                        disabled={documentPage === 0}
                        aria-label="上一页资料"
                        className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-secondary transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                      ><ChevronLeft size={15} /></button>
                      <span className="min-w-[74px] text-center text-[11.5px] tabular-nums text-secondary">第 {documentPage + 1} / {documentPageCount} 页</span>
                      <button
                        type="button"
                        onClick={() => { setDocumentPage(page => Math.min(documentPageCount - 1, page + 1)); setExpandedDocId(null); }}
                        disabled={documentPage >= documentPageCount - 1}
                        aria-label="下一页资料"
                        className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-secondary transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                      ><ChevronRight size={15} /></button>
                    </div>
                  </nav>
                )}
              </div>
            </div>
          )}

          {/* Tab 2: 召回测试 */}
          {activeTab === 'retrieve' && (
            <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
              <div className="mx-auto max-w-[820px] space-y-4">
                <div className="rounded-xl border border-line bg-surface p-4 space-y-3">
                  <textarea
                    rows={3}
                    value={hitQuery}
                    onChange={(event) => setHitQuery(event.target.value)}
                    placeholder="输入测试问题，检验当前知识库的向量召回、关键词召回与 Reranker 重排效果..."
                    className="w-full resize-none rounded-lg border border-line-strong bg-canvas p-3 text-[13.5px] text-ink outline-none focus:border-ink/50"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-3 text-[12.5px] text-secondary">
                      <select
                        value={hitMode}
                        onChange={(event) =>
                          setHitMode(event.target.value as RetrievalMode)
                        }
                        className="h-8 rounded-lg border border-line-strong bg-canvas px-2.5 text-[12.5px] text-ink outline-none"
                      >
                        <option value="hybrid">混合检索（向量 + 关键词）</option>
                        <option value="vector">仅向量检索</option>
                        <option value="keyword">仅关键词检索 (FTS5)</option>
                      </select>

                      <label className="flex cursor-pointer items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={hitUseReranker}
                          onChange={(event) => setHitUseReranker(event.target.checked)}
                          className="accent-ink"
                        />
                        <span>启用 Reranker 重排</span>
                      </label>
                    </div>

                    <button
                      type="button"
                      disabled={isRetrieving || !hitQuery.trim()}
                      onClick={() => void handleRunHitTest()}
                      className="flex h-8 items-center gap-1.5 rounded-lg bg-accent px-4 text-[12.5px] font-medium text-accent-fg disabled:opacity-40"
                    >
                      {isRetrieving && <Loader2 size={13} className="animate-spin" />}
                      <span>运行召回测试</span>
                    </button>
                  </div>
                </div>

                {retrieveResult && (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between text-[12px] text-muted">
                      <span>
                        命中 {retrieveResult.chunks.length} 个切片 · Embedding:{' '}
                        {retrieveResult.usedEmbeddingModel} (
                        {retrieveResult.usedEmbeddingDimensions}d)
                        {retrieveResult.usedRerankerModel
                          ? ` · Rerank: ${retrieveResult.usedRerankerModel}`
                          : ''}
                      </span>
                      <span className="tabular-nums">
                        耗时 {retrieveResult.timingMs} ms
                      </span>
                    </div>

                    {retrieveResult.stages.length > 0 && (
                      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                        {retrieveResult.stages.map((stage) => {
                          const stageLabels: Record<typeof stage.name, string> = {
                            vector: '向量召回',
                            keyword: '关键词召回',
                            fusion: '融合与去重',
                            rerank: '模型重排',
                          };
                          return (
                            <div key={stage.name} className="rounded-lg border border-line bg-surface px-3 py-2.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11.5px] font-medium text-ink">{stageLabels[stage.name]}</span>
                                <span className="text-[10.5px] tabular-nums text-muted">{stage.durationMs.toFixed(1)} ms</span>
                              </div>
                              <p className="mt-1 text-[10.5px] text-muted">候选 {stage.candidateCount} 条{stage.model ? ` · ${stage.model}` : ''}</p>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {retrieveResult.chunks.length === 0 ? (
                      <div className="rounded-xl border border-line bg-surface py-10 text-center text-[13px] text-muted">
                        没有命中任何切片，请确认已导入文档且当前 Embedding 配置已建立索引
                      </div>
                    ) : (
                      retrieveResult.chunks.map((chunk, idx) => (
                        <div
                          key={chunk.chunkId}
                          className="rounded-xl border border-line bg-surface p-4"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-[13px] font-medium text-ink">
                              <span className="inline-flex h-5 w-5 items-center justify-center rounded bg-accent text-[11px] font-semibold text-accent-fg">
                                {idx + 1}
                              </span>
                              <span>{chunk.documentTitle}</span>
                              <span className="text-[11.5px] font-normal text-muted">
                                切片 #{chunk.chunkIndex + 1}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums">
                              <span className="rounded bg-subtle px-2 py-0.5 font-medium text-ink">
                                最终 {(chunk.finalScore * 100).toFixed(1)}%
                              </span>
                              {chunk.vectorScore !== undefined && (
                                <span className="rounded border border-line px-2 py-0.5 text-muted">
                                  向量 {(chunk.vectorScore * 100).toFixed(1)}%
                                </span>
                              )}
                              {chunk.keywordScore !== undefined && (
                                <span className="rounded border border-line px-2 py-0.5 text-muted">
                                  关键词 {(chunk.keywordScore * 100).toFixed(1)}%
                                </span>
                              )}
                              {chunk.rerankScore !== undefined && (
                                <span className="rounded border border-line px-2 py-0.5 text-secondary">
                                  Rerank {(chunk.rerankScore * 100).toFixed(1)}%
                                </span>
                              )}
                            </div>
                          </div>

                          <p className="mt-2.5 text-[13px] leading-relaxed whitespace-pre-wrap text-secondary">
                            {chunk.content}
                          </p>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Tab 3: 单库独立 Embedding / Reranker / 切片配置 */}
          {activeTab === 'config' && configDraft && (
            <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
              <fieldset disabled={!canWrite} className="mx-auto max-w-[740px] space-y-5 disabled:opacity-75">
                <section className="space-y-3 rounded-xl border border-line bg-surface p-5">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-[14px] font-medium text-ink">
                        Embedding 向量配置
                      </h3>
                      <p className="text-[12px] text-muted">
                        可为该知识库指定独立的 Embedding API 与向量维度；切换后需点击重建索引
                      </p>
                    </div>
                    <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-secondary">
                      <input
                        type="checkbox"
                        checked={configDraft.useGlobalEmbedding}
                        onChange={(event) =>
                          setConfigDraft({
                            ...configDraft,
                            useGlobalEmbedding: event.target.checked,
                          })
                        }
                        className="accent-ink"
                      />
                      跟随全局默认
                    </label>
                  </div>

                  {!configDraft.useGlobalEmbedding && (
                    <div className="grid gap-3 pt-1 sm:grid-cols-2">
                      <label className="space-y-1.5">
                        <span className="block text-[12px] text-secondary">提供方标识</span>
                        <input
                          value={configDraft.embedding.providerId ?? 'openai-compatible'}
                          onChange={(event) => setConfigDraft({ ...configDraft, embedding: { ...configDraft.embedding, providerId: event.target.value.trim() || 'openai-compatible' } })}
                          placeholder="openai-compatible"
                          className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-[13px] text-ink outline-none focus:border-ink/50"
                        />
                      </label>
                      <input
                        value={configDraft.embedding.baseUrl}
                        onChange={(event) =>
                          setConfigDraft({
                            ...configDraft,
                            embedding: {
                              ...configDraft.embedding,
                              baseUrl: event.target.value,
                            },
                          })
                        }
                        placeholder="Base URL，例如 https://api.siliconflow.cn/v1"
                        className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-[13px] text-ink outline-none focus:border-ink/50"
                      />
                      <input
                        value={configDraft.embedding.model}
                        onChange={(event) =>
                          setConfigDraft({
                            ...configDraft,
                            embedding: {
                              ...configDraft.embedding,
                              model: event.target.value,
                            },
                          })
                        }
                        placeholder="模型名，例如 bge-m3"
                        className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-[13px] text-ink outline-none focus:border-ink/50"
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
                        placeholder="维度，0 表示模型默认"
                        className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-[13px] tabular-nums text-ink outline-none focus:border-ink/50"
                      />
                      <p className="text-[11px] leading-5 text-muted sm:col-span-2">填写 0 时使用模型默认维度，或填写 64 到 4096 的具体维度。切换嵌入模型或维度后需要重建索引。</p>
                      <input
                        type="password"
                        value={configDraft.embedding.apiKey}
                        onChange={(event) =>
                          setConfigDraft({
                            ...configDraft,
                            embedding: {
                              ...configDraft.embedding,
                              apiKey: event.target.value,
                            },
                          })
                        }
                        placeholder={configDraft.embedding.apiKeyConfigured ? '密钥已保存在本机，留空继续使用' : 'API Key（无需鉴权可留空）'}
                        className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-[13px] text-ink outline-none focus:border-ink/50"
                      />
                      {modelEndpointTestFeedback.embedding && <p role="status" className="rounded-lg bg-subtle px-3 py-2 text-[12px] text-secondary sm:col-span-2">{modelEndpointTestFeedback.embedding}</p>}
                      <div className="flex items-center justify-between gap-3 sm:col-span-2">
                        <p className="text-[11px] leading-5 text-muted">测试发送一条固定文本，不保存当前草稿。</p>
                        <button type="button" disabled={testingModelEndpoint !== null} onClick={() => void handleTestModelEndpoint('embedding')} className="h-8 shrink-0 rounded-lg border border-line-strong bg-canvas px-3 text-[12px] text-ink hover:bg-hover disabled:opacity-50">{testingModelEndpoint === 'embedding' ? '检查中…' : '检查连接'}</button>
                      </div>
                    </div>
                  )}
                </section>

                <section className="space-y-3 rounded-xl border border-line bg-surface p-5">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-[14px] font-medium text-ink">
                        Reranker 重排配置
                      </h3>
                      <p className="text-[12px] text-muted">
                        切换 Reranker 立即生效，不需要重建向量索引
                      </p>
                    </div>
                    <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-secondary">
                      <input
                        type="checkbox"
                        checked={configDraft.useGlobalReranker}
                        onChange={(event) =>
                          setConfigDraft({
                            ...configDraft,
                            useGlobalReranker: event.target.checked,
                          })
                        }
                        className="accent-ink"
                      />
                      跟随全局默认
                    </label>
                  </div>

                  {!configDraft.useGlobalReranker && (
                    <div className="grid gap-3 pt-1 sm:grid-cols-2">
                      <label className="space-y-1.5">
                        <span className="block text-[12px] text-secondary">提供方标识</span>
                        <input
                          value={configDraft.reranker.providerId ?? 'openai-compatible'}
                          onChange={(event) => setConfigDraft({ ...configDraft, reranker: { ...configDraft.reranker, providerId: event.target.value.trim() || 'openai-compatible' } })}
                          placeholder="openai-compatible"
                          className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-[13px] text-ink outline-none focus:border-ink/50"
                        />
                      </label>
                      <input
                        value={configDraft.reranker.baseUrl}
                        onChange={(event) =>
                          setConfigDraft({
                            ...configDraft,
                            reranker: {
                              ...configDraft.reranker,
                              baseUrl: event.target.value,
                            },
                          })
                        }
                        placeholder="Rerank URL，例如 https://api.siliconflow.cn/v1/rerank"
                        className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-[13px] text-ink outline-none focus:border-ink/50"
                      />
                      <input
                        value={configDraft.reranker.model}
                        onChange={(event) =>
                          setConfigDraft({
                            ...configDraft,
                            reranker: {
                              ...configDraft.reranker,
                              model: event.target.value,
                            },
                          })
                        }
                        placeholder="模型名，例如 bge-reranker-v2-m3"
                        className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-[13px] text-ink outline-none focus:border-ink/50"
                      />
                      <input
                        type="password"
                        value={configDraft.reranker.apiKey}
                        onChange={(event) =>
                          setConfigDraft({
                            ...configDraft,
                            reranker: {
                              ...configDraft.reranker,
                              apiKey: event.target.value,
                            },
                          })
                        }
                        placeholder={configDraft.reranker.apiKeyConfigured ? '密钥已保存在本机，留空继续使用' : 'API Key（无需鉴权可留空）'}
                        className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-[13px] text-ink outline-none focus:border-ink/50 sm:col-span-2"
                      />
                      {modelEndpointTestFeedback.reranker && <p role="status" className="rounded-lg bg-subtle px-3 py-2 text-[12px] text-secondary sm:col-span-2">{modelEndpointTestFeedback.reranker}</p>}
                      <div className="flex items-center justify-between gap-3 sm:col-span-2">
                        <p className="text-[11px] leading-5 text-muted">测试发送一条固定查询和两段示例文本，不保存当前草稿。</p>
                        <button type="button" disabled={testingModelEndpoint !== null} onClick={() => void handleTestModelEndpoint('reranker')} className="h-8 shrink-0 rounded-lg border border-line-strong bg-canvas px-3 text-[12px] text-ink hover:bg-hover disabled:opacity-50">{testingModelEndpoint === 'reranker' ? '检查中…' : '检查连接'}</button>
                      </div>
                    </div>
                  )}
                </section>

                <section className="space-y-3 rounded-xl border border-line bg-surface p-5">
                  <h3 className="text-[14px] font-medium text-ink">切片与检索参数</h3>
                  <div className="grid gap-3 sm:grid-cols-4">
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
                      <select
                        value={configDraft.retrievalMode}
                        onChange={(event) =>
                          setConfigDraft({
                            ...configDraft,
                            retrievalMode: event.target.value as RetrievalMode,
                          })
                        }
                        className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-2.5 text-[13px] text-ink outline-none"
                      >
                        <option value="hybrid">混合</option>
                        <option value="vector">向量</option>
                        <option value="keyword">关键词</option>
                      </select>
                    </label>
                  </div>
                </section>

                {canWrite && <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    disabled={isReindexing}
                    onClick={() => void handleReindex()}
                    className="flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3.5 text-[12.5px] text-ink transition-colors hover:bg-hover disabled:opacity-50"
                  >
                    <RefreshCw
                      size={13.5}
                      className={isReindexing ? 'animate-spin' : undefined}
                    />
                    <span>保存并重建当前库索引</span>
                  </button>

                  <button
                    type="button"
                    disabled={isSavingConfig}
                    onClick={() => void handleSaveConfig()}
                    className="flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-[13px] font-medium text-accent-fg disabled:opacity-50"
                  >
                    {isSavingConfig && <Loader2 size={13} className="animate-spin" />}
                    <span>保存策略</span>
                  </button>
                </div>}
              </fieldset>
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-1 items-center justify-center text-[13.5px] text-muted">
          {canWrite ? '请先创建一个知识库' : '当前工作区还没有知识库'}
        </div>
      )}
    </div>
  );
}
