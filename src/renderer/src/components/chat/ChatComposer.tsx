import {
  ArrowUp,
  Brain,
  BookOpen,
  Check,
  ChevronDown,
  Mic,
  Paperclip,
  ShieldCheck,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, KeyboardEvent } from 'react';
import { cn } from '../../lib/cn';
import type {
  ComposerAttachment,
  KnowledgeBase,
  HarnessTaskMode,
  RemoteModelInfo,
} from '../../types/workspace';
import { MAX_AUDIO_TRANSCRIPTION_BYTES } from '../../../../shared/document-types';

const MAX_CHAT_ATTACHMENT_FILE_BYTES = 300 * 1024;
const MAX_CHAT_ATTACHMENT_TOTAL_BYTES = 1024 * 1024;
const MAX_CHAT_ATTACHMENT_COUNT = 8;

interface ChatComposerProps {
  value: string;
  isStreaming: boolean;
  knowledgeBases: KnowledgeBase[];
  selectedKnowledgeBaseId: string | null;
  ragOnly: boolean;
  enableThinking: boolean;
  taskMode: HarnessTaskMode;
  availableModels: RemoteModelInfo[];
  selectedModel: string;
  attachments: ComposerAttachment[];
  placeholder?: string;
  autoFocus?: boolean;
  onChange: (value: string) => void;
  onSelectKnowledgeBase: (kbId: string | null) => void;
  onToggleRagOnly: () => void;
  onToggleThinking: () => void;
  onSelectTaskMode: (mode: HarnessTaskMode) => void;
  onSelectModel: (modelId: string) => void;
  onAddAttachments: (files: ComposerAttachment[]) => void;
  onRemoveAttachment: (index: number) => void;
  audioTranscriptionEnabled: boolean;
  onTranscribeAudio: (audio: Blob, fileName: string, signal?: AbortSignal) => Promise<string>;
  onOpenSettings: () => void;
  onSubmit: () => void;
  onStopStreaming: () => void;
}

export function ChatComposer({
  value,
  isStreaming,
  knowledgeBases,
  selectedKnowledgeBaseId,
  ragOnly,
  enableThinking,
  taskMode,
  availableModels,
  selectedModel,
  attachments,
  placeholder = '输入问题，或选择下方知识库开始检索对话...',
  autoFocus = false,
  onChange,
  onSelectKnowledgeBase,
  onToggleRagOnly,
  onToggleThinking,
  onSelectTaskMode,
  onSelectModel,
  onAddAttachments,
  onRemoveAttachment,
  audioTranscriptionEnabled,
  onTranscribeAudio,
  onOpenSettings,
  onSubmit,
  onStopStreaming,
}: ChatComposerProps) {
  const [openMenu, setOpenMenu] = useState<'kb' | 'model' | null>(null);
  const [modelSearch, setModelSearch] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const transcriptionAbortRef = useRef<AbortController | null>(null);
  const recordingLimitTimerRef = useRef<number | null>(null);
  const [isRecordingAudio, setIsRecordingAudio] = useState(false);
  const [isTranscribingAudio, setIsTranscribingAudio] = useState(false);
  const [audioFeedback, setAudioFeedback] = useState<string | null>(null);
  const [attachmentFeedback, setAttachmentFeedback] = useState<string | null>(null);

  const selectedKb = knowledgeBases.find((kb) => kb.id === selectedKnowledgeBaseId) ?? null;
  const canSend = (value.trim().length > 0 || attachments.length > 0) && !isStreaming;

  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    if (!q) {
      return availableModels;
    }
    return availableModels.filter(
      (item) =>
        item.id.toLowerCase().includes(q) ||
        (item.name && item.name.toLowerCase().includes(q)),
    );
  }, [availableModels, modelSearch]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) {
      return;
    }
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 200)}px`;
  }, [value]);

  useEffect(() => {
    if (!openMenu) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (toolbarRef.current && !toolbarRef.current.contains(event.target as Node)) {
        setOpenMenu(null);
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    return () => window.removeEventListener('mousedown', handlePointerDown);
  }, [openMenu]);

  useEffect(() => () => {
    if (recordingLimitTimerRef.current !== null) window.clearTimeout(recordingLimitTimerRef.current);
    transcriptionAbortRef.current?.abort();
    audioStreamRef.current?.getTracks().forEach(track => track.stop());
    const recorder = mediaRecorderRef.current;
    if (recorder?.state === 'recording') {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      recorder.onerror = null;
      recorder.stop();
    }
    audioChunksRef.current = [];
  }, []);

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (canSend) {
        onSubmit();
      }
    }
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (!files || files.length === 0) {
      return;
    }
    setAttachmentFeedback(null);
    const loaded: ComposerAttachment[] = [];
    const rejected: string[] = [];
    let acceptedBytes = attachments.reduce((total, attachment) => total + (attachment.sizeBytes ?? 0), 0);
    let acceptedCount = attachments.length;
    for (const file of Array.from(files)) {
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
        rejected.push(`${file.name} 读取失败${error instanceof Error ? `：${error.message}` : ''}`);
      }
    }
    if (loaded.length > 0) onAddAttachments(loaded);
    if (rejected.length > 0) {
      const firstFailures = rejected.slice(0, 3).join('；');
      setAttachmentFeedback(`${firstFailures}${rejected.length > 3 ? `；另有 ${rejected.length - 3} 个文件未添加` : ''}`);
    }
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
      const supportedMimeType = ['audio/webm;codecs=opus', 'audio/mp4']
        .find(mimeType => MediaRecorder.isTypeSupported(mimeType));
      const recorder = supportedMimeType ? new MediaRecorder(stream, { mimeType: supportedMimeType }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      audioChunksRef.current = [];
      recorder.ondataavailable = event => {
        if (event.data.size > 0) audioChunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        setAudioFeedback('麦克风录音失败，请检查设备连接和系统权限');
        setIsRecordingAudio(false);
        stream.getTracks().forEach(track => track.stop());
        audioStreamRef.current = null;
        mediaRecorderRef.current = null;
      };
      recorder.onstop = () => {
        const mimeType = recorder.mimeType.split(';', 1)[0]?.toLowerCase() || 'audio/webm';
        const extension = mimeType === 'audio/mp4' ? 'm4a' : mimeType === 'audio/ogg' ? 'ogg' : mimeType === 'audio/wav' || mimeType === 'audio/x-wav' ? 'wav' : 'webm';
        const audio = new Blob(audioChunksRef.current, { type: mimeType });
        audioChunksRef.current = [];
        stream.getTracks().forEach(track => track.stop());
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
        void onTranscribeAudio(audio, `语音输入-${timestamp}.${extension}`, transcriptionAbort.signal)
          .then(transcript => {
            const normalizedTranscript = transcript.trim();
            if (!normalizedTranscript) {
              setAudioFeedback('没有识别到语音内容');
              return;
            }
            const currentValue = textareaRef.current?.value ?? value;
            onChange(`${currentValue}${currentValue.trim() ? ' ' : ''}${normalizedTranscript}`);
            setAudioFeedback('语音已转成文字');
            textareaRef.current?.focus();
          })
          .catch(error => {
            if (!transcriptionAbort.signal.aborted) setAudioFeedback(error instanceof Error ? error.message : '语音转写失败');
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
      audioStreamRef.current?.getTracks().forEach(track => track.stop());
      audioStreamRef.current = null;
      setAudioFeedback(error instanceof Error ? `无法访问麦克风：${error.message}` : '无法访问麦克风，请检查系统权限');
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

  return (
    <div className="composer-shadow relative rounded-2xl border border-line-strong bg-surface transition-colors focus-within:border-ink/40">
      {/* 附件预览条 */}
      {attachments.length > 0 && (
        <div className="flex flex-wrap gap-1.5 px-3.5 pt-3">
          {attachments.map((file, index) => (
            <span
              key={`${file.name}-${index}`}
              className="inline-flex max-w-[220px] items-center gap-1.5 rounded-lg border border-line bg-subtle px-2.5 py-1 text-[12px] text-secondary"
            >
              <Paperclip size={12} className="shrink-0 text-muted" />
              <span className="truncate">{file.name}</span>
              <button
                type="button"
                onClick={() => onRemoveAttachment(index)}
                aria-label={`移除 ${file.name}`}
                className="text-muted transition-colors hover:text-ink"
              >
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
      )}

      {/* 多行输入区 */}
      {(audioFeedback || isTranscribingAudio) && (
        <p role={audioFeedback?.includes('失败') || audioFeedback?.includes('无法') ? 'alert' : 'status'} className="px-4 pt-2 text-[11px] text-secondary">
          {isTranscribingAudio ? '正在转写语音…' : audioFeedback}
        </p>
      )}
      {attachmentFeedback && <p role="alert" className="px-4 pt-2 text-[11px] text-amber-700 dark:text-amber-300">{attachmentFeedback}</p>}
      <textarea
        ref={textareaRef}
        rows={1}
        autoFocus={autoFocus}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        className="block max-h-[200px] min-h-[54px] w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-[14.5px] leading-relaxed text-ink outline-none placeholder:text-muted"
      />

      {/* 底部工具栏 */}
      <div
        ref={toolbarRef}
        className="flex items-center justify-between gap-2 px-2.5 pb-2.5"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={handleAudioButtonClick}
            disabled={isStreaming}
            aria-label={isRecordingAudio ? '停止录音并转写' : isTranscribingAudio ? '取消语音转写' : '使用语音输入'}
            aria-pressed={isRecordingAudio}
            title={isTranscribingAudio ? '取消语音转写' : !audioTranscriptionEnabled ? '先启用音频转写服务' : isRecordingAudio ? '停止录音并转成文字' : '录音会发送到已配置的转写服务'}
            className={cn(
              'flex h-8 w-8 items-center justify-center rounded-lg transition-colors disabled:cursor-wait disabled:opacity-50',
              isRecordingAudio ? 'bg-red-500/10 text-red-600' : 'text-secondary hover:bg-hover hover:text-ink',
            )}
          >
            {isTranscribingAudio ? <X size={14} /> : isRecordingAudio ? <Square size={12} fill="currentColor" /> : <Mic size={15} strokeWidth={1.8} />}
          </button>

          <select
            value={taskMode}
            onChange={(event) => onSelectTaskMode(event.target.value as HarnessTaskMode)}
            aria-label="Harness 任务模式"
            title="选择 Harness 任务模式"
            className="h-8 rounded-lg bg-transparent px-1.5 text-[12px] text-muted outline-none hover:bg-hover hover:text-ink"
          >
            <option value="answer">回答</option>
            <option value="research">研究</option>
            <option value="summary">摘要</option>
          </select>

          {/* 添加文件 */}
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".txt,.md,.markdown,.json,.csv,.ts,.tsx,.js,.py"
            className="hidden"
            onChange={(event) => void handleFileChange(event)}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="附加文本或 Markdown 文件，最多 8 个、合计 1 MiB，单个不超过 300 KB"
            aria-label="附加文件"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-hover hover:text-ink"
          >
            <Paperclip size={15} strokeWidth={1.8} />
          </button>

          {/* 知识库选择器 */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'kb' ? null : 'kb'))}
              className={cn(
                'flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] transition-colors',
                selectedKb
                  ? 'bg-subtle font-medium text-ink hover:bg-hover'
                  : 'text-secondary hover:bg-hover hover:text-ink',
              )}
            >
              <BookOpen size={13.5} strokeWidth={1.8} />
              <span className="max-w-[140px] truncate">
                {selectedKb ? selectedKb.name : '选择知识库'}
              </span>
              <ChevronDown size={13} className="text-muted" />
            </button>

            {openMenu === 'kb' && (
              <div className="absolute bottom-full left-0 z-30 mb-2 w-64 rounded-xl border border-line bg-surface p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.14)]">
                <div className="px-2.5 py-1.5 text-[11px] font-medium text-muted">
                  知识库检索范围
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onSelectKnowledgeBase(null);
                    setOpenMenu(null);
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[12.5px] text-secondary transition-colors hover:bg-hover hover:text-ink"
                >
                  <span>仅自由对话（不检索）</span>
                  {selectedKnowledgeBaseId === null && (
                    <Check size={14} className="text-ink" />
                  )}
                </button>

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
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] text-secondary transition-colors hover:bg-hover hover:text-ink"
                    >
                      <span className="min-w-0 truncate">{kb.name}</span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        <span className="text-[11px] tabular-nums text-muted">
                          {kb.documentCount} 篇 ·{' '}
                          {kb.rag.useGlobalEmbedding
                            ? '全局'
                            : `${kb.rag.embedding.dimensions}d`}
                        </span>
                        {isSelected && <Check size={14} className="text-ink" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* 严格仅知识库回答开关 */}
          {selectedKb && (
            <button
              type="button"
              onClick={onToggleRagOnly}
              title="开启后将仅依据知识库原文作答，降低模型幻觉"
              className={cn(
                'flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] transition-colors',
                ragOnly
                  ? 'bg-accent text-accent-fg'
                  : 'text-muted hover:bg-hover hover:text-ink',
              )}
            >
              <ShieldCheck size={13.5} strokeWidth={1.8} />
              <span>仅知识库</span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleThinking}
            title="向模型发送思考模式设置，实际效果取决于所选模型是否支持"
            aria-pressed={enableThinking}
            className={cn(
              'flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] transition-colors',
              enableThinking
                ? 'bg-accent text-accent-fg'
                : 'text-muted hover:bg-hover hover:text-ink',
            )}
          >
            <Brain size={13.5} strokeWidth={1.8} />
            <span>思考</span>
          </button>

          {/* 实时模型选择器 */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'model' ? null : 'model'))}
              className="flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] text-muted transition-colors hover:bg-hover hover:text-ink"
            >
              <Sparkles size={13} strokeWidth={1.8} />
              <span className="max-w-[160px] truncate">
                {selectedModel || '选择模型'}
              </span>
              <ChevronDown size={13} />
            </button>

            {openMenu === 'model' && (
              <div className="absolute bottom-full left-0 z-30 mb-2 w-68 rounded-xl border border-line bg-surface p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.14)]">
                <div className="px-1.5 pb-1.5">
                  <input
                    autoFocus
                    value={modelSearch}
                    onChange={(event) => setModelSearch(event.target.value)}
                    placeholder="筛选模型..."
                    className="h-8 w-full rounded-lg border border-line bg-canvas px-2.5 text-[12px] text-ink outline-none focus:border-ink/40"
                  />
                </div>
                <div className="max-h-56 overflow-y-auto">
                  {filteredModels.length === 0 ? (
                    <div className="px-2.5 py-3 text-[12px] text-muted">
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
                        className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] text-secondary transition-colors hover:bg-hover hover:text-ink"
                      >
                        <span className="min-w-0 truncate">{model.id}</span>
                        {selectedModel === model.id && (
                          <Check size={13.5} className="shrink-0 text-ink" />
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
                    className="w-full rounded-lg px-2.5 py-1.5 text-left text-[12px] text-muted transition-colors hover:bg-hover hover:text-ink"
                  >
                    管理外部 API 与端点设置...
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* 发送 / 停止按钮 */}
        {isStreaming ? (
          <button
            type="button"
            onClick={onStopStreaming}
            aria-label="停止生成"
            title="停止生成"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent text-accent-fg transition-opacity hover:opacity-85"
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
              'flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-all',
              canSend
                ? 'bg-accent text-accent-fg hover:opacity-90'
                : 'cursor-not-allowed bg-subtle text-muted',
            )}
          >
            <ArrowUp size={16} strokeWidth={2.2} />
          </button>
        )}
      </div>
    </div>
  );
}
