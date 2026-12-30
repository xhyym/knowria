import { createContext, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { LazyPreviewBoundary, lazyWithRetry } from './LazyPreviewBoundary';
import { Download, ExternalLink, Grid2X2, Loader2, Maximize2, Minimize2, Plus, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import type { ChatMessageArtifact } from '../../../../shared/contracts';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import { notifyError, notifySuccess } from '../../lib/notify';
import { openExternalUrl } from '../../lib/open-external';
import { FileTypeIcon } from '../icons/FileTypeIcon';
import { MarkdownRenderer } from '../ui/MarkdownRenderer';
import { readNativeOfficeEnabled } from '../../lib/preview-prefs';

// 预览引擎按需分包：首屏不加载 Office/PDF 引擎，只在真正打开对应格式时下载
const PptxWebPreview = lazyWithRetry('PptxWebPreview', () => import('./PptxWebPreview').then(m => ({ default: m.PptxWebPreview })));
const DocxWebPreview = lazyWithRetry('DocxWebPreview', () => import('./DocxWebPreview').then(m => ({ default: m.DocxWebPreview })));
const PdfWebPreview = lazyWithRetry('PdfWebPreview', () => import('./PdfWebPreview').then(m => ({ default: m.PdfWebPreview })));
const ExcelWebPreview = lazyWithRetry('ExcelWebPreview', () => import('./ExcelWebPreview').then(m => ({ default: m.ExcelWebPreview })));
const NativeEnhancedView = lazyWithRetry('NativeEnhancedView', () => import('./NativeEnhancedView').then(m => ({ default: m.NativeEnhancedView })));

function EngineFallback() {
  return (
    <div className="flex h-full items-center justify-center bg-[#f7f7f8]">
      <Loader2 size={20} className="animate-spin text-brand-fg" />
    </div>
  );
}

export interface PreviewTabItem {
  key: string;
  title: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'plugin-file' | 'kb-document' | 'text';
  pluginFileId?: string;
  documentId?: string;
  text?: string;
  savedDocumentId?: string;
  kbTab?: 'original' | 'parsed' | 'chunks';
  highlightChunkIndex?: number;
  canWrite?: boolean;
}

export type OpenPreviewInput =
  | { type: 'plugin-file'; artifact: ChatMessageArtifact }
  | { type: 'kb-document'; documentId: string; title: string; mimeType?: string; sizeBytes?: number; kbTab?: 'original' | 'parsed' | 'chunks'; highlightChunkIndex?: number; canWrite?: boolean }
  | { type: 'text'; id: string; title: string; text: string; mimeType?: string };

interface GlobalPreviewContextValue {
  isPanelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  togglePanel: () => void;
  tabs: PreviewTabItem[];
  activeTabKey: string | null;
  openPreview: (input: OpenPreviewInput) => void;
  closeTab: (key: string) => void;
  setActiveTabKey: (key: string) => void;
  closePanel: () => void;
  _surfaceProps: Omit<Parameters<typeof GlobalPreviewSurface>[0], 'onOpenPreview'>;
}

const GlobalPreviewContext = createContext<GlobalPreviewContextValue | null>(null);

export function useGlobalPreview(): GlobalPreviewContextValue {
  const ctx = useContext(GlobalPreviewContext);
  if (!ctx) throw new Error('useGlobalPreview 必须在 GlobalPreviewProvider 内使用');
  return ctx;
}

const WIDTH_STORAGE_KEY = 'knowria-global-preview-w';

export function GlobalPreviewProvider({ children }: { children: ReactNode }) {
  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const [tabs, setTabs] = useState<PreviewTabItem[]>([]);
  const [activeTabKey, setActiveTabKey] = useState<string | null>(null);
  const [panelWidth, setPanelWidth] = useState<number>(() => {
    try {
      const n = Number(window.localStorage.getItem(WIDTH_STORAGE_KEY));
      return n >= 380 ? n : 560;
    } catch { return 560; }
  });
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [zoomPercent, setZoomPercent] = useState(100);
  const [fitToWidth, setFitToWidth] = useState(true);

  const openPreview = useCallback((input: OpenPreviewInput) => {
    let tab: PreviewTabItem;
    if (input.type === 'plugin-file') {
      tab = {
        key: `pf-${input.artifact.id}`,
        title: input.artifact.name,
        mimeType: input.artifact.mimeType,
        sizeBytes: input.artifact.sizeBytes,
        kind: 'plugin-file',
        pluginFileId: input.artifact.id,
        ...(input.artifact.savedDocumentId ? { savedDocumentId: input.artifact.savedDocumentId } : {}),
      };
    } else if (input.type === 'kb-document') {
      tab = {
        key: `kb-${input.documentId}`,
        title: input.title,
        mimeType: input.mimeType || guessMimeFromName(input.title),
        sizeBytes: input.sizeBytes ?? 0,
        kind: 'kb-document',
        documentId: input.documentId,
        ...(input.kbTab ? { kbTab: input.kbTab } : {}),
        ...(input.highlightChunkIndex !== undefined ? { highlightChunkIndex: input.highlightChunkIndex } : {}),
        ...(input.canWrite !== undefined ? { canWrite: input.canWrite } : {}),
      };
    } else {
      tab = {
        key: `text-${input.id}`,
        title: input.title,
        mimeType: input.mimeType || 'text/plain',
        sizeBytes: input.text.length,
        kind: 'text',
        text: input.text,
      };
    }
    setTabs(prev => {
      const existing = prev.find(t => t.key === tab.key);
      if (existing) {
        const merged = { ...existing, ...tab, kbTab: tab.kbTab ?? existing.kbTab, highlightChunkIndex: tab.highlightChunkIndex ?? existing.highlightChunkIndex };
        return prev.map(t => (t.key === tab.key ? merged : t));
      }
      return [...prev, tab].slice(-12);
    });
    setActiveTabKey(tab.key);
    setIsPanelOpen(true);
    window.dispatchEvent(new CustomEvent('knowria-preview-opened'));
  }, []);

  const closeTab = useCallback((key: string) => {
    setTabs(prev => {
      const idx = prev.findIndex(t => t.key === key);
      const next = prev.filter(t => t.key !== key);
      setActiveTabKey(cur => {
        if (cur !== key) return cur;
        const fallback = next[Math.min(idx, next.length - 1)];
        return fallback?.key ?? null;
      });
      return next;
    });
  }, []);

  const setPanelWidthPersist = useCallback((w: number) => {
    setPanelWidth(w);
    try { window.localStorage.setItem(WIDTH_STORAGE_KEY, String(w)); } catch { /* ignore */ }
  }, []);

  const contextValue = useMemo<GlobalPreviewContextValue>(() => ({
    isPanelOpen,
    setPanelOpen: (open: boolean) => { setIsPanelOpen(open); if (!open) setIsFullscreen(false); },
    togglePanel: () => setIsPanelOpen(v => !v),
    tabs,
    activeTabKey,
    openPreview,
    closeTab,
    setActiveTabKey,
    closePanel: () => { setIsPanelOpen(false); setIsFullscreen(false); },
    _surfaceProps: null as never,
  }), [isPanelOpen, tabs, activeTabKey, openPreview, closeTab]);

  const activeTab = activeTabKey === '' ? null : (tabs.find(t => t.key === activeTabKey) ?? (activeTabKey === null ? tabs[tabs.length - 1] ?? null : null));

  const surfaceProps = {
    open: isPanelOpen,
    tabs,
    activeTab,
    isFullscreen,
    onToggleFullscreen: () => setIsFullscreen(v => !v),
    width: panelWidth,
    onWidthChange: setPanelWidthPersist,
    zoomPercent,
    setZoomPercent,
    fitToWidth,
    setFitToWidth,
    onSelectTab: setActiveTabKey,
    onCloseTab: closeTab,
    onClosePanel: () => { setIsPanelOpen(false); setIsFullscreen(false); },
  };

  return (
    <GlobalPreviewContext.Provider value={{ ...contextValue, _surfaceProps: surfaceProps }}>
      {children}
    </GlobalPreviewContext.Provider>
  );
}

function guessMimeFromName(name: string): string {
  const ext = name.toLowerCase().split('.').pop() || '';
  const map: Record<string, string> = {
    pdf: 'application/pdf',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    xls: 'application/vnd.ms-excel',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    md: 'text/markdown', txt: 'text/plain', csv: 'text/csv', tsv: 'text/tab-separated-values',
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml', html: 'text/html',
  };
  return map[ext] || 'application/octet-stream';
}

function extOfTab(title: string): string {
  const lower = title.toLowerCase();
  return lower.includes('.') ? lower.split('.').pop()! : '';
}

interface GlobalPreviewSurfaceProps {
  open: boolean;
  tabs: PreviewTabItem[];
  activeTab: PreviewTabItem | null;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  width: number;
  onWidthChange: (w: number) => void;
  zoomPercent: number;
  setZoomPercent: (z: number) => void;
  fitToWidth: boolean;
  setFitToWidth: (v: boolean) => void;
  onSelectTab: (key: string) => void;
  onCloseTab: (key: string) => void;
  onOpenPreview: (input: OpenPreviewInput) => void;
  onClosePanel: () => void;
}

function GlobalPreviewSurface(props: GlobalPreviewSurfaceProps) {
  const {
    open, tabs, activeTab, isFullscreen, onToggleFullscreen, width, onWidthChange,
    onSelectTab, onCloseTab, onOpenPreview, onClosePanel,
  } = props;
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => () => {
    resizeCleanupRef.current?.();
  }, []);

  // 每个标签独立记住自己的视图状态（缩放/页码/视图开关）
  const [viewStateByTab, setViewStateByTab] = useState<Record<string, TabViewState>>({});
  // 当外部 openPreview 显式指定 kbTab（例如点击引用跳转切片页）时，同步切到目标页签
  useEffect(() => {
    if (!activeTab || activeTab.kind !== 'kb-document' || !activeTab.kbTab) return;
    setViewStateByTab(prev => {
      const cur = prev[activeTab.key];
      if (cur && cur.kbTab === activeTab.kbTab) return prev;
      return {
        ...prev,
        [activeTab.key]: { ...(cur || DEFAULT_TAB_VIEW_STATE), kbTab: activeTab.kbTab! },
      };
    });
  }, [activeTab?.key, activeTab?.kbTab, activeTab?.highlightChunkIndex]);

  const tabState: TabViewState = useMemo(() => {
    if (!activeTab) return DEFAULT_TAB_VIEW_STATE;
    const saved = viewStateByTab[activeTab.key];
    if (saved) return saved;
    return activeTab.kbTab
      ? { ...DEFAULT_TAB_VIEW_STATE, kbTab: activeTab.kbTab }
      : DEFAULT_TAB_VIEW_STATE;
  }, [activeTab, viewStateByTab]);
  const updateTabState = useCallback((patch: Partial<TabViewState>) => {
    if (!activeTab) return;
    const key = activeTab.key;
    setViewStateByTab(prev => ({ ...prev, [key]: { ...(prev[key] || DEFAULT_TAB_VIEW_STATE), ...patch } }));
  }, [activeTab]);

  if (!open) return null;

  const handleResizeStart = (e: React.MouseEvent) => {
    e.preventDefault();
    resizeCleanupRef.current?.();
    const startX = e.clientX;
    const startW = width;
    const onMove = (ev: MouseEvent) => {
      const maxW = Math.max(420, Math.min(window.innerWidth * 0.68, window.innerWidth - 420));
      onWidthChange(Math.round(Math.min(maxW, Math.max(360, startW + (startX - ev.clientX)))));
    };
    const cleanup = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', cleanup);
      document.body.style.cursor = '';
      resizeCleanupRef.current = null;
    };
    resizeCleanupRef.current = cleanup;
    document.body.style.cursor = 'col-resize';
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', cleanup);
  };

  const ext = activeTab ? extOfTab(activeTab.title) : '';
  const kbOriginal = activeTab?.kind !== 'kb-document' || tabState.kbTab === 'original';
  const supportsZoom = activeTab && kbOriginal && ['pdf', 'docx', 'pptx'].includes(ext);

  const panelEl = (
    <aside
      style={isFullscreen ? undefined : { '--gp-w': `${width}px` } as React.CSSProperties}
      className={cn(
        'flex shrink-0 flex-col border-line bg-surface',
        isFullscreen
          ? 'fixed inset-0 z-[3100] h-screen w-screen border-0'
          : 'fixed inset-0 z-[2900] w-full border-0 md:static md:z-auto md:h-full md:w-[var(--gp-w)] md:max-w-[68vw] md:border-l lg:max-w-[62vw]',
      )}
    >
      {!isFullscreen && (
        <div
          onMouseDown={handleResizeStart}
          title="拖拽调整宽度"
          className="absolute inset-y-0 -left-1 z-20 hidden w-2 cursor-col-resize hover:bg-brand/20 md:block"
        />
      )}

      {/* 第一层：多标签 + 全局动作（下载/外部打开/全屏/关闭） */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-line bg-surface pl-2 pr-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
          {tabs.map(t => {
            const isActive = activeTab?.key === t.key;
            return (
              <div
                key={t.key}
                className={cn(
                  'group flex h-7.5 max-w-[200px] shrink-0 items-center gap-1 rounded-md px-2 text-caption transition-colors',
                  isActive ? 'bg-subtle font-medium text-ink' : 'text-muted hover:bg-hover hover:text-ink',
                )}
              >
                <button type="button" onClick={() => onSelectTab(t.key)} className="flex min-w-0 items-center gap-1.5 truncate" title={t.title}>
                  <FileTypeIcon title={t.title} mimeType={t.mimeType} size={14} />
                  <span className="truncate">{t.title}</span>
                </button>
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); onCloseTab(t.key); }}
                  aria-label={`关闭标签 ${t.title}`}
                  className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted opacity-60 hover:bg-hover hover:text-ink group-hover:opacity-100"
                >
                  <X size={11} />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            title="打开其他文件"
            aria-label="打开其他文件"
            onClick={() => onSelectTab('')}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-ink"
          >
            <Plus size={15} />
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {activeTab && <DownloadButton tab={activeTab} />}
          <button
            type="button"
            title={isFullscreen ? '还原预览' : '放大预览'}
            aria-label={isFullscreen ? '还原预览' : '放大预览'}
            onClick={onToggleFullscreen}
            className="flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-ink"
          >
            {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
          <button
            type="button"
            title="收起预览面板"
            onClick={onClosePanel}
            aria-label="收起预览面板"
            className="flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-ink"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {/* 知识库文档：原版/解析/切片 轻量下划线分段 */}
      {activeTab?.kind === 'kb-document' && (
        <div className="flex h-9 shrink-0 items-center gap-4 border-b border-line bg-surface px-4">
          {([
            { id: 'original', label: '原版' },
            { id: 'parsed', label: '解析正文' },
            { id: 'chunks', label: '切片' },
          ] as const).map(item => (
            <button
              key={item.id}
              type="button"
              onClick={() => updateTabState({ kbTab: item.id })}
              className={cn(
                'relative h-full text-caption font-medium transition-colors',
                tabState.kbTab === item.id ? 'text-ink' : 'text-muted hover:text-ink',
              )}
            >
              {item.label}
              {tabState.kbTab === item.id && <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-brand" />}
            </button>
          ))}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-hidden bg-[#f7f7f8]">
        <LazyPreviewBoundary resetKey={activeTab?.key ?? 'start-page'}>
        {activeTab ? (
          <PreviewTabContent
            key={`${activeTab.key}-${tabState.kbTab}`}
            tab={activeTab}
            kbTab={activeTab.kind === 'kb-document' ? tabState.kbTab : 'original'}
            zoomPercent={supportsZoom ? tabState.zoomPercent : 100}
            fitToWidth={tabState.fitToWidth}
            onZoomChange={(z) => updateTabState({ zoomPercent: z, fitToWidth: false })}
            onFitToWidthChange={(f) => updateTabState({ fitToWidth: f, zoomPercent: 100 })}
            pptLayoutMode={tabState.pptLayout}
            onPptLayoutModeChange={(m) => updateTabState({ pptLayout: m })}
            docxContinuous={tabState.docxContinuous}
            onDocxContinuousChange={(c) => updateTabState({ docxContinuous: c })}
          />
        ) : (
          <PreviewStartPage onOpenPreview={onOpenPreview} onPickLocal={() => fileInputRef.current?.click()} />
        )}
        </LazyPreviewBoundary>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".docx,.xlsx,.xls,.pptx,.pdf,.csv,.tsv,.txt,.md,.markdown,.json,.html,.htm,.png,.jpg,.jpeg,.webp"
        className="hidden"
        onChange={async e => {
          const f = e.target.files?.[0];
          if (!f) return;
          try {
            const uploaded = await api.uploadPluginFile(f);
            onOpenPreview({ type: 'plugin-file', artifact: uploaded });
          } catch (err) {
            notifyError(err instanceof Error ? err.message : '打开文件失败', err);
          } finally {
            if (fileInputRef.current) fileInputRef.current.value = '';
          }
        }}
      />
    </aside>
  );

  if (isFullscreen) return createPortal(panelEl, document.body);
  return panelEl;
}

interface TabViewState {
  zoomPercent: number;
  fitToWidth: boolean;
  kbTab: 'original' | 'parsed' | 'chunks';
  pptLayout: 'single' | 'list' | 'grid';
  docxContinuous: boolean;
}

const DEFAULT_TAB_VIEW_STATE: TabViewState = {
  zoomPercent: 100,
  fitToWidth: true,
  kbTab: 'original',
  pptLayout: 'single',
  docxContinuous: false,
};

function DownloadButton({ tab }: { tab: PreviewTabItem }) {
  const handleDownload = async () => {
    try {
      let blob: Blob;
      if (tab.kind === 'plugin-file' && tab.pluginFileId) {
        blob = await api.downloadPluginFile(tab.pluginFileId);
      } else if (tab.kind === 'kb-document' && tab.documentId) {
        blob = await api.downloadDocumentSource(tab.documentId);
      } else {
        blob = new Blob([tab.text || ''], { type: tab.mimeType || 'text/plain' });
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = tab.title;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 8000);
    } catch (e) {
      notifyError(e instanceof Error ? e.message : '下载失败', e);
    }
  };
  return (
    <button type="button" title="下载" aria-label="下载文件" onClick={() => void handleDownload()} className="flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-ink">
      <Download size={15} />
    </button>
  );
}

function PreviewStartPage({ onOpenPreview, onPickLocal }: { onOpenPreview: (input: OpenPreviewInput) => void; onPickLocal: () => void }) {
  const [recent, setRecent] = useState<ChatMessageArtifact[]>([]);
  useEffect(() => {
    api.listRecentPluginFiles(24).then(res => setRecent(res.items)).catch(() => {});
  }, []);

  return (
    <div className="h-full overflow-y-auto bg-surface px-5 py-6">
      <button type="button" onClick={onPickLocal} className="flex w-full items-center justify-between rounded-xl border border-line px-4 py-3 text-left transition-colors hover:bg-hover/50">
        <div>
          <p className="text-body-sm font-medium text-ink">打开本机文件</p>
          <p className="mt-0.5 text-caption text-muted">支持 Word、Excel、PPT、PDF、Markdown 与图片</p>
        </div>
        <ExternalLink size={15} className="text-muted" />
      </button>

      <p className="mt-7 text-caption font-medium text-muted">最近文件</p>
      {recent.length === 0 ? (
        <p className="mt-4 py-10 text-center text-caption text-muted">在对话中生成文件，或到知识库点击资料即可预览。</p>
      ) : (
        <div className="mt-2.5 divide-y divide-line/60">
          {recent.map(item => (
            <button
              key={item.id}
              type="button"
              onClick={() => onOpenPreview({ type: 'plugin-file', artifact: item })}
              className="flex w-full items-center gap-3 py-2.5 text-left transition-colors hover:bg-hover/50"
            >
              <FileTypeIcon title={item.name} mimeType={item.mimeType} size={20} />
              <span className="min-w-0 flex-1 truncate text-body-sm text-ink">{item.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

interface PreviewTabContentProps {
  tab: PreviewTabItem;
  kbTab: 'original' | 'parsed' | 'chunks';
  zoomPercent: number;
  fitToWidth: boolean;
  onZoomChange: (z: number) => void;
  onFitToWidthChange: (fit: boolean) => void;
  pptLayoutMode: 'single' | 'list' | 'grid';
  onPptLayoutModeChange: (m: 'single' | 'list' | 'grid') => void;
  docxContinuous: boolean;
  onDocxContinuousChange: (c: boolean) => void;
}

function PreviewTabContent(props: PreviewTabContentProps) {
  const { tab, kbTab, zoomPercent, fitToWidth, onZoomChange, onFitToWidthChange, pptLayoutMode, onPptLayoutModeChange, docxContinuous, onDocxContinuousChange } = props;
  const [buffer, setBuffer] = useState<ArrayBuffer | null>(null);
  const [loading, setLoading] = useState(true);
  const [fallbackText, setFallbackText] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  // 知识库解析正文与切片
  const [parsedContent, setParsedContent] = useState<string>('');
  const [chunks, setChunks] = useState<Array<{ id: string; chunkIndex: number; content: string; enabled: boolean }>>([]);
  const [kbSubLoading, setKbSubLoading] = useState(false);
  const [editingChunkId, setEditingChunkId] = useState<string | null>(null);
  const [chunkEditDraft, setChunkEditDraft] = useState('');
  const [qaOpen, setQaOpen] = useState(false);
  const [qaQuestion, setQaQuestion] = useState('');
  const [qaAnswer, setQaAnswer] = useState('');
  const highlightRef = useRef<HTMLDivElement | null>(null);

  const [nativeMode, setNativeMode] = useState<boolean>(() => readNativeOfficeEnabled());
  const [pptPage, setPptPage] = useState(1);
  const [pptTotal, setPptTotal] = useState(0);
  const [thumbnailsOpen, setThumbnailsOpen] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [pdfPage, setPdfPage] = useState(1);
  const [, setPdfTotal] = useState(0);
  const [htmlMode, setHtmlMode] = useState<'preview' | 'source'>('preview');
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [imageBlobUrl, setImageBlobUrl] = useState<string | null>(null);
  const pdfBytes = useMemo(() => (buffer ? new Uint8Array(buffer) : null), [buffer]);

  const lowerName = tab.title.toLowerCase();
  const ext = lowerName.includes('.') ? lowerName.split('.').pop()! : '';
  const isMediaAudio = tab.mimeType.startsWith('audio/') || ['mp3', 'wav', 'm4a', 'ogg', 'aac', 'flac'].includes(ext);
  const isMediaVideo = tab.mimeType.startsWith('video/') || ['mp4', 'mov', 'webm', 'mkv', 'avi'].includes(ext);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErrorText(null);
    setFallbackText(null);
    setBuffer(null);

    (async () => {
      try {
        if (tab.kind === 'text') { if (!cancelled) setLoading(false); return; }
        if (tab.kind === 'kb-document' && (kbTab === 'parsed' || kbTab === 'chunks')) { if (!cancelled) setLoading(false); return; }

        let blob: Blob;
        if (tab.kind === 'plugin-file' && tab.pluginFileId) {
          blob = await api.downloadPluginFile(tab.pluginFileId);
        } else if (tab.kind === 'kb-document' && tab.documentId) {
          blob = await api.downloadDocumentSource(tab.documentId);
        } else {
          throw new Error('文件标识无效');
        }
        if (cancelled) return;
        if (isMediaAudio || isMediaVideo) {
          const url = URL.createObjectURL(blob);
          setMediaUrl(prev => { if (prev) URL.revokeObjectURL(prev); return url; });
          setLoading(false);
          return;
        }
        const ab = await blob.arrayBuffer();
        if (!cancelled) { setBuffer(ab); setLoading(false); }
      } catch (e) {
        if (tab.kind === 'kb-document' && tab.documentId) {
          try {
            const res = await api.readDocument(tab.documentId);
            if (!cancelled && res.content) { setFallbackText(res.content); setLoading(false); return; }
          } catch { /* ignore */ }
        }
        if (!cancelled) { setLoading(false); setErrorText(e instanceof Error ? e.message : '读取文件失败'); }
      }
    })();

    return () => { cancelled = true; };
  }, [tab.key, tab.pluginFileId, tab.documentId, tab.kind, kbTab]);

  useEffect(() => {
    return () => { if (mediaUrl) URL.revokeObjectURL(mediaUrl); };
  }, [mediaUrl]);

  useEffect(() => {
    if (!buffer || !(tab.mimeType.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(tab.title))) {
      setImageBlobUrl(prev => { if (prev) URL.revokeObjectURL(prev); return null; });
      return undefined;
    }
    const url = URL.createObjectURL(new Blob([buffer], { type: tab.mimeType || 'image/png' }));
    setImageBlobUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [buffer, tab.mimeType, tab.title]);

  const refreshChunks = useCallback(async () => {
    if (!tab.documentId) return;
    const list = await api.listDocumentChunks(tab.documentId);
    setChunks(list.map(c => ({ id: c.id, chunkIndex: c.chunkIndex, content: c.content, enabled: c.enabled !== false })));
  }, [tab.documentId]);

  useEffect(() => {
    if (tab.kind !== 'kb-document' || !tab.documentId || kbTab === 'original') return undefined;
    let cancelled = false;
    setKbSubLoading(true);
    (async () => {
      try {
        if (kbTab === 'parsed') {
          const res = await api.readDocument(tab.documentId!);
          if (!cancelled) setParsedContent(res.content || '');
        } else if (kbTab === 'chunks') {
          await refreshChunks();
        }
      } catch { /* ignore */ } finally {
        if (!cancelled) setKbSubLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [tab.kind, tab.documentId, kbTab, refreshChunks]);

  useEffect(() => {
    if (kbTab === 'chunks' && highlightRef.current) {
      requestAnimationFrame(() => highlightRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    }
  }, [chunks.length, kbTab, tab.highlightChunkIndex]);

  const canWriteTab = tab.kind !== 'kb-document' || (tab.canWrite ?? true);

  const toggleChunk = async (chunkId: string, enabled: boolean) => {
    if (!tab.documentId || !canWriteTab) return;
    try {
      await api.updateDocumentChunk(tab.documentId, chunkId, { enabled: !enabled });
      setChunks(prev => prev.map(c => c.id === chunkId ? { ...c, enabled: !enabled } : c));
    } catch (e) { notifyError(e instanceof Error ? e.message : '切换切片状态失败', e); }
  };

  const saveChunkEdit = async (chunkId: string) => {
    if (!tab.documentId || !canWriteTab) return;
    try {
      await api.updateDocumentChunk(tab.documentId, chunkId, { content: chunkEditDraft });
      await refreshChunks();
      setEditingChunkId(null);
      notifySuccess('切片已更新');
    } catch (e) { notifyError(e instanceof Error ? e.message : '保存切片失败', e); }
  };

  const saveQaChunk = async () => {
    if (!tab.documentId || !canWriteTab || !qaQuestion.trim() || !qaAnswer.trim()) return;
    try {
      await api.addDocumentQuestionAnswerChunk(tab.documentId, { question: qaQuestion.trim(), answer: qaAnswer.trim() });
      await refreshChunks();
      setQaOpen(false);
      setQaQuestion(''); setQaAnswer('');
      notifySuccess('已添加问答切片');
    } catch (e) { notifyError(e instanceof Error ? e.message : '添加问答切片失败', e); }
  };

  const textContent = useMemo(() => {
    if (tab.kind === 'text') return tab.text || '';
    if (fallbackText !== null) return fallbackText;
    if (!buffer) return '';
    return new TextDecoder().decode(buffer);
  }, [tab.kind, tab.text, fallbackText, buffer]);

  // 知识库「解析正文 / 切片」视图（细分割、留白充足）
  if (tab.kind === 'kb-document' && kbTab !== 'original') {
    if (kbSubLoading) return <EngineFallback />;
    if (kbTab === 'parsed') {
      return (
        <div className="h-full overflow-auto bg-white px-7 py-6">
          <MarkdownRenderer content={parsedContent || '（暂无解析正文）'} citations={[]} isStreaming={false} onCitationClick={() => {}} />
        </div>
      );
    }
    return (
      <div className="h-full space-y-3 overflow-auto bg-[#f7f7f8] p-4">
        <div className="flex items-center justify-between text-caption text-muted">
          <span>共 {chunks.length} 段</span>
          {canWriteTab ? (
            <button type="button" onClick={() => setQaOpen(v => !v)} className="rounded-md px-2 py-1 text-caption text-brand-fg hover:bg-brand-soft">{qaOpen ? '取消' : '+ 问答切片'}</button>
          ) : null}
        </div>
        {canWriteTab && qaOpen && (
          <div className="space-y-2 rounded-xl border border-line bg-surface p-3">
            <input value={qaQuestion} onChange={e => setQaQuestion(e.target.value)} placeholder="问题" className="h-8 w-full rounded-lg border border-line bg-canvas px-2.5 text-body-sm text-ink outline-none" />
            <textarea value={qaAnswer} onChange={e => setQaAnswer(e.target.value)} placeholder="答案" rows={3} className="w-full rounded-lg border border-line bg-canvas p-2 text-body-sm text-ink outline-none" />
            <div className="flex justify-end"><button type="button" onClick={() => void saveQaChunk()} className="mc-btn mc-btn-primary mc-btn-sm">保存</button></div>
          </div>
        )}
        {chunks.map(c => {
          const isHi = tab.highlightChunkIndex === c.chunkIndex;
          return (
            <div
              key={c.id}
              ref={isHi ? highlightRef : undefined}
              className={cn('rounded-xl border p-3 text-body-sm leading-relaxed', isHi ? 'border-brand bg-brand-soft/20 ring-1 ring-brand/30' : 'border-line bg-surface')}
            >
              <div className="mb-1.5 flex items-center justify-between text-caption text-muted">
                <span className="font-medium text-secondary">#{c.chunkIndex + 1}</span>
                <div className="flex items-center gap-2">
                  <button type="button" disabled={!canWriteTab} onClick={() => void toggleChunk(c.id, c.enabled)} className={cn('rounded px-1.5 py-0.5', c.enabled ? 'text-success' : 'text-amber-600', !canWriteTab && 'opacity-60')}>{c.enabled ? '启用' : '停用'}</button>
                  {canWriteTab && <button type="button" onClick={() => { setEditingChunkId(editingChunkId === c.id ? null : c.id); setChunkEditDraft(c.content); }} className="text-brand-fg hover:underline">编辑</button>}
                </div>
              </div>
              {editingChunkId === c.id ? (
                <div className="space-y-2">
                  <textarea value={chunkEditDraft} onChange={e => setChunkEditDraft(e.target.value)} rows={5} className="w-full rounded-lg border border-line bg-canvas p-2 text-body-sm text-ink outline-none" />
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setEditingChunkId(null)} className="text-caption text-muted">取消</button>
                    <button type="button" onClick={() => void saveChunkEdit(c.id)} className="mc-btn mc-btn-primary mc-btn-sm">保存</button>
                  </div>
                </div>
              ) : (
                <p className="whitespace-pre-wrap text-secondary">{c.content}</p>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  if (loading) return <EngineFallback />;
  if (errorText) return <div className="flex h-full items-center justify-center p-8 text-center text-body-sm text-danger">{errorText}</div>;

  if (isMediaAudio && mediaUrl) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-6 bg-surface p-8">
        <FileTypeIcon title={tab.title} mimeType={tab.mimeType} size={64} />
        <p className="max-w-full truncate text-body font-medium text-ink">{tab.title}</p>
        <audio src={mediaUrl} controls className="w-full max-w-sm" />
      </div>
    );
  }
  if (isMediaVideo && mediaUrl) {
    return <div className="flex h-full items-center justify-center bg-black p-3"><video src={mediaUrl} controls className="max-h-full max-w-full" /></div>;
  }

  if (fallbackText !== null || tab.kind === 'text' || ['md', 'markdown'].includes(ext)) {
    return (
      <div className="h-full overflow-auto bg-white px-8 py-7">
        {fallbackText !== null || ext === 'md' || ext === 'markdown' ? (
          <MarkdownRenderer content={textContent} citations={[]} isStreaming={false} onCitationClick={() => {}} />
        ) : (
          <pre className="font-mono text-[12.5px] leading-relaxed text-zinc-800">{textContent}</pre>
        )}
      </div>
    );
  }
  if (['txt', 'json', 'py', 'ts', 'tsx', 'js', 'css', 'xml', 'yaml', 'yml'].includes(ext)) {
    return <div className="h-full overflow-auto bg-white p-6"><pre className="font-mono text-[12.5px] leading-relaxed text-zinc-800">{textContent}</pre></div>;
  }
  if (ext === 'html' || ext === 'htm') {
    return (
      <div className="flex h-full flex-col bg-white">
        <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line px-3 text-caption">
          <button type="button" onClick={() => setHtmlMode('preview')} className={cn('rounded px-2 py-1', htmlMode === 'preview' ? 'bg-brand-soft text-brand-fg' : 'text-muted')}>预览</button>
          <button type="button" onClick={() => setHtmlMode('source')} className={cn('rounded px-2 py-1', htmlMode === 'source' ? 'bg-brand-soft text-brand-fg' : 'text-muted')}>源码</button>
        </div>
        {htmlMode === 'preview' ? (
          <iframe title={tab.title} srcDoc={textContent} sandbox="allow-scripts" className="min-h-0 flex-1 border-0 bg-white" />
        ) : (
          <pre className="flex-1 overflow-auto p-4 font-mono text-[12px] text-zinc-800">{textContent}</pre>
        )}
      </div>
    );
  }
  if ((tab.mimeType.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg'].includes(ext)) && buffer) {
    return (
      <div className="flex h-full items-center justify-center overflow-auto bg-[#eceef2] p-5">
        <img src={imageBlobUrl || undefined} alt={tab.title} className="max-h-full max-w-full rounded-sm object-contain shadow-[0_4px_16px_rgba(0,0,0,0.08)]" />
      </div>
    );
  }

  if (!buffer) return <div className="flex h-full items-center justify-center bg-surface text-body-sm text-muted">无法读取文件内容</div>;

  const isDark = document.documentElement.classList.contains('dark');

  if ((ext === 'pptx' || ext === 'docx' || ext === 'xlsx') && nativeMode && tab.kind === 'plugin-file' && tab.pluginFileId) {
    return (
      <Suspense fallback={<EngineFallback />}>
        <NativeEnhancedView fileId={tab.pluginFileId} onUnsupported={() => setNativeMode(false)} />
      </Suspense>
    );
  }

  if (ext === 'pptx') {
    return (
      <div className="relative h-full">
        <Suspense fallback={<EngineFallback />}>
        <PptxWebPreview
          data={buffer}
          page={pptPage}
          onPageChange={setPptPage}
          onTotalPages={setPptTotal}
          zoomPercent={zoomPercent}
          fitToWidth={fitToWidth}
          layoutMode={pptLayoutMode}
          onLayoutModeChange={onPptLayoutModeChange}
          thumbnailsOpen={thumbnailsOpen}
        />
        </Suspense>
        {/* 底部轻量翻页与视图胶囊 */}
        <div className="pointer-events-auto absolute bottom-3 left-1/2 z-20 flex max-w-[calc(100%-16px)] shrink-0 -translate-x-1/2 flex-wrap items-center justify-center gap-1 rounded-2xl border border-line bg-surface/95 px-2 py-1 text-caption text-secondary shadow-md backdrop-blur sm:rounded-full">
          <button
            type="button"
            onClick={() => setThumbnailsOpen(v => !v)}
            title="缩略图"
            className={cn('whitespace-nowrap rounded-full px-2 py-1', thumbnailsOpen ? 'bg-brand-soft text-brand-fg' : 'hover:bg-hover')}
          >
            缩略图
          </button>
          <button
            type="button"
            onClick={() => onPptLayoutModeChange(pptLayoutMode === 'grid' ? 'single' : 'grid')}
            title="网格总览"
            className={cn('flex h-6 w-6 items-center justify-center rounded-full', pptLayoutMode === 'grid' ? 'bg-brand-soft text-brand-fg' : 'hover:bg-hover')}
          >
            <Grid2X2 size={13} />
          </button>
          <span className="h-3.5 w-px bg-line" />
          <button type="button" disabled={pptPage <= 1} onClick={() => setPptPage(p => Math.max(1, p - 1))} className="rounded-full px-2 py-0.5 hover:bg-hover disabled:opacity-30">上一页</button>
          <span className="tabular-nums">{pptPage}/{pptTotal || '…'}</span>
          <button type="button" disabled={pptPage >= pptTotal} onClick={() => setPptPage(p => Math.min(pptTotal, p + 1))} className="rounded-full px-2 py-0.5 hover:bg-hover disabled:opacity-30">下一页</button>
          <span className="h-3.5 w-px bg-line" />
          <button type="button" onClick={() => onFitToWidthChange(true)} className="rounded-full px-2 py-0.5 hover:bg-hover">适宽</button>
          <button type="button" onClick={() => onZoomChange(Math.max(25, zoomPercent - 25))} className="rounded-full px-1.5 py-0.5 hover:bg-hover">−</button>
          <span className="min-w-[32px] text-center tabular-nums">{fitToWidth && zoomPercent === 100 ? '适宽' : `${zoomPercent}%`}</span>
          <button type="button" onClick={() => onZoomChange(Math.min(300, zoomPercent + 25))} className="rounded-full px-1.5 py-0.5 hover:bg-hover">+</button>
        </div>
      </div>
    );
  }

  if (ext === 'docx') {
    return (
      <div className="relative h-full">
        <Suspense fallback={<EngineFallback />}>
          <DocxWebPreview
            data={buffer}
            fileName={tab.title}
            zoomPercent={zoomPercent}
            fitToWidth={fitToWidth}
            continuous={docxContinuous}
            outlineOpen={outlineOpen}
          />
        </Suspense>
        <div className="pointer-events-auto absolute bottom-3 left-1/2 z-20 flex shrink-0 -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full border border-line bg-surface/95 px-2 py-1 text-caption text-secondary shadow-md backdrop-blur">
          <button
            type="button"
            onClick={() => setOutlineOpen(v => !v)}
            className={cn('whitespace-nowrap rounded-full px-2 py-0.5 transition-colors hover:bg-hover', outlineOpen && 'bg-brand-soft text-brand-fg')}
          >
            目录
          </button>
          <button
            type="button"
            onClick={() => onDocxContinuousChange(!docxContinuous)}
            className="rounded-full px-2 py-0.5 transition-colors hover:bg-hover"
          >
            {docxContinuous ? '连续' : '分页'}
          </button>
          <span className="h-3.5 w-px bg-line" />
          <button type="button" onClick={() => onFitToWidthChange(true)} className="rounded-full px-2 py-0.5 hover:bg-hover">适宽</button>
          <button type="button" onClick={() => onZoomChange(Math.max(25, zoomPercent - 25))} className="rounded-full px-2 py-0.5 hover:bg-hover">−</button>
          <span className="min-w-[32px] text-center tabular-nums">{fitToWidth && zoomPercent === 100 ? '适宽' : `${zoomPercent}%`}</span>
          <button type="button" onClick={() => onZoomChange(Math.min(300, zoomPercent + 25))} className="rounded-full px-2 py-0.5 hover:bg-hover">+</button>
        </div>
      </div>
    );
  }

  if (ext === 'xlsx' || ext === 'xls' || ext === 'csv' || ext === 'tsv') {
    return (
      <Suspense fallback={<EngineFallback />}>
        <ExcelWebPreview
          data={buffer}
          fileName={tab.title}
          isDark={isDark}
          onOpenExternalUrl={(url) => { void openExternalUrl(url); }}
        />
      </Suspense>
    );
  }

  if (ext === 'pdf' && pdfBytes) {
    return (
      <Suspense fallback={<EngineFallback />}>
        <PdfWebPreview
          data={pdfBytes}
          fileName={tab.title}
          page={pdfPage}
          onPageChange={setPdfPage}
          onTotalPages={setPdfTotal}
          zoomPercent={zoomPercent}
          onZoomChange={onZoomChange}
          fitToWidth={fitToWidth}
          onFitToWidthChange={onFitToWidthChange}
          thumbnailsOpen={thumbnailsOpen}
          onThumbnailsOpenChange={setThumbnailsOpen}
          searchOpen={searchOpen}
          onSearchOpenChange={setSearchOpen}
        />
      </Suspense>
    );
  }

  return <div className="flex h-full items-center justify-center bg-surface p-6 text-center text-body-sm text-muted">暂不支持预览此格式（.{ext}），可点击右上角下载查看。</div>;
}

export function GlobalPreviewDock() {
  const { _surfaceProps, openPreview } = useGlobalPreview();
  return <GlobalPreviewSurface {..._surfaceProps} onOpenPreview={openPreview} />;
}
