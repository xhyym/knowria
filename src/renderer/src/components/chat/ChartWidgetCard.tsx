import { useMemo, useState } from 'react';
import { BarChart3, LineChart, PieChart, Table2 } from 'lucide-react';
import type { ChatMessageWidget } from '../../../../shared/contracts';
import { cn } from '../../lib/cn';

type ChartType = ChatMessageWidget['chartType'];

const PALETTE = ['#5b4ce6', '#10b981', '#f59e0b', '#3b82f6', '#ec4899', '#14b8a6', '#f97316', '#8b5cf6'];

function polar(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function donutPath(cx: number, cy: number, rOuter: number, rInner: number, startAngle: number, endAngle: number): string {
  const p1 = polar(cx, cy, rOuter, endAngle);
  const p2 = polar(cx, cy, rOuter, startAngle);
  const p3 = polar(cx, cy, rInner, startAngle);
  const p4 = polar(cx, cy, rInner, endAngle);
  const large = endAngle - startAngle > 180 ? 1 : 0;
  return [
    `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`,
    `A ${rOuter} ${rOuter} 0 ${large} 0 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`,
    `L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)}`,
    `A ${rInner} ${rInner} 0 ${large} 1 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)}`,
    'Z',
  ].join(' ');
}

function toSafeNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string') {
    const cleaned = value.trim().replace(/[,%\s]+/gu, '');
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

export function ChartWidgetCard({ widget }: { widget: ChatMessageWidget }) {
  const [type, setType] = useState<ChartType>(widget.chartType);
  const [showTable, setShowTable] = useState(false);
  const [hover, setHover] = useState<{ text: string } | null>(null);

  const categories = (widget.categories ?? []).slice(0, 30);
  const series = (widget.series ?? []).slice(0, 8).map((s, idx) => ({
    ...s,
    color: s.color || PALETTE[idx % PALETTE.length]!,
    values: categories.map((_, i) => toSafeNumber(s.values?.[i])),
  }));
  const unit = widget.unit || '';

  const { maxValue, minValue } = useMemo(() => {
    const all = series.flatMap(s => s.values).filter(Number.isFinite);
    const max = all.length > 0 ? Math.max(1, ...all.map(v => Math.abs(v))) : 1;
    const min = all.length > 0 ? Math.min(0, ...all) : 0;
    return { maxValue: max, minValue: min };
  }, [series]);

  const isPieLike = type === 'pie' || type === 'doughnut';

  return (
    <div className="my-3 w-full max-w-[560px] rounded-2xl border border-line bg-surface p-4 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          {widget.title && <h4 className="text-body font-semibold text-ink">{widget.title}</h4>}
          {widget.subtitle && <p className="mt-0.5 text-caption text-muted">{widget.subtitle}</p>}
        </div>
        <div className="flex items-center gap-1 rounded-lg bg-subtle p-0.5">
          <button
            type="button"
            title="柱状图"
            onClick={() => setType('bar')}
            className={cn('flex h-7 w-7 items-center justify-center rounded-md', type === 'bar' ? 'bg-surface text-brand-fg shadow-xs' : 'text-muted hover:text-ink')}
          >
            <BarChart3 size={14} />
          </button>
          <button
            type="button"
            title="折线图"
            onClick={() => setType('line')}
            className={cn('flex h-7 w-7 items-center justify-center rounded-md', type === 'line' || type === 'area' ? 'bg-surface text-brand-fg shadow-xs' : 'text-muted hover:text-ink')}
          >
            <LineChart size={14} />
          </button>
          <button
            type="button"
            title="饼图/占比"
            onClick={() => setType('pie')}
            className={cn('flex h-7 w-7 items-center justify-center rounded-md', isPieLike || type === 'radar' ? 'bg-surface text-brand-fg shadow-xs' : 'text-muted hover:text-ink')}
          >
            <PieChart size={14} />
          </button>
          <button
            type="button"
            title={showTable ? '返回图表' : '查看数据表'}
            onClick={() => setShowTable(v => !v)}
            className={cn('flex h-7 w-7 items-center justify-center rounded-md', showTable ? 'bg-surface text-brand-fg shadow-xs' : 'text-muted hover:text-ink')}
          >
            <Table2 size={14} />
          </button>
        </div>
      </div>

      {series.length > 0 && !isPieLike && type !== 'radar' && (
        <div className="mt-2.5 flex flex-wrap items-center gap-3">
          {series.map(s => (
            <span key={s.name} className="inline-flex items-center gap-1.5 text-caption text-secondary">
              <span className="h-2.5 w-2.5 rounded-xs" style={{ backgroundColor: s.color }} />
              {s.name}
            </span>
          ))}
          {unit && <span className="ml-auto text-caption text-muted">单位：{unit}</span>}
        </div>
      )}

      <div className="relative mt-2 min-h-[210px]">
        {showTable ? (
          <div className="max-h-64 overflow-auto rounded-lg border border-line">
            <table className="w-full border-collapse text-caption">
              <thead>
                <tr className="bg-subtle text-secondary">
                  <th className="px-2.5 py-1.5 text-left font-medium">项目</th>
                  {series.map(s => <th key={s.name} className="px-2.5 py-1.5 text-right font-medium">{s.name}</th>)}
                </tr>
              </thead>
              <tbody>
                {categories.map((cat, i) => (
                  <tr key={i} className="border-t border-line">
                    <td className="px-2.5 py-1.5 text-ink">{cat}</td>
                    {series.map(s => <td key={s.name} className="px-2.5 py-1.5 text-right tabular-nums text-secondary">{s.values[i]}{unit}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : series.length === 0 || categories.length === 0 ? (
          <div className="flex h-[210px] items-center justify-center rounded-lg border border-dashed border-line text-caption text-muted">
            暂无可展示的图表数据
          </div>
        ) : isPieLike ? (
          (() => {
            const pieSeries = series[0]!;
            const vals = pieSeries.values.map(v => Math.max(0, v));
            const total = vals.reduce((a, b) => a + b, 0) || 1;
            let angle = 0;
            const slices = vals.map((v, i) => {
              const sweep = (v / total) * 360;
              const start = angle;
              const end = angle + sweep;
              angle = end;
              const color = PALETTE[i % PALETTE.length]!;
              return { label: categories[i] || '', value: v, start, end: sweep >= 359.9 ? start + 359.9 : end, color };
            });
            return (
              <div className="flex flex-col items-center gap-4 sm:flex-row sm:justify-around">
                <svg viewBox="0 0 220 220" className="h-44 w-44 shrink-0">
                  {slices.map((s, i) => (
                    <path
                      key={i}
                      d={donutPath(110, 110, 95, type === 'doughnut' ? 58 : 0, s.start, s.end)}
                      fill={s.color}
                      stroke="var(--bg-surface)"
                      strokeWidth={1.5}
                      onMouseEnter={() => setHover({ text: `${s.label}：${s.value}${unit}（${((s.value / total) * 100).toFixed(1)}%）` })}
                      onMouseLeave={() => setHover(null)}
                      className="cursor-pointer transition-opacity hover:opacity-80"
                    />
                  ))}
                </svg>
                <div className="flex flex-wrap gap-2 sm:max-w-[240px]">
                  {slices.map((s, i) => (
                    <div key={i} className="flex w-full items-center gap-2 text-caption">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-xs" style={{ backgroundColor: s.color }} />
                      <span className="truncate text-ink">{s.label}</span>
                      <span className="ml-auto font-medium tabular-nums text-secondary">{((s.value / total) * 100).toFixed(1)}%</span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()
        ) : type === 'radar' ? (
          (() => {
            const cx = 160, cy = 105, r = 78;
            const n = Math.max(3, categories.length);
            const rings = [0.25, 0.5, 0.75, 1];
            return (
              <div className="flex justify-center">
                <svg viewBox="0 0 320 215" className="h-48 w-full max-w-sm">
                  {rings.map(ring => (
                    <polygon
                      key={ring}
                      points={categories.map((_, i) => { const p = polar(cx, cy, r * ring, (360 / n) * i); return `${p.x},${p.y}`; }).join(' ')}
                      fill="none" stroke="var(--border-line)" strokeWidth={1}
                    />
                  ))}
                  {categories.map((cat, i) => {
                    const p = polar(cx, cy, r + 12, (360 / n) * i);
                    const pLine = polar(cx, cy, r, (360 / n) * i);
                    return (
                      <g key={i}>
                        <line x1={cx} y1={cy} x2={pLine.x} y2={pLine.y} stroke="var(--border-line)" strokeWidth={1} />
                        <text x={p.x} y={p.y} textAnchor="middle" dominantBaseline="middle" fontSize={9} fill="var(--text-secondary)">{cat.slice(0, 6)}</text>
                      </g>
                    );
                  })}
                  {series.map((s, si) => {
                    const points = categories.map((_, i) => {
                      const ratio = Math.max(0, s.values[i]!) / maxValue;
                      const p = polar(cx, cy, r * Math.min(1, ratio), (360 / n) * i);
                      return `${p.x},${p.y}`;
                    }).join(' ');
                    return (
                      <polygon key={si} points={points} fill={s.color} fillOpacity={0.18} stroke={s.color} strokeWidth={2}
                        onMouseEnter={() => setHover({ text: `${s.name}：${s.values.map(v => v + unit).join(' / ')}` })}
                        onMouseLeave={() => setHover(null)} />
                    );
                  })}
                </svg>
              </div>
            );
          })()
        ) : type === 'line' || type === 'area' ? (
          (() => {
            const W = 520, H = 210, padL = 38, padR = 16, padT = 16, padB = 32;
            const plotW = W - padL - padR, plotH = H - padT - padB;
            const xAt = (i: number) => padL + (categories.length <= 1 ? plotW / 2 : (i / (categories.length - 1)) * plotW);
            const yAt = (v: number) => padT + plotH - ((v - minValue) / (maxValue - minValue || 1)) * plotH;
            const zeroY = yAt(Math.max(minValue, 0));
            return (
              <svg viewBox={`0 0 ${W} ${H}`} className="h-52 w-full overflow-visible">
                {[0, 0.25, 0.5, 0.75, 1].map(t => {
                  const y = padT + plotH * (1 - t);
                  return (
                    <g key={t}>
                      <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="var(--border-line)" strokeWidth={1} strokeDasharray={t === 0 ? undefined : '3 3'} />
                      <text x={padL - 6} y={y + 3} textAnchor="end" fontSize={9} fill="var(--text-muted)">{Math.round(minValue + (maxValue - minValue) * t)}</text>
                    </g>
                  );
                })}
                {series.map((s, si) => {
                  const pts = s.values.map((v, i) => `${xAt(i)},${yAt(v)}`).join(' ');
                  const areaD = `M ${xAt(0)},${zeroY} L ${s.values.map((v, i) => `${xAt(i)},${yAt(v)}`).join(' L ')} L ${xAt(s.values.length - 1)},${zeroY} Z`;
                  return (
                    <g key={si}>
                      {type === 'area' && <path d={areaD} fill={s.color} fillOpacity={0.12} />}
                      <polyline points={pts} fill="none" stroke={s.color} strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round" />
                      {s.values.map((v, i) => (
                        <circle
                          key={i} cx={xAt(i)} cy={yAt(v)} r={3.5} fill={s.color}
                          onMouseEnter={() => setHover({ text: `${categories[i]} · ${s.name}：${v}${unit}` })}
                          onMouseLeave={() => setHover(null)}
                          className="cursor-pointer"
                        />
                      ))}
                    </g>
                  );
                })}
                {categories.map((c, i) => (
                  <text key={i} x={xAt(i)} y={H - 10} textAnchor="middle" fontSize={9} fill="var(--text-muted)">
                    {categories.length > 10 && i % 2 !== 0 ? '' : c.slice(0, 6)}
                  </text>
                ))}
              </svg>
            );
          })()
        ) : (
          (() => {
            return (
              <div className="flex items-end gap-2 overflow-x-auto pt-2 pb-1" style={{ minHeight: 205 }}>
                {categories.map((cat, ci) => {
                  const groupMax = maxValue;
                  return (
                    <div key={ci} className="flex min-w-[42px] flex-1 flex-col items-center gap-1.5">
                      <div className="flex h-[160px] w-full items-end justify-center gap-1">
                        {series.map((s, si) => {
                          const v = s.values[ci] ?? 0;
                          const h = Math.max(3, Math.round((Math.abs(v) / groupMax) * 150));
                          return (
                            <div
                              key={si}
                              style={{ height: h, backgroundColor: s.color }}
                              className="w-4 max-w-[28px] rounded-t-md transition-opacity hover:opacity-80"
                              title={`${cat} · ${s.name}：${v}${unit}`}
                              onMouseEnter={() => setHover({ text: `${cat} · ${s.name}：${v}${unit}` })}
                              onMouseLeave={() => setHover(null)}
                            />
                          );
                        })}
                      </div>
                      <span className="w-full truncate text-center text-[11px] text-muted" title={cat}>{cat.slice(0, 8)}</span>
                    </div>
                  );
                })}
              </div>
            );
          })()
        )}
        {hover && (
          <div className="pointer-events-none absolute bottom-1 left-1/2 -translate-x-1/2 rounded-lg bg-ink/90 px-2.5 py-1 text-[11px] text-white shadow-md">
            {hover.text}
          </div>
        )}
      </div>
    </div>
  );
}
