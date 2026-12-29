import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ChevronDown, ExternalLink, Eye, EyeOff, Loader2, RefreshCw, Sparkles, XCircle } from 'lucide-react';
import type { CustomChatModelEntry, ModelEndpointCapability, ModelRole, ModelRoleBinding, ModelServiceProfile } from '../../../../shared/contracts';
import { BUILT_IN_MODEL_PRESETS, type ModelProviderPreset } from '../../../../shared/model-provider-presets';
import { api } from '../../lib/api';
import { openExternalUrl } from '../../lib/open-external';
import { PresetBrandIcon } from '../icons/PresetBrandIcon';
import { ModelSelect } from '../ui/ModelSelect';
import { cn } from '../../lib/cn';

const QUICK_PRESET_IDS = ['deepseek', 'dashscope', 'siliconflow', 'moonshot', 'openai', 'ollama'];

interface OnboardingModelStepProps {
  canManageInstance: boolean;
  currentChatBaseUrl: string;
  currentChatModel: string;
  onSaved: () => Promise<void>;
  onModelSavedFlagChange: (saved: boolean) => void;
}

export function OnboardingModelStep({
  canManageInstance,
  currentChatBaseUrl,
  currentChatModel,
  onSaved,
  onModelSavedFlagChange,
}: OnboardingModelStepProps) {
  const [selectedPresetId, setSelectedPresetId] = useState<string>('deepseek');
  const [showAllPresets, setShowAllPresets] = useState(false);
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [baseUrl, setBaseUrl] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [chatModel, setChatModel] = useState('');
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelsHint, setModelsHint] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ type: 'idle' | 'success' | 'error' | 'info'; message: string; sample?: string }>({ type: 'idle', message: '' });
  const [modelSaved, setModelSaved] = useState(false);

  const preset = useMemo<ModelProviderPreset>(() => {
    return BUILT_IN_MODEL_PRESETS.find(p => p.id === selectedPresetId) || BUILT_IN_MODEL_PRESETS[0]!;
  }, [selectedPresetId]);

  const isLocal = preset.category === 'local';
  const isCurrentProvider = Boolean(currentChatBaseUrl && baseUrl && currentChatBaseUrl.replace(/\/+$/, '') === baseUrl.replace(/\/+$/, ''));
  const hasExistingModel = Boolean(currentChatBaseUrl.trim() && currentChatModel.trim());

  // 初始选中与现有网关匹配的服务商（仅当已有配置时）
  useEffect(() => {
    if (currentChatBaseUrl) {
      const found = BUILT_IN_MODEL_PRESETS.find(p => p.baseUrl.replace(/\/+$/, '') === currentChatBaseUrl.replace(/\/+$/, ''));
      if (found) applyPreset(found, true);
    }
    // 仅挂载时同步一次现有配置
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const applyPreset = (p: ModelProviderPreset, keepModel = false) => {
    setSelectedPresetId(p.id);
    setBaseUrl(p.baseUrl);
    setApiKey('');
    setAvailableModels(p.recommendedModels);
    const initialModel = keepModel && currentChatModel && (p.recommendedModels.includes(currentChatModel) || p.id !== 'deepseek')
      ? currentChatModel
      : (p.preferredOrder[0] || p.recommendedModels[0] || '');
    setChatModel(initialModel);
    setStatus({ type: 'idle', message: '' });
    setModelsHint(null);
    setModelSaved(false);
    onModelSavedFlagChange(hasExistingModel && !keepModel ? false : (keepModel && isCurrentProvider));
  };

  const pickModelCandidate = (models: string[], kind: 'chat' | 'embedding' | 'reranker', preferred: string[]): string => {
    const lower = (s: string) => s.toLowerCase();
    const isEmbed = (m: string) => lower(m).includes('embed') || lower(m).startsWith('bge-') || lower(m).includes('bge-m3') || lower(m).includes('text-embedding');
    const isRerank = (m: string) => lower(m).includes('rerank');
    const pool = kind === 'chat'
      ? models.filter(m => !isEmbed(m) && !isRerank(m))
      : kind === 'embedding'
        ? models.filter(isEmbed)
        : models.filter(isRerank);
    for (const pref of preferred) {
      const found = pool.find(m => lower(m) === lower(pref) || lower(m).includes(lower(pref)));
      if (found) return found;
    }
    return pool[0] || '';
  };

  const handleFetchModels = async (silentAuto = false) => {
    if (!canManageInstance) return;
    setLoadingModels(true);
    setModelsHint(null);
    try {
      const res = await api.listProfileModels({
        profile: {
          providerId: 'openai-compatible',
          baseUrl: baseUrl.trim(),
          ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
          requestTimeoutMs: 30000,
        },
      }, { silent: true });
      const ids = res.models.map(m => m.id).filter(Boolean);
      if (ids.length > 0) {
        const merged = Array.from(new Set([...ids, ...preset.recommendedModels]));
        setAvailableModels(merged);
        if (!merged.includes(chatModel)) {
          const nextChat = pickModelCandidate(merged, 'chat', preset.preferredOrder.length ? preset.preferredOrder : preset.recommendedModels);
          if (nextChat) setChatModel(nextChat);
        }
        if (!silentAuto) setModelsHint(`已拉取到 ${ids.length} 个可用模型`);
      } else {
        setAvailableModels(preset.recommendedModels);
        if (!silentAuto) setModelsHint('该服务未返回模型列表，已使用推荐模型，也可以直接输入模型名称');
      }
    } catch (err) {
      setAvailableModels(preset.recommendedModels);
      if (!silentAuto) setModelsHint(err instanceof Error ? err.message : '拉取模型列表失败，可使用下方推荐模型');
    } finally {
      setLoadingModels(false);
    }
  };

  const handleSaveAndTest = async () => {
    if (!canManageInstance || saving) return;
    const cleanBaseUrl = baseUrl.trim().replace(/\/+$/, '');
    const cleanModel = chatModel.trim();
    if (!cleanBaseUrl) { setStatus({ type: 'error', message: '请填写服务地址（Base URL）' }); return; }
    if (!cleanModel) { setStatus({ type: 'error', message: '请选择或填写对话模型名称' }); return; }
    if (!isLocal && !apiKey.trim()) {
      // 可能是已有 Profile 已存了 key（重开场景）
      try {
        const cfg = await api.getModelConfiguration();
        const same = cfg.profiles.find(p => p.baseUrl.replace(/\/+$/, '') === cleanBaseUrl && p.apiKeyConfigured);
        if (!same) { setStatus({ type: 'error', message: '请填入 API Key（或点上方链接前往官网申请）' }); return; }
      } catch {
        setStatus({ type: 'error', message: '请填入 API Key' });
        return;
      }
    }

    setSaving(true);
    setStatus({ type: 'info', message: `正在测试与 ${cleanModel} 的连接…` });
    try {
      const testKey = apiKey.trim() || undefined;
      // 1. 保存前先测对话模型连通
      const chatTest = await api.testModelRoleEndpoint({
        profile: { providerId: 'openai-compatible', baseUrl: cleanBaseUrl, ...(testKey ? { apiKey: testKey } : {}), requestTimeoutMs: 45000 },
        role: 'chat',
        model: cleanModel,
      }, { silent: true });

      if (!chatTest.ok) {
        setStatus({ type: 'error', message: '连接测试未通过，请检查密钥与模型名称' });
        return;
      }

      // 2. 自动尝试识别向量 / 重排模型（不阻断主流程）
      const allModels = Array.from(new Set([...availableModels, ...preset.recommendedModels]));
      const caps = preset.capabilities;
      let resolvedEmbeddingModel = '';
      let resolvedRerankerModel = '';
      let vectorNote = '';

      setStatus({ type: 'info', message: '对话已连通，正在尝试自动匹配向量与重排模型…' });
      if (caps.includes('embedding')) {
        const embCandidate = pickModelCandidate(allModels, 'embedding', ['bge-m3', 'text-embedding-v3', 'text-embedding-3-small', 'bge-m3:latest']);
        if (embCandidate) {
          try {
            const embTest = await api.testModelRoleEndpoint({
              profile: { providerId: 'openai-compatible', baseUrl: cleanBaseUrl, ...(testKey ? { apiKey: testKey } : {}), requestTimeoutMs: 30000 },
              role: 'embedding',
              model: embCandidate,
              dimensions: 0,
            }, { silent: true });
            if (embTest.ok) resolvedEmbeddingModel = embCandidate;
          } catch { /* optional */ }
        }
      }
      if (caps.includes('reranker')) {
        const rerCandidate = pickModelCandidate(allModels, 'reranker', ['bge-reranker-v2-m3']);
        if (rerCandidate) {
          try {
            const rerTest = await api.testModelRoleEndpoint({
              profile: { providerId: 'openai-compatible', baseUrl: cleanBaseUrl, ...(testKey ? { apiKey: testKey } : {}), requestTimeoutMs: 30000 },
              role: 'reranker',
              model: rerCandidate,
            }, { silent: true });
            if (rerTest.ok) resolvedRerankerModel = rerCandidate;
          } catch { /* optional */ }
        }
      }

      setStatus({ type: 'info', message: '正在保存模型配置…' });

      // 3. 合并现有配置保存（绝不覆盖其他角色和密钥）
      const current = await api.getModelConfiguration();
      const existingSameUrl = current.profiles.find(p => p.baseUrl.replace(/\/+$/, '') === cleanBaseUrl);
      const profileId = existingSameUrl?.id || `prof-${Date.now().toString(36)}`;
      const profileName = preset.name.split('（')[0] || cleanBaseUrl;
      const profileCaps: ModelEndpointCapability[] = Array.from(new Set<ModelEndpointCapability>([...preset.capabilities, 'chat', 'model-list']));

      const savedProfile: Partial<ModelServiceProfile> & { id: string; name: string; baseUrl: string; providerId: string } = {
        ...(existingSameUrl || {}),
        id: profileId,
        name: existingSameUrl?.name || profileName,
        providerId: 'openai-compatible',
        baseUrl: cleanBaseUrl,
        capabilities: profileCaps,
        availableModels: allModels,
        requestTimeoutMs: 90000,
        ...(testKey ? { apiKey: testKey } : {}),
      };

      const nextProfilesRaw = current.profiles.some(p => p.id === profileId)
        ? current.profiles.map(p => (p.id === profileId ? { ...p, ...savedProfile } as ModelServiceProfile : p))
        : [...current.profiles, savedProfile as ModelServiceProfile];

      const nextBindings: Partial<Record<ModelRole, ModelRoleBinding | null>> = {};
      // 先写入用户主对话绑定，后面按「引用的 Profile 存在且 model 非空」统一过滤，避免预置空壳档案/绑定导致后端校验报错
      nextBindings.chat = { profileId, model: cleanModel };

      const hasEmbBinding = Boolean(current.bindings.embedding?.profileId && current.bindings.embedding?.model && current.profiles.find(p => p.id === current.bindings.embedding?.profileId)?.baseUrl?.trim());
      const hasRerBinding = Boolean(current.bindings.reranker?.profileId && current.bindings.reranker?.model && current.profiles.find(p => p.id === current.bindings.reranker?.profileId)?.baseUrl?.trim());

      if (resolvedEmbeddingModel && !hasEmbBinding) {
        nextBindings.embedding = { profileId, model: resolvedEmbeddingModel, dimensions: 0 };
      } else if (hasEmbBinding && current.bindings.embedding) {
        nextBindings.embedding = { ...current.bindings.embedding };
      }
      if (resolvedRerankerModel && !hasRerBinding) {
        nextBindings.reranker = { profileId, model: resolvedRerankerModel };
      } else if (hasRerBinding && current.bindings.reranker) {
        nextBindings.reranker = { ...current.bindings.reranker };
      }

      // 仅保留 baseUrl 非空的档案（新配置自身必有 baseUrl），并仅保留引用有效档案且 model 非空的角色绑定
      const nextProfiles = nextProfilesRaw.filter(p => Boolean(p.baseUrl && p.baseUrl.trim()));
      const validProfileIds = new Set(nextProfiles.map(p => p.id));
      for (const [role, binding] of Object.entries(nextBindings)) {
        if (!binding || !validProfileIds.has(binding.profileId) || !binding.model?.trim()) {
          delete nextBindings[role as ModelRole];
        }
      }

      await api.saveModelConfiguration({
        profiles: nextProfiles,
        bindings: nextBindings,
        ...(current.runtime ? { runtime: current.runtime } : {}),
      });

      // 先存 profiles 再存 customChatModels（服务端会过滤掉 profile 不存在的条目）
      const existingEntries: CustomChatModelEntry[] = current.customChatModels || [];
      const existsInEntries = existingEntries.some(e => e.profileId === profileId && e.model === cleanModel);
      const nextEntries: CustomChatModelEntry[] = existsInEntries
        ? existingEntries
        : [{ id: 'default-chat', model: cleanModel, profileId }, ...existingEntries];
      await api.saveCustomChatModels(nextEntries, { silent: true });

      await onSaved();

      if (resolvedEmbeddingModel) {
        vectorNote = `已同时配好向量模型 ${resolvedEmbeddingModel}${resolvedRerankerModel ? ` 与重排模型 ${resolvedRerankerModel}` : ''}，知识库语义检索开箱即用。`;
      } else {
        vectorNote = hasEmbBinding
          ? '已保留你原有的向量与重排配置。'
          : '知识库将先使用全文关键词检索（未自动匹配到向量模型，之后可在「模型服务」中补配）。';
      }

      setStatus({
        type: 'success',
        message: `连接成功（${chatTest.durationMs}ms）！已保存 ${cleanModel}。${vectorNote}`,
        ...(chatTest.kind === 'chat' && chatTest.sample ? { sample: chatTest.sample } : {}),
      });
      setModelSaved(true);
      onModelSavedFlagChange(true);
    } catch (err) {
      setStatus({ type: 'error', message: err instanceof Error ? err.message : '连接失败，请检查网络、网关地址与 API Key' });
    } finally {
      setSaving(false);
    }
  };

  const visiblePresets = showAllPresets ? BUILT_IN_MODEL_PRESETS : BUILT_IN_MODEL_PRESETS.filter(p => QUICK_PRESET_IDS.includes(p.id));

  if (!canManageInstance) {
    return (
      <div className="space-y-4">
        <div className="rounded-2xl border border-line bg-surface p-5">
          <p className="text-body font-medium text-ink">当前对话模型</p>
          <p className="mt-2 text-body-sm text-secondary">
            {hasExistingModel ? `${currentChatModel}（${currentChatBaseUrl}）` : '尚未配置对话模型'}
          </p>
          <p className="mt-3 rounded-xl bg-subtle px-3 py-2.5 text-caption text-muted">
            模型网关与密钥属于实例级配置，需要管理员在「模型服务」中修改。你可以直接点击「下一步」继续。
          </p>
        </div>
      </div>
    );
  }

  const modelOptions = Array.from(new Set([chatModel, ...availableModels].filter(Boolean))).map(m => ({ value: m, label: m }));

  return (
    <div className="space-y-5">
      {hasExistingModel && (
        <div className="flex items-center gap-2 rounded-xl border border-success/20 bg-success-soft/50 px-3.5 py-2.5 text-body-sm text-secondary">
          <CheckCircle2 size={15} className="shrink-0 text-success" />
          <span>当前已配置对话模型：<strong className="text-ink">{currentChatModel}</strong>。可以直接点「下一步」，或重新测试保存。</span>
        </div>
      )}

      {/* 服务商网格 */}
      <div>
        <div className="mb-2.5 flex items-center justify-between">
          <h3 className="text-body font-medium text-ink">1. 选择模型服务商</h3>
          <button
            type="button"
            onClick={() => setShowAllPresets(v => !v)}
            className="flex items-center gap-1 text-caption text-brand-fg hover:underline"
          >
            <span>{showAllPresets ? '收起服务商' : `查看全部 ${BUILT_IN_MODEL_PRESETS.length} 家服务商`}</span>
            <ChevronDown size={12} className={cn('transition-transform', showAllPresets && 'rotate-180')} />
          </button>
        </div>
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {visiblePresets.map(p => {
            const active = p.id === selectedPresetId;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p)}
                className={cn(
                  'flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition-colors',
                  active ? 'border-brand bg-brand-soft/35' : 'border-line bg-surface hover:border-line-strong hover:bg-hover/40',
                )}
              >
                <PresetBrandIcon preset={p} size={32} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body-sm font-medium text-ink">{p.name.split('（')[0]}</p>
                  <p className="truncate text-caption text-muted" title={p.desc}>{p.desc}</p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 密钥与模型 */}
      <div className="rounded-2xl border border-line bg-surface p-4 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-body font-medium text-ink">2. 填入 API Key 并连接</h3>
          {preset.keyUrl && (
            <button
              type="button"
              onClick={() => openExternalUrl(preset.keyUrl)}
              className="flex items-center gap-1 text-caption text-brand-fg hover:underline"
            >
              <span>{isLocal ? '本地服务说明' : `前往 ${preset.name.split('（')[0]} 获取 Key`}</span>
              <ExternalLink size={12} />
            </button>
          )}
        </div>

        {preset.hint && (
          <p className="rounded-lg bg-brand-soft/50 px-3 py-2 text-caption leading-relaxed text-brand-fg">{preset.hint}</p>
        )}

        <div>
          <label className="mb-1.5 block text-caption font-medium text-secondary">API Key</label>
          <div className="relative">
            <input
              type={showKey ? 'text' : 'password'}
              value={apiKey}
              onChange={e => { setApiKey(e.target.value); setModelSaved(false); onModelSavedFlagChange(false); }}
              placeholder={preset.keyPlaceholder || '粘贴你的 API Key'}
              autoComplete="off"
              className="h-10 w-full rounded-[10px] border border-line bg-canvas pl-3 pr-10 text-body-sm text-ink outline-none focus:border-brand/60 focus:ring-2 focus:ring-brand/10"
            />
            <button
              type="button"
              onClick={() => setShowKey(v => !v)}
              aria-label={showKey ? '隐藏密钥' : '显示密钥'}
              className="absolute inset-y-0 right-2 my-auto flex h-7 w-7 items-center justify-center rounded text-muted hover:bg-hover"
            >
              {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </div>
          {isLocal && <p className="mt-1 text-caption text-muted">本地服务默认免密，API Key 可留空。</p>}
        </div>

        <div>
          <label className="mb-1.5 block text-caption font-medium text-secondary">对话模型</label>
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <ModelSelect
                ariaLabel="选择对话模型"
                value={chatModel}
                options={modelOptions}
                onChange={v => { setChatModel(v); setModelSaved(false); onModelSavedFlagChange(false); }}
                placeholder="选择或输入模型名称"
                filterable
                creatable
              />
            </div>
            <button
              type="button"
              onClick={() => void handleFetchModels(false)}
              disabled={loadingModels}
              className="mc-btn mc-btn-secondary mc-btn-sm h-9 shrink-0"
            >
              {loadingModels ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
              <span>拉取模型列表</span>
            </button>
          </div>
          {modelsHint && <p className="mt-1.5 text-caption text-muted">{modelsHint}</p>}
        </div>

        {/* 高级折叠 */}
        <div>
          <button
            type="button"
            onClick={() => setShowAdvanced(v => !v)}
            className="flex items-center gap-1 text-caption text-muted hover:text-ink"
          >
            <ChevronDown size={12} className={cn('transition-transform', showAdvanced && 'rotate-180')} />
            <span>高级设置（服务地址 Base URL）</span>
          </button>
          {showAdvanced && (
            <div className="mt-2">
              <input
                type="text"
                value={baseUrl}
                onChange={e => { setBaseUrl(e.target.value); setModelSaved(false); onModelSavedFlagChange(false); }}
                placeholder="https://api.example.com/v1"
                className="h-9 w-full rounded-[10px] border border-line bg-canvas px-3 font-mono text-[12px] text-ink outline-none focus:border-brand/60"
              />
            </div>
          )}
        </div>

        {preset.capabilities.includes('embedding') && (
          <div className="flex items-center gap-2 rounded-lg bg-subtle/60 px-3 py-2 text-caption text-secondary">
            <Sparkles size={13} className="shrink-0 text-brand-fg" />
            <span>保存时会自动检测这家服务商的向量 / 重排模型，配好后知识库语义搜索开箱即用。</span>
          </div>
        )}

        {status.type !== 'idle' && (
          <div
            className={cn(
              'rounded-xl border px-3.5 py-3 text-body-sm leading-relaxed',
              status.type === 'success' ? 'border-success/30 bg-success-soft/50 text-ink'
                : status.type === 'error' ? 'border-danger/30 bg-danger-soft/50 text-danger'
                  : 'border-line bg-subtle/50 text-secondary',
            )}
          >
            <div className="flex items-start gap-2">
              {status.type === 'success' ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-success" />
                : status.type === 'error' ? <XCircle size={16} className="mt-0.5 shrink-0 text-danger" />
                  : <Loader2 size={15} className="mt-0.5 shrink-0 animate-spin text-brand-fg" />}
              <div className="min-w-0 flex-1">
                <p className="break-words">{status.message}</p>
                {status.sample && (
                  <p className="mt-1.5 rounded-lg bg-white/70 px-2.5 py-1.5 text-caption text-muted dark:bg-black/20">模型回复：{status.sample.slice(0, 80)}</p>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between pt-1">
          <span className="text-caption text-muted">{modelSaved ? '✓ 配置已保存，可继续下一步' : '点击后先真实测试连接，测通才会保存'}</span>
          <button
            type="button"
            onClick={() => void handleSaveAndTest()}
            disabled={saving}
            className="mc-btn mc-btn-primary"
          >
            {saving ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
            <span>{saving ? '测试中…' : '测试连接并保存'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
