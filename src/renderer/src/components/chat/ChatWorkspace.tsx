import { motion } from 'framer-motion';
import {
  BookmarkPlus,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  FlaskConical,
  Loader2,
  Paperclip,
  Upload,
  ShieldCheck,
  Volume2,
  Square,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  ChatMessage,
  CitationItem,
  ComposerAttachment,
  KnowledgeBase,
  HarnessToolConfirmationRequest,
  HarnessTaskMode,
  RemoteModelInfo,
} from '../../types/workspace';
import { ChatComposer } from './ChatComposer';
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
  onSubmit: (overrideText?: string) => void;
  onStopStreaming: () => void;
}

const quickPrompts = [
  '总结当前知识库里的核心观点并标注来源',
  '对比知识库中不同方案的优缺点',
  '根据资料整理一份可直接复用的行动清单',
];

/** 剪贴板权限不可用时，使用浏览器兼容接口完成复制。 */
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
    throw new Error('复制到剪贴板失败，请检查浏览器权限', { cause: clipboardError ?? error });
  } finally {
    textarea.remove();
  }
}

function ReasoningBlock({
  reasoning,
  isActivelyThinking,
}: {
  reasoning: string;
  isActivelyThinking: boolean;
}) {
  const [expanded, setExpanded] = useState(isActivelyThinking);
  const [userToggled, setUserToggled] = useState(false);

  useEffect(() => {
    if (!userToggled) {
      setExpanded(isActivelyThinking);
    }
  }, [isActivelyThinking, userToggled]);

  return (
    <div className="mb-2.5 rounded-xl border border-line bg-sidebar/70">
      <button
        type="button"
        onClick={() => {
          setUserToggled(true);
          setExpanded((open) => !open);
        }}
        className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-[12px] text-muted transition-colors hover:text-ink"
      >
        {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <span>{isActivelyThinking ? '正在深度思考...' : '思考过程'}</span>
        {isActivelyThinking && (
          <span className="ml-1 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-status" />
        )}
      </button>
      {expanded && (
        <div className="max-h-56 overflow-y-auto border-t border-line px-3 py-2.5 text-[12.5px] leading-relaxed whitespace-pre-wrap text-secondary">
          {reasoning}
          {isActivelyThinking && (
            <span className="ml-0.5 inline-block h-3.5 w-[2px] animate-pulse bg-muted align-middle" />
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
  onOpenNotes,
  onSaveAsNote,
  onInspectCitation,
  onCloseCitationDrawer,
  onDecideConfirmation,
  onSubmit,
  onStopStreaming,
}: ChatWorkspaceProps) {
  const bottomAnchorRef = useRef<HTMLDivElement>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copyFailedId, setCopyFailedId] = useState<string | null>(null);
  const [savedNoteId, setSavedNoteId] = useState<string | null>(null);
  const [savingNoteId, setSavingNoteId] = useState<string | null>(null);
  const [noteFailedId, setNoteFailedId] = useState<string | null>(null);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [loadingSpeechMessageId, setLoadingSpeechMessageId] = useState<string | null>(null);
  const [speechFailedId, setSpeechFailedId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const speechControllerRef = useRef<AbortController | null>(null);
  const audioUrlRef = useRef<string | null>(null);

  const lastMessage = messages[messages.length - 1];
  const scrollSignal = `${messages.length}:${lastMessage?.content.length ?? 0}:${lastMessage?.reasoning?.length ?? 0}`;

  useEffect(() => {
    bottomAnchorRef.current?.scrollIntoView({ behavior: isStreaming ? 'auto' : 'smooth' });
  }, [scrollSignal, isStreaming]);

  useEffect(() => () => {
    speechControllerRef.current?.abort();
    audioRef.current?.pause();
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
  }, []);

  const handleCopy = async (message: ChatMessage) => {
    setCopyFailedId(null);
    try {
      await copyTextToClipboard(message.content);
      setCopiedId(message.id);
      window.setTimeout(() => setCopiedId((currentId) => currentId === message.id ? null : currentId), 1500);
    } catch (error) {
      console.error('复制回答到剪贴板失败，请检查浏览器剪贴板权限。', { messageId: message.id, error });
      setCopyFailedId(message.id);
      window.setTimeout(() => setCopyFailedId((currentId) => currentId === message.id ? null : currentId), 3000);
    }
  };

  const handleSaveNoteClick = async (message: ChatMessage) => {
    if (!canWrite || savingNoteId) return;
    setNoteFailedId(null);
    setSavingNoteId(message.id);
    try {
      if (await onSaveAsNote(message)) {
        setSavedNoteId(message.id);
        window.setTimeout(() => setSavedNoteId((currentId) => currentId === message.id ? null : currentId), 1800);
      } else {
        setNoteFailedId(message.id);
      }
    } catch (error) {
      console.error('将回答保存为笔记时发生未处理错误。', { messageId: message.id, error });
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
        console.error('播放语音合成结果失败。', { messageId: message.id, audioError: player.error });
        setSpeechFailedId(message.id);
        stopSpeech();
      };
      await player.play();
    } catch (error) {
      if (controller.signal.aborted) return;
      console.error('请求回答语音朗读失败。', { messageId: message.id, error });
      setSpeechFailedId(message.id);
      stopSpeech();
    }
  };

  // 空对话态：Codex / Unsloth 居中对话画布 + 轻量工作台动作条
  if (messages.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-10">
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: 'easeOut' }}
          className="w-full max-w-[740px]"
        >
          <div className="mb-7 text-center">
            <h1 className="text-[28px] font-semibold tracking-[-0.03em] text-ink sm:text-[32px]">
              今天想找回什么？
            </h1>
            <p className="mt-2 text-[13.5px] text-muted">
              把问题交给 Knowria。它会结合你的资料整理答案，并标明出处。
            </p>
          </div>

          {canWrite ? <ChatComposer
            autoFocus={!window.matchMedia('(max-width: 767px)').matches}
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
            onSubmit={() => onSubmit()}
            onStopStreaming={onStopStreaming}
          /> : (
            <div role="status" className="rounded-2xl border border-line bg-surface px-4 py-3 text-center text-[12.5px] text-muted">
              你当前拥有只读权限，可以查看已有对话和资料，无法发送新消息。
            </div>
          )}

          {/* 示例提问胶囊 */}
          {canWrite && <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            {quickPrompts.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => onSubmit(prompt)}
                className="rounded-full border border-line bg-surface px-3.5 py-1.5 text-[12.5px] text-secondary transition-colors hover:border-line-strong hover:bg-subtle hover:text-ink"
              >
                {prompt}
              </button>
            ))}
          </div>}

          {/* 极简工作台快捷入口条（去掉单调感，保持克制） */}
          <div className="mt-10 grid gap-2.5 sm:grid-cols-3">
            <button
              type="button"
              onClick={() => onOpenKnowledgeBase('documents')}
              className="group rounded-xl border border-line bg-surface p-3.5 text-left transition-colors hover:border-line-strong hover:bg-sidebar/60"
            >
              <div className="flex items-center gap-2 text-[13px] font-medium text-ink">
                <Upload size={14} className="text-secondary" />
                <span>收藏一份资料</span>
              </div>
              <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
                添加文章、笔记和灵感，慢慢建立自己的知识空间
              </p>
            </button>

            <button
              type="button"
              onClick={() => onOpenKnowledgeBase('retrieve')}
              className="group rounded-xl border border-line bg-surface p-3.5 text-left transition-colors hover:border-line-strong hover:bg-sidebar/60"
            >
              <div className="flex items-center gap-2 text-[13px] font-medium text-ink">
                <FlaskConical size={14} className="text-secondary" />
                <span>查找已有资料</span>
              </div>
              <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
                按问题搜索内容，也可以让 Knowria 帮你归纳重点
              </p>
            </button>

            <button
              type="button"
              onClick={onOpenNotes}
              className="group rounded-xl border border-line bg-surface p-3.5 text-left transition-colors hover:border-line-strong hover:bg-sidebar/60"
            >
              <div className="flex items-center gap-2 text-[13px] font-medium text-ink">
                <FileText size={14} className="text-secondary" />
                <span>写下新的想法</span>
              </div>
              <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
                把对话中有用的内容整理成自己的笔记
              </p>
            </button>
          </div>
        </motion.div>
      </div>
    );
  }

  // 对话态：左侧消息流 + 右侧可选引用溯源分栏
  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
          <div className="mx-auto max-w-[740px] space-y-6">
            {messages.map((message, messageIdx) => {
              const isStreamingCurrent =
                isStreaming &&
                message.role === 'assistant' &&
                messageIdx === messages.length - 1;
              const isActivelyThinking =
                isStreamingCurrent && Boolean(message.reasoning) && !message.content;

              return (
              <div
                key={message.id}
                className={
                  message.role === 'user' ? 'flex justify-end' : 'flex justify-start'
                }
              >
                {message.role === 'user' ? (
                  <div className="max-w-[82%] space-y-1.5">
                    {(message.knowledgeBaseName ||
                      (message.attachments && message.attachments.length > 0)) && (
                      <div className="flex flex-wrap justify-end gap-1.5">
                        {message.knowledgeBaseName && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-subtle px-2 py-0.5 text-[11px] text-secondary">
                            <BookOpen size={11} />
                            {message.knowledgeBaseName}
                          </span>
                        )}
                        {message.attachments?.map((fileName, index) => (
                          <span
                            key={`${fileName}-${index}`}
                            className="inline-flex items-center gap-1 rounded-md bg-subtle px-2 py-0.5 text-[11px] text-secondary"
                          >
                            <Paperclip size={11} />
                            {fileName}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="rounded-2xl bg-subtle px-4 py-2.5 text-[14.5px] leading-relaxed whitespace-pre-wrap text-ink">
                      {message.content}
                    </div>
                  </div>
                ) : (
                  <div className="group w-full">
                    {message.reasoning && (
                      <ReasoningBlock
                        reasoning={message.reasoning}
                        isActivelyThinking={isActivelyThinking}
                      />
                    )}

                    <div className="text-[14.5px] leading-7 whitespace-pre-wrap text-ink/95">
                      {message.content ? (
                        <>
                          {message.content}
                          {isStreamingCurrent && (
                            <span className="ml-0.5 inline-block h-4 w-[2px] animate-pulse bg-ink align-middle" />
                          )}
                        </>
                      ) : isStreamingCurrent && !message.reasoning ? (
                        <span className="inline-flex items-center gap-2 text-[13.5px] text-muted">
                          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-ink/60" />
                          正在生成回答...
                        </span>
                      ) : null}
                    </div>

                    {/* 引用来源角标条 */}
                    {message.citations && message.citations.length > 0 && (
                      <div className="mt-3 flex flex-wrap items-center gap-1.5">
                        {message.citations.map((citation) => (
                          <button
                            key={`${message.id}-cit-${citation.index}`}
                            type="button"
                            onClick={() =>
                              onInspectCitation(message.citations ?? [], citation.index)
                            }
                            className="inline-flex max-w-[240px] items-center gap-1.5 rounded-lg border border-line bg-sidebar/80 px-2 py-1 text-[11.5px] text-secondary transition-colors hover:border-line-strong hover:text-ink"
                          >
                            <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded bg-accent text-[10px] font-semibold text-accent-fg">
                              {citation.index}
                            </span>
                            <span className="truncate">{citation.documentTitle}</span>
                          </button>
                        ))}
                      </div>
                    )}

                    {/* 回答底部操作栏 */}
                    {message.content && (
                      <div className="mt-2.5 flex items-center gap-1 opacity-70 transition-opacity group-hover:opacity-100">
                        <button
                          type="button"
                          onClick={() => void handleCopy(message)}
                          className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] text-muted transition-colors hover:bg-hover hover:text-ink"
                        >
                          {copiedId === message.id ? (
                            <>
                              <Check size={12.5} className="text-status" />
                              <span>已复制</span>
                            </>
                          ) : copyFailedId === message.id ? (
                            <>
                              <Copy size={12.5} className="text-amber-600" />
                              <span>复制失败</span>
                            </>
                          ) : (
                            <>
                              <Copy size={12.5} />
                              <span>复制</span>
                            </>
                          )}
                        </button>

                        {audioSpeechEnabled && <button
                          type="button"
                          onClick={() => void handleSpeak(message)}
                          aria-label={speakingMessageId === message.id ? '停止朗读' : '朗读回答'}
                          title={speechFailedId === message.id ? '朗读失败，点击重试' : speakingMessageId === message.id ? '停止朗读' : '朗读回答'}
                          className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] text-muted transition-colors hover:bg-hover hover:text-ink"
                        >
                          {loadingSpeechMessageId === message.id ? <Loader2 size={12.5} className="animate-spin" />
                            : speakingMessageId === message.id ? <Square size={12.5} />
                              : <Volume2 size={12.5} className={speechFailedId === message.id ? 'text-amber-600' : undefined} />}
                          <span>{speechFailedId === message.id ? '朗读失败' : loadingSpeechMessageId === message.id ? '生成语音' : speakingMessageId === message.id ? '停止' : '朗读'}</span>
                        </button>}

                        {canWrite && <button
                          type="button"
                          onClick={() => void handleSaveNoteClick(message)}
                          disabled={savingNoteId !== null}
                          className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] text-muted transition-colors hover:bg-hover hover:text-ink disabled:cursor-wait disabled:opacity-60"
                        >
                          {savedNoteId === message.id ? (
                            <>
                              <Check size={12.5} className="text-status" />
                              <span>已存为笔记</span>
                            </>
                          ) : savingNoteId === message.id ? (
                            <>
                              <Loader2 size={12.5} className="animate-spin" />
                              <span>正在保存</span>
                            </>
                          ) : noteFailedId === message.id ? (
                            <>
                              <BookmarkPlus size={12.5} className="text-amber-600" />
                              <span>保存失败</span>
                            </>
                          ) : (
                            <>
                              <BookmarkPlus size={12.5} />
                              <span>存为笔记</span>
                            </>
                          )}
                        </button>}

                        {message.model && (
                          <span className="ml-auto text-[11px] text-muted">
                            {message.model}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
              );
            })}
            <div ref={bottomAnchorRef} />
          </div>
        </div>

        <div className="shrink-0 bg-canvas px-6 pt-2 pb-5">
          <div className="mx-auto max-w-[740px]">
            {canWrite && pendingConfirmation && (
              <section
                aria-labelledby="harness-confirmation-title"
                className="mb-3 overflow-hidden rounded-2xl border border-amber-300/70 bg-amber-50/80 shadow-sm dark:border-amber-900/70 dark:bg-amber-950/25"
              >
                <div className="flex items-start gap-3 px-4 pt-4">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200">
                    <ShieldCheck size={17} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2 id="harness-confirmation-title" className="text-[13px] font-semibold text-ink">
                      Knowria 请求执行写入操作
                    </h2>
                    <p className="mt-1 text-[12px] leading-5 text-secondary">
                      请核对以下内容。批准后，操作会写入当前工作区。
                    </p>
                  </div>
                </div>
                <pre className="mx-4 my-3 max-h-48 overflow-auto rounded-xl border border-amber-200/80 bg-white/80 px-3.5 py-3 font-sans text-[12px] leading-5 whitespace-pre-wrap break-words text-ink dark:border-amber-900/70 dark:bg-black/20">
                  {pendingConfirmation.summary}
                </pre>
                {pendingConfirmation.error && (
                  <p role="alert" className="mx-4 mb-3 text-[12px] text-red-700 dark:text-red-300">
                    {pendingConfirmation.error}
                  </p>
                )}
                <div className="flex justify-end gap-2 px-4 pb-4">
                  <button
                    type="button"
                    disabled={pendingConfirmation.decision !== null}
                    onClick={() => onDecideConfirmation('denied')}
                    className="flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-[12px] font-medium text-secondary transition-colors hover:bg-hover disabled:cursor-wait disabled:opacity-60"
                  >
                    {pendingConfirmation.decision === 'denied' ? <Loader2 size={13} className="animate-spin" /> : null}
                    拒绝
                  </button>
                  <button
                    type="button"
                    disabled={pendingConfirmation.decision !== null}
                    onClick={() => onDecideConfirmation('approved')}
                    className="flex h-8 items-center gap-1.5 rounded-lg bg-ink px-3 text-[12px] font-medium text-canvas transition-opacity hover:opacity-85 disabled:cursor-wait disabled:opacity-60"
                  >
                    {pendingConfirmation.decision === 'approved' ? <Loader2 size={13} className="animate-spin" /> : null}
                    确认写入
                  </button>
                </div>
              </section>
            )}
            {canWrite ? <ChatComposer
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
              placeholder="继续提问..."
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
              onSubmit={() => onSubmit()}
              onStopStreaming={onStopStreaming}
            /> : (
              <div role="status" className="rounded-2xl border border-line bg-surface px-4 py-3 text-center text-[12.5px] text-muted">
                你当前拥有只读权限，可以查看已有对话和资料，无法发送新消息。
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
