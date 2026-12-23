import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  CheckCircle2,
  Clipboard,
  FileText,
  FolderOpen,
  Globe,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../../lib/cn';
import { MODAL_BACKDROP_VARIANTS, MODAL_PANEL_VARIANTS } from '../../lib/motion';
import { FileTypeIcon } from '../icons/FileTypeIcon';

export type UploadModalTab = 'files' | 'text' | 'url';

export interface UploadQueueFileItem {
  id: string;
  fileName: string;
  status: 'pending' | 'processing' | 'succeeded' | 'failed';
}

export interface UploadCompletionSummary {
  succeededCount: number;
  skippedCount: number;
  failedCount: number;
  label: string;
}

interface UploadDocumentsModalProps {
  visible: boolean;
  knowledgeBaseName: string;
  activeTab: UploadModalTab;
  onTabChange: (tab: UploadModalTab) => void;
  onClose: () => void;
  onPickFiles: () => void;
  onPickFolder: () => void;
  onDropFiles: (event: DragEvent<HTMLDivElement>) => void;
  onPasteFiles: (files: File[]) => void;
  pasteTitle: string;
  onPasteTitleChange: (value: string) => void;
  pasteContent: string;
  onPasteContentChange: (value: string) => void;
  onSubmitPasteText: () => void;
  urlInput: string;
  onUrlInputChange: (value: string) => void;
  onSubmitUrl: () => void;
  isBusy: boolean;
  statusLabel: string;
  progressPercent?: number;
  queueItems: UploadQueueFileItem[];
  errors: string[];
  completionSummary: UploadCompletionSummary | null;
  onClearCompletion: () => void;
}

/** 原创极简动效：小文件带着轻快弹性，从左侧入口一跳一跳往前蹦进右侧知识库 */
function HoppingFilesAnimation({
  active,
  completed,
  statusLabel,
  progressPercent,
}: {
  active: boolean;
  completed: boolean;
  statusLabel: string;
  progressPercent?: number;
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-subtle/55 px-4 pb-3.5 pt-3">
      <svg
        viewBox="0 0 460 106"
        className="mx-auto block h-[96px] w-full max-w-[460px] select-none overflow-visible"
        role="img"
        aria-label={active ? '文件正在跳跃进入知识库' : '资料已入库'}
      >
        <style>{`
          @keyframes knowria-file-hop {
            0%   { transform: translate(62px, 4px) scale(0.55); opacity: 0; }
            6%   { transform: translate(84px, 0px) scaleX(1.12) scaleY(0.86); opacity: 1; }
            16%  { transform: translate(122px, -25px) rotate(-7deg) scaleX(0.94) scaleY(1.07); opacity: 1; }
            27%  { transform: translate(160px, 0px) rotate(2deg) scaleX(1.12) scaleY(0.86); opacity: 1; }
            38%  { transform: translate(198px, -28px) rotate(6deg) scaleX(0.94) scaleY(1.07); opacity: 1; }
            49%  { transform: translate(236px, 0px) rotate(-2deg) scaleX(1.12) scaleY(0.86); opacity: 1; }
            60%  { transform: translate(274px, -26px) rotate(-6deg) scaleX(0.95) scaleY(1.06); opacity: 1; }
            71%  { transform: translate(312px, 0px) rotate(2deg) scaleX(1.12) scaleY(0.86); opacity: 1; }
            83%  { transform: translate(354px, -31px) rotate(9deg) scale(0.96); opacity: 1; }
            94%  { transform: translate(394px, -6px) rotate(14deg) scale(0.55); opacity: 0.85; }
            100% { transform: translate(400px, 6px) rotate(16deg) scale(0.2); opacity: 0; }
          }
          @keyframes knowria-shadow-hop {
            0%   { transform: translate(62px, 0px) scaleX(0.35); opacity: 0; }
            6%   { transform: translate(84px, 0px) scaleX(1.05); opacity: 0.28; }
            16%  { transform: translate(122px, 0px) scaleX(0.42); opacity: 0.10; }
            27%  { transform: translate(160px, 0px) scaleX(1.05); opacity: 0.28; }
            38%  { transform: translate(198px, 0px) scaleX(0.40); opacity: 0.10; }
            49%  { transform: translate(236px, 0px) scaleX(1.05); opacity: 0.28; }
            60%  { transform: translate(274px, 0px) scaleX(0.42); opacity: 0.10; }
            71%  { transform: translate(312px, 0px) scaleX(1.05); opacity: 0.28; }
            83%  { transform: translate(354px, 0px) scaleX(0.36); opacity: 0.08; }
            94%  { transform: translate(392px, 0px) scaleX(0.5); opacity: 0.12; }
            100% { transform: translate(400px, 0px) scaleX(0.2); opacity: 0; }
          }
          @keyframes knowria-vault-pop {
            0%, 82%, 100% { transform: scale(1); }
            90% { transform: scale(1.06, 0.95); }
            95% { transform: scale(0.98, 1.04); }
          }
          @keyframes knowria-sparkle-pop {
            0%, 80%, 100% { opacity: 0; transform: translateY(4px) scale(0.5); }
            90% { opacity: 0.95; transform: translateY(-5px) scale(1); }
            98% { opacity: 0; transform: translateY(-10px) scale(0.75); }
          }
          @keyframes knowria-done-float {
            0%, 100% { transform: translateY(0px); }
            50% { transform: translateY(-3px); }
          }
          .knowria-hop-file {
            animation: knowria-file-hop 3.15s linear infinite;
            transform-box: fill-box;
            transform-origin: center bottom;
          }
          .knowria-hop-shadow {
            animation: knowria-shadow-hop 3.15s linear infinite;
            transform-box: fill-box;
            transform-origin: center;
          }
          .knowria-vault {
            animation: knowria-vault-pop 1.05s ease-in-out infinite;
            transform-box: fill-box;
            transform-origin: center bottom;
          }
          .knowria-sparkle {
            animation: knowria-sparkle-pop 1.05s ease-out infinite;
            transform-box: fill-box;
            transform-origin: center;
          }
          .knowria-done-badge {
            animation: knowria-done-float 2.4s ease-in-out infinite;
          }
        `}</style>

        {/* 柔和地面虚线跑道 + 5 个落脚点 */}
        <line
          x1="78"
          y1="84"
          x2="376"
          y2="84"
          className="stroke-line-strong"
          strokeWidth="1.5"
          strokeDasharray="4 6"
          strokeLinecap="round"
        />
        {[122, 160, 198, 236, 274, 312].map((cx, idx) => (
          <circle
            key={cx}
            cx={cx}
            cy="84"
            r={idx % 2 === 1 ? 2.4 : 1.5}
            className={idx % 2 === 1 ? 'fill-muted/45' : 'fill-line-strong'}
          />
        ))}

        {/* 左侧起点：敞开的资料托盘 */}
        <g transform="translate(22, 48)">
          <path
            d="M4 10C4 7.8 5.8 6 8 6H20L24 11H44C46.2 11 48 12.8 48 15V32C48 34.2 46.2 36 44 36H8C5.8 36 4 34.2 4 32V10Z"
            className="fill-surface stroke-line-strong"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <path
            d="M6 17H46L44 32C43.8 33.7 42.4 35 40.7 35H11.3C9.6 35 8.2 33.7 8 32L6 17Z"
            className="fill-subtle/90 stroke-line-strong"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          <path
            d="M20 25H32"
            className="stroke-muted/60"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </g>

        {/* 中间跳跃队列：3 份不同格式的小文件错峰一跳一跳往前走 */}
        {active && (
          <>
            {[
              {
                delay: '0s',
                border: '#FDA4AF',
                fold: '#FFE4E6',
                accent: '#E11D48',
              },
              {
                delay: '-1.05s',
                border: '#93C5FD',
                fold: '#DBEAFE',
                accent: '#2563EB',
              },
              {
                delay: '-2.1s',
                border: '#C4B5FD',
                fold: '#EDE9FE',
                accent: '#7C3AED',
              },
            ].map((item, idx) => (
              <g key={idx}>
                {/* 跟随落地的动态小投影 */}
                <ellipse
                  cx="0"
                  cy="85"
                  rx="11"
                  ry="2.6"
                  className="knowria-hop-shadow fill-ink/40"
                  style={{ animationDelay: item.delay }}
                />
                {/* 一跳一跳的小文件本体 */}
                <g
                  className="knowria-hop-file"
                  style={{ animationDelay: item.delay }}
                >
                  <g transform="translate(-12, 54)">
                    <path
                      d="M3 1.5H15L21 7.5V25.5C21 27.15 19.65 28.5 18 28.5H3C1.35 28.5 0 27.15 0 25.5V4.5C0 2.85 1.35 1.5 3 1.5Z"
                      className="fill-surface"
                      stroke={item.border}
                      strokeWidth="1.35"
                      strokeLinejoin="round"
                    />
                    <path
                      d="M14.8 1.7V6.2C14.8 7.1 15.5 7.8 16.4 7.8H20.8L14.8 1.7Z"
                      fill={item.fold}
                    />
                    <path
                      d="M14.8 1.7V6.2C14.8 7.1 15.5 7.8 16.4 7.8H20.8"
                      stroke={item.border}
                      strokeWidth="1.1"
                      strokeLinejoin="round"
                    />
                    {/* 文件里的彩色小徽标与两道细行 */}
                    <rect x="4" y="11" width="6.5" height="2.4" rx="1.2" fill={item.accent} fillOpacity="0.85" />
                    <rect x="4" y="16" width="12.5" height="1.8" rx="0.9" fill={item.accent} fillOpacity="0.28" />
                    <rect x="4" y="20" width="9.5" height="1.8" rx="0.9" fill={item.accent} fillOpacity="0.22" />
                  </g>
                </g>
              </g>
            ))}
          </>
        )}

        {/* 右侧终点：知识库收纳盒（接收文件时轻轻弹一下并冒出微光星点） */}
        <g className={active ? 'knowria-vault' : undefined}>
          <g transform="translate(376, 40)">
            {/* 盒口微光星点 */}
            {active && (
              <g className="knowria-sparkle">
                <circle cx="14" cy="-2" r="2.2" className="fill-amber-400" />
                <circle cx="30" cy="-7" r="2.6" className="fill-emerald-400" />
                <circle cx="44" cy="-1" r="1.9" className="fill-sky-400" />
              </g>
            )}
            {/* 知识库箱体后壁 */}
            <path
              d="M8 14L15 6H45L52 14V40C52 42.8 49.8 45 47 45H13C10.2 45 8 42.8 8 40V14Z"
              className="fill-subtle stroke-ink/50"
              strokeWidth="1.45"
              strokeLinejoin="round"
            />
            {/* 箱口内阴影 */}
            <path
              d="M11 14H49L44.5 8.5H15.5L11 14Z"
              className="fill-ink/10"
            />
            {/* 箱体前板 */}
            <path
              d="M8 15H52V40C52 42.8 49.8 45 47 45H13C10.2 45 8 42.8 8 40V15Z"
              className="fill-surface stroke-ink/60"
              strokeWidth="1.45"
              strokeLinejoin="round"
            />
            {/* 知识库书页纹章 */}
            <path
              d="M22 25.5C22 24.4 22.9 23.5 24 23.5H29C29.8 23.5 30 24 30 24.6V35.5C30 34.7 29.3 34.2 28.5 34.2H24C22.9 34.2 22 33.3 22 32.2V25.5Z"
              className="fill-ink/10 stroke-ink/75"
              strokeWidth="1.35"
              strokeLinejoin="round"
            />
            <path
              d="M38 25.5C38 24.4 37.1 23.5 36 23.5H31C30.2 23.5 30 24 30 24.6V35.5C30 34.7 30.7 34.2 31.5 34.2H36C37.1 34.2 38 33.3 38 32.2V25.5Z"
              className="stroke-ink/75"
              strokeWidth="1.35"
              strokeLinejoin="round"
            />
            {/* 完成态绿色对勾徽章 */}
            {completed && !active && (
              <g className="knowria-done-badge" transform="translate(39, -1)">
                <circle cx="9" cy="9" r="9.5" className="fill-emerald-500 stroke-surface" strokeWidth="2" />
                <path
                  d="M5.5 9.2L8 11.7L12.8 6.8"
                  stroke="#FFFFFF"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
            )}
          </g>
        </g>
      </svg>

      {/* 底部一行克制的状态文字与进度数字 */}
      <div className="mt-1 flex items-center justify-between gap-3 text-label">
        <div className="flex min-w-0 items-center gap-2 text-ink">
          {active ? (
            <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-500" />
          ) : (
            <CheckCircle2 size={14} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
          )}
          <span className="truncate font-medium">{statusLabel}</span>
        </div>
        {active && typeof progressPercent === 'number' && (
          <span className="shrink-0 rounded-md bg-surface px-2 py-0.5 text-caption font-semibold tabular-nums text-secondary">
            {progressPercent}%
          </span>
        )}
      </div>
    </div>
  );
}

/** 关闭上传弹窗后若后台仍在入库，在右下角展示一枚迷你跳跃小文件胶囊 */
export function MiniHoppingUploadPill({
  label,
  progressPercent,
  onClick,
}: {
  label: string;
  progressPercent?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="fixed bottom-5 right-6 z-40 inline-flex items-center gap-2.5 rounded-full border border-line-strong bg-surface/95 py-2 pl-3 pr-4 text-left shadow-lg backdrop-blur transition-transform hover:-translate-y-0.5 hover:shadow-xl"
    >
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0">
        <style>{`
          @keyframes knowria-mini-hop {
            0%, 100% { transform: translateY(2px) scaleX(1.08) scaleY(0.92); }
            45% { transform: translateY(-5px) rotate(-6deg) scaleX(0.94) scaleY(1.06); }
          }
          @keyframes knowria-mini-shadow {
            0%, 100% { transform: scaleX(1); opacity: 0.3; }
            45% { transform: scaleX(0.45); opacity: 0.1; }
          }
          .knowria-mini-doc {
            animation: knowria-mini-hop 0.85s ease-in-out infinite;
            transform-box: fill-box;
            transform-origin: center bottom;
          }
          .knowria-mini-shd {
            animation: knowria-mini-shadow 0.85s ease-in-out infinite;
            transform-box: fill-box;
            transform-origin: center;
          }
        `}</style>
        <ellipse cx="12" cy="21" rx="6" ry="1.6" className="knowria-mini-shd fill-ink/45" />
        <g className="knowria-mini-doc">
          <path
            d="M7 4.5H13.5L17.5 8.5V17.5C17.5 18.3 16.8 19 16 19H7C6.2 19 5.5 18.3 5.5 17.5V6C5.5 5.2 6.2 4.5 7 4.5Z"
            className="fill-surface stroke-ink/75"
            strokeWidth="1.35"
            strokeLinejoin="round"
          />
          <path d="M13.2 4.7V8.5H17.3" className="stroke-ink/60" strokeWidth="1.1" strokeLinejoin="round" />
          <rect x="8" y="10.8" width="5" height="1.5" rx="0.75" className="fill-blue-500" />
          <rect x="8" y="14" width="7" height="1.4" rx="0.7" className="fill-muted/50" />
        </g>
      </svg>
      <div className="min-w-0">
        <div className="max-w-[200px] truncate text-label font-medium text-ink">{label}</div>
        <div className="text-micro text-muted">
          {typeof progressPercent === 'number' ? `${progressPercent}% · ` : ''}点击查看上传动画
        </div>
      </div>
    </button>
  );
}

/** 统一的「添加资料」居中弹窗（支持拖拽文件/文件夹、直接 ⌘V 粘贴、点击选择、纯文本与网页抓取） */
export function UploadDocumentsModal({
  visible,
  knowledgeBaseName,
  activeTab,
  onTabChange,
  onClose,
  onPickFiles,
  onPickFolder,
  onDropFiles,
  onPasteFiles,
  pasteTitle,
  onPasteTitleChange,
  pasteContent,
  onPasteContentChange,
  onSubmitPasteText,
  urlInput,
  onUrlInputChange,
  onSubmitUrl,
  isBusy,
  statusLabel,
  progressPercent,
  queueItems,
  errors,
  completionSummary,
  onClearCompletion,
}: UploadDocumentsModalProps) {
  const [isDragOver, setIsDragOver] = useState(false);
  const [pasteHint, setPasteHint] = useState<string | null>(null);
  const pasteHintTimerRef = useRef<number | null>(null);

  const flashPasteHint = (message: string) => {
    setPasteHint(message);
    if (pasteHintTimerRef.current) window.clearTimeout(pasteHintTimerRef.current);
    pasteHintTimerRef.current = window.setTimeout(() => setPasteHint(null), 2600);
  };

  useEffect(() => {
    return () => {
      if (pasteHintTimerRef.current) window.clearTimeout(pasteHintTimerRef.current);
    };
  }, []);

  // Esc 关闭弹窗
  useEffect(() => {
    if (!visible) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [visible, onClose]);

  // 弹窗打开时支持直接 ⌘V / Ctrl+V 粘贴剪贴板图片、文件、网页链接或文本
  useEffect(() => {
    if (!visible || isBusy) return;
    const handlePaste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isEditingInput =
        target?.tagName === 'INPUT'
        || target?.tagName === 'TEXTAREA'
        || Boolean(target?.isContentEditable);

      const clipboard = event.clipboardData;
      if (!clipboard) return;

      // 1. 优先检测剪贴板里的文件 / 截图图片
      const pastedFiles: File[] = [];
      for (const item of Array.from(clipboard.items)) {
        if (item.kind === 'file') {
          const file = item.getAsFile();
          if (file) {
            if (!file.name || file.name === 'image.png') {
              const ext = file.type.split('/')[1]?.replace('jpeg', 'jpg') || 'png';
              const now = new Date();
              const stamp = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
              pastedFiles.push(new File([file], `剪贴板图片-${stamp}.${ext}`, { type: file.type || 'image/png' }));
            } else {
              pastedFiles.push(file);
            }
          }
        }
      }
      if (pastedFiles.length > 0) {
        event.preventDefault();
        onClearCompletion();
        onTabChange('files');
        flashPasteHint(`已识别剪贴板中的 ${pastedFiles.length} 份文件，正在开始上传…`);
        onPasteFiles(pastedFiles);
        return;
      }

      // 2. 如果当前没在输入框里打字，粘贴 URL 自动切到网页抓取，粘贴文本自动切到纯文本入库
      if (isEditingInput) return;
      const text = clipboard.getData('text/plain')?.trim();
      if (!text) return;

      if (/^https?:\/\/\S+$/iu.test(text)) {
        event.preventDefault();
        onClearCompletion();
        onUrlInputChange(text);
        onTabChange('url');
        flashPasteHint('已从剪贴板识别网页链接，点击「抓取入库」即可');
      } else {
        event.preventDefault();
        onClearCompletion();
        const firstLine = text.split(/\r?\n/u).find(line => line.trim())?.replace(/^#+\s*/u, '').trim().slice(0, 40) || '剪贴板文档';
        if (!pasteTitle.trim()) onPasteTitleChange(firstLine);
        onPasteContentChange(text);
        onTabChange('text');
        flashPasteHint('已粘贴到正文表单，确认标题后即可入库');
      }
    };

    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [
    visible,
    isBusy,
    onClearCompletion,
    onPasteContentChange,
    onPasteFiles,
    onPasteTitleChange,
    onTabChange,
    onUrlInputChange,
    pasteTitle,
  ]);

  if (typeof window === 'undefined') return null;

  const showAnimationStage = isBusy || completionSummary !== null;

  return createPortal(
    <AnimatePresence>
      {visible && (
        <motion.div
          key="upload-modal-backdrop"
          variants={MODAL_BACKDROP_VARIANTS}
          initial="hidden"
          animate="visible"
          exit="exit"
          role="dialog"
          aria-modal="true"
          aria-label="添加资料"
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]"
          onClick={onClose}
        >
          <motion.div
            variants={MODAL_PANEL_VARIANTS}
            onClick={(event) => event.stopPropagation()}
            className="flex max-h-[88vh] w-full max-w-[620px] flex-col overflow-hidden rounded-2xl border border-line bg-canvas shadow-2xl"
          >
        {/* 弹窗头部 */}
        <header className="flex items-center justify-between gap-3 border-b border-line bg-surface px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="truncate text-body-lg font-semibold text-ink">添加资料</h2>
            <p className="mt-0.5 truncate text-caption text-muted">
              导入到「{knowledgeBaseName}」· 支持拖拽、粘贴与选择
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭添加资料弹窗"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-hover hover:text-ink"
          >
            <X size={16} />
          </button>
        </header>

        {/* 模式切换 Tab */}
        <div className="flex items-center gap-1 border-b border-line bg-surface/70 px-5 py-2">
          {([
            { id: 'files', label: '文件 / 剪贴板', icon: Upload },
            { id: 'text', label: '粘贴文本', icon: FileText },
            { id: 'url', label: '抓取网页', icon: Globe },
          ] as const).map((tab) => {
            const TabIcon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onTabChange(tab.id)}
                className={cn(
                  'inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-label transition-colors',
                  isActive
                    ? 'bg-active font-medium text-ink'
                    : 'text-secondary hover:bg-hover hover:text-ink',
                )}
              >
                <TabIcon size={13.5} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* 主交互区 */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {pasteHint && (
            <div className="flex items-center gap-2 rounded-lg border border-line bg-subtle/80 px-3 py-2 text-caption text-secondary">
              <Clipboard size={13} className="shrink-0 text-ink" />
              <span>{pasteHint}</span>
            </div>
          )}

          {activeTab === 'files' && (
            <div
              onDragEnter={(event) => {
                event.preventDefault();
                if (!isBusy) setIsDragOver(true);
              }}
              onDragOver={(event) => {
                event.preventDefault();
                if (!isBusy) setIsDragOver(true);
              }}
              onDragLeave={(event) => {
                if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
                setIsDragOver(false);
              }}
              onDrop={(event) => {
                setIsDragOver(false);
                if (isBusy) {
                  event.preventDefault();
                  return;
                }
                onClearCompletion();
                onDropFiles(event);
              }}
              className={cn(
                'flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-8 text-center transition-all',
                isDragOver
                  ? 'border-ink bg-subtle/80 scale-[1.005]'
                  : 'border-line-strong bg-surface/65 hover:border-ink/35',
                isBusy && 'pointer-events-none opacity-65',
              )}
            >
              <div className="mb-3.5 flex items-center gap-2">
                <FileTypeIcon kind="pdf" size={30} />
                <FileTypeIcon kind="docx" size={30} />
                <FileTypeIcon kind="excel" size={30} />
                <FileTypeIcon kind="ppt" size={30} />
                <FileTypeIcon kind="markdown" size={30} />
                <FileTypeIcon kind="image" size={30} />
              </div>

              <p className="text-body font-medium text-ink">
                {isDragOver ? '松开鼠标，文件马上出发入库' : '拖拽文件 / 文件夹到这里，或按 ⌘V 直接粘贴'}
              </p>
              <p className="mt-1 text-caption text-muted">
                支持 PDF、Word、Excel、PPT、Markdown、CSV、JSON、图片、音视频 · 单文件 ≤ 25MB
              </p>

              <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    onClearCompletion();
                    onPickFiles();
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-body-sm font-medium text-accent-fg transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  <Upload size={14} />
                  <span>选择文件</span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    onClearCompletion();
                    onPickFolder();
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3.5 text-body-sm font-medium text-ink transition-colors hover:bg-hover disabled:opacity-50"
                >
                  <FolderOpen size={14} />
                  <span>导入文件夹</span>
                </button>
              </div>
            </div>
          )}

          {activeTab === 'text' && (
            <div className="space-y-3">
              <input
                autoFocus
                value={pasteTitle}
                onChange={(event) => onPasteTitleChange(event.target.value)}
                disabled={isBusy}
                placeholder="文档标题，例如：Knowria 私有化部署指南"
                className="h-9 w-full rounded-lg border border-line-strong bg-surface px-3 text-body-sm text-ink outline-none focus:border-ink/60 disabled:opacity-60"
              />
              <textarea
                rows={7}
                value={pasteContent}
                onChange={(event) => onPasteContentChange(event.target.value)}
                disabled={isBusy}
                placeholder="粘贴正文或 Markdown 内容，提交后会自动切片并建立向量索引…"
                className="w-full resize-y rounded-lg border border-line-strong bg-surface p-3 text-body-sm leading-relaxed text-ink outline-none focus:border-ink/60 disabled:opacity-60"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={isBusy || !pasteTitle.trim() || !pasteContent.trim()}
                  onClick={() => {
                    onClearCompletion();
                    onSubmitPasteText();
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-body-sm font-medium text-accent-fg transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {isBusy && <Loader2 size={14} className="animate-spin" />}
                  <span>切片并入库</span>
                </button>
              </div>
            </div>
          )}

          {activeTab === 'url' && (
            <div className="space-y-3">
              <label className="block space-y-1.5">
                <span className="text-label font-medium text-secondary">网页地址</span>
                <input
                  autoFocus
                  value={urlInput}
                  onChange={(event) => onUrlInputChange(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && urlInput.trim() && !isBusy) {
                      onClearCompletion();
                      onSubmitUrl();
                    }
                  }}
                  disabled={isBusy}
                  placeholder="https://example.com/article"
                  className="h-10 w-full rounded-lg border border-line-strong bg-surface px-3 text-body-sm text-ink outline-none focus:border-ink/60 disabled:opacity-60"
                />
              </label>
              <p className="text-caption text-muted">
                会自动抓取正文内容、生成摘要并支持后续一键重新抓取更新。
              </p>
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={isBusy || !urlInput.trim()}
                  onClick={() => {
                    onClearCompletion();
                    onSubmitUrl();
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-body-sm font-medium text-accent-fg transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {isBusy && <Loader2 size={14} className="animate-spin" />}
                  <span>抓取并入库</span>
                </button>
              </div>
            </div>
          )}

          {/* 底部动态区域：文件一跳一跳往前走进知识库 */}
          {showAnimationStage && (
            <div className="space-y-2.5 pt-1">
              <HoppingFilesAnimation
                active={isBusy}
                completed={!isBusy && completionSummary !== null}
                statusLabel={
                  isBusy
                    ? statusLabel || '文件正在排队进入知识库…'
                    : completionSummary?.label || '资料已入库完成'
                }
                progressPercent={progressPercent}
              />

              {/* 批次文件状态胶囊列表 */}
              {queueItems.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {queueItems.map((item) => (
                    <span
                      key={item.id}
                      className={cn(
                        'inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2.5 py-1 text-caption',
                        item.status === 'succeeded' && 'border-emerald-500/25 bg-emerald-500/[0.06] text-emerald-700 dark:text-emerald-400',
                        item.status === 'failed' && 'border-red-500/25 bg-red-500/[0.06] text-red-600 dark:text-red-400',
                        item.status === 'processing' && 'border-line-strong bg-surface font-medium text-ink',
                        item.status === 'pending' && 'border-line bg-subtle/60 text-muted',
                      )}
                    >
                      {item.status === 'succeeded' && <CheckCircle2 size={12} className="shrink-0" />}
                      {item.status === 'failed' && <AlertCircle size={12} className="shrink-0" />}
                      {item.status === 'processing' && <Loader2 size={12} className="shrink-0 animate-spin" />}
                      <span className="max-w-[180px] truncate">{item.fileName}</span>
                    </span>
                  ))}
                </div>
              )}

              {errors.length > 0 && (
                <div role="alert" className="rounded-xl border border-red-500/20 bg-red-500/[0.05] px-3.5 py-2.5 text-caption text-red-700 dark:text-red-400">
                  <div className="font-medium">部分文件未能入库（{errors.length}）：</div>
                  <ul className="mt-1 space-y-0.5">
                    {errors.slice(0, 4).map((err, idx) => (
                      <li key={idx} className="truncate" title={err}>· {err}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 底部操作条 */}
        <footer className="flex items-center justify-between gap-2 border-t border-line bg-surface/80 px-5 py-3">
          <span className="text-caption text-muted">
            {isBusy ? '关闭弹窗后仍会在后台继续处理' : '提示：弹窗内可直接按 ⌘V / Ctrl+V 粘贴文件或截图'}
          </span>
          <div className="flex items-center gap-2">
            {isBusy ? (
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-8 items-center rounded-lg border border-line-strong bg-surface px-3 text-label font-medium text-ink transition-colors hover:bg-hover"
              >
                后台继续
              </button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-8 items-center rounded-lg bg-accent px-3.5 text-label font-medium text-accent-fg transition-opacity hover:opacity-90"
              >
                {completionSummary ? '完成查看' : '关闭'}
              </button>
            )}
          </div>
        </footer>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    window.document.body,
  );
}
