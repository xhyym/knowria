import { AnimatePresence, motion } from 'framer-motion';
import {
  Settings2,
  ArrowDown,
  ArrowUpRight,
  BookmarkPlus,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileText,
  MessageSquare,
  Loader2,
  Paperclip,
  Pencil,
  Plus,
  RotateCcw,
  ShieldCheck,
  Square,
  Upload,
  Volume2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { Button, MessagePlugin } from 'tdesign-react';
import { notifyError } from '../../lib/notify';
import { getThemePack } from '../../themes/packs';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import type { ThemePackId } from '../../themes/types';
import type {
  ChatMessage,
  ChatThreadSummary,
  CitationItem,
  ComposerAttachment,
  DocumentChunk,
  HarnessMessageTrace,
  HarnessTaskMode,
  HarnessToolConfirmationRequest,
  KnowledgeBase,
  NoteSummary,
  KnowledgeDocument,
  McpServerRecord,
  RemoteModelInfo,
} from '../../types/workspace';
import { DocumentPreviewModal, type DocumentPreviewTab } from '../knowledge/DocumentPreviewModal';
import { MarkdownRenderer } from '../ui/MarkdownRenderer';
import { ChatComposer, readComposerFiles } from './ChatComposer';
import { CitationDrawer } from './CitationDrawer';
import { HarnessTraceCard } from './HarnessTraceCard';

interface ChatWorkspaceProps {
  messages: ChatMessage[];
  canWrite: boolean;
  isStreaming: boolean;
  draft: string;
  attachments: ComposerAttachment[];
  knowledgeBases: KnowledgeBase[];
  selectedKnowledgeBaseId: string | null;
  selectedKnowledgeBaseIds?: string[];
  linkedExtensions?: McpServerRecord[];
  disabledMcpServerIds?: string[];
  taskMode: HarnessTaskMode;
  ragOnly?: boolean;
  onToggleRagOnly?: (value: boolean) => void;
  availableModels: RemoteModelInfo[];
  selectedModel: string;
  activeCitations: CitationItem[];
  isCitationDrawerOpen: boolean;
  activeCitationIndex: number | null;
  pendingConfirmation: HarnessToolConfirmationRequest | null;
  messageTraces?: Record<string, HarnessMessageTrace>;
  onDraftChange: (value: string) => void;
  onSelectKnowledgeBase: (kbId: string | null) => void;
  onChangeKnowledgeBaseIds: (ids: string[]) => void;
  onToggleChatMcpServer?: (serverId: string) => void;
  onSelectTaskMode: (mode: HarnessTaskMode) => void;
  onSelectModel: (modelId: string) => void;
  onAddAttachments: (files: ComposerAttachment[]) => void;
  onRemoveAttachment: (index: number) => void;
  audioTranscriptionEnabled: boolean;
  onTranscribeAudio: (audio: Blob, fileName: string, signal?: AbortSignal) => Promise<string>;
  audioSpeechEnabled: boolean;
  onSynthesizeSpeech: (text: string, signal?: AbortSignal) => Promise<Blob>;
  isModelConfigured?: boolean;
  onOpenModelSettings?: () => void;
  onOpenSettings: () => void;
  onOpenExtensions?: () => void;
  onOpenKnowledgeBase: (tab?: 'documents' | 'retrieve' | 'config') => void;
  onOpenNotes: () => void;
  recentThreads?: ChatThreadSummary[];
  recentNotes?: NoteSummary[];
  onSelectThread?: (threadId: string) => void;
  onOpenNote?: (noteId: string) => void;
  onSaveAsNote: (message: ChatMessage) => Promise<boolean>;
  onInspectCitation: (citations: CitationItem[], index: number) => void;
  onCloseCitationDrawer: () => void;
  onDecideConfirmation: (decision: 'approved' | 'denied', rememberForThread?: boolean) => void;
  onRegenerateMessage?: (assistantMessageIndex: number) => void;
  themePackId: ThemePackId;
  showMascotPerch: boolean;
  onOpenWardrobe: () => void;
  onSubmit: (overrideText?: string) => void;
  onStopStreaming: () => void;
}

const SCENARIO_CHIPS: Array<{
  label: string;
  prompt: string;
  mode?: HarnessTaskMode;
  autoMountKb?: boolean;
}> = [
  {
    label: '精读总结重点',
    prompt: '请帮我精读当前资料，提炼出最核心的 3~5 个结论并标注来源。',
    mode: 'summary',
  },
  {
    label: '知识库找答案',
    prompt: '请结合我的知识库梳理相关资料，并用通俗的语言回答。',
    mode: 'answer',
    autoMountKb: true,
  },
  {
    label: '对比方案优缺点',
    prompt: '请对比资料中提到的不同方案，列出各自的优缺点和适用场景。',
    mode: 'research',
  },
  {
    label: '整理行动清单',
    prompt: '请把这些内容拆解成一份按优先级排序、可直接执行的行动清单。',
    mode: 'summary',
  },
];

function formatFeedDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const isToday = date.toDateString() === now.toDateString();
  if (isToday) {
    return date.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' });
  }
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

function getTimeGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 6) return '夜深了';
  if (hour < 12) return '上午好';
  if (hour < 14) return '中午好';
  if (hour < 18) return '下午好';
  return '晚上好';
}

async function copyTextToClipboard(value: string): Promise<void> {
  let clipboardError: unknown;
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch (error) {
      clipboardError = error;
    }
  }
  const textarea = document.createElement('textarea');
  textarea.value = value;
  textarea.setAttribute('readonly', '');
  textarea.setAttribute('aria-hidden', 'true');
  textarea.className = 'fixed -left-[9999px] top-0 opacity-0';
  document.body.append(textarea);
  textarea.select();
  try {
    if (!document.execCommand('copy')) {
      throw new Error('浏览器没有执行复制操作');
    }
  } catch (error) {
    throw new Error('复制到剪贴板失败，请检查浏览器权限', {
      cause: clipboardError ?? error,
    });
  } finally {
    textarea.remove();
  }
}

function ReasoningBlock({
  reasoning,
  isActivelyThinking,
  citationCount,
  onOpenCitations,
}: {
  reasoning: string;
  isActivelyThinking: boolean;
  citationCount: number;
  onOpenCitations?: () => void;
}) {
  const [expanded, setExpanded] = useState(isActivelyThinking);
  const [userToggled, setUserToggled] = useState(false);

  useEffect(() => {
    if (!userToggled) {
      setExpanded(isActivelyThinking);
    }
  }, [isActivelyThinking, userToggled]);

  return (
    <div className="mb-3 overflow-hidden rounded-2xl border border-line bg-subtle/55">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2">
        <button
          type="button"
          onClick={() => {
            setUserToggled(true);
            setExpanded((open) => !open);
          }}
          className="flex items-center gap-1.5 text-left text-body-sm font-medium text-secondary transition-colors hover:text-ink"
        >
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <span>{isActivelyThinking ? '正在深度思考…' : '思考过程'}</span>
          {isActivelyThinking && (
            <span className="h-2 w-2 animate-pulse rounded-full bg-brand" />
          )}
        </button>

        {citationCount > 0 && onOpenCitations && (
          <button
            type="button"
            onClick={onOpenCitations}
            className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2.5 py-0.5 text-label font-medium text-brand-fg transition-opacity hover:opacity-85"
          >
            <BookOpen size={11.5} />
            <span>已参考 {citationCount} 处原文</span>
          </button>
        )}
      </div>

      {expanded && (
        <div className="max-h-60 overflow-y-auto border-t border-line/80 px-4 py-3 text-body-sm leading-relaxed whitespace-pre-wrap text-secondary">
          {reasoning}
          {isActivelyThinking && (
            <span className="ml-0.5 inline-block h-3.5 w-[2px] animate-pulse bg-brand align-middle" />
          )}
        </div>
      )}
    </div>
  );
}

export function ChatWorkspace({
  messages,
  canWrite,
  isStreaming,
  draft,
  attachments,
  knowledgeBases,
  selectedKnowledgeBaseId,
  selectedKnowledgeBaseIds,
  linkedExtensions = [],
  disabledMcpServerIds = [],
  taskMode,
  ragOnly = false,
  onToggleRagOnly,
  availableModels,
  selectedModel,
  activeCitations,
  isCitationDrawerOpen,
  activeCitationIndex,
  pendingConfirmation,
  messageTraces,
  onDraftChange,
  onSelectKnowledgeBase,
  onChangeKnowledgeBaseIds,
  onToggleChatMcpServer,
  onSelectTaskMode,
  onSelectModel,
  onAddAttachments,
  onRemoveAttachment,
  audioTranscriptionEnabled,
  onTranscribeAudio,
  audioSpeechEnabled,
  onSynthesizeSpeech,
  isModelConfigured = true,
  onOpenModelSettings,
  onOpenSettings,
  onOpenExtensions,
  onOpenKnowledgeBase,
  onSaveAsNote,
  onInspectCitation,
  onCloseCitationDrawer,
  onDecideConfirmation,
  onRegenerateMessage,
  themePackId,
  showMascotPerch,
  onOpenWardrobe,
  onSubmit,
  onStopStreaming,
  recentThreads = [],
  recentNotes = [],
  onSelectThread,
  onOpenNote,
}: ChatWorkspaceProps) {
  const hasMascotForPack = getThemePack(themePackId).hasMascot;
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const bottomAnchorRef = useRef<HTMLDivElement>(null);
  const dragDepthRef = useRef(0);

  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [dropFeedback, setDropFeedback] = useState<string | null>(null);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copyFailedId, setCopyFailedId] = useState<string | null>(null);
  const [savedNoteId, setSavedNoteId] = useState<string | null>(null);
  const [savingNoteId, setSavingNoteId] = useState<string | null>(null);
  const [noteFailedId, setNoteFailedId] = useState<string | null>(null);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [loadingSpeechMessageId, setLoadingSpeechMessageId] = useState<string | null>(
    null,
  );
  const [speechFailedId, setSpeechFailedId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const speechControllerRef = useRef<AbortController | null>(null);
  const audioUrlRef = useRef<string | null>(null);

  // 用户消息内联编辑重发
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState('');

  // 从引用抽屉直连打开多格式文档预览弹窗
  const [previewDoc, setPreviewDoc] = useState<KnowledgeDocument | null>(null);
  const [previewTab, setPreviewTab] = useState<DocumentPreviewTab>('preview');
  const [previewReaderContent, setPreviewReaderContent] = useState('');
  const [previewReaderLoading, setPreviewReaderLoading] = useState(false);
  const [previewReaderError, setPreviewReaderError] = useState<string | null>(null);
  const [previewChunks, setPreviewChunks] = useState<DocumentChunk[]>([]);
  const [previewChunksLoading, setPreviewChunksLoading] = useState(false);
  const [previewHighlightChunkIndex, setPreviewHighlightChunkIndex] = useState<number | null>(null);

  const loadPreviewReader = async (docId: string) => {
    setPreviewReaderLoading(true);
    setPreviewReaderError(null);
    try {
      const res = await api.readDocument(docId);
      setPreviewDoc(res.document);
      setPreviewReaderContent(res.content ?? '');
    } catch (error) {
      setPreviewReaderError(error instanceof Error ? error.message : '读取文档正文失败');
    } finally {
      setPreviewReaderLoading(false);
    }
  };

  const handleOpenCitationPreview = async (citation: CitationItem) => {
    // 引用查看优先打开「切片」并定位到引用片段
    setPreviewTab('chunks');
    setPreviewHighlightChunkIndex(citation.chunkIndex);
    setPreviewReaderContent('');
    setPreviewReaderError(null);
    setPreviewChunks([]);
    // 先放一个轻量占位文档以便弹窗瞬时打开，随后用完整 DocumentReaderResult 替换
    setPreviewDoc({
      id: citation.documentId,
      knowledgeBaseId: citation.knowledgeBaseId,
      title: citation.documentTitle,
      sourceType: 'file',
      mimeType: 'application/octet-stream',
      sizeBytes: 0,
      status: 'ready',
      chunkCount: 0,
      folderPath: '',
      tags: [],
      summary: '',
      keywords: [],
      createdAt: '',
      updatedAt: '',
    });
    setPreviewChunksLoading(true);
    void api
      .listDocumentChunks(citation.documentId)
      .then((chunks) => setPreviewChunks(chunks))
      .catch(() => setPreviewChunks([]))
      .finally(() => setPreviewChunksLoading(false));
    await loadPreviewReader(citation.documentId);
  };

  const handleDownloadPreviewDoc = async (doc: KnowledgeDocument) => {
    try {
      const blob = await api.downloadDocumentSource(doc.id);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = doc.title;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      notifyError(error instanceof Error ? error.message : '下载原件失败', error);
    }
  };

  const handleExportConversationMarkdown = () => {
    if (messages.length === 0) return;
    const lines: string[] = ['# Knowria 对话记录', ''];
    for (const msg of messages) {
      if (msg.role === 'user') {
        lines.push(`## 提问\n\n${msg.content}\n`);
      } else {
        lines.push(`## 回答${msg.model ? `（${msg.model}）` : ''}\n\n${msg.content}\n`);
        if (msg.citations && msg.citations.length > 0) {
          lines.push('**参考来源：**');
          for (const cit of msg.citations) {
            lines.push(`- [${cit.index}] ${cit.documentTitle}（片段 #${cit.chunkIndex + 1}）`);
          }
          lines.push('');
        }
      }
      lines.push('---\n');
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `knowria-chat-${new Date().toISOString().slice(0, 10)}.md`;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    void MessagePlugin.success({ content: '已导出对话为 Markdown', duration: 2200 });
  };

  const selectedKb =
    knowledgeBases.find((kb) => kb.id === selectedKnowledgeBaseId) ?? null;
  const selectedKbBadges = knowledgeBases.filter((kb) => (selectedKnowledgeBaseIds ?? (selectedKnowledgeBaseId ? [selectedKnowledgeBaseId] : [])).includes(kb.id));

  const lastMessage = messages[messages.length - 1];
  const scrollSignal = `${messages.length}:${lastMessage?.content.length ?? 0}:${lastMessage?.reasoning?.length ?? 0}`;

  useEffect(() => {
    if (!showScrollToBottom) {
      bottomAnchorRef.current?.scrollIntoView({
        behavior: isStreaming ? 'auto' : 'smooth',
      });
    }
  }, [scrollSignal, isStreaming, showScrollToBottom]);

  useEffect(
    () => () => {
      speechControllerRef.current?.abort();
      audioRef.current?.pause();
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    },
    [],
  );

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollToBottom(distanceFromBottom > 150);
  };

  const scrollToBottom = () => {
    setShowScrollToBottom(false);
    bottomAnchorRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  // 全对话区域拖放文件处理
  const handleDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (!canWrite || !event.dataTransfer?.types?.includes('Files')) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setIsDraggingFile(true);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!canWrite || !event.dataTransfer?.types?.includes('Files')) return;
    event.preventDefault();
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!canWrite) return;
    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingFile(false);
    }
  };

  const handleDrop = async (event: DragEvent<HTMLDivElement>) => {
    if (!canWrite) return;
    event.preventDefault();
    dragDepthRef.current = 0;
    setIsDraggingFile(false);
    const files = event.dataTransfer?.files;
    if (!files || files.length === 0) return;
    const { loaded, feedback } = await readComposerFiles(files, attachments);
    if (loaded.length > 0) onAddAttachments(loaded);
    setDropFeedback(feedback);
    if (feedback) {
      window.setTimeout(() => setDropFeedback(null), 4500);
    }
  };

  const handleCopy = async (message: ChatMessage) => {
    setCopyFailedId(null);
    try {
      await copyTextToClipboard(message.content);
      setCopiedId(message.id);
      window.setTimeout(
        () => setCopiedId((currentId) => (currentId === message.id ? null : currentId)),
        1500,
      );
    } catch {
      setCopyFailedId(message.id);
      window.setTimeout(
        () =>
          setCopyFailedId((currentId) => (currentId === message.id ? null : currentId)),
        3000,
      );
    }
  };

  const handleSaveNoteClick = async (message: ChatMessage) => {
    if (!canWrite || savingNoteId) return;
    setNoteFailedId(null);
    setSavingNoteId(message.id);
    try {
      if (await onSaveAsNote(message)) {
        setSavedNoteId(message.id);
        window.setTimeout(
          () =>
            setSavedNoteId((currentId) =>
              currentId === message.id ? null : currentId,
            ),
          1800,
        );
      } else {
        setNoteFailedId(message.id);
      }
    } catch {
      setNoteFailedId(message.id);
    } finally {
      setSavingNoteId(null);
    }
  };

  const stopSpeech = (): void => {
    speechControllerRef.current?.abort();
    speechControllerRef.current = null;
    audioRef.current?.pause();
    audioRef.current = null;
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    audioUrlRef.current = null;
    setSpeakingMessageId(null);
    setLoadingSpeechMessageId(null);
  };

  const handleSpeak = async (message: ChatMessage): Promise<void> => {
    if (speakingMessageId === message.id) {
      stopSpeech();
      return;
    }
    stopSpeech();
    setSpeechFailedId(null);
    const controller = new AbortController();
    speechControllerRef.current = controller;
    setSpeakingMessageId(message.id);
    setLoadingSpeechMessageId(message.id);
    try {
      const audioBlob = await onSynthesizeSpeech(message.content, controller.signal);
      if (controller.signal.aborted || speechControllerRef.current !== controller) return;
      const audioUrl = URL.createObjectURL(audioBlob);
      const player = new Audio(audioUrl);
      audioUrlRef.current = audioUrl;
      audioRef.current = player;
      setLoadingSpeechMessageId(null);
      player.onended = () => {
        if (speechControllerRef.current !== controller) return;
        stopSpeech();
      };
      player.onerror = () => {
        if (speechControllerRef.current !== controller) return;
        stopSpeech();
        setSpeechFailedId(message.id);
      };
      await player.play();
    } catch {
      if (controller.signal.aborted) return;
      stopSpeech();
      setSpeechFailedId(message.id);
    }
  };

  const handleScenarioClick = (chip: (typeof SCENARIO_CHIPS)[number]) => {
    if (chip.mode) {
      onSelectTaskMode(chip.mode);
    }
    if (chip.autoMountKb && !selectedKnowledgeBaseId && knowledgeBases[0]) {
      onSelectKnowledgeBase(knowledgeBases[0].id);
      onDraftChange(chip.prompt);
      return;
    }
    onDraftChange(chip.prompt);
  };

  const dropOverlay = (
    <AnimatePresence>
      {isDraggingFile && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="pointer-events-none absolute inset-3 z-40 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-brand bg-canvas/88 backdrop-blur-sm"
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-soft text-brand-fg">
            <Upload size={22} />
          </span>
          <p className="mt-3 text-body-lg font-medium text-ink">
            松开即可附加文件到本次对话
          </p>
          <p className="mt-1 text-body-sm text-muted">
            支持 Markdown / TXT / JSON / CSV 与代码文本（单文件 ≤ 300 KB）
          </p>
        </motion.div>
      )}
    </AnimatePresence>
  );

  // 空对话态：LobeHub 式松弛工作台 —— 左对齐问候 + 大输入框 + 轻快捷词 + 最近会话/笔记信息流
  if (messages.length === 0) {
    const featuredKbs = knowledgeBases.slice(0, 3);
    const hasAnyDocs = knowledgeBases.some((kb) => kb.documentCount > 0);
    const feedItems = [
      ...recentThreads.slice(0, 6).map((t) => ({
        id: `thread-${t.id}`,
        kind: 'thread' as const,
        targetId: t.id,
        title: t.title || '未命名对话',
        preview: '继续这段对话，上下文与引用会自动恢复',
        updatedAt: t.updatedAt,
      })),
      ...recentNotes.slice(0, 6).map((n) => ({
        id: `note-${n.id}`,
        kind: 'note' as const,
        targetId: n.id,
        title: n.title || '无标题笔记',
        preview: (n.contentPreview || '打开笔记继续编辑').replace(/\s+/g, ' ').trim(),
        updatedAt: n.updatedAt,
      })),
    ]
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .slice(0, 7);

    return (
      <div
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={(event) => void handleDrop(event)}
        className="hero-aura relative min-h-0 flex-1 overflow-y-auto px-6 pt-6 pb-12 sm:px-10 md:pt-8 lg:px-14 xl:px-20"
      >
        {dropOverlay}

        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, ease: 'easeOut' }}
          className="mx-auto w-full max-w-[920px] xl:max-w-[1040px] 2xl:max-w-[1120px]"
        >
          {/* 顶部小品牌行 + 轻提示胶囊 */}
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <img src="/knowria-app-icon.svg" alt="Knowria" className="h-7 w-7 rounded-lg shadow-sm" />
              <span className="text-body-lg font-semibold tracking-[-0.01em] text-ink">Knowria</span>
            </div>
            <div className="hidden items-center rounded-full border border-line bg-surface/80 px-3.5 py-1.5 text-body-sm text-secondary shadow-[0_2px_10px_rgba(24,24,43,0.02)] sm:flex">
              今天想读点什么、写点什么？
            </div>
          </div>

          {/* 大问候语（左对齐、紧字距，不放副标题抢视觉） */}
          <h1
            className={
              showMascotPerch && hasMascotForPack
                ? 'mt-8 mb-10 text-[28px] font-semibold tracking-[-0.025em] text-ink sm:text-[30px]'
                : 'mt-5 text-[28px] font-semibold tracking-[-0.025em] text-ink sm:text-[30px]'
            }
          >
            {getTimeGreeting()}
          </h1>

          {canWrite && !isModelConfigured ? (
            <div className="mb-3.5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand/20 bg-brand-soft/35 px-4 py-3">
              <div className="min-w-0">
                <p className="text-body-sm font-medium text-ink">开始对话前，先连接你的模型服务</p>
                <p className="mt-0.5 text-caption text-muted">填入模型网关地址和 API Key 即可使用，密钥仅加密保存在本机。</p>
              </div>
              <button
                type="button"
                onClick={() => (onOpenModelSettings ?? onOpenSettings)()}
                className="mc-btn mc-btn-primary mc-btn-sm shrink-0"
              >
                <Settings2 size={13} />
                <span>去配置模型</span>
              </button>
            </div>
          ) : null}

          {canWrite ? (
            <ChatComposer
              autoFocus
              spacious
              placeholder="问点什么，或挂载知识库开始溯源阅读…"
              value={draft}
              isStreaming={isStreaming}
              attachments={attachments}
              knowledgeBases={knowledgeBases}
              selectedKnowledgeBaseId={selectedKnowledgeBaseId}
              selectedKnowledgeBaseIds={selectedKnowledgeBaseIds}
              linkedExtensions={linkedExtensions}
              disabledMcpServerIds={disabledMcpServerIds}
              taskMode={taskMode}
              ragOnly={ragOnly}
              onToggleRagOnly={onToggleRagOnly}
              availableModels={availableModels}
              selectedModel={selectedModel}
              externalFeedback={dropFeedback}
              onChange={onDraftChange}
              onChangeKnowledgeBaseIds={onChangeKnowledgeBaseIds}
              onToggleChatMcpServer={onToggleChatMcpServer}
              onSelectTaskMode={onSelectTaskMode}
              onSelectModel={onSelectModel}
              onAddAttachments={onAddAttachments}
              onRemoveAttachment={onRemoveAttachment}
              audioTranscriptionEnabled={audioTranscriptionEnabled}
              onTranscribeAudio={onTranscribeAudio}
              onOpenSettings={onOpenSettings}
              onOpenExtensions={onOpenExtensions}
              themePackId={themePackId}
              showMascotPerch={showMascotPerch}
              onOpenWardrobe={onOpenWardrobe}
              onSubmit={() => onSubmit()}
              onStopStreaming={onStopStreaming}
            />
          ) : (
            <div
              role="status"
              className="rounded-2xl border border-line bg-surface px-5 py-4 text-body text-muted"
            >
              当前空间为只读成员，你可以浏览已有对话、资料与笔记，无法发起新提问。
            </div>
          )}

          {/* 轻量快捷词：文字链接式，不用 4 张彩色卡片抢视觉 */}
          {canWrite && (
            <div className="mt-3.5 flex flex-wrap items-center gap-x-4 gap-y-2">
              {SCENARIO_CHIPS.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  onClick={() => handleScenarioClick(chip)}
                  className="group inline-flex items-center gap-1 text-body-sm text-muted transition-colors hover:text-ink"
                >
                  <span>{chip.label}</span>
                  <ArrowUpRight size={12.5} className="opacity-40 transition-all group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:opacity-100" />
                </button>
              ))}
              <span className="text-line-strong">|</span>
              {featuredKbs.map((kb) => {
                const currentIds = selectedKnowledgeBaseIds ?? (selectedKnowledgeBaseId ? [selectedKnowledgeBaseId] : []);
                const isMounted = currentIds.includes(kb.id);
                return (
                  <button
                    key={kb.id}
                    type="button"
                    onClick={() =>
                      onChangeKnowledgeBaseIds(isMounted ? currentIds.filter(id => id !== kb.id) : [...currentIds, kb.id].slice(0, 5))
                    }
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-body-sm transition-colors',
                      isMounted ? 'bg-brand-soft font-medium text-brand-fg' : 'text-muted hover:bg-hover hover:text-ink',
                    )}
                  >
                    <BookOpen size={12.5} />
                    <span className="max-w-[120px] truncate">{kb.name}</span>
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => onOpenKnowledgeBase('documents')}
                className="inline-flex items-center gap-1 text-body-sm text-muted transition-colors hover:text-ink"
              >
                <Plus size={12.5} />
                <span>{hasAnyDocs ? '资料库' : '导入资料'}</span>
              </button>
            </div>
          )}

          {/* 最近会话与笔记信息流（LobeHub Recent topics 质感） */}
          <div className="mt-9">
            <div className="flex items-center gap-2 pb-2">
              <span className="text-body font-semibold text-secondary">最近动态</span>
              {feedItems.length > 0 && (
                <span className="rounded-md bg-subtle px-1.5 py-0.5 text-caption font-medium tabular-nums text-muted">
                  {feedItems.length}
                </span>
              )}
            </div>

            {feedItems.length > 0 ? (
              <div className="divide-y divide-line/60">
                {feedItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      if (item.kind === 'thread') onSelectThread?.(item.targetId);
                      else onOpenNote?.(item.targetId);
                    }}
                    className="group flex w-full items-start gap-3.5 py-3.5 text-left transition-colors hover:bg-hover/40"
                  >
                    <span
                      className={cn(
                        'mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-transform group-hover:scale-105',
                        item.kind === 'thread'
                          ? 'bg-brand-soft text-brand-fg'
                          : 'bg-[#f7efe2] text-[#b57023] dark:bg-amber-500/14 dark:text-amber-300',
                      )}
                    >
                      {item.kind === 'thread' ? <MessageSquare size={16} strokeWidth={1.8} /> : <FileText size={16} strokeWidth={1.8} />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-4">
                        <span className="truncate text-body-lg font-semibold text-ink">{item.title}</span>
                        <span className="shrink-0 text-body-sm tabular-nums text-muted">{formatFeedDate(item.updatedAt)}</span>
                      </div>
                      <p className="mt-1 line-clamp-1 text-body-sm text-muted">{item.preview}</p>
                    </div>
                  </button>
                ))}
              </div>
            ) : (
              <p className="py-3 text-body-sm text-muted">
                还没有最近记录。输入第一个问题，或到知识库导入资料开始整理。
              </p>
            )}
          </div>
        </motion.div>
      </div>
    );
  }

  // 对话流视图
  return (
    <div
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={(event) => void handleDrop(event)}
      className="relative flex min-h-0 flex-1 overflow-hidden"
    >
      {dropOverlay}

      <div className="relative flex min-w-0 flex-1 flex-col">
        {/* 顶部轻量操作条（导出 Markdown） */}
        <div className="flex shrink-0 items-center justify-between border-b border-line/60 bg-canvas px-5 py-2 sm:px-8">
          <div className="flex items-center gap-2 text-caption text-muted">
            {selectedKbBadges.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {selectedKbBadges.map((kb) => (
                  <span key={kb.id} className="inline-flex items-center gap-1.5 rounded-md bg-subtle px-2 py-0.5 text-micro font-medium text-ink">
                    <BookOpen size={11.5} className="text-secondary" />
                    <span>{kb.name}</span>
                  </span>
                ))}
              </div>
            ) : (
              <span>工作区对话</span>
            )}
            <span>·</span>
            <span className="tabular-nums">{messages.length} 条消息</span>
          </div>
          <button
            type="button"
            onClick={handleExportConversationMarkdown}
            className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-caption text-secondary transition-colors hover:border-line-strong hover:text-ink"
          >
            <Download size={12.5} />
            <span>导出对话</span>
          </button>
        </div>

        <div
          ref={scrollContainerRef}
          onScroll={handleScroll}
          className="min-h-0 flex-1 overflow-y-auto px-5 py-7 sm:px-8"
        >
          <div className="mx-auto max-w-[760px] space-y-8">
            {messages.map((message, messageIdx) => {
              const isStreamingCurrent =
                isStreaming &&
                message.role === 'assistant' &&
                messageIdx === messages.length - 1;
              const isActivelyThinking =
                isStreamingCurrent && Boolean(message.reasoning) && !message.content;
              const citationCount = message.citations?.length ?? 0;
              const messageTrace = messageTraces?.[message.id];

              if (message.role === 'user') {
                const isEditingThis = editingMessageId === message.id;
                return (
                  <div key={message.id} className="group/user flex justify-end">
                    <div className={cn('space-y-2', isEditingThis ? 'w-full max-w-[88%]' : 'max-w-[82%]')}>
                      {(message.knowledgeBaseName || (message.knowledgeBaseIds && message.knowledgeBaseIds.length > 0) ||
                        (message.attachments && message.attachments.length > 0)) && (
                        <div className="flex flex-wrap justify-end gap-1.5">
                          {(message.knowledgeBaseNames && message.knowledgeBaseNames.length > 0
                            ? message.knowledgeBaseNames
                            : (message.knowledgeBaseIds ?? (message.knowledgeBaseId ? [message.knowledgeBaseId] : []))
                              .map(kbId => knowledgeBases.find(k => k.id === kbId)?.name || message.knowledgeBaseName || '知识库')
                          ).map((kbLabel, kbIdx) => (
                            <span key={`${kbLabel}-${kbIdx}`} className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-0.5 text-micro font-medium text-secondary">
                              <BookOpen size={11} />
                              <span>{kbLabel}</span>
                            </span>
                          ))}
                          {message.attachments?.map((fileName, index) => (
                            <span
                              key={`${fileName}-${index}`}
                              className="inline-flex items-center gap-1 rounded-md border border-line bg-subtle px-2 py-0.5 text-micro text-secondary"
                            >
                              <Paperclip size={11} />
                              <span>{fileName}</span>
                            </span>
                          ))}
                        </div>
                      )}
                      {isEditingThis ? (
                        <div className="rounded-2xl border border-line-strong bg-surface p-3 shadow-sm">
                          <textarea
                            autoFocus
                            rows={Math.max(2, Math.min(8, Math.ceil(editingDraft.length / 44)))}
                            value={editingDraft}
                            onChange={(event) => setEditingDraft(event.target.value)}
                            onKeyDown={(event) => {
                              if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && editingDraft.trim()) {
                                event.preventDefault();
                                const nextText = editingDraft.trim();
                                setEditingMessageId(null);
                                onSubmit(nextText);
                              } else if (event.key === 'Escape') {
                                setEditingMessageId(null);
                              }
                            }}
                            className="w-full resize-y bg-transparent text-body leading-relaxed text-ink outline-none"
                          />
                          <div className="mt-2 flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingMessageId(null)}
                              className="inline-flex h-7 items-center rounded-lg px-2.5 text-caption text-secondary hover:bg-hover hover:text-ink"
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              disabled={!editingDraft.trim() || isStreaming}
                              onClick={() => {
                                const nextText = editingDraft.trim();
                                if (!nextText) return;
                                setEditingMessageId(null);
                                onSubmit(nextText);
                              }}
                              className="inline-flex h-7 items-center rounded-lg bg-accent px-3 text-caption font-medium text-accent-fg transition-opacity hover:opacity-90 disabled:opacity-45"
                            >
                              重新发送
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start justify-end gap-1.5">
                          {canWrite && !isStreaming && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingMessageId(message.id);
                                setEditingDraft(message.content);
                              }}
                              title="编辑并重新发送"
                              aria-label="编辑并重新发送"
                              className="mt-2 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted opacity-0 transition-opacity hover:bg-hover hover:text-ink group-hover/user:opacity-100"
                            >
                              <Pencil size={13} />
                            </button>
                          )}
                          <div className="rounded-2xl rounded-br-sm bg-user-bubble px-4 py-3 text-body-lg leading-relaxed whitespace-pre-wrap text-ink">
                            {message.content}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              }

              return (
                <div key={message.id} className="group flex items-start gap-3.5">
                  <img
                    src="/knowria-app-icon.svg"
                    alt="Knowria"
                    className="mt-0.5 h-7.5 w-7.5 shrink-0 rounded-xl shadow-accent"
                  />

                  <div className="min-w-0 flex-1">
                    {/* Harness 实时可折叠执行轨迹卡片（检索 / 工具调用 / 模型路由 / 引用校验） */}
                    {messageTrace && messageTrace.steps.length > 0 && (
                      <HarnessTraceCard trace={messageTrace} isStreaming={isStreamingCurrent} />
                    )}

                    {/* 深度思考折叠块 / 已参考来源胶囊 */}
                    {message.reasoning ? (
                      <ReasoningBlock
                        reasoning={message.reasoning}
                        isActivelyThinking={isActivelyThinking}
                        citationCount={citationCount}
                        onOpenCitations={
                          citationCount > 0
                            ? () =>
                                onInspectCitation(
                                  message.citations ?? [],
                                  message.citations?.[0]?.index ?? 1,
                                )
                            : undefined
                        }
                      />
                    ) : citationCount > 0 ? (
                      <div className="mb-3">
                        <button
                          type="button"
                          onClick={() =>
                            onInspectCitation(
                              message.citations ?? [],
                              message.citations?.[0]?.index ?? 1,
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-caption text-secondary transition-colors hover:border-line-strong hover:text-ink"
                        >
                          <BookOpen size={12.5} className="text-secondary" />
                          <span>已参考 {citationCount} 处原文片段</span>
                          <ChevronRight size={12.5} />
                        </button>
                      </div>
                    ) : null}

                    {message.content ? (
                      <MarkdownRenderer
                        content={message.content}
                        citations={message.citations}
                        isStreaming={isStreamingCurrent}
                        onCitationClick={(index) =>
                          onInspectCitation(message.citations ?? [], index)
                        }
                      />
                    ) : isStreamingCurrent && !message.reasoning ? (
                      <div className="inline-flex items-center gap-2 rounded-xl border border-line bg-surface px-3.5 py-2 text-body-sm text-secondary">
                        <Loader2 size={14} className="animate-spin text-ink" />
                        <span>
                          {selectedKb
                            ? `正在翻阅「${selectedKb.name}」并组织回答…`
                            : '正在思考并组织回答…'}
                        </span>
                      </div>
                    ) : null}

                    {/* 底部紧凑参考来源胶囊 */}
                    {citationCount > 0 && message.content && (
                      <div className="mt-4 flex flex-wrap items-center gap-1.5">
                        {message.citations?.map((citation) => (
                          <button
                            key={`${message.id}-cit-${citation.index}`}
                            type="button"
                            onClick={() =>
                              onInspectCitation(message.citations ?? [], citation.index)
                            }
                            className="inline-flex max-w-[260px] items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-caption text-secondary transition-colors hover:border-line-strong hover:text-ink"
                          >
                            <span className="inline-flex h-4 min-w-[16px] shrink-0 items-center justify-center rounded bg-accent px-1 text-micro font-semibold tabular-nums text-accent-fg">
                              {citation.index}
                            </span>
                            <span className="truncate">{citation.documentTitle}</span>
                          </button>
                        ))}
                      </div>
                    )}

                    {/* 极简统一回答操作栏 */}
                    {message.content && !isStreamingCurrent && (
                      <div className="mt-3 flex flex-wrap items-center gap-1 opacity-80 transition-opacity group-hover:opacity-100">
                        <button
                          type="button"
                          onClick={() => void handleCopy(message)}
                          className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-caption text-secondary transition-colors hover:bg-hover hover:text-ink"
                        >
                          {copiedId === message.id ? (
                            <Check size={13} className="text-emerald-600" />
                          ) : (
                            <Copy size={13} />
                          )}
                          <span>
                            {copiedId === message.id
                              ? '已复制'
                              : copyFailedId === message.id
                                ? '复制失败'
                                : '复制'}
                          </span>
                        </button>

                        {canWrite && onRegenerateMessage && (
                          <button
                            type="button"
                            disabled={isStreaming}
                            onClick={() => onRegenerateMessage(messageIdx)}
                            className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-caption text-secondary transition-colors hover:bg-hover hover:text-ink disabled:opacity-45"
                          >
                            <RotateCcw size={13} />
                            <span>重新生成</span>
                          </button>
                        )}

                        {audioSpeechEnabled && (
                          <button
                            type="button"
                            onClick={() => void handleSpeak(message)}
                            className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-caption text-secondary transition-colors hover:bg-hover hover:text-ink"
                          >
                            {loadingSpeechMessageId === message.id ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : speakingMessageId === message.id ? (
                              <Square size={11.5} fill="currentColor" />
                            ) : (
                              <Volume2 size={13} />
                            )}
                            <span>
                              {speechFailedId === message.id
                                ? '朗读失败'
                                : loadingSpeechMessageId === message.id
                                  ? '生成语音'
                                  : speakingMessageId === message.id
                                    ? '停止'
                                    : '朗读'}
                            </span>
                          </button>
                        )}

                        {canWrite && (
                          <button
                            type="button"
                            disabled={savingNoteId !== null}
                            onClick={() => void handleSaveNoteClick(message)}
                            className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-caption text-secondary transition-colors hover:bg-hover hover:text-ink disabled:opacity-45"
                          >
                            {savedNoteId === message.id ? (
                              <Check size={13} className="text-emerald-600" />
                            ) : savingNoteId === message.id ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : (
                              <BookmarkPlus size={13} />
                            )}
                            <span>
                              {savedNoteId === message.id
                                ? '已存为笔记'
                                : savingNoteId === message.id
                                  ? '保存中'
                                  : noteFailedId === message.id
                                    ? '保存失败'
                                    : '存为笔记'}
                            </span>
                          </button>
                        )}

                        {message.model && (
                          <span className="ml-auto rounded-md bg-subtle px-2 py-0.5 text-micro text-muted">
                            {message.model}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            <div ref={bottomAnchorRef} />
          </div>
        </div>

        {/* 悬浮「回到底部」按钮 */}
        <AnimatePresence>
          {showScrollToBottom && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              className="pointer-events-none absolute right-0 bottom-[168px] left-0 z-20 flex justify-center"
            >
              <button
                type="button"
                onClick={scrollToBottom}
                className="popover-shadow pointer-events-auto inline-flex h-8 items-center gap-1.5 rounded-full border border-line bg-elevated px-3.5 text-body-sm font-medium text-secondary transition-colors hover:border-brand/40 hover:text-brand-fg"
              >
                <ArrowDown size={13.5} />
                <span>回到底部</span>
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* 底部固定输入框 */}
        <div
          className={
            showMascotPerch && hasMascotForPack
              ? 'shrink-0 bg-gradient-to-t from-canvas via-canvas to-canvas/85 px-5 pt-10 pb-5 sm:px-8'
              : 'shrink-0 bg-gradient-to-t from-canvas via-canvas to-canvas/85 px-5 pt-2 pb-5 sm:px-8'
          }
        >
          <div className="mx-auto max-w-[760px]">
            {canWrite && pendingConfirmation && (() => {
              const isExternalMcp = pendingConfirmation.toolName.startsWith('mcp_');
              const summaryLines = pendingConfirmation.summary.split('\n');
              const headline = isExternalMcp ? summaryLines[0] : null;
              const payloadBody = isExternalMcp
                ? summaryLines.slice(1).join('\n').replace(/^参数：\s*/u, '').trim()
                : pendingConfirmation.summary;
              return (
                <section
                  aria-labelledby="harness-confirmation-title"
                  className="mb-3 overflow-hidden rounded-2xl border border-amber-400/50 bg-amber-50/80 shadow-sm dark:border-amber-800/70 dark:bg-amber-950/30"
                >
                  <div className="flex items-start gap-3 px-4 pt-4">
                    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200">
                      <ShieldCheck size={17} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2
                          id="harness-confirmation-title"
                          className="text-body font-semibold text-ink"
                        >
                          {isExternalMcp ? '外部 MCP 扩展请求执行工具' : 'Knowria 请求执行写入操作'}
                        </h2>
                        {isExternalMcp && (
                          <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-micro font-medium text-amber-800 dark:text-amber-200">
                            外部工具确认
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-body-sm text-secondary">
                        {headline || '请核对以下内容，批准后将继续执行。'}
                      </p>
                    </div>
                  </div>
                  <pre className={cn(
                    'mx-4 my-3 max-h-48 overflow-auto rounded-xl border border-amber-200/80 bg-white/85 px-3.5 py-3 leading-6 whitespace-pre-wrap break-words text-ink dark:border-amber-900/70 dark:bg-black/25',
                    isExternalMcp ? 'font-mono text-caption' : 'font-sans text-body-sm',
                  )}>
                    {payloadBody || '{}'}
                  </pre>
                  {pendingConfirmation.error && (
                    <p role="alert" className="mx-4 mb-3 text-body-sm text-red-600">
                      {pendingConfirmation.error}
                    </p>
                  )}
                  <div className="flex justify-end gap-2 px-4 pb-4">
                    <Button
                      variant="outline"
                      size="small"
                      disabled={pendingConfirmation.decision !== null}
                      loading={pendingConfirmation.decision === 'denied'}
                      onClick={() => onDecideConfirmation('denied')}
                    >
                      拒绝
                    </Button>
                    {isExternalMcp && (
                      <Button
                        variant="outline"
                        size="small"
                        disabled={pendingConfirmation.decision !== null}
                        title="本次对话后续调用该扩展的写操作不再弹确认（重启或新开会话失效）"
                        onClick={() => onDecideConfirmation('approved', true)}
                      >
                        本会话自动执行
                      </Button>
                    )}
                    <Button
                      theme="primary"
                      size="small"
                      disabled={pendingConfirmation.decision !== null}
                      loading={pendingConfirmation.decision === 'approved'}
                      onClick={() => onDecideConfirmation('approved', false)}
                    >
                      {isExternalMcp ? '允许本次' : '确认写入'}
                    </Button>
                  </div>
                </section>
              );
            })()}

            {canWrite ? (
              <ChatComposer
                value={draft}
                isStreaming={isStreaming}
                attachments={attachments}
                knowledgeBases={knowledgeBases}
                selectedKnowledgeBaseId={selectedKnowledgeBaseId}
                selectedKnowledgeBaseIds={selectedKnowledgeBaseIds}
                linkedExtensions={linkedExtensions}
                disabledMcpServerIds={disabledMcpServerIds}
                taskMode={taskMode}
                ragOnly={ragOnly}
                onToggleRagOnly={onToggleRagOnly}
                availableModels={availableModels}
                selectedModel={selectedModel}
                externalFeedback={dropFeedback}
                placeholder="继续提问，敲 @ 切换知识库…"
                onChange={onDraftChange}
                onChangeKnowledgeBaseIds={onChangeKnowledgeBaseIds}
                onToggleChatMcpServer={onToggleChatMcpServer}
                onSelectTaskMode={onSelectTaskMode}
                onSelectModel={onSelectModel}
                onAddAttachments={onAddAttachments}
                onRemoveAttachment={onRemoveAttachment}
                audioTranscriptionEnabled={audioTranscriptionEnabled}
                onTranscribeAudio={onTranscribeAudio}
                onOpenSettings={onOpenSettings}
              onOpenExtensions={onOpenExtensions}
                themePackId={themePackId}
                showMascotPerch={showMascotPerch}
                onOpenWardrobe={onOpenWardrobe}
                onSubmit={() => onSubmit()}
                onStopStreaming={onStopStreaming}
              />
            ) : (
              <div
                role="status"
                className="rounded-2xl border border-line bg-surface px-4 py-3 text-center text-body text-muted"
              >
                当前拥有只读权限，可以查看对话与参考来源，无法发送新消息。
              </div>
            )}
          </div>
        </div>
      </div>

      <AnimatePresence>
        {isCitationDrawerOpen && activeCitations.length > 0 && (
          <CitationDrawer
            key="citation-drawer"
            citations={activeCitations}
            activeIndex={activeCitationIndex}
            onSelectIndex={(index) => onInspectCitation(activeCitations, index)}
            onPreviewDocument={(citation) => void handleOpenCitationPreview(citation)}
            onClose={onCloseCitationDrawer}
          />
        )}
      </AnimatePresence>

      {/* 对话引用直连的多格式文档预览弹窗 */}
      <DocumentPreviewModal
        document={previewDoc}
        activeTab={previewTab}
        onTabChange={setPreviewTab}
        onClose={() => {
          setPreviewDoc(null);
          setPreviewHighlightChunkIndex(null);
        }}
        readerContent={previewReaderContent}
        readerLoading={previewReaderLoading}
        readerError={previewReaderError}
        onReloadReader={(docId) => void loadPreviewReader(docId)}
        onDownloadDocument={(doc) => void handleDownloadPreviewDoc(doc)}
        canWrite={false}
        chunksPanel={
          previewChunksLoading ? (
            <div role="status" className="flex items-center justify-center gap-2 py-12 text-body-sm text-muted">
              <Loader2 size={15} className="animate-spin" />
              <span>正在读取文档切片…</span>
            </div>
          ) : previewChunks.length === 0 ? (
            <p className="py-12 text-center text-body-sm text-muted">暂无可预览的切片。</p>
          ) : (
            <div className="space-y-3">
              {previewChunks.map((chunk) => {
                const isHighlighted = previewHighlightChunkIndex === chunk.chunkIndex;
                return (
                  <div
                    key={chunk.id}
                    ref={isHighlighted ? (el) => {
                      if (el && previewChunks.length > 0) {
                        requestAnimationFrame(() => {
                          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        });
                      }
                    } : undefined}
                    className={cn(
                      'rounded-xl border p-4 text-body-sm leading-relaxed text-secondary',
                      isHighlighted
                        ? 'border-ink/45 bg-surface shadow-sm ring-1 ring-ink/15'
                        : 'border-line bg-surface',
                    )}
                  >
                    <div className="mb-1.5 flex items-center justify-between text-caption tabular-nums text-muted">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium text-ink">切片 #{chunk.chunkIndex + 1}</span>
                        {isHighlighted && (
                          <span className="rounded bg-ink/10 px-1.5 py-0.5 text-micro font-medium text-ink">
                            引用出处
                          </span>
                        )}
                      </div>
                      <span>约 {chunk.tokenEstimate} tokens</span>
                    </div>
                    <div className="whitespace-pre-wrap break-words">{chunk.content}</div>
                  </div>
                );
              })}
            </div>
          )
        }
      />
    </div>
  );
}
