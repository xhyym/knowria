import { randomUUID } from 'node:crypto';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ProviderEndpointConfig, UserMemoryCategory, UserMemoryItem, UserMemoryStore } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { streamChatCompletion } from '../ai.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { settingsRepository } from '../repositories/index.ts';

const MEMORY_KEY_PREFIX = 'user_memory_v1:';
const MAX_MEMORY_ITEMS = 120;
const MAX_MEMORY_CONTENT_LENGTH = 220;
const MAX_INJECTED_MEMORY_CHARS = 1800;
const MAX_AUTO_EXTRACT_ADD_PER_TURN = 3;
const VALID_CATEGORIES = new Set<UserMemoryCategory>(['preference', 'profile', 'project', 'rule']);

const CATEGORY_LABELS: Record<UserMemoryCategory, string> = {
  profile: '背景信息',
  preference: '偏好习惯',
  project: '进行中的事',
  rule: '常用规则',
};

const userMemoryLocks = new Map<string, Promise<unknown>>();
const activeExtractions = new Set<string>();

function memoryDocKey(userId: string): string {
  const safeUserId = userId.trim() || 'local-user';
  return `${MEMORY_KEY_PREFIX}${safeUserId}`;
}

function withUserMemoryLock<T>(userId: string, task: () => Promise<T>): Promise<T> {
  const key = memoryDocKey(userId);
  const previous = userMemoryLocks.get(key) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(task);
  const settled = next.finally(() => {
    if (userMemoryLocks.get(key) === settled) {
      userMemoryLocks.delete(key);
    }
  });
  userMemoryLocks.set(key, settled);
  return next;
}

function normalizeMemoryText(value: string): string {
  return value
    .replace(/[\r\n\t]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function dedupeKey(value: string): string {
  return normalizeMemoryText(value)
    .toLowerCase()
    .replace(/[，。！？、；："'`~,.!?;:()（）【】[\]\s]/gu, '');
}

function isSensitiveMemoryContent(content: string): boolean {
  const lowered = content.toLowerCase();
  if (/\b(?:sk-[a-z0-9]{16,}|ghp_[a-z0-9]{20,}|akia[0-9a-z]{16})\b/iu.test(content)) return true;
  if (/(?:api[_\s-]?key|access[_\s-]?token|secret[_\s-]?key|password|密码|口令|私钥)\s*[:：=]\s*\S{6,}/iu.test(lowered)) return true;
  return false;
}

function normalizeCategory(value: unknown): UserMemoryCategory {
  if (typeof value === 'string' && VALID_CATEGORIES.has(value as UserMemoryCategory)) {
    return value as UserMemoryCategory;
  }
  return 'preference';
}

function normalizeStore(raw: unknown): UserMemoryStore {
  const now = new Date().toISOString();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { enabled: true, autoExtract: true, items: [], updatedAt: now };
  }
  const record = raw as Record<string, unknown>;
  const rawItems = Array.isArray(record.items) ? record.items : [];
  const items: UserMemoryItem[] = [];
  const seenIds = new Set<string>();
  for (const entry of rawItems) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : randomUUID();
    if (seenIds.has(id)) continue;
    const content = typeof item.content === 'string' ? normalizeMemoryText(item.content).slice(0, MAX_MEMORY_CONTENT_LENGTH) : '';
    if (!content) continue;
    seenIds.add(id);
    items.push({
      id,
      category: normalizeCategory(item.category),
      content,
      source: item.source === 'auto' ? 'auto' : 'manual',
      ...(typeof item.sourceThreadId === 'string' && item.sourceThreadId.trim() ? { sourceThreadId: item.sourceThreadId.trim() } : {}),
      enabled: item.enabled !== false,
      createdAt: typeof item.createdAt === 'string' && !Number.isNaN(Date.parse(item.createdAt)) ? item.createdAt : now,
      updatedAt: typeof item.updatedAt === 'string' && !Number.isNaN(Date.parse(item.updatedAt)) ? item.updatedAt : now,
    });
    if (items.length >= MAX_MEMORY_ITEMS) break;
  }
  return {
    enabled: record.enabled !== false,
    autoExtract: record.autoExtract !== false,
    items,
    updatedAt: typeof record.updatedAt === 'string' && !Number.isNaN(Date.parse(record.updatedAt)) ? record.updatedAt : now,
  };
}

async function readStoreUnsafe(userId: string): Promise<UserMemoryStore> {
  const raw = await settingsRepository.readAppSettingDoc(memoryDocKey(userId));
  return normalizeStore(raw);
}

async function writeStoreUnsafe(userId: string, store: UserMemoryStore): Promise<UserMemoryStore> {
  const next: UserMemoryStore = {
    ...store,
    items: store.items.slice(0, MAX_MEMORY_ITEMS),
    updatedAt: new Date().toISOString(),
  };
  await settingsRepository.saveAppSettingDoc(memoryDocKey(userId), next);
  return next;
}

export function readUserMemoryStore(userId: string): Promise<UserMemoryStore> {
  return readStoreUnsafe(userId);
}

export function updateUserMemorySettings(
  userId: string,
  patch: { enabled?: boolean; autoExtract?: boolean },
): Promise<UserMemoryStore> {
  return withUserMemoryLock(userId, async () => {
    const store = await readStoreUnsafe(userId);
    const next: UserMemoryStore = {
      ...store,
      enabled: typeof patch.enabled === 'boolean' ? patch.enabled : store.enabled,
      autoExtract: typeof patch.autoExtract === 'boolean' ? patch.autoExtract : store.autoExtract,
    };
    return writeStoreUnsafe(userId, next);
  });
}

export async function addUserMemoryItem(
  userId: string,
  input: { category?: UserMemoryCategory; content: string; source?: 'auto' | 'manual'; sourceThreadId?: string },
): Promise<{ store: UserMemoryStore; item: UserMemoryItem }> {
  const normalized = normalizeMemoryText(input.content);
  if (!normalized) throw new Error('记忆内容不能为空');
  if (normalized.length > MAX_MEMORY_CONTENT_LENGTH) {
    throw new Error(`单条记忆不能超过 ${MAX_MEMORY_CONTENT_LENGTH} 个字符`);
  }
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(normalized)) {
    throw new Error('记忆内容包含无效控制字符');
  }
  if (isSensitiveMemoryContent(normalized)) {
    throw new Error('为保障安全，请勿将密码、私钥或 API Key 存入个人记忆');
  }

  return withUserMemoryLock(userId, async () => {
    const store = await readStoreUnsafe(userId);
    const targetKey = dedupeKey(normalized);
    const duplicate = store.items.find(item => dedupeKey(item.content) === targetKey);
    const now = new Date().toISOString();
    if (duplicate) {
      const updated: UserMemoryItem = {
        ...duplicate,
        category: normalizeCategory(input.category ?? duplicate.category),
        content: normalized,
        enabled: true,
        updatedAt: now,
      };
      const items = [updated, ...store.items.filter(item => item.id !== duplicate.id)];
      const saved = await writeStoreUnsafe(userId, { ...store, items });
      return { store: saved, item: updated };
    }
    if (store.items.length >= MAX_MEMORY_ITEMS) {
      throw new Error(`个人记忆最多保存 ${MAX_MEMORY_ITEMS} 条，请先清理不再需要的记录`);
    }
    const item: UserMemoryItem = {
      id: randomUUID(),
      category: normalizeCategory(input.category),
      content: normalized,
      source: input.source === 'auto' ? 'auto' : 'manual',
      ...(input.sourceThreadId ? { sourceThreadId: input.sourceThreadId } : {}),
      enabled: true,
      createdAt: now,
      updatedAt: now,
    };
    const saved = await writeStoreUnsafe(userId, { ...store, items: [item, ...store.items] });
    return { store: saved, item };
  });
}

export function updateUserMemoryItem(
  userId: string,
  itemId: string,
  patch: { content?: string; category?: UserMemoryCategory; enabled?: boolean },
): Promise<{ store: UserMemoryStore; item?: UserMemoryItem }> {
  return withUserMemoryLock(userId, async () => {
    const store = await readStoreUnsafe(userId);
    const index = store.items.findIndex(item => item.id === itemId);
    if (index < 0) return { store };
    const existing = store.items[index]!;
    let nextContent = existing.content;
    if (patch.content !== undefined) {
      const normalized = normalizeMemoryText(patch.content);
      if (!normalized) throw new Error('记忆内容不能为空');
      if (normalized.length > MAX_MEMORY_CONTENT_LENGTH) {
        throw new Error(`单条记忆不能超过 ${MAX_MEMORY_CONTENT_LENGTH} 个字符`);
      }
      if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(normalized)) {
        throw new Error('记忆内容包含无效控制字符');
      }
      if (isSensitiveMemoryContent(normalized)) {
        throw new Error('为保障安全，请勿将密码、私钥或 API Key 存入个人记忆');
      }
      nextContent = normalized;
    }
    const updated: UserMemoryItem = {
      ...existing,
      content: nextContent,
      category: patch.category !== undefined ? normalizeCategory(patch.category) : existing.category,
      enabled: typeof patch.enabled === 'boolean' ? patch.enabled : existing.enabled,
      updatedAt: new Date().toISOString(),
    };
    const items = store.items.map((item, idx) => (idx === index ? updated : item));
    const saved = await writeStoreUnsafe(userId, { ...store, items });
    return { store: saved, item: updated };
  });
}

export function deleteUserMemoryItem(
  userId: string,
  itemId: string,
): Promise<{ store: UserMemoryStore; deleted: boolean }> {
  return withUserMemoryLock(userId, async () => {
    const store = await readStoreUnsafe(userId);
    const nextItems = store.items.filter(item => item.id !== itemId);
    if (nextItems.length === store.items.length) return { store, deleted: false };
    const saved = await writeStoreUnsafe(userId, { ...store, items: nextItems });
    return { store: saved, deleted: true };
  });
}

export function clearUserMemoryItems(
  userId: string,
  options: { source?: 'auto' | 'manual' } = {},
): Promise<UserMemoryStore> {
  return withUserMemoryLock(userId, async () => {
    const store = await readStoreUnsafe(userId);
    const nextItems = options.source
      ? store.items.filter(item => item.source !== options.source)
      : [];
    return writeStoreUnsafe(userId, { ...store, items: nextItems });
  });
}

/** 生成注入对话 system prompt 的个人记忆块，严格控制长度且不覆盖文档事实。 */
export async function buildUserMemoryPromptBlock(userId: string): Promise<string> {
  const store = await readStoreUnsafe(userId);
  if (!store.enabled) return '';
  const activeItems = store.items.filter(item => item.enabled && item.content.trim().length > 0);
  if (activeItems.length === 0) return '';

  const grouped: Record<UserMemoryCategory, string[]> = {
    profile: [],
    preference: [],
    project: [],
    rule: [],
  };
  for (const item of activeItems) {
    grouped[item.category].push(item.content);
  }

  const lines: string[] = [];
  let charCount = 0;
  const order: UserMemoryCategory[] = ['profile', 'preference', 'project', 'rule'];
  for (const category of order) {
    const entries = grouped[category];
    if (entries.length === 0) continue;
    const header = `- ${CATEGORY_LABELS[category]}：`;
    const kept: string[] = [];
    for (const entry of entries) {
      const candidate = `${entry}；`;
      if (charCount + header.length + candidate.length > MAX_INJECTED_MEMORY_CHARS) break;
      kept.push(entry);
      charCount += candidate.length;
    }
    if (kept.length > 0) {
      lines.push(`${header}${kept.join('；')}`);
      charCount += header.length + 1;
    }
  }

  if (lines.length === 0) return '';
  return [
    '\n\n【用户个人记忆】以下是用户长期沉淀的个人背景、偏好与常用规则。请在回答时自然遵循，不必生硬声明“根据你的记忆”；若当前启用了知识库溯源，个人记忆只用于适配表达与上下文理解，绝不可覆盖文档原文事实或用于编造引用：',
    ...lines,
  ].join('\n');
}

function parseJsonObjectFromText(raw: string): Record<string, unknown> | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/iu.exec(trimmed)?.[1];
  const candidate = (fenced ?? trimmed).trim();
  try {
    const parsed = JSON.parse(candidate);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(candidate.slice(start, end + 1));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

function isTrivialTurnForMemory(userMessage: string): boolean {
  const trimmed = normalizeMemoryText(userMessage);
  if (trimmed.length < 8) return true;
  if (/^(?:你好|您好|hi|hello|hey|谢谢|感谢|好的|ok|收到|继续|再见|拜拜|测试|test)[！!。.?？\s]*$/iu.test(trimmed)) {
    return true;
  }
  return false;
}

/** 对话结束后在后台静默提炼值得长期记住的个人信息（不阻塞主回答）。 */
export function scheduleMemoryExtractionFromTurn(input: {
  userId: string;
  threadId: string;
  userMessage: string;
  assistantAnswer: string;
  chatConfig: ProviderEndpointConfig;
}): void {
  if (isTrivialTurnForMemory(input.userMessage)) return;
  if (!input.chatConfig.baseUrl?.trim() || !input.chatConfig.model?.trim()) return;
  const dedupeRunKey = `${input.userId}:${input.threadId}`;
  if (activeExtractions.has(dedupeRunKey)) return;
  activeExtractions.add(dedupeRunKey);

  void (async () => {
    try {
      const store = await readStoreUnsafe(input.userId);
      if (!store.enabled || !store.autoExtract) return;

      const existingSummary = store.items.slice(0, 60).map(item => `[${item.id}] (${item.category}) ${item.content}`).join('\n');
      const systemPrompt = [
        '你是一个克制的个人信息整理器。只从用户本轮发言中提取“长期稳定且对后续协作真正有用”的个人事实，宁缺毋滥。',
        '允许提取的 4 类：',
        '- profile（背景信息）：职业角色、技术栈、所在行业、长期身份特征',
        '- preference（偏好习惯）：语言风格、输出格式、工具/框架偏好、审美禁忌',
        '- project（进行中的事）：正在长期推进的项目、研究主题、明确目标',
        '- rule（常用规则）：用户明确要求长期遵守的协作约定',
        '严禁提取：一次性提问本身、临时情绪、猜测内容、任何密码/密钥/Token/个人隐私证件号、与已有记录重复的信息。',
        '若没有值得长期记住的新信息，直接返回 {"add":[],"update":[]}。',
        '严格只输出一个 JSON 对象，格式：{"add":[{"category":"preference|profile|project|rule","content":"简短客观的一句话（不超过60字）"}],"update":[{"id":"已有记录id","content":"更新后的完整一句话"}]}',
      ].join('\n');

      const userPrompt = [
        existingSummary ? `已有记录：\n${existingSummary}` : '已有记录：（空）',
        `\n用户本轮发言：\n${input.userMessage.slice(0, 2000)}`,
        input.assistantAnswer ? `\n助手回复摘要（仅供参考上下文，不要把助手臆测当成用户事实）：\n${input.assistantAnswer.slice(0, 600)}` : '',
      ].join('\n');

      const signal = AbortSignal.timeout(18_000);
      let rawOutput = '';
      for await (const event of streamChatCompletion(input.chatConfig, [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ], { enableThinking: false, signal })) {
        if (event.type === 'delta') rawOutput += event.delta;
        if (rawOutput.length > 4000) break;
      }

      const parsed = parseJsonObjectFromText(rawOutput);
      if (!parsed) return;
      const rawUpdates = Array.isArray(parsed.update) ? parsed.update : [];
      const rawAdds = Array.isArray(parsed.add) ? parsed.add : [];
      if (rawUpdates.length === 0 && rawAdds.length === 0) return;

      await withUserMemoryLock(input.userId, async () => {
        const latest = await readStoreUnsafe(input.userId);
        if (!latest.enabled || !latest.autoExtract) return;
        let changed = false;
        const items = [...latest.items];
        const existingKeys = new Set(items.map(item => dedupeKey(item.content)));
        const now = new Date().toISOString();

        for (const entry of rawUpdates.slice(0, 3)) {
          if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
          const record = entry as Record<string, unknown>;
          const id = typeof record.id === 'string' ? record.id.trim() : '';
          const content = typeof record.content === 'string' ? normalizeMemoryText(record.content).slice(0, MAX_MEMORY_CONTENT_LENGTH) : '';
          if (!id || !content || content.length < 4 || isSensitiveMemoryContent(content)) continue;
          const targetIdx = items.findIndex(item => item.id === id && item.source === 'auto');
          if (targetIdx < 0) continue;
          const nextKey = dedupeKey(content);
          if (nextKey === dedupeKey(items[targetIdx]!.content)) continue;
          items[targetIdx] = { ...items[targetIdx]!, content, updatedAt: now };
          existingKeys.add(nextKey);
          changed = true;
        }

        let addedCount = 0;
        for (const entry of rawAdds) {
          if (addedCount >= MAX_AUTO_EXTRACT_ADD_PER_TURN || items.length >= MAX_MEMORY_ITEMS) break;
          if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
          const record = entry as Record<string, unknown>;
          const content = typeof record.content === 'string' ? normalizeMemoryText(record.content).slice(0, MAX_MEMORY_CONTENT_LENGTH) : '';
          if (!content || content.length < 4 || isSensitiveMemoryContent(content)) continue;
          const key = dedupeKey(content);
          if (!key || existingKeys.has(key)) continue;
          items.unshift({
            id: randomUUID(),
            category: normalizeCategory(record.category),
            content,
            source: 'auto',
            sourceThreadId: input.threadId,
            enabled: true,
            createdAt: now,
            updatedAt: now,
          });
          existingKeys.add(key);
          addedCount += 1;
          changed = true;
        }

        if (changed) {
          await writeStoreUnsafe(input.userId, { ...latest, items });
        }
      });
    } catch {
      // 后台记忆提炼为增强能力，失败时静默忽略，不影响对话主流程
    } finally {
      activeExtractions.delete(dedupeRunKey);
    }
  })();
}
