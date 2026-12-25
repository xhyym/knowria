// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type {
  AudioSpeechConfig,
  EmbeddingConfig,
  GlobalModelSettings,
  AgentBehaviorSettings,
  ModelConfiguration,
  ModelEndpointCapability,
  ModelRole,
  CustomChatModelEntry,
  ModelRoleBinding,
  ModelServiceProfile,
  ProviderEndpointConfig,
  UpdateModelConfigurationRequest,
} from '../../shared/contracts.ts';
import { MODEL_ROLE_CAPABILITIES, DEFAULT_AGENT_BEHAVIOR_SETTINGS } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { deleteCredential, getCredential, setCredential } from '../credential-store.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { createDefaultModelSettings } from './default-settings.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { requireModelCapability } from './registry.ts';

export const MODEL_ROLES: readonly ModelRole[] = [
  'chat', 'chatFallback', 'toolSelectionModel', 'embedding',
  'reranker', 'imageUnderstanding', 'audioTranscription', 'audioSpeech',
];

const REQUIRED_ROLES: readonly ModelRole[] = ['chat'];

const VALID_CAPABILITIES = new Set<ModelEndpointCapability>([
  'chat', 'model-list', 'embedding', 'reranker',
  'image-understanding', 'audio-transcription', 'audio-speech',
]);

export function profileCredentialName(profileId: string): string {
  return `model-profile.${profileId}`;
}

export function readProfileApiKey(profile: ModelServiceProfile): string {
  return getCredential(profileCredentialName(profile.id)) ?? '';
}

/** 去除档案中的明文密钥，生成可安全返回给前端的视图。 */
export function sanitizeProfile(profile: ModelServiceProfile): ModelServiceProfile {
  return { ...profile, apiKey: '', apiKeyConfigured: Boolean(readProfileApiKey(profile) || profile.apiKey) };
}

function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/u, '');
}

function normalizeTimeout(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 5_000 || value > 300_000) {
    throw new Error('模型服务超时必须是 5000 到 300000 毫秒之间的整数');
  }
  return value;
}

/** 从旧版 GlobalModelSettings 推导初始的 Profile + 角色绑定结构（用于首次自动迁移）。 */
export function legacySettingsToConfiguration(settings: GlobalModelSettings, updatedAt = new Date().toISOString()): ModelConfiguration {
  const profiles: ModelServiceProfile[] = [];
  const bindings: Partial<Record<ModelRole, ModelRoleBinding>> = {};

  const addEndpoint = (role: ModelRole, endpoint: ProviderEndpointConfig | undefined, extra?: { dimensions?: number; voice?: string }) => {
    if (!endpoint) return;
    const baseUrl = (endpoint.baseUrl || '').trim();
    const model = (endpoint.model || '').trim();
    // 完全未配置的端点不生成档案；但若是未配置的必填角色占位则跳过
    if (!baseUrl || !model) return;

    const capability = MODEL_ROLE_CAPABILITIES[role];
    const key = `${endpoint.providerId || 'openai-compatible'}|${normalizeBaseUrl(baseUrl)}|${capability}`;
    let profile = profiles.find(item => `${item.providerId}|${normalizeBaseUrl(item.baseUrl)}|${item.capabilities[0]}` === key
      || (item.baseUrl === baseUrl && item.providerId === (endpoint.providerId || 'openai-compatible') && item.capabilities.includes(capability)));

    if (!profile) {
      const id = `prof-${role}-${profiles.length + 1}`;
      const nameMap: Record<string, string> = {
        chat: '对话服务', chatFallback: '备用对话服务', toolSelectionModel: '工具决策服务',
        embedding: '向量服务', reranker: '重排服务', imageUnderstanding: '视觉理解服务',
        audioTranscription: '语音转写服务', audioSpeech: '语音合成服务',
      };
      profile = {
        id,
        name: nameMap[role] || role,
        providerId: endpoint.providerId || 'openai-compatible',
        baseUrl,
        capabilities: [capability, ...(capability === 'chat' ? ['model-list' as ModelEndpointCapability] : [])],
        availableModels: model ? [model] : [],
        ...(endpoint.requestTimeoutMs !== undefined ? { requestTimeoutMs: endpoint.requestTimeoutMs } : {}),
        createdAt: updatedAt,
        updatedAt,
      };
      profiles.push(profile);
      // 迁移已保存在旧凭据键下的密钥到新 Profile 凭据命名空间（保留旧键兼容旧链路）
      const legacyCredentialKey = role === 'chatFallback' || role === 'toolSelectionModel' || role === 'imageUnderstanding' || role === 'audioTranscription' || role === 'audioSpeech'
        ? `global.${role}`
        : `global.${role}`;
      const existingKey = endpoint.apiKey || getCredential(legacyCredentialKey) || '';
      if (existingKey) setCredential(profileCredentialName(id), existingKey);
    } else {
      const existingModels = new Set(profile.availableModels ?? []);
      existingModels.add(model);
      profile.availableModels = [...existingModels];
      // 旧键下已有密钥时补充到档案（若档案尚无）
      if (!readProfileApiKey(profile)) {
        const k = endpoint.apiKey || getCredential(`global.${role}`) || '';
        if (k) setCredential(profileCredentialName(profile.id), k);
      }
    }

    bindings[role] = {
      profileId: profile.id,
      model,
      ...(extra?.dimensions !== undefined ? { dimensions: extra.dimensions } : {}),
      ...(extra?.voice !== undefined ? { voice: extra.voice } : {}),
    };
  };

  addEndpoint('chat', settings.chat);
  addEndpoint('chatFallback', settings.chatFallback);
  addEndpoint('toolSelectionModel', settings.toolSelectionModel);
  addEndpoint('embedding', settings.embedding, { dimensions: settings.embedding.dimensions ?? 0 });
  addEndpoint('reranker', settings.reranker);
  addEndpoint('imageUnderstanding', settings.imageUnderstanding);
  addEndpoint('audioTranscription', settings.audioTranscription);
  addEndpoint('audioSpeech', settings.audioSpeech, { voice: settings.audioSpeech?.voice });

  return {
    version: 1,
    scope: 'instance',
    source: 'local',
    profiles,
    bindings,
    runtime: {
      chatRetryCount: settings.chatRetryCount ?? 1,
      chatTimeoutMs: settings.chatTimeoutMs ?? 90_000,
    },
    updatedAt,
  };
}

/** 将 ModelConfiguration 解析为运行时 GlobalModelSettings（与现有所有业务调用方完全兼容）。 */
export function configurationToLegacySettings(config: ModelConfiguration): GlobalModelSettings {
  const profileMap = new Map(config.profiles.map(profile => [profile.id, profile]));
  const resolveEndpoint = (role: ModelRole): ProviderEndpointConfig | undefined => {
    const binding = config.bindings[role];
    if (!binding || !binding.profileId || !binding.model?.trim()) return undefined;
    const profile = profileMap.get(binding.profileId);
    if (!profile) return undefined;
    return {
      providerId: profile.providerId || 'openai-compatible',
      baseUrl: profile.baseUrl,
      apiKey: (profile.apiKey && profile.apiKey.trim()) ? profile.apiKey : readProfileApiKey(profile),
      model: binding.model.trim(),
      ...(binding.dimensions !== undefined ? { dimensions: binding.dimensions } : {}),
      ...(binding.voice !== undefined ? { voice: binding.voice } : {}),
      ...(profile.requestTimeoutMs !== undefined
        ? { requestTimeoutMs: profile.requestTimeoutMs }
        : role === 'chat' || role === 'chatFallback' || role === 'toolSelectionModel'
          ? { requestTimeoutMs: config.runtime.chatTimeoutMs }
          : {}),
    };
  };

  const chat = resolveEndpoint('chat') ?? createDefaultModelSettings().chat;
  const embeddingBinding = config.bindings.embedding;
  const resolvedEmbedding = resolveEndpoint('embedding');
  const embeddingBase: EmbeddingConfig = resolvedEmbedding ? { ...resolvedEmbedding, dimensions: (resolvedEmbedding as EmbeddingConfig).dimensions ?? 0 } : createDefaultModelSettings().embedding;
  const reranker = resolveEndpoint('reranker') ?? createDefaultModelSettings().reranker;

  return {
    chat,
    ...(resolveEndpoint('chatFallback') ? { chatFallback: resolveEndpoint('chatFallback') } : {}),
    ...(resolveEndpoint('toolSelectionModel') ? { toolSelectionModel: resolveEndpoint('toolSelectionModel') } : {}),
    chatRetryCount: config.runtime.chatRetryCount,
    chatTimeoutMs: config.runtime.chatTimeoutMs,
    embedding: { ...embeddingBase, dimensions: embeddingBinding?.dimensions ?? embeddingBase.dimensions ?? 0 } as EmbeddingConfig,
    reranker,
    ...(resolveEndpoint('imageUnderstanding') ? { imageUnderstanding: resolveEndpoint('imageUnderstanding') } : {}),
    ...(resolveEndpoint('audioTranscription') ? { audioTranscription: resolveEndpoint('audioTranscription') } : {}),
    ...(resolveEndpoint('audioSpeech') ? {
      audioSpeech: {
        ...(resolveEndpoint('audioSpeech') as AudioSpeechConfig),
        voice: config.bindings.audioSpeech?.voice || 'alloy',
      } as AudioSpeechConfig,
    } : {}),
  };
}

/**
 * 校验并合并前端提交的配置更新：
 * - Profile 密钥只在显式传入非空 apiKey 时更新凭据库，否则保留原凭据；
 * - 被角色引用的 Profile 不可删除；
 * - 角色绑定的模型、维度、音色与 Profile 能力严格校验。
 */
export function normalizeConfigurationUpdate(
  current: ModelConfiguration,
  input: UpdateModelConfigurationRequest,
): ModelConfiguration {
  const now = new Date().toISOString();
  const currentMap = new Map(current.profiles.map(p => [p.id, p]));
  const nextProfiles: ModelServiceProfile[] = [];
  const seenIds = new Set<string>();

  if (!Array.isArray(input.profiles)) throw new Error('模型服务档案列表格式无效');
  if (input.profiles.length > 100) throw new Error('模型服务档案数量不能超过 100 个');

  for (const raw of input.profiles) {
    if (!raw || typeof raw.id !== 'string' || !raw.id.trim()) throw new Error('模型服务档案 ID 无效');
    const id = raw.id.trim();
    if (!/^[a-zA-Z0-9_-]{2,80}$/u.test(id)) throw new Error(`模型服务档案 ID「${id}」只能包含字母、数字、下划线或连字符`);
    if (seenIds.has(id)) throw new Error(`模型服务档案 ID「${id}」重复`);
    seenIds.add(id);

    const prev = currentMap.get(id);
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    if (!name || name.length > 80) throw new Error('模型服务档案名称不能为空且不超过 80 字');
    const baseUrl = normalizeBaseUrl(typeof raw.baseUrl === 'string' ? raw.baseUrl : '');
    if (!baseUrl || baseUrl.length > 2048) throw new Error(`档案「${name}」的服务地址不能为空`);
    const parsedUrl = new URL(baseUrl);
    if (!['http:', 'https:'].includes(parsedUrl.protocol) || parsedUrl.username || parsedUrl.password || parsedUrl.search || parsedUrl.hash) {
      throw new Error(`档案「${name}」的服务地址只能是 HTTP/HTTPS，且不能包含账号密码、查询参数或片段`);
    }

    const providerId = (raw.providerId ?? prev?.providerId ?? 'openai-compatible').trim() || 'openai-compatible';
    if (!/^[a-z0-9][a-z0-9._-]{0,99}$/iu.test(providerId)) throw new Error(`档案「${name}」的提供方标识无效`);

    const caps = (Array.isArray(raw.capabilities) && raw.capabilities.length > 0
      ? raw.capabilities
      : prev?.capabilities ?? ['chat', 'model-list']).filter(c => VALID_CAPABILITIES.has(c));
    // 去重并确保数组非空
    const capabilities = [...new Set(caps)] as ModelEndpointCapability[];
    if (capabilities.length === 0) throw new Error(`档案「${name}」至少需要声明一项能力`);

    // 凭据处理：仅当显式传入非空 apiKey 时覆盖；传空字符串不删除原密钥（删除档案时才删除）
    const incomingKey = typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '';
    if (incomingKey) {
      setCredential(profileCredentialName(id), incomingKey);
    }
    const effectiveKey = incomingKey || getCredential(profileCredentialName(id)) || prev?.apiKey || '';

    const requestTimeoutMs = normalizeTimeout(raw.requestTimeoutMs ?? prev?.requestTimeoutMs);
    const availableModels = Array.isArray(raw.availableModels)
      ? [...new Set(raw.availableModels.filter((m): m is string => typeof m === 'string').map(m => m.trim()).filter(Boolean))].slice(0, 500)
      : prev?.availableModels ?? [];

    nextProfiles.push({
      id,
      name,
      providerId,
      baseUrl,
      capabilities,
      availableModels,
      ...(requestTimeoutMs !== undefined ? { requestTimeoutMs } : {}),
      // 内部内存保留密钥以便马上同步到旧设置存储，落库前统一剥离
      apiKey: effectiveKey,
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
    });
  }

  const nextProfileMap = new Map(nextProfiles.map(p => [p.id, p]));

  // 校验被引用的 Profile 是否存在；检查删除的档案是否仍被引用（下面按 bindings 一起校验）
  const nextBindings: Partial<Record<ModelRole, ModelRoleBinding>> = {};
  const incomingBindings = input.bindings && typeof input.bindings === 'object' ? input.bindings : {};

  for (const role of MODEL_ROLES) {
    const raw = incomingBindings[role] as ModelRoleBinding | null | undefined;
    if (raw === null || raw === undefined) {
      if (REQUIRED_ROLES.includes(role)) {
        // 必填角色若未绑定模型，允许 profileId 指向带对应能力的档案并暂存 model（空态兼容）；真正完全缺失则拒绝
        throw new Error(`请为「${roleLabel(role)}」选择模型服务与模型名称`);
      }
      continue;
    }
    if (!raw || typeof raw !== 'object' || typeof raw.profileId !== 'string') {
      throw new Error(`「${roleLabel(role)}」绑定格式无效`);
    }
    const profile = nextProfileMap.get(raw.profileId.trim());
    if (!profile && !REQUIRED_ROLES.includes(role) && !(typeof raw.model === 'string' && raw.model.trim())) continue;
    if (!profile) throw new Error(`「${roleLabel(role)}」引用的模型服务档案不存在`);
    const requiredCap = MODEL_ROLE_CAPABILITIES[role];
    if (!profile.capabilities.includes(requiredCap)) {
      throw new Error(`档案「${profile.name}」未声明「${requiredCap}」能力，不能绑定到${roleLabel(role)}`);
    }
    const model = typeof raw.model === 'string' ? raw.model.trim() : '';
    if (!model || model.length > 200) throw new Error(`请填写${roleLabel(role)}的模型名称`);
    if (role === 'embedding') {
      const dims = raw.dimensions ?? 0;
      if (!Number.isInteger(dims) || (dims !== 0 && (dims < 64 || dims > 4096))) {
        throw new Error('Embedding 维度必须为自动（0）或 64 到 4096 之间的整数');
      }
      nextBindings[role] = { profileId: profile.id, model, dimensions: dims };
    } else if (role === 'audioSpeech') {
      const voice = typeof raw.voice === 'string' ? raw.voice.trim() : 'alloy';
      if (!voice || voice.length > 100) throw new Error('语音合成音色不能为空且不超过 100 字');
      nextBindings[role] = { profileId: profile.id, model, voice };
    } else {
      nextBindings[role] = { profileId: profile.id, model };
    }
  }

  // 删除已从列表移除的档案时，清理其凭据库条目（若它既不在 profiles 也不在旧档案中）
  const nextIds = new Set(nextProfiles.map(p => p.id));
  for (const prevProfile of current.profiles) {
    if (!nextIds.has(prevProfile.id)) {
      deleteCredential(profileCredentialName(prevProfile.id));
    }
  }

  // 校验 Provider 能力在注册表中可用（确保运行时适配器能执行该角色）
  for (const [role, binding] of Object.entries(nextBindings) as Array<[ModelRole, ModelRoleBinding]>) {
    const profile = nextProfileMap.get(binding.profileId)!;
    requireModelCapability(profile.providerId, MODEL_ROLE_CAPABILITIES[role]);
  }

  const chatRetryCount = input.runtime?.chatRetryCount ?? current.runtime.chatRetryCount;
  const chatTimeoutMs = input.runtime?.chatTimeoutMs ?? current.runtime.chatTimeoutMs;
  if (!Number.isInteger(chatRetryCount) || chatRetryCount < 0 || chatRetryCount > 3) throw new Error('聊天重试次数必须是 0 到 3 之间的整数');
  if (!Number.isInteger(chatTimeoutMs) || chatTimeoutMs < 5_000 || chatTimeoutMs > 300_000) throw new Error('聊天超时必须是 5000 到 300000 毫秒之间的整数');

  return {
    version: 1,
    scope: input.scope === 'workspace' ? 'workspace' : 'instance',
    source: current.source,
    profiles: nextProfiles,
    bindings: nextBindings,
    runtime: { chatRetryCount, chatTimeoutMs },
    // 保留当前行为偏好，模型服务页保存不得覆盖「行为」页配置
    ...(current.behavior ? { behavior: normalizeAgentBehaviorSettings(current.behavior) } : {}),
    ...(current.customChatModels ? { customChatModels: current.customChatModels } : {}),
    updatedAt: now,
  };
}

function roleLabel(role: ModelRole): string {
  const labels: Record<ModelRole, string> = {
    chat: '主对话模型', chatFallback: '备用对话模型', toolSelectionModel: '工具决策模型',
    embedding: '向量模型', reranker: '重排模型', imageUnderstanding: '图像理解',
    audioTranscription: '语音转写', audioSpeech: '语音朗读',
  };
  return labels[role];
}

/** 对外公开的配置副本：清除明文密钥并标记凭据状态。 */
export function sanitizeConfiguration(config: ModelConfiguration): ModelConfiguration {
  return {
    ...structuredClone(config),
    profiles: config.profiles.map(profile => sanitizeProfile({ ...profile, apiKey: readProfileApiKey(profile) })),
  };
}

/**
 * 旧版 PUT /api/settings 路径的安全合并：只把与当前统一配置解析结果不同的角色差异合并回 ModelConfiguration，
 * 保留用户已有的 Profile 分组、模型列表与凭据，不做全量推倒重建。
 */
export function mergeLegacySettingsIntoConfiguration(current: ModelConfiguration, legacy: GlobalModelSettings): ModelConfiguration {
  const now = new Date().toISOString();
  const resolved = configurationToLegacySettings(current);
  const next = structuredClone(current);
  next.source = 'local';
  next.updatedAt = now;

  const sameEndpoint = (a?: ProviderEndpointConfig, b?: ProviderEndpointConfig): boolean => {
    if (!a && !b) return true;
    if (!a || !b) return false;
    const extra = (ep: ProviderEndpointConfig) => ep as ProviderEndpointConfig & { dimensions?: number; voice?: string };
    return a.baseUrl.trim() === b.baseUrl.trim()
      && a.model.trim() === b.model.trim()
      && (extra(a).dimensions ?? 0) === (extra(b).dimensions ?? 0)
      && (extra(a).voice ?? '') === (extra(b).voice ?? '');
  };

  const ensureProfile = (role: ModelRole, endpoint: ProviderEndpointConfig): string => {
    const cap = MODEL_ROLE_CAPABILITIES[role];
    const existing = next.profiles.find(p =>
      p.baseUrl.trim().replace(/\/+$/, '') === endpoint.baseUrl.trim().replace(/\/+$/, '')
      && p.capabilities.includes(cap),
    );
    if (existing) {
      if (!existing.availableModels?.includes(endpoint.model) && endpoint.model) {
        existing.availableModels = [...(existing.availableModels ?? []), endpoint.model];
      }
      return existing.id;
    }
    const id = `prof-${role}-${randomSuffix()}`;
    next.profiles.push({
      id,
      name: `${endpoint.baseUrl.replace(/^https?:\/\//u, '').slice(0, 24)} · ${roleLabel(role)}`,
      providerId: endpoint.providerId || 'openai-compatible',
      baseUrl: endpoint.baseUrl,
      capabilities: [cap, ...(cap === 'chat' ? ['model-list' as ModelEndpointCapability] : [])],
      availableModels: endpoint.model ? [endpoint.model] : [],
      createdAt: now,
      updatedAt: now,
    });
    if (endpoint.apiKey) setCredential(profileCredentialName(id), endpoint.apiKey);
    return id;
  };

  for (const role of MODEL_ROLES) {
    const legacyEp = role === 'chat' || role === 'embedding' || role === 'reranker'
      ? legacy[role]
      : legacy[role as 'chatFallback'];
    const currentEp = resolved[role as 'chatFallback'];
    if (sameEndpoint(legacyEp, currentEp)) continue;

    if (!legacyEp || (!legacyEp.baseUrl.trim() || !legacyEp.model.trim())) {
      if (role === 'chatFallback' || role === 'toolSelectionModel' || role === 'imageUnderstanding' || role === 'audioTranscription' || role === 'audioSpeech') {
        delete next.bindings[role];
      }
      continue;
    }
    const profileId = ensureProfile(role, legacyEp);
    next.bindings[role] = {
      profileId,
      model: legacyEp.model,
      ...(role === 'embedding' ? { dimensions: (legacyEp as EmbeddingConfig).dimensions ?? 0 } : {}),
      ...(role === 'audioSpeech' ? { voice: (legacyEp as AudioSpeechConfig).voice || 'alloy' } : {}),
    };
  }
  next.runtime = {
    chatRetryCount: legacy.chatRetryCount ?? next.runtime.chatRetryCount,
    chatTimeoutMs: legacy.chatTimeoutMs ?? next.runtime.chatTimeoutMs,
  };
  return next;
}

function randomSuffix(): string {
  return Math.random().toString(36).slice(2, 8);
}

export function normalizeAgentBehaviorSettings(input: Partial<AgentBehaviorSettings> | undefined): AgentBehaviorSettings {
  const src = input ?? {};
  const def = DEFAULT_AGENT_BEHAVIOR_SETTINGS;
  const bool = (v: unknown, fallback: boolean): boolean => typeof v === 'boolean' ? v : fallback;
  const policy = src.externalMcpConfirmation;
  const validPolicy = policy === 'read_only_auto' || policy === 'confirm_all' || policy === 'auto_all' ? policy : def.externalMcpConfirmation;
  const lang = typeof src.replyLanguage === 'string' ? src.replyLanguage.trim().slice(0, 40) : def.replyLanguage;
  return {
    replyLanguage: lang,
    fullConversationContext: bool(src.fullConversationContext, def.fullConversationContext),
    showReasoning: bool(src.showReasoning, def.showReasoning),
    toolBudgetReminder: bool(src.toolBudgetReminder, def.toolBudgetReminder),
    strictKnowledgeGrounding: bool(src.strictKnowledgeGrounding, def.strictKnowledgeGrounding),
    citationValidation: bool(src.citationValidation, def.citationValidation),
    proactiveRetrieval: bool(src.proactiveRetrieval, def.proactiveRetrieval),
    externalMcpConfirmation: validPolicy,
  };
}

export function resolveBehaviorSettings(config?: Pick<ModelConfiguration, 'behavior'> | null): AgentBehaviorSettings {
  return normalizeAgentBehaviorSettings(config?.behavior);
}

export function normalizeCustomChatModels(input: unknown): CustomChatModelEntry[] {
  if (!Array.isArray(input)) return [];
  const out: CustomChatModelEntry[] = [];
  const seen = new Set<string>();
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const model = typeof r.model === 'string' ? r.model.trim() : '';
    const profileId = typeof r.profileId === 'string' ? r.profileId.trim() : '';
    if (!model || model.length > 120 || !profileId || profileId.length > 80) continue;
    const key = `${profileId}::${model}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const rawId = typeof r.id === 'string' && r.id.trim() ? r.id.trim() : `cm-${out.length}-${Date.now().toString(36)}`;
    out.push({ id: rawId, model, profileId });
    if (out.length >= 100) break;
  }
  return out;
}
