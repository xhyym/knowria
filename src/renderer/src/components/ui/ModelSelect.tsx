import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Plus } from 'lucide-react';
import { cn } from '../../lib/cn';

export interface ModelSelectOption {
  label: string;
  value: string;
}

interface ModelSelectProps {
  value: string;
  options: ModelSelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  /** 支持输入关键字筛选 */
  filterable?: boolean;
  /** 支持输入列表中没有的新值并按回车/点击创建 */
  creatable?: boolean;
  ariaLabel?: string;
}

/**
 * Knowria C 端统一下拉选择器（替代原生框架默认皮肤的 Select）：
 * - 触发框固定 36px 高、10px 圆角、13px 字号；
 * - 弹出层通过 Portal 挂到 body，圆角 12px + 柔和阴影 + 6px 内边距；
 * - 选项 36px 行高、8px 圆角，hover 浅灰、选中品牌柔底 + 右侧对勾；
 * - 支持搜索过滤、creatable 直接输入新值、键盘上下/回车/Esc 与点击外部关闭。
 */
export function ModelSelect({
  value,
  options,
  onChange,
  placeholder = '请选择',
  disabled = false,
  filterable = false,
  creatable = false,
  ariaLabel,
}: ModelSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlight, setHighlight] = useState(0);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; openUp: boolean } | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selectedLabel = options.find(o => o.value === value)?.label ?? '';

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!filterable || !q) return options;
    return options.filter(o => o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q));
  }, [options, query, filterable]);

  const showCreateRow = Boolean(
    creatable && query.trim() && !filtered.some(o => o.value === query.trim()),
  );
  const totalRows = filtered.length + (showCreateRow ? 1 : 0);

  const computePosition = () => {
    const el = rootRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const estHeight = Math.min(280, Math.max(48, totalRows * 36 + 12));
    const spaceBelow = window.innerHeight - r.bottom - 12;
    const openUp = spaceBelow < estHeight && r.top > estHeight;
    setPos({
      left: Math.max(8, Math.min(r.left, window.innerWidth - r.width - 8)),
      top: openUp ? r.top - estHeight - 6 : r.bottom + 6,
      width: r.width,
      openUp,
    });
  };

  useLayoutEffect(() => {
    if (open) computePosition();
  }, [open, totalRows]);

  useEffect(() => {
    if (!open) return;
    // 捕获阶段拦截 Esc：先收起下拉，阻止冒泡到外层 Dialog/Drawer 触发整体关闭
    const onKeyDownCapture = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('keydown', onKeyDownCapture, true);
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (rootRef.current?.contains(target) || popRef.current?.contains(target)) return;
      setOpen(false);
      setQuery('');
    };
    const onReposition = () => computePosition();
    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as Node;
      if (rootRef.current?.contains(target) || popRef.current?.contains(target)) return;
      // 焦点移出到其它控件（非 body）时收起，兼容键盘 Tab 切换
      if (target !== document.body) {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', onDocDown);
    document.addEventListener('focusin', onFocusIn);
    window.addEventListener('resize', onReposition);
    window.addEventListener('scroll', onReposition, true);
    return () => {
      document.removeEventListener('keydown', onKeyDownCapture, true);
      document.removeEventListener('mousedown', onDocDown);
      document.removeEventListener('focusin', onFocusIn);
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
    };
  }, [open, totalRows]);

  useEffect(() => {
    if (open) {
      const selectedIdx = filtered.findIndex(o => o.value === value);
      setHighlight(selectedIdx >= 0 ? selectedIdx : 0);
      if (filterable) {
        // 聚焦搜索输入以便直接打字筛选
        setTimeout(() => inputRef.current?.focus(), 0);
      }
    } else {
      setQuery('');
    }
  }, [open]);

  const commitValue = (val: string) => {
    onChange(val);
    setOpen(false);
    setQuery('');
  };

  const handleTriggerClick = () => {
    if (disabled) return;
    setOpen(v => !v);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === ' ') {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlight(h => (totalRows > 0 ? (h + 1) % totalRows : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlight(h => (totalRows > 0 ? (h - 1 + totalRows) % totalRows : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (highlight < filtered.length && filtered[highlight]) {
        commitValue(filtered[highlight].value);
      } else if (showCreateRow) {
        commitValue(query.trim());
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      setQuery('');
    }
  };

  return (
    <div ref={rootRef} className="relative w-full" onKeyDown={handleKeyDown}>
      <div
        role="combobox"
        aria-expanded={open}
        aria-label={ariaLabel}
        tabIndex={disabled ? -1 : 0}
        onClick={handleTriggerClick}
        className={cn(
          'flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-[10px] border bg-surface px-3 text-[13px] transition-all outline-none',
          disabled && 'cursor-not-allowed opacity-55',
          open
            ? 'border-brand/55 ring-[3px] ring-brand/10 text-ink'
            : 'border-line text-ink hover:border-line-strong',
        )}
      >
        {open && filterable ? (
          <input
            ref={inputRef}
            value={query}
            onClick={e => e.stopPropagation()}
            onBlur={e => {
              // 鼠标点到弹层外（包括选项按钮 mousedown 已完成选择的场景）时收起；若目标是弹层内部选项则保持由 click 处理
              const nextTarget = e.relatedTarget as Node | null;
              if (nextTarget && (rootRef.current?.contains(nextTarget) || popRef.current?.contains(nextTarget))) return;
              // 延迟关闭以让 option 的 click 先执行
              window.setTimeout(() => {
                if (open && !rootRef.current?.contains(document.activeElement)) {
                  setOpen(false);
                  setQuery('');
                }
              }, 0);
            }}
            onChange={e => { setQuery(e.target.value); setHighlight(0); }}
            placeholder={selectedLabel || placeholder}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-muted"
          />
        ) : (
          <span className={cn('min-w-0 flex-1 truncate', !selectedLabel && !value && 'text-muted')}>
            {selectedLabel || value || placeholder}
          </span>
        )}
        <ChevronDown
          size={14}
          className={cn('shrink-0 text-muted transition-transform duration-150', open && 'rotate-180')}
        />
      </div>

      {open && pos && createPortal(
        <div
          ref={popRef}
          style={{
            position: 'fixed',
            left: pos.left,
            top: pos.top,
            width: pos.width,
            zIndex: 5000,
          }}
          className="overflow-hidden rounded-xl border border-line bg-surface p-1.5 shadow-[0_8px_32px_-4px_rgba(20,18,45,0.16),0_2px_8px_rgba(20,18,45,0.06)] dark:shadow-[0_16px_40px_rgba(0,0,0,0.5)]"
          role="listbox"
        >
          <div className="max-h-[240px] overflow-y-auto">
            {filtered.map((opt, idx) => {
              const isSelected = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setHighlight(idx)}
                  onClick={() => commitValue(opt.value)}
                  className={cn(
                    'flex h-9 w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left text-[13px] transition-colors',
                    isSelected
                      ? 'bg-brand-soft font-medium text-brand-fg'
                      : highlight === idx
                        ? 'bg-hover text-ink'
                        : 'text-secondary hover:bg-hover hover:text-ink',
                  )}
                >
                  <span className="truncate">{opt.label}</span>
                  {isSelected && <Check size={13.5} className="shrink-0 text-brand-fg" />}
                </button>
              );
            })}

            {showCreateRow && (
              <button
                type="button"
                onMouseEnter={() => setHighlight(filtered.length)}
                onClick={() => commitValue(query.trim())}
                className={cn(
                  'flex h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-[13px] transition-colors',
                  highlight === filtered.length ? 'bg-hover text-ink' : 'text-brand-fg hover:bg-brand-soft/50',
                )}
              >
                <Plus size={13} />
                <span className="truncate">使用「{query.trim()}」</span>
              </button>
            )}

            {filtered.length === 0 && !showCreateRow && (
              <div className="px-2.5 py-3 text-center text-[12px] text-muted">没有匹配的选项</div>
            )}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
