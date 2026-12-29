import { useCallback, useEffect, useState } from 'react';
import { Loader2, MessageSquarePlus, Minus, Plus } from 'lucide-react';
import { XlsxViewer, useXlsxViewerController, setWasmSource } from '@extend-ai/react-xlsx';
import xlsxWasmUrl from '@extend-ai/react-xlsx/duke_sheets_wasm_bg.wasm?url';
import * as XLSX from 'xlsx';
import { sendQuoteToChat } from '../../lib/quote-to-chat';

setWasmSource(xlsxWasmUrl);

interface ExcelWebPreviewProps {
  data: ArrayBuffer;
  fileName: string;
  isDark?: boolean;
  onOpenExternalUrl?: (url: string) => void;
}

export function ExcelWebPreview({ data, fileName, isDark = false, onOpenExternalUrl }: ExcelWebPreviewProps) {
  const [workbookBuffer, setWorkbookBuffer] = useState<ArrayBuffer | null>(null);
  const [convertError, setConvertError] = useState<string | null>(null);

  // CSV/TSV 先转成标准 xlsx 容器，统一交给 WASM 网格渲染
  useEffect(() => {
    let cancelled = false;
    setWorkbookBuffer(null);
    setConvertError(null);
    const lower = fileName.toLowerCase();
    if (lower.endsWith('.csv') || lower.endsWith('.tsv')) {
      try {
        const text = new TextDecoder('utf-8').decode(data).replace(/^﻿/, '');
        const wb = XLSX.read(text, { type: 'string', FS: lower.endsWith('.tsv') ? '\t' : ',' });
        const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
        if (!cancelled) setWorkbookBuffer(out);
      } catch (err) {
        if (!cancelled) setConvertError(err instanceof Error ? err.message : '表格读取失败');
      }
    } else {
      setWorkbookBuffer(data);
    }
    return () => { cancelled = true; };
  }, [data, fileName]);

  const handleOpenLink = useCallback((url: string) => {
    if (url.startsWith('#')) return;
    if (/^https?:\/\//iu.test(url) && onOpenExternalUrl) onOpenExternalUrl(url);
  }, [onOpenExternalUrl]);

  if (convertError) {
    return <div className="flex h-full items-center justify-center p-6 text-body-sm text-danger">{convertError}</div>;
  }
  if (!workbookBuffer) {
    return (
      <div className="flex h-full items-center justify-center gap-2 bg-surface text-body-sm text-muted">
        <Loader2 size={18} className="animate-spin text-brand-fg" />
      </div>
    );
  }

  return (
    <ExcelGridWithController
      buffer={workbookBuffer}
      fileName={fileName}
      isDark={isDark}
      onOpenLink={handleOpenLink}
    />
  );
}

function ExcelGridWithController({
  buffer,
  fileName,
  isDark,
  onOpenLink,
}: {
  buffer: ArrayBuffer;
  fileName: string;
  isDark: boolean;
  onOpenLink: (url: string) => void;
}) {
  const controller = useXlsxViewerController({ file: buffer, fileName, readOnly: true, useWorker: true });
  const activeAddress = controller.selectedRangeAddress || controller.activeCellAddress || '';

  const quoteSelection = () => {
    if (!controller.selectedValue && !controller.selectedFormula) return;
    const sheetName = controller.activeSheet?.name || controller.activeTab?.name || '';
    const loc = `${sheetName}${activeAddress ? `!${activeAddress}` : ''}`;
    const valueText = controller.selectedValue || controller.selectedFormula;
    const formulaLine = controller.selectedFormula && controller.selectedFormula !== valueText ? `\n（公式：${controller.selectedFormula}）` : '';
    sendQuoteToChat({
      fileName,
      quote: `${loc}\n${valueText}${formulaLine}`,
      locationHint: sheetName || undefined,
    });
  };

  return (
    <div
      className="flex h-full min-h-0 flex-col overflow-hidden bg-surface"
      onClickCapture={(e) => {
        const a = (e.target as HTMLElement | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
        if (!a) return;
        const href = a.getAttribute('href') || '';
        if (!href || href.startsWith('#')) return;
        e.preventDefault();
        e.stopPropagation();
        onOpenLink(href);
      }}
    >
      {/* Sheet 标签条 */}
      <div className="flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b border-line bg-subtle/50 px-2 [scrollbar-width:none]" role="tablist" aria-label="工作表">
        {controller.tabs.map((tab, i) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={i === controller.activeTabIndex}
            onClick={() => controller.setActiveTabIndex(i)}
            className={
              i === controller.activeTabIndex
                ? 'h-7 shrink-0 rounded-md bg-surface px-3 text-caption font-medium text-brand-fg shadow-xs ring-1 ring-line'
                : 'h-7 shrink-0 rounded-md px-3 text-caption text-muted transition-colors hover:bg-hover hover:text-ink'
            }
          >
            {tab.name}
          </button>
        ))}
      </div>

      {/* 名称框 + 公式栏（只读展示，像 Excel 一样清晰看到当前单元格与公式） */}
      <div className="flex h-8 shrink-0 items-center border-b border-line bg-surface text-[12px]">
        <div className="flex h-full w-24 shrink-0 items-center justify-center border-r border-line bg-subtle/40 px-2 font-mono text-[11px] text-secondary">
          <span className="truncate" title={activeAddress}>{activeAddress || 'A1'}</span>
        </div>
        <div className="flex h-full w-7 shrink-0 items-center justify-center border-r border-line font-serif italic text-muted">fx</div>
        <div className="min-w-0 flex-1 truncate px-3 font-mono text-[11.5px] text-ink" title={controller.selectedFormula || controller.selectedValue}>
          {controller.selectedFormula || controller.selectedValue || ''}
        </div>
        {(controller.selectedValue || controller.selectedFormula) && (
          <button
            type="button"
            onClick={quoteSelection}
            title="把选中单元格引用到对话输入框"
            className="mr-2 flex h-6 shrink-0 items-center gap-1 rounded-md px-2 text-caption text-brand-fg transition-colors hover:bg-brand-soft"
          >
            <MessageSquarePlus size={12} />
            <span>引用</span>
          </button>
        )}
      </div>

      {/* 原生 Canvas 网格（保留原字体/配色/边框/合并/冻结/公式/图表/图片） */}
      <div className="min-h-0 flex-1">
        <XlsxViewer
          controller={controller}
          height="100%"
          isDark={isDark}
          readOnly
          rounded={false}
          allowResizeInReadOnly
          showImages
          experimentalCanvas
          enableGestureZoom={false}
          showDefaultToolbar={false}
          loadingState={<div className="flex h-full items-center justify-center gap-2 bg-surface text-body-sm text-muted"><Loader2 size={18} className="animate-spin text-brand-fg" /></div>}
          errorState={(err) => <div className="flex h-full items-center justify-center p-6 text-center text-body-sm text-danger">{err.message || '表格解析失败'}</div>}
        />
      </div>

      {/* 底部缩放条 */}
      <div className="flex h-8 shrink-0 items-center justify-end gap-1 border-t border-line bg-surface px-3 text-caption text-secondary">
        <button
          type="button"
          disabled={!controller.canZoomOut}
          onClick={() => controller.setZoomScale(Math.max(controller.minZoomScale, controller.zoomScale - 10))}
          className="flex h-6 w-6 items-center justify-center rounded hover:bg-hover disabled:opacity-35"
          aria-label="缩小表格"
        >
          <Minus size={12} />
        </button>
        <button
          type="button"
          onClick={() => controller.setZoomScale(100)}
          className="min-w-[44px] rounded px-1.5 text-center tabular-nums hover:bg-hover"
          title="点击恢复 100%"
        >
          {Math.round(controller.zoomScale)}%
        </button>
        <button
          type="button"
          disabled={!controller.canZoomIn}
          onClick={() => controller.setZoomScale(Math.min(controller.maxZoomScale, controller.zoomScale + 10))}
          className="flex h-6 w-6 items-center justify-center rounded hover:bg-hover disabled:opacity-35"
          aria-label="放大表格"
        >
          <Plus size={12} />
        </button>
      </div>
    </div>
  );
}
