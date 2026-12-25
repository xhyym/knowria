import { AnimatePresence, motion } from 'framer-motion';
import {
  BookOpen,
  FileText,
  ListTodo,
  MessageSquare,
  Moon,
  Palette,
  Plus,
  Search,
  Settings,
  Sun,
  UsersRound,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { MODAL_BACKDROP_VARIANTS, MODAL_PANEL_VARIANTS } from '../../lib/motion';
import type {
  ActiveSection,
  ChatThreadSummary,
  KnowledgeBase,
  NoteSummary,
  ThemeMode,
} from '../../types/workspace';

interface CommandPaletteProps {
  isOpen: boolean;
  canWrite: boolean;
  theme: ThemeMode;
  threads: ChatThreadSummary[];
  knowledgeBases: KnowledgeBase[];
  onClose: () => void;
  onNewChat: () => void;
  onSelectSection: (section: ActiveSection) => void;
  onOpenAppearanceSettings?: () => void;
  onOpenSettings?: (section: 'models' | 'tasks' | 'workspace') => void;
  onSelectThread: (threadId: string) => void;
  onSelectKnowledgeBase: (kbId: string) => void;
  onSelectNote: (noteId: string) => void;
  onToggleTheme: () => void;
}

interface PaletteItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: typeof Search;
  onRun: () => void;
}

export function CommandPalette({
  isOpen,
  canWrite,
  theme,
  threads,
  knowledgeBases,
  onClose,
  onNewChat,
  onSelectSection,
  onOpenAppearanceSettings,
  onOpenSettings,
  onSelectThread,
  onSelectKnowledgeBase,
  onSelectNote,
  onToggleTheme,
}: CommandPaletteProps) {
  const shortcutModifier = /Mac|iPhone|iPad/iu.test(navigator.platform) ? '⌘' : 'Ctrl+';
  const [query, setQuery] = useState('');
  const [noteResults, setNoteResults] = useState<NoteSummary[]>([]);
  const [threadResults, setThreadResults] = useState<ChatThreadSummary[]>([]);
  const [isSearchingThreads, setIsSearchingThreads] = useState(false);
  const [threadSearchError, setThreadSearchError] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const itemElementsRef = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!isOpen) {
      setQuery('');
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) {
      setNoteResults([]);
      setThreadResults([]);
      setThreadSearchError(null);
      setIsSearchingThreads(false);
      return undefined;
    }
    const normalizedQuery = query.trim();
    if (!normalizedQuery || '最近对话'.includes(normalizedQuery)) {
      setNoteResults([]);
      setThreadResults([]);
      setThreadSearchError(null);
      setIsSearchingThreads(false);
      return undefined;
    }
    let cancelled = false;
    const controller = new AbortController();
    setIsSearchingThreads(true);
    setNoteResults([]);
    setThreadResults([]);
    setThreadSearchError(null);
    const timer = window.setTimeout(() => {
      void api.listNotePage({ limit: 6, query: normalizedQuery }).then(page => {
        if (!cancelled) setNoteResults(page.items);
      }).catch(() => {
        if (!cancelled) setNoteResults([]);
      });
      void api.listThreadPage({ limit: 8, query: normalizedQuery, signal: controller.signal }).then(page => {
        if (!cancelled) setThreadResults(page.items);
      }).catch(error => {
        if (!cancelled && !controller.signal.aborted) {
          setThreadResults([]);
          setThreadSearchError(error instanceof Error ? error.message : '搜索对话失败，请稍后重试');
        }
      }).finally(() => {
        if (!cancelled) setIsSearchingThreads(false);
      });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [isOpen, query]);

  const items = useMemo<PaletteItem[]>(() => {
    const actions: PaletteItem[] = [
      {
        id: 'action-new-chat',
        group: '快捷操作',
        label: '新建对话',
        hint: `${shortcutModifier}N`,
        icon: Plus,
        onRun: () => {
          onNewChat();
          onClose();
        },
      },
      {
        id: 'action-kb',
        group: '快捷操作',
        label: '打开知识库管理',
        icon: BookOpen,
        onRun: () => {
          onSelectSection('knowledge');
          onClose();
        },
      },
      {
        id: 'action-notes',
        group: '快捷操作',
        label: '打开笔记',
        icon: FileText,
        onRun: () => {
          onSelectSection('notes');
          onClose();
        },
      },
      {
        id: 'action-tasks',
        group: '快捷操作',
        label: '打开后台任务',
        icon: ListTodo,
        onRun: () => {
          onOpenSettings?.('tasks');
          onClose();
        },
      },
      {
        id: 'action-workspaces',
        group: '快捷操作',
        label: '团队与空间管理',
        icon: UsersRound,
        onRun: () => {
          onOpenSettings?.('workspace');
          onClose();
        },
      },
      {
        id: 'action-settings',
        group: '快捷操作',
        label: '模型与 API 设置',
        icon: Settings,
        onRun: () => {
          onOpenSettings?.('models');
          onClose();
        },
      },
      {
        id: 'action-appearance',
        group: '快捷操作',
        label: '外观与主题设置',
        icon: Palette,
        onRun: () => {
          onOpenAppearanceSettings?.();
          onClose();
        },
      },
      {
        id: 'action-theme',
        group: '快捷操作',
        label: theme === 'dark' ? '切换浅色外观' : '切换深色外观',
        icon: theme === 'dark' ? Sun : Moon,
        onRun: () => {
          onToggleTheme();
          onClose();
        },
      },
    ];

    const trimmed = query.trim().toLowerCase();
    const kbItems: PaletteItem[] = knowledgeBases
      .filter(kb => !trimmed || kb.name.toLowerCase().includes(trimmed) || '知识库'.includes(trimmed))
      .slice(0, 8)
      .map((kb) => ({
      id: `kb-${kb.id}`,
      group: '知识库',
      label: kb.name,
      hint: `${kb.documentCount} 篇`,
      icon: BookOpen,
      onRun: () => {
        onSelectKnowledgeBase(kb.id);
        onClose();
      },
    }));

    const noteItems: PaletteItem[] = noteResults
      .map((note) => ({
      id: `note-${note.id}`,
      group: '笔记',
      label: note.title || '未命名笔记',
      icon: FileText,
      onRun: () => {
        onSelectNote(note.id);
        onClose();
      },
    }));

    const isRecentThreadGroupQuery = '最近对话'.includes(trimmed);
    const visibleThreads = trimmed && !isRecentThreadGroupQuery ? threadResults : threads.slice(0, 8);
    const threadItems: PaletteItem[] = visibleThreads
      .map((thread) => ({
      id: `thread-${thread.id}`,
      group: '最近对话',
      label: thread.title,
      icon: MessageSquare,
      onRun: () => {
        onSelectThread(thread.id);
        onClose();
      },
    }));

    const visibleActions = canWrite ? actions : actions.filter((item) => item.id !== 'action-new-chat');
    const all = [...visibleActions, ...kbItems, ...noteItems, ...threadItems];
    if (!trimmed) {
      return all;
    }
    return all.filter(
      (item) =>
        item.label.toLowerCase().includes(trimmed) ||
        item.group.toLowerCase().includes(trimmed),
    );
  }, [
    knowledgeBases,
    canWrite,
    noteResults,
    onClose,
    onNewChat,
    onSelectKnowledgeBase,
    onSelectNote,
    onSelectSection,
    onSelectThread,
    onToggleTheme,
    query,
    onOpenAppearanceSettings,
    onOpenSettings,
    shortcutModifier,
    theme,
    threads,
    threadResults,
  ]);
  const activeIndex = items.length > 0 ? Math.min(selectedIndex, items.length - 1) : 0;

  useEffect(() => {
    setSelectedIndex(0);
  }, [isOpen, query, items.length]);

  useEffect(() => {
    itemElementsRef.current[selectedIndex]?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex, items.length]);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="command-palette-backdrop"
          variants={MODAL_BACKDROP_VARIANTS}
          initial="hidden"
          animate="visible"
          exit="exit"
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/35 px-4 pt-[13vh] backdrop-blur-[4px]"
          onMouseDown={onClose}
        >
          <motion.div
            variants={MODAL_PANEL_VARIANTS}
            className="popover-shadow w-full max-w-[560px] overflow-hidden rounded-2xl border border-line-strong bg-elevated"
            onMouseDown={(event) => event.stopPropagation()}
          >
        <div className="flex items-center gap-2.5 border-b border-line px-4 py-3">
          <Search size={16} className="shrink-0 text-muted" />
          <input
            autoFocus
            role="combobox"
            aria-autocomplete="list"
            aria-expanded="true"
            aria-controls="command-palette-results"
            aria-activedescendant={items.length > 0 ? `command-palette-option-${activeIndex}` : undefined}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setSelectedIndex(index => Math.min(Math.max(0, items.length - 1), index + 1));
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                setSelectedIndex(index => Math.max(0, index - 1));
              } else if (event.key === 'Enter') {
                event.preventDefault();
                items[activeIndex]?.onRun();
              }
            }}
            placeholder="搜索知识库、对话、笔记或快捷操作..."
            className="w-full bg-transparent text-body text-ink outline-none placeholder:text-muted"
          />
          <kbd className="rounded border border-line px-1.5 py-0.5 text-caption text-muted">
            ESC
          </kbd>
        </div>

        <div id="command-palette-results" role="listbox" aria-label="快速跳转结果" className="max-h-[360px] overflow-y-auto p-2">
          {threadSearchError && <p role="status" className="px-2 py-1.5 text-label text-amber-700 dark:text-amber-300">{threadSearchError}</p>}
          {items.length === 0 ? (
            <div className="py-10 text-center text-body-sm text-muted">
              {isSearchingThreads ? '正在搜索…' : threadSearchError ? '暂时无法搜索对话' : '没有匹配的项目'}
            </div>
          ) : (
            items.map((item, index) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  ref={(element) => { itemElementsRef.current[index] = element; }}
                  id={`command-palette-option-${index}`}
                  role="option"
                  aria-selected={activeIndex === index}
                  onMouseEnter={() => setSelectedIndex(index)}
                  onClick={item.onRun}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-body transition-colors ${activeIndex === index ? 'bg-hover text-ink' : 'text-secondary hover:bg-hover hover:text-ink'}`}
                >
                  <Icon size={15} strokeWidth={1.8} className="shrink-0 text-muted" />
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  <span className="shrink-0 text-caption text-muted">
                    {item.hint || item.group}
                  </span>
                </button>
              );
            })
          )}
        </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
