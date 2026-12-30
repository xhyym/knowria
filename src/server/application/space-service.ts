import { randomUUID } from 'node:crypto';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { HarnessTaskMode, SpaceAccentTone, SpacePlaybookTemplate, SpaceRecord } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { settingsRepository } from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { createAutomationRule } from './automation-service.ts';

const SPACES_DOC_KEY = 'personal_spaces_v1';
const MAX_SPACES_PER_WORKSPACE = 50;
const VALID_TONES = new Set<SpaceAccentTone>(['blue', 'slate', 'emerald', 'amber', 'rose']);

export const SPACE_PLAYBOOK_TEMPLATES: readonly SpacePlaybookTemplate[] = Object.freeze([
  {
    id: 'research-studio',
    name: '研究与文献研读',
    category: '研究分析',
    description: '集中管理一个课题的 PDF、论文、网页与研读笔记，回答坚持对照原文给出处与分歧点。',
    tone: 'blue',
    defaultTaskMode: 'research',
    instructions: [
      '你正在协助推进一个长期研究课题。',
      '回答遵循以下原则：',
      '1. 先给核心结论，再列出支撑证据与原文出处，存在多份资料口径冲突时必须明确并列对比；',
      '2. 资料不足时直说缺口在哪，不要自行编造数据或结论；',
      '3. 输出结构尽量清晰克制，方便直接整理成研读笔记或正式报告。',
    ].join('\n'),
  },
  {
    id: 'weekly-review',
    name: '周报与项目复盘',
    category: '工作节奏',
    description: '汇总每周笔记、进展文档与待办事项，按固定口径生成清晰周报，可配合每周五定时任务自动落笔记。',
    tone: 'slate',
    defaultTaskMode: 'summary',
    instructions: [
      '你正在协助整理周期性工作复盘与周报。',
      '输出默认分为四段：本周完成（结果导向）、进行中与风险、关键决策与沉淀、下周优先项。',
      '语言保持简洁平实，避免空泛套话，优先用事实、数据与具体事项描述进展。',
    ].join('\n'),
    suggestedAutomation: {
      name: '每周五自动汇总周报草稿',
      prompt: '请检索我本周更新的笔记与本空间资料，按「本周完成、进行中与阻塞、下周计划」整理一份简洁的周报草稿。',
      triggerType: 'schedule',
      schedule: { kind: 'weekly', weekday: 5, hour: 17, minute: 0 },
      deliveryTarget: 'note',
    },
  },
  {
    id: 'engineering-project',
    name: '研发与技术项目',
    category: '研发工程',
    description: '集中存放项目 PRD、架构决策记录（ADR）、接口规范与本地代码目录，辅助评审与排障。',
    tone: 'emerald',
    defaultTaskMode: 'answer',
    instructions: [
      '你正在参与一个软件研发项目的日常设计与排障。',
      '回答优先给出可直接落地的技术方案、边界条件、潜在风险与验证步骤。',
      '引用文档、接口字段或本地文件时保持名称准确，不臆测未读取过的代码细节。',
    ].join('\n'),
  },
  {
    id: 'contract-review',
    name: '合同与制度审阅',
    category: '法务合规',
    description: '对照内部规范与历史范本逐条审查合同条款，定位违约、付款、知识产权与解约风险并给出改写建议。',
    tone: 'amber',
    defaultTaskMode: 'research',
    instructions: [
      '你正在协助进行合同与规章条文审查。',
      '每条发现按「风险等级（高/中/低）— 涉及条款原文 — 风险说明 — 建议修改表述」结构列出。',
      '仅基于已提供文本和知识库规范发表意见，并在末尾提醒重要签署前由专业法务终审。',
    ].join('\n'),
  },
  {
    id: 'data-analysis',
    name: '表格核对与数据测算',
    category: '数据分析',
    description: '针对多份 Excel、CSV 与财务报表做交叉核对、口径拆解与异常排查，必要时调用本地沙箱精确计算。',
    tone: 'rose',
    defaultTaskMode: 'research',
    instructions: [
      '你正在协助处理表格核对与数据分析任务。',
      '涉及汇总、同比/环比、加权或跨表对账时，优先使用本地沙箱代码精确计算，不要心算估算。',
      '结论中明确写出统计口径、样本范围和异常项明细。',
    ].join('\n'),
  },
]);

let spaceLock: Promise<unknown> = Promise.resolve();

function withSpaceLock<T>(task: () => Promise<T>): Promise<T> {
  const next = spaceLock.catch(() => undefined).then(task);
  spaceLock = next.catch(() => undefined);
  return next;
}

function normalizeTone(value: unknown): SpaceAccentTone {
  return typeof value === 'string' && VALID_TONES.has(value as SpaceAccentTone) ? value as SpaceAccentTone : 'blue';
}

function normalizeStringArray(value: unknown, maxCount: number): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map(v => v.trim()))].slice(0, maxCount);
}

function normalizeTaskMode(value: unknown): HarnessTaskMode | undefined {
  return value === 'answer' || value === 'research' || value === 'summary' ? value : undefined;
}

function normalizeSpaces(raw: unknown): SpaceRecord[] {
  if (!Array.isArray(raw)) return [];
  const now = new Date().toISOString();
  const out: SpaceRecord[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : '';
    const workspaceId = typeof item.workspaceId === 'string' && item.workspaceId.trim() ? item.workspaceId.trim() : '';
    const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim().slice(0, 60) : '';
    if (!id || !workspaceId || !name || seen.has(id)) continue;
    seen.add(id);
    const defaultTaskMode = normalizeTaskMode(item.defaultTaskMode);
    out.push({
      id,
      workspaceId,
      createdBy: typeof item.createdBy === 'string' && item.createdBy.trim() ? item.createdBy.trim() : 'local-user',
      name,
      description: typeof item.description === 'string' ? item.description.trim().slice(0, 240) : '',
      tone: normalizeTone(item.tone),
      instructions: typeof item.instructions === 'string' ? item.instructions.trim().slice(0, 4000) : '',
      knowledgeBaseIds: normalizeStringArray(item.knowledgeBaseIds, 5),
      folderWatchIds: normalizeStringArray(item.folderWatchIds, 10),
      authorizedDirectoryIds: normalizeStringArray(item.authorizedDirectoryIds, 10),
      mcpServerIds: normalizeStringArray(item.mcpServerIds, 15),
      pinnedNoteIds: normalizeStringArray(item.pinnedNoteIds, 20),
      ...(typeof item.defaultModel === 'string' && item.defaultModel.trim() ? { defaultModel: item.defaultModel.trim().slice(0, 120) } : {}),
      ...(defaultTaskMode ? { defaultTaskMode } : {}),
      ...(typeof item.templateId === 'string' && item.templateId.trim() ? { templateId: item.templateId.trim().slice(0, 60) } : {}),
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : now,
      updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : now,
    });
  }
  return out;
}

async function readAllSpaces(): Promise<SpaceRecord[]> {
  return normalizeSpaces(await settingsRepository.readAppSettingDoc(SPACES_DOC_KEY));
}

async function saveAllSpaces(spaces: SpaceRecord[]): Promise<void> {
  await settingsRepository.saveAppSettingDoc(SPACES_DOC_KEY, spaces);
}

export function listSpacePlaybookTemplates(): readonly SpacePlaybookTemplate[] {
  return SPACE_PLAYBOOK_TEMPLATES;
}

export async function listSpaces(workspaceId: string): Promise<SpaceRecord[]> {
  const spaces = await readAllSpaces();
  return spaces.filter(item => item.workspaceId === workspaceId);
}

export async function getSpaceById(workspaceId: string, spaceId: string): Promise<SpaceRecord | undefined> {
  const spaces = await readAllSpaces();
  return spaces.find(item => item.id === spaceId && item.workspaceId === workspaceId);
}

export async function createSpace(input: {
  workspaceId: string;
  createdBy: string;
  name: string;
  description?: string;
  tone?: SpaceAccentTone;
  instructions?: string;
  knowledgeBaseIds?: string[];
  folderWatchIds?: string[];
  authorizedDirectoryIds?: string[];
  mcpServerIds?: string[];
  pinnedNoteIds?: string[];
  defaultModel?: string;
  defaultTaskMode?: HarnessTaskMode;
  templateId?: string;
}): Promise<SpaceRecord> {
  const name = input.name.trim();
  if (!name || name.length > 60) throw new Error('空间名称不能为空且不超过 60 字');

  return withSpaceLock(async () => {
    const spaces = await readAllSpaces();
    const workspaceCount = spaces.filter(item => item.workspaceId === input.workspaceId).length;
    if (workspaceCount >= MAX_SPACES_PER_WORKSPACE) {
      throw new Error(`单个工作区最多创建 ${MAX_SPACES_PER_WORKSPACE} 个场景空间`);
    }
    const now = new Date().toISOString();
    const record: SpaceRecord = {
      id: randomUUID(),
      workspaceId: input.workspaceId,
      createdBy: input.createdBy,
      name,
      description: (input.description ?? '').trim().slice(0, 240),
      tone: normalizeTone(input.tone),
      instructions: (input.instructions ?? '').trim().slice(0, 4000),
      knowledgeBaseIds: normalizeStringArray(input.knowledgeBaseIds, 5),
      folderWatchIds: normalizeStringArray(input.folderWatchIds, 10),
      authorizedDirectoryIds: normalizeStringArray(input.authorizedDirectoryIds, 10),
      mcpServerIds: normalizeStringArray(input.mcpServerIds, 15),
      pinnedNoteIds: normalizeStringArray(input.pinnedNoteIds, 20),
      ...(input.defaultModel?.trim() ? { defaultModel: input.defaultModel.trim().slice(0, 120) } : {}),
      ...(normalizeTaskMode(input.defaultTaskMode) ? { defaultTaskMode: normalizeTaskMode(input.defaultTaskMode) } : {}),
      ...(input.templateId?.trim() ? { templateId: input.templateId.trim().slice(0, 60) } : {}),
      createdAt: now,
      updatedAt: now,
    };
    await saveAllSpaces([record, ...spaces]);
    return record;
  });
}

export async function createSpaceFromPlaybook(input: {
  workspaceId: string;
  createdBy: string;
  templateId: string;
  customName?: string;
  knowledgeBaseIds?: string[];
  createSuggestedAutomation?: boolean;
}): Promise<{ space: SpaceRecord; automationCreated: boolean }> {
  const template = SPACE_PLAYBOOK_TEMPLATES.find(item => item.id === input.templateId);
  if (!template) throw new Error('场景模板不存在');
  const space = await createSpace({
    workspaceId: input.workspaceId,
    createdBy: input.createdBy,
    name: input.customName?.trim() || template.name,
    description: template.description,
    tone: template.tone,
    instructions: template.instructions,
    knowledgeBaseIds: input.knowledgeBaseIds ?? [],
    defaultTaskMode: template.defaultTaskMode,
    templateId: template.id,
  });

  let automationCreated = false;
  if (input.createSuggestedAutomation && template.suggestedAutomation) {
    await createAutomationRule({
      workspaceId: input.workspaceId,
      createdBy: input.createdBy,
      name: template.suggestedAutomation.name,
      prompt: template.suggestedAutomation.prompt,
      triggerType: template.suggestedAutomation.triggerType,
      schedule: template.suggestedAutomation.schedule,
      spaceId: space.id,
      knowledgeBaseIds: space.knowledgeBaseIds,
      deliveryTarget: template.suggestedAutomation.deliveryTarget,
      enabled: true,
    }).then(() => { automationCreated = true; }).catch(() => { automationCreated = false; });
  }
  return { space, automationCreated };
}

export async function updateSpace(
  workspaceId: string,
  spaceId: string,
  patch: Partial<{
    name: string;
    description: string;
    tone: SpaceAccentTone;
    instructions: string;
    knowledgeBaseIds: string[];
    folderWatchIds: string[];
    authorizedDirectoryIds: string[];
    mcpServerIds: string[];
    pinnedNoteIds: string[];
    defaultModel: string | null;
    defaultTaskMode: HarnessTaskMode | null;
  }>,
): Promise<SpaceRecord | undefined> {
  return withSpaceLock(async () => {
    const spaces = await readAllSpaces();
    const idx = spaces.findIndex(item => item.id === spaceId && item.workspaceId === workspaceId);
    if (idx < 0) return undefined;
    const current = spaces[idx]!;
    const next: SpaceRecord = {
      ...current,
      name: typeof patch.name === 'string' && patch.name.trim() ? patch.name.trim().slice(0, 60) : current.name,
      description: typeof patch.description === 'string' ? patch.description.trim().slice(0, 240) : current.description,
      tone: patch.tone ? normalizeTone(patch.tone) : current.tone,
      instructions: typeof patch.instructions === 'string' ? patch.instructions.trim().slice(0, 4000) : current.instructions,
      knowledgeBaseIds: patch.knowledgeBaseIds ? normalizeStringArray(patch.knowledgeBaseIds, 5) : current.knowledgeBaseIds,
      folderWatchIds: patch.folderWatchIds ? normalizeStringArray(patch.folderWatchIds, 10) : current.folderWatchIds,
      authorizedDirectoryIds: patch.authorizedDirectoryIds ? normalizeStringArray(patch.authorizedDirectoryIds, 10) : current.authorizedDirectoryIds,
      mcpServerIds: patch.mcpServerIds ? normalizeStringArray(patch.mcpServerIds, 15) : current.mcpServerIds,
      pinnedNoteIds: patch.pinnedNoteIds ? normalizeStringArray(patch.pinnedNoteIds, 20) : current.pinnedNoteIds,
      defaultModel: patch.defaultModel === null ? undefined : (patch.defaultModel !== undefined ? (patch.defaultModel.trim().slice(0, 120) || undefined) : current.defaultModel),
      defaultTaskMode: patch.defaultTaskMode === null ? undefined : (patch.defaultTaskMode !== undefined ? normalizeTaskMode(patch.defaultTaskMode) : current.defaultTaskMode),
      updatedAt: new Date().toISOString(),
    };
    spaces[idx] = next;
    await saveAllSpaces(spaces);
    return next;
  });
}

export async function deleteSpace(workspaceId: string, spaceId: string): Promise<boolean> {
  return withSpaceLock(async () => {
    const spaces = await readAllSpaces();
    const next = spaces.filter(item => !(item.id === spaceId && item.workspaceId === workspaceId));
    if (next.length === spaces.length) return false;
    await saveAllSpaces(next);
    return true;
  });
}

export function buildSpacePromptBlock(space: SpaceRecord): string {
  const lines: string[] = [`\n\n【当前场景空间：${space.name}】`];
  if (space.description) lines.push(`空间定位：${space.description}`);
  if (space.instructions) lines.push(`专属工作指令：\n${space.instructions}`);
  return lines.join('\n');
}
