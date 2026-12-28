import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  FileSpreadsheet,
  Terminal,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Cpu,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { cn } from '../../lib/cn';
import { COLLAPSE_VARIANTS } from '../../lib/motion';
import type { HarnessMessageTrace, HarnessTraceStep } from '../../types/workspace';

function formatDuration(ms?: number): string {
  if (ms === undefined || !Number.isFinite(ms) || ms <= 0) return '';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function StepIcon({ step }: { step: HarnessTraceStep }) {
  if (step.status === 'running') {
    return <Loader2 size={13} className="shrink-0 animate-spin text-ink" />;
  }
  if (step.status === 'awaiting_confirmation') {
    return <Clock size={13} className="shrink-0 text-amber-600 dark:text-amber-400" />;
  }
  if (step.status === 'failed' || step.status === 'denied') {
    return <AlertCircle size={13} className="shrink-0 text-rose-600 dark:text-rose-400" />;
  }
  if (/^(office_|word_|sheet_|slide_|pdf_)/u.test(step.toolName || '')) return <FileSpreadsheet size={13} className="shrink-0 text-brand-fg" />;
  if (step.toolName?.startsWith('sandbox_')) return <Terminal size={13} className="shrink-0 text-brand-fg" />;
  if (step.kind === 'retrieval') return <Search size={13} className="shrink-0 text-secondary" />;
  if (step.kind === 'route') return <RefreshCw size={13} className="shrink-0 text-amber-600 dark:text-amber-400" />;
  if (step.kind === 'citation_check') return <ShieldCheck size={13} className="shrink-0 text-emerald-600 dark:text-emerald-400" />;
  return <Wrench size={13} className="shrink-0 text-secondary" />;
}

/** 极简可折叠 Harness Agent 执行轨迹卡片（运行中自动展开，完成后收起为一行摘要） */
export function HarnessTraceCard({
  trace,
  isStreaming,
}: {
  trace: HarnessMessageTrace;
  isStreaming: boolean;
}) {
  const hasRunningStep = trace.steps.some(
    (step) => step.status === 'running' || step.status === 'awaiting_confirmation',
  );
  const isActive = isStreaming || hasRunningStep;
  const [expanded, setExpanded] = useState(isActive);
  const [userToggled, setUserToggled] = useState(false);

  useEffect(() => {
    if (!userToggled) {
      setExpanded(isActive);
    }
  }, [isActive, userToggled]);

  if (trace.steps.length === 0) return null;

  const runningStep = trace.steps.find(
    (step) => step.status === 'running' || step.status === 'awaiting_confirmation',
  );
  const totalElapsedMs =
    trace.finishedAt && trace.finishedAt > trace.startedAt
      ? trace.finishedAt - trace.startedAt
      : trace.steps.reduce((acc, s) => acc + (s.durationMs ?? 0), 0);

  const summaryTitle = runningStep
    ? runningStep.status === 'awaiting_confirmation'
      ? `等待确认：${runningStep.title}`
      : `正在执行：${runningStep.title}…`
    : `已完成 ${trace.steps.length} 步检索与工具推理`;

  return (
    <div className="mb-3 overflow-hidden rounded-xl border border-line bg-surface/80">
      <button
        type="button"
        onClick={() => {
          setUserToggled(true);
          setExpanded((open) => !open);
        }}
        className="flex w-full items-center justify-between gap-2 px-3.5 py-2 text-left transition-colors hover:bg-hover/60"
      >
        <div className="flex min-w-0 items-center gap-2">
          {isActive ? (
            <Loader2 size={13.5} className="shrink-0 animate-spin text-ink" />
          ) : (
            <Cpu size={13.5} className="shrink-0 text-secondary" />
          )}
          <span className="truncate text-label font-medium text-ink">{summaryTitle}</span>
        </div>

        <div className="flex shrink-0 items-center gap-2 text-caption text-muted">
          {!isActive && totalElapsedMs > 0 && (
            <span className="tabular-nums">{formatDuration(totalElapsedMs)}</span>
          )}
          {expanded ? <ChevronDown size={13.5} /> : <ChevronRight size={13.5} />}
        </div>
      </button>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            key="trace-body"
            variants={COLLAPSE_VARIANTS}
            initial="hidden"
            animate="visible"
            exit="exit"
            className="overflow-hidden border-t border-line/80 bg-subtle/30"
          >
            <div className="px-3.5 py-2.5">
              <ol className="space-y-2">
                {trace.steps.map((step) => (
                  <li key={step.id} className="flex items-start justify-between gap-3 text-caption">
                    <div className="flex min-w-0 items-start gap-2">
                      <span className="mt-0.5">
                        <StepIcon step={step} />
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={cn(
                              'font-medium',
                              step.status === 'failed' || step.status === 'denied'
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-ink',
                            )}
                          >
                            {step.title}
                          </span>
                          {step.status === 'succeeded' && step.kind === 'tool' && (
                            <Check size={11.5} className="text-emerald-600 dark:text-emerald-400" />
                          )}
                        </div>
                        {step.detail && (
                          <p className="mt-0.5 break-words text-micro leading-relaxed text-muted">
                            {step.detail}
                          </p>
                        )}
                      </div>
                    </div>
                    {step.durationMs !== undefined && step.durationMs > 0 && (
                      <span className="shrink-0 tabular-nums text-micro text-muted">
                        {formatDuration(step.durationMs)}
                      </span>
                    )}
                  </li>
                ))}
              </ol>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
