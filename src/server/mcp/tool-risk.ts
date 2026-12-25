/**
 * 外部 MCP 工具只读/写入判定：
 * 1. 工具发现时优先读取 MCP 协议官方 annotations.readOnlyHint / destructiveHint 并落库到 readOnly；
 * 2. 未提供有效注解时按工具名的动作词元推断（兼容驼峰、蛇形、连字符命名，如 notion-search、get_page、queryDataSources）。
 *
 * 设计原则「宁可保守当写入确认，也不把删除当只读放行」：
 * 只要名称中出现明显的写/删/改动作词，一律视为非只读；仅在动作词明确是只读查询时才判为只读。
 */

const READ_ONLY_VERBS = new Set([
  'search', 'get', 'fetch', 'read', 'list', 'query', 'find', 'retrieve', 'lookup',
  'download', 'export', 'describe', 'inspect', 'preview', 'check', 'status', 'stats',
  'health', 'info', 'detail', 'details', 'view', 'show', 'count', 'explain',
]);

const WRITE_VERBS = new Set([
  'create', 'update', 'delete', 'remove', 'move', 'upload', 'write', 'set', 'insert',
  'patch', 'edit', 'modify', 'add', 'post', 'put', 'send', 'publish', 'submit', 'approve',
  'reject', 'cancel', 'complete', 'close', 'open', 'start', 'stop', 'run', 'execute',
  'trigger', 'enable', 'disable', 'archive', 'restore', 'duplicate', 'convert', 'share',
  'grant', 'revoke', 'assign', 'merge', 'sync', 'import', 'invite', 'reply', 'comment',
  'rename', 'replace', 'clear', 'reset', 'mark', 'resolve', 'trash', 'purge', 'destroy',
]);

function isReadOnlyByName(name: string): boolean {
  const camelSplit = name.replace(/([a-z0-9])([A-Z])/gu, '$1 $2').toLowerCase();
  const tokens = camelSplit.split(/[^a-z0-9]+/u).filter(Boolean);
  const actionIdx = tokens.findIndex(t => READ_ONLY_VERBS.has(t) || WRITE_VERBS.has(t));
  if (actionIdx < 0) return false;
  const actionVerb = tokens[actionIdx]!;
  if (WRITE_VERBS.has(actionVerb)) return false;
  // 只读动词后面不能紧跟写动作词（防御 get_and_delete 之类组合命名）
  return !tokens.slice(actionIdx + 1).some(t => WRITE_VERBS.has(t));
}

export function isMcpToolReadOnly(tool: { name: string; readOnly?: boolean }): boolean {
  if (typeof tool.readOnly === 'boolean') return tool.readOnly;
  return isReadOnlyByName(tool.name);
}

/** 供工具发现阶段结合 MCP annotations 计算 readOnly 标记并落库。 */
export function resolveDiscoveredToolReadOnly(name: string, annotations?: unknown): boolean {
  if (annotations && typeof annotations === 'object') {
    const a = annotations as Record<string, unknown>;
    if (a.readOnlyHint === true && a.destructiveHint !== true) return true;
    if (a.destructiveHint === true) return false;
  }
  return isReadOnlyByName(name);
}
