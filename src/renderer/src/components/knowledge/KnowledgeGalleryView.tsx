import {
  ChevronLeft,
  ChevronRight,
  Download,
  Expand,
  Image as ImageIcon,
  Layers,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  RotateCcw,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../lib/api';
import type { DocumentChunk, KnowledgeGalleryImage } from '../../types/workspace';
import { FileTypeIcon } from '../icons/FileTypeIcon';

interface KnowledgeGalleryViewProps {
  images: KnowledgeGalleryImage[];
  total: number;
  hasMore: boolean;
  isLoading: boolean;
  isLoadingMore: boolean;
  canWrite: boolean;
  onLoadMore: () => void;
  onSelectDocument: (docId: string) => void;
  onUploadFiles: () => void;
}

interface ImageDimensions {
  width: number;
  height: number;
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function sourceLocationLabel(image: KnowledgeGalleryImage): string {
  if (image.kind === 'document') return '独立图片';
  if (image.pageNumber !== undefined) return `第 ${image.pageNumber} 页 · 图 ${image.imageIndex}`;
  return `提取配图 #${image.imageIndex}`;
}

function resolveColumnCount(width: number): number {
  if (width < 560) return 1;
  if (width < 880) return 2;
  if (width < 1200) return 3;
  if (width < 1560) return 4;
  return 5;
}

function GalleryImageTile({
  image,
  loadBlob,
  onNaturalDimensions,
}: {
  image: KnowledgeGalleryImage;
  loadBlob: (image: KnowledgeGalleryImage) => Promise<Blob>;
  onNaturalDimensions: (imageId: string, dims: ImageDimensions) => void;
}) {
  const tileRef = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  // 视口懒加载：卡片接近视口（提前 320px 预热）后才拉取图片二进制 Blob
  useEffect(() => {
    if (inView) return undefined;
    const el = tileRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '320px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [inView]);

  useEffect(() => {
    if (!inView) return undefined;
    let active = true;
    let createdUrl: string | null = null;
    setFailed(false);

    void loadBlob(image)
      .then((blob) => {
        if (!active) return;
        createdUrl = URL.createObjectURL(blob);
        setUrl(createdUrl);
      })
      .catch(() => {
        if (active) {
          setFailed(true);
        }
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [inView, image.id, image.kind, image.documentId, loadBlob]);

  if (failed) {
    return (
      <div
        ref={tileRef}
        className="flex min-h-[160px] w-full flex-col items-center justify-center bg-subtle/60 text-muted"
      >
        <ImageIcon size={24} strokeWidth={1.5} />
        <span className="mt-1.5 text-[11.5px]">图片预览加载失败</span>
      </div>
    );
  }

  if (!url) {
    const placeholderStyle =
      image.width && image.height
        ? { aspectRatio: `${image.width} / ${image.height}`, maxHeight: 420 }
        : { minHeight: 180 };
    return (
      <div
        ref={tileRef}
        style={placeholderStyle}
        className="flex w-full items-center justify-center bg-subtle/60"
      >
        {inView ? (
          <Loader2 size={18} className="animate-spin text-muted" />
        ) : (
          <ImageIcon size={20} strokeWidth={1.5} className="text-muted/40" />
        )}
      </div>
    );
  }

  return (
    <div ref={tileRef} className="w-full">
      <img
        src={url}
        alt={image.caption || `${image.documentTitle} ${sourceLocationLabel(image)}`}
        loading="lazy"
        onLoad={(event) => {
          const target = event.currentTarget;
          if (target.naturalWidth > 0 && target.naturalHeight > 0) {
            onNaturalDimensions(image.id, {
              width: target.naturalWidth,
              height: target.naturalHeight,
            });
          }
        }}
        onError={() => setFailed(true)}
        className="block h-auto max-h-[560px] w-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.015]"
      />
    </div>
  );
}

/** 纯图片画廊视图：按最短列算法自适应全宽瀑布流展示文档自动提取配图与独立图片，支持沉浸式全屏灯箱预览 */
export function KnowledgeGalleryView({
  images,
  total,
  hasMore,
  isLoading,
  isLoadingMore,
  canWrite,
  onLoadMore,
  onSelectDocument,
  onUploadFiles,
}: KnowledgeGalleryViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const [columnCount, setColumnCount] = useState(4);
  const [naturalDims, setNaturalDims] = useState<Record<string, ImageDimensions>>({});

  const [lightboxImageId, setLightboxImageId] = useState<string | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [lightboxLoading, setLightboxLoading] = useState(false);
  const [lightboxError, setLightboxError] = useState(false);
  const [lightboxReloadTick, setLightboxReloadTick] = useState(0);
  const [lightboxZoom, setLightboxZoom] = useState(1);
  const [showInfoPanel, setShowInfoPanel] = useState(true);
  const [lightboxChunks, setLightboxChunks] = useState<DocumentChunk[]>([]);
  const [lightboxChunksLoading, setLightboxChunksLoading] = useState(false);

  // 按 image.id 共享原始 Blob 缓存（而非共享易被 revoke 的 ObjectURL），彻底避免缩略图与灯箱互相失效
  const blobCacheRef = useRef<Map<string, Blob>>(new Map());
  const inflightRef = useRef<Map<string, Promise<Blob>>>(new Map());

  const loadBlob = useCallback((image: KnowledgeGalleryImage): Promise<Blob> => {
    const cached = blobCacheRef.current.get(image.id);
    if (cached) return Promise.resolve(cached);

    const existing = inflightRef.current.get(image.id);
    if (existing) return existing;

    const promise = api
      .downloadGalleryImage(image)
      .then((blob) => {
        blobCacheRef.current.set(image.id, blob);
        return blob;
      })
      .finally(() => {
        inflightRef.current.delete(image.id);
      });

    inflightRef.current.set(image.id, promise);
    return promise;
  }, []);

  const handleNaturalDimensions = useCallback((imageId: string, dims: ImageDimensions) => {
    setNaturalDims((prev) => {
      const current = prev[imageId];
      if (current && current.width === dims.width && current.height === dims.height) {
        return prev;
      }
      return { ...prev, [imageId]: dims };
    });
  }, []);

  // 监听画廊容器真实宽度，自适应列数（1~5 列），保证铺满整行、不偏左空右
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;

    const update = (width: number) => {
      if (width <= 0) return;
      const next = resolveColumnCount(width);
      setColumnCount((prev) => (prev === next ? prev : next));
    };

    update(el.clientWidth);
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) update(entry.contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [images.length, isLoading]);

  // 最短列均衡分配算法：按从左到右 + 当前最短列动态排布，消除 CSS column-count 右侧大片空白问题
  const masonryColumns = useMemo(() => {
    const count = Math.max(1, columnCount);
    const columns: KnowledgeGalleryImage[][] = Array.from({ length: count }, () => []);
    const heights = Array.from({ length: count }, () => 0);

    for (const image of images) {
      let targetCol = 0;
      for (let i = 1; i < count; i += 1) {
        if (heights[i]! < heights[targetCol]!) {
          targetCol = i;
        }
      }
      columns[targetCol]!.push(image);

      const dims = naturalDims[image.id];
      const w = dims?.width ?? image.width;
      const h = dims?.height ?? image.height;
      const aspectRatioHeight = w && h && w > 0 ? Math.min(h / w, 1.9) : 0.85;
      heights[targetCol] = heights[targetCol]! + aspectRatioHeight + 0.36;
    }

    return columns;
  }, [images, columnCount, naturalDims]);

  const lightboxIndex = useMemo(
    () => (lightboxImageId ? images.findIndex((item) => item.id === lightboxImageId) : -1),
    [images, lightboxImageId],
  );
  const lightboxImage = lightboxIndex >= 0 ? images[lightboxIndex]! : null;

  // 触底式无限加载哨兵：底部接近视口 280px 时自动续加载下一批图片
  useEffect(() => {
    if (!hasMore || isLoading || isLoadingMore) return undefined;
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          onLoadMore();
        }
      },
      { rootMargin: '280px 0px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, isLoading, isLoadingMore, onLoadMore, images.length]);

  const navigateLightbox = useCallback(
    (delta: number) => {
      if (images.length <= 1 || lightboxIndex < 0) return;
      const nextIndex = (lightboxIndex + delta + images.length) % images.length;
      setLightboxImageId(images[nextIndex]!.id);
      if (delta > 0 && hasMore && !isLoadingMore && nextIndex >= images.length - 2) {
        onLoadMore();
      }
    },
    [images, lightboxIndex, hasMore, isLoadingMore, onLoadMore],
  );

  useEffect(() => {
    if (!lightboxImage) {
      setLightboxUrl(null);
      setLightboxLoading(false);
      setLightboxError(false);
      setLightboxZoom(1);
      setLightboxChunks([]);
      return undefined;
    }

    let cancelled = false;
    let ownedUrl: string | null = null;
    setLightboxZoom(1);
    setLightboxError(false);
    setLightboxLoading(true);
    setLightboxUrl(null);

    void loadBlob(lightboxImage)
      .then((blob) => {
        if (cancelled) return;
        ownedUrl = URL.createObjectURL(blob);
        setLightboxUrl(ownedUrl);
      })
      .catch(() => {
        if (!cancelled) {
          blobCacheRef.current.delete(lightboxImage.id);
          setLightboxError(true);
        }
      })
      .finally(() => {
        if (!cancelled) setLightboxLoading(false);
      });

    setLightboxChunksLoading(true);
    void api
      .listDocumentChunks(lightboxImage.documentId)
      .then((chunks) => {
        if (!cancelled) setLightboxChunks(chunks.slice(0, 6));
      })
      .catch(() => {
        if (!cancelled) setLightboxChunks([]);
      })
      .finally(() => {
        if (!cancelled) setLightboxChunksLoading(false);
      });

    return () => {
      cancelled = true;
      if (ownedUrl) URL.revokeObjectURL(ownedUrl);
    };
  }, [lightboxImage, lightboxReloadTick, loadBlob]);

  // 灯箱快捷键：ESC 关闭，左右切换，+/- 缩放，0 还原
  useEffect(() => {
    if (!lightboxImage) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setLightboxImageId(null);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        navigateLightbox(-1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        navigateLightbox(1);
      } else if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        setLightboxZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))));
      } else if (event.key === '-') {
        event.preventDefault();
        setLightboxZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))));
      } else if (event.key === '0') {
        event.preventDefault();
        setLightboxZoom(1);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [lightboxImage, navigateLightbox]);

  const handleDownloadImage = async (image: KnowledgeGalleryImage) => {
    try {
      const blob = await loadBlob(image);
      const url = URL.createObjectURL(blob);
      const ext = image.mimeType.includes('jpeg')
        ? 'jpg'
        : image.mimeType.includes('webp')
          ? 'webp'
          : 'png';
      const baseTitle = image.documentTitle.replace(/\.[^.]+$/u, '');
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download =
        image.kind === 'document'
          ? image.documentTitle
          : `${baseTitle}-图${image.imageIndex}.${ext}`;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 100);
    } catch {
      // 忽略取消或下载错误
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 py-16 text-[13px] text-muted">
        <Loader2 size={15} className="animate-spin" />
        <span>正在加载知识库图片画廊…</span>
      </div>
    );
  }

  if (images.length === 0) {
    return (
      <div className="flex min-h-[380px] flex-col items-center justify-center rounded-2xl border border-dashed border-line-strong bg-surface/50 px-6 py-14 text-center">
        {/* 微缩瀑布流画廊示意图 */}
        <div
          className="mb-5 grid w-[156px] grid-cols-3 items-start gap-2 opacity-80"
          aria-hidden="true"
        >
          <div className="space-y-2">
            <div className="h-12 rounded-lg border border-line bg-canvas shadow-[0_1px_2px_rgba(0,0,0,0.03)]" />
            <div className="h-8 rounded-lg border border-line bg-subtle/80" />
          </div>
          <div className="space-y-2">
            <div className="h-7 rounded-lg border border-line bg-subtle/80" />
            <div className="flex h-13 items-center justify-center rounded-lg border border-line-strong bg-canvas text-ink shadow-[0_2px_6px_rgba(0,0,0,0.04)]">
              <ImageIcon size={17} strokeWidth={1.7} />
            </div>
          </div>
          <div className="space-y-2">
            <div className="h-10 rounded-lg border border-line bg-canvas shadow-[0_1px_2px_rgba(0,0,0,0.03)]" />
            <div className="h-10 rounded-lg border border-line bg-subtle/80" />
          </div>
        </div>

        <h3 className="text-[15.5px] font-semibold text-ink">图片画廊还是空的</h3>
        <p className="mt-1.5 max-w-[360px] text-[12.5px] leading-5 text-muted">
          上传含图 Word / PDF / Markdown 或直接上传图片，将自动提取并按原比例瀑布流归档。
        </p>
        {canWrite && (
          <button
            type="button"
            onClick={onUploadFiles}
            className="mt-5 inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-[13px] font-medium text-accent-fg transition-opacity hover:opacity-90"
          >
            <Upload size={14} />
            <span>上传资料</span>
          </button>
        )}
      </div>
    );
  }

  const activeLightboxDims = lightboxImage
    ? naturalDims[lightboxImage.id] ??
      (lightboxImage.width && lightboxImage.height
        ? { width: lightboxImage.width, height: lightboxImage.height }
        : undefined)
    : undefined;

  const lightboxModal =
    lightboxImage &&
    typeof document !== 'undefined' &&
    createPortal(
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`图片预览：${lightboxImage.documentTitle}`}
        onClick={() => setLightboxImageId(null)}
        className="fixed inset-0 z-[120] flex items-center justify-center bg-black/80 p-3 backdrop-blur-md sm:p-5"
      >
        <div
          onClick={(event) => event.stopPropagation()}
          className="flex h-[92vh] w-[95vw] max-w-[1680px] flex-col overflow-hidden rounded-2xl border border-white/10 bg-zinc-950 shadow-2xl lg:flex-row"
        >
          {/* 左侧沉浸式大图舞台 */}
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-zinc-950">
            {/* 顶部悬浮工具栏 */}
            <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-zinc-950/90 px-4 text-zinc-200">
              <div className="flex min-w-0 items-center gap-2.5 text-[12.5px]">
                <span className="shrink-0 rounded-md bg-white/10 px-2 py-0.5 font-medium tabular-nums text-white">
                  {lightboxIndex + 1} / {Math.max(total, images.length)}
                </span>
                <span className="truncate font-medium text-zinc-100">
                  {lightboxImage.caption || lightboxImage.documentTitle}
                </span>
                {activeLightboxDims && (
                  <span className="hidden shrink-0 text-zinc-400 tabular-nums sm:inline">
                    {activeLightboxDims.width} × {activeLightboxDims.height}
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => setLightboxZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                  title="缩小 (-)"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-300 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <ZoomOut size={15} />
                </button>
                <button
                  type="button"
                  onClick={() => setLightboxZoom(1)}
                  title="还原适配 (0)"
                  className="inline-flex h-8 min-w-[52px] items-center justify-center rounded-lg px-2 text-[12px] font-medium tabular-nums text-zinc-200 transition-colors hover:bg-white/10 hover:text-white"
                >
                  {Math.round(lightboxZoom * 100)}%
                </button>
                <button
                  type="button"
                  onClick={() => setLightboxZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                  title="放大 (+)"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-300 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <ZoomIn size={15} />
                </button>

                <div className="mx-1 h-4 w-px bg-white/15" />

                <button
                  type="button"
                  onClick={() => setShowInfoPanel((prev) => !prev)}
                  title={showInfoPanel ? '收起右侧信息栏' : '展开右侧信息栏'}
                  className="hidden h-8 w-8 items-center justify-center rounded-lg text-zinc-300 transition-colors hover:bg-white/10 hover:text-white lg:flex"
                >
                  {showInfoPanel ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownloadImage(lightboxImage)}
                  title="下载原图"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-300 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <Download size={15} />
                </button>
                <button
                  type="button"
                  onClick={() => setLightboxImageId(null)}
                  aria-label="关闭大图预览"
                  title="关闭 (ESC)"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-300 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* 中间图片预览区 */}
            <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto p-6 sm:p-10">
              {lightboxLoading ? (
                <div className="flex flex-col items-center gap-2.5 text-zinc-400">
                  <Loader2 size={28} className="animate-spin" />
                  <span className="text-[12.5px]">正在加载原图…</span>
                </div>
              ) : lightboxError || !lightboxUrl ? (
                <div className="flex flex-col items-center gap-3 text-zinc-400">
                  <ImageIcon size={32} strokeWidth={1.5} />
                  <span className="text-[13px]">原图加载失败</span>
                  <button
                    type="button"
                    onClick={() => {
                      blobCacheRef.current.delete(lightboxImage.id);
                      setLightboxReloadTick((n) => n + 1);
                    }}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 text-[12.5px] text-zinc-100 hover:bg-white/10"
                  >
                    <RotateCcw size={13.5} />
                    <span>重新加载</span>
                  </button>
                </div>
              ) : (
                <img
                  src={lightboxUrl}
                  alt={lightboxImage.caption || lightboxImage.documentTitle}
                  onError={() => setLightboxError(true)}
                  onDoubleClick={() => setLightboxZoom((z) => (z === 1 ? 1.75 : 1))}
                  style={
                    lightboxZoom === 1
                      ? undefined
                      : {
                          transform: `scale(${lightboxZoom})`,
                          transformOrigin: 'center center',
                        }
                  }
                  className="max-h-full max-w-full cursor-zoom-in rounded-lg object-contain shadow-[0_20px_60px_rgba(0,0,0,0.55)] transition-transform duration-150 select-none"
                />
              )}

              {/* 左右切换按钮 */}
              {images.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => navigateLightbox(-1)}
                    aria-label="上一张"
                    className="absolute top-1/2 left-4 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/10 bg-black/55 text-white backdrop-blur-sm transition-colors hover:bg-black/80"
                  >
                    <ChevronLeft size={20} />
                  </button>
                  <button
                    type="button"
                    onClick={() => navigateLightbox(1)}
                    aria-label="下一张"
                    className="absolute top-1/2 right-4 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/10 bg-black/55 text-white backdrop-blur-sm transition-colors hover:bg-black/80"
                  >
                    <ChevronRight size={20} />
                  </button>
                </>
              )}
            </div>
          </div>

          {/* 右侧出处与上下文切片 */}
          {showInfoPanel && (
            <div className="flex max-h-[38vh] w-full shrink-0 flex-col border-t border-line bg-surface lg:max-h-none lg:w-[360px] lg:border-t-0 lg:border-l xl:w-[400px]">
              <div className="flex items-start gap-2.5 border-b border-line px-4 py-3.5">
                <FileTypeIcon
                  mimeType={lightboxImage.documentMimeType}
                  sourceType={lightboxImage.documentSourceType}
                  title={lightboxImage.documentTitle}
                  size={28}
                />
                <div className="min-w-0 flex-1">
                  <div
                    className="truncate text-[14px] font-semibold text-ink"
                    title={lightboxImage.documentTitle}
                  >
                    {lightboxImage.documentTitle}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-muted">
                    <span>{sourceLocationLabel(lightboxImage)}</span>
                    <span>·</span>
                    <span>{formatFileSize(lightboxImage.sizeBytes)}</span>
                    {activeLightboxDims && (
                      <>
                        <span>·</span>
                        <span className="tabular-nums">
                          {activeLightboxDims.width}×{activeLightboxDims.height}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
                {lightboxImage.caption && (
                  <div className="rounded-xl border border-line bg-canvas p-3">
                    <div className="text-[11.5px] font-medium text-muted">图片说明</div>
                    <p className="mt-1 text-[12.5px] leading-relaxed text-ink">
                      {lightboxImage.caption}
                    </p>
                  </div>
                )}

                <div className="text-[12px] font-medium text-muted">所属文档上下文切片</div>
                {lightboxChunksLoading ? (
                  <div className="flex items-center gap-2 py-6 text-[12.5px] text-muted">
                    <Loader2 size={14} className="animate-spin" />
                    <span>正在加载关联切片…</span>
                  </div>
                ) : lightboxChunks.length === 0 ? (
                  <p className="text-[12.5px] leading-6 text-muted">暂无关联文本切片。</p>
                ) : (
                  lightboxChunks.map((chunk) => (
                    <div
                      key={chunk.id}
                      className="rounded-xl border border-line bg-canvas p-3 text-[12.5px] leading-relaxed text-secondary"
                    >
                      <div className="mb-1 text-[11px] font-medium text-muted">
                        片段 #{chunk.chunkIndex + 1}
                      </div>
                      <div className="line-clamp-5 whitespace-pre-wrap break-words">
                        {chunk.content}
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-line px-4 py-3">
                <button
                  type="button"
                  onClick={() => void handleDownloadImage(lightboxImage)}
                  className="inline-flex h-8.5 items-center gap-1.5 rounded-lg border border-line-strong bg-canvas px-3 text-[12.5px] text-ink transition-colors hover:bg-hover"
                >
                  <Download size={13.5} />
                  <span>下载原图</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const docId = lightboxImage.documentId;
                    setLightboxImageId(null);
                    onSelectDocument(docId);
                  }}
                  className="inline-flex h-8.5 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-[12.5px] font-medium text-accent-fg transition-opacity hover:opacity-90"
                >
                  <Layers size={13.5} />
                  <span>查看完整文档切片</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>,
      document.body,
    );

  return (
    <>
      <div
        ref={containerRef}
        className="grid w-full items-start gap-4"
        style={{
          gridTemplateColumns: `repeat(${masonryColumns.length}, minmax(0, 1fr))`,
        }}
      >
        {masonryColumns.map((colImages, colIndex) => (
          <div key={colIndex} className="flex min-w-0 flex-col gap-4">
            {colImages.map((image) => {
              const dims = naturalDims[image.id];
              const displayW = dims?.width ?? image.width;
              const displayH = dims?.height ?? image.height;

              return (
                <div
                  key={image.id}
                  className="group flex w-full flex-col overflow-hidden rounded-2xl border border-line bg-surface transition-all hover:-translate-y-0.5 hover:border-line-strong hover:shadow-[0_10px_28px_-14px_rgba(0,0,0,0.16)]"
                >
                  {/* 真实原比例图片（瀑布流不裁切） */}
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => setLightboxImageId(image.id)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        setLightboxImageId(image.id);
                      }
                    }}
                    className="relative w-full cursor-pointer overflow-hidden border-b border-line bg-subtle/45"
                  >
                    <GalleryImageTile
                      image={image}
                      loadBlob={loadBlob}
                      onNaturalDimensions={handleNaturalDimensions}
                    />

                    <span className="pointer-events-none absolute top-2.5 left-2.5 rounded-md bg-black/55 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-sm">
                      {sourceLocationLabel(image)}
                    </span>

                    <span className="pointer-events-none absolute right-2.5 bottom-2.5 inline-flex h-7 w-7 items-center justify-center rounded-lg bg-black/55 text-white opacity-0 backdrop-blur-sm transition-opacity group-hover:opacity-100">
                      <Expand size={13.5} />
                    </span>
                  </div>

                  {/* 来源文档信息与操作 */}
                  <div className="flex flex-1 flex-col justify-between p-3">
                    <div className="flex items-start gap-2">
                      <FileTypeIcon
                        mimeType={image.documentMimeType}
                        sourceType={image.documentSourceType}
                        title={image.documentTitle}
                        size={22}
                        className="mt-0.5"
                      />
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => onSelectDocument(image.documentId)}
                          className="line-clamp-1 text-left text-[13px] font-medium text-ink hover:underline"
                          title={image.documentTitle}
                        >
                          {image.documentTitle}
                        </button>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[11.5px] tabular-nums text-muted">
                          {displayW && displayH ? (
                            <>
                              <span>
                                {displayW}×{displayH}
                              </span>
                              <span>·</span>
                            </>
                          ) : null}
                          <span>{formatFileSize(image.sizeBytes)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="mt-2.5 flex items-center justify-between border-t border-line/70 pt-2">
                      <button
                        type="button"
                        onClick={() => onSelectDocument(image.documentId)}
                        className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] text-secondary transition-colors hover:bg-hover hover:text-ink"
                      >
                        <Layers size={12.5} />
                        <span>定位原文切片</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDownloadImage(image)}
                        title="下载原图"
                        className="flex h-6 w-6 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-ink"
                      >
                        <Download size={13} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>

      {/* 触底式无限加载哨兵与状态脚标 */}
      <div ref={loadMoreSentinelRef} className="mt-5 flex items-center justify-center py-3">
        {isLoadingMore ? (
          <div className="inline-flex items-center gap-2 text-[12.5px] text-muted">
            <Loader2 size={14} className="animate-spin" />
            <span>正在加载更多图片…</span>
          </div>
        ) : hasMore ? (
          <button
            type="button"
            onClick={onLoadMore}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-3.5 text-[12.5px] text-secondary transition-colors hover:border-line-strong hover:bg-hover hover:text-ink"
          >
            <span>
              加载更多（已显示 {images.length} / {Math.max(total, images.length)} 张）
            </span>
          </button>
        ) : (
          <span className="text-[12px] tabular-nums text-muted/80">
            已全部加载 · 共 {Math.max(total, images.length)} 张图片
          </span>
        )}
      </div>

      {lightboxModal}
    </>
  );
}
