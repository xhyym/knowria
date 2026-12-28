import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Download, FileText, Loader2, Maximize2, Minimize2, Plus, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import type { ChatMessageArtifact } from '../../../../shared/contracts';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import { notifyError, notifySuccess } from '../../lib/notify';
import { FileTypeIcon } from '../icons/FileTypeIcon';
import { MarkdownRenderer } from '../ui/MarkdownRenderer';
// 预览引擎按需加载：首屏不下载 docx/xlsx/pptx/pdf 解析器，只有真正打开对应格式时才拉取分包
const PptxWebPreview = lazy(() => import('./PptxWebPreview').then(m => ({ default: m.PptxWebPreview })));
const DocxWebPreview = lazy(() => import('./DocxWebPreview').then(m => ({ default: m.DocxWebPreview })));
const PdfWebPreview = lazy(() => import('./PdfWebPreview').then(m => ({ default: m.PdfWebPreview })));
const ExcelWebPreview = lazy(() => import('./ExcelWebPreview').then(m => ({ default: m.ExcelWebPreview })));
const NativeEnhancedView = lazy(() => import('./NativeEnhancedView').then(m => ({ default: m.NativeEnhancedView })));

function EngineFallback() {
  return (
    <div className="flex h-full items-center justify-center gap-2 bg-[#f6f7fa] text-body-sm text-muted">
      <Loader2 size={20} className="animate-spin text-brand" />
      <span>正在加载…</span>
    </div>
  );
}
import { readNativeOfficeEnabled } from '../../lib/preview-prefs';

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
  /** 知识库文档可选附加标签 */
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
      return n >= 380 ? n : 540;
    } catch { return 540; }
  });
  const [isFullscreen, setIsFullscreen] = useState(false);

  // 视图偏好
  const [zoomPercent, setZoomPercent] = useState(100);
  const [fitToWidth, setFitToWidth] = useState(true);
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);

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

  const activeTab = tabs.find(t => t.key === activeTabKey) ?? tabs[tabs.length - 1] ?? null;

  const surfaceProps = {
    open: isPanelOpen,
    tabs,
    activeTab,
    activeTabKey,
    isFullscreen,
    onToggleFullscreen: () => setIsFullscreen(v => !v),
    width: panelWidth,
    onWidthChange: setPanelWidthPersist,
    zoomPercent,
    setZoomPercent,
    fitToWidth,
    setFitToWidth,
    zoomMenuOpen,
    setZoomMenuOpen,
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
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    md: 'text/markdown', txt: 'text/plain', csv: 'text/csv',
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', html: 'text/html',
  };
  return map[ext] || 'application/octet-stream';
}

interface GlobalPreviewSurfaceProps {
  open: boolean;
  tabs: PreviewTabItem[];
  activeTab: PreviewTabItem | null;
  activeTabKey: string | null;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  width: number;
  onWidthChange: (w: number) => void;
  zoomPercent: number;
  setZoomPercent: (z: number) => void;
  fitToWidth: boolean;
  setFitToWidth: (v: boolean) => void;
  zoomMenuOpen: boolean;
  setZoomMenuOpen: (v: boolean) => void;
  onSelectTab: (key: string) => void;
  onCloseTab: (key: string) => void;
  onOpenPreview: (input: OpenPreviewInput) => void;
  onClosePanel: () => void;
}

function GlobalPreviewSurface(props: GlobalPreviewSurfaceProps) {
  const {
    open, tabs, activeTab, isFullscreen, onToggleFullscreen, width, onWidthChange,
    zoomPercent, setZoomPercent, fitToWidth, setFitToWidth, zoomMenuOpen, setZoomMenuOpen,
    onSelectTab, onCloseTab, onOpenPreview, onClosePanel,
  } = props;
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const handleResizeStart = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    const onMove = (ev: MouseEvent) => {
      const maxW = Math.max(420, Math.min(window.innerWidth * 0.68, window.innerWidth - 420));
      onWidthChange(Math.round(Math.min(maxW, Math.max(360, startW + (startX - ev.clientX)))));
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
    };
    document.body.style.cursor = 'col-resize';
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  };

  const panelEl = (
    <aside
      style={isFullscreen ? undefined : { '--gp-w': `${width}px` } as React.CSSProperties}
      className={cn(
        'flex shrink-0 flex-col border-line bg-surface',
        isFullscreen
          ? 'fixed inset-0 z-[3100] h-screen w-screen border-0'
          : 'fixed inset-0 z-[2900] w-full border-0 md:static md:z-auto md:h-full md:w-[var(--gp-w)] md:max-w-[66vw] md:border-l lg:max-w-none',
      )}
    >
      {!isFullscreen && (
        <div
          onMouseDown={handleResizeStart}
          title="拖拽调整预览区宽度"
          className="absolute inset-y-0 -left-1 z-20 hidden w-2 cursor-col-resize hover:bg-brand/25 md:block"
        />
      )}

      {/* 顶栏（Codex 风）：标签页 + 缩放/下载/放大/关闭 */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-line bg-canvas px-2">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
          {tabs.map(t => {
            const isActive = activeTab?.key === t.key;
            return (
              <div
                key={t.key}
                className={cn(
                  'group flex h-8 shrink-0 items-center gap-1 rounded-lg border px-2.5 text-caption transition-colors',
                  isActive ? 'border-line bg-surface text-ink shadow-xs' : 'border-transparent text-muted hover:bg-hover hover:text-ink',
                )}
              >
                <button type="button" onClick={() => onSelectTab(t.key)} className="flex max-w-[160px] items-center gap-1.5 truncate">
                  <FileText size={12.5} className="shrink-0 text-secondary" />
                  <span className="truncate">{t.title}</span>
                </button>
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); onCloseTab(t.key); }}
                  aria-label={`关闭标签 ${t.title}`}
                  className="ml-0.5 flex h-4 w-4 items-center justify-center rounded text-muted hover:bg-hover hover:text-ink"
                >
                  <X size={11} />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            title="打开其他文件"
            onClick={() => onSelectTab('')}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-ink"
          >
            <Plus size={15} />
          </button>
        </div>

        {/* 右侧统一缩放与操作 */}
        <div className="flex shrink-0 items-center gap-1 border-l border-line/60 pl-2">
          {activeTab && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setZoomMenuOpen(!zoomMenuOpen)}
                title="缩放比例"
                className="flex h-7 items-center gap-0.5 rounded-md px-1.5 text-caption tabular-nums text-secondary hover:bg-hover hover:text-ink"
              >
                <span>{fitToWidth && zoomPercent === 100 ? '适应宽度' : `${zoomPercent}%`}</span>
                <ChevronDown size={11} />
              </button>
              {zoomMenuOpen && (
                <div className="absolute right-0 top-9 z-30 w-36 rounded-xl border border-line bg-elevated p-1.5 shadow-lg" onMouseLeave={() => setZoomMenuOpen(false)}>
                  <button type="button" onClick={() => { setFitToWidth(true); setZoomPercent(100); setZoomMenuOpen(false); }} className="w-full rounded-lg px-2.5 py-1.5 text-left text-caption text-ink hover:bg-hover">适应宽度</button>
                  {[50, 75, 100, 125, 150, 200].map(z => (
                    <button key={z} type="button" onClick={() => { setFitToWidth(false); setZoomPercent(z); setZoomMenuOpen(false); }} className="w-full rounded-lg px-2.5 py-1.5 text-left text-caption text-ink hover:bg-hover">{z}%</button>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab && <DownloadButton tab={activeTab} />}

          <button type="button" title={isFullscreen ? '还原预览' : '全屏放大预览'} onClick={onToggleFullscreen} className="flex h-7 w-7 items-center justify-center rounded-md text-secondary hover:bg-hover hover:text-ink">
            {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
          <button type="button" title="收起预览面板" onClick={onClosePanel} aria-label="收起预览面板" className="flex h-7 w-7 items-center justify-center rounded-md text-secondary hover:bg-hover hover:text-ink">
            <X size={16} />
          </button>
        </div>
      </div>

      {/* 内容区 */}
      <div className="min-h-0 flex-1 overflow-hidden bg-canvas">
        {activeTab ? (
          <PreviewTabContent key={activeTab.key} tab={activeTab} zoomPercent={zoomPercent} fitToWidth={fitToWidth} />
        ) : (
          <PreviewStartPage onOpenPreview={onOpenPreview} onPickLocal={() => fileInputRef.current?.click()} />
        )}
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".docx,.xlsx,.xls,.pptx,.pdf,.csv,.txt,.md,.markdown,.json,.html,.htm,.png,.jpg,.jpeg,.webp"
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
      notifySuccess('已开始下载');
    } catch (e) {
      notifyError(e instanceof Error ? e.message : '下载失败', e);
    }
  };
  return (
    <button type="button" title="下载文件" onClick={() => void handleDownload()} className="flex h-7 w-7 items-center justify-center rounded-md text-secondary hover:bg-hover hover:text-ink">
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
    <div className="h-full overflow-y-auto p-5">
      <p className="text-body font-semibold text-ink">文件预览</p>
      <p className="mt-1 text-body-sm text-muted">支持 Word、Excel、PPT、PDF、Markdown、代码与图片预览。</p>

      <div className="mt-4 rounded-xl border border-line bg-surface p-4">
        <p className="text-body-sm font-medium text-ink">打开本机文件</p>
        <p className="mt-1 text-caption text-muted">从电脑里选一份文件，直接在右侧查看</p>
        <button type="button" onClick={onPickLocal} className="mc-btn mc-btn-secondary mc-btn-sm mt-3">选择文件</button>
      </div>

      <p className="mt-6 text-body-sm font-semibold text-ink">最近生成 / 上传</p>
      {recent.length === 0 ? (
        <p className="mt-3 rounded-xl bg-subtle/60 px-3 py-8 text-center text-caption text-muted">暂无最近文件。在对话中让 AI 生成文件，或到知识库点击任意资料预览。</p>
      ) : (
        <div className="mt-3 grid grid-cols-2 gap-3">
          {recent.map(item => (
            <button
              key={item.id}
              type="button"
              onClick={() => onOpenPreview({ type: 'plugin-file', artifact: item })}
              className="group rounded-xl border border-line bg-surface p-3 text-left transition-colors hover:border-brand/35 hover:bg-hover/40"
            >
              <div className="flex h-12 items-center justify-center rounded-lg bg-subtle/60">
                <FileTypeIcon title={item.name} mimeType={item.mimeType} size={28} />
              </div>
              <p className="mt-2 truncate text-caption font-medium text-ink group-hover:text-brand-fg" title={item.name}>{item.name}</p>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** 按标签类型拉取字节并调用纯 Web 预览引擎渲染 */
function PreviewTabContent({ tab, zoomPercent, fitToWidth }: {
  tab: PreviewTabItem;
  zoomPercent: number;
  fitToWidth: boolean;
}) {
  const [buffer, setBuffer] = useState<ArrayBuffer | null>(null);
  const [loading, setLoading] = useState(true);
  const [fallbackText, setFallbackText] = useState<string | null>(null);

  // 知识库资料的附加 Tab（原版预览 / 解析正文 / 切片管理）
  const [kbTab, setKbTab] = useState<'original' | 'parsed' | 'chunks'>(tab.kbTab || 'original');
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
  const [pptLayoutMode, setPptLayoutMode] = useState<'single' | 'list'>('single');
  const [pptPage, setPptPage] = useState(1);
  const [, setPptTotal] = useState(0);
  const [pdfPage, setPdfPage] = useState(1);
  const [, setPdfTotal] = useState(0);
  const [htmlMode, setHtmlMode] = useState<'preview' | 'source'>('preview');
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [imageBlobUrl, setImageBlobUrl] = useState<string | null>(null);
  const imageNaturalWidth = 640;

  const lowerName = tab.title.toLowerCase();
  const ext = lowerName.includes('.') ? lowerName.split('.').pop()! : '';
  const isMediaAudio = tab.mimeType.startsWith('audio/') || ['mp3', 'wav', 'm4a', 'ogg', 'aac', 'flac'].includes(ext);
  const isMediaVideo = tab.mimeType.startsWith('video/') || ['mp4', 'mov', 'webm', 'mkv', 'avi'].includes(ext);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setFallbackText(null);
    setBuffer(null);
    setMediaUrl(prev => { if (prev) URL.revokeObjectURL(prev); return null; });
    setKbTab(tab.kbTab || 'original');

    (async () => {
      try {
        if (tab.kind === 'text') {
          if (!cancelled) { setBuffer(null); setLoading(false); }
          return;
        }
        // 若请求的是解析正文或切片视图，跳过原件下载
        if (tab.kind === 'kb-document' && tab.documentId && (tab.kbTab === 'parsed' || tab.kbTab === 'chunks')) {
          if (!cancelled) setLoading(false);
          return;
        }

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
          setMediaUrl(URL.createObjectURL(blob));
          setLoading(false);
          return;
        }
        const ab = await blob.arrayBuffer();
        if (!cancelled) { setBuffer(ab); setLoading(false); }
      } catch (e) {
        // 纯文本或 URL 抓取的资料若无独立二进制原件，自动降级读取解析正文
        if (tab.kind === 'kb-document' && tab.documentId) {
          try {
            const res = await api.readDocument(tab.documentId);
            if (!cancelled && res.content) {
              setFallbackText(res.content);
              setLoading(false);
              return;
            }
          } catch { /* ignore */ }
        }
        if (!cancelled) { setLoading(false); setErrorText(e instanceof Error ? e.message : '读取文件内容失败'); }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [tab.key, tab.pluginFileId, tab.documentId, tab.kind]);

  const [errorText, setErrorText] = useState<string | null>(null);
  useEffect(() => { setErrorText(null); }, [tab.key]);

  useEffect(() => {
    return () => { if (mediaUrl) URL.revokeObjectURL(mediaUrl); };
  }, [mediaUrl]);

  useEffect(() => {
    if (!buffer || !(tab.mimeType.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(tab.title))) {
      setImageBlobUrl(prev => { if (prev) URL.revokeObjectURL(prev); return null; });
      return;
    }
    const url = URL.createObjectURL(new Blob([buffer], { type: tab.mimeType || 'image/png' }));
    setImageBlobUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [buffer, tab.mimeType, tab.title]);

  const refreshChunks = async () => {
    if (!tab.documentId) return;
    const list = await api.listDocumentChunks(tab.documentId);
    setChunks(list.map(c => ({ id: c.id, chunkIndex: c.chunkIndex, content: c.content, enabled: c.enabled !== false })));
  };

  useEffect(() => {
    if (tab.kind !== 'kb-document' || !tab.documentId || kbTab === 'original') return;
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
  }, [tab.kind, tab.documentId, kbTab]);

  // 切片列表自动滚动到引用定位的切片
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
      notifySuccess('切片已更新并重建索引');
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

  const kbSwitcher = tab.kind === 'kb-document' && (
    <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line bg-surface px-3">
      {([
        { id: 'original', label: '原版预览' },
        { id: 'parsed', label: '解析正文' },
        { id: 'chunks', label: '切片管理' },
      ] as const).map(item => (
        <button
          key={item.id}
          type="button"
          onClick={() => setKbTab(item.id)}
          className={cn('rounded-md px-2.5 py-1 text-caption font-medium transition-colors', kbTab === item.id ? 'bg-brand-soft text-brand-fg' : 'text-muted hover:bg-hover')}
        >
          {item.label}
        </button>
      ))}
    </div>
  );

  if (tab.kind === 'kb-document' && kbTab !== 'original') {
    return (
      <div className="flex h-full flex-col bg-canvas">
        {kbSwitcher}
        {kbSubLoading ? (
          <div className="flex flex-1 items-center justify-center"><Loader2 size={20} className="animate-spin text-brand" /></div>
        ) : kbTab === 'parsed' ? (
          <div className="flex-1 overflow-auto p-5"><MarkdownRenderer content={parsedContent || '（暂无解析正文）'} citations={[]} isStreaming={false} onCitationClick={() => {}} /></div>
        ) : (
          <div className="flex-1 space-y-3 overflow-auto p-4">
            <div className="flex items-center justify-between">
              <span className="text-caption text-muted">共 {chunks.length} 段切片（修改后会自动更新索引）</span>
              {canWriteTab ? <button type="button" onClick={() => setQaOpen(v => !v)} className="mc-btn mc-btn-secondary mc-btn-sm">{qaOpen ? '取消' : '新增问答切片'}</button> : <span className="text-caption text-muted">只读模式</span>}
            </div>
            {canWriteTab && qaOpen && (
              <div className="space-y-2 rounded-xl border border-line bg-surface p-3">
                <input value={qaQuestion} onChange={e => setQaQuestion(e.target.value)} placeholder="问题（如：保修期多久？）" className="h-8 w-full rounded-lg border border-line bg-canvas px-2.5 text-body-sm text-ink outline-none" />
                <textarea value={qaAnswer} onChange={e => setQaAnswer(e.target.value)} placeholder="标准答案" rows={3} className="w-full rounded-lg border border-line bg-canvas p-2 text-body-sm text-ink outline-none" />
                <div className="flex justify-end"><button type="button" onClick={() => void saveQaChunk()} className="mc-btn mc-btn-primary mc-btn-sm">保存问答切片</button></div>
              </div>
            )}
            {chunks.map(c => {
              const isHi = tab.highlightChunkIndex === c.chunkIndex;
              return (
                <div
                  key={c.id}
                  ref={isHi ? highlightRef : undefined}
                  className={cn('rounded-xl border p-3 text-body-sm leading-relaxed transition-all', isHi ? 'border-brand bg-brand-soft/25 ring-2 ring-brand/25' : 'border-line bg-surface')}
                >
                  <div className="mb-1.5 flex items-center justify-between text-caption text-muted">
                    <span className="font-medium text-ink">切片 #{c.chunkIndex + 1}{isHi ? ' · 引用出处' : ''}</span>
                    <div className="flex items-center gap-2">
                      <button type="button" disabled={!canWriteTab} onClick={() => void toggleChunk(c.id, c.enabled)} className={cn('rounded px-2 py-0.5', c.enabled ? 'bg-success-soft text-success' : 'bg-amber-500/15 text-amber-600', !canWriteTab && 'cursor-default opacity-80')}>{c.enabled ? '启用中' : '已停用'}</button>
                      {canWriteTab && <button type="button" onClick={() => { setEditingChunkId(editingChunkId === c.id ? null : c.id); setChunkEditDraft(c.content); }} className="text-brand-fg hover:underline">编辑</button>}
                    </div>
                  </div>
                  {editingChunkId === c.id ? (
                    <div className="space-y-2">
                      <textarea value={chunkEditDraft} onChange={e => setChunkEditDraft(e.target.value)} rows={5} className="w-full rounded-lg border border-line bg-canvas p-2 text-body-sm text-ink outline-none" />
                      <div className="flex justify-end gap-2"><button type="button" onClick={() => setEditingChunkId(null)} className="text-caption text-muted">取消</button><button type="button" onClick={() => void saveChunkEdit(c.id)} className="mc-btn mc-btn-primary mc-btn-sm">保存</button></div>
                    </div>
                  ) : (
                    <p className="whitespace-pre-wrap text-secondary">{c.content}</p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  const renderEngine = () => {
    if (loading) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-2.5 bg-[#f6f7fa] text-muted">
          <Loader2 size={24} className="animate-spin text-brand" />
          <p className="text-body-sm">正在加载文件…</p>
        </div>
      );
    }
    if (errorText) return <div className="flex h-full items-center justify-center p-8 text-center text-body-sm text-danger">{errorText}</div>;

    if (isMediaAudio && mediaUrl) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-6 bg-canvas p-8">
          <FileTypeIcon title={tab.title} mimeType={tab.mimeType} size={64} />
          <p className="max-w-full truncate text-body font-medium text-ink">{tab.title}</p>
          <audio src={mediaUrl} controls className="w-full max-w-sm" />
        </div>
      );
    }
    if (isMediaVideo && mediaUrl) {
      return <div className="flex h-full items-center justify-center bg-black p-3"><video src={mediaUrl} controls className="max-h-full max-w-full rounded-lg" /></div>;
    }

    if (tab.kind === 'text' || ['txt', 'json', 'py', 'ts', 'tsx', 'js', 'css', 'xml', 'yaml', 'yml'].includes(ext)) {
      return (
        <div className="h-full overflow-auto bg-white p-5">
          <pre className="font-mono text-[12.5px] leading-relaxed text-zinc-800">{textContent}</pre>
        </div>
      );
    }
    if (fallbackText !== null || ext === 'md' || ext === 'markdown') {
      return (
        <div className="h-full overflow-auto bg-white px-6 py-6">
          <MarkdownRenderer content={textContent} citations={[]} isStreaming={false} onCitationClick={() => {}} />
        </div>
      );
    }
    if (ext === 'html' || ext === 'htm') {
      return (
        <div className="flex h-full flex-col bg-white">
          <div className="flex h-9 shrink-0 items-center gap-2 border-b border-zinc-200 px-3 text-caption">
            <button type="button" onClick={() => setHtmlMode('preview')} className={cn('rounded px-2 py-1', htmlMode === 'preview' ? 'bg-brand-soft text-brand-fg' : 'text-zinc-500')}>网页预览</button>
            <button type="button" onClick={() => setHtmlMode('source')} className={cn('rounded px-2 py-1', htmlMode === 'source' ? 'bg-brand-soft text-brand-fg' : 'text-zinc-500')}>HTML 源码</button>
          </div>
          {htmlMode === 'preview' ? (
            <iframe title={tab.title} srcDoc={textContent} sandbox="allow-scripts" className="h-full w-full flex-1 border-0 bg-white" />
          ) : (
            <pre className="flex-1 overflow-auto p-4 font-mono text-[12px] text-zinc-800">{textContent}</pre>
          )}
        </div>
      );
    }
    if ((tab.mimeType.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg'].includes(ext)) && buffer) {
      return (
        <div className="flex h-full items-center justify-center overflow-auto bg-[#eceef2] p-4">
          <img src={imageBlobUrl || undefined} alt={tab.title} style={fitToWidth ? { maxWidth: '100%', maxHeight: '100%' } : { width: `${(imageNaturalWidth * zoomPercent) / 100 || undefined}px`, maxWidth: 'none' }} className="rounded-md object-contain shadow-lg" />
        </div>
      );
    }
    if (!buffer) return <div className="flex h-full items-center justify-center text-body-sm text-muted">无法读取文件内容</div>;

    if ((ext === 'pptx' || ext === 'docx' || ext === 'xlsx') && nativeMode && tab.kind === 'plugin-file' && tab.pluginFileId) {
      return <NativeEnhancedView fileId={tab.pluginFileId} onUnsupported={() => setNativeMode(false)} />;
    }
    if (ext === 'pptx') {
      return (
        <PptxWebPreview
          data={buffer}
          page={pptPage}
          onPageChange={setPptPage}
          onTotalPages={setPptTotal}
          zoomPercent={zoomPercent}
          fitToWidth={fitToWidth}
          layoutMode={pptLayoutMode}
          onLayoutModeChange={setPptLayoutMode}
        />
      );
    }
    if (ext === 'docx') {
      return <DocxWebPreview data={buffer} zoomPercent={zoomPercent} fitToWidth={fitToWidth} />;
    }
    if (ext === 'xlsx' || ext === 'xls' || ext === 'csv' || ext === 'tsv') {
      return <ExcelWebPreview data={buffer} />;
    }
    if (ext === 'pdf') {
      return (
        <PdfWebPreview
          data={new Uint8Array(buffer)}
          page={pdfPage}
          onPageChange={setPdfPage}
          onTotalPages={setPdfTotal}
          zoomPercent={zoomPercent}
          fitToWidth={fitToWidth}
        />
      );
    }
    return <div className="flex h-full items-center justify-center p-6 text-center text-body-sm text-muted">暂不支持预览此格式（.{ext}），可点击右上角下载按钮下载到本机查看。</div>;
  };

  return (
    <div className="flex h-full flex-col">
      {tab.kind === 'kb-document' && kbSwitcher}
      <div className="min-h-0 flex-1"><Suspense fallback={<EngineFallback />}>{renderEngine()}</Suspense></div>
    </div>
  );
}

export function GlobalPreviewDock() {
  const { _surfaceProps, openPreview } = useGlobalPreview();
  return <GlobalPreviewSurface {..._surfaceProps} onOpenPreview={openPreview} />;
}
