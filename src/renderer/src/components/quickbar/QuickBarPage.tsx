import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Check,
  ClipboardPaste,
  Copy,
  FilePlus2,
  Loader2,
  Pin,
  RotateCcw,
  Square,
  X,
} from 'lucide-react';
import type { CitationItem, KnowledgeBase, SpaceRecord } from '../../types/workspace';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import { MarkdownRenderer } from '../ui/MarkdownRenderer';

type QuickBarMode = 'ask' | 'capture';

function formatCaptureTitle(content: string): string {
  const firstLine = content
    .split(/\r?\n/u)
    .map((line) => line.replace(/^#+\s*/u, '').trim())
    .find(Boolean);
  if (firstLine && firstLine.length >= 2) {
    return firstLine.slice(0, 42);
  }
  const now = new Date();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const min = String(now.getMinutes()).padStart(2, '0');
  return `快速收集 · ${mm}-${dd} ${hh}:${min}`;
}

export function QuickBarPage() {
  const [mode, setMode] = useState<QuickBarMode>('ask');
  const [pinned, setPinned] = useState(false);
  const [knowledgeBases, setKnowledgeBases] = useState<KnowledgeBase[]>([]);
  const [spaces, setSpaces] = useState<SpaceRecord[]>([]);
  const [selectedKbScope, setSelectedKbScope] = useState<string>('all'); // 'none' | 'all' | 'space:<id>' | kbId

  // 速问状态
  const [query, setQuery] = useState('');
  const [answer, setAnswer] = useState('');
  const [citations, setCitations] = useState<CitationItem[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const [copiedAnswer, setCopiedAnswer] = useState(false);

  // 收集状态
  const [captureTitle, setCaptureTitle] = useState('');
  const [captureContent, setCaptureContent] = useState('');
  const [captureAlsoIngestKbId, setCaptureAlsoIngestKbId] = useState<string>('');
  const [savingCapture, setSavingCapture] = useState(false);
  const [savedNoteId, setSavedNoteId] = useState<string | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const askInputRef = useRef<HTMLTextAreaElement | null>(null);
  const captureInputRef = useRef<HTMLTextAreaElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const isElectronQuickBar = Boolean(window.knowriaDesktop?.hideQuickBar);
  const isMac = window.knowriaDesktop?.platform === 'darwin' || /Mac/iu.test(navigator.platform);
  const cmdSymbol = isMac ? '⌘' : 'Ctrl+';

  // 透明窗口背景适配，避免 Electron transparent BrowserWindow 出现白底边角
  useEffect(() => {
    if (!isElectronQuickBar) return;
    const prevHtmlBg = document.documentElement.style.background;
    const prevBodyBg = document.body.style.background;
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    return () => {
      document.documentElement.style.background = prevHtmlBg;
      document.body.style.background = prevBodyBg;
    };
  }, [isElectronQuickBar]);

  // 同步浅/深主题
  useEffect(() => {
    const syncTheme = () => {
      const saved = window.localStorage.getItem('knowria-theme');
      const isDark = saved === 'dark' || (saved === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
      document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
      document.documentElement.setAttribute('theme-mode', isDark ? 'dark' : 'light');
    };
    syncTheme();
    window.addEventListener('storage', syncTheme);
    return () => window.removeEventListener('storage', syncTheme);
  }, []);

  const refreshKnowledgeBases = useCallback(() => {
    api.listKnowledgeBases()
      .then((list) => {
        setKnowledgeBases(list);
      })
      .catch(() => undefined);
    api.listSpaces({ silent: true })
      .then((list) => {
        setSpaces(list);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    refreshKnowledgeBases();
  }, [refreshKnowledgeBases]);

  // 窗口每次被全局快捷键呼出时聚焦输入框并刷新知识库列表
  useEffect(() => {
    const focusCurrentInput = () => {
      refreshKnowledgeBases();
      window.setTimeout(() => {
        if (mode === 'ask') askInputRef.current?.focus();
        else captureInputRef.current?.focus();
      }, 20);
    };
    focusCurrentInput();
    const unsub = window.knowriaDesktop?.onQuickBarFocus?.(focusCurrentInput);
    return () => {
      unsub?.();
    };
  }, [mode, refreshKnowledgeBases]);

  // 动态调整桌面浮窗高度，避免大片留白
  useEffect(() => {
    if (!isElectronQuickBar || !containerRef.current) return;
    const element = containerRef.current;
    const updateSize = () => {
      const rect = element.getBoundingClientRect();
      if (rect.height > 0) {
        void window.knowriaDesktop?.resizeQuickBar?.(Math.ceil(rect.height) + 16);
      }
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(element);
    return () => observer.disconnect();
  }, [isElectronQuickBar]);

  const hideWindow = useCallback(() => {
    if (window.knowriaDesktop?.hideQuickBar) {
      void window.knowriaDesktop.hideQuickBar();
    }
  }, []);

  const togglePin = useCallback(() => {
    setPinned((prev) => {
      const next = !prev;
      void window.knowriaDesktop?.setQuickBarPinned?.(next);
      return next;
    });
  }, []);

  const handleOpenInMain = useCallback(
    (target: { section: 'chat' | 'notes'; threadId?: string; noteId?: string }) => {
      if (window.knowriaDesktop?.openMainTarget) {
        void window.knowriaDesktop.openMainTarget(target);
      } else {
        window.location.href = '/';
      }
    },
    [],
  );

  const selectedSpace = useMemo(() => {
    if (!selectedKbScope.startsWith('space:')) return undefined;
    const spaceId = selectedKbScope.slice('space:'.length);
    return spaces.find((s) => s.id === spaceId);
  }, [selectedKbScope, spaces]);

  const resolvedKbIds = useMemo(() => {
    if (selectedSpace) return selectedSpace.knowledgeBaseIds;
    if (selectedKbScope === 'none') return [];
    if (selectedKbScope === 'all') return knowledgeBases.slice(0, 5).map((kb) => kb.id);
    return knowledgeBases.some((kb) => kb.id === selectedKbScope) ? [selectedKbScope] : [];
  }, [selectedSpace, selectedKbScope, knowledgeBases]);

  const handleStopAsk = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    if (activeThreadId) {
      void api.stopThreadChatStream(activeThreadId).catch(() => undefined);
    }
    setStreaming(false);
  }, [activeThreadId]);

  const handleSubmitAsk = useCallback(async () => {
    const clean = query.trim();
    if (!clean || streaming) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setStreaming(true);
    setAskError(null);
    setAnswer('');
    setCitations([]);
    setCopiedAnswer(false);

    try {
      await api.streamChat(
        {
          ...(activeThreadId ? { threadId: activeThreadId } : {}),
          message: clean,
          ...(selectedSpace ? { spaceId: selectedSpace.id } : {}),
          ...(resolvedKbIds.length > 0 ? { knowledgeBaseIds: resolvedKbIds, knowledgeBaseId: resolvedKbIds[0] } : {}),
          enableThinking: false,
          taskMode: selectedSpace?.defaultTaskMode ?? 'answer',
        },
        (event) => {
          if (event.type === 'meta') {
            setActiveThreadId(event.threadId);
          } else if (event.type === 'delta') {
            setAnswer((prev) => prev + event.delta);
          } else if (event.type === 'citations') {
            setCitations(event.citations);
          } else if (event.type === 'error') {
            setAskError(event.message);
          } else if (event.type === 'done') {
            setActiveThreadId(event.thread.id);
            if (event.message.content) setAnswer(event.message.content);
            if (event.message.citations) setCitations(event.message.citations);
          }
        },
        controller.signal,
      );
    } catch (error) {
      if (!controller.signal.aborted) {
        setAskError(error instanceof Error ? error.message : '提问失败，请检查模型服务配置');
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setStreaming(false);
    }
  }, [query, streaming, activeThreadId, resolvedKbIds]);

  const handleResetAsk = useCallback(() => {
    handleStopAsk();
    setQuery('');
    setAnswer('');
    setCitations([]);
    setActiveThreadId(null);
    setAskError(null);
    setCopiedAnswer(false);
    askInputRef.current?.focus();
  }, [handleStopAsk]);

  const handleCopyAnswer = useCallback(async () => {
    if (!answer.trim()) return;
    try {
      await navigator.clipboard.writeText(answer);
      setCopiedAnswer(true);
      window.setTimeout(() => setCopiedAnswer(false), 1600);
    } catch {
      // ignore
    }
  }, [answer]);

  const handlePasteClipboard = useCallback(async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) return;
      setCaptureContent((prev) => (prev.trim() ? `${prev}\n${text}` : text));
      setSavedNoteId(null);
      setCaptureError(null);
      captureInputRef.current?.focus();
    } catch {
      setCaptureError('无法读取剪贴板，请直接按粘贴快捷键');
    }
  }, []);

  const handleSaveCapture = useCallback(async () => {
    const content = captureContent.trim();
    if (!content || savingCapture) return;
    setSavingCapture(true);
    setCaptureError(null);
    try {
      const title = captureTitle.trim() || formatCaptureTitle(content);
      const note = await api.createNote({ title, content });
      if (captureAlsoIngestKbId) {
        await api.ingestNote(note.id, captureAlsoIngestKbId).catch(() => undefined);
      }
      setSavedNoteId(note.id);
      setCaptureTitle('');
      setCaptureContent('');
    } catch (error) {
      setCaptureError(error instanceof Error ? error.message : '保存失败');
    } finally {
      setSavingCapture(false);
    }
  }, [captureContent, captureTitle, captureAlsoIngestKbId, savingCapture]);

  // 全局键盘操作：Esc 隐藏；⌘↵ 在速问结果页跳主窗口 / 在收集页保存
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        hideWindow();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        if (mode === 'capture') {
          event.preventDefault();
          void handleSaveCapture();
        } else if (mode === 'ask' && activeThreadId && !streaming) {
          event.preventDefault();
          handleOpenInMain({ section: 'chat', threadId: activeThreadId });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hideWindow, mode, handleSaveCapture, activeThreadId, streaming, handleOpenInMain]);

  return (
    <div className={cn('w-full select-none', isElectronQuickBar ? 'p-2' : 'mx-auto max-w-[680px] p-6')}>
      <div
        ref={containerRef}
        className="flex flex-col overflow-hidden rounded-2xl border border-line-strong/80 bg-canvas text-ink shadow-[0_20px_56px_rgba(15,23,42,0.16)]"
      >
        {/* 顶栏：模式切换 + 知识库范围 + 固定/关闭 */}
        <div className="drag-region flex h-11 shrink-0 items-center justify-between gap-2 border-b border-line/70 px-3.5">
          <div className="no-drag flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setMode('ask');
                window.setTimeout(() => askInputRef.current?.focus(), 20);
              }}
              className={cn(
                'inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-label font-medium transition-colors',
                mode === 'ask'
                  ? 'bg-brand-soft text-brand-fg'
                  : 'text-secondary hover:bg-hover hover:text-ink',
              )}
            >
              <span>速问</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('capture');
                window.setTimeout(() => captureInputRef.current?.focus(), 20);
              }}
              className={cn(
                'inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-label font-medium transition-colors',
                mode === 'capture'
                  ? 'bg-brand-soft text-brand-fg'
                  : 'text-secondary hover:bg-hover hover:text-ink',
              )}
            >
              <span>收集</span>
            </button>
          </div>

          <div className="no-drag flex items-center gap-1.5">
            {mode === 'ask' && (
              <div className="flex items-center gap-1 text-caption text-secondary">
                <BookOpen size={12.5} className="text-muted" />
                <select
                  aria-label="选择知识库范围"
                  value={selectedKbScope}
                  onChange={(event) => setSelectedKbScope(event.target.value)}
                  className="h-7 max-w-[170px] rounded-md border border-line bg-surface px-2 text-caption text-ink outline-none focus:border-brand"
                >
                  <option value="all">全部知识库 ({knowledgeBases.length})</option>
                  <option value="none">不挂载知识库</option>
                  {spaces.length > 0 && (
                    <optgroup label="场景空间">
                      {spaces.map((space) => (
                        <option key={space.id} value={`space:${space.id}`}>
                          空间：{space.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {knowledgeBases.length > 0 && (
                    <optgroup label="知识库">
                      {knowledgeBases.map((kb) => (
                        <option key={kb.id} value={kb.id}>
                          {kb.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>
            )}

            {isElectronQuickBar && (
              <>
                <button
                  type="button"
                  onClick={togglePin}
                  title={pinned ? '取消置顶（失焦自动隐藏）' : '固定窗口（失焦不隐藏）'}
                  aria-label={pinned ? '取消固定' : '固定窗口'}
                  className={cn(
                    'flex h-7 w-7 items-center justify-center rounded-md transition-colors',
                    pinned
                      ? 'bg-brand-soft text-brand-fg'
                      : 'text-muted hover:bg-hover hover:text-ink',
                  )}
                >
                  <Pin size={13} />
                </button>
                <button
                  type="button"
                  onClick={hideWindow}
                  title="隐藏 (Esc)"
                  aria-label="隐藏"
                  className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-ink"
                >
                  <X size={14} />
                </button>
              </>
            )}
          </div>
        </div>

        {/* 模式 1：速问 */}
        {mode === 'ask' ? (
          <div className="flex flex-col">
            <div className="flex items-end gap-2 px-3.5 py-3">
              <textarea
                ref={askInputRef}
                rows={1}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    void handleSubmitAsk();
                  } else if (event.key === 'Tab' && !query.trim() && !answer) {
                    event.preventDefault();
                    setMode('capture');
                  }
                }}
                placeholder="问你的知识库、个人记忆，或直接提问…"
                className="max-h-28 min-h-[36px] min-w-0 flex-1 resize-none bg-transparent py-1.5 text-body text-ink placeholder:text-muted outline-none"
              />

              {streaming ? (
                <button
                  type="button"
                  onClick={handleStopAsk}
                  aria-label="停止回答"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-subtle text-ink transition-colors hover:bg-hover"
                >
                  <Square size={12} fill="currentColor" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!query.trim()}
                  onClick={() => void handleSubmitAsk()}
                  aria-label="发送"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <ArrowUp size={15} strokeWidth={2.1} />
                </button>
              )}
            </div>

            {(answer || streaming || askError) && (
              <div className="max-h-[320px] overflow-y-auto border-t border-line/70 bg-surface/50 px-4 py-3 select-text">
                {askError ? (
                  <p className="text-body-sm text-danger">{askError}</p>
                ) : (
                  <div className="text-body-sm leading-relaxed text-ink">
                    {answer ? (
                      <MarkdownRenderer content={answer} citations={citations} isStreaming={streaming} />
                    ) : (
                      <span className="inline-flex items-center gap-2 text-muted">
                        <Loader2 size={13.5} className="animate-spin" />
                        正在查找并整理回答…
                      </span>
                    )}
                  </div>
                )}

                {citations.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5 border-t border-line/60 pt-2.5">
                    {citations.slice(0, 6).map((citation) => (
                      <span
                        key={`${citation.chunkId}-${citation.index}`}
                        className="inline-flex max-w-[200px] items-center gap-1 rounded-md border border-line bg-canvas px-2 py-0.5 text-caption text-secondary"
                        title={citation.documentTitle}
                      >
                        <span className="font-medium text-brand-fg">[{citation.index}]</span>
                        <span className="truncate">{citation.documentTitle}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="flex h-9 items-center justify-between gap-2 border-t border-line/60 bg-surface/40 px-3.5 text-caption text-muted">
              <div className="flex items-center gap-3">
                <span>Enter 提问</span>
                <span>Esc 隐藏</span>
              </div>
              <div className="flex items-center gap-1.5">
                {answer && (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleCopyAnswer()}
                      className="inline-flex h-6 items-center gap-1 rounded px-2 text-secondary transition-colors hover:bg-hover hover:text-ink"
                    >
                      {copiedAnswer ? <Check size={12} className="text-success" /> : <Copy size={12} />}
                      <span>{copiedAnswer ? '已复制' : '复制'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleResetAsk}
                      className="inline-flex h-6 items-center gap-1 rounded px-2 text-secondary transition-colors hover:bg-hover hover:text-ink"
                    >
                      <RotateCcw size={11.5} />
                      <span>新提问</span>
                    </button>
                  </>
                )}
                {activeThreadId && !streaming && (
                  <button
                    type="button"
                    onClick={() => handleOpenInMain({ section: 'chat', threadId: activeThreadId })}
                    className="inline-flex h-6 items-center gap-1 rounded bg-brand-soft px-2 font-medium text-brand-fg transition-opacity hover:opacity-90"
                  >
                    <span>在主窗口继续</span>
                    <span className="opacity-75">{cmdSymbol}↵</span>
                    <ArrowUpRight size={12} />
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : (
          /* 模式 2：快速收集到笔记 */
          <div className="flex flex-col">
            <div className="space-y-2 px-3.5 py-3">
              <input
                type="text"
                value={captureTitle}
                onChange={(event) => {
                  setCaptureTitle(event.target.value);
                  setSavedNoteId(null);
                }}
                placeholder="标题（留空将自动取首行）"
                className="w-full bg-transparent text-body font-medium text-ink placeholder:text-muted/80 outline-none"
              />
              <textarea
                ref={captureInputRef}
                rows={4}
                value={captureContent}
                onChange={(event) => {
                  setCaptureContent(event.target.value);
                  setSavedNoteId(null);
                  setCaptureError(null);
                }}
                placeholder="记录一段想法、摘录或链接，保存后自动进入工作区笔记…"
                className="w-full resize-none bg-transparent text-body-sm leading-relaxed text-ink placeholder:text-muted outline-none"
              />
              {captureError && <p className="text-caption text-danger">{captureError}</p>}
              {savedNoteId && (
                <div className="flex items-center justify-between rounded-lg bg-subtle px-3 py-1.5 text-caption text-ink">
                  <span className="inline-flex items-center gap-1.5">
                    <Check size={12.5} className="text-success" />
                    已保存到笔记
                  </span>
                  <button
                    type="button"
                    onClick={() => handleOpenInMain({ section: 'notes', noteId: savedNoteId })}
                    className="inline-flex items-center gap-1 font-medium text-brand-fg hover:underline"
                  >
                    <span>在主窗口打开</span>
                    <ArrowUpRight size={12} />
                  </button>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/60 bg-surface/40 px-3.5 py-2 text-caption text-muted">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handlePasteClipboard()}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-canvas px-2 text-secondary transition-colors hover:bg-hover hover:text-ink"
                >
                  <ClipboardPaste size={12} />
                  <span>粘贴剪贴板</span>
                </button>
                {knowledgeBases.length > 0 && (
                  <select
                    aria-label="同步入库到知识库"
                    value={captureAlsoIngestKbId}
                    onChange={(event) => setCaptureAlsoIngestKbId(event.target.value)}
                    className="h-7 max-w-[170px] rounded-md border border-line bg-canvas px-2 text-caption text-secondary outline-none focus:border-brand"
                  >
                    <option value="">仅存为笔记</option>
                    {knowledgeBases.map((kb) => (
                      <option key={kb.id} value={kb.id}>
                        同时入库：{kb.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <button
                type="button"
                disabled={!captureContent.trim() || savingCapture}
                onClick={() => void handleSaveCapture()}
                className="inline-flex h-7 items-center gap-1.5 rounded-md bg-brand px-3 font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {savingCapture ? <Loader2 size={12} className="animate-spin" /> : <FilePlus2 size={12} />}
                <span>保存</span>
                <span className="opacity-80">{cmdSymbol}↵</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
