import { useEffect, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, ExternalLink, Loader2 } from 'lucide-react';
import type { CustomChatModelEntry, KnowledgeBase, ModelEndpointCapability, ModelRole, ModelRoleBinding, ModelServiceProfile } from '../../../../shared/contracts';
import { BUILT_IN_MODEL_PRESETS } from '../../../../shared/model-provider-presets';
import { api } from '../../lib/api';
import { openExternalUrl } from '../../lib/open-external';
import { PresetBrandIcon } from '../icons/PresetBrandIcon';
import { ModelSelect } from '../ui/ModelSelect';
import { cn } from '../../lib/cn';

interface StandaloneOnboardingPageProps {
  onCompleteLocal?: () => void;
}

const PROVIDER_IDS = ['deepseek', 'siliconflow', 'dashscope', 'moonshot', 'ollama', 'openai'];

export function StandaloneOnboardingPage({ onCompleteLocal }: StandaloneOnboardingPageProps) {
  const [page, setPage] = useState(0);
  const [finishing, setFinishing] = useState(false);
  const [modelReady, setModelReady] = useState(false);
  const [modelLabel, setModelLabel] = useState('');

  const handleFinish = async (opts: { skip?: boolean } = {}) => {
    if (finishing) return;
    setFinishing(true);
    try {
      await api.saveOnboardingStatus(opts.skip ? { skipped: true } : { completed: true }, { silent: true });
    } catch { /* ignore */ }

    if (window.knowriaDesktop?.completeOnboarding) {
      await window.knowriaDesktop.completeOnboarding();
      return;
    }

    const url = new URL(window.location.href);
    if (url.searchParams.has('window')) url.searchParams.delete('window');
    window.history.replaceState({}, '', url.pathname + url.search);
    if (onCompleteLocal) {
      setFinishing(false);
      onCompleteLocal();
    } else {
      window.location.href = url.pathname + url.search;
    }
  };

  return (
    <div className="relative flex h-screen w-screen flex-col overflow-hidden bg-white text-neutral-900 select-none">
      <header
        className="h-11 w-full shrink-0"
        style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      />

      <main
        className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-8 pb-4"
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      >
        <div className="my-auto w-full max-w-[460px]">
          {page === 0 ? (
            <ModelSetupForm
              modelReady={modelReady}
              modelLabel={modelLabel}
              onSaved={(name) => { setModelReady(true); setModelLabel(name); }}
            />
          ) : (
            <ImportForm />
          )}
        </div>
      </main>

      <footer
        className="flex h-14 w-full shrink-0 items-center justify-between border-t border-neutral-200/80 bg-white px-6"
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      >
        {/* 左侧进度小圆点 */}
        <div className="flex items-center gap-1.5 pl-1">
          <span className={cn('h-1.5 w-1.5 rounded-full', page === 0 ? 'bg-neutral-900' : 'bg-neutral-300')} />
          <span className={cn('h-1.5 w-1.5 rounded-full', page === 1 ? 'bg-neutral-900' : 'bg-neutral-300')} />
        </div>

        {/* 右侧紧凑操作区：上一步 / 跳过 / 主按钮紧挨在一起，位置固定不跳动 */}
        <div className="flex items-center gap-2">
          <div className="w-20 flex justify-end">
            {page > 0 ? (
              <button
                type="button"
                onClick={() => setPage(0)}
                disabled={finishing}
                className="inline-flex h-8 items-center gap-0.5 rounded-lg px-2 text-[13px] text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900 disabled:opacity-40"
              >
                <ChevronLeft size={14} />
                <span>上一步</span>
              </button>
            ) : null}
          </div>

          <button
            type="button"
            disabled={finishing}
            onClick={() => void handleFinish({ skip: true })}
            className="inline-flex h-8 w-16 items-center justify-center rounded-lg text-[13px] text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 disabled:opacity-40"
          >
            跳过
          </button>

          <div className="w-24 flex justify-end">
            {page === 0 ? (
              <button
                type="button"
                onClick={() => setPage(1)}
                className="inline-flex h-8 w-full items-center justify-center gap-0.5 rounded-lg bg-neutral-900 text-[13px] font-medium text-white transition-opacity hover:opacity-90"
              >
                <span>{modelReady ? '下一步' : '继续'}</span>
                <ChevronRight size={13} />
              </button>
            ) : (
              <button
                type="button"
                disabled={finishing}
                onClick={() => void handleFinish({ skip: false })}
                className="inline-flex h-8 w-full items-center justify-center gap-1 rounded-lg bg-neutral-900 text-[13px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-60"
              >
                {finishing && <Loader2 size={12} className="animate-spin" />}
                <span>{finishing ? '请稍候' : '开始使用'}</span>
              </button>
            )}
          </div>
        </div>
      </footer>
    </div>
  );
}

function ModelSetupForm({ modelReady, modelLabel, onSaved }: { modelReady: boolean; modelLabel: string; onSaved: (name: string) => void }) {
  const [presetId, setPresetId] = useState('deepseek');
  const [apiKey, setApiKey] = useState('');
  const [customUrl, setCustomUrl] = useState('');
  const [showUrl, setShowUrl] = useState(false);
  const [allProviders, setAllProviders] = useState(false);

  const [models, setModels] = useState<string[]>([]);
  const [chosenModel, setChosenModel] = useState('deepseek-chat');
  const [loadingModels, setLoadingModels] = useState(false);
  const [testing, setTesting] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const providerList = allProviders ? BUILT_IN_MODEL_PRESETS : BUILT_IN_MODEL_PRESETS.filter(p => PROVIDER_IDS.includes(p.id));
  const preset = BUILT_IN_MODEL_PRESETS.find(p => p.id === presetId) || BUILT_IN_MODEL_PRESETS[0]!;
  const isLocal = preset.category === 'local';
  const baseUrl = (customUrl.trim() || preset.baseUrl).replace(/\/+$/, '');
  const modelOptions = Array.from(new Set([chosenModel, ...models, ...preset.recommendedModels].filter(m => m && !/embed|rerank/i.test(m))));

  const selectProvider = (id: string) => {
    setPresetId(id);
    const p = BUILT_IN_MODEL_PRESETS.find(x => x.id === id)!;
    setChosenModel(p.preferredOrder[0] || p.recommendedModels[0] || '');
    setCustomUrl('');
    setModels([]);
    setStatus(null);
  };

  const loadModels = async () => {
    setLoadingModels(true);
    try {
      const res = await api.listProfileModels({
        profile: { providerId: 'openai-compatible', baseUrl, ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}), requestTimeoutMs: 20000 },
      }, { silent: true });
      const ids = res.models.map(m => m.id).filter(Boolean);
      const merged = Array.from(new Set([...ids, ...preset.recommendedModels]));
      setModels(merged);
      const firstChat = merged.find(m => !/embed|rerank/i.test(m));
      if (firstChat && (!chosenModel || !merged.includes(chosenModel))) setChosenModel(firstChat);
    } catch { /* fallback */ }
    setLoadingModels(false);
  };

  const testAndSave = async () => {
    if (testing) return;
    if (!chosenModel.trim()) { setStatus({ ok: false, text: '请填写模型名称' }); return; }
    if (!isLocal && !apiKey.trim()) { setStatus({ ok: false, text: '请输入 API Key' }); return; }

    setTesting(true);
    setStatus(null);
    try {
      const key = apiKey.trim() || undefined;
      let fetchedModels = models;
      try {
        const res = await api.listProfileModels({ profile: { providerId: 'openai-compatible', baseUrl, ...(key ? { apiKey: key } : {}), requestTimeoutMs: 20000 } }, { silent: true });
        const ids = res.models.map(m => m.id).filter(Boolean);
        if (ids.length) {
          fetchedModels = Array.from(new Set([...ids, ...preset.recommendedModels]));
          setModels(fetchedModels);
        }
      } catch { /* ignore */ }

      const chatTest = await api.testModelRoleEndpoint({
        profile: { providerId: 'openai-compatible', baseUrl, ...(key ? { apiKey: key } : {}), requestTimeoutMs: 45000 },
        role: 'chat',
        model: chosenModel.trim(),
      }, { silent: true });

      if (!chatTest.ok) {
        setStatus({ ok: false, text: '连接失败，请检查 API Key 和模型名称' });
        return;
      }

      let embModel = '';
      let rerModel = '';
      const pool = Array.from(new Set([...fetchedModels, ...preset.recommendedModels]));
      if (preset.capabilities.includes('embedding')) {
        const cand = pool.find(m => /embed|bge-m3|bge-/i.test(m) && !/rerank/i.test(m));
        if (cand) {
          try {
            const r = await api.testModelRoleEndpoint({ profile: { providerId: 'openai-compatible', baseUrl, ...(key ? { apiKey: key } : {}), requestTimeoutMs: 20000 }, role: 'embedding', model: cand, dimensions: 0 }, { silent: true });
            if (r.ok) embModel = cand;
          } catch { /* optional */ }
        }
      }
      if (preset.capabilities.includes('reranker')) {
        const cand = pool.find(m => /rerank/i.test(m));
        if (cand) {
          try {
            const r = await api.testModelRoleEndpoint({ profile: { providerId: 'openai-compatible', baseUrl, ...(key ? { apiKey: key } : {}), requestTimeoutMs: 20000 }, role: 'reranker', model: cand }, { silent: true });
            if (r.ok) rerModel = cand;
          } catch { /* optional */ }
        }
      }

      const current = await api.getModelConfiguration();
      const sameUrl = current.profiles.find(p => p.baseUrl.replace(/\/+$/, '') === baseUrl);
      const profileId = sameUrl?.id || `prof-${Date.now().toString(36)}`;
      const caps: ModelEndpointCapability[] = Array.from(new Set<ModelEndpointCapability>([...preset.capabilities, 'chat', 'model-list']));
      const savedProfile = {
        ...(sameUrl || {}),
        id: profileId,
        name: sameUrl?.name || preset.name.split('（')[0],
        providerId: 'openai-compatible',
        baseUrl,
        capabilities: caps,
        availableModels: pool.length ? pool : [chosenModel.trim()],
        requestTimeoutMs: 90000,
        ...(key ? { apiKey: key } : {}),
      };
      const nextProfilesRaw = current.profiles.some(p => p.id === profileId)
        ? current.profiles.map(p => (p.id === profileId ? { ...p, ...savedProfile } as ModelServiceProfile : p))
        : [...current.profiles, savedProfile as ModelServiceProfile];
      const nextProfiles = nextProfilesRaw.filter(p => Boolean(p.baseUrl && p.baseUrl.trim()));
      const validIds = new Set(nextProfiles.map(p => p.id));

      const bindingsMap: Partial<Record<ModelRole, ModelRoleBinding | null>> = { ...current.bindings };
      bindingsMap.chat = { profileId, model: chosenModel.trim() };
      if (embModel && !current.bindings.embedding?.model) bindingsMap.embedding = { profileId, model: embModel, dimensions: 0 };
      if (rerModel && !current.bindings.reranker?.model) bindingsMap.reranker = { profileId, model: rerModel };
      for (const k of Object.keys(bindingsMap) as ModelRole[]) {
        const b = bindingsMap[k];
        if (!b || !validIds.has(b.profileId) || !b.model?.trim()) delete bindingsMap[k];
      }

      await api.saveModelConfiguration({ profiles: nextProfiles, bindings: bindingsMap, ...(current.runtime ? { runtime: current.runtime } : {}) });
      const existing: CustomChatModelEntry[] = current.customChatModels || [];
      const uniqueId = existing.some(e => e.id === 'default-chat')
        ? `onb-${Date.now()}`
        : 'default-chat';
      const nextEntries = existing.some(e => e.profileId === profileId && e.model === chosenModel.trim())
        ? existing
        : [{ id: uniqueId, model: chosenModel.trim(), profileId }, ...existing];
      await api.saveCustomChatModels(nextEntries, { silent: true });

      const vectorHint = embModel
        ? `；已配向量 ${embModel}`
        : (current.bindings.embedding?.model ? '' : '（未配置向量模型，知识库将用关键词检索）');
      setStatus({ ok: true, text: `已连接（${chatTest.durationMs} ms）${vectorHint}` });
      onSaved(chosenModel.trim());
    } catch (err) {
      setStatus({ ok: false, text: err instanceof Error ? err.message : '连接失败，请检查网络或密钥' });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div>
      <div className="flex items-center gap-2.5">
        <img src="/knowria-app-icon.svg" alt="" className="h-6 w-6 rounded-md" />
        <h1 className="text-[20px] font-semibold tracking-[-0.01em] text-neutral-900">接入模型服务</h1>
      </div>
      <p className="mt-2 text-[13.5px] leading-6 text-neutral-500">
        填入你自己的模型 API Key。密钥只加密保存在本机，对话直接在你的模型服务商与 Knowria 之间进行。
      </p>

      <div className="mt-6">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[13px] font-medium text-neutral-800">服务商</span>
          <button type="button" onClick={() => setAllProviders(v => !v)} className="text-[12px] text-neutral-500 hover:text-neutral-900">
            {allProviders ? '收起列表' : '更多服务商'}
          </button>
        </div>
        <div className={cn('grid grid-cols-3 gap-2', allProviders && 'max-h-36 overflow-y-auto pr-1')}>
          {providerList.map(p => {
            const active = p.id === presetId;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => selectProvider(p.id)}
                className={cn(
                  'flex h-9 items-center gap-2 rounded-lg border px-2.5 text-left text-[13px] transition-colors',
                  active
                    ? 'border-neutral-900 bg-neutral-50 font-medium text-neutral-900'
                    : 'border-neutral-200 bg-white text-neutral-700 hover:border-neutral-300 hover:bg-neutral-50',
                )}
              >
                <PresetBrandIcon preset={p} size={18} />
                <span className="truncate">{p.name.split('（')[0].split(' /')[0]}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-4">
        <div className="mb-2 flex items-center justify-between">
          <label htmlFor="onb-key" className="text-[13px] font-medium text-neutral-800">{isLocal ? 'API Key（本地服务可留空）' : 'API Key'}</label>
          {preset.keyUrl && (
            <button type="button" onClick={() => openExternalUrl(preset.keyUrl)} className="inline-flex items-center gap-1 text-[12px] text-neutral-500 hover:text-neutral-900">
              <span>{isLocal ? '本地运行说明' : '获取 API Key'}</span>
              <ExternalLink size={11} />
            </button>
          )}
        </div>
        <input
          id="onb-key"
          type="password"
          value={apiKey}
          onChange={e => setApiKey(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !testing) void testAndSave(); }}
          placeholder={isLocal ? '本地免密可留空' : (preset.keyPlaceholder || '粘贴 API Key')}
          autoComplete="off"
          className="h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-[13.5px] text-neutral-900 outline-none transition-colors placeholder:text-neutral-400 focus:border-neutral-900"
        />
        {preset.hint && <p className="mt-1.5 text-[12px] leading-5 text-neutral-500">{preset.hint}</p>}
      </div>

      <div className="mt-4">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[13px] font-medium text-neutral-800">对话模型</span>
          <button type="button" onClick={() => void loadModels()} disabled={loadingModels} className="text-[12px] text-neutral-500 hover:text-neutral-900 disabled:opacity-40">
            {loadingModels ? '正在获取…' : '刷新模型列表'}
          </button>
        </div>
        <ModelSelect
          ariaLabel="对话模型"
          value={chosenModel}
          onChange={v => { setChosenModel(v); setStatus(null); }}
          options={modelOptions.map(m => ({ value: m, label: m }))}
          placeholder="输入或选择模型名称"
          filterable
          creatable
        />
      </div>

      <div className="mt-2.5">
        <button type="button" onClick={() => setShowUrl(v => !v)} className="text-[12px] text-neutral-400 hover:text-neutral-700">
          {showUrl ? '收起高级选项' : '自定义 Base URL'}
        </button>
        {showUrl && (
          <input
            type="text"
            value={customUrl}
            onChange={e => setCustomUrl(e.target.value)}
            placeholder={preset.baseUrl}
            className="mt-2 h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 font-mono text-[12px] text-neutral-800 outline-none focus:border-neutral-900"
          />
        )}
      </div>

      <div className="mt-6 flex items-center gap-3">
        <button
          type="button"
          disabled={testing}
          onClick={() => void testAndSave()}
          className="inline-flex h-9 items-center gap-2 rounded-lg bg-neutral-900 px-4 text-[13px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-60"
        >
          {testing && <Loader2 size={13} className="animate-spin" />}
          <span>{testing ? '正在连接…' : (modelReady ? '重新测试并保存' : '测试连接')}</span>
        </button>
        {status && !testing && (
          <span className={cn('min-w-0 flex-1 text-[12.5px] leading-5', status.ok ? 'text-neutral-700' : 'text-red-600')}>{status.text}</span>
        )}
      </div>

      {modelReady && (
        <p className="mt-3 flex items-center gap-1 text-[12px] text-neutral-500">
          <Check size={12} />
          <span>已设为默认模型：{modelLabel}</span>
        </p>
      )}
    </div>
  );
}

function ImportForm() {
  const [kbs, setKbs] = useState<KnowledgeBase[]>([]);
  const [kbId, setKbId] = useState('');
  const [items, setItems] = useState<Array<{ name: string; status: 'ing' | 'ok' | 'err' }>>([]);
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    api.listKnowledgeBases().then(list => {
      setKbs(list);
      if (list[0]) setKbId(list[0].id);
    }).catch(() => {});
  }, []);

  const upload = async (files: FileList | null) => {
    if (!files || !files.length || !kbId) return;
    for (const f of Array.from(files).slice(0, 20)) {
      setItems(prev => [...prev, { name: f.name, status: 'ing' }]);
      try {
        await api.uploadDocument(kbId, f);
        setItems(prev => {
          const idx = prev.findIndex(x => x.name === f.name && x.status === 'ing');
          return idx >= 0 ? prev.map((x, i) => (i === idx ? { ...x, status: 'ok' } : x)) : prev;
        });
      } catch {
        setItems(prev => {
          const idx = prev.findIndex(x => x.name === f.name && x.status === 'ing');
          return idx >= 0 ? prev.map((x, i) => (i === idx ? { ...x, status: 'err' } : x)) : prev;
        });
      }
    }
  };

  return (
    <div>
      <h2 className="text-[20px] font-semibold tracking-[-0.01em] text-neutral-900">添加资料到知识库</h2>
      <p className="mt-2 text-[13.5px] leading-6 text-neutral-500">
        导入 PDF、Word、Excel、PPT 或 Markdown 后，可以直接针对这些内容提问并查看出处。这一步可以稍后再做。
      </p>

      <div className="mt-6">
        <span className="mb-2 block text-[13px] font-medium text-neutral-800">放入知识库</span>
        {kbs.length > 0 ? (
          <ModelSelect ariaLabel="目标知识库" value={kbId} onChange={setKbId} options={kbs.map(k => ({ value: k.id, label: k.name }))} />
        ) : (
          <p className="text-[12.5px] text-neutral-400">正在读取知识库列表…</p>
        )}
      </div>

      <div
        onDragOver={e => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={e => { e.preventDefault(); setDragOver(false); void upload(e.dataTransfer.files); }}
        onClick={() => kbId && inputRef.current?.click()}
        className={cn(
          'mt-4 flex h-20 w-full cursor-pointer items-center justify-center rounded-lg border text-[13px] transition-colors',
          dragOver ? 'border-neutral-900 bg-neutral-50' : 'border-neutral-200 bg-white hover:border-neutral-400',
        )}
      >
        <span className="text-neutral-600">点击选择文件，或将文件拖到这里</span>
      </div>

      <input
        ref={inputRef}
        type="file"
        multiple
        accept=".pdf,.docx,.xlsx,.pptx,.txt,.md,.markdown,.csv,.json,.png,.jpg,.jpeg"
        className="hidden"
        onChange={e => {
          void upload(e.target.files);
          e.target.value = '';
        }}
      />

      {items.length > 0 && (
        <ul className="mt-3 max-h-32 divide-y divide-neutral-100 overflow-y-auto rounded-lg border border-neutral-200 bg-white">
          {items.slice(-8).map((it, idx) => (
            <li key={idx} className="flex items-center justify-between px-3 py-2 text-[12.5px]">
              <span className="min-w-0 flex-1 truncate text-neutral-700">{it.name}</span>
              <span className={cn('ml-3 shrink-0 text-[12px]', it.status === 'ok' ? 'text-neutral-500' : it.status === 'err' ? 'text-red-600' : 'text-neutral-400')}>
                {it.status === 'ok' ? '已提交解析' : it.status === 'err' ? '导入失败' : '上传中…'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
