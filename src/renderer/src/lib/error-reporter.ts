export type FrontendErrorSource = 'render' | 'runtime' | 'promise' | 'api' | 'app';

export type ErrorPanelMode = 'hidden' | 'expanded' | 'minimized';

export interface FrontendErrorEntry {
  id: string;
  source: FrontendErrorSource;
  title: string;
  message: string;
  detail?: string;
  stack?: string;
  statusCode?: number;
  method?: string;
  url?: string;
  timestamp: number;
  count: number;
}

export interface ReportFrontendErrorInput {
  source?: FrontendErrorSource;
  title?: string;
  message: string;
  detail?: string;
  stack?: string;
  statusCode?: number;
  method?: string;
  url?: string;
  forceExpand?: boolean;
}

export interface FrontendErrorStoreSnapshot {
  entries: FrontendErrorEntry[];
  panelMode: ErrorPanelMode;
  unreadCount: number;
}

const MAX_ERROR_ENTRIES = 50;
const DEDUPE_WINDOW_MS = 15_000;

const BENIGN_MESSAGE_PATTERNS = [
  /ResizeObserver loop completed with undelivered notifications/iu,
  /ResizeObserver loop limit exceeded/iu,
  /Transport destroyed/iu,
  /RenderingCancelledException/iu,
  /Worker was terminated/iu,
];

let entries: FrontendErrorEntry[] = [];
let panelMode: ErrorPanelMode = 'hidden';
let unreadCount = 0;
let sequence = 0;
let globalCaptureInstalled = false;

let snapshot: FrontendErrorStoreSnapshot = {
  entries,
  panelMode,
  unreadCount,
};

const listeners = new Set<() => void>();
const reportedErrorObjects = new WeakSet<object>();

export function markErrorAsReported(error: unknown): void {
  if (error && typeof error === 'object') {
    reportedErrorObjects.add(error);
  }
}

export function isErrorReported(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && reportedErrorObjects.has(error));
}

function emitChange(): void {
  snapshot = {
    entries,
    panelMode,
    unreadCount,
  };
  for (const listener of listeners) {
    listener();
  }
}

function isAbortLikeError(value: unknown): boolean {
  if (!value) return false;
  if (value instanceof DOMException && value.name === 'AbortError') return true;
  if (value instanceof Error && value.name === 'AbortError') return true;
  if (typeof value === 'object' && 'name' in value && (value as { name?: unknown }).name === 'AbortError') {
    return true;
  }
  return false;
}

function isBenignMessage(message: string): boolean {
  return BENIGN_MESSAGE_PATTERNS.some((pattern) => pattern.test(message));
}

function defaultTitleForSource(source: FrontendErrorSource, method?: string, url?: string, statusCode?: number): string {
  if (source === 'api') {
    const reqPart = [method?.toUpperCase(), url].filter(Boolean).join(' ');
    if (reqPart && statusCode) return `${reqPart} · ${statusCode}`;
    if (reqPart) return reqPart;
    return statusCode ? `接口异常 (${statusCode})` : '接口请求失败';
  }
  if (source === 'render') return '页面渲染异常';
  if (source === 'runtime') return '运行时异常';
  if (source === 'promise') return '未处理的异步异常';
  return '应用异常';
}

function normalizeText(value: string | undefined, maxLength = 4000): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.length > maxLength ? `${trimmed.slice(0, maxLength)}\n…(已截断)` : trimmed;
}

export function subscribeFrontendErrors(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getFrontendErrorsSnapshot(): FrontendErrorStoreSnapshot {
  return snapshot;
}

export function reportFrontendError(input: ReportFrontendErrorInput): string | null {
  const cleanMessage = normalizeText(input.message, 1000) || '发生未知错误';
  if (isBenignMessage(cleanMessage)) return null;

  const source: FrontendErrorSource = input.source ?? 'app';
  const now = Date.now();
  const method = input.method?.toUpperCase();
  const url = normalizeText(input.url, 400);
  const title = normalizeText(input.title, 200) || defaultTitleForSource(source, method, url, input.statusCode);
  const detail = normalizeText(input.detail, 4000);
  const stack = normalizeText(input.stack, 6000);

  const existingIndex = entries.findIndex(
    (item) =>
      item.source === source &&
      item.message === cleanMessage &&
      item.url === url &&
      item.statusCode === input.statusCode &&
      now - item.timestamp <= DEDUPE_WINDOW_MS,
  );

  let targetId: string;
  if (existingIndex >= 0) {
    const existing = entries[existingIndex]!;
    targetId = existing.id;
    const updated: FrontendErrorEntry = {
      ...existing,
      title,
      detail: detail ?? existing.detail,
      stack: stack ?? existing.stack,
      timestamp: now,
      count: existing.count + 1,
    };
    entries = [updated, ...entries.filter((_, index) => index !== existingIndex)];
  } else {
    sequence += 1;
    targetId = `err-${now}-${sequence}`;
    const entry: FrontendErrorEntry = {
      id: targetId,
      source,
      title,
      message: cleanMessage,
      detail,
      stack,
      statusCode: input.statusCode,
      method,
      url,
      timestamp: now,
      count: 1,
    };
    entries = [entry, ...entries].slice(0, MAX_ERROR_ENTRIES);
  }

  if (input.forceExpand || panelMode === 'hidden') {
    panelMode = 'expanded';
    unreadCount = 0;
  } else if (panelMode === 'minimized') {
    unreadCount += 1;
  }

  emitChange();
  return targetId;
}

export function reportApiError(params: {
  method?: string;
  url: string;
  statusCode?: number;
  message: string;
  detail?: string;
  error?: unknown;
}): string | null {
  if (isAbortLikeError(params.error)) return null;
  const stack = params.error instanceof Error ? params.error.stack : undefined;
  return reportFrontendError({
    source: 'api',
    method: params.method ?? 'GET',
    url: params.url,
    statusCode: params.statusCode,
    message: params.message,
    detail: params.detail,
    stack,
  });
}

export function expandErrorPanel(): void {
  if (entries.length === 0) return;
  panelMode = 'expanded';
  unreadCount = 0;
  emitChange();
}

export function minimizeErrorPanel(): void {
  if (entries.length === 0) {
    panelMode = 'hidden';
  } else {
    panelMode = 'minimized';
  }
  emitChange();
}

export function dismissErrorEntry(id: string): void {
  const next = entries.filter((item) => item.id !== id);
  if (next.length === entries.length) return;
  entries = next;
  if (entries.length === 0) {
    panelMode = 'hidden';
    unreadCount = 0;
  }
  emitChange();
}

export function clearAllFrontendErrors(): void {
  if (entries.length === 0 && panelMode === 'hidden') return;
  entries = [];
  panelMode = 'hidden';
  unreadCount = 0;
  emitChange();
}

export function formatErrorEntryForCopy(entry: FrontendErrorEntry): string {
  const lines: string[] = [
    `[${new Date(entry.timestamp).toLocaleString('zh-CN', { hour12: false })}] [${entry.source.toUpperCase()}] ${entry.title}`,
    `错误信息: ${entry.message}`,
  ];
  if (entry.count > 1) lines.push(`重复次数: ${entry.count}`);
  if (entry.method || entry.url) {
    lines.push(`请求地址: ${[entry.method, entry.url].filter(Boolean).join(' ')}${entry.statusCode ? ` (HTTP ${entry.statusCode})` : ''}`);
  }
  if (typeof window !== 'undefined') {
    lines.push(`当前页面: ${window.location.href}`);
  }
  if (entry.detail) {
    lines.push(`详细信息:\n${entry.detail}`);
  }
  if (entry.stack) {
    lines.push(`调用堆栈:\n${entry.stack}`);
  }
  return lines.join('\n');
}

export function formatAllErrorsForCopy(list: FrontendErrorEntry[]): string {
  return list.map((entry, index) => `#${index + 1}\n${formatErrorEntryForCopy(entry)}`).join('\n\n====================\n\n');
}

function serializeUnknownReason(reason: unknown): { message: string; detail?: string; stack?: string } {
  if (reason instanceof Error) {
    const statusCode =
      'statusCode' in reason && typeof (reason as { statusCode?: unknown }).statusCode === 'number'
        ? (reason as { statusCode: number }).statusCode
        : undefined;
    return {
      message: reason.message || reason.name || '未知错误',
      detail: statusCode ? `HTTP 状态码: ${statusCode}` : undefined,
      stack: reason.stack,
    };
  }
  if (typeof reason === 'string') {
    return { message: reason };
  }
  try {
    return {
      message: '异步任务抛出非标准异常',
      detail: JSON.stringify(reason, null, 2),
    };
  } catch {
    return { message: String(reason) };
  }
}

export function installGlobalErrorCapture(): void {
  if (globalCaptureInstalled || typeof window === 'undefined') return;
  globalCaptureInstalled = true;

  window.addEventListener('error', (event: ErrorEvent) => {
    const errorObj = event.error;
    if (isAbortLikeError(errorObj) || isErrorReported(errorObj)) return;
    markErrorAsReported(errorObj);
    const message =
      (errorObj instanceof Error && errorObj.message) ||
      event.message ||
      '脚本运行出错';
    const location =
      event.filename
        ? `${event.filename}${event.lineno ? `:${event.lineno}` : ''}${event.colno ? `:${event.colno}` : ''}`
        : undefined;
    reportFrontendError({
      source: 'runtime',
      title: errorObj instanceof Error && errorObj.name && errorObj.name !== 'Error' ? errorObj.name : '运行时异常',
      message,
      detail: location ? `触发位置: ${location}` : undefined,
      stack: errorObj instanceof Error ? errorObj.stack : undefined,
    });
  });

  window.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
    if (isAbortLikeError(event.reason) || isErrorReported(event.reason)) return;
    if (event.reason instanceof Error && isBenignMessage(event.reason.message)) return;
    if (typeof event.reason === 'string' && isBenignMessage(event.reason)) return;
    markErrorAsReported(event.reason);
    const parsed = serializeUnknownReason(event.reason);
    const statusCode =
      event.reason &&
      typeof event.reason === 'object' &&
      'statusCode' in event.reason &&
      typeof (event.reason as { statusCode?: unknown }).statusCode === 'number'
        ? (event.reason as { statusCode: number }).statusCode
        : undefined;
    reportFrontendError({
      source: statusCode ? 'api' : 'promise',
      title: statusCode ? `未处理的接口异常 (${statusCode})` : '未处理的异步异常',
      message: parsed.message,
      detail: parsed.detail,
      stack: parsed.stack,
      statusCode,
    });
  });
}
