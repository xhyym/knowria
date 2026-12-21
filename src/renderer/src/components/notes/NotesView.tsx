import {
  Bold,
  BookUp,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Code,
  Code2,
  Copy,
  Download,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  LayoutTemplate,
  List,
  ListOrdered,
  ListTree,
  Loader2,
  MessageSquare,
  Minus,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  PinOff,
  Plus,
  Quote,
  Redo2,
  Search,
  Sparkles,
  Strikethrough,
  Table,
  Trash2,
  Underline,
  Undo2,
  Upload,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import { Markdown } from '@tiptap/markdown';
import StarterKit from '@tiptap/starter-kit';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import type { Editor } from '@tiptap/react';
import { Dropdown, MessagePlugin, type DropdownOption } from 'tdesign-react';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import type { KnowledgeBase, NoteItem, NoteSummary } from '../../types/workspace';
import { FileTypeIcon } from '../icons/FileTypeIcon';
import { KnowledgeBaseIcon } from '../icons/KnowledgeBaseIcon';
import { confirmAction } from '../ui/ConfirmDialogHost';
import {
  NoteAiAssistPanel,
  NoteBubbleToolbar,
  NoteSlashMenu,
  type SlashCommandState,
} from './NoteEditorOverlays';
import { NOTE_TEMPLATES, type NoteTemplate } from './noteTemplates';

const NOTE_EDITOR_EXTENSIONS = [
  StarterKit,
  TaskList,
  TaskItem.configure({ nested: true }),
  TableKit,
  Markdown,
];

const NOTES_PER_PAGE = 30;
const AUTO_SAVE_DELAY_MS = 1200;
const PINNED_NOTES_STORAGE_KEY = 'knowria.pinnedNotes.v1';

interface HeadingOutlineItem {
  id: string;
  level: number;
  text: string;
  pos: number;
}

function readPinnedNoteIds(): Set<string> {
  try {
    const raw = window.localStorage.getItem(PINNED_NOTES_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? new Set(parsed.filter((item): item is string => typeof item === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function persistPinnedNoteIds(ids: Set<string>): void {
  try {
    window.localStorage.setItem(PINNED_NOTES_STORAGE_KEY, JSON.stringify([...ids]));
  } catch {
    // 忽略受限存储环境
  }
}

function formatRelativeTime(iso?: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec < 45) return '刚刚';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} 小时前`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays} 天前`;
  return new Date(ts).toLocaleDateString('zh-CN');
}

function formatClockTime(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function computeReadingStats(markdown: string): { chars: number; minutes: number } {
  const plain = markdown
    .replace(/```[\s\S]*?```/gu, (block) => block.replace(/```[^\n]*/gu, ''))
    .replace(/[#>*`~\-\[\]()|_]/gu, ' ')
    .replace(/\s+/gu, '')
    .trim();
  const chars = plain.length;
  const minutes = Math.max(1, Math.ceil(chars / 380));
  return { chars, minutes };
}

function extractHeadingsFromEditor(editor: Editor | null): HeadingOutlineItem[] {
  if (!editor) return [];
  const items: HeadingOutlineItem[] = [];
  let index = 0;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'heading') {
      const text = node.textContent.trim();
      if (text) {
        index += 1;
        items.push({
          id: `h-${index}-${pos}`,
          level: Number(node.attrs.level) || 1,
          text,
          pos,
        });
      }
    }
  });
  return items;
}

/** 紧凑克制的顶部格式条（含撤销重做、标题、待办、表格上下文行列操作） */
function NoteCompactToolbar({ editor }: { editor: Editor | null }) {
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      canUndo: e?.can().undo() ?? false,
      canRedo: e?.can().redo() ?? false,
      bold: e?.isActive('bold') ?? false,
      italic: e?.isActive('italic') ?? false,
      underline: e?.isActive('underline') ?? false,
      strike: e?.isActive('strike') ?? false,
      code: e?.isActive('code') ?? false,
      h1: e?.isActive('heading', { level: 1 }) ?? false,
      h2: e?.isActive('heading', { level: 2 }) ?? false,
      h3: e?.isActive('heading', { level: 3 }) ?? false,
      taskList: e?.isActive('taskList') ?? false,
      bulletList: e?.isActive('bulletList') ?? false,
      orderedList: e?.isActive('orderedList') ?? false,
      blockquote: e?.isActive('blockquote') ?? false,
      codeBlock: e?.isActive('codeBlock') ?? false,
      inTable: e?.isActive('table') ?? false,
    }),
  });

  const btn = (active: boolean) =>
    cn(
      'flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-hover disabled:cursor-not-allowed disabled:opacity-35',
      active ? 'bg-active text-ink' : 'text-muted hover:text-ink',
    );

  return (
    <div
      role="toolbar"
      aria-label="笔记格式工具栏"
      className="flex flex-wrap items-center gap-0.5 border-b border-line/70 py-1.5"
    >
      <button type="button" title="撤销 (⌘Z)" disabled={!editor || !state?.canUndo} onClick={() => editor?.chain().focus().undo().run()} className={btn(false)}><Undo2 size={14} /></button>
      <button type="button" title="重做 (⌘⇧Z)" disabled={!editor || !state?.canRedo} onClick={() => editor?.chain().focus().redo().run()} className={btn(false)}><Redo2 size={14} /></button>
      <span aria-hidden="true" className="mx-1 h-4 w-px bg-line" />

      <button type="button" title="一级标题" disabled={!editor} onClick={() => editor?.chain().focus().toggleHeading({ level: 1 }).run()} className={btn(state?.h1 ?? false)}><Heading1 size={14} /></button>
      <button type="button" title="二级标题" disabled={!editor} onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()} className={btn(state?.h2 ?? false)}><Heading2 size={14} /></button>
      <button type="button" title="三级标题" disabled={!editor} onClick={() => editor?.chain().focus().toggleHeading({ level: 3 }).run()} className={btn(state?.h3 ?? false)}><Heading3 size={14} /></button>
      <span aria-hidden="true" className="mx-1 h-4 w-px bg-line" />

      <button type="button" title="粗体 (⌘B)" disabled={!editor} onClick={() => editor?.chain().focus().toggleBold().run()} className={btn(state?.bold ?? false)}><Bold size={14} /></button>
      <button type="button" title="斜体 (⌘I)" disabled={!editor} onClick={() => editor?.chain().focus().toggleItalic().run()} className={btn(state?.italic ?? false)}><Italic size={14} /></button>
      <button type="button" title="下划线 (⌘U)" disabled={!editor} onClick={() => editor?.chain().focus().toggleUnderline().run()} className={btn(state?.underline ?? false)}><Underline size={14} /></button>
      <button type="button" title="删除线" disabled={!editor} onClick={() => editor?.chain().focus().toggleStrike().run()} className={btn(state?.strike ?? false)}><Strikethrough size={14} /></button>
      <button type="button" title="行内代码" disabled={!editor} onClick={() => editor?.chain().focus().toggleCode().run()} className={btn(state?.code ?? false)}><Code size={14} /></button>
      <span aria-hidden="true" className="mx-1 h-4 w-px bg-line" />

      <button type="button" title="待办清单" disabled={!editor} onClick={() => editor?.chain().focus().toggleTaskList().run()} className={btn(state?.taskList ?? false)}><CheckSquare size={14} /></button>
      <button type="button" title="无序列表" disabled={!editor} onClick={() => editor?.chain().focus().toggleBulletList().run()} className={btn(state?.bulletList ?? false)}><List size={14} /></button>
      <button type="button" title="有序列表" disabled={!editor} onClick={() => editor?.chain().focus().toggleOrderedList().run()} className={btn(state?.orderedList ?? false)}><ListOrdered size={14} /></button>
      <button type="button" title="引用" disabled={!editor} onClick={() => editor?.chain().focus().toggleBlockquote().run()} className={btn(state?.blockquote ?? false)}><Quote size={14} /></button>
      <button type="button" title="代码块" disabled={!editor} onClick={() => editor?.chain().focus().toggleCodeBlock().run()} className={btn(state?.codeBlock ?? false)}><Code2 size={14} /></button>
      <button
        type="button"
        title="插入 3×3 表格"
        disabled={!editor}
        onClick={() => editor?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}
        className={btn(state?.inTable ?? false)}
      >
        <Table size={14} />
      </button>
      <button type="button" title="分割线" disabled={!editor} onClick={() => editor?.chain().focus().setHorizontalRule().run()} className={btn(false)}><Minus size={14} /></button>

      {/* 光标处于表格内时自动浮现极简表格行列操作 */}
      {state?.inTable && editor && (
        <>
          <span aria-hidden="true" className="mx-1 h-4 w-px bg-line" />
          <button
            type="button"
            onClick={() => editor.chain().focus().addRowAfter().run()}
            className="rounded-md px-1.5 py-0.5 text-micro text-secondary hover:bg-hover hover:text-ink"
          >
            +行
          </button>
          <button
            type="button"
            onClick={() => editor.chain().focus().addColumnAfter().run()}
            className="rounded-md px-1.5 py-0.5 text-micro text-secondary hover:bg-hover hover:text-ink"
          >
            +列
          </button>
          <button
            type="button"
            onClick={() => editor.chain().focus().deleteTable().run()}
            className="rounded-md px-1.5 py-0.5 text-micro text-rose-600 hover:bg-rose-500/10"
          >
            删表
          </button>
        </>
      )}
    </div>
  );
}

interface NotesViewProps {
  canWrite: boolean;
  selectedNoteId: string | null;
  knowledgeBases: KnowledgeBase[];
  onSelectNote: (noteId: string | null) => void;
  onDirtyChange: (isDirty: boolean) => void;
  onRefreshNotes: () => Promise<void>;
  onRefreshKnowledgeBases: () => Promise<void>;
  onAskAiWithNote?: (note: { title: string; content: string; linkedKnowledgeBaseId?: string }) => void;
}

export function NotesView({
  canWrite,
  selectedNoteId,
  knowledgeBases,
  onSelectNote,
  onDirtyChange,
  onRefreshNotes,
  onRefreshKnowledgeBases,
  onAskAiWithNote,
}: NotesViewProps) {
  const [noteSearch, setNoteSearch] = useState('');
  const [noteSort, setNoteSort] = useState<'updated' | 'title'>('updated');
  const [notePage, setNotePage] = useState(0);
  const [noteSummaries, setNoteSummaries] = useState<NoteSummary[]>([]);
  const [noteTotal, setNoteTotal] = useState(0);
  const [isLoadingNotes, setIsLoadingNotes] = useState(true);
  const [notesError, setNotesError] = useState<string | null>(null);
  const [notePageRefresh, setNotePageRefresh] = useState(0);
  const [pinnedIds, setPinnedIds] = useState<Set<string>>(() => readPinnedNoteIds());
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isTocOpen, setIsTocOpen] = useState(false);
  const [isListDragOver, setIsListDragOver] = useState(false);

  const [loadedNote, setLoadedNote] = useState<NoteItem | null>(null);
  const [openedNoteId, setOpenedNoteId] = useState<string | null>(null);
  const [isLoadingActiveNote, setIsLoadingActiveNote] = useState(false);
  const [activeNoteError, setActiveNoteError] = useState<string | null>(null);
  const activeNoteRequestSequence = useRef(0);
  const activeNoteId = selectedNoteId ?? openedNoteId ?? noteSummaries[0]?.id ?? null;
  const activeNote = loadedNote?.id === activeNoteId ? loadedNote : null;
  const notePageCount = Math.ceil(noteTotal / NOTES_PER_PAGE);

  const [titleDraft, setTitleDraft] = useState('');
  const [contentDraft, setContentDraft] = useState('');
  const [draftNoteId, setDraftNoteId] = useState<string | null>(null);
  const isDirty = Boolean(
    activeNote
      && draftNoteId === activeNote.id
      && (titleDraft !== activeNote.title || contentDraft !== activeNote.content),
  );

  const [targetKbId, setTargetKbId] = useState<string>(knowledgeBases[0]?.id ?? '');
  const [isSyncPopoverOpen, setIsSyncPopoverOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const [isIngesting, setIsIngesting] = useState(false);

  // `/` 斜杠命令、目录大纲与 AI 写作助手状态
  const [slashState, setSlashState] = useState<SlashCommandState | null>(null);
  const [headings, setHeadings] = useState<HeadingOutlineItem[]>([]);
  const [isAiPanelOpen, setIsAiPanelOpen] = useState(false);
  const [aiSelectionContext, setAiSelectionContext] = useState<{
    text: string;
    range: { from: number; to: number };
  } | null>(null);

  const markdownFileInputRef = useRef<HTMLInputElement>(null);
  const syncPopoverRef = useRef<HTMLDivElement>(null);
  const autoSaveTimerRef = useRef<number | null>(null);
  const isSavingRef = useRef(false);
  const latestDraftRef = useRef({ noteId: '' as string | null, title: '', content: '', isDirty: false });

  latestDraftRef.current = {
    noteId: activeNote?.id ?? null,
    title: titleDraft,
    content: contentDraft,
    isDirty,
  };

  const detectSlashCommand = useCallback((currentEditor: Editor) => {
    if (!canWrite || !currentEditor.isFocused) {
      setSlashState(null);
      return;
    }
    const { from, empty } = currentEditor.state.selection;
    if (!empty) {
      setSlashState(null);
      return;
    }
    const $from = currentEditor.state.selection.$from;
    const textBefore = $from.parent.textBetween(0, $from.parentOffset, '\n', '\0');
    const match = /(?:^|\s)\/([^\s/]{0,24})$/u.exec(textBefore);
    if (!match) {
      setSlashState(null);
      return;
    }
    const query = match[1] ?? '';
    const slashOffset = match[0].lastIndexOf('/');
    const slashStart = from - (match[0].length - slashOffset);
    try {
      const coords = currentEditor.view.coordsAtPos(from);
      setSlashState({
        from: slashStart,
        to: from,
        query,
        top: coords.bottom,
        left: coords.left,
      });
    } catch {
      setSlashState(null);
    }
  }, [canWrite]);

  const editor = useEditor({
    extensions: NOTE_EDITOR_EXTENSIONS,
    content: '',
    contentType: 'markdown',
    editable: canWrite,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class: 'tiptap outline-none',
        'aria-label': '笔记正文',
      },
    },
    onUpdate: ({ editor: currentEditor }) => {
      setContentDraft(currentEditor.getMarkdown());
      setHeadings(extractHeadingsFromEditor(currentEditor));
      detectSlashCommand(currentEditor);
    },
    onSelectionUpdate: ({ editor: currentEditor }) => {
      detectSlashCommand(currentEditor);
    },
  }, [canWrite, detectSlashCommand]);

  // 点击外部关闭知识库同步弹层
  useEffect(() => {
    if (!isSyncPopoverOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (syncPopoverRef.current && !syncPopoverRef.current.contains(event.target as Node)) {
        setIsSyncPopoverOpen(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    return () => window.removeEventListener('mousedown', handlePointerDown);
  }, [isSyncPopoverOpen]);

  // 读取笔记分页列表
  useEffect(() => {
    let cancelled = false;
    setIsLoadingNotes(true);
    setNotesError(null);
    const timer = window.setTimeout(() => {
      void api.listNotePage({
        offset: notePage * NOTES_PER_PAGE,
        limit: NOTES_PER_PAGE,
        query: noteSearch.trim(),
      })
        .then((page) => {
          if (cancelled) return;
          setNoteSummaries(page.items);
          setNoteTotal(page.total);
        })
        .catch((error) => {
          if (cancelled) return;
          setNotesError(error instanceof Error ? error.message : '读取笔记列表失败');
          setNoteSummaries([]);
          setNoteTotal(0);
        })
        .finally(() => {
          if (!cancelled) setIsLoadingNotes(false);
        });
    }, noteSearch.trim() ? 180 : 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [notePage, notePageRefresh, noteSearch]);

  useEffect(() => {
    if (notePageCount === 0 && notePage !== 0) setNotePage(0);
    else if (notePageCount > 0 && notePage >= notePageCount) setNotePage(notePageCount - 1);
  }, [notePage, notePageCount]);

  // 按需读取当前选中笔记正文
  useEffect(() => {
    const requestSequence = ++activeNoteRequestSequence.current;
    if (!activeNoteId) {
      setLoadedNote(null);
      setActiveNoteError(null);
      setIsLoadingActiveNote(false);
      return;
    }
    if (loadedNote?.id === activeNoteId) return;
    let cancelled = false;
    setLoadedNote(null);
    setActiveNoteError(null);
    setIsLoadingActiveNote(true);
    void api.getNote(activeNoteId)
      .then((note) => {
        if (cancelled || requestSequence !== activeNoteRequestSequence.current) return;
        setLoadedNote(note);
        setOpenedNoteId(note.id);
      })
      .catch((error) => {
        if (cancelled || requestSequence !== activeNoteRequestSequence.current) return;
        setActiveNoteError(error instanceof Error ? error.message : '读取笔记正文失败');
      })
      .finally(() => {
        if (!cancelled && requestSequence === activeNoteRequestSequence.current) {
          setIsLoadingActiveNote(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeNoteId, loadedNote?.id]);

  // 同步当前笔记到编辑器与默认知识库
  useEffect(() => {
    if (activeNote) {
      setDraftNoteId(activeNote.id);
      setTitleDraft(activeNote.title);
      setContentDraft(activeNote.content);
      setLastSavedAt(new Date(activeNote.updatedAt));
      setIsAiPanelOpen(false);
      setAiSelectionContext(null);
      setSlashState(null);
      if (activeNote.linkedKnowledgeBaseId) {
        setTargetKbId(activeNote.linkedKnowledgeBaseId);
      }
      if (editor) {
        editor.commands.setContent(activeNote.content, { contentType: 'markdown', emitUpdate: false });
        setHeadings(extractHeadingsFromEditor(editor));
      }
    } else if (!activeNoteId) {
      setDraftNoteId(null);
      setTitleDraft('');
      setContentDraft('');
      setHeadings([]);
      editor?.commands.clearContent(false);
    }
  }, [activeNote?.id, activeNoteId, editor]);

  useEffect(() => {
    if (!targetKbId && knowledgeBases[0]) {
      setTargetKbId(knowledgeBases[0].id);
    }
  }, [knowledgeBases, targetKbId]);

  useEffect(() => setNotePage(0), [noteSearch]);

  useLayoutEffect(() => {
    onDirtyChange(isDirty);
  }, [isDirty, onDirtyChange]);

  useLayoutEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  const refreshNoteData = useCallback(async (): Promise<void> => {
    await onRefreshNotes();
    setNotePageRefresh((value) => value + 1);
  }, [onRefreshNotes]);

  // 静默保存核心函数（供自动保存、⌘S、切笔记前冲刷复用）
  const saveActiveNote = useCallback(async (options?: { notify?: boolean }): Promise<NoteItem | null> => {
    const snapshot = latestDraftRef.current;
    if (!canWrite || !snapshot.noteId || isSavingRef.current) return null;
    if (!snapshot.isDirty && !options?.notify) return null;

    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }

    isSavingRef.current = true;
    setIsSaving(true);
    try {
      const savedTitle = snapshot.title.trim() || '未命名笔记';
      const savedNote = await api.updateNote(snapshot.noteId, {
        title: savedTitle,
        content: snapshot.content,
      });
      if (latestDraftRef.current.noteId === savedNote.id) {
        setLoadedNote(savedNote);
        setTitleDraft((current) => (current === snapshot.title ? savedTitle : current));
        setLastSavedAt(new Date());
      }
      setNoteSummaries((prev) =>
        prev.map((item) =>
          item.id === savedNote.id
            ? {
                ...item,
                title: savedNote.title,
                contentPreview: savedNote.content.replace(/[#>*`~\-\[\]()]/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, 140),
                updatedAt: savedNote.updatedAt,
              }
            : item,
        ),
      );
      if (options?.notify) {
        void MessagePlugin.success({ content: '笔记已保存', duration: 2000 });
      }
      return savedNote;
    } catch (error) {
      void MessagePlugin.error({
        content: error instanceof Error ? error.message : '保存笔记失败',
        duration: 4000,
      });
      return null;
    } finally {
      isSavingRef.current = false;
      setIsSaving(false);
    }
  }, [canWrite]);

  // 防抖自动保存（停笔 1.2 秒后静默保存）
  useEffect(() => {
    if (!canWrite || !isDirty || !activeNote) return;
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = window.setTimeout(() => {
      autoSaveTimerRef.current = null;
      void saveActiveNote({ notify: false });
    }, AUTO_SAVE_DELAY_MS);
    return () => {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [activeNote, canWrite, contentDraft, isDirty, saveActiveNote, titleDraft]);

  // ⌘S / Ctrl+S 保存 & ⌘J / Ctrl+J 呼出 AI 写作助手
  useEffect(() => {
    if (!activeNote || !canWrite) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      if (!mod) return;
      if (event.key.toLowerCase() === 's') {
        event.preventDefault();
        void saveActiveNote({ notify: true });
      } else if (event.key.toLowerCase() === 'j') {
        event.preventDefault();
        setAiSelectionContext(null);
        setIsAiPanelOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeNote, canWrite, saveActiveNote]);

  // 离开页面时仅在未保存时提示
  useEffect(() => {
    if (!isDirty) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => window.removeEventListener('beforeunload', warnBeforeUnload);
  }, [isDirty]);

  const flushBeforeSwitch = async (): Promise<void> => {
    if (latestDraftRef.current.isDirty) {
      await saveActiveNote({ notify: false });
    }
  };

  const handleCreateNote = async (template?: NoteTemplate) => {
    if (!canWrite) return;
    await flushBeforeSwitch();
    try {
      const created = await api.createNote({
        title: template?.defaultTitle ?? '未命名笔记',
        content: template?.content ?? '',
      });
      await refreshNoteData();
      setOpenedNoteId(created.id);
      onSelectNote(created.id);
    } catch (error) {
      void MessagePlugin.error({ content: error instanceof Error ? error.message : '新建笔记失败', duration: 4000 });
    }
  };

  const handleImportMarkdownFile = async (file: File) => {
    if (!canWrite) return;
    if (file.size > 200_000) {
      void MessagePlugin.error({ content: 'Markdown 文件不能超过 200 KB', duration: 3500 });
      return;
    }
    await flushBeforeSwitch();
    try {
      const content = await file.text();
      const title = file.name.replace(/\.(markdown|md|txt)$/iu, '').trim().slice(0, 200) || '导入的 Markdown';
      const created = await api.createNote({ title, content });
      await refreshNoteData();
      setOpenedNoteId(created.id);
      onSelectNote(created.id);
      void MessagePlugin.success({ content: `已导入「${created.title}」`, duration: 2500 });
    } catch (error) {
      void MessagePlugin.error({ content: error instanceof Error ? error.message : '导入 Markdown 失败', duration: 4000 });
    }
  };

  const handleImportMarkdownInput = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (file) await handleImportMarkdownFile(file);
  };

  const handleListDrop = async (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setIsListDragOver(false);
    if (!canWrite) return;
    const files = Array.from(event.dataTransfer.files).filter((file) =>
      /\.(md|markdown|txt)$/iu.test(file.name),
    );
    if (files.length === 0) {
      void MessagePlugin.info({ content: '请拖入 .md / .markdown / .txt 文本笔记', duration: 2500 });
      return;
    }
    for (const file of files.slice(0, 5)) {
      await handleImportMarkdownFile(file);
    }
  };

  const handleExportMarkdown = (): void => {
    if (!activeNote) return;
    const safeTitle = (titleDraft.trim() || '未命名笔记').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/gu, '_').slice(0, 180);
    const url = URL.createObjectURL(new Blob([contentDraft], { type: 'text/markdown;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${safeTitle}.md`;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  const handleCopyMarkdown = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(`# ${titleDraft.trim() || '未命名笔记'}\n\n${contentDraft}`);
      void MessagePlugin.success({ content: '已复制 Markdown 全文', duration: 2000 });
    } catch {
      void MessagePlugin.error({ content: '复制失败，请检查剪贴板权限', duration: 3000 });
    }
  };

  const handleTogglePin = (noteId: string) => {
    setPinnedIds((prev) => {
      const next = new Set(prev);
      if (next.has(noteId)) next.delete(noteId);
      else next.add(noteId);
      persistPinnedNoteIds(next);
      return next;
    });
  };

  const handleDelete = async (noteId: string) => {
    if (!canWrite) return;
    const target = noteSummaries.find((n) => n.id === noteId);
    const confirmed = await confirmAction({
      title: target ? `删除「${target.title || '未命名笔记'}」？` : '删除这篇笔记？',
      description: '删除后该笔记无法恢复。',
      confirmText: '确认删除',
      danger: true,
    });
    if (!confirmed) return;
    try {
      await api.deleteNote(noteId);
      setNoteSummaries((current) => current.filter((note) => note.id !== noteId));
      setNoteTotal((current) => Math.max(0, current - 1));
      if (pinnedIds.has(noteId)) handleTogglePin(noteId);
      if (selectedNoteId === noteId || openedNoteId === noteId) {
        onSelectNote(null);
        setOpenedNoteId(null);
        setLoadedNote(null);
      }
      await refreshNoteData();
      void MessagePlugin.success({ content: '笔记已删除', duration: 2200 });
    } catch (error) {
      void MessagePlugin.error({ content: error instanceof Error ? error.message : '删除笔记失败', duration: 4000 });
    }
  };

  const handleSyncToKb = async () => {
    if (!activeNote || !targetKbId || !canWrite) return;
    setIsIngesting(true);
    try {
      const savedTitle = titleDraft.trim() || '未命名笔记';
      const savedNote = await api.updateNote(activeNote.id, {
        title: savedTitle,
        content: contentDraft,
      });
      setTitleDraft(savedTitle);
      setLoadedNote(savedNote);
      setLastSavedAt(new Date());
      const task = await api.ingestNote(activeNote.id, targetKbId);
      await api.waitForTask(task.id);
      await onRefreshKnowledgeBases();
      await refreshNoteData();
      const reloaded = await api.getNote(activeNote.id).catch(() => savedNote);
      setLoadedNote(reloaded);
      setIsSyncPopoverOpen(false);
      void MessagePlugin.success({ content: '已同步切片并向量化到知识库', duration: 2800 });
    } catch (error) {
      void MessagePlugin.error({ content: error instanceof Error ? error.message : '同步入库失败', duration: 4500 });
    } finally {
      setIsIngesting(false);
    }
  };

  const handleSelectNote = async (noteId: string | null): Promise<void> => {
    if (noteId === activeNote?.id) return;
    await flushBeforeSwitch();
    setOpenedNoteId(noteId);
    onSelectNote(noteId);
  };

  const handleApplyTemplateInCurrentNote = (template: NoteTemplate) => {
    if (!editor || !canWrite) return;
    if (!titleDraft.trim() || titleDraft === '未命名笔记') {
      setTitleDraft(template.defaultTitle);
    }
    editor.commands.setContent(template.content, { contentType: 'markdown' });
    setContentDraft(editor.getMarkdown());
    setHeadings(extractHeadingsFromEditor(editor));
    editor.commands.focus('end');
  };

  const handleJumpToHeading = (heading: HeadingOutlineItem) => {
    if (!editor) return;
    editor.chain().focus().setTextSelection(heading.pos + 1).run();
    try {
      const domNode = editor.view.nodeDOM(heading.pos) as HTMLElement | null;
      domNode?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch {
      // 忽略滚动定位异常
    }
  };

  const handleAiApplyReplace = (markdown: string) => {
    if (!editor) return;
    if (aiSelectionContext) {
      editor
        .chain()
        .focus()
        .setTextSelection(aiSelectionContext.range)
        .deleteSelection()
        .insertContent(markdown, { contentType: 'markdown' })
        .run();
    } else {
      editor.chain().focus().insertContent(markdown, { contentType: 'markdown' }).run();
    }
    setContentDraft(editor.getMarkdown());
    setHeadings(extractHeadingsFromEditor(editor));
  };

  const handleAiApplyInsert = (markdown: string) => {
    if (!editor) return;
    if (aiSelectionContext) {
      editor
        .chain()
        .focus()
        .setTextSelection(aiSelectionContext.range.to)
        .insertContent(`\n\n${markdown}`, { contentType: 'markdown' })
        .run();
    } else {
      const endPos = editor.state.doc.content.size;
      editor
        .chain()
        .focus()
        .setTextSelection(endPos)
        .insertContent(`\n\n${markdown}`, { contentType: 'markdown' })
        .run();
    }
    setContentDraft(editor.getMarkdown());
    setHeadings(extractHeadingsFromEditor(editor));
  };

  // 排序后的笔记列表（置顶优先 + 最近更新/标题排序）
  const sortedNoteSummaries = useMemo(() => {
    const items = [...noteSummaries];
    items.sort((a, b) => {
      const aPinned = pinnedIds.has(a.id) ? 1 : 0;
      const bPinned = pinnedIds.has(b.id) ? 1 : 0;
      if (aPinned !== bPinned) return bPinned - aPinned;
      if (noteSort === 'title') {
        return (a.title || '未命名笔记').localeCompare(b.title || '未命名笔记', 'zh-CN');
      }
      return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
    });
    return items;
  }, [noteSummaries, noteSort, pinnedIds]);

  const kbMap = useMemo(() => new Map(knowledgeBases.map((kb) => [kb.id, kb])), [knowledgeBases]);
  const linkedKb = activeNote?.linkedKnowledgeBaseId ? kbMap.get(activeNote.linkedKnowledgeBaseId) : undefined;
  const stats = useMemo(() => computeReadingStats(contentDraft), [contentDraft]);
  const isCurrentPinned = Boolean(activeNote && pinnedIds.has(activeNote.id));

  const newNoteDropdownOptions: DropdownOption[] = [
    {
      content: (
        <div className="flex items-center gap-2 py-0.5 text-body-sm text-ink">
          <Plus size={14} className="text-secondary" />
          <span>空白笔记</span>
        </div>
      ),
      value: 'blank',
    },
    ...NOTE_TEMPLATES.map((tpl) => ({
      content: (
        <div className="py-0.5">
          <div className="flex items-center gap-1.5 text-body-sm font-medium text-ink">
            <LayoutTemplate size={13} className="text-secondary" />
            <span>{tpl.name}</span>
          </div>
          <div className="mt-0.5 pl-5 text-micro text-muted">{tpl.description}</div>
        </div>
      ),
      value: tpl.id,
    })),
    {
      content: (
        <div className="flex items-center gap-2 border-t border-line pt-1.5 text-body-sm text-secondary">
          <Upload size={13.5} />
          <span>导入本地 Markdown</span>
        </div>
      ),
      value: 'import',
    },
  ];

  const handleNewNoteDropdown = (option: DropdownOption) => {
    const val = String(option.value ?? '');
    if (val === 'blank') {
      void handleCreateNote();
      return;
    }
    if (val === 'import') {
      markdownFileInputRef.current?.click();
      return;
    }
    const tpl = NOTE_TEMPLATES.find((item) => item.id === val);
    if (tpl) void handleCreateNote(tpl);
  };

  const noteMoreMenuOptions: DropdownOption[] = activeNote
    ? [
        {
          content: (
            <div className="flex items-center gap-2 py-0.5 text-body-sm text-ink">
              <Copy size={13.5} className="text-secondary" />
              <span>复制 Markdown 全文</span>
            </div>
          ),
          value: 'copy',
        },
        {
          content: (
            <div className="flex items-center gap-2 py-0.5 text-body-sm text-ink">
              <Download size={13.5} className="text-secondary" />
              <span>导出为 .md 文件</span>
            </div>
          ),
          value: 'export',
        },
        ...(canWrite
          ? [
              {
                content: (
                  <div className="flex items-center gap-2 py-0.5 text-body-sm text-ink">
                    <Upload size={13.5} className="text-secondary" />
                    <span>导入本地 Markdown</span>
                  </div>
                ),
                value: 'import',
              },
            ]
          : []),
        {
          content: (
            <div className="flex items-center gap-2 py-0.5 text-body-sm text-ink">
              {isCurrentPinned ? <PinOff size={13.5} className="text-secondary" /> : <Pin size={13.5} className="text-secondary" />}
              <span>{isCurrentPinned ? '取消置顶' : '置顶笔记'}</span>
            </div>
          ),
          value: 'pin',
        },
        ...(canWrite
          ? [
              {
                content: (
                  <div className="flex items-center gap-2 border-t border-line pt-1.5 text-body-sm text-rose-600">
                    <Trash2 size={13.5} />
                    <span>删除这篇笔记</span>
                  </div>
                ),
                value: 'delete',
              },
            ]
          : []),
      ]
    : [];

  const handleNoteMoreAction = (option: DropdownOption) => {
    if (!activeNote) return;
    const val = String(option.value ?? '');
    if (val === 'copy') void handleCopyMarkdown();
    else if (val === 'export') handleExportMarkdown();
    else if (val === 'import') markdownFileInputRef.current?.click();
    else if (val === 'pin') handleTogglePin(activeNote.id);
    else if (val === 'delete') void handleDelete(activeNote.id);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-canvas md:flex-row">
      <input
        ref={markdownFileInputRef}
        type="file"
        accept=".md,.markdown,.txt,text/markdown,text/plain"
        className="hidden"
        onChange={(event) => void handleImportMarkdownInput(event)}
      />

      {/* 左侧笔记列表栏（专注模式下可一键折叠） */}
      {!isSidebarCollapsed && (
        <aside
          onDragOver={(event) => {
            event.preventDefault();
            if (canWrite) setIsListDragOver(true);
          }}
          onDragLeave={(event) => {
            if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
            setIsListDragOver(false);
          }}
          onDrop={(event) => void handleListDrop(event)}
          className={cn(
            'flex max-h-[250px] w-full shrink-0 flex-col border-b border-line bg-sidebar/55 transition-colors md:max-h-none md:w-[272px] md:border-r md:border-b-0',
            isListDragOver && 'bg-subtle/85 ring-2 ring-inset ring-ink/30',
          )}
        >
          {/* 列表顶栏 */}
          <div className="flex items-center justify-between gap-2 border-b border-line px-3.5 py-3">
            <div className="flex items-center gap-1.5">
              <span className="text-body-sm font-semibold text-ink">笔记</span>
              <span className="rounded-md bg-subtle px-1.5 py-0.5 text-micro tabular-nums text-muted">
                {noteTotal}
              </span>
            </div>
            {canWrite && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void handleCreateNote()}
                  className="inline-flex h-7 items-center gap-1 rounded-l-lg bg-accent pl-2.5 pr-2 text-caption font-medium text-accent-fg transition-opacity hover:opacity-90"
                >
                  <Plus size={13} />
                  <span>新建</span>
                </button>
                <Dropdown
                  options={newNoteDropdownOptions}
                  onClick={handleNewNoteDropdown}
                  trigger="click"
                  minColumnWidth={230}
                  placement="bottom-right"
                >
                  <button
                    type="button"
                    aria-label="从模板新建或导入笔记"
                    title="从模板新建或导入 Markdown"
                    className="-ml-1 inline-flex h-7 items-center rounded-r-lg border-l border-white/15 bg-accent px-1.5 text-accent-fg transition-opacity hover:opacity-90"
                  >
                    <ChevronDown size={12.5} />
                  </button>
                </Dropdown>
              </div>
            )}
          </div>

          {/* 搜索与排序 */}
          <div className="flex items-center gap-1.5 px-2.5 pt-2.5">
            <label className="relative min-w-0 flex-1">
              <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="search"
                value={noteSearch}
                onChange={(event) => setNoteSearch(event.target.value)}
                placeholder="搜索笔记…"
                aria-label="搜索笔记标题和正文"
                className="h-8 w-full rounded-lg border border-line bg-surface pl-8 pr-2 text-label text-ink outline-none transition-colors focus:border-line-strong"
              />
            </label>
            <button
              type="button"
              onClick={() => setNoteSort((prev) => (prev === 'updated' ? 'title' : 'updated'))}
              title={noteSort === 'updated' ? '当前：按最近更新排序（点击切换按标题）' : '当前：按标题排序（点击切换按最近更新）'}
              className="h-8 shrink-0 rounded-lg border border-line bg-surface px-2 text-micro text-secondary transition-colors hover:border-line-strong hover:text-ink"
            >
              {noteSort === 'updated' ? '最近' : '标题'}
            </button>
          </div>

          {/* 笔记列表卡片 */}
          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2.5">
            {isLoadingNotes ? (
              <div role="status" className="flex items-center justify-center gap-2 px-3 py-10 text-label text-muted">
                <Loader2 size={13} className="animate-spin" />
                <span>正在读取笔记…</span>
              </div>
            ) : notesError ? (
              <div role="alert" className="px-3 py-8 text-center text-label leading-5 text-red-700">
                <p>{notesError}</p>
                <button
                  type="button"
                  onClick={() => setNotePageRefresh((value) => value + 1)}
                  className="mt-2 rounded-md px-2 py-1 font-medium hover:bg-red-500/10"
                >
                  重试
                </button>
              </div>
            ) : noteTotal === 0 && !noteSearch.trim() ? (
              <div className="px-3 py-10 text-center text-label leading-relaxed text-muted">
                <p>暂无笔记</p>
                <p className="mt-1 text-micro">点右上角新建、套用模板，或直接拖入 `.md` 文件</p>
              </div>
            ) : sortedNoteSummaries.length === 0 ? (
              <div className="px-3 py-10 text-center text-label text-muted">
                <p>没有找到匹配的笔记</p>
                <button
                  type="button"
                  onClick={() => setNoteSearch('')}
                  className="mt-2 rounded-md px-2 py-1 text-secondary transition-colors hover:bg-hover hover:text-ink"
                >
                  清除搜索
                </button>
              </div>
            ) : (
              sortedNoteSummaries.map((note) => {
                const isSelected = activeNote?.id === note.id;
                const isPinned = pinnedIds.has(note.id);
                const noteLinkedKb = note.linkedKnowledgeBaseId ? kbMap.get(note.linkedKnowledgeBaseId) : undefined;
                return (
                  <div
                    key={note.id}
                    className={cn(
                      'group relative flex items-start gap-2 rounded-xl px-2.5 py-2.5 transition-colors',
                      isSelected
                        ? 'bg-active text-ink shadow-inset-selected'
                        : 'text-secondary hover:bg-hover hover:text-ink',
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => void handleSelectNote(note.id)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-1.5">
                        <FileTypeIcon kind="note" size={17} />
                        <span className="truncate text-body-sm font-medium text-ink">
                          {note.title || '未命名笔记'}
                        </span>
                        {isPinned && <Pin size={11} className="shrink-0 text-amber-600 dark:text-amber-400" />}
                      </div>
                      <p className="mt-1 line-clamp-2 pl-6 text-caption leading-relaxed text-muted">
                        {note.contentPreview || '空白笔记'}
                      </p>
                      <div className="mt-1.5 flex items-center gap-1.5 pl-6 text-micro text-muted/85">
                        <span>{formatRelativeTime(note.updatedAt)}</span>
                        {noteLinkedKb && (
                          <>
                            <span>·</span>
                            <span className="truncate text-secondary">{noteLinkedKb.name}</span>
                          </>
                        )}
                      </div>
                    </button>

                    <div className="flex shrink-0 flex-col items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                      <button
                        type="button"
                        onClick={() => handleTogglePin(note.id)}
                        title={isPinned ? '取消置顶' : '置顶笔记'}
                        className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-surface hover:text-ink"
                      >
                        {isPinned ? <PinOff size={12} /> : <Pin size={12} />}
                      </button>
                      {canWrite && (
                        <button
                          type="button"
                          onClick={() => void handleDelete(note.id)}
                          title="删除笔记"
                          className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-surface hover:text-rose-600"
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {noteTotal > NOTES_PER_PAGE && (
            <nav aria-label="笔记分页" className="flex items-center justify-between border-t border-line px-3 py-2">
              <span className="text-micro tabular-nums text-muted">
                {noteTotal} 篇 · {notePage + 1}/{notePageCount}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setNotePage((page) => Math.max(0, page - 1))}
                  disabled={notePage === 0}
                  aria-label="上一页笔记"
                  className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <ChevronLeft size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => setNotePage((page) => Math.min(notePageCount - 1, page + 1))}
                  disabled={notePage >= notePageCount - 1}
                  aria-label="下一页笔记"
                  className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            </nav>
          )}
        </aside>
      )}

      {/* 中央无边界 Notion 写作画布 */}
      {activeNote ? (
        <div className="flex min-w-0 flex-1 flex-col bg-canvas">
          {/* 顶部极简 quiet 工具栏 */}
          <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line/80 bg-canvas px-4 py-2 sm:px-5">
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setIsSidebarCollapsed((v) => !v)}
                title={isSidebarCollapsed ? '展开笔记列表' : '收起列表（专注写作）'}
                aria-label={isSidebarCollapsed ? '展开笔记列表' : '收起笔记列表'}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-hover hover:text-ink"
              >
                {isSidebarCollapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
              </button>

              {/* 自动保存状态 + 字数统计 */}
              <div className="flex items-center gap-2 text-caption text-muted">
                {isSaving ? (
                  <span className="inline-flex items-center gap-1 text-secondary">
                    <Loader2 size={12} className="animate-spin" />
                    <span>正在保存…</span>
                  </span>
                ) : isDirty ? (
                  <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                    <span>编辑中</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1">
                    <Check size={12} className="text-emerald-600 dark:text-emerald-400" />
                    <span>已保存{lastSavedAt ? ` · ${formatClockTime(lastSavedAt)}` : ''}</span>
                  </span>
                )}
                <span className="hidden text-line-strong sm:inline">|</span>
                <span className="hidden tabular-nums sm:inline">
                  {stats.chars} 字 · 约 {stats.minutes} 分钟
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              {/* AI 写作助手按钮 */}
              {canWrite && (
                <button
                  type="button"
                  onClick={() => {
                    setAiSelectionContext(null);
                    setIsAiPanelOpen((v) => !v);
                  }}
                  title="AI 写作助手 (⌘J)"
                  className={cn(
                    'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-label font-medium transition-colors',
                    isAiPanelOpen
                      ? 'border-ink bg-ink text-canvas'
                      : 'border-line-strong bg-surface text-ink hover:bg-hover',
                  )}
                >
                  <Sparkles size={13} />
                  <span>AI 写作</span>
                </button>
              )}

              {/* 知识库联动菜单（查看同步状态 / 同步入库 / 基于笔记去问 AI） */}
              {knowledgeBases.length > 0 && (
                <div ref={syncPopoverRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setIsSyncPopoverOpen((v) => !v)}
                    className={cn(
                      'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-label transition-colors',
                      isSyncPopoverOpen || linkedKb
                        ? 'border-line-strong bg-surface text-ink hover:bg-hover'
                        : 'border-line bg-surface text-secondary hover:border-line-strong hover:text-ink',
                    )}
                  >
                    <BookUp size={13.5} className="shrink-0 text-secondary" />
                    <span className="hidden max-w-[120px] truncate sm:inline">
                      {linkedKb ? linkedKb.name : '知识库联动'}
                    </span>
                    {linkedKb && (
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" title="已同步到知识库" />
                    )}
                    <ChevronDown size={12} className="shrink-0 opacity-70" />
                  </button>

                  {isSyncPopoverOpen && (
                    <div className="popover-shadow absolute right-0 top-10 z-50 w-80 overflow-hidden rounded-2xl border border-line bg-surface p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-body-sm font-semibold text-ink">知识库联动</span>
                        {linkedKb && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/10 px-2 py-0.5 text-micro font-medium text-emerald-700 dark:text-emerald-400">
                            <Check size={11} />
                            已同步
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-caption leading-relaxed text-muted">
                        选择目标知识库，将笔记切片并向量化写入，即可在对话中精准召回。
                      </p>

                      {canWrite && (
                        <div className="mt-3 space-y-2.5">
                          <div
                            role="radiogroup"
                            aria-label="选择同步目标知识库"
                            className="max-h-44 space-y-1 overflow-y-auto rounded-xl border border-line bg-canvas p-1.5"
                          >
                            {knowledgeBases.map((kb) => {
                              const isSelected = kb.id === targetKbId;
                              return (
                                <button
                                  key={kb.id}
                                  type="button"
                                  role="radio"
                                  aria-checked={isSelected}
                                  onClick={() => setTargetKbId(kb.id)}
                                  className={cn(
                                    'flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors',
                                    isSelected
                                      ? 'bg-active text-ink'
                                      : 'text-secondary hover:bg-hover hover:text-ink',
                                  )}
                                >
                                  <KnowledgeBaseIcon name={kb.name} id={kb.id} icon={kb.icon} size="sm" />
                                  <div className="min-w-0 flex-1">
                                    <div className="truncate text-label font-medium text-ink">{kb.name}</div>
                                    <div className="text-micro tabular-nums text-muted">{kb.documentCount} 篇资料</div>
                                  </div>
                                  {isSelected && <Check size={14} className="shrink-0 text-ink" />}
                                </button>
                              );
                            })}
                          </div>

                          <button
                            type="button"
                            disabled={isIngesting || !contentDraft.trim() || !targetKbId}
                            onClick={() => void handleSyncToKb()}
                            className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-accent px-3 text-label font-medium text-accent-fg transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            {isIngesting ? <Loader2 size={13} className="animate-spin" /> : <BookUp size={13} />}
                            <span>{linkedKb && linkedKb.id === targetKbId ? '同步更新到该知识库' : '切片并写入该知识库'}</span>
                          </button>
                        </div>
                      )}

                      {onAskAiWithNote && (
                        <button
                          type="button"
                          onClick={() => {
                            setIsSyncPopoverOpen(false);
                            onAskAiWithNote({
                              title: titleDraft.trim() || '未命名笔记',
                              content: contentDraft,
                              linkedKnowledgeBaseId: linkedKb?.id || targetKbId || undefined,
                            });
                          }}
                          className="mt-2 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-canvas px-3 text-label font-medium text-ink transition-colors hover:bg-hover"
                        >
                          <MessageSquare size={13} />
                          <span>基于这篇笔记去问 AI</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* 目录大纲开关 */}
              <button
                type="button"
                onClick={() => setIsTocOpen((v) => !v)}
                title={isTocOpen ? '隐藏目录大纲' : '显示目录大纲'}
                aria-label="目录大纲"
                className={cn(
                  'flex h-8 w-8 items-center justify-center rounded-lg border transition-colors',
                  isTocOpen
                    ? 'border-line-strong bg-active text-ink'
                    : 'border-line bg-surface text-secondary hover:border-line-strong hover:text-ink',
                )}
              >
                <ListTree size={14} />
              </button>

              {/* 更多操作 */}
              <Dropdown
                options={noteMoreMenuOptions}
                onClick={handleNoteMoreAction}
                trigger="click"
                minColumnWidth={190}
                placement="bottom-right"
              >
                <button
                  type="button"
                  aria-label="更多笔记操作"
                  title="更多操作"
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-secondary transition-colors hover:border-line-strong hover:text-ink"
                >
                  <MoreHorizontal size={15} />
                </button>
              </Dropdown>
            </div>
          </header>

          {/* 主编辑区 + 右侧可折叠目录大纲 */}
          <div className="flex min-h-0 flex-1 overflow-hidden">
            <div className="min-h-0 flex-1 overflow-y-auto px-6 py-8 sm:px-10">
              <div className="mx-auto flex w-full max-w-[780px] flex-col pb-24">
                {/* 无边界超大标题 */}
                <input
                  value={titleDraft}
                  onChange={(event) => setTitleDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      editor?.commands.focus('start');
                    }
                  }}
                  placeholder="无标题笔记"
                  readOnly={!canWrite}
                  className="w-full bg-transparent text-[28px] font-bold leading-tight tracking-[-0.025em] text-ink outline-none placeholder:text-muted/55"
                />

                {/* 低存在感元信息行 */}
                <div className="mt-2.5 flex flex-wrap items-center gap-2 text-caption text-muted">
                  <span>更新于 {formatRelativeTime(activeNote.updatedAt) || '刚刚'}</span>
                  {linkedKb && (
                    <>
                      <span>·</span>
                      <span className="inline-flex items-center gap-1 rounded-md bg-subtle px-2 py-0.5 text-micro text-secondary">
                        <BookUp size={11} />
                        已入库至「{linkedKb.name}」
                      </span>
                    </>
                  )}
                  {canWrite && (
                    <>
                      <span>·</span>
                      <span>输入 <code className="rounded bg-subtle px-1 py-0.5 font-mono text-micro">/</code> 插入块，选中文字或按 <code className="rounded bg-subtle px-1 py-0.5 font-mono text-micro">⌘J</code> 唤起 AI</span>
                    </>
                  )}
                </div>

                {/* 紧凑格式工具栏 */}
                {canWrite && (
                  <div className="sticky top-0 z-10 mt-4 bg-canvas/95 backdrop-blur-sm">
                    <NoteCompactToolbar editor={editor} />
                  </div>
                )}

                {/* 笔记内嵌流式 AI 写作助手面板 */}
                <div className="mt-4">
                  <NoteAiAssistPanel
                    visible={isAiPanelOpen && canWrite}
                    noteTitle={titleDraft}
                    noteContent={contentDraft}
                    selectedText={aiSelectionContext?.text ?? ''}
                    hasSelection={Boolean(aiSelectionContext?.text)}
                    knowledgeBases={knowledgeBases}
                    defaultKbId={linkedKb?.id || targetKbId || ''}
                    onClose={() => {
                      setIsAiPanelOpen(false);
                      setAiSelectionContext(null);
                    }}
                    onApplyReplace={handleAiApplyReplace}
                    onApplyInsert={handleAiApplyInsert}
                  />
                </div>

                {/* 无边界 Tiptap 写作画布 */}
                <div className="note-editor relative mt-2 flex-1">
                  <EditorContent editor={editor} />

                  {/* 空白笔记时的 Notion 风格轻量起手模板条 */}
                  {!contentDraft.trim() && canWrite && (
                    <div className="mt-6 rounded-2xl border border-dashed border-line-strong/80 bg-surface/50 p-4">
                      <p className="text-caption text-muted">直接输入正文、输入 <code className="rounded bg-subtle px-1 font-mono">/</code> 插入内容块，或一键套用模板：</p>
                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        {NOTE_TEMPLATES.map((tpl) => (
                          <button
                            key={tpl.id}
                            type="button"
                            onClick={() => handleApplyTemplateInCurrentNote(tpl)}
                            className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-caption text-secondary transition-colors hover:border-line-strong hover:text-ink"
                          >
                            <LayoutTemplate size={12} />
                            <span>{tpl.name}</span>
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => {
                            setAiSelectionContext(null);
                            setIsAiPanelOpen(true);
                          }}
                          className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-ink px-2.5 text-caption font-medium text-canvas transition-opacity hover:opacity-90"
                        >
                          <Sparkles size={12} />
                          <span>让 AI 帮我起草</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* 右侧可折叠目录大纲（TOC） */}
            {isTocOpen && (
              <aside className="hidden w-[220px] shrink-0 overflow-y-auto border-l border-line bg-surface/40 px-4 py-6 lg:block">
                <div className="mb-3 flex items-center justify-between text-caption font-semibold text-secondary">
                  <span>目录大纲</span>
                  <span className="tabular-nums text-micro text-muted">{headings.length}</span>
                </div>
                {headings.length === 0 ? (
                  <p className="text-micro leading-relaxed text-muted">
                    在正文中加入一级、二级或三级标题后，会自动生成可点击跳转的章节大纲。
                  </p>
                ) : (
                  <nav aria-label="笔记目录" className="space-y-1">
                    {headings.map((heading) => (
                      <button
                        key={heading.id}
                        type="button"
                        onClick={() => handleJumpToHeading(heading)}
                        style={{ paddingLeft: `${(heading.level - 1) * 12 + 8}px` }}
                        className="block w-full truncate rounded-md py-1 pr-2 text-left text-caption text-secondary transition-colors hover:bg-hover hover:text-ink"
                        title={heading.text}
                      >
                        {heading.text}
                      </button>
                    ))}
                  </nav>
                )}
              </aside>
            )}
          </div>

          {/* 划词悬浮工具栏 & `/` 斜杠命令面板 */}
          <NoteBubbleToolbar
            editor={editor}
            enabled={canWrite && !isAiPanelOpen && !slashState}
            onOpenAiWithSelection={(text, range) => {
              setAiSelectionContext({ text, range });
              setIsAiPanelOpen(true);
            }}
          />
          <NoteSlashMenu
            editor={editor}
            state={slashState}
            onClose={() => setSlashState(null)}
            onOpenAi={() => {
              setAiSelectionContext(null);
              setIsAiPanelOpen(true);
            }}
          />
        </div>
      ) : isLoadingActiveNote ? (
        <div role="status" className="flex flex-1 items-center justify-center gap-2 bg-canvas text-body-sm text-muted">
          <Loader2 size={15} className="animate-spin" />
          <span>正在读取笔记正文…</span>
        </div>
      ) : activeNoteError ? (
        <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-2 bg-canvas px-6 text-center">
          <p className="text-body-sm text-red-700">{activeNoteError}</p>
          <button
            type="button"
            onClick={() => {
              setLoadedNote(null);
              setNotePageRefresh((value) => value + 1);
            }}
            className="rounded-md px-3 py-1.5 text-label text-secondary hover:bg-hover"
          >
            重新读取
          </button>
        </div>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center bg-canvas px-6 text-center">
          <FileTypeIcon kind="note" size={44} />
          <h2 className="mt-4 text-heading-sm font-semibold text-ink">开始记录你的第一篇笔记</h2>
          <p className="mt-1.5 max-w-[380px] text-body-sm text-muted">
            支持 Markdown 块级编辑、斜杠命令、AI 划词改写，以及一键同步到知识库参与检索。
          </p>
          {canWrite && (
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => void handleCreateNote()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-body-sm font-medium text-accent-fg transition-opacity hover:opacity-90"
              >
                <Plus size={14} />
                <span>新建空白笔记</span>
              </button>
              {NOTE_TEMPLATES.slice(0, 2).map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => void handleCreateNote(tpl)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3.5 text-body-sm text-ink transition-colors hover:bg-hover"
                >
                  <LayoutTemplate size={13.5} className="text-secondary" />
                  <span>{tpl.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
