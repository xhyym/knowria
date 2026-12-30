import { randomUUID } from 'node:crypto';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type {
  AutomationDeliveryTarget,
  AutomationRule,
  AutomationRunRecord,
  AutomationScheduleConfig,
  AutomationTriggerType,
  CitationItem,
} from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { settingsRepository } from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { RequestContext } from './access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { runChatTurn } from './chat-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { writeFileInAuthorizedDirectory } from './local-directory-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { createNoteFromInput } from './note-service.ts';

const RULES_DOC_KEY = 'automation_rules_v1';
const RUNS_DOC_KEY = 'automation_runs_v1';
const MAX_AUTOMATION_RULES = 40;
const MAX_RUN_HISTORY = 120;
const SCHEDULER_TICK_MS = 30_000;

let storeLock: Promise<unknown> = Promise.resolve();
let schedulerTimer: NodeJS.Timeout | undefined;
const activeRuleRuns = new Set<string>();

function withStoreLock<T>(task: () => Promise<T>): Promise<T> {
  const next = storeLock.catch(() => undefined).then(task);
  storeLock = next.catch(() => undefined);
  return next;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function normalizeSchedule(raw: unknown): AutomationScheduleConfig {
  const record = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const kind = record.kind === 'interval' || record.kind === 'weekly' ? record.kind : 'daily';
  if (kind === 'interval') {
    return { kind, intervalMinutes: clampInt(record.intervalMinutes, 15, 10_080, 180) };
  }
  if (kind === 'weekly') {
    return {
      kind,
      weekday: clampInt(record.weekday, 0, 6, 5),
      hour: clampInt(record.hour, 0, 23, 17),
      minute: clampInt(record.minute, 0, 59, 0),
    };
  }
  return {
    kind: 'daily',
    hour: clampInt(record.hour, 0, 23, 9),
    minute: clampInt(record.minute, 0, 59, 0),
  };
}

/** 计算定时规则的下一次执行时间（按本机时区）。 */
export function computeNextScheduleRunAt(schedule: AutomationScheduleConfig, fromDate = new Date()): string {
  const base = new Date(fromDate.getTime());
  if (schedule.kind === 'interval') {
    const minutes = clampInt(schedule.intervalMinutes, 15, 10_080, 180);
    return new Date(base.getTime() + minutes * 60_000).toISOString();
  }
  const hour = clampInt(schedule.hour, 0, 23, 9);
  const minute = clampInt(schedule.minute, 0, 59, 0);
  if (schedule.kind === 'daily') {
    const candidate = new Date(base.getFullYear(), base.getMonth(), base.getDate(), hour, minute, 0, 0);
    if (candidate.getTime() <= base.getTime()) {
      candidate.setDate(candidate.getDate() + 1);
    }
    return candidate.toISOString();
  }
  const weekday = clampInt(schedule.weekday, 0, 6, 5);
  const candidate = new Date(base.getFullYear(), base.getMonth(), base.getDate(), hour, minute, 0, 0);
  let diffDays = (weekday - candidate.getDay() + 7) % 7;
  if (diffDays === 0 && candidate.getTime() <= base.getTime()) {
    diffDays = 7;
  }
  candidate.setDate(candidate.getDate() + diffDays);
  return candidate.toISOString();
}

function normalizeRules(raw: unknown): AutomationRule[] {
  if (!Array.isArray(raw)) return [];
  const now = new Date().toISOString();
  const out: AutomationRule[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : '';
    const workspaceId = typeof item.workspaceId === 'string' && item.workspaceId.trim() ? item.workspaceId.trim() : '';
    const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim().slice(0, 80) : '';
    const prompt = typeof item.prompt === 'string' && item.prompt.trim() ? item.prompt.trim().slice(0, 4000) : '';
    if (!id || !workspaceId || !name || !prompt || seen.has(id)) continue;
    seen.add(id);
    const triggerType: AutomationTriggerType = item.triggerType === 'folder_event' ? 'folder_event' : 'schedule';
    const deliveryTarget: AutomationDeliveryTarget = item.deliveryTarget === 'thread' || item.deliveryTarget === 'local_file'
      ? item.deliveryTarget
      : 'note';
    const schedule = triggerType === 'schedule' ? normalizeSchedule(item.schedule) : undefined;
    out.push({
      id,
      workspaceId,
      createdBy: typeof item.createdBy === 'string' && item.createdBy.trim() ? item.createdBy.trim() : 'local-user',
      name,
      ...(typeof item.description === 'string' && item.description.trim() ? { description: item.description.trim().slice(0, 200) } : {}),
      prompt,
      triggerType,
      ...(schedule ? { schedule } : {}),
      ...(typeof item.folderWatchId === 'string' && item.folderWatchId.trim() ? { folderWatchId: item.folderWatchId.trim() } : {}),
      ...(typeof item.spaceId === 'string' && item.spaceId.trim() ? { spaceId: item.spaceId.trim() } : {}),
      knowledgeBaseIds: Array.isArray(item.knowledgeBaseIds)
        ? [...new Set(item.knowledgeBaseIds.filter((v): v is string => typeof v === 'string' && v.trim().length > 0))].slice(0, 5)
        : [],
      deliveryTarget,
      ...(typeof item.localDirectoryId === 'string' && item.localDirectoryId.trim() ? { localDirectoryId: item.localDirectoryId.trim() } : {}),
      ...(typeof item.localFilePattern === 'string' && item.localFilePattern.trim() ? { localFilePattern: item.localFilePattern.trim().slice(0, 160) } : {}),
      enabled: item.enabled !== false,
      ...(typeof item.lastRunAt === 'string' ? { lastRunAt: item.lastRunAt } : {}),
      ...(typeof item.nextRunAt === 'string' ? { nextRunAt: item.nextRunAt } : {}),
      ...(item.lastRunStatus === 'running' || item.lastRunStatus === 'succeeded' || item.lastRunStatus === 'failed' ? { lastRunStatus: item.lastRunStatus } : {}),
      ...(typeof item.lastError === 'string' && item.lastError.trim() ? { lastError: item.lastError.trim() } : {}),
      runCount: typeof item.runCount === 'number' && Number.isFinite(item.runCount) ? Math.max(0, Math.floor(item.runCount)) : 0,
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : now,
      updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : now,
    });
  }
  return out;
}

function normalizeRuns(raw: unknown): AutomationRunRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: AutomationRunRecord[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    if (typeof item.id !== 'string' || typeof item.automationId !== 'string' || typeof item.workspaceId !== 'string') continue;
    out.push({
      id: item.id,
      automationId: item.automationId,
      automationName: typeof item.automationName === 'string' ? item.automationName : '未命名自动化',
      workspaceId: item.workspaceId,
      triggerReason: item.triggerReason === 'folder_event' || item.triggerReason === 'manual' ? item.triggerReason : 'schedule',
      status: item.status === 'succeeded' || item.status === 'failed' ? item.status : 'running',
      ...(typeof item.summary === 'string' ? { summary: item.summary } : {}),
      ...(typeof item.outputNoteId === 'string' ? { outputNoteId: item.outputNoteId } : {}),
      ...(typeof item.outputThreadId === 'string' ? { outputThreadId: item.outputThreadId } : {}),
      ...(typeof item.outputFilePath === 'string' ? { outputFilePath: item.outputFilePath } : {}),
      ...(typeof item.error === 'string' ? { error: item.error } : {}),
      startedAt: typeof item.startedAt === 'string' ? item.startedAt : new Date().toISOString(),
      ...(typeof item.finishedAt === 'string' ? { finishedAt: item.finishedAt } : {}),
    });
  }
  return out.slice(0, MAX_RUN_HISTORY);
}

async function readAllRules(): Promise<AutomationRule[]> {
  return normalizeRules(await settingsRepository.readAppSettingDoc(RULES_DOC_KEY));
}

async function saveAllRules(rules: AutomationRule[]): Promise<void> {
  await settingsRepository.saveAppSettingDoc(RULES_DOC_KEY, rules);
}

async function readAllRuns(): Promise<AutomationRunRecord[]> {
  return normalizeRuns(await settingsRepository.readAppSettingDoc(RUNS_DOC_KEY));
}

async function saveAllRuns(runs: AutomationRunRecord[]): Promise<void> {
  await settingsRepository.saveAppSettingDoc(RUNS_DOC_KEY, runs.slice(0, MAX_RUN_HISTORY));
}

export async function listAutomationRules(workspaceId: string, spaceId?: string): Promise<AutomationRule[]> {
  const rules = await readAllRules();
  return rules.filter(item => item.workspaceId === workspaceId && (!spaceId || item.spaceId === spaceId));
}

export async function listAutomationRuns(workspaceId: string, options: { automationId?: string; limit?: number } = {}): Promise<AutomationRunRecord[]> {
  const runs = await readAllRuns();
  const limit = Math.max(1, Math.min(100, options.limit ?? 30));
  return runs
    .filter(item => item.workspaceId === workspaceId && (!options.automationId || item.automationId === options.automationId))
    .slice(0, limit);
}

export async function createAutomationRule(input: {
  workspaceId: string;
  createdBy: string;
  name: string;
  description?: string;
  prompt: string;
  triggerType: AutomationTriggerType;
  schedule?: AutomationScheduleConfig;
  folderWatchId?: string;
  spaceId?: string;
  knowledgeBaseIds?: string[];
  deliveryTarget?: AutomationDeliveryTarget;
  localDirectoryId?: string;
  localFilePattern?: string;
  enabled?: boolean;
}): Promise<AutomationRule> {
  const name = input.name.trim();
  const prompt = input.prompt.trim();
  if (!name || name.length > 80) throw new Error('任务名称不能为空且不超过 80 字');
  if (!prompt || prompt.length > 4000) throw new Error('执行指令不能为空且不超过 4000 字');
  const triggerType: AutomationTriggerType = input.triggerType === 'folder_event' ? 'folder_event' : 'schedule';
  if (triggerType === 'folder_event' && !input.folderWatchId?.trim()) {
    throw new Error('目录事件触发需要绑定一个本地目录同步项');
  }
  const deliveryTarget: AutomationDeliveryTarget = input.deliveryTarget === 'thread' || input.deliveryTarget === 'local_file'
    ? input.deliveryTarget
    : 'note';
  if (deliveryTarget === 'local_file' && !input.localDirectoryId?.trim()) {
    throw new Error('落盘到本地文件需要选择一个具备读写权限的授权目录');
  }
  const schedule = triggerType === 'schedule' ? normalizeSchedule(input.schedule) : undefined;
  const enabled = input.enabled !== false;

  return withStoreLock(async () => {
    const rules = await readAllRules();
    if (rules.length >= MAX_AUTOMATION_RULES) {
      throw new Error(`最多创建 ${MAX_AUTOMATION_RULES} 条自动化规则`);
    }
    const now = new Date().toISOString();
    const rule: AutomationRule = {
      id: randomUUID(),
      workspaceId: input.workspaceId,
      createdBy: input.createdBy,
      name,
      ...(input.description?.trim() ? { description: input.description.trim().slice(0, 200) } : {}),
      prompt,
      triggerType,
      ...(schedule ? { schedule } : {}),
      ...(input.folderWatchId?.trim() ? { folderWatchId: input.folderWatchId.trim() } : {}),
      ...(input.spaceId?.trim() ? { spaceId: input.spaceId.trim() } : {}),
      knowledgeBaseIds: [...new Set((input.knowledgeBaseIds ?? []).map(id => id.trim()).filter(Boolean))].slice(0, 5),
      deliveryTarget,
      ...(input.localDirectoryId?.trim() ? { localDirectoryId: input.localDirectoryId.trim() } : {}),
      ...(input.localFilePattern?.trim() ? { localFilePattern: input.localFilePattern.trim().slice(0, 160) } : {}),
      enabled,
      ...(enabled && schedule ? { nextRunAt: computeNextScheduleRunAt(schedule) } : {}),
      runCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    await saveAllRules([rule, ...rules]);
    return rule;
  });
}

export async function updateAutomationRule(
  workspaceId: string,
  ruleId: string,
  patch: Partial<{
    name: string;
    description: string;
    prompt: string;
    triggerType: AutomationTriggerType;
    schedule: AutomationScheduleConfig;
    folderWatchId: string | null;
    spaceId: string | null;
    knowledgeBaseIds: string[];
    deliveryTarget: AutomationDeliveryTarget;
    localDirectoryId: string | null;
    localFilePattern: string | null;
    enabled: boolean;
  }>,
): Promise<AutomationRule | undefined> {
  return withStoreLock(async () => {
    const rules = await readAllRules();
    const idx = rules.findIndex(item => item.id === ruleId && item.workspaceId === workspaceId);
    if (idx < 0) return undefined;
    const current = rules[idx]!;
    const triggerType = patch.triggerType ?? current.triggerType;
    const schedule = triggerType === 'schedule' ? normalizeSchedule(patch.schedule ?? current.schedule) : undefined;
    const enabled = typeof patch.enabled === 'boolean' ? patch.enabled : current.enabled;
    const next: AutomationRule = {
      ...current,
      name: typeof patch.name === 'string' && patch.name.trim() ? patch.name.trim().slice(0, 80) : current.name,
      description: patch.description !== undefined ? (patch.description.trim().slice(0, 200) || undefined) : current.description,
      prompt: typeof patch.prompt === 'string' && patch.prompt.trim() ? patch.prompt.trim().slice(0, 4000) : current.prompt,
      triggerType,
      ...(schedule ? { schedule } : { schedule: undefined }),
      folderWatchId: patch.folderWatchId === null ? undefined : (patch.folderWatchId ?? current.folderWatchId),
      spaceId: patch.spaceId === null ? undefined : (patch.spaceId ?? current.spaceId),
      knowledgeBaseIds: Array.isArray(patch.knowledgeBaseIds)
        ? [...new Set(patch.knowledgeBaseIds.map(id => id.trim()).filter(Boolean))].slice(0, 5)
        : current.knowledgeBaseIds,
      deliveryTarget: patch.deliveryTarget ?? current.deliveryTarget,
      localDirectoryId: patch.localDirectoryId === null ? undefined : (patch.localDirectoryId ?? current.localDirectoryId),
      localFilePattern: patch.localFilePattern === null ? undefined : (patch.localFilePattern ?? current.localFilePattern),
      enabled,
      nextRunAt: enabled && schedule ? computeNextScheduleRunAt(schedule) : undefined,
      updatedAt: new Date().toISOString(),
    };
    rules[idx] = next;
    await saveAllRules(rules);
    return next;
  });
}

export async function deleteAutomationRule(workspaceId: string, ruleId: string): Promise<boolean> {
  return withStoreLock(async () => {
    const rules = await readAllRules();
    const next = rules.filter(item => !(item.id === ruleId && item.workspaceId === workspaceId));
    if (next.length === rules.length) return false;
    await saveAllRules(next);
    return true;
  });
}

function formatRunDateStamp(date = new Date()): { dateStr: string; dateTimeStr: string; displayStr: string } {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return {
    dateStr: `${yyyy}-${mm}-${dd}`,
    dateTimeStr: `${yyyy}-${mm}-${dd}_${hh}${min}`,
    displayStr: `${mm}-${dd} ${hh}:${min}`,
  };
}

function buildDeliveryMarkdown(answer: string, citations: CitationItem[]): string {
  const parts: string[] = [answer.trim() || '（本次执行未返回正文内容）'];
  if (citations.length > 0) {
    parts.push('\n---\n\n### 参考来源');
    for (const c of citations.slice(0, 12)) {
      parts.push(`- [${c.index}] ${c.documentTitle}`);
    }
  }
  return parts.join('\n');
}

function resolveLocalFileName(rule: AutomationRule, now: Date): string {
  const { dateStr, dateTimeStr } = formatRunDateStamp(now);
  const pattern = rule.localFilePattern?.trim() || `${rule.name.replace(/[\\/:*?"<>|]/gu, '-')}-{{date}}.md`;
  return pattern
    .replaceAll('{{date}}', dateStr)
    .replaceAll('{{datetime}}', dateTimeStr);
}

/** 立即执行一条自动化规则并完成结果落盘（笔记 / 会话 / 本地授权文件）。 */
export async function executeAutomationRule(
  workspaceId: string,
  ruleId: string,
  triggerReason: 'schedule' | 'folder_event' | 'manual',
  options: { extraPromptContext?: string; contextOverride?: RequestContext; runnerOverride?: (prompt: string, rule: AutomationRule) => Promise<{ answer: string; citations?: CitationItem[]; threadId?: string }> } = {},
): Promise<AutomationRunRecord> {
  const rules = await readAllRules();
  const rule = rules.find(item => item.id === ruleId && item.workspaceId === workspaceId);
  if (!rule) throw new Error('自动化规则不存在');
  if (activeRuleRuns.has(rule.id)) throw new Error('该自动化任务正在运行中，请稍候');
  activeRuleRuns.add(rule.id);

  const startedAt = new Date();
  const runId = randomUUID();
  const runningRecord: AutomationRunRecord = {
    id: runId,
    automationId: rule.id,
    automationName: rule.name,
    workspaceId: rule.workspaceId,
    triggerReason,
    status: 'running',
    startedAt: startedAt.toISOString(),
  };

  await withStoreLock(async () => {
    const existingRuns = await readAllRuns();
    await saveAllRuns([runningRecord, ...existingRuns]);
    const latestRules = await readAllRules();
    const idx = latestRules.findIndex(item => item.id === rule.id);
    if (idx >= 0) {
      latestRules[idx] = { ...latestRules[idx]!, lastRunStatus: 'running', updatedAt: startedAt.toISOString() };
      await saveAllRules(latestRules);
    }
  });

  try {
    const effectivePrompt = options.extraPromptContext
      ? `${rule.prompt}\n\n[触发上下文]\n${options.extraPromptContext}`
      : rule.prompt;

    const reqContext: RequestContext = options.contextOverride ?? {
      userId: rule.createdBy || 'local-user',
      workspaceId: rule.workspaceId,
      role: 'owner',
      isInstanceAdmin: true,
      syncDeviceId: 'automation-runner',
    };

    let answer = '';
    let citations: CitationItem[] = [];
    let threadId = '';

    if (options.runnerOverride) {
      const mocked = await options.runnerOverride(effectivePrompt, rule);
      answer = mocked.answer;
      citations = mocked.citations ?? [];
      threadId = mocked.threadId ?? '';
    } else {
      for await (const event of runChatTurn({
        context: reqContext,
        message: effectivePrompt,
        ...(rule.spaceId ? { spaceId: rule.spaceId } : {}),
        ...(rule.knowledgeBaseIds.length > 0 ? { knowledgeBaseIds: rule.knowledgeBaseIds, knowledgeBaseId: rule.knowledgeBaseIds[0] } : {}),
        enableThinking: false,
        taskMode: 'summary',
      })) {
        if (event.type === 'meta') threadId = event.threadId;
        else if (event.type === 'delta') answer += event.delta;
        else if (event.type === 'citations') citations = event.citations;
        else if (event.type === 'done') {
          threadId = event.thread.id;
          if (event.message.content) answer = event.message.content;
          if (event.message.citations) citations = event.message.citations;
        } else if (event.type === 'error') {
          throw new Error(event.message);
        }
      }
    }

    const finishedAt = new Date();
    const { displayStr } = formatRunDateStamp(finishedAt);
    const markdown = buildDeliveryMarkdown(answer, citations);
    let outputNoteId: string | undefined;
    let outputThreadId: string | undefined = threadId || undefined;
    let outputFilePath: string | undefined;

    if (rule.deliveryTarget === 'note') {
      const note = await createNoteFromInput(
        {
          title: `${rule.name} · ${displayStr}`,
          content: markdown,
          ...(threadId ? { sourceThreadId: threadId } : {}),
        },
        reqContext,
      );
      outputNoteId = note.id;
    } else if (rule.deliveryTarget === 'local_file' && rule.localDirectoryId) {
      const relativeFileName = resolveLocalFileName(rule, finishedAt);
      const written = await writeFileInAuthorizedDirectory(
        rule.workspaceId,
        rule.localDirectoryId,
        relativeFileName,
        markdown,
      );
      outputFilePath = `${written.directory.label}/${written.relativePath}`;
    }

    const summary = answer.replace(/\s+/gu, ' ').trim().slice(0, 140) || '执行完成';
    const finishedRecord: AutomationRunRecord = {
      ...runningRecord,
      status: 'succeeded',
      summary,
      ...(outputNoteId ? { outputNoteId } : {}),
      ...(outputThreadId ? { outputThreadId } : {}),
      ...(outputFilePath ? { outputFilePath } : {}),
      finishedAt: finishedAt.toISOString(),
    };

    await withStoreLock(async () => {
      const runs = await readAllRuns();
      const runIdx = runs.findIndex(item => item.id === runId);
      if (runIdx >= 0) runs[runIdx] = finishedRecord;
      else runs.unshift(finishedRecord);
      await saveAllRuns(runs);

      const latestRules = await readAllRules();
      const ruleIdx = latestRules.findIndex(item => item.id === rule.id);
      if (ruleIdx >= 0) {
        const cur = latestRules[ruleIdx]!;
        const updatedRule: AutomationRule = {
          ...cur,
          lastRunAt: finishedAt.toISOString(),
          lastRunStatus: 'succeeded',
          runCount: cur.runCount + 1,
          updatedAt: finishedAt.toISOString(),
          ...(cur.enabled && cur.triggerType === 'schedule' && cur.schedule
            ? { nextRunAt: computeNextScheduleRunAt(cur.schedule, finishedAt) }
            : {}),
        };
        delete updatedRule.lastError;
        latestRules[ruleIdx] = updatedRule;
        await saveAllRules(latestRules);
      }
    });

    return finishedRecord;
  } catch (error) {
    const finishedAt = new Date();
    const errorText = error instanceof Error ? error.message : String(error);
    const failedRecord: AutomationRunRecord = {
      ...runningRecord,
      status: 'failed',
      error: errorText,
      finishedAt: finishedAt.toISOString(),
    };
    await withStoreLock(async () => {
      const runs = await readAllRuns();
      const runIdx = runs.findIndex(item => item.id === runId);
      if (runIdx >= 0) runs[runIdx] = failedRecord;
      else runs.unshift(failedRecord);
      await saveAllRuns(runs);

      const latestRules = await readAllRules();
      const ruleIdx = latestRules.findIndex(item => item.id === rule.id);
      if (ruleIdx >= 0) {
        const cur = latestRules[ruleIdx]!;
        latestRules[ruleIdx] = {
          ...cur,
          lastRunAt: finishedAt.toISOString(),
          lastRunStatus: 'failed',
          lastError: errorText,
          updatedAt: finishedAt.toISOString(),
          ...(cur.enabled && cur.triggerType === 'schedule' && cur.schedule
            ? { nextRunAt: computeNextScheduleRunAt(cur.schedule, finishedAt) }
            : {}),
        };
        await saveAllRules(latestRules);
      }
    });
    return failedRecord;
  } finally {
    activeRuleRuns.delete(rule.id);
  }
}

/** 目录监听发现文件新增或更新时，自动触发绑定该监听项的事件自动化规则。 */
export function notifyFolderWatchAutomationEvent(event: {
  watchId: string;
  workspaceId: string;
  folderPath: string;
  addedCount: number;
  updatedCount: number;
}): void {
  if (event.addedCount + event.updatedCount <= 0) return;
  void (async () => {
    try {
      const rules = await readAllRules();
      const matched = rules.filter(
        rule => rule.enabled
          && rule.workspaceId === event.workspaceId
          && rule.triggerType === 'folder_event'
          && rule.folderWatchId === event.watchId,
      );
      for (const rule of matched) {
        if (activeRuleRuns.has(rule.id)) continue;
        await executeAutomationRule(rule.workspaceId, rule.id, 'folder_event', {
          extraPromptContext: `监听目录「${event.folderPath}」刚刚完成了增量同步：新增 ${event.addedCount} 个文件、更新 ${event.updatedCount} 个文件。请重点结合最新变动给出整理结果。`,
        });
      }
    } catch (error) {
      console.error('[automations] 处理目录事件触发失败：', error);
    }
  })();
}

async function runDueScheduledAutomations(): Promise<void> {
  const nowMs = Date.now();
  const rules = await readAllRules();
  for (const rule of rules) {
    if (!rule.enabled || rule.triggerType !== 'schedule' || !rule.schedule) continue;
    if (activeRuleRuns.has(rule.id)) continue;
    const dueMs = rule.nextRunAt ? Date.parse(rule.nextRunAt) : 0;
    if (!dueMs || Number.isNaN(dueMs)) {
      await updateAutomationRule(rule.workspaceId, rule.id, { enabled: true }).catch(() => undefined);
      continue;
    }
    if (dueMs <= nowMs) {
      void executeAutomationRule(rule.workspaceId, rule.id, 'schedule').catch(error => {
        console.error(`[automations] 定时规则执行失败 (${rule.name}):`, error);
      });
    }
  }
}

export function startAutomationScheduler(): void {
  if (schedulerTimer) return;
  schedulerTimer = setInterval(() => {
    void runDueScheduledAutomations().catch(error => {
      console.error('[automations] 定时扫描失败：', error);
    });
  }, SCHEDULER_TICK_MS);
  schedulerTimer.unref();
}

export function stopAutomationScheduler(): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = undefined;
  }
}
