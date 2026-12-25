import { performance } from 'node:perf_hooks';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type {
  GlobalModelSettings,
  ListProfileModelsRequest,
  AgentBehaviorSettings,
  CustomChatModelEntry,
  ModelConfiguration,
  ModelRoleEndpointTestResult,
  ModelServiceProfile,
  ProviderEndpointConfig,
  TestModelRoleEndpointRequest,
  UpdateModelConfigurationRequest,
} from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { embedTexts, listRemoteModels, rerankDocuments, streamChatCompletion } from '../ai.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { validateEmbeddingVectors } from '../indexing/embedding-identity.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { requireModelCapability } from '../models/registry.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import {
  configurationToLegacySettings,
  normalizeAgentBehaviorSettings,
  normalizeCustomChatModels,
  resolveBehaviorSettings,
  legacySettingsToConfiguration,
  normalizeConfigurationUpdate,
  readProfileApiKey,
  sanitizeConfiguration,
} from '../models/model-config-domain.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { settingsRepository } from '../repositories/index.ts';

/**
 * 远端统一模型配置数据源端口（预留标准接入接口）。
 *
 * 当部署环境配置了统一的远端模型配置服务时，通过 registerRemoteModelConfigSource 注入适配器：
 * - readConfiguration：拉取平台下发的 Profile / 角色绑定（凭据可用 credentialRef 引用或平台托管密钥注入）；
 * - writeConfiguration（可选）：允许用户在界面修改后回写到远端配置服务；未实现时本地只读缓存并提示。
 */
export interface RemoteModelConfigSource {
  readonly kind: 'remote';
  readConfiguration(): Promise<ModelConfiguration | undefined>;
  writeConfiguration?(config: ModelConfiguration): Promise<ModelConfiguration>;
}

let remoteConfigSource: RemoteModelConfigSource | undefined;

export function registerRemoteModelConfigSource(source: RemoteModelConfigSource | undefined): void {
  remoteConfigSource = source;
}

export function getModelConfigSourceKind(): 'local' | 'remote' {
  return remoteConfigSource ? 'remote' : 'local';
}

/**
 * 读取当前生效的统一模型配置（Profile + 角色绑定结构）。
 * 首次访问时若数据库尚无 model_configuration 文档，会从旧版 global_settings 自动迁移并保存，保证现有配置零丢失。
 */
export async function readModelConfiguration(): Promise<ModelConfiguration> {
  if (remoteConfigSource) {
    const remote = await remoteConfigSource.readConfiguration();
    if (remote) {
      const hydrated = hydrateProfileKeys({ ...remote, source: 'remote' });
      return hydrated;
    }
  }

  const existing = await settingsRepository.readModelConfigurationDoc();
  if (existing && Array.isArray(existing.profiles)) {
    return hydrateProfileKeys(existing);
  }

  // 首次迁移：从数据库 global_settings 转换为 Profile 结构（若完全没有模型配置则生成空档案骨架）
  const legacy = await settingsRepository.readGlobal();
  const migrated = legacySettingsToConfiguration(legacy);
  migrated.source = 'local';
  // 空配置时也预置一个默认空对话档案方便前端直接编辑（不存空档案到 bindings）
  if (migrated.profiles.length === 0) {
    const seed = createEmptyStarterProfiles();
    migrated.profiles = seed.profiles;
  }
  await settingsRepository.saveModelConfigurationDoc(migrated);
  return hydrateProfileKeys(migrated);
}

function createEmptyStarterProfiles(): { profiles: ModelServiceProfile[] } {
  const now = new Date().toISOString();
  const make = (id: string, name: string, caps: ModelServiceProfile['capabilities']): ModelServiceProfile => ({
    id, name, providerId: 'openai-compatible', baseUrl: '', capabilities: caps, availableModels: [], createdAt: now, updatedAt: now,
  });
  return {
    profiles: [
      make('prof-chat-default', '默认对话服务', ['chat', 'model-list']),
      make('prof-embedding-default', '默认向量服务', ['embedding']),
      make('prof-reranker-default', '默认重排服务', ['reranker']),
    ],
  };
}

function hydrateProfileKeys(config: ModelConfiguration): ModelConfiguration {
  return {
    ...config,
    profiles: config.profiles.map(profile => ({
      ...profile,
      apiKey: (profile.apiKey && profile.apiKey.trim()) ? profile.apiKey : readProfileApiKey(profile),
    })),
  };
}

/**
 * 读取当前生效的全局模型设置（供所有运行时业务调用方使用）。
 * 统一通过 ModelConfiguration 解析，并回退到旧 global_settings 保证向后兼容。
 */
export async function readEffectiveModelSettings(): Promise<GlobalModelSettings> {
  if (remoteConfigSource) {
    const remote = await remoteConfigSource.readConfiguration();
    if (remote) {
      return configurationToLegacySettings({ ...remote, source: 'remote' });
    }
  }
  const doc = await settingsRepository.readModelConfigurationDoc();
  if (doc && doc.profiles.length > 0 && Object.keys(doc.bindings).length > 0) {
    return configurationToLegacySettings(hydrateProfileKeys(doc));
  }
  return settingsRepository.readGlobal();
}

/** 保存统一模型配置并同步生成兼容的全局模型设置。 */
export async function saveModelConfiguration(input: UpdateModelConfigurationRequest): Promise<ModelConfiguration> {
  if (remoteConfigSource && !remoteConfigSource.writeConfiguration) {
    throw new Error('当前已接入远端统一模型配置服务，本地配置为只读托管状态');
  }
  const current = await readModelConfiguration();
  const next = normalizeConfigurationUpdate(current, input);

  if (remoteConfigSource && remoteConfigSource.writeConfiguration) {
    next.source = 'remote';
    const savedRemote = await remoteConfigSource.writeConfiguration(structuredClone(next));
    return sanitizeConfiguration(savedRemote);
  }

  // 落库文档前剥离 Profile 内 apiKey（已单独写入凭据库）
  await settingsRepository.saveModelConfigurationDoc(next);

  // 同步写入兼容的 global_settings（保留旧凭据键或指向新档案密钥），保证旧读取路径与备份一致
  const hydratedNext = hydrateProfileKeys(next);
  const legacy = configurationToLegacySettings(hydratedNext);
  await settingsRepository.saveGlobal(legacy);

  return sanitizeConfiguration(hydratedNext);
}

/** 安全读取公开配置（无密钥明文） */
export async function readPublicModelConfiguration(): Promise<ModelConfiguration> {
  return sanitizeConfiguration(await readModelConfiguration());
}

/* -------------------------------------------------------------------------- */
/* 按 Profile 拉取模型目录与连通测试（严格隔离凭据，防止把 A 档案的密钥发往 B 地址） */
/* -------------------------------------------------------------------------- */

function resolveProfileForRequest(input: {
  profileId?: string;
  profile?: { providerId?: string; baseUrl: string; apiKey?: string; requestTimeoutMs?: number };
}, current: ModelConfiguration): { endpoint: ProviderEndpointConfig & { model: string }; isSavedProfile: boolean } {
  if (input.profileId) {
    const saved = current.profiles.find(p => p.id === input.profileId);
    if (!saved) throw new Error('指定的模型服务档案不存在');
    // 如果同时传了临时未保存的 apiKey，允许优先使用新输入的 key
    const tempKey = input.profile?.apiKey?.trim() || '';
    return {
      endpoint: {
        providerId: saved.providerId,
        baseUrl: saved.baseUrl,
        apiKey: tempKey || saved.apiKey || '',
        model: '',
        ...(saved.requestTimeoutMs !== undefined ? { requestTimeoutMs: saved.requestTimeoutMs } : {}),
      },
      isSavedProfile: true,
    };
  }
  const raw = input.profile;
  if (!raw || typeof raw.baseUrl !== 'string' || !raw.baseUrl.trim()) {
    throw new Error('请提供模型服务档案 ID 或服务地址');
  }
  const baseUrl = raw.baseUrl.trim().replace(/\/+$/, '');
  // 未指定 profileId 时：只有与某个已保存档案地址完全一致且未填新 key 时，才允许复用该档案密钥
  const matched = current.profiles.find(p => p.baseUrl.replace(/\/+$/u, '') === baseUrl);
  const typedKey = raw.apiKey?.trim() || '';
  const key = typedKey || (matched ? readProfileApiKey(matched) : '');
  return {
    endpoint: {
      providerId: raw.providerId || 'openai-compatible',
      baseUrl,
      apiKey: key,
      model: '',
      ...(raw.requestTimeoutMs !== undefined ? { requestTimeoutMs: raw.requestTimeoutMs } : {}),
    },
    isSavedProfile: false,
  };
}

export async function listProfileModels(input: ListProfileModelsRequest): Promise<{ models: Array<{ id: string; name?: string; description?: string; supportsReasoning?: boolean; supportsVision?: boolean }> }> {
  const current = await readModelConfiguration();
  const { endpoint } = resolveProfileForRequest(input, current);
  requireModelCapability(endpoint.providerId, 'model-list');
  const models = await listRemoteModels(endpoint.baseUrl, endpoint.apiKey, endpoint.providerId, {
    timeoutMs: endpoint.requestTimeoutMs ?? 30_000,
  });
  return { models };
}

export async function testModelRoleEndpoint(input: TestModelRoleEndpointRequest): Promise<ModelRoleEndpointTestResult> {
  if (!input || !input.role || !input.model?.trim()) throw new Error('测试连接需要提供角色与模型名称');
  const current = await readModelConfiguration();
  const { endpoint } = resolveProfileForRequest(input, current);
  const timeoutSignal = () => AbortSignal.timeout(Math.max(5_000, Math.min(60_000, endpoint.requestTimeoutMs ?? 30_000)));
  const model = input.model.trim();

  switch (input.role) {
    case 'chat':
    case 'chatFallback':
    case 'toolSelectionModel': {
      requireModelCapability(endpoint.providerId, 'chat');
      const start = performance.now();
      let sample = '';
      for await (const event of streamChatCompletion(
        { ...endpoint, model },
        [
          { role: 'system', content: '这是一次模型连接测试，请只回复四个字：连接正常。' },
          { role: 'user', content: '你好' },
        ],
        { enableThinking: false, signal: timeoutSignal() },
      )) {
        if (event.type === 'delta') sample += event.delta;
      }
      return { ok: true, role: input.role, kind: 'chat', durationMs: Math.round(performance.now() - start), model, sample: (sample || '已连通').slice(0, 80) };
    }
    case 'embedding': {
      requireModelCapability(endpoint.providerId, 'embedding');
      const start = performance.now();
      const vectors = await embedTexts(
        { ...endpoint, model, dimensions: input.dimensions ?? 0 },
        ['Knowria 模型配置服务连接测试'],
        { signal: timeoutSignal() },
      );
      const dims = validateEmbeddingVectors(vectors, { ...endpoint, model, dimensions: input.dimensions ?? 0 }, 'Embedding 连接测试');
      return { ok: true, role: input.role, kind: 'embedding', durationMs: Math.round(performance.now() - start), model, dimensions: dims };
    }
    case 'reranker': {
      requireModelCapability(endpoint.providerId, 'reranker');
      const start = performance.now();
      const results = await rerankDocuments(
        { ...endpoint, model },
        'Knowria 检索重排连接测试',
        ['第一段关于知识检索重排模型的测试文本', '第二段关于天气与日常出行的无关文本'],
        2,
        { signal: timeoutSignal() },
      );
      if (!results.length) throw new Error('重排服务未返回有效排序结果');
      return { ok: true, role: input.role, kind: 'reranker', durationMs: Math.round(performance.now() - start), model, returnedCandidates: results.length };
    }
    default:
      throw new Error('图像理解、语音转写与语音朗读端点暂不支持一键文本连通测试，保存后可在对话/导入中直接验证');
  }
}

/** 读取当前生效的 Agent 行为偏好（独立保存在 model_configuration.behavior，不随模型端点配置覆盖）。 */
export async function readAgentBehaviorSettings(): Promise<AgentBehaviorSettings> {
  if (remoteConfigSource) {
    const remote = await remoteConfigSource.readConfiguration();
    if (remote?.behavior) return normalizeAgentBehaviorSettings(remote.behavior);
  }
  const doc = await settingsRepository.readModelConfigurationDoc();
  return resolveBehaviorSettings(doc);
}

/** 保存 Agent 行为偏好：所有可写工作区成员可调整对话行为；保留既有模型档案与角色绑定不动。 */
export async function saveAgentBehaviorSettings(input: Partial<AgentBehaviorSettings>): Promise<AgentBehaviorSettings> {
  const nextBehavior = normalizeAgentBehaviorSettings(input);
  if (remoteConfigSource) {
    if (!remoteConfigSource.writeConfiguration) throw new Error('当前模型配置由远端服务托管，行为偏好只读');
    const current = await readModelConfiguration();
    await remoteConfigSource.writeConfiguration({ ...current, behavior: nextBehavior });
    return nextBehavior;
  }
  const existingDoc = await settingsRepository.readModelConfigurationDoc();
  if (existingDoc && Array.isArray(existingDoc.profiles)) {
    const merged = { ...existingDoc, behavior: nextBehavior, updatedAt: new Date().toISOString() };
    await settingsRepository.saveModelConfigurationDoc(merged);
  } else {
    // 尚未生成统一配置文档时，基于旧 global_settings 迁移一份并附带行为字段，不丢密钥
    const hydratedCurrent = await readModelConfiguration();
    const merged = { ...hydratedCurrent, behavior: nextBehavior, updatedAt: new Date().toISOString() };
    await settingsRepository.saveModelConfigurationDoc(merged);
  }
  return nextBehavior;
}

/** 保存用户在模型设置左侧添加的多个对话模型条目（profileId + model）。 */
export async function saveCustomChatModels(entries: CustomChatModelEntry[]): Promise<CustomChatModelEntry[]> {
  const current = await readModelConfiguration();
  const normalized = normalizeCustomChatModels(entries).filter(item =>
    current.profiles.some(p => p.id === item.profileId),
  );
  if (remoteConfigSource) {
    if (!remoteConfigSource.writeConfiguration) throw new Error('当前配置由远端托管，只读');
    await remoteConfigSource.writeConfiguration({ ...current, customChatModels: normalized });
    return normalized;
  }
  await settingsRepository.saveModelConfigurationDoc({ ...current, customChatModels: normalized, updatedAt: new Date().toISOString() });
  return normalized;
}

/**
 * 解析一次对话请求应使用的模型端点（ProviderEndpointConfig）：
 * - 未指定 model：直接使用默认 chat 角色绑定；
 * - 指定了 model：
 *   1) 若等于默认 chat 模型，优先用默认 chat 绑定的端点；
 *   2) 否则在 customChatModels 中查找绑定了该模型名的条目，用对应 Profile 的地址与密钥；
 *   3) 若绑定了多个网关同名模型，优先使用「已配置 apiKey / 有可用模型」的档案；
 *   4) 未在列表中找到时，保持原有行为（沿用默认对话网关并替换模型名）。
 */
export async function resolveChatModelEndpoint(modelName?: string): Promise<ProviderEndpointConfig> {
  const settings = await readEffectiveModelSettings();
  const requested = modelName?.trim();
  if (!requested || requested === settings.chat.model) {
    return { ...settings.chat, model: requested || settings.chat.model };
  }
  const doc = await settingsRepository.readModelConfigurationDoc();
  const customList = normalizeCustomChatModels(doc?.customChatModels);
  const matched = customList.filter(c => c.model === requested);
  if (matched.length > 0 && doc) {
    const profiles = doc.profiles;
    const profile = matched
      .map(m => profiles.find(p => p.id === m.profileId))
      .filter((p): p is NonNullable<typeof p> => Boolean(p))[0];
    if (profile && profile.baseUrl.trim()) {
      return {
        providerId: profile.providerId,
        baseUrl: profile.baseUrl,
        apiKey: (profile.apiKey && profile.apiKey.trim()) ? profile.apiKey : readProfileApiKey(profile),
        model: requested,
        ...(profile.requestTimeoutMs !== undefined ? { requestTimeoutMs: profile.requestTimeoutMs } : {}),
      };
    }
  }
  return { ...settings.chat, model: requested };
}
