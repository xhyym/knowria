import {
  ArrowUp,
  AtSign,
  BookOpen,
  Check,
  ChevronDown,
  Compass,
  FileSearch,
  MessageCircle,
  Mic,
  Paperclip,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, KeyboardEvent } from 'react';
import { Dropdown, Switch, Tag, Tooltip } from 'tdesign-react';
import type { DropdownOption } from 'tdesign-react';
import { MAX_AUDIO_TRANSCRIPTION_BYTES } from '../../../../shared/document-types';
import { cn } from '../../lib/cn';
import type { ThemePackId } from '../../themes/types';
import type {
  ComposerAttachment,
  HarnessTaskMode,
  KnowledgeBase,
  McpServerRecord,
  RemoteModelInfo,
} from '../../types/workspace';
import { FileTypeIcon } from '../icons/FileTypeIcon';
import { KnowledgeBaseIcon } from '../icons/KnowledgeBaseIcon';
import { ComposerPerchMascot } from '../mascot/MascotMounts';

const MAX_CHAT_ATTACHMENT_FILE_BYTES = 300 * 1024;
const MAX_CHAT_ATTACHMENT_TOTAL_BYTES = 1024 * 1024;
const MAX_CHAT_ATTACHMENT_COUNT = 8;

export async function readComposerFiles(
  fileList: FileList | File[],
  existing: ComposerAttachment[],
): Promise<{ loaded: ComposerAttachment[]; feedback: string | null }> {
  const loaded: ComposerAttachment[] = [];
  const rejected: string[] = [];
  let acceptedBytes = existing.reduce(
    (total, attachment) => total + (attachment.sizeBytes ?? 0),
    0,
  );
  let acceptedCount = existing.length;

  for (const file of Array.from(fileList)) {
    if (file.size > MAX_CHAT_ATTACHMENT_FILE_BYTES) {
      rejected.push(`${file.name} 超过单个 300 KB 限制`);
      continue;
    }
    if (acceptedCount >= MAX_CHAT_ATTACHMENT_COUNT) {
      rejected.push(`${file.name} 超过最多 ${MAX_CHAT_ATTACHMENT_COUNT} 个附件限制`);
      continue;
    }
    if (acceptedBytes + file.size > MAX_CHAT_ATTACHMENT_TOTAL_BYTES) {
      rejected.push(`${file.name} 会使附件总量超过 1 MiB`);
      continue;
    }
    try {
      const content = await file.text();
      loaded.push({ name: file.name, content, sizeBytes: file.size });
      acceptedBytes += file.size;
      acceptedCount += 1;
    } catch (error) {
      rejected.push(
        `${file.name} 读取失败${error instanceof Error ? `：${error.message}` : ''}`,
      );
    }
  }

  const feedback =
    rejected.length > 0
      ? `${rejected.slice(0, 3).join('；')}${rejected.length > 3 ? `；另有 ${rejected.length - 3} 个文件未添加` : ''}`
      : null;

  return { loaded, feedback };
}

const TASK_MODES: Array<{
  value: HarnessTaskMode;
  label: string;
  description: string;
  icon: typeof MessageCircle;
}> = [
  { value: 'answer', label: '问答', description: '轻量直答并标注出处，响应更快', icon: MessageCircle },
  { value: 'research', label: '深度研究', description: '自动开启深度思考，扩大检索并多轮深挖', icon: Compass },
  { value: 'summary', label: '摘要', description: '大窗口召回，提炼结构化重点', icon: FileSearch },
];

interface ChatComposerProps {
  value: string;
  isStreaming: boolean;
  knowledgeBases: KnowledgeBase[];
  selectedKnowledgeBaseId: string | null;
  linkedExtensions?: McpServerRecord[];
  disabledMcpServerIds?: string[];
  taskMode: HarnessTaskMode;
  availableModels: RemoteModelInfo[];
  selectedModel: string;
  attachments: ComposerAttachment[];
  placeholder?: string;
  autoFocus?: boolean;
  externalFeedback?: string | null;
  onChange: (value: string) => void;
  onSelectKnowledgeBase: (kbId: string | null) => void;
  onToggleChatMcpServer?: (serverId: string) => void;
  onSelectTaskMode: (mode: HarnessTaskMode) => void;
  onSelectModel: (modelId: string) => void;
  onAddAttachments: (files: ComposerAttachment[]) => void;
  onRemoveAttachment: (index: number) => void;
  audioTranscriptionEnabled: boolean;
  onTranscribeAudio: (audio: Blob, fileName: string, signal?: AbortSignal) => Promise<string>;
  onOpenSettings: () => void;
  onOpenExtensions?: () => void;
  themePackId?: ThemePackId;
  showMascotPerch?: boolean;
  onOpenWardrobe?: () => void;
  onSubmit: () => void;
  onStopStreaming: () => void;
}

export function ChatComposer({
  value,
  isStreaming,
  knowledgeBases,
  selectedKnowledgeBaseId,
  linkedExtensions = [],
  disabledMcpServerIds = [],
  taskMode,
  availableModels,
  selectedModel,
  attachments,
  placeholder = '输入问题，敲 @ 选择知识库，或拖入文档直接提问…',
  autoFocus = false,
  externalFeedback = null,
  onChange,
  onSelectKnowledgeBase,
  onToggleChatMcpServer,
  onSelectTaskMode,
  onSelectModel,
  onAddAttachments,
  onRemoveAttachment,
  audioTranscriptionEnabled,
  onTranscribeAudio,
  onOpenSettings,
  onOpenExtensions,
  themePackId = 'celadon-cat',
  showMascotPerch = false,
  onOpenWardrobe,
  onSubmit,
  onStopStreaming,
}: ChatComposerProps) {
  const [openMenu, setOpenMenu] = useState<'kb' | 'mcp' | 'model' | null>(null);
  const [modelSearch, setModelSearch] = useState('');
  const [mentionIndex, setMentionIndex] = useState(0);
  const [mentionDismissed, setMentionDismissed] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const mcpMenuRef = useRef<HTMLDivElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const transcriptionAbortRef = useRef<AbortController | null>(null);
  const recordingLimitTimerRef = useRef<number | null>(null);
  const [isRecordingAudio, setIsRecordingAudio] = useState(false);
  const [isTranscribingAudio, setIsTranscribingAudio] = useState(false);
  const [audioFeedback, setAudioFeedback] = useState<string | null>(null);
  const [attachmentFeedback, setAttachmentFeedback] = useState<string | null>(null);

  const selectedKb =
    knowledgeBases.find((kb) => kb.id === selectedKnowledgeBaseId) ?? null;
  const activeMode = TASK_MODES.find((item) => item.value === taskMode) ?? TASK_MODES[0]!;
  const ActiveModeIcon = activeMode.icon;
  const canSend = (value.trim().length > 0 || attachments.length > 0) && !isStreaming;

  // 监测末尾 @知识库 提及输入
  const mentionMatch = useMemo(() => {
    if (mentionDismissed || knowledgeBases.length === 0) return null;
    const match = /(?:^|\s)@([^\s@]{0,24})$/.exec(value);
    if (!match) return null;
    const query = (match[1] ?? '').trim().toLowerCase();
    const filtered = knowledgeBases.filter((kb) =>
      kb.name.toLowerCase().includes(query),
    );
    if (filtered.length === 0) return null;
    return { tokenLength: match[1]!.length + 1, items: filtered };
  }, [value, knowledgeBases, mentionDismissed]);

  useEffect(() => {
    setMentionIndex(0);
  }, [mentionMatch?.items.length, value]);

  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    if (!q) return availableModels;
    return availableModels.filter(
      (item) =>
        item.id.toLowerCase().includes(q) ||
        (item.name && item.name.toLowerCase().includes(q)),
    );
  }, [availableModels, modelSearch]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 210)}px`;
  }, [value]);

  useEffect(() => {
    if (!openMenu) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      const inToolbar = toolbarRef.current?.contains(target);
      const inMcpMenu = mcpMenuRef.current?.contains(target);
      if (!inToolbar && !inMcpMenu) {
        setOpenMenu(null);
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    return () => window.removeEventListener('mousedown', handlePointerDown);
  }, [openMenu]);

  useEffect(
    () => () => {
      if (recordingLimitTimerRef.current !== null) {
        window.clearTimeout(recordingLimitTimerRef.current);
      }
      transcriptionAbortRef.current?.abort();
      audioStreamRef.current?.getTracks().forEach((track) => track.stop());
      const recorder = mediaRecorderRef.current;
      if (recorder?.state === 'recording') {
        recorder.ondataavailable = null;
        recorder.onstop = null;
        recorder.onerror = null;
        recorder.stop();
      }
      audioChunksRef.current = [];
    },
    [],
  );

  const applyMentionKb = (kb: KnowledgeBase) => {
    if (mentionMatch) {
      const nextText = value.slice(0, value.length - mentionMatch.tokenLength);
      onChange(nextText);
    }
    onSelectKnowledgeBase(kb.id);
    setMentionDismissed(false);
    textareaRef.current?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionMatch && !event.nativeEvent.isComposing) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setMentionIndex((i) => (i + 1) % mentionMatch.items.length);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setMentionIndex(
          (i) => (i - 1 + mentionMatch.items.length) % mentionMatch.items.length,
        );
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        const chosen = mentionMatch.items[mentionIndex] ?? mentionMatch.items[0];
        if (chosen) applyMentionKb(chosen);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setMentionDismissed(true);
        return;
      }
    }

    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (canSend) onSubmit();
    }
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (!files || files.length === 0) return;
    const { loaded, feedback } = await readComposerFiles(files, attachments);
    if (loaded.length > 0) onAddAttachments(loaded);
    setAttachmentFeedback(feedback);
    event.target.value = '';
  };

  const finishAudioRecording = (): void => {
    if (recordingLimitTimerRef.current !== null) {
      window.clearTimeout(recordingLimitTimerRef.current);
      recordingLimitTimerRef.current = null;
    }
    const recorder = mediaRecorderRef.current;
    if (recorder?.state === 'recording') recorder.stop();
  };

  const startAudioRecording = async (): Promise<void> => {
    if (!audioTranscriptionEnabled) {
      onOpenSettings();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setAudioFeedback('当前环境不支持麦克风录音');
      return;
    }
    setAudioFeedback(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioStreamRef.current = stream;
      const supportedMimeType = ['audio/webm;codecs=opus', 'audio/mp4'].find(
        (mimeType) => MediaRecorder.isTypeSupported(mimeType),
      );
      const recorder = supportedMimeType
        ? new MediaRecorder(stream, { mimeType: supportedMimeType })
        : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      audioChunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) audioChunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        setAudioFeedback('麦克风录音失败，请检查设备连接和系统权限');
        setIsRecordingAudio(false);
        stream.getTracks().forEach((track) => track.stop());
        audioStreamRef.current = null;
        mediaRecorderRef.current = null;
      };
      recorder.onstop = () => {
        const mimeType = recorder.mimeType.split(';', 1)[0]?.toLowerCase() || 'audio/webm';
        const extension =
          mimeType === 'audio/mp4'
            ? 'm4a'
            : mimeType === 'audio/ogg'
              ? 'ogg'
              : mimeType === 'audio/wav' || mimeType === 'audio/x-wav'
                ? 'wav'
                : 'webm';
        const audio = new Blob(audioChunksRef.current, { type: mimeType });
        audioChunksRef.current = [];
        stream.getTracks().forEach((track) => track.stop());
        audioStreamRef.current = null;
        mediaRecorderRef.current = null;
        setIsRecordingAudio(false);
        if (audio.size === 0) {
          setAudioFeedback('没有录到有效语音，请重试');
          return;
        }
        if (audio.size > MAX_AUDIO_TRANSCRIPTION_BYTES) {
          setAudioFeedback('录音超过 24 MB 限制，请缩短录音后重试');
          return;
        }
        setIsTranscribingAudio(true);
        const transcriptionAbort = new AbortController();
        transcriptionAbortRef.current = transcriptionAbort;
        const timestamp = new Date().toISOString().replaceAll(':', '-');
        void onTranscribeAudio(
          audio,
          `语音输入-${timestamp}.${extension}`,
          transcriptionAbort.signal,
        )
          .then((transcript) => {
            const normalizedTranscript = transcript.trim();
            if (!normalizedTranscript) {
              setAudioFeedback('没有识别到语音内容');
              return;
            }
            const currentValue = textareaRef.current?.value ?? value;
            onChange(
              `${currentValue}${currentValue.trim() ? ' ' : ''}${normalizedTranscript}`,
            );
            setAudioFeedback('语音已转成文字');
            textareaRef.current?.focus();
          })
          .catch((error) => {
            if (!transcriptionAbort.signal.aborted) {
              setAudioFeedback(error instanceof Error ? error.message : '语音转写失败');
            }
          })
          .finally(() => {
            transcriptionAbortRef.current = null;
            setIsTranscribingAudio(false);
          });
      };
      recorder.start(500);
      setIsRecordingAudio(true);
      recordingLimitTimerRef.current = window.setTimeout(() => {
        setAudioFeedback('录音已达到 10 分钟上限，正在转写');
        finishAudioRecording();
      }, 10 * 60 * 1000);
    } catch (error) {
      audioStreamRef.current?.getTracks().forEach((track) => track.stop());
      audioStreamRef.current = null;
      setAudioFeedback(
        error instanceof Error
          ? `无法访问麦克风：${error.message}`
          : '无法访问麦克风，请检查系统权限',
      );
    }
  };

  const handleAudioButtonClick = (): void => {
    if (isStreaming) return;
    if (isTranscribingAudio) {
      transcriptionAbortRef.current?.abort();
      setAudioFeedback('已取消语音转写');
      return;
    }
    if (isRecordingAudio) finishAudioRecording();
    else void startAudioRecording();
  };

  const modeDropdownOptions: DropdownOption[] = TASK_MODES.map((item) => {
    const Icon = item.icon;
    return {
      value: item.value,
      active: item.value === taskMode,
      content: (
        <div className="flex items-start gap-2.5 py-1">
          <Icon size={15} className="mt-0.5 shrink-0 text-brand" />
          <div>
            <div className="text-body font-medium text-ink">{item.label}</div>
            <div className="text-label text-muted">{item.description}</div>
          </div>
        </div>
      ),
    };
  });

  const hasContextBar =
    Boolean(selectedKb) || attachments.length > 0 || linkedExtensions.length > 0;
  const feedbackToShow = externalFeedback || attachmentFeedback;

  return (
    <div className="composer-shadow relative rounded-composer border border-line-strong bg-surface transition-all focus-within:border-brand focus-within:ring-[3px] focus-within:ring-brand/12">
      {/* 玩偶输入框趴件 */}
      {showMascotPerch && (
        <ComposerPerchMascot
          packId={themePackId}
          isTyping={value.trim().length > 0}
          isStreaming={isStreaming}
          onOpenWardrobe={onOpenWardrobe}
        />
      )}

      {/* @ 呼出知识库快选浮层 */}
      {mentionMatch && (
        <div className="popover-shadow absolute bottom-full left-4 z-30 mb-2 w-72 rounded-2xl border border-line bg-elevated p-1.5">
          <div className="flex items-center justify-between px-3 py-1.5 text-label text-muted">
            <span>选择要关联的知识库</span>
            <span>↑↓ 回车确认</span>
          </div>
          <div className="max-h-52 overflow-y-auto">
            {mentionMatch.items.map((kb, idx) => (
              <button
                key={kb.id}
                type="button"
                onMouseEnter={() => setMentionIndex(idx)}
                onClick={() => applyMentionKb(kb)}
                className={cn(
                  'flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-body transition-colors',
                  idx === mentionIndex
                    ? 'bg-active font-medium text-brand'
                    : 'text-secondary hover:bg-hover hover:text-ink',
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <BookOpen size={14} className="shrink-0" />
                  <span className="truncate">{kb.name}</span>
                </span>
                <span className="shrink-0 text-label tabular-nums text-muted">
                  {kb.documentCount} 篇
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 顶部按需显示的上下文挂载条（知识库 + 附件） */}
      {hasContextBar && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line/70 px-4 py-2.5">
          {selectedKb && (
            <div className="inline-flex items-center gap-1.5 rounded-full border border-line-strong bg-subtle/80 py-1 pr-1.5 pl-1.5 text-body-sm text-ink">
              <KnowledgeBaseIcon name={selectedKb.name} id={selectedKb.id} icon={selectedKb.icon} size="sm" className="!h-5 !w-5 !rounded-full" />
              <span className="max-w-[180px] truncate font-medium">
                {selectedKb.name}
              </span>
              <button
                type="button"
                onClick={() => onSelectKnowledgeBase(null)}
                aria-label="取消关联知识库"
                className="flex h-5 w-5 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-ink"
              >
                <X size={12} />
              </button>
            </div>
          )}

          {linkedExtensions.length > 0 && (() => {
            const disabledSet = new Set(disabledMcpServerIds);
            const activeInChat = linkedExtensions.filter((item) => !disabledSet.has(item.id));
            const allPaused = activeInChat.length === 0;
            const label = allPaused
              ? `扩展已暂停 (${linkedExtensions.length})`
              : activeInChat.length === 1 && linkedExtensions.length === 1
                ? `已联动：${activeInChat[0]!.name}`
                : `已联动 ${activeInChat.length}/${linkedExtensions.length} 项扩展`;

            return (
              <div ref={mcpMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setOpenMenu((m) => (m === 'mcp' ? null : 'mcp'))}
                  title="点击按当前对话临时开关 MCP 扩展"
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-caption font-medium transition-colors',
                    allPaused
                      ? 'border-line bg-subtle text-muted hover:text-ink'
                      : 'border-emerald-500/25 bg-emerald-500/[0.08] text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300',
                  )}
                >
                  <span
                    className={cn(
                      'h-1.5 w-1.5 rounded-full',
                      allPaused ? 'bg-muted' : 'bg-emerald-500',
                    )}
                  />
                  <span className="max-w-[190px] truncate">{label}</span>
                  <ChevronDown size={11.5} className="opacity-70" />
                </button>

                {openMenu === 'mcp' && (
                  <div className="popover-shadow absolute bottom-full left-0 z-30 mb-2 w-72 rounded-2xl border border-line bg-elevated p-2">
                    <div className="flex items-center justify-between px-2 py-1">
                      <span className="text-micro font-medium text-muted">本轮对话可用扩展</span>
                      {onOpenExtensions && (
                        <button
                          type="button"
                          onClick={() => {
                            setOpenMenu(null);
                            onOpenExtensions();
                          }}
                          className="text-micro font-medium text-secondary hover:text-ink"
                        >
                          管理全部 →
                        </button>
                      )}
                    </div>
                    <div className="mt-1 max-h-52 space-y-1 overflow-y-auto">
                      {linkedExtensions.map((ext) => {
                        const enabledHere = !disabledSet.has(ext.id);
                        return (
                          <div
                            key={ext.id}
                            className="flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 transition-colors hover:bg-hover"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={cn(
                                    'h-1.5 w-1.5 rounded-full',
                                    enabledHere ? 'bg-emerald-500' : 'bg-muted',
                                  )}
                                />
                                <span className="truncate text-body-sm font-medium text-ink">
                                  {ext.name}
                                </span>
                              </div>
                              <div className="mt-0.5 text-micro text-muted">
                                {ext.discoveredTools.length} 项能力
                                {ext.requireConfirmation ? ' · 调用前确认' : ''}
                              </div>
                            </div>
                            <Switch
                              size="small"
                              value={enabledHere}
                              onChange={() => onToggleChatMcpServer?.(ext.id)}
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {attachments.map((file, index) => (
            <Tag
              key={`${file.name}-${index}`}
              variant="light"
              closable
              onClose={() => onRemoveAttachment(index)}
              icon={<FileTypeIcon title={file.name} size={16} />}
              maxWidth={210}
            >
              {file.name}
            </Tag>
          ))}
        </div>
      )}

      {(audioFeedback || isTranscribingAudio) && (
        <p
          role={
            audioFeedback?.includes('失败') || audioFeedback?.includes('无法')
              ? 'alert'
              : 'status'
          }
          className="px-4 pt-2.5 text-body-sm text-secondary"
        >
          {isTranscribingAudio ? '正在转写语音…' : audioFeedback}
        </p>
      )}
      {feedbackToShow && (
        <p role="alert" className="px-4 pt-2.5 text-body-sm text-amber-600 dark:text-amber-400">
          {feedbackToShow}
        </p>
      )}

      {/* 舒展 15px 输入区 */}
      <textarea
        ref={textareaRef}
        rows={1}
        autoFocus={autoFocus}
        value={value}
        onChange={(event) => {
          setMentionDismissed(false);
          onChange(event.target.value);
        }}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        className="block max-h-[210px] min-h-[60px] w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-body-lg leading-relaxed text-ink outline-none placeholder:text-muted"
      />

      {/* 精简两区底部工具栏 */}
      <div
        ref={toolbarRef}
        className="flex flex-wrap items-center justify-between gap-2 px-3 pb-3"
      >
        {/* 左侧仅留最核心 3 项 */}
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {/* @ 选择知识库 */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'kb' ? null : 'kb'))}
              className={cn(
                'flex h-8.5 items-center gap-1.5 rounded-full border px-3 text-body-sm transition-colors',
                selectedKb
                  ? 'border-brand/30 bg-brand-soft font-medium text-brand'
                  : 'border-line bg-subtle/65 text-secondary hover:border-line-strong hover:text-ink',
              )}
            >
              <AtSign size={14} strokeWidth={1.9} />
              <span>{selectedKb ? '切换知识库' : '知识库'}</span>
            </button>

            {openMenu === 'kb' && (
              <div className="popover-shadow absolute bottom-full left-0 z-30 mb-2 w-72 rounded-2xl border border-line bg-elevated p-1.5">
                <div className="px-3 py-1.5 text-label font-medium text-muted">
                  选择检索范围（输入 @ 也可快速唤起）
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onSelectKnowledgeBase(null);
                    setOpenMenu(null);
                  }}
                  className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-body text-secondary transition-colors hover:bg-hover hover:text-ink"
                >
                  <span>自由对话（不关联知识库）</span>
                  {selectedKnowledgeBaseId === null && (
                    <Check size={14} className="text-brand" />
                  )}
                </button>
                <div className="max-h-56 overflow-y-auto">
                  {knowledgeBases.map((kb) => {
                    const isSelected = selectedKnowledgeBaseId === kb.id;
                    return (
                      <button
                        key={kb.id}
                        type="button"
                        onClick={() => {
                          onSelectKnowledgeBase(kb.id);
                          setOpenMenu(null);
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-body text-secondary transition-colors hover:bg-hover hover:text-ink"
                      >
                        <span className="min-w-0 truncate">{kb.name}</span>
                        <span className="flex shrink-0 items-center gap-1.5 text-label tabular-nums text-muted">
                          <span>{kb.documentCount} 篇</span>
                          {isSelected && <Check size={14} className="text-brand" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* 场景模式（问答 / 深度研究 / 摘要，深度研究自动开启深度思考） */}
          <Dropdown
            options={modeDropdownOptions}
            onClick={(opt) => onSelectTaskMode(opt.value as HarnessTaskMode)}
            trigger="click"
            placement="top-left"
            minColumnWidth={252}
          >
            <button
              type="button"
              className={cn(
                'flex h-8.5 items-center gap-1.5 rounded-full border px-3 text-body-sm transition-colors',
                taskMode !== 'answer'
                  ? 'border-brand/30 bg-brand-soft font-medium text-brand'
                  : 'border-line bg-subtle/65 text-secondary hover:border-line-strong hover:text-ink',
              )}
            >
              <ActiveModeIcon size={14} strokeWidth={1.85} />
              <span>{activeMode.label}</span>
              <ChevronDown size={13} className="opacity-70" />
            </button>
          </Dropdown>
        </div>

        {/* 右侧：模型 + 附件 + 语音 + 发送 */}
        <div className="ml-auto flex items-center gap-1">
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'model' ? null : 'model'))}
              className="flex h-8.5 items-center gap-1.5 rounded-full px-2.5 text-body-sm text-secondary transition-colors hover:bg-hover hover:text-ink"
            >
              <Sparkles size={13.5} className="text-brand" />
              <span className="max-w-[138px] truncate">
                {selectedModel || '选择模型'}
              </span>
              <ChevronDown size={12.5} className="text-muted" />
            </button>

            {openMenu === 'model' && (
              <div className="popover-shadow absolute right-0 bottom-full z-30 mb-2 w-72 rounded-2xl border border-line bg-elevated p-2">
                <div className="pb-1.5">
                  <input
                    autoFocus
                    value={modelSearch}
                    onChange={(event) => setModelSearch(event.target.value)}
                    placeholder="搜索可用模型…"
                    className="h-8.5 w-full rounded-xl border border-line bg-canvas px-3 text-body-sm text-ink outline-none focus:border-brand"
                  />
                </div>
                <div className="max-h-56 overflow-y-auto">
                  {filteredModels.length === 0 ? (
                    <div className="px-3 py-3 text-body-sm text-muted">
                      未拉取到模型列表，请检查端点设置
                    </div>
                  ) : (
                    filteredModels.map((model) => (
                      <button
                        key={model.id}
                        type="button"
                        onClick={() => {
                          onSelectModel(model.id);
                          setOpenMenu(null);
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-body-sm text-secondary transition-colors hover:bg-hover hover:text-ink"
                      >
                        <span className="min-w-0 truncate">{model.id}</span>
                        {selectedModel === model.id && (
                          <Check size={14} className="shrink-0 text-brand" />
                        )}
                      </button>
                    ))
                  )}
                </div>
                <div className="mt-1 border-t border-line pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      onOpenSettings();
                    }}
                    className="w-full rounded-xl px-3 py-1.5 text-left text-body-sm text-brand transition-colors hover:bg-hover"
                  >
                    管理外部 API 与模型设置…
                  </button>
                </div>
              </div>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".txt,.md,.markdown,.json,.csv,.ts,.tsx,.js,.py"
            className="hidden"
            onChange={(event) => void handleFileChange(event)}
          />
          <Tooltip content="附加文件（也支持直接拖入对话区）">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              aria-label="附加文件"
              className="flex h-8.5 w-8.5 items-center justify-center rounded-full text-secondary transition-colors hover:bg-hover hover:text-ink"
            >
              <Paperclip size={16} strokeWidth={1.8} />
            </button>
          </Tooltip>

          <Tooltip
            content={
              isTranscribingAudio
                ? '取消语音转写'
                : !audioTranscriptionEnabled
                  ? '前往配置音频转写服务'
                  : isRecordingAudio
                    ? '停止录音并转写'
                    : '语音输入'
            }
          >
            <button
              type="button"
              onClick={handleAudioButtonClick}
              disabled={isStreaming}
              aria-label="语音输入"
              className={cn(
                'flex h-8.5 items-center justify-center rounded-full transition-colors disabled:opacity-50',
                isRecordingAudio
                  ? 'gap-1.5 bg-red-500/12 px-3 text-body-sm font-medium text-red-600'
                  : 'w-8.5 text-secondary hover:bg-hover hover:text-ink',
              )}
            >
              {isTranscribingAudio ? (
                <X size={15} />
              ) : isRecordingAudio ? (
                <>
                  <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />
                  <span>停止</span>
                </>
              ) : (
                <Mic size={16} strokeWidth={1.8} />
              )}
            </button>
          </Tooltip>

          {isStreaming ? (
            <button
              type="button"
              onClick={onStopStreaming}
              aria-label="停止生成"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand text-white transition-opacity hover:opacity-90"
            >
              <Square size={12} fill="currentColor" />
            </button>
          ) : (
            <button
              type="button"
              disabled={!canSend}
              onClick={onSubmit}
              aria-label="发送"
              className={cn(
                'flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-all',
                canSend
                  ? 'bg-brand text-white shadow-accent hover:opacity-92 active:scale-95'
                  : 'cursor-not-allowed bg-subtle text-muted',
              )}
            >
              <ArrowUp size={17} strokeWidth={2.2} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
