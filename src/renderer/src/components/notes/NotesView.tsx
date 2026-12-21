import { Bold, BookUp, Check, ChevronLeft, ChevronRight, Code2, Download, FileText, Heading1, Heading2, Italic, Loader2, List, ListOrdered, Plus, Quote, Search, Trash2, Upload } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import { Markdown } from '@tiptap/markdown';
import StarterKit from '@tiptap/starter-kit';
import { Button, Select } from 'tdesign-react';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import { confirmAction } from '../ui/ConfirmDialogHost';
import type { KnowledgeBase, NoteItem, NoteSummary } from '../../types/workspace';
import type { Editor } from '@tiptap/react';

const NOTE_EDITOR_EXTENSIONS = [StarterKit, Markdown];
const NOTES_PER_PAGE = 25;

interface NoteFormattingToolbarProps {
  editor: Editor | null;
}

function NoteFormattingToolbar({ editor }: NoteFormattingToolbarProps) {
  const activeFormats = useEditorState({
    editor,
    selector: ({ editor: currentEditor }) => ({
      bold: currentEditor?.isActive('bold') ?? false,
      italic: currentEditor?.isActive('italic') ?? false,
      heading1: currentEditor?.isActive('heading', { level: 1 }) ?? false,
      heading2: currentEditor?.isActive('heading', { level: 2 }) ?? false,
      bulletList: currentEditor?.isActive('bulletList') ?? false,
      orderedList: currentEditor?.isActive('orderedList') ?? false,
      blockquote: currentEditor?.isActive('blockquote') ?? false,
      codeBlock: currentEditor?.isActive('codeBlock') ?? false,
    }),
  });

  const buttonClass = (isActive: boolean): string => cn(
    'flex h-8 w-8 items-center justify-center rounded-md transition-colors hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40',
    isActive ? 'bg-active text-ink' : 'text-muted hover:text-ink',
  );

  return (
    <div role="toolbar" aria-label="笔记格式" className="flex flex-wrap items-center gap-1">
      <button type="button" title="粗体" aria-label="粗体" disabled={!editor} onClick={() => editor?.chain().focus().toggleBold().run()} className={buttonClass(activeFormats?.bold ?? false)}><Bold size={15} /></button>
      <button type="button" title="斜体" aria-label="斜体" disabled={!editor} onClick={() => editor?.chain().focus().toggleItalic().run()} className={buttonClass(activeFormats?.italic ?? false)}><Italic size={15} /></button>
      <span aria-hidden="true" className="mx-1 h-5 w-px bg-line" />
      <button type="button" title="一级标题" aria-label="一级标题" disabled={!editor} onClick={() => editor?.chain().focus().toggleHeading({ level: 1 }).run()} className={buttonClass(activeFormats?.heading1 ?? false)}><Heading1 size={15} /></button>
      <button type="button" title="二级标题" aria-label="二级标题" disabled={!editor} onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()} className={buttonClass(activeFormats?.heading2 ?? false)}><Heading2 size={15} /></button>
      <span aria-hidden="true" className="mx-1 h-5 w-px bg-line" />
      <button type="button" title="项目符号列表" aria-label="项目符号列表" disabled={!editor} onClick={() => editor?.chain().focus().toggleBulletList().run()} className={buttonClass(activeFormats?.bulletList ?? false)}><List size={15} /></button>
      <button type="button" title="编号列表" aria-label="编号列表" disabled={!editor} onClick={() => editor?.chain().focus().toggleOrderedList().run()} className={buttonClass(activeFormats?.orderedList ?? false)}><ListOrdered size={15} /></button>
      <button type="button" title="引用" aria-label="引用" disabled={!editor} onClick={() => editor?.chain().focus().toggleBlockquote().run()} className={buttonClass(activeFormats?.blockquote ?? false)}><Quote size={15} /></button>
      <button type="button" title="代码块" aria-label="代码块" disabled={!editor} onClick={() => editor?.chain().focus().toggleCodeBlock().run()} className={buttonClass(activeFormats?.codeBlock ?? false)}><Code2 size={15} /></button>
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
}

export function NotesView({
  canWrite,
  selectedNoteId,
  knowledgeBases,
  onSelectNote,
  onDirtyChange,
  onRefreshNotes,
  onRefreshKnowledgeBases,
}: NotesViewProps) {
  const [noteSearch, setNoteSearch] = useState('');
  const [notePage, setNotePage] = useState(0);
  const [noteSummaries, setNoteSummaries] = useState<NoteSummary[]>([]);
  const [noteTotal, setNoteTotal] = useState(0);
  const [isLoadingNotes, setIsLoadingNotes] = useState(true);
  const [notesError, setNotesError] = useState<string | null>(null);
  const [notePageRefresh, setNotePageRefresh] = useState(0);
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
  const isDirty = Boolean(activeNote && draftNoteId === activeNote.id && (titleDraft !== activeNote.title || contentDraft !== activeNote.content));
  const [targetKbId, setTargetKbId] = useState<string>(
    knowledgeBases[0]?.id ?? '',
  );
  const [isSaving, setIsSaving] = useState(false);
  const [isIngesting, setIsIngesting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const markdownFileInputRef = useRef<HTMLInputElement>(null);
  const editor = useEditor({
    extensions: NOTE_EDITOR_EXTENSIONS,
    content: '',
    contentType: 'markdown',
    editable: canWrite,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class: 'tiptap min-h-[420px] outline-none',
        'aria-label': '笔记正文',
      },
    },
    onUpdate: ({ editor: currentEditor }) => setContentDraft(currentEditor.getMarkdown()),
  }, [canWrite]);

  useEffect(() => {
    let cancelled = false;
    setIsLoadingNotes(true);
    setNotesError(null);
    const timer = window.setTimeout(() => {
      void api.listNotePage({ offset: notePage * NOTES_PER_PAGE, limit: NOTES_PER_PAGE, query: noteSearch.trim() }).then(page => {
        if (cancelled) return;
        setNoteSummaries(page.items);
        setNoteTotal(page.total);
      }).catch(error => {
        if (cancelled) return;
        setNotesError(error instanceof Error ? error.message : '读取笔记列表失败');
        setNoteSummaries([]);
        setNoteTotal(0);
      }).finally(() => {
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
    void api.getNote(activeNoteId).then(note => {
      if (cancelled || requestSequence !== activeNoteRequestSequence.current) return;
      setLoadedNote(note);
      setOpenedNoteId(note.id);
    }).catch(error => {
      if (cancelled || requestSequence !== activeNoteRequestSequence.current) return;
      setActiveNoteError(error instanceof Error ? error.message : '读取笔记正文失败');
    }).finally(() => {
      if (!cancelled && requestSequence === activeNoteRequestSequence.current) setIsLoadingActiveNote(false);
    });
    return () => { cancelled = true; };
  }, [activeNoteId, loadedNote?.id]);

  const refreshNoteData = async (): Promise<void> => {
    await onRefreshNotes();
    setNotePageRefresh(value => value + 1);
  };

  useEffect(() => setNotePage(0), [noteSearch]);

  const confirmDiscardChanges = async (action: string): Promise<boolean> => {
    if (!isDirty) return true;
    return confirmAction({
      title: `放弃未保存的修改？`,
      description: `当前笔记有未保存的修改，${action}后会丢弃这些修改。`,
      confirmText: '继续',
      danger: false,
    });
  };

  useEffect(() => {
    if (!isDirty) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => window.removeEventListener('beforeunload', warnBeforeUnload);
  }, [isDirty]);

  useLayoutEffect(() => {
    onDirtyChange(isDirty);
  }, [isDirty, onDirtyChange]);

  useLayoutEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  useEffect(() => {
    if (!targetKbId && knowledgeBases[0]) {
      setTargetKbId(knowledgeBases[0].id);
    }
  }, [knowledgeBases, targetKbId]);

  useEffect(() => {
    if (activeNote) {
      setDraftNoteId(activeNote.id);
      setTitleDraft(activeNote.title);
      setContentDraft(activeNote.content);
      editor?.commands.setContent(activeNote.content, { contentType: 'markdown', emitUpdate: false });
    } else if (!activeNoteId) {
      setDraftNoteId(null);
      setTitleDraft('');
      setContentDraft('');
      editor?.commands.clearContent(false);
    }
  }, [activeNote?.id, activeNoteId, editor]);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2600);
  };

  const handleCreateNote = async () => {
    if (!canWrite || !(await confirmDiscardChanges('新建笔记'))) return;
    try {
      const created = await api.createNote({
        title: '未命名笔记',
        content: '',
      });
      await refreshNoteData();
      onSelectNote(created.id);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '新建笔记失败');
    }
  };

  const handleImportMarkdown = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file || !canWrite) return;
    if (file.size > 200_000) {
      showToast('Markdown 文件不能超过 200 KB');
      return;
    }
    try {
      const content = await file.text();
      const title = file.name.replace(/\.(markdown|md|txt)$/iu, '').trim().slice(0, 200) || '导入的 Markdown';
      const created = await api.createNote({ title, content });
      await refreshNoteData();
      onSelectNote(created.id);
      showToast(`已导入「${created.title}」`);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '导入 Markdown 失败');
    }
  };

  const handleOpenMarkdownPicker = (): void => {
    if (!canWrite) return;
    if (!isDirty) {
      markdownFileInputRef.current?.click();
      return;
    }
    void confirmDiscardChanges('导入 Markdown').then((confirmed) => {
      if (confirmed) markdownFileInputRef.current?.click();
    });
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

  const handleSave = async () => {
    if (!activeNote || !canWrite) {
      return;
    }
    setIsSaving(true);
    try {
      const savedTitle = titleDraft.trim() || '未命名笔记';
      const savedNote = await api.updateNote(activeNote.id, {
        title: savedTitle,
        content: contentDraft,
      });
      setTitleDraft(savedTitle);
      setLoadedNote(savedNote);
      await refreshNoteData();
      showToast('笔记已保存');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '保存失败');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (noteId: string) => {
    if (!canWrite) return;
    const isDirtyCurrent = noteId === activeNote?.id && isDirty;
    const confirmed = await confirmAction({
      title: '删除这篇笔记？',
      description: isDirtyCurrent
        ? '当前笔记有未保存的修改，删除后无法恢复。'
        : '删除后该笔记无法恢复。',
      confirmText: '确认删除',
      danger: true,
    });
    if (!confirmed) return;
    try {
      await api.deleteNote(noteId);
      await refreshNoteData();
      setNoteSummaries(current => current.filter(note => note.id !== noteId));
      setNoteTotal(current => Math.max(0, current - 1));
      if (selectedNoteId === noteId) {
        onSelectNote(null);
        setOpenedNoteId(null);
      }
      showToast('已删除笔记');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '删除失败');
    }
  };

  const handleSyncToKb = async () => {
    if (!activeNote || !targetKbId || !canWrite) {
      return;
    }
    setIsIngesting(true);
    try {
      const savedTitle = titleDraft.trim() || '未命名笔记';
      const savedNote = await api.updateNote(activeNote.id, {
        title: savedTitle,
        content: contentDraft,
      });
      setTitleDraft(savedTitle);
      setLoadedNote(savedNote);
      const task = await api.ingestNote(activeNote.id, targetKbId);
      await api.waitForTask(task.id);
      await onRefreshKnowledgeBases();
      await refreshNoteData();
      showToast('已同步切片并向量化到知识库');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '同步入库失败');
    } finally {
      setIsIngesting(false);
    }
  };

  const handleSelectNote = async (noteId: string | null): Promise<void> => {
    if (noteId === activeNote?.id || !(await confirmDiscardChanges('切换笔记'))) return;
    setOpenedNoteId(noteId);
    onSelectNote(noteId);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
      {/* 左侧笔记列表 */}
      <div className="flex max-h-[240px] w-full shrink-0 flex-col border-b border-line bg-sidebar/40 md:max-h-none md:w-[256px] md:border-r md:border-b-0">
          <div className="flex items-center justify-between border-b border-line px-3.5 py-3">
          <span className="text-body-sm font-medium text-ink">全部笔记</span>
          <div className="flex items-center gap-1">
            {canWrite && <>
              <input ref={markdownFileInputRef} type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" className="hidden" onChange={(event) => void handleImportMarkdown(event)} />
              <button type="button" onClick={handleOpenMarkdownPicker} aria-label="导入 Markdown" title="导入 Markdown" className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-ink"><Upload size={13} /></button>
              <button
              type="button"
              onClick={() => void handleCreateNote()}
              className="flex h-7 items-center gap-1 rounded-md border border-line-strong bg-surface px-2 text-label text-ink transition-colors hover:bg-hover"
              >
              <Plus size={13} />
              <span>新建</span>
              </button>
            </>}
          </div>
        </div>

        {noteTotal > 0 && (
          <label className="relative mx-2.5 mt-2.5 block">
            <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="search"
              value={noteSearch}
              onChange={(event) => setNoteSearch(event.target.value)}
              placeholder="搜索笔记标题和正文"
              aria-label="搜索笔记标题和正文"
              className="h-8 w-full rounded-lg border border-line bg-surface pl-8 pr-2 text-label text-ink outline-none transition-colors focus:border-line-strong"
            />
          </label>
        )}

        <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2.5">
          {isLoadingNotes ? (
            <div role="status" className="flex items-center justify-center gap-2 px-3 py-8 text-label text-muted"><Loader2 size={13} className="animate-spin" />正在读取笔记列表</div>
          ) : notesError ? (
            <div role="alert" className="px-3 py-8 text-center text-label leading-5 text-red-700"><p>{notesError}</p><button type="button" onClick={() => setNotePageRefresh(value => value + 1)} className="mt-2 rounded-md px-2 py-1 font-medium hover:bg-red-500/10">重试</button></div>
          ) : noteTotal === 0 && !noteSearch.trim() ? (
            <div className="px-3 py-8 text-center text-label text-muted">
              暂无笔记，可新建或在对话中一键「存为笔记」
            </div>
          ) : noteSummaries.length === 0 ? (
            <div className="px-3 py-8 text-center text-label text-muted">
              <p>没有找到匹配的笔记</p>
              <button type="button" onClick={() => setNoteSearch('')} className="mt-2 rounded-md px-2 py-1 text-secondary transition-colors hover:bg-hover hover:text-ink">清除搜索</button>
            </div>
          ) : (
            noteSummaries.map((note) => {
              const isSelected = activeNote?.id === note.id;
              return (
                <div
                  key={note.id}
                  className={cn(
                    'group flex items-start justify-between rounded-xl px-3 py-2.5 transition-colors',
                    isSelected
                      ? 'bg-active text-ink'
                      : 'text-secondary hover:bg-hover hover:text-ink',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => void handleSelectNote(note.id)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-center gap-1.5">
                      <FileText size={13.5} className="shrink-0 text-muted" />
                      <span className="truncate text-body-sm font-medium">
                        {note.title || '未命名笔记'}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-label text-muted">
                      {note.contentPreview || '空白笔记'}
                    </p>
                  </button>
                  {canWrite && <button
                    type="button"
                    onClick={() => void handleDelete(note.id)}
                    title="删除笔记"
                    className="ml-1 mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted opacity-0 hover:text-ink group-hover:opacity-100"
                  >
                    <Trash2 size={12.5} />
                  </button>}
                </div>
              );
            })
          )}
        </div>
        {noteTotal > 0 && (
          <nav aria-label="笔记分页" className="flex items-center justify-between border-t border-line px-3 py-2">
            <span className="text-micro tabular-nums text-muted">{noteTotal} 篇 · {notePage + 1}/{notePageCount}</span>
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => setNotePage(page => Math.max(0, page - 1))} disabled={notePage === 0} aria-label="上一页笔记" className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-35"><ChevronLeft size={14} /></button>
              <button type="button" onClick={() => setNotePage(page => Math.min(notePageCount - 1, page + 1))} disabled={notePage >= notePageCount - 1} aria-label="下一页笔记" className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-35"><ChevronRight size={14} /></button>
            </div>
          </nav>
        )}
      </div>

      {/* 右侧极简编辑器 */}
      {activeNote ? (
        <div className="flex min-w-0 flex-1 flex-col bg-canvas">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-6 py-2.5">
            <div className="flex items-center gap-2">
              {isDirty && canWrite && <span className="text-label text-amber-700 dark:text-amber-300">有未保存的修改</span>}
              {toast && (
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-subtle px-2.5 py-1 text-label text-ink">
                  <Check size={13} className="text-status" />
                  {toast}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="small"
                disabled={!activeNote}
                onClick={handleExportMarkdown}
                icon={<Download size={13.5} />}
              >
                导出 Markdown
              </Button>
              {canWrite && knowledgeBases.length > 0 && (
                <>
                  <div className="w-44">
                    <Select
                      size="small"
                      value={targetKbId}
                      onChange={(value) => setTargetKbId(String(value ?? ''))}
                      options={knowledgeBases.map((kb) => ({
                        label: `同步至：${kb.name}`,
                        value: kb.id,
                      }))}
                    />
                  </div>

                  <Button
                    variant="outline"
                    size="small"
                    loading={isIngesting}
                    disabled={!contentDraft.trim()}
                    onClick={() => void handleSyncToKb()}
                    icon={<BookUp size={13.5} />}
                  >
                    入库检索
                  </Button>
                </>
              )}

              {canWrite && <button
                type="button"
                disabled={isSaving}
                onClick={() => void handleSave()}
                className="flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-body-sm font-medium text-accent-fg disabled:opacity-50"
              >
                {isSaving && <Loader2 size={13} className="animate-spin" />}
                <span>保存</span>
              </button>}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-8 py-7">
            <div className="mx-auto flex h-full max-w-[740px] flex-col">
              <input
                value={titleDraft}
                onChange={(event) => setTitleDraft(event.target.value)}
                placeholder="输入笔记标题..."
                readOnly={!canWrite}
                className="w-full bg-transparent text-display-sm font-semibold tracking-[-0.02em] text-ink outline-none placeholder:text-muted"
              />
              <div className="note-editor mt-5 min-h-[420px] flex-1 rounded-xl border border-line bg-surface px-4 py-3 text-body leading-7 text-ink/90">
                {canWrite && <NoteFormattingToolbar editor={editor} />}
                <div className="my-2 h-px bg-line" />
                <EditorContent editor={editor} />
                {!contentDraft.trim() && <p className="pointer-events-none mt-3 text-body-sm text-muted">{canWrite ? '开始记录想法，或整理 Markdown 知识笔记…' : '这篇笔记暂无正文'}</p>}
              </div>
            </div>
          </div>
        </div>
      ) : isLoadingActiveNote ? (
        <div role="status" className="flex flex-1 items-center justify-center gap-2 bg-canvas text-body-sm text-muted"><Loader2 size={15} className="animate-spin" />正在读取笔记正文</div>
      ) : activeNoteError ? (
        <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-2 bg-canvas px-6 text-center"><p className="text-body-sm text-red-700">{activeNoteError}</p><button type="button" onClick={() => { setLoadedNote(null); setNotePageRefresh(value => value + 1); }} className="rounded-md px-3 py-1.5 text-label text-secondary hover:bg-hover">重新读取</button></div>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-canvas">
          <p className="text-body text-muted">还没有选中的笔记</p>
          {canWrite && <button
            type="button"
            onClick={() => void handleCreateNote()}
            className="flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-body-sm font-medium text-accent-fg"
          >
            <Plus size={14} />
            <span>新建第一篇笔记</span>
          </button>}
        </div>
      )}
    </div>
  );
}
