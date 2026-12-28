import {
  ArrowUp,
  BookOpen,
  Check,
  ChevronDown,
  Compass,
  FileSearch,
  MessageCircle,
  Mic,
  Paperclip,
  ShieldCheck,
  Square,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, KeyboardEvent } from 'react';
import { Dropdown, Switch, Tag, Tooltip } from 'tdesign-react';
import type { DropdownOption } from 'tdesign-react';
import { MAX_AUDIO_TRANSCRIPTION_BYTES } from '../../../../shared/document-types';
import { cn } from '../../lib/cn';
import { api } from '../../lib/api';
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

const MAX_CHAT_ATTACHMENT_TEXT_BYTES = 300 * 1024;
const MAX_CHAT_BINARY_FILE_BYTES = 25 * 1024 * 1024;
const MAX_CHAT_TEXT_TOTAL_BYTES = 1024 * 1024;
const MAX_CHAT_ATTACHMENT_COUNT = 8;
const LEGACY_OFFICE_EXTS = new Set(['.doc', '.xls', '.ppt']);
const BINARY_ATTACH_EXTS = new Set(['.docx', '.xlsx', '.pptx', '.pdf']);

function fileExtOf(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx).toLowerCase() : '';
}

export async function readComposerFiles(
  fileList: FileList | File[],
  existing: ComposerAttachment[],
): Promise<{ loaded: ComposerAttachment[]; feedback: string | null }> {
  const loaded: ComposerAttachment[] = [];
  const rejected: string[] = [];
  let acceptedTextBytes = existing.reduce(
    (total, attachment) => total + (attachment.pluginFileId ? 0 : (attachment.sizeBytes ?? 0)),
    0,
  );
  let addedCount = 0;

  for (const file of Array.from(fileList)) {
    if (existing.length + addedCount >= MAX_CHAT_ATTACHMENT_COUNT) {
      rejected.push(`${file.name} 超过最多 ${MAX_CHAT_ATTACHMENT_COUNT} 个附件限制`);
      continue;
    }
    const ext = fileExtOf(file.name);
    if (LEGACY_OFFICE_EXTS.has(ext)) {
      rejected.push(`${file.name} 是旧版格式，请先另存为 .${ext === '.doc' ? 'docx' : ext === '.xls' ? 'xlsx' : 'pptx'} 后再上传`);
      continue;
    }
    try {
      if (!BINARY_ATTACH_EXTS.has(ext) && file.size <= MAX_CHAT_ATTACHMENT_TEXT_BYTES) {
        if (acceptedTextBytes + file.size > MAX_CHAT_TEXT_TOTAL_BYTES) {
          rejected.push(`${file.name} 会使文本附件总量超过 1 MiB`);
          continue;
        }
        const content = await file.text();
        loaded.push({ name: file.name, content, sizeBytes: file.size });
        acceptedTextBytes += file.size;
        addedCount += 1;
      } else if (BINARY_ATTACH_EXTS.has(ext) || ext === '.csv' || ext === '.json') {
        if (file.size > MAX_CHAT_BINARY_FILE_BYTES) {
          rejected.push(`${file.name} 超过 25 MB 限制`);
          continue;
        }
        const uploaded = await api.uploadPluginFile(file);
        loaded.push({
          name: uploaded.name,
          pluginFileId: uploaded.id,
          mimeType: uploaded.mimeType,
          sizeBytes: uploaded.sizeBytes,
        });
        addedCount += 1;
      } else {
        // 其他文本代码类（.py/.ts 等）
        if (file.size > MAX_CHAT_ATTACHMENT_TEXT_BYTES) {
          rejected.push(`${file.name} 超过单个文本 300 KB 限制`);
          continue;
        }
        const content = await file.text();
        loaded.push({ name: file.name, content, sizeBytes: file.size });
        acceptedTextBytes += file.size;
        addedCount += 1;
      }
    } catch (error) {
      rejected.push(`${file.name} 上传失败${error instanceof Error ? `：${error.message}` : ''}`);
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
  selectedKnowledgeBaseIds?: string[];
  linkedExtensions?: McpServerRecord[];
  disabledMcpServerIds?: string[];
  taskMode: HarnessTaskMode;
  ragOnly?: boolean;
  onToggleRagOnly?: (value: boolean) => void;
  availableModels: RemoteModelInfo[];
  selectedModel: string;
  attachments: ComposerAttachment[];
  placeholder?: string;
  autoFocus?: boolean;
  externalFeedback?: string | null;
  onChange: (value: string) => void;
  onChangeKnowledgeBaseIds: (ids: string[]) => void;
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
  onStopStreaming: () => void;  spacious?: boolean;

}

export function ChatComposer({
  value,
  isStreaming,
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
  attachments,
  placeholder = '输入问题，敲 @ 选择知识库，或拖入文档直接提问…',
  autoFocus = false,
  spacious = false,
  externalFeedback = null,
  onChange,
  onChangeKnowledgeBaseIds,
  onToggleChatMcpServer,
  onSelectTaskMode,
  onSelectModel,
  onAddAttachments,
  onRemoveAttachment,
  audioTranscriptionEnabled,
  onTranscribeAudio,
  onOpenSettings,
  onOpenExtensions,
  themePackId = 'modern-ai',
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

  const selectedIds = useMemo(() => {
    if (selectedKnowledgeBaseIds) return selectedKnowledgeBaseIds;
    return selectedKnowledgeBaseId ? [selectedKnowledgeBaseId] : [];
  }, [selectedKnowledgeBaseIds, selectedKnowledgeBaseId]);
  const selectedKbs = useMemo(
    () => selectedIds.map(id => knowledgeBases.find(kb => kb.id === id)).filter((kb): kb is KnowledgeBase => Boolean(kb)),
    [selectedIds, knowledgeBases],
  );
  const selectedKb = selectedKbs[0] ?? null;
  const ragOnlyActive = ragOnly && selectedIds.length > 0;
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
    onChangeKnowledgeBaseIds(selectedIds.includes(kb.id) || selectedIds.length >= 5 ? selectedIds : [...selectedIds, kb.id]);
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
          <Icon size={15} className="mt-0.5 shrink-0 text-brand-fg" />
          <div>
            <div className="text-body font-medium text-ink">{item.label}</div>
            <div className="text-label text-muted">{item.description}</div>
          </div>
        </div>
      ),
    };
  });

  const hasContextBar = selectedKbs.length > 0 || attachments.length > 0;
  const feedbackToShow = externalFeedback || attachmentFeedback;

  return (
    <div data-composer-shell className="relative rounded-[22px] border border-line bg-surface shadow-[0_2px_6px_rgba(24,24,43,0.02),0_16px_40px_-16px_rgba(24,24,43,0.08)] transition-all focus-within:border-line-strong focus-within:shadow-[0_2px_6px_rgba(24,24,43,0.03),0_20px_48px_-16px_rgba(24,24,43,0.12)] dark:shadow-[0_8px_32px_rgba(0,0,0,0.3)]">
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
                    ? 'bg-active font-medium text-brand-fg'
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
        <div className="flex flex-wrap items-center gap-2 px-4 pt-3 pb-0.5">
          {selectedKbs.map(kb => (
            <div key={kb.id} className="inline-flex items-center gap-1.5 rounded-full border border-brand/20 bg-brand-soft/60 py-1 pr-1.5 pl-1.5 text-body-sm text-ink">
              <KnowledgeBaseIcon name={kb.name} id={kb.id} icon={kb.icon} size="sm" className="!h-5 !w-5 !rounded-full" />
              <span className="max-w-[150px] truncate font-medium">{kb.name}</span>
              <button
                type="button"
                onClick={() => onChangeKnowledgeBaseIds(selectedIds.filter(id => id !== kb.id))}
                aria-label={`移除知识库 ${kb.name}`}
                className="flex h-5 w-5 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-ink"
              >
                <X size={12} />
              </button>
            </div>
          ))}
          {selectedKbs.length > 1 && (
            <span className="text-caption text-muted">已同时挂载 {selectedKbs.length} 个库（跨库检索对比）</span>
          )}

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
        className={cn("block max-h-[240px] w-full resize-none bg-transparent px-5 pt-4 pb-2 text-[15px] leading-relaxed text-ink outline-none placeholder:text-muted", spacious ? "min-h-[136px]" : "min-h-[62px]")}
      />

      {/* 精简两区底部工具栏 */}
      <div
        ref={toolbarRef}
        className="flex flex-wrap items-center justify-between gap-2 px-4 pb-3.5 pt-1.5"
      >
        {/* 左侧轻量文字工具项 */}
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          {/* @ 选择知识库 */}
          <div className="relative">
            <Tooltip
              placement="top"
              content={
                selectedIds.length === 0
                  ? '纯自由对话：不会检索任何知识库。点这里可挂载参考知识库。'
                  : ragOnlyActive
                    ? '仅知识库模式：严格只根据挂载的知识库回答。点击可增删或清空挂载。'
                    : '已挂载参考知识库：自由对话模式下仅在问题涉及库内资料时才按需查询（不会每句都搜）。开启右侧「仅知识库」可强制只查库。'
              }
            >
            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'kb' ? null : 'kb'))}
              className={cn(
                'flex h-8 items-center gap-1.5 rounded-lg px-2 text-body-sm transition-colors hover:bg-hover',
                selectedKbs.length > 0
                  ? 'font-medium text-ink'
                  : 'text-secondary hover:text-ink',
              )}
            >
              <BookOpen size={14.5} strokeWidth={1.8} className="text-muted" />
              <span className="max-w-[110px] truncate">{selectedKbs.length > 1 ? `${selectedKbs.length} 个知识库` : selectedKb ? selectedKb.name : '知识库'}</span>
              <ChevronDown size={12.5} className="text-muted" />
            </button>
            </Tooltip>

            {openMenu === 'kb' && (
              <div className="popover-shadow absolute bottom-full left-0 z-30 mb-2 w-80 rounded-2xl border border-line bg-elevated p-2">
                <div className="flex items-center justify-between px-2.5 py-1.5">
                  <span className="text-label font-medium text-muted">选择检索知识库（可多选，最多 5 个）</span>
                  {selectedIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => onChangeKnowledgeBaseIds([])}
                      className="text-micro font-medium text-secondary hover:text-ink"
                    >
                      清空
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onChangeKnowledgeBaseIds([])}
                  className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-body text-secondary transition-colors hover:bg-hover hover:text-ink"
                >
                  <span>自由对话（不关联知识库）</span>
                  {selectedIds.length === 0 && <Check size={14} className="text-brand-fg" />}
                </button>
                <div className="mt-1 max-h-60 space-y-0.5 overflow-y-auto">
                  {knowledgeBases.map((kb) => {
                    const isSelected = selectedIds.includes(kb.id);
                    const reachedMax = !isSelected && selectedIds.length >= 5;
                    return (
                      <button
                        key={kb.id}
                        type="button"
                        disabled={reachedMax}
                        onClick={() => {
                          onChangeKnowledgeBaseIds(
                            isSelected
                              ? selectedIds.filter(id => id !== kb.id)
                              : [...selectedIds, kb.id].slice(0, 5),
                          );
                        }}
                        className={cn(
                          'flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-body transition-colors',
                          isSelected ? 'bg-brand-soft/60 font-medium text-brand-fg' : 'text-secondary hover:bg-hover hover:text-ink',
                          reachedMax && 'cursor-not-allowed opacity-45',
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span className={cn('flex h-4 w-4 shrink-0 items-center justify-center rounded border', isSelected ? 'border-brand bg-accent text-accent-fg' : 'border-line-strong')}>
                            {isSelected && <Check size={11} />}
                          </span>
                          <span className="min-w-0 truncate">{kb.name}</span>
                        </span>
                        <span className="shrink-0 text-label tabular-nums text-muted">{kb.documentCount} 篇</span>
                      </button>
                    );
                  })}
                </div>
                <div className="mt-1.5 border-t border-line px-2.5 pt-2 text-right">
                  <button type="button" onClick={() => setOpenMenu(null)} className="rounded-lg px-2 py-0.5 text-label font-medium text-brand-fg hover:bg-hover">完成</button>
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
                'flex h-8 items-center gap-1.5 rounded-lg px-2 text-body-sm transition-colors hover:bg-hover',
                taskMode !== 'answer' ? 'font-medium text-ink' : 'text-secondary hover:text-ink',
              )}
            >
              <ActiveModeIcon size={14.5} strokeWidth={1.8} className="text-muted" />
              <span>{activeMode.label}</span>
              <ChevronDown size={12.5} className="text-muted" />
            </button>
          </Dropdown>

          {/* 仅知识库回答：严格只依据已选知识库作答，不调用外部工具或通用知识 */}
          <Tooltip
            content={
              selectedKbs.length > 0
                ? ragOnlyActive
                  ? `已开启：严格只根据「${selectedKbs.map(k => k.name).join('、')}」回答，已停用外部工具与通用知识补充`
                  : '开启后严格只依据所选知识库回答，资料不足时明确说明'
                : '先选择知识库后，可开启仅知识库回答'
            }
            placement="top"
          >
            <button
              type="button"
              disabled={selectedKbs.length === 0}
              aria-pressed={ragOnlyActive}
              onClick={() => onToggleRagOnly?.(!ragOnlyActive)}
              className={cn(
                'flex h-8 items-center gap-1.5 rounded-lg px-2 text-body-sm transition-colors',
                selectedKbs.length === 0
                  ? 'cursor-not-allowed text-muted opacity-50'
                  : ragOnlyActive
                    ? 'font-medium text-brand-fg hover:bg-brand-soft/60'
                    : 'text-secondary hover:bg-hover hover:text-ink',
              )}
            >
              <ShieldCheck size={14.5} strokeWidth={1.8} />
              <span>仅知识库</span>
            </button>
          </Tooltip>

          {linkedExtensions.length > 0 && (() => {
            const disabledSet = new Set(disabledMcpServerIds);
            const activeInChat = linkedExtensions.filter((item) => !disabledSet.has(item.id));
            const allPaused = activeInChat.length === 0;
            const label = allPaused
              ? `已暂停 ${linkedExtensions.length}`
              : activeInChat.length === 1 && linkedExtensions.length === 1
                ? activeInChat[0]!.name
                : `扩展 ${activeInChat.length}/${linkedExtensions.length}`;

            if (ragOnlyActive) {
              return (
                <div
                  className="inline-flex items-center gap-1.5 rounded-full border border-line bg-subtle px-2.5 py-1 text-caption text-secondary"
                  title="仅知识库模式下不会调用外部 MCP 扩展"
                >
                  <ShieldCheck size={11.5} className="text-brand-fg" />
                  <span>外部扩展已停用</span>
                </div>
              );
            }

            return (
              <div ref={mcpMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setOpenMenu((m) => (m === 'mcp' ? null : 'mcp'))}
                  title="点击按当前对话临时开关 MCP 扩展"
                  className={cn(
                    'flex h-8 items-center gap-1.5 rounded-lg px-2 text-body-sm transition-colors hover:bg-hover',
                    allPaused ? 'text-muted' : 'text-secondary hover:text-ink',
                  )}
                >
                  <span
                    className={cn(
                      'h-1.5 w-1.5 rounded-full',
                      allPaused ? 'bg-muted' : 'bg-brand-fg/70',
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
                                {ext.requireConfirmation ? ' · 写入前确认' : ' · 全部自动'}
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

        </div>

        {/* 右侧：模型 + 附件 + 语音 + 发送 */}
        <div className="ml-auto flex items-center gap-1">
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'model' ? null : 'model'))}
              className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-body-sm text-secondary transition-colors hover:bg-hover hover:text-ink"
            >
              <span className="max-w-[160px] truncate font-medium text-secondary">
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
                          <Check size={14} className="shrink-0 text-brand-fg" />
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
                    className="w-full rounded-xl px-3 py-1.5 text-left text-body-sm text-brand-fg transition-colors hover:bg-hover"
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
            accept=".txt,.md,.markdown,.json,.csv,.ts,.tsx,.js,.py,.docx,.xlsx,.pptx,.pdf,.doc,.xls,.ppt"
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
                  ? 'bg-[#1f1f2b] text-white shadow-sm hover:bg-[#34344a] active:scale-95 dark:bg-white dark:text-[#16161d] dark:hover:bg-zinc-200'
                  : 'cursor-not-allowed bg-subtle text-muted',
              )}
            >
              <ArrowUp size={17} strokeWidth={2.4} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
