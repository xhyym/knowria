import {
  Bold,
  BookOpen,
  Check,
  CheckSquare,
  ChevronDown,
  Code,
  Code2,
  CornerDownLeft,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  List,
  ListOrdered,
  Loader2,
  Minus,
  Quote,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  Strikethrough,
  Table,
  Underline,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from '@tiptap/react';
import { Dropdown, type DropdownOption } from 'tdesign-react';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import type { KnowledgeBase } from '../../types/workspace';
import { KnowledgeBaseIcon } from '../icons/KnowledgeBaseIcon';
import { MarkdownRenderer } from '../ui/MarkdownRenderer';

export type NoteAiActionType =
  | 'polish'
  | 'expand'
  | 'summarize'
  | 'bullets'
  | 'continue'
  | 'outline'
  | 'translate'
  | 'custom';

export interface SlashCommandState {
  from: number;
  to: number;
  query: string;
  top: number;
  left: number;
}

interface SlashCommandItem {
  id: string;
  label: string;
  description: string;
  keywords: string;
  icon: typeof Heading1;
  accent?: boolean;
  run: (editor: Editor, onOpenAi: () => void) => void;
}

const SLASH_COMMANDS: readonly SlashCommandItem[] = [
  {
    id: 'ai',
    label: 'AI 写作助手',
    description: '续写、起草、生成大纲或结合知识库写作',
    keywords: 'ai xiezuo write spark 智能 续写 起草',
    icon: Sparkles,
    accent: true,
    run: (_editor, onOpenAi) => onOpenAi(),
  },
  {
    id: 'h1',
    label: '一级标题',
    description: '大号章节主标题',
    keywords: 'h1 heading1 title 标题 一级',
    icon: Heading1,
    run: (editor) => { editor.chain().focus().setHeading({ level: 1 }).run(); },
  },
  {
    id: 'h2',
    label: '二级标题',
    description: '中号小节标题',
    keywords: 'h2 heading2 标题 二级',
    icon: Heading2,
    run: (editor) => { editor.chain().focus().setHeading({ level: 2 }).run(); },
  },
  {
    id: 'h3',
    label: '三级标题',
    description: '细分子标题',
    keywords: 'h3 heading3 标题 三级',
    icon: Heading3,
    run: (editor) => { editor.chain().focus().setHeading({ level: 3 }).run(); },
  },
  {
    id: 'todo',
    label: '待办清单',
    description: '可勾选的任务列表',
    keywords: 'todo task checkbox list 待办 清单 任务',
    icon: CheckSquare,
    run: (editor) => { editor.chain().focus().toggleTaskList().run(); },
  },
  {
    id: 'ul',
    label: '无序列表',
    description: '项目符号要点列表',
    keywords: 'ul bullet list 无序 列表 要点',
    icon: List,
    run: (editor) => { editor.chain().focus().toggleBulletList().run(); },
  },
  {
    id: 'ol',
    label: '有序列表',
    description: '自动编号步骤列表',
    keywords: 'ol ordered number list 有序 编号 步骤',
    icon: ListOrdered,
    run: (editor) => { editor.chain().focus().toggleOrderedList().run(); },
  },
  {
    id: 'table',
    label: '插入表格',
    description: '3×3 可编辑 Markdown 表格',
    keywords: 'table grid 表格',
    icon: Table,
    run: (editor) => { editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(); },
  },
  {
    id: 'quote',
    label: '引用块',
    description: '突出重点结论或原文摘录',
    keywords: 'quote blockquote 引用 摘录',
    icon: Quote,
    run: (editor) => { editor.chain().focus().toggleBlockquote().run(); },
  },
  {
    id: 'code',
    label: '代码块',
    description: '等宽代码片段区域',
    keywords: 'code codeblock pre 代码',
    icon: Code2,
    run: (editor) => { editor.chain().focus().toggleCodeBlock().run(); },
  },
  {
    id: 'hr',
    label: '分割线',
    description: '横向视觉分隔线',
    keywords: 'hr divider line 分割线 分隔',
    icon: Minus,
    run: (editor) => { editor.chain().focus().setHorizontalRule().run(); },
  },
];

/** Notion 风格 `/` 斜杠命令弹出菜单（支持键盘上下选择、Enter 执行、Esc 关闭） */
export function NoteSlashMenu({
  editor,
  state,
  onClose,
  onOpenAi,
}: {
  editor: Editor | null;
  state: SlashCommandState | null;
  onClose: () => void;
  onOpenAi: () => void;
}) {
  const [selectedIndex, setSelectedIndex] = useState(0);

  const filtered = useMemo(() => {
    if (!state) return [];
    const q = state.query.trim().toLowerCase();
    if (!q) return [...SLASH_COMMANDS];
    return SLASH_COMMANDS.filter(
      (item) =>
        item.label.toLowerCase().includes(q)
        || item.description.toLowerCase().includes(q)
        || item.keywords.toLowerCase().includes(q),
    );
  }, [state]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [state?.query]);

  const executeItem = (item: SlashCommandItem) => {
    if (!editor || !state) return;
    editor.chain().focus().deleteRange({ from: state.from, to: state.to }).run();
    onClose();
    item.run(editor, onOpenAi);
  };

  useEffect(() => {
    if (!state || filtered.length === 0) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setSelectedIndex((prev) => (prev + 1) % filtered.length);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        setSelectedIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
      } else if (event.key === 'Enter') {
        event.preventDefault();
        const item = filtered[selectedIndex];
        if (item) executeItem(item);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [state, filtered, selectedIndex]);

  if (!state || !editor || typeof window === 'undefined') return null;

  const menuWidth = 264;
  const clampedLeft = Math.max(12, Math.min(state.left, window.innerWidth - menuWidth - 16));
  const showAbove = state.top > window.innerHeight - 320;
  const topPos = showAbove ? Math.max(12, state.top - 300) : state.top + 8;

  return createPortal(
    <div
      role="listbox"
      aria-label="插入内容块"
      style={{ top: `${topPos}px`, left: `${clampedLeft}px`, width: `${menuWidth}px` }}
      className="fixed z-[90] max-h-[296px] overflow-y-auto rounded-xl border border-line bg-surface p-1.5 shadow-xl"
      onMouseDown={(event) => event.preventDefault()}
    >
      <div className="px-2 py-1 text-micro font-medium text-muted">插入内容块</div>
      {filtered.length === 0 ? (
        <div className="px-2.5 py-4 text-center text-caption text-muted">没有匹配的命令</div>
      ) : (
        filtered.map((item, idx) => {
          const Icon = item.icon;
          const active = idx === selectedIndex;
          return (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={active}
              onMouseEnter={() => setSelectedIndex(idx)}
              onClick={() => executeItem(item)}
              className={cn(
                'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors',
                active ? 'bg-active text-ink' : 'text-secondary hover:bg-hover hover:text-ink',
              )}
            >
              <span
                className={cn(
                  'flex h-7 w-7 shrink-0 items-center justify-center rounded-md border',
                  item.accent
                    ? 'border-ink/15 bg-ink text-canvas'
                    : 'border-line bg-canvas text-secondary',
                )}
              >
                <Icon size={14} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-label font-medium text-ink">{item.label}</div>
                <div className="truncate text-micro text-muted">{item.description}</div>
              </div>
            </button>
          );
        })
      )}
    </div>,
    window.document.body,
  );
}

/** 划词悬浮工具栏（选中文本时优雅浮现在选区正上方，含一键 AI 写作） */
export function NoteBubbleToolbar({
  editor,
  enabled,
  onOpenAiWithSelection,
}: {
  editor: Editor | null;
  enabled: boolean;
  onOpenAiWithSelection: (selectedText: string, range: { from: number; to: number }) => void;
}) {
  const [position, setPosition] = useState<{ top: number; left: number; text: string; from: number; to: number } | null>(null);

  useEffect(() => {
    if (!editor || !enabled) {
      setPosition(null);
      return;
    }

    const syncSelection = () => {
      const { from, to, empty } = editor.state.selection;
      if (empty || to - from < 1 || !editor.isFocused) {
        setPosition(null);
        return;
      }
      const text = editor.state.doc.textBetween(from, to, '\n').trim();
      if (!text) {
        setPosition(null);
        return;
      }
      try {
        const start = editor.view.coordsAtPos(from);
        const end = editor.view.coordsAtPos(to);
        const centerX = (start.left + end.right) / 2;
        const topY = Math.min(start.top, end.top) - 48;
        setPosition({
          top: Math.max(12, topY),
          left: Math.max(190, Math.min(centerX, window.innerWidth - 190)),
          text,
          from,
          to,
        });
      } catch {
        setPosition(null);
      }
    };

    const handleBlur = () => {
      window.setTimeout(() => {
        if (!editor.isFocused) setPosition(null);
      }, 150);
    };

    editor.on('selectionUpdate', syncSelection);
    editor.on('transaction', syncSelection);
    editor.on('blur', handleBlur);
    return () => {
      editor.off('selectionUpdate', syncSelection);
      editor.off('transaction', syncSelection);
      editor.off('blur', handleBlur);
    };
  }, [editor, enabled]);

  if (!editor || !position || typeof window === 'undefined') return null;

  const btnCls = (active: boolean) =>
    cn(
      'flex h-7 w-7 items-center justify-center rounded-md transition-colors',
      active ? 'bg-active text-ink' : 'text-secondary hover:bg-hover hover:text-ink',
    );

  return createPortal(
    <div
      role="toolbar"
      aria-label="划词格式菜单"
      style={{ top: `${position.top}px`, left: `${position.left}px` }}
      className="fixed z-[88] flex -translate-x-1/2 items-center gap-0.5 rounded-xl border border-line-strong bg-surface/95 px-1.5 py-1 shadow-xl backdrop-blur"
      onMouseDown={(event) => event.preventDefault()}
    >
      <button
        type="button"
        onClick={() => {
          const { text, from, to } = position;
          setPosition(null);
          onOpenAiWithSelection(text, { from, to });
        }}
        className="mr-0.5 inline-flex h-7 items-center gap-1 rounded-lg bg-ink px-2.5 text-caption font-medium text-canvas transition-opacity hover:opacity-90"
      >
        <Sparkles size={12} />
        <span>AI 改写</span>
      </button>
      <span className="mx-0.5 h-4 w-px bg-line" />
      <button type="button" title="粗体" onClick={() => editor.chain().focus().toggleBold().run()} className={btnCls(editor.isActive('bold'))}><Bold size={13.5} /></button>
      <button type="button" title="斜体" onClick={() => editor.chain().focus().toggleItalic().run()} className={btnCls(editor.isActive('italic'))}><Italic size={13.5} /></button>
      <button type="button" title="下划线" onClick={() => editor.chain().focus().toggleUnderline().run()} className={btnCls(editor.isActive('underline'))}><Underline size={13.5} /></button>
      <button type="button" title="删除线" onClick={() => editor.chain().focus().toggleStrike().run()} className={btnCls(editor.isActive('strike'))}><Strikethrough size={13.5} /></button>
      <button type="button" title="行内代码" onClick={() => editor.chain().focus().toggleCode().run()} className={btnCls(editor.isActive('code'))}><Code size={13.5} /></button>
      <span className="mx-0.5 h-4 w-px bg-line" />
      <button type="button" title="二级标题" onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()} className={btnCls(editor.isActive('heading', { level: 2 }))}><Heading2 size={13.5} /></button>
      <button type="button" title="引用" onClick={() => editor.chain().focus().toggleBlockquote().run()} className={btnCls(editor.isActive('blockquote'))}><Quote size={13.5} /></button>
    </div>,
    window.document.body,
  );
}

const AI_PRESETS: ReadonlyArray<{
  action: NoteAiActionType;
  label: string;
  selectionOnly?: boolean;
}> = [
  { action: 'polish', label: '润色改写' },
  { action: 'expand', label: '扩写充实' },
  { action: 'summarize', label: '精简提炼' },
  { action: 'bullets', label: '转为要点' },
  { action: 'continue', label: '继续往下写' },
  { action: 'outline', label: '生成章节大纲' },
  { action: 'translate', label: '中英互译' },
];

/** 笔记内嵌流式 AI 写作助手（支持划词改写、全文续写、结合指定知识库 RAG 起草） */
export function NoteAiAssistPanel({
  visible,
  noteTitle,
  noteContent,
  selectedText,
  hasSelection,
  knowledgeBases,
  defaultKbId,
  onClose,
  onApplyReplace,
  onApplyInsert,
}: {
  visible: boolean;
  noteTitle: string;
  noteContent: string;
  selectedText: string;
  hasSelection: boolean;
  knowledgeBases: KnowledgeBase[];
  defaultKbId: string;
  onClose: () => void;
  onApplyReplace: (markdown: string) => void;
  onApplyInsert: (markdown: string) => void;
}) {
  const [promptInput, setPromptInput] = useState('');
  const [selectedKbId, setSelectedKbId] = useState(defaultKbId);
  const [lastAction, setLastAction] = useState<NoteAiActionType | null>(null);
  const [lastCustomPrompt, setLastCustomPrompt] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [resultText, setResultText] = useState('');
  const [sources, setSources] = useState<Array<{ documentId: string; documentTitle: string; chunkIndex: number }>>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (visible) {
      setSelectedKbId((prev) => prev || defaultKbId);
    } else {
      abortRef.current?.abort();
      abortRef.current = null;
      setIsGenerating(false);
    }
  }, [visible, defaultKbId]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const runAssist = async (action: NoteAiActionType, customPrompt = '') => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLastAction(action);
    setLastCustomPrompt(customPrompt);
    setIsGenerating(true);
    setResultText('');
    setSources([]);
    setErrorMsg(null);

    try {
      await api.streamNoteAiAssist(
        {
          action,
          noteTitle,
          noteContent,
          ...(hasSelection && selectedText ? { selectedText } : {}),
          ...(customPrompt.trim() ? { customPrompt: customPrompt.trim() } : {}),
          ...(selectedKbId ? { knowledgeBaseId: selectedKbId } : {}),
        },
        {
          signal: controller.signal,
          onSources: (nextSources) => setSources(nextSources),
          onDelta: (delta) => setResultText((prev) => prev + delta),
        },
      );
    } catch (error) {
      if (!controller.signal.aborted) {
        setErrorMsg(error instanceof Error ? error.message : 'AI 生成失败，请稍后重试');
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setIsGenerating(false);
      }
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsGenerating(false);
  };

  if (!visible) return null;

  return (
    <div className="mb-5 overflow-hidden rounded-2xl border border-line-strong bg-surface shadow-lg">
      {/* 头部：作用域 + 知识库参考选择器 */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-subtle/45 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="flex h-6 w-6 items-center justify-center rounded-md bg-ink text-canvas">
            <Sparkles size={13} />
          </span>
          <span className="text-body-sm font-semibold text-ink">AI 写作助手</span>
          <span className="rounded-md bg-surface px-2 py-0.5 text-micro text-muted border border-line">
            {hasSelection ? `针对选中内容（${selectedText.length} 字）` : '针对当前笔记'}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {knowledgeBases.length > 0 && (() => {
            const activeRefKb = knowledgeBases.find((kb) => kb.id === selectedKbId);
            const kbOptions: DropdownOption[] = [
              {
                content: (
                  <div className="flex items-center justify-between gap-3 py-0.5 text-body-sm text-secondary">
                    <span>不参考知识库</span>
                    {!selectedKbId && <Check size={13} className="text-ink" />}
                  </div>
                ),
                value: '',
              },
              ...knowledgeBases.map((kb) => ({
                content: (
                  <div className="flex items-center gap-2 py-0.5">
                    <KnowledgeBaseIcon name={kb.name} id={kb.id} icon={kb.icon} size="sm" />
                    <span className="max-w-[160px] truncate text-body-sm text-ink">{kb.name}</span>
                    {kb.id === selectedKbId && <Check size={13} className="ml-auto shrink-0 text-ink" />}
                  </div>
                ),
                value: kb.id,
              })),
            ];
            return (
              <Dropdown
                options={kbOptions}
                onClick={(option) => setSelectedKbId(String(option.value ?? ''))}
                trigger="click"
                disabled={isGenerating}
                minColumnWidth={220}
                placement="bottom-right"
              >
                <button
                  type="button"
                  disabled={isGenerating}
                  className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-caption text-secondary transition-colors hover:border-line-strong hover:text-ink disabled:opacity-50"
                >
                  <BookOpen size={12.5} className="shrink-0" />
                  <span className="max-w-[130px] truncate">
                    {activeRefKb ? `参考：${activeRefKb.name}` : '不参考知识库'}
                  </span>
                  <ChevronDown size={11.5} className="shrink-0 opacity-70" />
                </button>
              </Dropdown>
            );
          })()}
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭 AI 写作助手"
            className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-ink"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      <div className="space-y-3 p-4">
        {/* 自定义指令输入框 */}
        <div className="flex items-center gap-2">
          <input
            autoFocus
            value={promptInput}
            onChange={(event) => setPromptInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && promptInput.trim() && !isGenerating) {
                event.preventDefault();
                void runAssist('custom', promptInput);
              } else if (event.key === 'Escape') {
                onClose();
              }
            }}
            disabled={isGenerating}
            placeholder={
              selectedKbId
                ? '告诉 AI 要写什么，例如：结合知识库帮我起草架构设计方案…'
                : '告诉 AI 要写什么或怎么改写，例如：改成更简洁的汇报风格…'
            }
            className="h-9 min-w-0 flex-1 rounded-xl border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none focus:border-ink/50 disabled:opacity-60"
          />
          {isGenerating ? (
            <button
              type="button"
              onClick={handleStop}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-line-strong bg-surface px-3 text-label font-medium text-ink transition-colors hover:bg-hover"
            >
              <Square size={12} className="fill-current" />
              <span>停止</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!promptInput.trim()}
              onClick={() => void runAssist('custom', promptInput)}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-label font-medium text-accent-fg transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Send size={12.5} />
              <span>生成</span>
            </button>
          )}
        </div>

        {/* 一键快捷指令胶囊 */}
        <div className="flex flex-wrap items-center gap-1.5">
          {AI_PRESETS.map((preset) => (
            <button
              key={preset.action}
              type="button"
              disabled={isGenerating}
              onClick={() => void runAssist(preset.action)}
              className={cn(
                'inline-flex h-7 items-center rounded-lg border px-2.5 text-caption transition-colors disabled:opacity-45',
                lastAction === preset.action && isGenerating
                  ? 'border-ink bg-ink text-canvas'
                  : 'border-line bg-canvas text-secondary hover:border-line-strong hover:text-ink',
              )}
            >
              {preset.label}
            </button>
          ))}
        </div>

        {/* 报错提示 */}
        {errorMsg && (
          <div role="alert" className="rounded-xl border border-red-500/20 bg-red-500/[0.05] px-3.5 py-2.5 text-caption text-red-700 dark:text-red-400">
            {errorMsg}
          </div>
        )}

        {/* 流式输出预览区 */}
        {(isGenerating || resultText) && (
          <div className="space-y-2.5 rounded-xl border border-line bg-canvas p-4">
            {sources.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 border-b border-line/70 pb-2 text-micro text-muted">
                <span>已参考知识库资料：</span>
                {Array.from(new Set(sources.map((s) => s.documentTitle))).map((title) => (
                  <span key={title} className="rounded-md bg-subtle px-2 py-0.5 text-secondary">
                    {title}
                  </span>
                ))}
              </div>
            )}

            {resultText ? (
              <div className="max-h-[300px] overflow-y-auto text-body-sm leading-relaxed text-ink">
                <MarkdownRenderer content={resultText} />
              </div>
            ) : (
              <div className="flex items-center gap-2 py-3 text-label text-muted">
                <Loader2 size={14} className="animate-spin" />
                <span>{selectedKbId ? '正在检索知识库并组织内容…' : '正在思考并起草内容…'}</span>
              </div>
            )}

            {!isGenerating && resultText && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-2.5">
                <button
                  type="button"
                  onClick={() => {
                    if (lastAction) void runAssist(lastAction, lastCustomPrompt);
                  }}
                  className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-caption text-secondary transition-colors hover:bg-hover hover:text-ink"
                >
                  <RefreshCw size={12} />
                  <span>重新生成</span>
                </button>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setResultText('');
                      setSources([]);
                    }}
                    className="inline-flex h-7 items-center rounded-lg px-2.5 text-caption text-secondary transition-colors hover:bg-hover hover:text-ink"
                  >
                    放弃
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onApplyInsert(resultText);
                      onClose();
                    }}
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-line-strong bg-surface px-2.5 text-caption font-medium text-ink transition-colors hover:bg-hover"
                  >
                    <CornerDownLeft size={12} />
                    <span>{hasSelection ? '插入到下方' : '插入正文'}</span>
                  </button>
                  {hasSelection && (
                    <button
                      type="button"
                      onClick={() => {
                        onApplyReplace(resultText);
                        onClose();
                      }}
                      className="inline-flex h-7 items-center gap-1 rounded-lg bg-accent px-3 text-caption font-medium text-accent-fg transition-opacity hover:opacity-90"
                    >
                      <Check size={12} />
                      <span>替换选中</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
