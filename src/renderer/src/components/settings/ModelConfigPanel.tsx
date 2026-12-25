import {
  AlertCircle,
  Boxes,
  CheckCircle2,
  ChevronRight,
  Cpu,
  ExternalLink,
  Eye,
  MessageSquare,
  Mic,
  Network,
  Pencil,
  PlugZap,
  Plus,
  RefreshCw,
  Star,
  Trash2,
  Volume2,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Dialog, Switch, Tooltip } from 'tdesign-react';
import {
  MODEL_ROLE_CAPABILITIES,
  MODEL_ROLE_LABELS,
  type CustomChatModelEntry,
  type ModelConfiguration,
  type ModelEndpointCapability,
  type ModelRole,
  type ModelRoleBinding,
  type ModelRoleEndpointTestResult,
  type ModelServiceProfile,
  type UpdateModelConfigurationRequest,
} from '../../../../shared/contracts';
import { api } from '../../lib/api';
import { openExternalUrl } from '../../lib/open-external';
import { cn } from '../../lib/cn';
import { confirmAction } from '../ui/ConfirmDialogHost';
import { ModelSelect } from '../ui/ModelSelect';
import { PresetBrandIcon } from '../icons/PresetBrandIcon';
import {
  BUILT_IN_MODEL_PRESETS,
  MODEL_PRESET_CATEGORY_LABELS,
  findModelPresetByBaseUrl,
  type ModelPresetCategory,
} from '../../../../shared/model-provider-presets';

const PRESETS: Array<{ label: string; providerId: string; baseUrl: string; capabilities: ModelEndpointCapability[] }> =
  BUILT_IN_MODEL_PRESETS.map(p => ({
    label: p.name,
    providerId: 'openai-compatible',
    baseUrl: p.baseUrl,
    capabilities: p.capabilities,
  }));

const CAPABILITY_OPTIONS: Array<{ value: ModelEndpointCapability; label: string }> = [
  { value: 'chat', label: '对话 (Chat)' },
  { value: 'embedding', label: '向量 (Embedding)' },
  { value: 'reranker', label: '重排 (Reranker)' },
  { value: 'image-understanding', label: '图像理解' },
  { value: 'audio-transcription', label: '语音转写' },
  { value: 'audio-speech', label: '语音合成' },
];

const ALL_ROLES: ModelRole[] = ['chat', 'chatFallback', 'toolSelectionModel', 'embedding', 'reranker', 'imageUnderstanding', 'audioTranscription', 'audioSpeech'];
const SINGLE_ROLES: ModelRole[] = ['embedding', 'reranker', 'imageUnderstanding', 'audioTranscription', 'audioSpeech'];
const EXTRA_ROLES: ModelRole[] = ['chatFallback', 'toolSelectionModel'];

interface RoleDraftState {
  profileId: string;
  model: string;
  dimensions?: number;
  voice?: string;
  enabled?: boolean;
}

interface ProfileFormState {
  id: string;
  name: string;
  providerId: string;
  baseUrl: string;
  apiKey: string;
  capabilities: ModelEndpointCapability[];
  requestTimeoutSec: string;
  availableModelsText: string;
}

type NavTarget =
  | { kind: 'chat-list' }
  | { kind: 'chat-item'; entryId: string }
  | { kind: 'role'; role: ModelRole }
  | { kind: 'gateways' };

const ROLE_META: Record<ModelRole, { icon: typeof MessageSquare; badgeBg: string; iconColor: string; shortName: string; desc: string }> = {
  chat: { icon: MessageSquare, badgeBg: 'bg-indigo-500/10 dark:bg-indigo-400/12', iconColor: 'text-indigo-600 dark:text-indigo-400', shortName: '对话模型', desc: '日常问答、阅读资料与写作的主力对话模型' },
  chatFallback: { icon: MessageSquare, badgeBg: 'bg-indigo-500/10 dark:bg-indigo-400/12', iconColor: 'text-indigo-600 dark:text-indigo-400', shortName: '备用对话', desc: '主模型请求失败时自动接管的备用模型' },
  toolSelectionModel: { icon: Cpu, badgeBg: 'bg-violet-500/10 dark:bg-violet-400/12', iconColor: 'text-violet-600 dark:text-violet-400', shortName: '工具决策', desc: '专门决定调用哪个工具的轻量模型，通常更快更便宜' },
  embedding: { icon: Boxes, badgeBg: 'bg-teal-500/10 dark:bg-teal-400/12', iconColor: 'text-teal-600 dark:text-teal-400', shortName: '向量模型', desc: '把文档转成向量以支持语义搜索（Embedding）' },
  reranker: { icon: Network, badgeBg: 'bg-amber-500/12 dark:bg-amber-400/14', iconColor: 'text-amber-600 dark:text-amber-400', shortName: '重排模型', desc: '对召回片段按相关性二次精排（Reranker）' },
  imageUnderstanding: { icon: Eye, badgeBg: 'bg-sky-500/10 dark:bg-sky-400/12', iconColor: 'text-sky-600 dark:text-sky-400', shortName: '图像理解', desc: '识别图片内容与图中文字（OCR）' },
  audioTranscription: { icon: Mic, badgeBg: 'bg-pink-500/10 dark:bg-pink-400/12', iconColor: 'text-pink-600 dark:text-pink-400', shortName: '语音转写', desc: '将麦克风录音转成文字（STT）' },
  audioSpeech: { icon: Volume2, badgeBg: 'bg-orange-500/10 dark:bg-orange-400/12', iconColor: 'text-orange-600 dark:text-orange-400', shortName: '语音朗读', desc: '把 AI 的回答朗读成语音（TTS）' },
};

function createDraftFromBinding(binding?: ModelRoleBinding, defaultProfileId = ''): RoleDraftState {
  return {
    profileId: binding?.profileId ?? defaultProfileId,
    model: binding?.model ?? '',
    dimensions: binding?.dimensions ?? 0,
    voice: binding?.voice ?? 'alloy',
    enabled: Boolean(binding),
  };
}

function ProfileIconBadge({ profile, size = 38, modelHint }: { profile: ModelServiceProfile; size?: number; modelHint?: string }) {
  const matchedPreset = findModelPresetByBaseUrl(profile.baseUrl, profile.name);
  if (matchedPreset) {
    return <PresetBrandIcon preset={matchedPreset} name={profile.name} size={size} />;
  }
  if (modelHint) {
    const viaModel = findModelPresetByBaseUrl(profile.baseUrl, modelHint);
    if (viaModel) return <PresetBrandIcon preset={viaModel} name={modelHint} size={size} />;
  }
  // 自建网关按用途能力选择干净的图形图标，绝不显示汉字
  const caps = profile.capabilities.filter(c => c !== 'model-list');
  const fallbackKind = caps.length === 1 && caps[0] === 'embedding' ? 'embedding'
    : caps.includes('reranker') && !caps.includes('chat') ? 'reranker'
    : caps.includes('chat') ? 'chat'
    : 'gateway';
  return <PresetBrandIcon baseUrl={profile.baseUrl} name={profile.name} size={size} fallbackKind={fallbackKind} />;
}

export interface ModelConfigPanelProps {
  canManageInstance: boolean;
  onConfigurationSaved: () => Promise<void> | void;
  onNotify: (message: string, variant?: 'success' | 'error' | 'info') => void;
}

function stripTransient(profile: ModelServiceProfile): Omit<ModelServiceProfile, 'apiKey' | 'apiKeyConfigured'> {
  const { apiKey: _k, apiKeyConfigured: _c, ...rest } = profile;
  return rest;
}

function normalizeChatEntries(list: CustomChatModelEntry[] | undefined, roles: Record<ModelRole, RoleDraftState>, bindings?: Partial<Record<ModelRole, ModelRoleBinding>>): CustomChatModelEntry[] {
  const base = (list ?? []).map(e => ({ ...e }));
  const mainModel = roles.chat.model || bindings?.chat?.model || '';
  const mainProfile = roles.chat.profileId || bindings?.chat?.profileId || '';
  if (mainModel && mainProfile && !base.some(e => e.profileId === mainProfile && e.model === mainModel)) {
    base.unshift({ id: 'default-chat', model: mainModel, profileId: mainProfile });
  }
  return base;
}

export function ModelConfigPanel({ canManageInstance, onConfigurationSaved, onNotify }: ModelConfigPanelProps) {
  const [config, setConfig] = useState<ModelConfiguration | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [profiles, setProfiles] = useState<ModelServiceProfile[]>([]);
  const [roles, setRoles] = useState<Record<ModelRole, RoleDraftState>>(() => ({
    chat: createDraftFromBinding(), chatFallback: createDraftFromBinding(), toolSelectionModel: createDraftFromBinding(),
    embedding: createDraftFromBinding(), reranker: createDraftFromBinding(), imageUnderstanding: createDraftFromBinding(),
    audioTranscription: createDraftFromBinding(), audioSpeech: createDraftFromBinding(),
  }));
  const [chatEntries, setChatEntries] = useState<CustomChatModelEntry[]>([]);
  const [savedChatEntriesJson, setSavedChatEntriesJson] = useState('[]');
  const [chatRetryCount, setChatRetryCount] = useState(1);
  const [chatTimeoutSec, setChatTimeoutSec] = useState(90);

  const [target, setTarget] = useState<NavTarget>({ kind: 'chat-list' });
  const [addingChat, setAddingChat] = useState(false);
  const [newChatModel, setNewChatModel] = useState('');
  const [newChatProfileId, setNewChatProfileId] = useState('');

  const [profileDialogOpen, setProfileDialogOpen] = useState(false);
  const [profileForm, setProfileForm] = useState<ProfileFormState | null>(null);
  const [profileFormError, setProfileFormError] = useState<string | null>(null);
  const [profileFormHint, setProfileFormHint] = useState<string | null>(null);
  const [presetCategory, setPresetCategory] = useState<ModelPresetCategory | 'all'>('all');
  const [profileSaving, setProfileSaving] = useState(false);

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [roleTestResults, setRoleTestResults] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [listBusyProfileId, setListBusyProfileId] = useState<string | null>(null);

  const applyConfig = useCallback((incoming: ModelConfiguration) => {
    setConfig(incoming);
    setProfiles(incoming.profiles.map(p => ({ ...p })));
    const firstByCap = (cap: ModelEndpointCapability) =>
      incoming.profiles.find(p => p.capabilities.includes(cap))?.id ?? '';
    const nextRoles = {} as Record<ModelRole, RoleDraftState>;
    for (const role of ALL_ROLES) {
      const binding = incoming.bindings[role];
      const requiredCap = MODEL_ROLE_CAPABILITIES[role];
      nextRoles[role] = createDraftFromBinding(binding, firstByCap(requiredCap));
    }
    setRoles(nextRoles);
    const normalizedEntries = normalizeChatEntries(incoming.customChatModels, nextRoles, incoming.bindings);
    setChatEntries(normalizedEntries);
    setSavedChatEntriesJson(JSON.stringify(normalizedEntries));
    setChatRetryCount(incoming.runtime.chatRetryCount);
    setChatTimeoutSec(Math.round(incoming.runtime.chatTimeoutMs / 1000));
    setRoleTestResults({});
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getModelConfiguration();
      applyConfig(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : '读取模型配置失败');
    } finally {
      setLoading(false);
    }
  }, [applyConfig]);

  useEffect(() => { void load(); }, [load]);

  const dirty = useMemo(() => {
    if (!config) return false;
    const normBindings = (src: Partial<Record<ModelRole, ModelRoleBinding | null>>) => {
      const out: Record<string, ModelRoleBinding> = {};
      for (const role of ALL_ROLES) {
        const b = src[role];
        if (b) {
          out[role] = {
            profileId: b.profileId,
            model: b.model,
            ...(role === 'embedding' ? { dimensions: b.dimensions ?? 0 } : {}),
            ...(role === 'audioSpeech' ? { voice: b.voice || 'alloy' } : {}),
          };
        }
      }
      return JSON.stringify(out);
    };

    const draftBindings: Partial<Record<ModelRole, ModelRoleBinding | null>> = {};
    for (const role of ALL_ROLES) {
      const r = roles[role];
      if ((role !== 'chat' && !r.enabled) || (!r.profileId && !r.model.trim())) {
        draftBindings[role] = null;
        continue;
      }
      draftBindings[role] = {
        profileId: r.profileId,
        model: r.model,
        ...(role === 'embedding' ? { dimensions: r.dimensions ?? 0 } : {}),
        ...(role === 'audioSpeech' ? { voice: r.voice || 'alloy' } : {}),
      };
    }

    const normProfiles = (arr: ModelServiceProfile[]) =>
      JSON.stringify(
        arr.map(stripTransient).map(p => ({ ...p, baseUrl: p.baseUrl.replace(/\/+$/, '') })).sort((a, b) => a.id.localeCompare(b.id)),
      );
    const referencedIds = new Set(Object.values(draftBindings).filter(Boolean).map(b => b!.profileId));
    const draftPersisted = profiles.filter(p => p.baseUrl.trim() || referencedIds.has(p.id));
    const cleanSavedProfiles = config.profiles.filter(p => p.baseUrl.trim() || referencedIds.has(p.id));

    return normBindings(config.bindings) !== normBindings(draftBindings)
      || normProfiles(cleanSavedProfiles) !== normProfiles(draftPersisted)
      || config.runtime.chatRetryCount !== chatRetryCount
      || config.runtime.chatTimeoutMs !== chatTimeoutSec * 1000
      || JSON.stringify(chatEntries) !== savedChatEntriesJson;
  }, [config, profiles, roles, chatRetryCount, chatTimeoutSec, chatEntries, savedChatEntriesJson]);

  const persistNow = useCallback(async (
    nextProfiles: ModelServiceProfile[],
    nextRoles: Record<ModelRole, RoleDraftState>,
    nextChatEntries = chatEntries,
    nextRetry = chatRetryCount,
    nextTimeoutSec = chatTimeoutSec,
  ): Promise<boolean> => {
    if (!canManageInstance) return false;
    setSaving(true);
    setError(null);
    try {
      const bindings: UpdateModelConfigurationRequest['bindings'] = {};
      for (const role of ALL_ROLES) {
        const r = nextRoles[role];
        if (role !== 'chat' && (!r.enabled || (!r.profileId && !r.model.trim()))) {
          bindings[role] = null;
          continue;
        }
        if (!r.profileId || !r.model.trim()) {
          if (role !== 'chat') { bindings[role] = null; continue; }
          throw new Error('请先选择主对话模型');
        }
        bindings[role] = {
          profileId: r.profileId,
          model: r.model.trim(),
          ...(role === 'embedding' ? { dimensions: r.dimensions ?? 0 } : {}),
          ...(role === 'audioSpeech' ? { voice: (r.voice || 'alloy').trim() } : {}),
        };
      }

      const referencedIds = new Set(Object.values(bindings).filter(Boolean).map(b => b!.profileId));
      const cleanProfiles = nextProfiles
        .filter(p => p.baseUrl.trim() || referencedIds.has(p.id))
        .map(p => ({
          id: p.id,
          name: p.name,
          providerId: p.providerId,
          baseUrl: p.baseUrl,
          capabilities: p.capabilities,
          availableModels: p.availableModels ?? [],
          ...(p.requestTimeoutMs !== undefined ? { requestTimeoutMs: p.requestTimeoutMs } : {}),
          ...(p.apiKey?.trim() ? { apiKey: p.apiKey.trim() } : {}),
        }));

      const validEntries = nextChatEntries.filter(e => nextProfiles.some(p => p.id === e.profileId));
      await api.saveCustomChatModels(validEntries, { silent: true });
      const saved = await api.saveModelConfiguration({
        profiles: cleanProfiles,
        bindings,
        runtime: { chatRetryCount: nextRetry, chatTimeoutMs: nextTimeoutSec * 1000 },
      });
      applyConfig({ ...saved, customChatModels: validEntries });
      await onConfigurationSaved();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存模型配置失败');
      return false;
    } finally {
      setSaving(false);
    }
  }, [canManageInstance, chatEntries, chatRetryCount, chatTimeoutSec, applyConfig, onConfigurationSaved]);

  const handleSave = async () => {
    const ok = await persistNow(profiles, roles);
    if (ok) onNotify('模型配置已保存并生效');
  };

  const openCreateProfile = (presetKey?: string) => {
    const presetObj = presetKey
      ? (BUILT_IN_MODEL_PRESETS.find(p => p.id === presetKey || p.name === presetKey) ?? undefined)
      : undefined;
    setProfileForm({
      id: `prof-${Date.now().toString(36)}`,
      name: presetObj ? presetObj.name.split('（')[0] : '',
      providerId: 'openai-compatible',
      baseUrl: presetObj?.baseUrl ?? '',
      apiKey: '',
      capabilities: presetObj ? [...presetObj.capabilities] : ['chat', 'model-list'],
      requestTimeoutSec: '90',
      // 预填推荐模型，即使网关不支持 /models 列表也能直接选到模型
      availableModelsText: presetObj ? presetObj.recommendedModels.join(', ') : '',
    });
    setProfileFormError(null);
    setProfileFormHint(presetObj?.hint ?? null);
    setProfileDialogOpen(true);
  };

  const openEditProfile = (profile: ModelServiceProfile) => {
    setProfileForm({
      id: profile.id,
      name: profile.name,
      providerId: profile.providerId,
      baseUrl: profile.baseUrl,
      apiKey: '',
      capabilities: profile.capabilities.filter(c => c !== 'model-list'),
      requestTimeoutSec: String(Math.round((profile.requestTimeoutMs ?? 90_000) / 1000)),
      availableModelsText: (profile.availableModels ?? []).join(', '),
    });
    setProfileFormError(null);
    setProfileFormHint(findModelPresetByBaseUrl(profile.baseUrl, profile.name)?.hint ?? null);
    setProfileDialogOpen(true);
  };

  const commitProfileForm = async () => {
    if (!profileForm) return;
    const name = profileForm.name.trim() || profileForm.baseUrl.replace(/^https?:\/\//, '').slice(0, 28) || '未命名模型服务';
    const baseUrl = profileForm.baseUrl.trim().replace(/\/+$/, '');
    if (!baseUrl) {
      setProfileFormError('请填写服务地址（Base URL）');
      return;
    }
    if (profileForm.capabilities.length === 0) {
      setProfileFormError('请至少开启一项模型能力');
      return;
    }
    const caps: ModelEndpointCapability[] = [...new Set<ModelEndpointCapability>([
      ...profileForm.capabilities,
      ...(profileForm.capabilities.some(c => c === 'chat' || c === 'embedding') ? ['model-list'] as ModelEndpointCapability[] : []),
    ])];

    setProfileSaving(true);
    setProfileFormError(null);
    try {
      let availableModels = profileForm.availableModelsText.split(/[,，\n]/u).map(s => s.trim()).filter(Boolean);
      try {
        const res = await api.listProfileModels({
          profile: {
            providerId: profileForm.providerId,
            baseUrl,
            apiKey: profileForm.apiKey,
            requestTimeoutMs: Number(profileForm.requestTimeoutSec || 90) * 1000,
          },
        }, { silent: true });
        const ids = res.models.map(m => m.id).filter(Boolean);
        if (ids.length > 0) availableModels = [...new Set([...ids, ...availableModels])];
      } catch {
        // 私有网关不支持 /models 时允许手动模型列表
      }

      const savedEntry: ModelServiceProfile = {
        ...(profiles.find(p => p.id === profileForm.id) ?? {}),
        id: profileForm.id,
        name,
        providerId: profileForm.providerId,
        baseUrl,
        capabilities: caps,
        availableModels,
        requestTimeoutMs: Number(profileForm.requestTimeoutSec || 90) * 1000,
        ...(profileForm.apiKey.trim() ? { apiKey: profileForm.apiKey.trim() } : {}),
      };
      const isNew = profiles.every(p => p.id !== savedEntry.id);
      const nextProfiles = profiles.some(p => p.id === savedEntry.id)
        ? profiles.map(p => (p.id === savedEntry.id ? savedEntry : p))
        : [...profiles, savedEntry];
      setProfiles(nextProfiles);

      const nextRoles = { ...roles };
      const autoTargets: Array<{ role: ModelRole; cap: ModelEndpointCapability }> = [
        { role: 'chat', cap: 'chat' }, { role: 'embedding', cap: 'embedding' }, { role: 'reranker', cap: 'reranker' },
      ];
      for (const t of autoTargets) {
        if ((!nextRoles[t.role].profileId || !nextRoles[t.role].model) && savedEntry.capabilities.includes(t.cap)) {
          const found = availableModels.find(m => {
            const ml = m.toLowerCase();
            if (t.cap === 'embedding') return ml.includes('embed') || ml.includes('bge-');
            if (t.cap === 'reranker') return ml.includes('rerank');
            return !ml.includes('embed') && !ml.includes('rerank');
          }) ?? availableModels[0] ?? '';
          if (found) nextRoles[t.role] = { ...nextRoles[t.role], profileId: savedEntry.id, model: found, enabled: true };
        }
      }
      const nextChatEntries = normalizeChatEntries(chatEntries, nextRoles, config?.bindings);
      const ok = await persistNow(nextProfiles, nextRoles, nextChatEntries);
      if (ok) {
        setProfileDialogOpen(false);
        onNotify(`「${name}」已保存，可用模型 ${availableModels.length} 个`);
        if (isNew) setTarget({ kind: 'gateways' });
      } else {
        setProfileFormError('保存失败，请检查页面顶部提示');
      }
    } finally {
      setProfileSaving(false);
    }
  };

  const handleDeleteProfile = async (profile: ModelServiceProfile) => {
    const usedBy = (Object.entries(roles) as Array<[ModelRole, RoleDraftState]>).filter(([, r]) => r.profileId === profile.id && r.enabled);
    if (usedBy.length > 0) {
      onNotify(`「${profile.name}」正在被 ${usedBy.map(([r]) => MODEL_ROLE_LABELS[r].replace(/\s*\(.*\)/, '')).join('、')} 使用，请先切换模型`, 'info');
      return;
    }
    const ok = await confirmAction({
      title: `删除模型服务「${profile.name}」？`,
      description: '该服务下添加的模型和已保存的 API Key 会一起移除。',
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    const nextProfiles = profiles.filter(p => p.id !== profile.id);
    setProfiles(nextProfiles);
    const nextEntries = chatEntries.filter(e => e.profileId !== profile.id);
    await persistNow(nextProfiles, roles, nextEntries);
  };

  const handlePullProfileModels = async (profile: ModelServiceProfile) => {
    setListBusyProfileId(profile.id);
    try {
      const res = await api.listProfileModels({ profileId: profile.id }, { silent: true });
      const ids = res.models.map(m => m.id).filter(Boolean);
      const updated = { ...profile, availableModels: [...new Set([...(profile.availableModels ?? []), ...ids])] };
      const nextProfiles = profiles.map(p => (p.id === profile.id ? updated : p));
      setProfiles(nextProfiles);
      await persistNow(nextProfiles, roles);
      onNotify(`「${profile.name}」已更新 ${updated.availableModels.length} 个可用模型`, 'info');
    } catch (e) {
      onNotify(e instanceof Error ? e.message : '拉取模型失败', 'error');
    } finally {
      setListBusyProfileId(null);
    }
  };

  const handleTestRole = async (role: ModelRole, overrideDraft?: RoleDraftState) => {
    const draft = overrideDraft ?? roles[role];
    if (!draft.profileId || !draft.model.trim()) {
      setRoleTestResults(prev => ({ ...prev, [role]: { ok: false, text: '请先选择网关并填写模型名称' } }));
      return;
    }
    setBusyKey(`test:${role}`);
    setRoleTestResults(prev => { const next = { ...prev }; delete next[role]; return next; });
    try {
      const prof = profiles.find(p => p.id === draft.profileId);
      const result: ModelRoleEndpointTestResult = await api.testModelRoleEndpoint({
        role: role === 'chatFallback' || role === 'toolSelectionModel' ? 'chat' : role,
        model: draft.model.trim(),
        ...(role === 'embedding' && draft.dimensions ? { dimensions: draft.dimensions } : {}),
        profileId: draft.profileId,
        ...(prof ? { profile: { baseUrl: prof.baseUrl, providerId: prof.providerId } } : {}),
      }, { silent: true });
      let text = '连接正常';
      if (result.kind === 'chat') text = `连通正常（${result.durationMs} ms）· ${result.sample.slice(0, 50)}`;
      else if (result.kind === 'embedding') text = `向量正常（${result.durationMs} ms）· 维度 ${result.dimensions}`;
      else if (result.kind === 'reranker') text = `重排正常（${result.durationMs} ms）`;
      setRoleTestResults(prev => ({ ...prev, [role]: { ok: true, text } }));
    } catch (e) {
      setRoleTestResults(prev => ({ ...prev, [role]: { ok: false, text: e instanceof Error ? e.message.slice(0, 90) : '连接测试失败' } }));
    } finally {
      setBusyKey(null);
    }
  };

  const mainChatKey = `${roles.chat.profileId}::${roles.chat.model}`;
  const validProfiles = profiles.filter(p => p.baseUrl.trim());

  const handleAddChatEntry = async () => {
    const model = newChatModel.trim();
    const pid = newChatProfileId || validProfiles.find(p => p.capabilities.includes('chat'))?.id || '';
    if (!model || !pid) {
      onNotify('请填写模型名称并选择所属网关', 'info');
      return;
    }
    const entry: CustomChatModelEntry = { id: `cm-${Date.now().toString(36)}`, model, profileId: pid };
    const existing = chatEntries.find(e => e.model === model && e.profileId === pid);
    if (existing) {
      setTarget({ kind: 'chat-item', entryId: existing.id });
      setAddingChat(false);
      setNewChatModel('');
      return;
    }
    const next = [...chatEntries, entry];
    setChatEntries(next);
    setNewChatModel('');
    setAddingChat(false);
    await persistNow(profiles, roles, next);
    setTarget({ kind: 'chat-item', entryId: entry.id });
    onNotify(`已添加对话模型 ${model}，可在聊天框中切换`, 'info');
  };

  const handleDeleteChatEntry = async (entryId: string) => {
    const entry = chatEntries.find(e => e.id === entryId);
    if (!entry) return;
    const nextEntries = chatEntries.filter(e => e.id !== entryId);
    let nextRoles = roles;
    if (roles.chat.profileId === entry.profileId && roles.chat.model === entry.model) {
      const fallback = nextEntries[0];
      nextRoles = {
        ...roles,
        chat: fallback
          ? { ...roles.chat, profileId: fallback.profileId, model: fallback.model }
          : { ...roles.chat, profileId: '', model: '' },
      };
    }
    setChatEntries(nextEntries);
    setRoles(nextRoles);
    await persistNow(profiles, nextRoles, nextEntries);
    setTarget({ kind: 'chat-list' });
  };

  const setDefaultChatEntry = async (entry: CustomChatModelEntry) => {
    const nextRoles = { ...roles, chat: { ...roles.chat, profileId: entry.profileId, model: entry.model, enabled: true } };
    setRoles(nextRoles);
    await persistNow(profiles, nextRoles);
    onNotify(`默认对话模型已切换为 ${entry.model}`, 'info');
  };

  const renderRoleEditor = (role: ModelRole, opts?: { customDraft?: RoleDraftState; onDraftChange?: (d: RoleDraftState) => void; onSaveDraft?: (d: RoleDraftState) => void }) => {
    const draft = opts?.customDraft ?? roles[role];
    const updateDraft = opts?.onDraftChange ?? ((next: RoleDraftState) => setRoles(prev => ({ ...prev, [role]: next })));
    const meta = ROLE_META[role];
    const requiredCap: ModelEndpointCapability = role === 'chatFallback' || role === 'toolSelectionModel' ? 'chat' : MODEL_ROLE_CAPABILITIES[role];
    const eligibleProfiles = validProfiles.filter(p => p.capabilities.includes(requiredCap));
    const selectedProfile = validProfiles.find(p => p.id === draft.profileId);
    const modelOptions = (selectedProfile?.availableModels ?? []).filter(Boolean).map(id => ({ label: id, value: id }));
    const isOptional = role !== 'chat';
    const testResult = roleTestResults[role];
    const Icon = meta.icon;

    return (
      <div className="rounded-2xl border border-line bg-surface p-5 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
        <div className="mb-5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className={cn('flex h-10 w-10 items-center justify-center rounded-xl', meta.badgeBg, meta.iconColor)}>
              <Icon size={20} strokeWidth={1.8} />
            </span>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-heading-sm font-semibold text-ink">
                  {role === 'chat' ? (draft.model || '对话模型') : MODEL_ROLE_LABELS[role]}
                </h3>
                {isOptional ? <span className="rounded-md bg-subtle px-1.5 py-0.5 text-caption text-muted">可选</span> : null}
              </div>
              <p className="mt-0.5 text-body-sm text-muted">{meta.desc}</p>
            </div>
          </div>
          {isOptional && (
            <div className="flex items-center gap-2 text-body-sm text-secondary">
              <span>{draft.enabled ? '已启用' : '未启用'}</span>
              <Switch
                value={draft.enabled}
                disabled={!canManageInstance}
                onChange={(val) => {
                  const enabled = Boolean(val);
                  updateDraft({
                    ...draft,
                    enabled,
                    profileId: draft.profileId || eligibleProfiles[0]?.id || '',
                  });
                }}
              />
            </div>
          )}
        </div>

        {(!isOptional || draft.enabled) ? (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <span className="block text-label font-medium text-secondary">使用哪个网关</span>
                <ModelSelect
                  value={draft.profileId || ''}
                  disabled={!canManageInstance}
                  filterable
                  onChange={(val) => {
                    const pid = val;
                    const prof = validProfiles.find(p => p.id === pid);
                    const firstModel = prof?.availableModels?.find(m => {
                      const ml = m.toLowerCase();
                      if (requiredCap === 'embedding') return ml.includes('embed') || ml.includes('bge');
                      if (requiredCap === 'reranker') return ml.includes('rerank');
                      return !ml.includes('embed') && !ml.includes('rerank');
                    }) ?? prof?.availableModels?.[0] ?? '';
                    updateDraft({ ...draft, profileId: pid, model: firstModel });
                  }}
                  options={eligibleProfiles.map(p => ({
                    label: `${p.name} · ${p.baseUrl.replace(/^https?:\/\//, '').slice(0, 24)}`,
                    value: p.id,
                  }))}
                  placeholder={eligibleProfiles.length === 0 ? '暂无支持的网关，请在「模型网关」添加' : '选择模型网关'}
                />
              </div>

              <div className="space-y-1.5">
                <span className="block text-label font-medium text-secondary">模型名称</span>
                {modelOptions.length > 0 ? (
                  <ModelSelect
                    value={draft.model}
                    disabled={!canManageInstance}
                    filterable
                    creatable
                    options={modelOptions}
                    onChange={(val) => updateDraft({ ...draft, model: val })}
                    placeholder="选择或输入模型名称"
                  />
                ) : (
                  <input
                    value={draft.model}
                    disabled={!canManageInstance}
                    onChange={e => updateDraft({ ...draft, model: e.target.value })}
                    placeholder="例如 deepseek-chat / bge-m3"
                    className="h-9 w-full rounded-[10px] border border-line bg-canvas px-3 text-[13px] text-ink outline-none transition-colors placeholder:text-muted focus:border-brand"
                  />
                )}
              </div>
            </div>

            {(role === 'embedding' || role === 'audioSpeech') && (
              <div className="grid gap-4 sm:grid-cols-2">
                {role === 'embedding' && (
                  <label className="space-y-1.5">
                    <span className="block text-label font-medium text-secondary">向量维度（0 = 模型默认）</span>
                    <input
                      type="number" min={0} max={4096}
                      disabled={!canManageInstance}
                      value={draft.dimensions ?? 0}
                      onChange={e => updateDraft({ ...draft, dimensions: Number(e.target.value) || 0 })}
                      className="h-9 w-full rounded-[10px] border border-line bg-canvas px-3 text-[13px] text-ink outline-none transition-colors focus:border-brand"
                    />
                  </label>
                )}
                {role === 'audioSpeech' && (
                  <label className="space-y-1.5">
                    <span className="block text-label font-medium text-secondary">语音音色 (voice)</span>
                    <input
                      value={draft.voice ?? 'alloy'}
                      disabled={!canManageInstance}
                      onChange={e => updateDraft({ ...draft, voice: e.target.value })}
                      placeholder="alloy"
                      className="h-9 w-full rounded-[10px] border border-line bg-canvas px-3 text-[13px] text-ink outline-none transition-colors focus:border-brand"
                    />
                  </label>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/70 pt-4">
              <div className="min-w-0 flex-1 text-body-sm">
                {testResult ? (
                  <span className={cn('inline-flex items-start gap-1.5 break-all', testResult.ok ? 'text-success' : 'text-danger')}>
                    {testResult.ok ? <CheckCircle2 size={15} className="mt-0.5 shrink-0" /> : <AlertCircle size={15} className="mt-0.5 shrink-0" />}
                    <span>{testResult.text}</span>
                  </span>
                ) : (
                  <span className="text-body-sm text-muted">
                    {opts?.customDraft ? '修改后点击右侧「保存」生效' : selectedProfile ? `来源：${selectedProfile.name}` : '尚未选择网关'}
                  </span>
                )}
              </div>
              {canManageInstance && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busyKey === `test:${role}`}
                    onClick={() => void handleTestRole(role, draft)}
                    className="mc-btn mc-btn-secondary"
                  >
                    {busyKey === `test:${role}` ? <RefreshCw size={14} className="animate-spin" /> : <Zap size={14} />}
                    <span>测试连接</span>
                  </button>
                  {opts?.onSaveDraft && (
                    <button
                      type="button"
                      disabled={saving || !draft.profileId || !draft.model.trim()}
                      onClick={() => opts.onSaveDraft!(draft)}
                      className="mc-btn mc-btn-primary"
                    >
                      保存
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="rounded-xl bg-subtle/60 px-4 py-5 text-center text-body-sm text-muted">
            当前未启用「{MODEL_ROLE_LABELS[role]}」，开启右上角开关即可配置。
          </div>
        )}
      </div>
    );
  };

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 py-20 text-body-sm text-muted">
        <RefreshCw size={16} className="animate-spin" />
        <span>正在读取模型配置…</span>
      </div>
    );
  }

  const newChatProfileOptions = validProfiles.filter(p => p.capabilities.includes('chat')).map(p => ({ label: p.name, value: p.id }));

  return (
    <div className="mc-panel flex min-h-0 flex-1 flex-col bg-canvas">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line/60 px-5 py-3">
        <span className="text-caption text-muted">左侧按模型类型管理；同一网关下的多个对话模型可直接在聊天框中切换</span>
        <div className="flex items-center gap-2">
          {saving && <span className="text-caption text-muted">保存中…</span>}
          {!saving && !dirty && <span className="text-caption text-success">✓ 已保存</span>}
          {canManageInstance && dirty && (
            <button type="button" disabled={saving} onClick={() => void handleSave()} className="mc-btn mc-btn-primary">
              保存更改
            </button>
          )}
        </div>
      </header>

      {error && (
        <div role="alert" className="mx-5 mt-3 flex items-start justify-between gap-3 rounded-xl bg-danger-soft px-4 py-2.5 text-body-sm text-danger">
          <span className="break-all">{error}</span>
          <button type="button" onClick={() => setError(null)} className="shrink-0 font-medium">关闭</button>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <aside className="flex shrink-0 flex-col overflow-y-auto border-b border-line bg-sidebar/45 px-3 py-3 md:w-[252px] md:border-r md:border-b-0">
          <div className="mb-4">
            <div className="flex items-center justify-between px-2 pb-1.5">
              <span className="text-label font-medium text-muted">对话模型（{chatEntries.length}）</span>
              {canManageInstance && (
                <button
                  type="button"
                  title="添加对话模型"
                  onClick={() => {
                    setTarget({ kind: 'chat-list' });
                    setAddingChat(true);
                    setNewChatProfileId(validProfiles.find(p => p.capabilities.includes('chat'))?.id ?? '');
                  }}
                  className="flex h-5 w-5 items-center justify-center rounded text-muted hover:bg-hover hover:text-ink"
                >
                  <Plus size={14} />
                </button>
              )}
            </div>

            <div className="space-y-0.5">
              {chatEntries.map(entry => {
                const isDefault = `${entry.profileId}::${entry.model}` === mainChatKey;
                const prof = validProfiles.find(p => p.id === entry.profileId);
                const isSelected = target.kind === 'chat-item' && target.entryId === entry.id;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => setTarget({ kind: 'chat-item', entryId: entry.id })}
                    className={cn(
                      'group flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left transition-colors',
                      isSelected ? 'bg-active text-ink' : 'text-secondary hover:bg-hover hover:text-ink',
                    )}
                  >
                    {prof ? (
                      <ProfileIconBadge profile={prof} size={22} modelHint={entry.model} />
                    ) : (
                      <MessageSquare size={16} className="text-brand-fg" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-mono text-body-sm font-medium">{entry.model}</div>
                      <div className="truncate text-micro text-muted">{prof?.name ?? '网关已移除'}</div>
                    </div>
                    {isDefault && <Star size={13} className="shrink-0 fill-amber-400 text-amber-400" />}
                  </button>
                );
              })}
              {chatEntries.length === 0 && (
                <button type="button" onClick={() => setTarget({ kind: 'chat-list' })} className="w-full rounded-lg px-2 py-2 text-left text-body-sm text-muted hover:bg-hover">
                  尚未配置对话模型，点击设置
                </button>
              )}
            </div>
          </div>

          <div className="mb-4">
            <div className="px-2 pb-1.5 text-label font-medium text-muted">其他模型用途</div>
            <div className="space-y-0.5">
              {SINGLE_ROLES.map(role => {
                const meta = ROLE_META[role];
                const Icon = meta.icon;
                const draft = roles[role];
                const isSelected = target.kind === 'role' && target.role === role;
                return (
                  <button
                    key={role}
                    type="button"
                    onClick={() => setTarget({ kind: 'role', role })}
                    className={cn(
                      'flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-body-sm transition-colors',
                      isSelected ? 'bg-active font-medium text-ink' : 'text-secondary hover:bg-hover hover:text-ink',
                    )}
                  >
                    <span className={cn('flex h-6 w-6 shrink-0 items-center justify-center rounded-md', meta.badgeBg, meta.iconColor)}>
                      <Icon size={14} />
                    </span>
                    <span className="flex-1 truncate">{meta.shortName}</span>
                    <span className={cn('h-1.5 w-1.5 rounded-full', draft.enabled && draft.model ? 'bg-success' : 'bg-muted/40')} />
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mb-4">
            <div className="px-2 pb-1.5 text-label font-medium text-muted">备用与调度</div>
            <div className="space-y-0.5">
              {EXTRA_ROLES.map(role => {
                const meta = ROLE_META[role];
                const Icon = meta.icon;
                const isSelected = target.kind === 'role' && target.role === role;
                return (
                  <button
                    key={role}
                    type="button"
                    onClick={() => setTarget({ kind: 'role', role })}
                    className={cn(
                      'flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-body-sm transition-colors',
                      isSelected ? 'bg-active font-medium text-ink' : 'text-secondary hover:bg-hover hover:text-ink',
                    )}
                  >
                    <span className={cn('flex h-6 w-6 shrink-0 items-center justify-center rounded-md', meta.badgeBg, meta.iconColor)}>
                      <Icon size={14} />
                    </span>
                    <span className="flex-1 truncate">{meta.shortName}</span>
                    <span className={cn('h-1.5 w-1.5 rounded-full', roles[role].enabled ? 'bg-success' : 'bg-muted/40')} />
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-auto border-t border-line/60 pt-3">
            <button
              type="button"
              onClick={() => setTarget({ kind: 'gateways' })}
              className={cn(
                'flex w-full items-center gap-2 rounded-lg px-2 py-2 text-body-sm transition-colors',
                target.kind === 'gateways' ? 'bg-active font-medium text-ink' : 'text-secondary hover:bg-hover hover:text-ink',
              )}
            >
              <PlugZap size={15} className="text-brand-fg" />
              <span className="flex-1 text-left">模型网关 / 服务商</span>
              <span className="text-caption text-muted">{validProfiles.length}</span>
            </button>
          </div>
        </aside>

        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto px-6 py-5">
          <div className="mx-auto w-full max-w-[720px]">

            {target.kind === 'chat-list' && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-heading-sm font-semibold text-ink">对话模型列表</h2>
                    <p className="mt-1 text-body-sm text-muted">
                      同一个网关下可以挂多个模型（例如 DeepSeek 4.0、DeepSeek 4.1），聊天时直接在输入框底部切换。
                    </p>
                  </div>
                  {canManageInstance && (
                    <button
                      type="button"
                      onClick={() => {
                        setAddingChat(true);
                        setNewChatProfileId(validProfiles.find(p => p.capabilities.includes('chat'))?.id ?? '');
                      }}
                      className="mc-btn mc-btn-primary"
                    >
                      <Plus size={14} />
                      <span>添加模型</span>
                    </button>
                  )}
                </div>

                {addingChat && (
                  <div className="space-y-3 rounded-2xl border border-brand/30 bg-brand-soft/20 p-4">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <span className="block text-label text-secondary">所属网关</span>
                        <ModelSelect
                          value={newChatProfileId}
                          onChange={setNewChatProfileId}
                          options={newChatProfileOptions}
                          placeholder="选择网关"
                        />
                      </div>
                      <label className="space-y-1">
                        <span className="block text-label text-secondary">模型名称（可选择或输入）</span>
                        <input
                          autoFocus
                          value={newChatModel}
                          onChange={e => setNewChatModel(e.target.value)}
                          onKeyDown={e => { if (e.key === 'Enter') void handleAddChatEntry(); }}
                          placeholder="例如 deepseek-v4.1-flash"
                          className="h-9 w-full rounded-[10px] border border-line bg-canvas px-3 font-mono text-[13px] text-ink outline-none focus:border-brand"
                        />
                      </label>
                    </div>
                    {(validProfiles.find(p => p.id === newChatProfileId)?.availableModels?.length ?? 0) > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {(validProfiles.find(p => p.id === newChatProfileId)?.availableModels ?? []).slice(0, 12).map(m => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setNewChatModel(m)}
                            className="rounded-md border border-line bg-surface px-2 py-0.5 font-mono text-caption text-secondary hover:border-brand hover:text-brand-fg"
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => setAddingChat(false)} className="mc-btn mc-btn-secondary mc-btn-sm">取消</button>
                      <button type="button" onClick={() => void handleAddChatEntry()} className="mc-btn mc-btn-primary mc-btn-sm">添加并保存</button>
                    </div>
                  </div>
                )}

                <div className="space-y-2.5">
                  {chatEntries.map(entry => {
                    const isDefault = `${entry.profileId}::${entry.model}` === mainChatKey;
                    const prof = validProfiles.find(p => p.id === entry.profileId);
                    return (
                      <div
                        key={entry.id}
                        className={cn(
                          'flex items-center gap-3 rounded-2xl border bg-surface p-3.5 transition-colors',
                          isDefault ? 'border-brand/30 bg-brand-soft/20' : 'border-line',
                        )}
                      >
                        {prof ? <ProfileIconBadge profile={prof} size={34} modelHint={entry.model} /> : <MessageSquare size={22} className="text-brand-fg" />}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate font-mono text-body font-semibold text-ink">{entry.model}</span>
                            {isDefault && (
                              <span className="inline-flex items-center gap-1 rounded bg-brand-soft px-1.5 py-0.5 text-caption font-medium text-brand-fg">
                                <Star size={10} className="fill-current" /> 默认
                              </span>
                            )}
                          </div>
                          <div className="text-label text-muted">来自网关：{prof?.name ?? '未知'} · 聊天框可直接选用</div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          {!isDefault && canManageInstance && (
                            <button type="button" onClick={() => void setDefaultChatEntry(entry)} className="mc-btn mc-btn-secondary mc-btn-sm">
                              设为默认
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setTarget({ kind: 'chat-item', entryId: entry.id })}
                            className="rounded-lg p-1.5 text-muted hover:bg-hover hover:text-ink"
                            title="配置此模型"
                          >
                            <ChevronRight size={15} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  {chatEntries.length === 0 && (
                    <div className="rounded-2xl border border-dashed border-line-strong py-10 text-center text-body-sm text-muted">
                      还没有对话模型，点击右上角「添加模型」开始。
                    </div>
                  )}
                </div>
              </div>
            )}

            {target.kind === 'chat-item' && (() => {
              const entry = chatEntries.find(e => e.id === target.entryId);
              if (!entry) return <p className="text-muted">该模型已被移除</p>;
              const draft: RoleDraftState = { profileId: entry.profileId, model: entry.model, enabled: true };
              const isDefault = `${entry.profileId}::${entry.model}` === mainChatKey;
              return (
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h2 className="text-heading-sm font-semibold text-ink">对话模型详情</h2>
                      <p className="mt-1 text-body-sm text-muted">切换模型名称或所属网关后保存；也可一键设为全局默认对话模型。</p>
                    </div>
                    {!isDefault && canManageInstance && (
                      <button type="button" onClick={() => void setDefaultChatEntry(entry)} className="mc-btn mc-btn-secondary mc-btn-sm">
                        <Star size={12} />
                        <span>设为默认对话</span>
                      </button>
                    )}
                  </div>

                  {renderRoleEditor('chat', {
                    customDraft: draft,
                    onDraftChange: (next) => {
                      const updated = chatEntries.map(e => e.id === entry.id ? { ...e, profileId: next.profileId, model: next.model } : e);
                      setChatEntries(updated);
                    },
                    onSaveDraft: async (next) => {
                      const updated = chatEntries.map(e => e.id === entry.id ? { ...e, profileId: next.profileId, model: next.model } : e);
                      setChatEntries(updated);
                      const nextRoles = isDefault
                        ? { ...roles, chat: { ...roles.chat, profileId: next.profileId, model: next.model, enabled: true } }
                        : roles;
                      if (isDefault) setRoles(nextRoles);
                      const ok = await persistNow(profiles, nextRoles, updated);
                      if (ok) onNotify('模型已保存', 'info');
                    },
                  })}

                  {canManageInstance && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => void handleDeleteChatEntry(entry.id)}
                        className="inline-flex items-center gap-1.5 text-label text-danger hover:underline"
                      >
                        <Trash2 size={13} /> 从列表中移除此模型
                      </button>
                    </div>
                  )}
                </div>
              );
            })()}

            {target.kind === 'role' && (
              <div className="space-y-4">
                <div>
                  <h2 className="text-heading-sm font-semibold text-ink">{ROLE_META[target.role].shortName}</h2>
                  <p className="mt-1 text-body-sm text-muted">{ROLE_META[target.role].desc}</p>
                </div>
                {renderRoleEditor(target.role)}
                {dirty && canManageInstance && (
                  <div className="flex justify-end">
                    <button type="button" onClick={() => void handleSave()} className="mc-btn mc-btn-primary">保存更改</button>
                  </div>
                )}
              </div>
            )}

            {target.kind === 'gateways' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-heading-sm font-semibold text-ink">模型网关 / 服务商</h2>
                    <p className="mt-1 text-body-sm text-muted">在这里维护网关的地址与密钥。一个网关可拉取并复用多个模型。</p>
                  </div>
                  {canManageInstance && (
                    <button type="button" onClick={() => openCreateProfile()} className="mc-btn mc-btn-primary">
                      <Plus size={14} />
                      <span>接入网关</span>
                    </button>
                  )}
                </div>

                {/* 内置模型厂商目录（分组图标墙，点击即预填地址、能力与推荐模型） */}
                <div className="rounded-2xl border border-line bg-surface p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="text-body-sm font-semibold text-ink">内置服务商目录（{BUILT_IN_MODEL_PRESETS.length} 家）</div>
                    <div className="flex flex-wrap gap-1 rounded-lg bg-subtle/80 p-0.5">
                      {([['all', '全部'], ['china', '国内'], ['global', '国际'], ['embedding', '向量/重排'], ['local', '本地']] as const).map(([id, label]) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setPresetCategory(id)}
                          className={cn(
                            'rounded-md px-2.5 py-1 text-label transition-colors',
                            presetCategory === id ? 'bg-surface font-medium text-ink shadow-xs' : 'text-muted hover:text-ink',
                          )}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="mt-4 space-y-4">
                    {(['china', 'global', 'embedding', 'local'] as ModelPresetCategory[])
                      .filter(cat => presetCategory === 'all' || presetCategory === cat)
                      .map(cat => (
                        <div key={cat}>
                          {presetCategory === 'all' && (
                            <div className="mb-2 text-label font-medium text-muted">{MODEL_PRESET_CATEGORY_LABELS[cat]}</div>
                          )}
                          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                            {BUILT_IN_MODEL_PRESETS.filter(p => p.category === cat).map(p => {
                              const alreadyAdded = validProfiles.some(v => v.baseUrl.replace(/\/+$/, '').toLowerCase() === p.baseUrl.toLowerCase().replace(/\/+$/, ''));
                              return (
                                <button
                                  key={p.id}
                                  type="button"
                                  onClick={() => openCreateProfile(p.id)}
                                  className="group flex items-center gap-2.5 rounded-xl border border-line bg-canvas p-2.5 text-left transition-all hover:border-brand/40 hover:bg-brand-soft/20"
                                >
                                  <PresetBrandIcon preset={p} size={30} />
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5">
                                      <span className="truncate text-body-sm font-medium text-ink">{p.name.split('（')[0]}</span>
                                      {alreadyAdded && <span className="shrink-0 text-[10px] text-success">已接入</span>}
                                    </div>
                                    <p className="truncate text-micro text-muted" title={p.desc}>{p.desc}</p>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                  </div>
                </div>

                <div className="space-y-2.5">
                  {validProfiles.map(profile => (
                    <div key={profile.id} className="rounded-2xl border border-line bg-surface p-4">
                      <div className="flex items-start gap-3">
                        <ProfileIconBadge profile={profile} size={40} />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-body font-semibold text-ink">{profile.name}</span>
                            {profile.apiKeyConfigured || profile.apiKey ? (
                              <span className="rounded bg-success-soft px-1.5 py-0.5 text-caption text-success">密钥已配置</span>
                            ) : (
                              <span className="rounded bg-subtle px-1.5 py-0.5 text-caption text-muted">免密 / 未填密钥</span>
                            )}
                            <span className="text-caption text-muted">{profile.availableModels?.length ?? 0} 个模型</span>
                          </div>
                          <p className="mt-0.5 truncate font-mono text-label text-muted">{profile.baseUrl}</p>
                          {(profile.availableModels?.length ?? 0) > 0 && (
                            <div className="mt-1.5 line-clamp-1 text-micro text-muted" title={profile.availableModels!.join(', ')}>
                              {profile.availableModels!.slice(0, 6).join(' · ')}{profile.availableModels!.length > 6 ? ' …' : ''}
                            </div>
                          )}
                        </div>
                        {canManageInstance && (
                          <div className="flex shrink-0 items-center gap-1">
                            <Tooltip content="拉取最新模型列表">
                              <button
                                type="button"
                                onClick={() => void handlePullProfileModels(profile)}
                                disabled={listBusyProfileId === profile.id}
                                className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-ink disabled:opacity-40"
                              >
                                <RefreshCw size={14} className={listBusyProfileId === profile.id ? 'animate-spin' : ''} />
                              </button>
                            </Tooltip>
                            <button
                              type="button"
                              onClick={() => openEditProfile(profile)}
                              className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-ink"
                              title="编辑网关"
                            >
                              <Pencil size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteProfile(profile)}
                              className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-danger-soft hover:text-danger"
                              title="删除网关"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                  {validProfiles.length === 0 && (
                    <div className="rounded-2xl border border-dashed border-line-strong py-8 text-center text-body-sm text-muted">
                      尚未接入任何网关，点击上方品牌快捷添加。
                    </div>
                  )}
                </div>

                {canManageInstance && (
                  <div className="rounded-2xl border border-line bg-surface p-4">
                    <div className="flex items-center gap-2 text-body-sm font-semibold text-ink">
                      <Zap size={14} className="text-muted" /> 请求稳定性参数
                    </div>
                    <div className="mt-3 grid gap-4 sm:grid-cols-2">
                      <label className="space-y-1">
                        <span className="block text-label text-secondary">失败自动重试（0–3 次）</span>
                        <input
                          type="number" min={0} max={3} value={chatRetryCount}
                          onChange={e => setChatRetryCount(Math.max(0, Math.min(3, Number(e.target.value) || 0)))}
                          className="h-9 w-full rounded-[10px] border border-line bg-canvas px-3 text-[13px] text-ink outline-none focus:border-brand"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="block text-label text-secondary">超时时间（秒）</span>
                        <input
                          type="number" min={5} max={300} value={chatTimeoutSec}
                          onChange={e => setChatTimeoutSec(Math.max(5, Math.min(300, Number(e.target.value) || 90)))}
                          className="h-9 w-full rounded-[10px] border border-line bg-canvas px-3 text-[13px] text-ink outline-none focus:border-brand"
                        />
                      </label>
                    </div>
                  </div>
                )}
              </div>
            )}

          </div>
        </div>
      </div>

      <Dialog
        visible={profileDialogOpen}
        attach="body"
        zIndex={3000}
        header={profileForm && profiles.some(p => p.id === profileForm.id) ? `编辑网关 · ${profileForm.name}` : "接入模型网关"}
        onClose={() => setProfileDialogOpen(false)}
        footer={false}
        width={540}
      >
        {profileForm && (
          <div className="space-y-4 pt-1">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <span className="block text-label text-secondary">快捷预设</span>
                <ModelSelect
                  value=""
                  options={PRESETS.map(p => ({ label: p.label, value: p.label }))}
                  placeholder="选择厂商预设"
                  onChange={(val) => {
                    const presetObj = BUILT_IN_MODEL_PRESETS.find(p => p.name === val);
                    if (!presetObj) return;
                    setProfileForm(prev => prev ? {
                      ...prev,
                      name: prev.name || presetObj.name.split('（')[0],
                      providerId: 'openai-compatible',
                      baseUrl: presetObj.baseUrl,
                      capabilities: [...presetObj.capabilities],
                      availableModelsText: presetObj.recommendedModels.join(', '),
                    } : prev);
                    setProfileFormHint(presetObj.hint ?? null);
                  }}
                />
              </div>
              <label className="space-y-1.5">
                <span className="block text-label text-secondary">显示名称</span>
                <input
                  value={profileForm.name}
                  onChange={e => setProfileForm(prev => prev ? { ...prev, name: e.target.value } : prev)}
                  placeholder="例如：DeepSeek 官方"
                  className="h-9 w-full rounded-[10px] border border-line bg-surface px-3 text-[13px] text-ink outline-none transition-colors placeholder:text-muted focus:border-brand"
                />
              </label>
            </div>

            <label className="block space-y-1.5">
              <span className="block text-label text-secondary">服务地址 (Base URL)</span>
              <input
                value={profileForm.baseUrl}
                onChange={e => setProfileForm(prev => prev ? { ...prev, baseUrl: e.target.value } : prev)}
                placeholder="https://api.deepseek.com/v1"
                className="h-9 w-full rounded-[10px] border border-line bg-surface px-3 font-mono text-[13px] text-ink outline-none transition-colors placeholder:text-muted focus:border-brand"
              />
            </label>

            <div className="block space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="model-gateway-api-key" className="block text-label font-medium text-ink">API Key</label>
                {(() => {
                  const matchedPreset = findModelPresetByBaseUrl(profileForm.baseUrl, profileForm.name);
                  if (!matchedPreset?.keyUrl) return null;
                  const isLocalKeyless = matchedPreset.category === 'local';
                  return (
                    <button
                      type="button"
                      onClick={() => openExternalUrl(matchedPreset.keyUrl)}
                      className={cn('inline-flex items-center gap-1 text-label hover:underline', isLocalKeyless ? 'text-muted' : 'text-brand-fg')}
                    >
                      {isLocalKeyless ? `${matchedPreset.name} · 本地免密说明` : `前往 ${matchedPreset.name} 获取 API Key`} <ExternalLink size={11} />
                    </button>
                  );
                })()}
              </div>
              <input
                id="model-gateway-api-key"
                type="password"
                autoFocus
                value={profileForm.apiKey}
                onChange={e => setProfileForm(prev => prev ? { ...prev, apiKey: e.target.value } : prev)}
                onKeyDown={e => { if (e.key === 'Enter') void commitProfileForm(); }}
                placeholder={profiles.find(p => p.id === profileForm.id)?.apiKeyConfigured ? '已加密保存在本机，留空保持不变' : (findModelPresetByBaseUrl(profileForm.baseUrl, profileForm.name)?.keyPlaceholder || '粘贴密钥 sk-...（本地免密可留空）')}
                className="h-9 w-full rounded-[10px] border border-line bg-surface px-3 text-[13px] text-ink outline-none transition-colors placeholder:text-muted focus:border-brand"
              />
            </div>

            <details className="rounded-xl border border-line/70 bg-subtle/30 px-3 py-2">
              <summary className="cursor-pointer text-label font-medium text-secondary">
                高级：能力范围与超时（通常无需调整）
              </summary>
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                {CAPABILITY_OPTIONS.map(opt => {
                  const checked = profileForm.capabilities.includes(opt.value);
                  return (
                    <label key={opt.value} className="flex cursor-pointer items-center gap-1.5 text-body-sm text-ink">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          setProfileForm(prev => {
                            if (!prev) return prev;
                            const next = checked
                              ? prev.capabilities.filter(c => c !== opt.value)
                              : [...prev.capabilities, opt.value];
                            return { ...prev, capabilities: next };
                          });
                        }}
                        className="h-3.5 w-3.5 accent-current"
                      />
                      <span>{opt.label}</span>
                    </label>
                  );
                })}
                <label className="ml-auto flex items-center gap-1.5 text-label text-secondary">
                  <span>超时(秒)</span>
                  <input
                    type="number" min={5} max={300}
                    value={profileForm.requestTimeoutSec}
                    onChange={e => setProfileForm(prev => prev ? { ...prev, requestTimeoutSec: e.target.value } : prev)}
                    className="h-8 w-20 rounded-lg border border-line bg-surface px-2 text-[13px] text-ink outline-none focus:border-brand"
                  />
                </label>
              </div>
            </details>

            <details className="rounded-xl border border-line/60 px-3 py-2">
              <summary className="cursor-pointer text-label text-muted">
                手动指定模型列表（可选，保存时会自动拉取）
              </summary>
              <input
                value={profileForm.availableModelsText}
                onChange={e => setProfileForm(prev => prev ? { ...prev, availableModelsText: e.target.value } : prev)}
                placeholder="例如：deepseek-v4.1-flash, deepseek-chat"
                className="mt-2 h-9 w-full rounded-[10px] border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-brand"
              />
            </details>

            {profileFormHint && (
              <div className="rounded-xl bg-brand-soft/50 px-3 py-2.5 text-body-sm leading-relaxed text-brand-fg">{profileFormHint}</div>
            )}
            {profileFormError && (
              <div className="rounded-lg bg-danger-soft px-3 py-2 text-body-sm text-danger">{profileFormError}</div>
            )}

            <div className="flex items-center justify-end gap-2 border-t border-line pt-3">
              <button type="button" onClick={() => setProfileDialogOpen(false)} disabled={profileSaving} className="mc-btn mc-btn-secondary">
                取消
              </button>
              <button type="button" onClick={() => void commitProfileForm()} disabled={profileSaving} className="mc-btn mc-btn-primary">
                {profileSaving ? '连接保存中…' : '保存并连接'}
              </button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}

export default ModelConfigPanel;
