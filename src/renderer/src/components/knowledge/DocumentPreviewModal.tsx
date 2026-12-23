import { AnimatePresence, motion } from 'framer-motion';
import {
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Image as ImageIcon,
  Layers,
  Loader2,
  Maximize2,
  RefreshCw,
  RotateCw,
  WrapText,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import { MODAL_BACKDROP_VARIANTS, MODAL_PANEL_VARIANTS } from '../../lib/motion';
import type { KnowledgeDocument, KnowledgeGalleryImage } from '../../types/workspace';
import { FileTypeIcon, getFileTypeLabel, resolveFileIconKind, type FileIconKind } from '../icons/FileTypeIcon';
import { MarkdownRenderer } from '../ui/MarkdownRenderer';

export type DocumentPreviewTab = 'preview' | 'content' | 'chunks';

interface DocumentPreviewModalProps {
  document: KnowledgeDocument | null;
  activeTab: DocumentPreviewTab;
  onTabChange: (tab: DocumentPreviewTab) => void;
  onClose: () => void;
  readerContent: string;
  readerLoading: boolean;
  readerError: string | null;
  onReloadReader: (docId: string) => void;
  onDownloadDocument: (doc: KnowledgeDocument) => void;
  onRefreshUrlDocument?: (doc: KnowledgeDocument) => void;
  isRefreshingUrl?: boolean;
  canWrite: boolean;
  chunksPanel: ReactNode;
}

interface LoadedDocImage {
  image: KnowledgeGalleryImage;
  url: string;
}

const IMAGE_PLACEHOLDER_PATTERN = /\[图片\s*#(\d+)(?:[：:]\s*([^\]]*))?\]/gu;
const MAX_CSV_PREVIEW_ROWS = 1500;

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** 解析标准 RFC-4180 CSV 文本（兼容引号内逗号、换行与双引号转义）。 */
function parseCsvRows(input: string, maxRows = MAX_CSV_PREVIEW_ROWS): { rows: string[][]; truncated: boolean } {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  const text = input.replace(/^\uFEFF/u, '');

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell);
      cell = '';
      if (row.length > 1 || row[0] !== '') {
        rows.push(row);
        if (rows.length >= maxRows) {
          return { rows, truncated: i < text.length - 1 };
        }
      }
      row = [];
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return { rows, truncated: false };
}

function needsBinarySourceForPreview(kind: FileIconKind): boolean {
  return (
    kind === 'pdf'
    || kind === 'image'
    || kind === 'audio'
    || kind === 'video'
    || kind === 'csv'
    || kind === 'json'
    || kind === 'code'
    || kind === 'html'
  );
}

/** 渲染带内嵌图自动还原的正文（自动将 `[图片 #N：说明]` 替换为真实插图，未内联的插图统一展示在文末）。 */
function RichDocumentContent({
  content,
  images,
  imagesLoading,
  onZoomImage,
}: {
  content: string;
  images: LoadedDocImage[];
  imagesLoading: boolean;
  onZoomImage: (src: string, title?: string) => void;
}) {
  const imageByIndex = useMemo(() => {
    const map = new Map<number, LoadedDocImage>();
    for (const item of images) {
      map.set(item.image.imageIndex, item);
    }
    return map;
  }, [images]);

  const { segments, referencedIndices } = useMemo(() => {
    const nextSegments: Array<
      | { type: 'markdown'; text: string }
      | { type: 'image'; index: number; caption?: string }
    > = [];
    const seen = new Set<number>();
    let lastIndex = 0;
    const regex = new RegExp(IMAGE_PLACEHOLDER_PATTERN.source, 'gu');
    let match: RegExpExecArray | null = regex.exec(content);

    while (match !== null) {
      if (match.index > lastIndex) {
        const chunk = content.slice(lastIndex, match.index);
        if (chunk.trim()) nextSegments.push({ type: 'markdown', text: chunk });
      }
      const idx = Number.parseInt(match[1] ?? '', 10);
      const caption = match[2]?.trim() || undefined;
      if (Number.isFinite(idx) && imageByIndex.has(idx)) {
        seen.add(idx);
        nextSegments.push({ type: 'image', index: idx, caption });
      } else {
        // 占位符没有对应提取图时，保留原文本以免信息丢失
        nextSegments.push({ type: 'markdown', text: match[0] });
      }
      lastIndex = match.index + match[0].length;
      match = regex.exec(content);
    }

    if (lastIndex < content.length) {
      const tail = content.slice(lastIndex);
      if (tail.trim()) nextSegments.push({ type: 'markdown', text: tail });
    }
    if (nextSegments.length === 0 && content.trim()) {
      nextSegments.push({ type: 'markdown', text: content });
    }
    return { segments: nextSegments, referencedIndices: seen };
  }, [content, imageByIndex]);

  const unreferencedImages = useMemo(
    () => images.filter(item => !referencedIndices.has(item.image.imageIndex)),
    [images, referencedIndices],
  );

  return (
    <div className="space-y-4">
      {segments.map((segment, idx) => {
        if (segment.type === 'markdown') {
          return (
            <div key={`md-${idx}`} className="max-w-none text-body-sm leading-7 text-ink">
              <MarkdownRenderer content={segment.text} />
            </div>
          );
        }
        const loaded = imageByIndex.get(segment.index);
        if (!loaded) return null;
        const caption = segment.caption || loaded.image.caption || `图 ${segment.index}`;
        return (
          <figure
            key={`img-${segment.index}-${idx}`}
            className="my-4 overflow-hidden rounded-xl border border-line bg-subtle/40 p-3"
          >
            <button
              type="button"
              onClick={() => onZoomImage(loaded.url, caption)}
              className="group relative mx-auto block max-w-full overflow-hidden rounded-lg"
              title="点击放大查看"
            >
              <img
                src={loaded.url}
                alt={caption}
                className="mx-auto max-h-[460px] w-auto max-w-full rounded-lg object-contain transition-transform duration-200 group-hover:scale-[1.01]"
              />
              <span className="pointer-events-none absolute right-2 top-2 inline-flex h-7 w-7 items-center justify-center rounded-lg bg-black/55 text-white opacity-0 transition-opacity group-hover:opacity-100">
                <Maximize2 size={13} />
              </span>
            </button>
            <figcaption className="mt-2 text-center text-caption text-muted">
              {caption}
              {loaded.image.pageNumber ? ` · 第 ${loaded.image.pageNumber} 页` : ''}
            </figcaption>
          </figure>
        );
      })}

      {/* 对于 PDF / DOCX 等正文里不含 `[图片 #N]` 占位符的文档，在文末展示所有提取出的内嵌插图 */}
      {unreferencedImages.length > 0 && (
        <section className="mt-6 border-t border-line pt-5">
          <div className="mb-3 flex items-center gap-1.5 text-body-sm font-semibold text-ink">
            <ImageIcon size={14} className="text-secondary" />
            <span>文档内嵌图片（{unreferencedImages.length} 张）</span>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {unreferencedImages.map((item) => {
              const caption = item.image.caption || `图片 #${item.image.imageIndex}`;
              return (
                <button
                  key={item.image.id}
                  type="button"
                  onClick={() => onZoomImage(item.url, caption)}
                  className="group flex flex-col overflow-hidden rounded-xl border border-line bg-subtle/40 text-left transition-colors hover:border-line-strong"
                >
                  <div className="flex h-48 w-full items-center justify-center overflow-hidden bg-subtle/70 p-2">
                    <img
                      src={item.url}
                      alt={caption}
                      className="max-h-full max-w-full rounded-md object-contain transition-transform duration-200 group-hover:scale-[1.02]"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 border-t border-line/70 px-3 py-2 text-caption text-muted">
                    <span className="truncate text-secondary">{caption}</span>
                    {item.image.pageNumber && <span className="shrink-0">第 {item.image.pageNumber} 页</span>}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {imagesLoading && images.length === 0 && (
        <div className="flex items-center gap-1.5 text-caption text-muted">
          <Loader2 size={12} className="animate-spin" />
          <span>正在加载文档内嵌图片…</span>
        </div>
      )}
    </div>
  );
}

/** 等宽代码 / JSON / 文本源码视图（带行号、换行切换和一键复制）。 */
function CodeTextPreview({
  text,
  languageLabel,
  isJson = false,
}: {
  text: string;
  languageLabel: string;
  isJson?: boolean;
}) {
  const [prettyJson, setPrettyJson] = useState(true);
  const [softWrap, setSoftWrap] = useState(true);
  const [copied, setCopied] = useState(false);

  const formatted = useMemo(() => {
    if (!isJson || !prettyJson) return text;
    try {
      return JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      return text;
    }
  }, [isJson, prettyJson, text]);

  const lines = useMemo(() => formatted.split(/\r?\n/u), [formatted]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(formatted);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // 忽略剪贴板受限环境
    }
  };

  return (
    <div className="mx-auto flex h-full w-full max-w-[1040px] flex-col p-4 sm:p-6">
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-xs">
        <div className="flex items-center justify-between gap-2 border-b border-line bg-subtle/50 px-3.5 py-2 text-caption text-muted">
          <div className="flex items-center gap-2">
            <Code2 size={13.5} className="text-secondary" />
            <span className="font-medium text-ink">{languageLabel}</span>
            <span>·</span>
            <span className="tabular-nums">{lines.length} 行</span>
          </div>
          <div className="flex items-center gap-1.5">
            {isJson && (
              <button
                type="button"
                onClick={() => setPrettyJson(v => !v)}
                className="inline-flex h-7 items-center rounded-md border border-line bg-surface px-2 text-caption text-secondary transition-colors hover:bg-hover hover:text-ink"
              >
                {prettyJson ? '原始文本' : '格式化 JSON'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setSoftWrap(v => !v)}
              className={cn(
                'inline-flex h-7 items-center gap-1 rounded-md border px-2 text-caption transition-colors',
                softWrap
                  ? 'border-line-strong bg-active text-ink'
                  : 'border-line bg-surface text-secondary hover:bg-hover hover:text-ink',
              )}
            >
              <WrapText size={12} />
              <span>自动换行</span>
            </button>
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-surface px-2 text-caption text-secondary transition-colors hover:bg-hover hover:text-ink"
            >
              {copied ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
              <span>{copied ? '已复制' : '复制'}</span>
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-3 font-mono text-[12.5px] leading-6 text-ink">
          <table className="w-full border-collapse">
            <tbody>
              {lines.map((line, index) => (
                <tr key={index} className="hover:bg-hover/40">
                  <td className="w-11 select-none pr-3 text-right align-top text-[11px] tabular-nums text-muted/70">
                    {index + 1}
                  </td>
                  <td className={cn('align-top', softWrap ? 'whitespace-pre-wrap break-all' : 'whitespace-pre')}>
                    {line || ' '}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/** 百度网盘风格居中大画布多格式文档预览弹窗。 */
export function DocumentPreviewModal({
  document: doc,
  activeTab,
  onTabChange,
  onClose,
  readerContent,
  readerLoading,
  readerError,
  onReloadReader,
  onDownloadDocument,
  onRefreshUrlDocument,
  isRefreshingUrl = false,
  canWrite,
  chunksPanel,
}: DocumentPreviewModalProps) {
  const fileKind = useMemo<FileIconKind>(
    () => (doc ? resolveFileIconKind({ mimeType: doc.mimeType, sourceType: doc.sourceType, title: doc.title }) : 'text'),
    [doc],
  );
  const fileLabel = useMemo(
    () => (doc ? getFileTypeLabel({ kind: fileKind }) : '文本'),
    [doc, fileKind],
  );

  // 原件二进制 / 文本 / Word HTML / Excel / PPT 预览状态
  const [sourceBlobUrl, setSourceBlobUrl] = useState<string | null>(null);
  const [sourceText, setSourceText] = useState<string | null>(null);
  const [docxHtml, setDocxHtml] = useState<string | null>(null);
  const [xlsxSheets, setXlsxSheets] = useState<Array<{
    name: string;
    totalRows: number;
    totalCols: number;
    truncated: boolean;
    rows: string[][];
    merges: Array<{ row: number; col: number; rowSpan: number; colSpan: number }>;
  }> | null>(null);
  const [activeSheetIndex, setActiveSheetIndex] = useState(0);
  const [pptxSlides, setPptxSlides] = useState<Array<{
    slideNumber: number;
    title: string;
    paragraphs: Array<{ text: string; level: number }>;
    tables: string[][][];
    notes: string;
    images: Array<{ mimeType: string; dataUrl: string }>;
  }> | null>(null);
  const [nativeLoading, setNativeLoading] = useState(false);
  const [nativeError, setNativeError] = useState<string | null>(null);
  const [nativeReloadTick, setNativeReloadTick] = useState(0);

  // HTML 预览切换（安全渲染 vs 源码）
  const [htmlMode, setHtmlMode] = useState<'render' | 'source'>('render');

  // 图片原件缩放与旋转
  const [imageZoom, setImageZoom] = useState(1);
  const [imageRotation, setImageRotation] = useState(0);

  // 文档提取出的内嵌图片
  const [docImages, setDocImages] = useState<LoadedDocImage[]>([]);
  const [docImagesLoading, setDocImagesLoading] = useState(false);
  const [showPdfImagesBar, setShowPdfImagesBar] = useState(false);

  // 内嵌图片点击放大浮层
  const [zoomedImage, setZoomedImage] = useState<{ src: string; title?: string } | null>(null);

  const blobUrlRef = useRef<string | null>(null);
  const docImageUrlsRef = useRef<string[]>([]);

  const revokeSourceBlobUrl = useCallback(() => {
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
  }, []);

  const revokeDocImageUrls = useCallback(() => {
    for (const url of docImageUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    docImageUrlsRef.current = [];
  }, []);

  // 文档切换时重置局部状态
  useEffect(() => {
    setImageZoom(1);
    setImageRotation(0);
    setHtmlMode('render');
    setShowPdfImagesBar(false);
    setActiveSheetIndex(0);
    setZoomedImage(null);
  }, [doc?.id]);

  // Esc 快捷键：先关闭图片放大层，再关闭文档预览弹窗
  useEffect(() => {
    if (!doc) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (zoomedImage) {
        setZoomedImage(null);
      } else {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [doc, onClose, zoomedImage]);

  // 1. 加载文档内嵌插图（供 Markdown / 解析正文内联显示 & PDF 插图栏使用）
  useEffect(() => {
    revokeDocImageUrls();
    setDocImages([]);
    if (!doc) return;
    const controller = new AbortController();
    let active = true;
    setDocImagesLoading(true);
    (async () => {
      try {
        const list = await api.listDocumentImages(doc.id);
        if (!active || list.length === 0) return;
        const loaded: LoadedDocImage[] = [];
        for (const image of list) {
          if (controller.signal.aborted) break;
          try {
            const blob = await api.downloadGalleryImage(image, controller.signal);
            if (!active) break;
            const url = URL.createObjectURL(blob);
            docImageUrlsRef.current.push(url);
            loaded.push({ image, url });
          } catch {
            // 单张插图加载失败不影响文档整体阅读
          }
        }
        if (active) setDocImages(loaded);
      } catch {
        // 忽略无提取图或接口异常
      } finally {
        if (active) setDocImagesLoading(false);
      }
    })();
    return () => {
      active = false;
      controller.abort();
      revokeDocImageUrls();
    };
  }, [doc, revokeDocImageUrls]);

  // 2. 按需加载原件预览资源（PDF / Word / Excel / PPT / 图片 / 音频 / 视频 / CSV / JSON / 代码 / HTML）
  useEffect(() => {
    revokeSourceBlobUrl();
    setSourceBlobUrl(null);
    setSourceText(null);
    setDocxHtml(null);
    setXlsxSheets(null);
    setPptxSlides(null);
    setNativeError(null);
    if (!doc || activeTab !== 'preview') return;

    const controller = new AbortController();
    let active = true;

    if (fileKind === 'docx') {
      setNativeLoading(true);
      api.getDocxPreviewHtml(doc.id)
        .then((res) => {
          if (!active) return;
          setDocxHtml(res.html);
        })
        .catch((error) => {
          if (!active || controller.signal.aborted) return;
          setNativeError(error instanceof Error ? error.message : 'Word 原件预览加载失败');
        })
        .finally(() => {
          if (active) setNativeLoading(false);
        });
      return () => {
        active = false;
        controller.abort();
      };
    }

    if (fileKind === 'excel') {
      setNativeLoading(true);
      api.getXlsxPreview(doc.id)
        .then((res) => {
          if (!active) return;
          setXlsxSheets(res.sheets);
          setActiveSheetIndex(0);
        })
        .catch((error) => {
          if (!active || controller.signal.aborted) return;
          setNativeError(error instanceof Error ? error.message : 'Excel 预览加载失败');
        })
        .finally(() => {
          if (active) setNativeLoading(false);
        });
      return () => {
        active = false;
        controller.abort();
      };
    }

    if (fileKind === 'ppt') {
      setNativeLoading(true);
      api.getPptxPreview(doc.id)
        .then((res) => {
          if (!active) return;
          setPptxSlides(res.slides);
        })
        .catch((error) => {
          if (!active || controller.signal.aborted) return;
          setNativeError(error instanceof Error ? error.message : 'PPT 预览加载失败');
        })
        .finally(() => {
          if (active) setNativeLoading(false);
        });
      return () => {
        active = false;
        controller.abort();
      };
    }

    if (!needsBinarySourceForPreview(fileKind)) {
      return;
    }

    setNativeLoading(true);
    api.downloadDocumentSource(doc.id, undefined, controller.signal)
      .then(async (blob) => {
        if (!active) return;
        if (fileKind === 'csv' || fileKind === 'json' || fileKind === 'code' || fileKind === 'html') {
          const text = await blob.text();
          if (active) setSourceText(text);
          return;
        }
        // 为 PDF 显式指定 application/pdf MIME，确保浏览器/Electron iframe 原生内联渲染
        const typedBlob = fileKind === 'pdf'
          ? new Blob([blob], { type: 'application/pdf' })
          : blob;
        const url = URL.createObjectURL(typedBlob);
        blobUrlRef.current = url;
        setSourceBlobUrl(url);
      })
      .catch((error) => {
        if (!active || controller.signal.aborted) return;
        setNativeError(error instanceof Error ? error.message : '原件加载失败');
      })
      .finally(() => {
        if (active) setNativeLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
      revokeSourceBlobUrl();
    };
  }, [activeTab, doc, fileKind, nativeReloadTick, revokeSourceBlobUrl]);

  const csvData = useMemo(() => {
    if (fileKind !== 'csv') return null;
    const raw = sourceText ?? readerContent;
    if (!raw.trim()) return null;
    return parseCsvRows(raw);
  }, [fileKind, readerContent, sourceText]);

  const handleDocxContentClick = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (target?.tagName === 'IMG') {
      const img = target as HTMLImageElement;
      if (img.src) {
        setZoomedImage({ src: img.src, title: img.alt || doc?.title });
      }
    }
  };

  if (!doc || typeof window === 'undefined') return null;

  const renderNativePreview = () => {
    // 加载态
    if (nativeLoading) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-2.5 text-body-sm text-muted">
          <Loader2 size={20} className="animate-spin text-secondary" />
          <span>正在准备 {fileLabel} 预览…</span>
        </div>
      );
    }

    // 1. PDF 原生预览（完整保留排版、矢量文字、缩放、目录与所有内嵌图表）
    if (fileKind === 'pdf') {
      if (sourceBlobUrl) {
        return (
          <div className="relative flex h-full w-full flex-col bg-subtle/40">
            <iframe
              src={`${sourceBlobUrl}#toolbar=1&navpanes=0&view=FitH`}
              title={doc.title}
              className="min-h-0 w-full flex-1 border-0 bg-subtle"
            />
            {docImages.length > 0 && (
              <div className="border-t border-line bg-surface">
                <button
                  type="button"
                  onClick={() => setShowPdfImagesBar(v => !v)}
                  className="flex w-full items-center justify-between px-4 py-2 text-label text-secondary transition-colors hover:bg-hover/60 hover:text-ink"
                >
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <ImageIcon size={13.5} />
                    <span>本文已提取 {docImages.length} 张内嵌插图</span>
                  </span>
                  <span className="text-caption text-muted">{showPdfImagesBar ? '收起' : '展开查看'}</span>
                </button>
                {showPdfImagesBar && (
                  <div className="flex gap-2.5 overflow-x-auto border-t border-line/70 px-4 py-2.5">
                    {docImages.map((item) => {
                      const caption = item.image.caption || `第 ${item.image.pageNumber ?? '?'} 页 · 图 #${item.image.imageIndex}`;
                      return (
                        <button
                          key={item.image.id}
                          type="button"
                          onClick={() => setZoomedImage({ src: item.url, title: caption })}
                          className="group relative h-20 w-28 shrink-0 overflow-hidden rounded-lg border border-line bg-subtle/60 transition-colors hover:border-line-strong"
                          title={caption}
                        >
                          <img src={item.url} alt={caption} className="h-full w-full object-contain p-1" />
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      }
      // PDF 原件缺失时回退展示解析正文 + 提示
      return (
        <div className="h-full overflow-y-auto px-4 py-6 sm:px-8">
          <div className="mx-auto max-w-[820px] space-y-4">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-4 py-2.5 text-label text-amber-800 dark:text-amber-300">
              <span>{nativeError || '未能读取 PDF 原件，当前展示已解析的全文与提取图片。'}</span>
              <button
                type="button"
                onClick={() => setNativeReloadTick(t => t + 1)}
                className="shrink-0 rounded-md px-2 py-1 font-medium hover:bg-amber-500/10"
              >
                重试原件
              </button>
            </div>
            {readerContent ? (
              <div className="rounded-xl border border-line bg-surface px-6 py-7 shadow-xs">
                <RichDocumentContent
                  content={readerContent}
                  images={docImages}
                  imagesLoading={docImagesLoading}
                  onZoomImage={(src, title) => setZoomedImage({ src, title })}
                />
              </div>
            ) : (
              <p className="py-12 text-center text-body-sm text-muted">暂无可预览内容。</p>
            )}
          </div>
        </div>
      );
    }

    // 2. Word (.docx) HTML 富图文还原预览（含表格、标题与内嵌图片）
    if (fileKind === 'docx') {
      if (docxHtml !== null) {
        const docxInlineImgCount = (docxHtml.match(/<img\b/giu) ?? []).length;
        const shouldShowExtractedDocxImages = docImages.length > docxInlineImgCount;
        return (
          <div className="h-full overflow-y-auto bg-subtle/35 px-4 py-6 sm:px-8">
            <div className="mx-auto max-w-[840px] rounded-xl border border-line bg-surface px-7 py-8 shadow-xs sm:px-11 sm:py-10">
              <div
                onClick={handleDocxContentClick}
                className={cn(
                  'text-body-sm leading-7 text-ink',
                  '[&_h1]:mb-4 [&_h1]:mt-6 [&_h1]:text-xl [&_h1]:font-semibold [&_h1]:text-ink [&_h1:first-child]:mt-0',
                  '[&_h2]:mb-3 [&_h2]:mt-5 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-ink',
                  '[&_h3]:mb-2 [&_h3]:mt-4 [&_h3]:text-base [&_h3]:font-semibold [&_h3]:text-ink',
                  '[&_p]:my-2.5 [&_p]:break-words',
                  '[&_ul]:my-2.5 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-2.5 [&_ol]:list-decimal [&_ol]:pl-6 [&_li]:my-1',
                  '[&_table]:my-4 [&_table]:w-full [&_table]:border-collapse [&_table]:overflow-x-auto [&_table]:text-label',
                  '[&_th]:border [&_th]:border-line [&_th]:bg-subtle/70 [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_th]:font-semibold',
                  '[&_td]:border [&_td]:border-line [&_td]:px-3 [&_td]:py-2 [&_td]:align-top',
                  '[&_img]:mx-auto [&_img]:my-4 [&_img]:block [&_img]:max-h-[520px] [&_img]:max-w-full [&_img]:cursor-zoom-in [&_img]:rounded-lg [&_img]:border [&_img]:border-line/70 [&_img]:object-contain',
                  '[&_a]:text-sky-600 [&_a]:underline dark:[&_a]:text-sky-400',
                )}
                dangerouslySetInnerHTML={{ __html: docxHtml }}
              />

              {/* 若 Word 含浮动层/VML/WPS 图形或未内联引用的 media 图片，自动在文末完整补充渲染 */}
              {shouldShowExtractedDocxImages && (
                <section className="mt-7 border-t border-line pt-5">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-body-sm font-semibold text-ink">
                      <ImageIcon size={14} className="text-secondary" />
                      <span>文档内嵌插图（{docImages.length} 张）</span>
                    </div>
                    {docxInlineImgCount > 0 && (
                      <span className="text-caption text-muted">已补充浮动/特殊排版中的图片</span>
                    )}
                  </div>
                  <div className="space-y-4">
                    {docImages.map((item) => {
                      const caption = item.image.caption || `图 ${item.image.imageIndex}`;
                      return (
                        <figure
                          key={item.image.id}
                          className="overflow-hidden rounded-xl border border-line bg-subtle/40 p-3"
                        >
                          <button
                            type="button"
                            onClick={() => setZoomedImage({ src: item.url, title: caption })}
                            className="group relative mx-auto block max-w-full overflow-hidden rounded-lg"
                            title="点击放大查看"
                          >
                            <img
                              src={item.url}
                              alt={caption}
                              className="mx-auto max-h-[480px] w-auto max-w-full rounded-lg object-contain transition-transform duration-200 group-hover:scale-[1.01]"
                            />
                            <span className="pointer-events-none absolute right-2 top-2 inline-flex h-7 w-7 items-center justify-center rounded-lg bg-black/55 text-white opacity-0 transition-opacity group-hover:opacity-100">
                              <Maximize2 size={13} />
                            </span>
                          </button>
                          <figcaption className="mt-2 text-center text-caption text-muted">
                            {caption}
                          </figcaption>
                        </figure>
                      );
                    })}
                  </div>
                </section>
              )}

              {docImagesLoading && docxInlineImgCount === 0 && docImages.length === 0 && (
                <div className="mt-5 flex items-center gap-1.5 border-t border-line pt-4 text-caption text-muted">
                  <Loader2 size={12} className="animate-spin" />
                  <span>正在加载文档内嵌图片…</span>
                </div>
              )}
            </div>
          </div>
        );
      }
      // Word 预览失败时自动降级到解析正文 + 提取出的插图
      return (
        <div className="h-full overflow-y-auto px-4 py-6 sm:px-8">
          <div className="mx-auto max-w-[820px] space-y-4">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-4 py-2.5 text-label text-amber-800 dark:text-amber-300">
              <span>{nativeError || '未能转换 Word 原件排版，当前展示已解析正文与插图。'}</span>
              <button
                type="button"
                onClick={() => setNativeReloadTick(t => t + 1)}
                className="shrink-0 rounded-md px-2 py-1 font-medium hover:bg-amber-500/10"
              >
                重试
              </button>
            </div>
            <div className="rounded-xl border border-line bg-surface px-6 py-7 shadow-xs">
              <RichDocumentContent
                content={readerContent || '暂无解析内容。'}
                images={docImages}
                imagesLoading={docImagesLoading}
                onZoomImage={(src, title) => setZoomedImage({ src, title })}
              />
            </div>
          </div>
        </div>
      );
    }

    // 2.5 Excel (.xlsx) 多工作表表格预览（保留真实合并单元格 + 底部 Sheet 切换 + 内嵌插图）
    if (fileKind === 'excel') {
      if (xlsxSheets && xlsxSheets.length > 0) {
        const currentSheet = xlsxSheets[Math.min(activeSheetIndex, xlsxSheets.length - 1)]!;
        const mergeMasterMap = new Map<string, { rowSpan: number; colSpan: number }>();
        const coveredCells = new Set<string>();
        for (const m of currentSheet.merges) {
          mergeMasterMap.set(`${m.row}:${m.col}`, { rowSpan: m.rowSpan, colSpan: m.colSpan });
          for (let r = m.row; r < m.row + m.rowSpan; r += 1) {
            for (let c = m.col; c < m.col + m.colSpan; c += 1) {
              if (r !== m.row || c !== m.col) coveredCells.add(`${r}:${c}`);
            }
          }
        }
        const colCount = currentSheet.rows[0]?.length ?? 0;
        const colLetter = (idx: number): string => {
          let n = idx + 1;
          let label = '';
          while (n > 0) {
            const rem = (n - 1) % 26;
            label = String.fromCharCode(65 + rem) + label;
            n = Math.floor((n - 1) / 26);
          }
          return label;
        };

        return (
          <div className="flex h-full flex-col bg-subtle/35">
            <div className="flex items-center justify-between border-b border-line bg-surface/80 px-4 py-2 text-caption text-muted">
              <span className="tabular-nums">
                工作表「{currentSheet.name}」· {currentSheet.totalRows} 行 × {currentSheet.totalCols} 列
                {currentSheet.truncated ? '（已按预览上限展示前 300 行）' : ''}
              </span>
              {docImages.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowPdfImagesBar(v => !v)}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-caption font-medium text-secondary hover:bg-hover hover:text-ink"
                >
                  <ImageIcon size={12.5} />
                  <span>{showPdfImagesBar ? '收起内嵌图' : `查看 ${docImages.length} 张内嵌图`}</span>
                </button>
              )}
            </div>

            {showPdfImagesBar && docImages.length > 0 && (
              <div className="flex gap-2.5 overflow-x-auto border-b border-line bg-surface px-4 py-2.5">
                {docImages.map((item) => {
                  const caption = item.image.caption || `表格插图 #${item.image.imageIndex}`;
                  return (
                    <button
                      key={item.image.id}
                      type="button"
                      onClick={() => setZoomedImage({ src: item.url, title: caption })}
                      className="h-20 w-28 shrink-0 overflow-hidden rounded-lg border border-line bg-subtle/60 transition-colors hover:border-line-strong"
                      title={caption}
                    >
                      <img src={item.url} alt={caption} className="h-full w-full object-contain p-1" />
                    </button>
                  );
                })}
              </div>
            )}

            <div className="min-h-0 flex-1 overflow-auto bg-surface">
              <table className="w-max min-w-full border-collapse text-left text-label">
                <thead className="sticky top-0 z-10 bg-subtle text-muted shadow-[0_1px_0_0_var(--color-line)]">
                  <tr>
                    <th className="w-11 border-r border-line bg-subtle px-2 py-1.5 text-center text-micro font-medium">
                      #
                    </th>
                    {Array.from({ length: colCount }).map((_, cIdx) => (
                      <th
                        key={cIdx}
                        className="min-w-[84px] border-r border-line px-3 py-1.5 text-center text-micro font-semibold last:border-r-0"
                      >
                        {colLetter(cIdx)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/80">
                  {currentSheet.rows.map((row, rIdx) => (
                    <tr key={rIdx} className={cn(rIdx === 0 ? 'bg-subtle/40 font-medium text-ink' : 'hover:bg-hover/35')}>
                      <td className="border-r border-line/80 bg-subtle/40 px-2 py-1.5 text-right text-micro tabular-nums text-muted">
                        {rIdx + 1}
                      </td>
                      {row.map((cellText, cIdx) => {
                        const key = `${rIdx}:${cIdx}`;
                        if (coveredCells.has(key)) return null;
                        const span = mergeMasterMap.get(key);
                        return (
                          <td
                            key={cIdx}
                            rowSpan={span?.rowSpan}
                            colSpan={span?.colSpan}
                            className={cn(
                              'max-w-[340px] break-words border-r border-line/70 px-3 py-1.5 align-middle text-secondary last:border-r-0',
                              span && (span.colSpan > 1 || span.rowSpan > 1) && 'bg-subtle/25 font-medium text-ink',
                              rIdx === 0 && 'text-ink',
                            )}
                          >
                            {cellText}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* 底部 Excel 风格工作表标签栏 */}
            <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-t border-line bg-subtle/70 px-3 py-1.5">
              {xlsxSheets.map((sheet, idx) => (
                <button
                  key={`${sheet.name}-${idx}`}
                  type="button"
                  onClick={() => setActiveSheetIndex(idx)}
                  className={cn(
                    'inline-flex h-7 shrink-0 items-center rounded-md px-3 text-caption transition-colors',
                    idx === activeSheetIndex
                      ? 'border border-line bg-surface font-semibold text-ink shadow-xs'
                      : 'text-secondary hover:bg-hover hover:text-ink',
                  )}
                >
                  {sheet.name}
                </button>
              ))}
            </div>
          </div>
        );
      }
      return (
        <div className="h-full overflow-y-auto px-4 py-6 sm:px-8">
          <div className="mx-auto max-w-[840px] space-y-4">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-4 py-2.5 text-label text-amber-800 dark:text-amber-300">
              <span>{nativeError || '未能加载 Excel 表格视图，当前展示智能解析后的结构化内容。'}</span>
              <button
                type="button"
                onClick={() => setNativeReloadTick(t => t + 1)}
                className="shrink-0 rounded-md px-2 py-1 font-medium hover:bg-amber-500/10"
              >
                重试
              </button>
            </div>
            <div className="rounded-xl border border-line bg-surface px-6 py-7 shadow-xs">
              <RichDocumentContent
                content={readerContent || '暂无解析内容。'}
                images={docImages}
                imagesLoading={docImagesLoading}
                onZoomImage={(src, title) => setZoomedImage({ src, title })}
              />
            </div>
          </div>
        </div>
      );
    }

    // 2.6 PowerPoint (.pptx) 幻灯片卡片预览（含页码、要点、表格、本页图片与演讲者备注）
    if (fileKind === 'ppt') {
      if (pptxSlides && pptxSlides.length > 0) {
        return (
          <div className="h-full overflow-y-auto bg-subtle/45 px-4 py-6 sm:px-8">
            <div className="mx-auto max-w-[880px] space-y-5">
              {pptxSlides.map((slide) => (
                <section
                  key={slide.slideNumber}
                  className="overflow-hidden rounded-2xl border border-line bg-surface shadow-xs"
                >
                  <div className="flex items-center justify-between gap-3 border-b border-line/80 bg-subtle/40 px-5 py-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="inline-flex h-6 min-w-[28px] shrink-0 items-center justify-center rounded-md bg-ink px-1.5 text-caption font-semibold tabular-nums text-canvas">
                        {slide.slideNumber}
                      </span>
                      <h3 className="truncate text-body font-semibold text-ink">
                        {slide.title || `第 ${slide.slideNumber} 页`}
                      </h3>
                    </div>
                    <span className="shrink-0 text-micro tabular-nums text-muted">
                      {slide.slideNumber} / {pptxSlides.length}
                    </span>
                  </div>

                  <div className="space-y-4 px-6 py-5">
                    {slide.paragraphs.length > 0 && (
                      <ul className="space-y-2 text-body-sm leading-6 text-ink">
                        {slide.paragraphs.map((p, idx) => (
                          <li
                            key={idx}
                            style={{ paddingLeft: `${p.level * 18}px` }}
                            className="flex items-start gap-2"
                          >
                            <span className="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-full bg-secondary/60" />
                            <span className="min-w-0 flex-1 break-words">{p.text}</span>
                          </li>
                        ))}
                      </ul>
                    )}

                    {slide.tables.map((table, tIdx) => (
                      <div key={tIdx} className="overflow-x-auto rounded-lg border border-line">
                        <table className="w-full border-collapse text-left text-label">
                          <tbody>
                            {table.map((row, rIdx) => (
                              <tr
                                key={rIdx}
                                className={cn(
                                  'border-b border-line/80 last:border-b-0',
                                  rIdx === 0 && 'bg-subtle/60 font-semibold text-ink',
                                )}
                              >
                                {row.map((cell, cIdx) => (
                                  <td key={cIdx} className="border-r border-line/70 px-3 py-2 last:border-r-0">
                                    {cell}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ))}

                    {slide.images.length > 0 && (
                      <div className={cn('grid gap-3', slide.images.length > 1 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1')}>
                        {slide.images.map((img, iIdx) => (
                          <button
                            key={iIdx}
                            type="button"
                            onClick={() =>
                              setZoomedImage({
                                src: img.dataUrl,
                                title: `第 ${slide.slideNumber} 页${slide.title ? ` · ${slide.title}` : ''}`,
                              })
                            }
                            className="group relative flex items-center justify-center overflow-hidden rounded-xl border border-line bg-subtle/40 p-2.5"
                            title="点击放大查看"
                          >
                            <img
                              src={img.dataUrl}
                              alt={`第 ${slide.slideNumber} 页插图`}
                              className="max-h-[380px] max-w-full rounded-md object-contain transition-transform duration-200 group-hover:scale-[1.01]"
                            />
                            <span className="pointer-events-none absolute right-2 top-2 inline-flex h-7 w-7 items-center justify-center rounded-lg bg-black/55 text-white opacity-0 transition-opacity group-hover:opacity-100">
                              <Maximize2 size={13} />
                            </span>
                          </button>
                        ))}
                      </div>
                    )}

                    {slide.notes && (
                      <div className="rounded-xl border border-amber-500/20 bg-amber-500/[0.05] px-4 py-2.5 text-label leading-relaxed text-secondary">
                        <span className="font-medium text-amber-800 dark:text-amber-300">演讲者备注：</span>
                        {slide.notes}
                      </div>
                    )}

                    {slide.paragraphs.length === 0 && slide.tables.length === 0 && slide.images.length === 0 && !slide.notes && (
                      <p className="text-caption text-muted">（本页仅包含标题或版式背景）</p>
                    )}
                  </div>
                </section>
              ))}
            </div>
          </div>
        );
      }
      return (
        <div className="h-full overflow-y-auto px-4 py-6 sm:px-8">
          <div className="mx-auto max-w-[840px] space-y-4">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-4 py-2.5 text-label text-amber-800 dark:text-amber-300">
              <span>{nativeError || '未能加载 PPT 幻灯片视图，当前展示提取后的分页内容。'}</span>
              <button
                type="button"
                onClick={() => setNativeReloadTick(t => t + 1)}
                className="shrink-0 rounded-md px-2 py-1 font-medium hover:bg-amber-500/10"
              >
                重试
              </button>
            </div>
            <div className="rounded-xl border border-line bg-surface px-6 py-7 shadow-xs">
              <RichDocumentContent
                content={readerContent || '暂无解析内容。'}
                images={docImages}
                imagesLoading={docImagesLoading}
                onZoomImage={(src, title) => setZoomedImage({ src, title })}
              />
            </div>
          </div>
        </div>
      );
    }

    // 3. 图片原件预览（百度网盘风格：缩放 + 1:1 + 适应窗口 + 90°旋转）
    if (fileKind === 'image') {
      return (
        <div className="relative flex h-full w-full flex-col overflow-hidden bg-subtle/60">
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-6">
            {sourceBlobUrl ? (
              <img
                src={sourceBlobUrl}
                alt={doc.title}
                style={{
                  transform: `scale(${imageZoom}) rotate(${imageRotation}deg)`,
                }}
                className="max-h-full max-w-full rounded-lg object-contain shadow-md transition-transform duration-150"
              />
            ) : (
              <div className="text-center text-body-sm text-muted">
                <p>{nativeError || '图片原件不可用'}</p>
                <button
                  type="button"
                  onClick={() => setNativeReloadTick(t => t + 1)}
                  className="mt-2 rounded-lg border border-line bg-surface px-3 py-1.5 text-label text-ink hover:bg-hover"
                >
                  重新加载
                </button>
              </div>
            )}
          </div>
          {sourceBlobUrl && (
            <div className="pointer-events-none absolute inset-x-0 bottom-5 flex justify-center">
              <div className="pointer-events-auto inline-flex items-center gap-1 rounded-full border border-line bg-surface/95 px-2.5 py-1.5 shadow-lg backdrop-blur">
                <button
                  type="button"
                  onClick={() => setImageZoom(z => Math.max(0.25, Number((z - 0.25).toFixed(2))))}
                  title="缩小"
                  className="flex h-7 w-7 items-center justify-center rounded-full text-secondary transition-colors hover:bg-hover hover:text-ink"
                >
                  <ZoomOut size={14} />
                </button>
                <span className="min-w-[46px] text-center text-caption font-medium tabular-nums text-ink">
                  {Math.round(imageZoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setImageZoom(z => Math.min(4, Number((z + 0.25).toFixed(2))))}
                  title="放大"
                  className="flex h-7 w-7 items-center justify-center rounded-full text-secondary transition-colors hover:bg-hover hover:text-ink"
                >
                  <ZoomIn size={14} />
                </button>
                <span className="mx-1 h-4 w-px bg-line" />
                <button
                  type="button"
                  onClick={() => {
                    setImageZoom(1);
                    setImageRotation(0);
                  }}
                  className="rounded-full px-2.5 py-1 text-caption text-secondary transition-colors hover:bg-hover hover:text-ink"
                >
                  复位
                </button>
                <button
                  type="button"
                  onClick={() => setImageRotation(r => (r + 90) % 360)}
                  title="旋转 90°"
                  className="flex h-7 w-7 items-center justify-center rounded-full text-secondary transition-colors hover:bg-hover hover:text-ink"
                >
                  <RotateCw size={13.5} />
                </button>
              </div>
            </div>
          )}
        </div>
      );
    }

    // 4. 音频播放器 + 下方语音转写正文
    if (fileKind === 'audio') {
      return (
        <div className="h-full overflow-y-auto px-4 py-6 sm:px-8">
          <div className="mx-auto max-w-[820px] space-y-5">
            <div className="rounded-2xl border border-line bg-surface p-6 shadow-xs">
              <div className="flex items-center gap-3.5">
                <FileTypeIcon kind="audio" size={44} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-body font-semibold text-ink">{doc.title}</div>
                  <div className="mt-0.5 text-caption text-muted">
                    {formatFileSize(doc.sizeBytes)} · {doc.mimeType}
                  </div>
                </div>
              </div>
              {sourceBlobUrl ? (
                <audio controls src={sourceBlobUrl} className="mt-4 w-full" />
              ) : (
                <p className="mt-4 text-label text-muted">{nativeError || '音频原件暂不可播放'}</p>
              )}
            </div>

            {readerContent && (
              <div className="rounded-2xl border border-line bg-surface px-6 py-6 shadow-xs">
                <div className="mb-3 text-label font-semibold text-secondary">语音转写文本</div>
                <div className="max-w-none text-body-sm leading-7 text-ink">
                  <MarkdownRenderer content={readerContent} />
                </div>
              </div>
            )}
          </div>
        </div>
      );
    }

    // 5. 视频播放器 + 提取文字/字幕
    if (fileKind === 'video') {
      return (
        <div className="h-full overflow-y-auto px-4 py-6 sm:px-8">
          <div className="mx-auto max-w-[920px] space-y-5">
            <div className="overflow-hidden rounded-2xl border border-line bg-black shadow-sm">
              {sourceBlobUrl ? (
                <video
                  controls
                  src={sourceBlobUrl}
                  className="mx-auto max-h-[58vh] w-full bg-black object-contain"
                />
              ) : (
                <div className="flex h-64 items-center justify-center text-body-sm text-white/75">
                  {nativeError || '视频原件暂不可播放'}
                </div>
              )}
            </div>
            {readerContent && (
              <div className="rounded-2xl border border-line bg-surface px-6 py-6 shadow-xs">
                <div className="mb-3 text-label font-semibold text-secondary">视频提取文本</div>
                <div className="max-w-none text-body-sm leading-7 text-ink">
                  <MarkdownRenderer content={readerContent} />
                </div>
              </div>
            )}
          </div>
        </div>
      );
    }

    // 6. CSV 冻结表头电子表格预览
    if (fileKind === 'csv') {
      if (!csvData || csvData.rows.length === 0) {
        return <p className="py-12 text-center text-body-sm text-muted">CSV 文件内容为空。</p>;
      }
      const [headerRow, ...bodyRows] = csvData.rows;
      const columnCount = Math.max(
        headerRow?.length ?? 0,
        ...bodyRows.slice(0, 100).map(r => r.length),
      );
      return (
        <div className="flex h-full flex-col p-4 sm:p-6">
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-xs">
            <div className="flex items-center justify-between border-b border-line bg-subtle/50 px-4 py-2 text-caption text-muted">
              <span className="tabular-nums">
                共 {bodyRows.length} 行数据 · {columnCount} 列
                {csvData.truncated ? `（仅预览前 ${MAX_CSV_PREVIEW_ROWS} 行）` : ''}
              </span>
              <span>CSV 表格预览</span>
            </div>
            <div className="min-h-0 flex-1 overflow-auto">
              <table className="w-max min-w-full border-collapse text-left text-label">
                <thead className="sticky top-0 z-10 bg-subtle text-ink shadow-[0_1px_0_0_var(--color-line)]">
                  <tr>
                    <th className="w-12 border-r border-line px-3 py-2 text-right text-caption font-medium tabular-nums text-muted">
                      #
                    </th>
                    {Array.from({ length: columnCount }).map((_, colIdx) => (
                      <th
                        key={colIdx}
                        className="max-w-[320px] truncate border-r border-line px-3 py-2 font-semibold last:border-r-0"
                        title={headerRow?.[colIdx] ?? ''}
                      >
                        {headerRow?.[colIdx] || `列 ${colIdx + 1}`}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/80">
                  {bodyRows.map((row, rowIdx) => (
                    <tr key={rowIdx} className="hover:bg-hover/40">
                      <td className="border-r border-line/70 bg-subtle/30 px-3 py-1.5 text-right text-caption tabular-nums text-muted">
                        {rowIdx + 1}
                      </td>
                      {Array.from({ length: columnCount }).map((_, colIdx) => (
                        <td
                          key={colIdx}
                          className="max-w-[360px] break-words border-r border-line/60 px-3 py-1.5 align-top text-secondary last:border-r-0"
                        >
                          {row[colIdx] ?? ''}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      );
    }

    // 7. JSON 格式化预览
    if (fileKind === 'json') {
      const text = sourceText ?? readerContent;
      if (!text.trim()) {
        return <p className="py-12 text-center text-body-sm text-muted">JSON 内容为空。</p>;
      }
      return <CodeTextPreview text={text} languageLabel="JSON" isJson />;
    }

    // 8. HTML 安全沙箱渲染 + 源码切换
    if (fileKind === 'html') {
      const text = sourceText ?? readerContent;
      return (
        <div className="flex h-full flex-col">
          <div className="flex items-center justify-between border-b border-line bg-subtle/40 px-4 py-2">
            <span className="text-caption text-muted">HTML 预览默认在禁用脚本的安全沙箱中渲染</span>
            <div className="inline-flex rounded-lg border border-line bg-surface p-0.5 text-caption">
              <button
                type="button"
                onClick={() => setHtmlMode('render')}
                className={cn(
                  'rounded-md px-2.5 py-1 transition-colors',
                  htmlMode === 'render' ? 'bg-active font-medium text-ink' : 'text-secondary hover:text-ink',
                )}
              >
                网页效果
              </button>
              <button
                type="button"
                onClick={() => setHtmlMode('source')}
                className={cn(
                  'rounded-md px-2.5 py-1 transition-colors',
                  htmlMode === 'source' ? 'bg-active font-medium text-ink' : 'text-secondary hover:text-ink',
                )}
              >
                HTML 源码
              </button>
            </div>
          </div>
          {htmlMode === 'render' ? (
            <iframe
              sandbox=""
              srcDoc={text}
              title={doc.title}
              className="min-h-0 w-full flex-1 border-0 bg-white"
            />
          ) : (
            <div className="min-h-0 flex-1 overflow-hidden">
              <CodeTextPreview text={text} languageLabel="HTML" />
            </div>
          )}
        </div>
      );
    }

    // 9. 代码文件预览
    if (fileKind === 'code') {
      const text = sourceText ?? readerContent;
      const ext = doc.title.split('.').at(-1)?.toUpperCase() || 'CODE';
      return <CodeTextPreview text={text} languageLabel={ext} />;
    }

    // 10. Markdown / 网页 / 笔记 / 纯文本：居中舒适纸张 + 自动内联文档图片
    if (readerLoading) {
      return (
        <div className="flex h-full items-center justify-center gap-2 text-body-sm text-muted">
          <Loader2 size={16} className="animate-spin" />
          <span>正在加载文档正文…</span>
        </div>
      );
    }
    if (readerError) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
          <p className="text-body-sm text-red-600">{readerError}</p>
          <button
            type="button"
            onClick={() => onReloadReader(doc.id)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-label text-ink hover:bg-hover"
          >
            <RefreshCw size={13} />
            重新加载
          </button>
        </div>
      );
    }

    return (
      <div className="h-full overflow-y-auto bg-subtle/35 px-4 py-6 sm:px-8">
        <div className="mx-auto max-w-[840px] space-y-4">
          {fileKind === 'url' && doc.sourceUrl && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface px-4 py-2.5 text-label">
              <a
                href={doc.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-sky-600 hover:underline dark:text-sky-400"
              >
                <ExternalLink size={13} className="shrink-0" />
                <span className="truncate">{doc.sourceUrl}</span>
              </a>
              {canWrite && onRefreshUrlDocument && (
                <button
                  type="button"
                  disabled={isRefreshingUrl}
                  onClick={() => onRefreshUrlDocument(doc)}
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-line px-2.5 text-caption text-secondary transition-colors hover:bg-hover hover:text-ink disabled:opacity-50"
                >
                  <RefreshCw size={12} className={cn(isRefreshingUrl && 'animate-spin')} />
                  <span>重新抓取</span>
                </button>
              )}
            </div>
          )}

          <article className="rounded-xl border border-line bg-surface px-7 py-8 shadow-xs sm:px-10 sm:py-9">
            {readerContent ? (
              <RichDocumentContent
                content={readerContent}
                images={docImages}
                imagesLoading={docImagesLoading}
                onZoomImage={(src, title) => setZoomedImage({ src, title })}
              />
            ) : (
              <p className="py-10 text-center text-body-sm text-muted">这份资料还没有可阅读的正文内容。</p>
            )}
          </article>
        </div>
      </div>
    );
  };

  return createPortal(
    <Fragment>
      <motion.div
        variants={MODAL_BACKDROP_VARIANTS}
        initial="hidden"
        animate="visible"
        role="dialog"
        aria-modal="true"
        aria-label={`预览文档 ${doc.title}`}
        className="fixed inset-0 z-[85] flex items-center justify-center bg-black/45 p-3 backdrop-blur-[2px] sm:p-5"
        onClick={onClose}
      >
        <motion.div
          variants={MODAL_PANEL_VARIANTS}
          onClick={(event) => event.stopPropagation()}
          className="flex h-[min(90vh,900px)] w-[min(94vw,1220px)] flex-col overflow-hidden rounded-2xl border border-line bg-canvas shadow-2xl"
        >
          {/* 顶部工具栏（百度网盘风格：左文档信息 / 中视图切换 / 右快捷操作） */}
          <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-4 py-3 sm:px-5">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <FileTypeIcon
                mimeType={doc.mimeType}
                sourceType={doc.sourceType}
                title={doc.title}
                size={28}
              />
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-body font-semibold text-ink" title={doc.title}>
                  {doc.title}
                </h2>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-caption text-muted">
                  <span>{fileLabel}</span>
                  <span>·</span>
                  <span className="tabular-nums">{formatFileSize(doc.sizeBytes)}</span>
                  <span>·</span>
                  <span className="tabular-nums">{doc.chunkCount} 段切片</span>
                  {docImages.length > 0 && (
                    <>
                      <span>·</span>
                      <span className="tabular-nums">{docImages.length} 张插图</span>
                    </>
                  )}
                  {doc.embeddingModel && (
                    <>
                      <span className="hidden sm:inline">·</span>
                      <span className="hidden truncate sm:inline">
                        {doc.embeddingModel}
                        {doc.embeddingDimensions ? ` (${doc.embeddingDimensions}d)` : ''}
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* 中间三态分段切换器：原件预览 / 解析正文 / 切片管理 */}
            <div
              role="tablist"
              aria-label="文档预览模式"
              className="inline-flex shrink-0 items-center gap-0.5 rounded-xl border border-line/80 bg-subtle/70 p-0.5"
            >
              {([
                { id: 'preview', label: '原件预览', icon: Eye },
                { id: 'content', label: '解析正文', icon: FileText },
                { id: 'chunks', label: `切片 ${doc.chunkCount}`, icon: Layers },
              ] as const).map((tab) => {
                const TabIcon = tab.icon;
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => onTabChange(tab.id)}
                    className={cn(
                      'inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-label transition-all',
                      isActive
                        ? 'bg-surface font-medium text-ink shadow-xs'
                        : 'text-secondary hover:text-ink',
                    )}
                  >
                    <TabIcon size={13.5} />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {/* 右侧操作按钮 */}
            <div className="flex shrink-0 items-center gap-1.5">
              {doc.sourceUrl && (
                <a
                  href={doc.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="打开原网页"
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-canvas px-2.5 text-label text-secondary transition-colors hover:border-line-strong hover:text-ink"
                >
                  <ExternalLink size={13.5} />
                  <span className="hidden md:inline">原网页</span>
                </a>
              )}
              <button
                type="button"
                onClick={() => onDownloadDocument(doc)}
                title="下载原件"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-canvas px-2.5 text-label text-secondary transition-colors hover:border-line-strong hover:text-ink"
              >
                <Download size={13.5} />
                <span className="hidden md:inline">下载</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭预览"
                title="关闭 (Esc)"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-hover hover:text-ink"
              >
                <X size={16} />
              </button>
            </div>
          </header>

          {/* 主内容画布 */}
          <div className="min-h-0 flex-1 overflow-hidden">
            {activeTab === 'preview' ? (
              renderNativePreview()
            ) : activeTab === 'content' ? (
              <div className="h-full overflow-y-auto bg-subtle/35 px-4 py-6 sm:px-8">
                <div className="mx-auto max-w-[840px]">
                  {readerLoading ? (
                    <div role="status" className="flex items-center justify-center gap-2 py-16 text-body-sm text-muted">
                      <Loader2 size={15} className="animate-spin" />
                      <span>正在读取文档解析正文…</span>
                    </div>
                  ) : readerError ? (
                    <div role="alert" className="rounded-xl border border-red-500/20 bg-red-500/[0.05] p-4 text-label text-red-700">
                      <p>{readerError}</p>
                      <button
                        type="button"
                        onClick={() => onReloadReader(doc.id)}
                        className="mt-2 rounded-md px-2.5 py-1 font-medium hover:bg-red-500/10"
                      >
                        重新读取
                      </button>
                    </div>
                  ) : readerContent ? (
                    <article className="rounded-xl border border-line bg-surface px-7 py-8 shadow-xs sm:px-10 sm:py-9">
                      <RichDocumentContent
                        content={readerContent}
                        images={docImages}
                        imagesLoading={docImagesLoading}
                        onZoomImage={(src, title) => setZoomedImage({ src, title })}
                      />
                    </article>
                  ) : (
                    <p className="py-16 text-center text-body-sm text-muted">这份资料还没有可阅读的解析正文。</p>
                  )}
                </div>
              </div>
            ) : (
              <div className="h-full overflow-y-auto bg-subtle/35 px-4 py-5 sm:px-8">
                <div className="mx-auto max-w-[880px]">{chunksPanel}</div>
              </div>
            )}
          </div>
        </motion.div>
      </motion.div>

      {/* 内嵌插图点击放大浮层 */}
      <AnimatePresence>
        {zoomedImage && (
          <motion.div
            key="zoomed-image-backdrop"
            variants={MODAL_BACKDROP_VARIANTS}
            initial="hidden"
            animate="visible"
            exit="exit"
            role="dialog"
            aria-modal="true"
            aria-label="放大查看图片"
            className="fixed inset-0 z-[95] flex flex-col items-center justify-center bg-black/80 p-6 backdrop-blur-sm"
            onClick={() => setZoomedImage(null)}
          >
            <button
              type="button"
              onClick={() => setZoomedImage(null)}
              aria-label="关闭大图"
              className="absolute right-5 top-5 flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/25"
            >
              <X size={18} />
            </button>
            <motion.img
              variants={MODAL_PANEL_VARIANTS}
              src={zoomedImage.src}
              alt={zoomedImage.title || '文档插图'}
              onClick={(event) => event.stopPropagation()}
              className="max-h-[84vh] max-w-[90vw] rounded-lg object-contain shadow-2xl"
            />
            {zoomedImage.title && (
              <p className="mt-3 max-w-[80vw] truncate rounded-full bg-black/50 px-4 py-1.5 text-label text-white/90">
                {zoomedImage.title}
              </p>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </Fragment>,
    window.document.body,
  );
}
