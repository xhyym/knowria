import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowDown,
  ArrowUpRight,
  BookmarkPlus,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileSearch,
  FileText,
  GitCompare,
  ListChecks,
  Loader2,
  Paperclip,
  Plus,
  RotateCcw,
  ShieldCheck,
  Square,
  Upload,
  Volume2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { Button, Tag } from 'tdesign-react';
import { cn } from '../../lib/cn';
import type { ThemePackId } from '../../themes/types';
import type {
  ChatMessage,
  CitationItem,
  ComposerAttachment,
  HarnessTaskMode,
  HarnessToolConfirmationRequest,
  KnowledgeBase,
  RemoteModelInfo,
} from '../../types/workspace';
import { KnowledgeBaseIcon } from '../icons/KnowledgeBaseIcon';
import { MarkdownRenderer } from '../ui/MarkdownRenderer';
import { ChatComposer, readComposerFiles } from './ChatComposer';
import { CitationDrawer } from './CitationDrawer';

interface ChatWorkspaceProps {
  messages: ChatMessage[];
  canWrite: boolean;
  isStreaming: boolean;
  draft: string;
  attachments: ComposerAttachment[];
  knowledgeBases: KnowledgeBase[];
  selectedKnowledgeBaseId: string | null;
  ragOnly: boolean;
  enableThinking: boolean;
  taskMode: HarnessTaskMode;
  availableModels: RemoteModelInfo[];
  selectedModel: string;
  activeCitations: CitationItem[];
  isCitationDrawerOpen: boolean;
  activeCitationIndex: number | null;
  pendingConfirmation: HarnessToolConfirmationRequest | null;
  onDraftChange: (value: string) => void;
  onSelectKnowledgeBase: (kbId: string | null) => void;
  onToggleRagOnly: () => void;
  onToggleThinking: () => void;
  onSelectTaskMode: (mode: HarnessTaskMode) => void;
  onSelectModel: (modelId: string) => void;
  onAddAttachments: (files: ComposerAttachment[]) => void;
  onRemoveAttachment: (index: number) => void;
  audioTranscriptionEnabled: boolean;
  onTranscribeAudio: (audio: Blob, fileName: string, signal?: AbortSignal) => Promise<string>;
  audioSpeechEnabled: boolean;
  onSynthesizeSpeech: (text: string, signal?: AbortSignal) => Promise<Blob>;
  onOpenSettings: () => void;
  onOpenKnowledgeBase: (tab?: 'documents' | 'retrieve' | 'config') => void;
  onOpenNotes: () => void;
  onSaveAsNote: (message: ChatMessage) => Promise<boolean>;
  onInspectCitation: (citations: CitationItem[], index: number) => void;
  onCloseCitationDrawer: () => void;
  onDecideConfirmation: (decision: 'approved' | 'denied') => void;
  onRegenerateMessage?: (assistantMessageIndex: number) => void;
  themePackId: ThemePackId;
  showMascotPerch: boolean;
  onOpenWardrobe: () => void;
  onSubmit: (overrideText?: string) => void;
  onStopStreaming: () => void;
}

const SCENARIO_CHIPS: Array<{
  icon: typeof FileText;
  label: string;
  desc: string;
  prompt: string;
  mode?: HarnessTaskMode;
  autoMountKb?: boolean;
}> = [
  {
    icon: FileText,
    label: '精读总结重点',
    desc: '提炼核心结论并自动标注原文出处',
    prompt: '请帮我精读当前资料，提炼出最核心的 3~5 个结论并标注来源。',
    mode: 'summary',
  },
  {
    icon: FileSearch,
    label: '知识库找答案',
    desc: '跨文档混合检索，直达关键片段',
    prompt: '请结合我的知识库梳理相关资料，并用通俗的语言回答。',
    mode: 'answer',
    autoMountKb: true,
  },
  {
    icon: GitCompare,
    label: '对比方案优缺点',
    desc: '多维度横向拆解选型与适用场景',
    prompt: '请对比资料中提到的不同方案，列出各自的优缺点和适用场景。',
    mode: 'research',
  },
  {
    icon: ListChecks,
    label: '整理行动清单',
    desc: '拆解为按优先级排序的执行步骤',
    prompt: '请把这些内容拆解成一份按优先级排序、可直接执行的行动清单。',
    mode: 'summary',
  },
];

function getTimeGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 6) return '夜深了，想记录点什么？';
  if (hour < 12) return '上午好，今天想聊点什么？';
  if (hour < 18) return '下午好，想探索点什么？';
  return '晚上好，想梳理哪些资料？';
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
            className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2.5 py-0.5 text-label font-medium text-brand transition-opacity hover:opacity-85"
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
  ragOnly,
  enableThinking,
  taskMode,
  availableModels,
  selectedModel,
  activeCitations,
  isCitationDrawerOpen,
  activeCitationIndex,
  pendingConfirmation,
  onDraftChange,
  onSelectKnowledgeBase,
  onToggleRagOnly,
  onToggleThinking,
  onSelectTaskMode,
  onSelectModel,
  onAddAttachments,
  onRemoveAttachment,
  audioTranscriptionEnabled,
  onTranscribeAudio,
  audioSpeechEnabled,
  onSynthesizeSpeech,
  onOpenSettings,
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
}: ChatWorkspaceProps) {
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

  const selectedKb =
    knowledgeBases.find((kb) => kb.id === selectedKnowledgeBaseId) ?? null;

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
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-soft text-brand">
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

  // 空对话态：去黑话、大留白、专注居中的 C 端欢迎画布
  if (messages.length === 0) {
    const featuredKbs = knowledgeBases.slice(0, 3);
    const hasAnyDocs = knowledgeBases.some((kb) => kb.documentCount > 0);

    return (
      <div
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={(event) => void handleDrop(event)}
        className="hero-aura relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-10"
      >
        {dropOverlay}

        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, ease: 'easeOut' }}
          className="w-full max-w-[760px]"
        >
          <div
            className={
              showMascotPerch && themePackId !== 'pure-minimal'
                ? 'mb-14 flex flex-col items-center text-center'
                : 'mb-8 flex flex-col items-center text-center'
            }
          >
            <h1 className="text-display font-semibold text-ink sm:text-display">
              {getTimeGreeting()}
            </h1>
            <p className="mt-2 text-body text-secondary">
              直接提问，或挂载你的知识库开始阅读、溯源与创作
            </p>
          </div>

          {canWrite ? (
            <ChatComposer
              autoFocus
              value={draft}
              isStreaming={isStreaming}
              attachments={attachments}
              knowledgeBases={knowledgeBases}
              selectedKnowledgeBaseId={selectedKnowledgeBaseId}
              ragOnly={ragOnly}
              enableThinking={enableThinking}
              taskMode={taskMode}
              availableModels={availableModels}
              selectedModel={selectedModel}
              externalFeedback={dropFeedback}
              onChange={onDraftChange}
              onSelectKnowledgeBase={onSelectKnowledgeBase}
              onToggleRagOnly={onToggleRagOnly}
              onToggleThinking={onToggleThinking}
              onSelectTaskMode={onSelectTaskMode}
              onSelectModel={onSelectModel}
              onAddAttachments={onAddAttachments}
              onRemoveAttachment={onRemoveAttachment}
              audioTranscriptionEnabled={audioTranscriptionEnabled}
              onTranscribeAudio={onTranscribeAudio}
              onOpenSettings={onOpenSettings}
              themePackId={themePackId}
              showMascotPerch={showMascotPerch}
              onOpenWardrobe={onOpenWardrobe}
              onSubmit={() => onSubmit()}
              onStopStreaming={onStopStreaming}
            />
          ) : (
            <div
              role="status"
              className="rounded-2xl border border-line bg-surface px-5 py-4 text-center text-body text-muted"
            >
              当前空间为只读成员，你可以浏览已有对话、资料与笔记，无法发起新提问。
            </div>
          )}

          {/* 快捷知识库挂载行（1 点即挂载） */}
          {canWrite && (
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              {featuredKbs.map((kb) => {
                const isMounted = selectedKnowledgeBaseId === kb.id;
                return (
                  <button
                    key={kb.id}
                    type="button"
                    onClick={() =>
                      onSelectKnowledgeBase(isMounted ? null : kb.id)
                    }
                    className={cn(
                      'inline-flex items-center gap-2 rounded-full border py-1 pr-3 pl-1.5 text-body-sm transition-colors',
                      isMounted
                        ? 'border-line-strong bg-active font-medium text-ink'
                        : 'border-line bg-surface text-secondary hover:border-line-strong hover:text-ink',
                    )}
                  >
                    <KnowledgeBaseIcon name={kb.name} id={kb.id} icon={kb.icon} size="sm" />
                    <span className="max-w-[150px] truncate">{kb.name}</span>
                    <span className="text-label tabular-nums text-muted">
                      {kb.documentCount} 篇
                    </span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => onOpenKnowledgeBase('documents')}
                className="inline-flex items-center gap-1 rounded-full border border-dashed border-line-strong bg-surface px-3 py-1 text-body-sm text-muted transition-colors hover:border-ink/40 hover:text-ink"
              >
                <Plus size={13.5} />
                <span>{hasAnyDocs ? '管理资料' : '导入第一份资料'}</span>
              </button>
            </div>
          )}

          {/* 4 张 Notion / Apple 风格极简场景快捷卡片 */}
          {canWrite && (
            <div className="mt-6 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {SCENARIO_CHIPS.map((chip) => {
                const Icon = chip.icon;
                return (
                  <button
                    key={chip.label}
                    type="button"
                    onClick={() => handleScenarioClick(chip)}
                    className="group flex items-center gap-3 rounded-xl border border-line bg-surface px-3.5 py-3 text-left transition-colors hover:border-line-strong hover:bg-hover/60"
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-subtle text-secondary transition-colors group-hover:text-ink">
                      <Icon size={16} strokeWidth={1.75} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-body font-medium text-ink">{chip.label}</span>
                        <ArrowUpRight
                          size={13.5}
                          className="shrink-0 text-muted opacity-0 transition-all group-hover:opacity-100"
                        />
                      </div>
                      <p className="mt-0.5 truncate text-label text-muted">{chip.desc}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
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

              if (message.role === 'user') {
                return (
                  <div key={message.id} className="flex justify-end">
                    <div className="max-w-[82%] space-y-2">
                      {(message.knowledgeBaseName ||
                        (message.attachments && message.attachments.length > 0)) && (
                        <div className="flex flex-wrap justify-end gap-1.5">
                          {message.knowledgeBaseName && (
                            <Tag
                              size="small"
                              theme="primary"
                              variant="light"
                              icon={<BookOpen size={11} />}
                            >
                              {message.knowledgeBaseName}
                            </Tag>
                          )}
                          {message.attachments?.map((fileName, index) => (
                            <Tag
                              key={`${fileName}-${index}`}
                              size="small"
                              variant="light"
                              icon={<Paperclip size={11} />}
                            >
                              {fileName}
                            </Tag>
                          ))}
                        </div>
                      )}
                      <div className="rounded-2xl rounded-br-sm bg-user-bubble px-4 py-3 text-body-lg leading-relaxed whitespace-pre-wrap text-ink">
                        {message.content}
                      </div>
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
                    {/* 顶部动态过程状态胶囊（检索中 / 思考中 / 已参考来源） */}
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
                          className="inline-flex items-center gap-1.5 rounded-full border border-line bg-subtle/70 px-3 py-1 text-body-sm text-secondary transition-colors hover:border-brand/40 hover:bg-brand-soft hover:text-brand"
                        >
                          <BookOpen size={13} className="text-brand" />
                          <span>已参考 {citationCount} 处原文片段</span>
                          <ChevronRight size={13} />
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
                      <div className="inline-flex items-center gap-2 rounded-full bg-subtle/80 px-3.5 py-1.5 text-body text-secondary">
                        <Loader2 size={14} className="animate-spin text-brand" />
                        <span>
                          {selectedKb
                            ? `正在翻阅「${selectedKb.name}」并组织回答…`
                            : '正在思考并组织回答…'}
                        </span>
                      </div>
                    ) : null}

                    {/* 底部紧凑参考来源胶囊 */}
                    {citationCount > 0 && message.content && (
                      <div className="mt-4 flex flex-wrap items-center gap-2">
                        {message.citations?.map((citation) => (
                          <button
                            key={`${message.id}-cit-${citation.index}`}
                            type="button"
                            onClick={() =>
                              onInspectCitation(message.citations ?? [], citation.index)
                            }
                            className="inline-flex max-w-[260px] items-center gap-2 rounded-xl border border-line bg-subtle/60 px-2.5 py-1.5 text-body-sm text-secondary transition-colors hover:border-brand/40 hover:bg-brand-soft hover:text-brand"
                          >
                            <span className="inline-flex h-4.5 min-w-[18px] shrink-0 items-center justify-center rounded bg-brand text-caption font-semibold text-white">
                              {citation.index}
                            </span>
                            <span className="truncate">{citation.documentTitle}</span>
                          </button>
                        ))}
                      </div>
                    )}

                    {/* 完整 C 端回答操作栏 */}
                    {message.content && !isStreamingCurrent && (
                      <div className="mt-3 flex flex-wrap items-center gap-0.5 opacity-80 transition-opacity group-hover:opacity-100">
                        <Button
                          variant="text"
                          size="small"
                          onClick={() => void handleCopy(message)}
                          icon={
                            copiedId === message.id ? (
                              <Check size={13.5} className="text-status" />
                            ) : (
                              <Copy size={13.5} />
                            )
                          }
                        >
                          {copiedId === message.id
                            ? '已复制'
                            : copyFailedId === message.id
                              ? '复制失败'
                              : '复制'}
                        </Button>

                        {canWrite && onRegenerateMessage && (
                          <Button
                            variant="text"
                            size="small"
                            disabled={isStreaming}
                            onClick={() => onRegenerateMessage(messageIdx)}
                            icon={<RotateCcw size={13.5} />}
                          >
                            重新生成
                          </Button>
                        )}

                        {audioSpeechEnabled && (
                          <Button
                            variant="text"
                            size="small"
                            onClick={() => void handleSpeak(message)}
                            icon={
                              loadingSpeechMessageId === message.id ? (
                                <Loader2 size={13.5} className="animate-spin" />
                              ) : speakingMessageId === message.id ? (
                                <Square size={12} fill="currentColor" />
                              ) : (
                                <Volume2 size={13.5} />
                              )
                            }
                          >
                            {speechFailedId === message.id
                              ? '朗读失败'
                              : loadingSpeechMessageId === message.id
                                ? '生成语音'
                                : speakingMessageId === message.id
                                  ? '停止'
                                  : '朗读'}
                          </Button>
                        )}

                        {canWrite && (
                          <Button
                            variant="text"
                            size="small"
                            disabled={savingNoteId !== null}
                            onClick={() => void handleSaveNoteClick(message)}
                            icon={
                              savedNoteId === message.id ? (
                                <Check size={13.5} className="text-status" />
                              ) : savingNoteId === message.id ? (
                                <Loader2 size={13.5} className="animate-spin" />
                              ) : (
                                <BookmarkPlus size={13.5} />
                              )
                            }
                          >
                            {savedNoteId === message.id
                              ? '已存为笔记'
                              : savingNoteId === message.id
                                ? '保存中'
                                : noteFailedId === message.id
                                  ? '保存失败'
                                  : '存为笔记'}
                          </Button>
                        )}

                        {message.model && (
                          <Tag size="small" variant="light" className="ml-auto">
                            {message.model}
                          </Tag>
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
                className="popover-shadow pointer-events-auto inline-flex h-8 items-center gap-1.5 rounded-full border border-line bg-elevated px-3.5 text-body-sm font-medium text-secondary transition-colors hover:border-brand/40 hover:text-brand"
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
            showMascotPerch && themePackId !== 'pure-minimal'
              ? 'shrink-0 bg-gradient-to-t from-canvas via-canvas to-canvas/85 px-5 pt-10 pb-5 sm:px-8'
              : 'shrink-0 bg-gradient-to-t from-canvas via-canvas to-canvas/85 px-5 pt-2 pb-5 sm:px-8'
          }
        >
          <div className="mx-auto max-w-[760px]">
            {canWrite && pendingConfirmation && (
              <section
                aria-labelledby="harness-confirmation-title"
                className="mb-3 overflow-hidden rounded-2xl border border-amber-400/50 bg-amber-50/80 shadow-sm dark:border-amber-800/70 dark:bg-amber-950/30"
              >
                <div className="flex items-start gap-3 px-4 pt-4">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200">
                    <ShieldCheck size={17} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2
                      id="harness-confirmation-title"
                      className="text-body font-semibold text-ink"
                    >
                      Knowria 请求执行写入操作
                    </h2>
                    <p className="mt-0.5 text-body-sm text-secondary">
                      请核对以下内容，批准后将写入当前工作区。
                    </p>
                  </div>
                </div>
                <pre className="mx-4 my-3 max-h-48 overflow-auto rounded-xl border border-amber-200/80 bg-white/85 px-3.5 py-3 font-sans text-body-sm leading-6 whitespace-pre-wrap break-words text-ink dark:border-amber-900/70 dark:bg-black/25">
                  {pendingConfirmation.summary}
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
                  <Button
                    theme="primary"
                    size="small"
                    disabled={pendingConfirmation.decision !== null}
                    loading={pendingConfirmation.decision === 'approved'}
                    onClick={() => onDecideConfirmation('approved')}
                  >
                    确认写入
                  </Button>
                </div>
              </section>
            )}

            {canWrite ? (
              <ChatComposer
                value={draft}
                isStreaming={isStreaming}
                attachments={attachments}
                knowledgeBases={knowledgeBases}
                selectedKnowledgeBaseId={selectedKnowledgeBaseId}
                ragOnly={ragOnly}
                enableThinking={enableThinking}
                taskMode={taskMode}
                availableModels={availableModels}
                selectedModel={selectedModel}
                externalFeedback={dropFeedback}
                placeholder="继续提问，敲 @ 切换知识库…"
                onChange={onDraftChange}
                onSelectKnowledgeBase={onSelectKnowledgeBase}
                onToggleRagOnly={onToggleRagOnly}
                onToggleThinking={onToggleThinking}
                onSelectTaskMode={onSelectTaskMode}
                onSelectModel={onSelectModel}
                onAddAttachments={onAddAttachments}
                onRemoveAttachment={onRemoveAttachment}
                audioTranscriptionEnabled={audioTranscriptionEnabled}
                onTranscribeAudio={onTranscribeAudio}
                onOpenSettings={onOpenSettings}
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

      {isCitationDrawerOpen && activeCitations.length > 0 && (
        <CitationDrawer
          citations={activeCitations}
          activeIndex={activeCitationIndex}
          onSelectIndex={(index) => onInspectCitation(activeCitations, index)}
          onClose={onCloseCitationDrawer}
        />
      )}
    </div>
  );
}
