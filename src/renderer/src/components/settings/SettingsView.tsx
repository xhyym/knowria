import { Check, Cpu, Download, HardDrive, Image, Loader2, Pencil, Plus, RefreshCw, SearchCode, Trash2, Volume2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button, Select, Switch } from 'tdesign-react';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import type { GlobalModelSettings, RemoteModelInfo, StorageProviderConfig, UpdateGlobalModelSettings } from '../../types/workspace';
import { AdminModuleIcon, type AdminIconKind } from '../icons/AdminIcons';
import { ModelProviderIcon, StorageProviderIcon } from '../icons/BrandIcons';
import { DesktopUpdatePanel } from './DesktopUpdatePanel';

type SettingsTab = 'chat' | 'retrieval' | 'media' | 'storage' | 'desktop';

interface SettingsViewProps {
  settings: GlobalModelSettings;
  availableModels: RemoteModelInfo[];
  canManageInstance: boolean;
  scope?: 'all' | 'models' | 'storage';
  onSave: (next: UpdateGlobalModelSettings) => Promise<void>;
  onModelsLoaded: (models: RemoteModelInfo[]) => void;
}

type S3StoragePresetId = 'custom' | 'aws' | 'cloudflare-r2' | 'minio' | 'tencent-cos' | 'aliyun-oss' | 'volcengine-tos';
type ChatEndpointPresetId = 'custom' | 'openai' | 'deepseek' | 'dashscope' | 'siliconflow' | 'openrouter' | 'ollama' | 'lm-studio';

interface ChatEndpointPreset {
  id: Exclude<ChatEndpointPresetId, 'custom'>;
  name: string;
  baseUrl: string;
  marker: string;
}

const CHAT_ENDPOINT_PRESETS: ChatEndpointPreset[] = [
  { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', marker: 'api.openai.com' },
  { id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com', marker: 'api.deepseek.com' },
  { id: 'dashscope', name: '阿里云百炼', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', marker: 'dashscope.aliyuncs.com' },
  { id: 'siliconflow', name: '硅基流动', baseUrl: 'https://api.siliconflow.cn/v1', marker: 'api.siliconflow.cn' },
  { id: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', marker: 'openrouter.ai' },
  { id: 'ollama', name: 'Ollama 本机服务', baseUrl: 'http://localhost:11434/v1', marker: 'localhost:11434' },
  { id: 'lm-studio', name: 'LM Studio 本机服务', baseUrl: 'http://127.0.0.1:1234/v1', marker: '127.0.0.1:1234' },
];

function findChatEndpointPreset(baseUrl: string): ChatEndpointPresetId {
  const normalizedUrl = baseUrl.trim().toLowerCase();
  return CHAT_ENDPOINT_PRESETS.find(preset => normalizedUrl.includes(preset.marker))?.id ?? 'custom';
}

interface S3StoragePreset {
  id: Exclude<S3StoragePresetId, 'custom'>;
  name: string;
  endpoint: string;
  endpointPlaceholder: string;
  region: string;
  forcePathStyle: boolean;
  guidance: string;
}

const S3_STORAGE_PRESETS: S3StoragePreset[] = [
  {
    id: 'aws',
    name: 'AWS S3',
    endpoint: 'https://s3.us-east-1.amazonaws.com',
    endpointPlaceholder: 'https://s3.<region>.amazonaws.com',
    region: 'us-east-1',
    forcePathStyle: false,
    guidance: 'Endpoint 和地域需与 Bucket 所在区域一致。',
  },
  {
    id: 'cloudflare-r2',
    name: 'Cloudflare R2',
    endpoint: '',
    endpointPlaceholder: 'https://<account-id>.r2.cloudflarestorage.com',
    region: 'auto',
    forcePathStyle: true,
    guidance: '将 account-id 替换为 Cloudflare 账户 ID，使用 R2 API Token。',
  },
  {
    id: 'minio',
    name: 'MinIO',
    endpoint: 'http://127.0.0.1:9000',
    endpointPlaceholder: 'http://127.0.0.1:9000',
    region: 'us-east-1',
    forcePathStyle: true,
    guidance: 'Endpoint 必须能从 Knowria 服务端访问。',
  },
  {
    id: 'tencent-cos',
    name: '腾讯云 COS',
    endpoint: 'https://cos.ap-guangzhou.myqcloud.com',
    endpointPlaceholder: 'https://cos.<region>.myqcloud.com',
    region: 'ap-guangzhou',
    forcePathStyle: true,
    guidance: 'Bucket 名通常包含 APPID，地域需要与 Bucket 一致。',
  },
  {
    id: 'aliyun-oss',
    name: '阿里云 OSS',
    endpoint: 'https://oss-cn-hangzhou.aliyuncs.com',
    endpointPlaceholder: 'https://oss-<region>.aliyuncs.com',
    region: 'oss-cn-hangzhou',
    forcePathStyle: true,
    guidance: '使用 RAM 用户访问密钥，Endpoint 和地域需与 Bucket 一致。',
  },
  {
    id: 'volcengine-tos',
    name: '火山引擎 TOS',
    endpoint: 'https://tos-s3-cn-beijing.volces.com',
    endpointPlaceholder: 'https://tos-s3-<region>.volces.com',
    region: 'cn-beijing',
    forcePathStyle: true,
    guidance: '请使用 TOS 的 S3 兼容 Endpoint 和具有读写权限的密钥。',
  },
];

const S3_STORAGE_PRESET_ENDPOINT_MARKERS: Array<{ id: Exclude<S3StoragePresetId, 'custom'>; marker: string }> = [
  { id: 'aws', marker: '.amazonaws.com' },
  { id: 'cloudflare-r2', marker: '.r2.cloudflarestorage.com' },
  { id: 'minio', marker: ':9000' },
  { id: 'tencent-cos', marker: '.myqcloud.com' },
  { id: 'aliyun-oss', marker: '.aliyuncs.com' },
  { id: 'volcengine-tos', marker: '.volces.com' },
];

function findStoragePreset(config: StorageProviderConfig): S3StoragePresetId {
  if (config.kind !== 's3-compatible') return 'custom';
  const normalizedEndpoint = config.endpoint?.toLowerCase();
  // Endpoint 用于推断表单预设，实际连接能力仍由服务端健康检查确认。
  return S3_STORAGE_PRESET_ENDPOINT_MARKERS.find(item => normalizedEndpoint?.includes(item.marker))?.id ?? 'custom';
}

export function SettingsView({
  settings,
  availableModels,
  canManageInstance,
  scope = 'all',
  onSave,
  onModelsLoaded,
}: SettingsViewProps) {
  const [form, setForm] = useState<GlobalModelSettings>(settings);
  const [imageUnderstandingEnabled, setImageUnderstandingEnabled] = useState(Boolean(settings.imageUnderstanding));
  const [audioTranscriptionEnabled, setAudioTranscriptionEnabled] = useState(Boolean(settings.audioTranscription));
  const [audioSpeechEnabled, setAudioSpeechEnabled] = useState(Boolean(settings.audioSpeech));
  const [isSaving, setIsSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [isFetchingModels, setIsFetchingModels] = useState(false);
  const [fetchFeedback, setFetchFeedback] = useState<string | null>(null);
  const [endpointTestFeedback, setEndpointTestFeedback] = useState<Partial<Record<'embedding' | 'reranker', string>>>({});
  const [testingEndpoint, setTestingEndpoint] = useState<'embedding' | 'reranker' | null>(null);
  const [storageProviders, setStorageProviders] = useState<StorageProviderConfig[]>([]);
  const [storageDraft, setStorageDraft] = useState<StorageProviderConfig | null>(null);
  const [storagePresetId, setStoragePresetId] = useState<S3StoragePresetId>('custom');
  const [storageFeedback, setStorageFeedback] = useState<string | null>(null);
  const [storageBusy, setStorageBusy] = useState(false);
  const [migrationSourceId, setMigrationSourceId] = useState('');
  const [migrationTargetId, setMigrationTargetId] = useState('');

  useEffect(() => {
    setForm(settings);
    setImageUnderstandingEnabled(Boolean(settings.imageUnderstanding));
    setAudioTranscriptionEnabled(Boolean(settings.audioTranscription));
    setAudioSpeechEnabled(Boolean(settings.audioSpeech));
  }, [settings]);

  useEffect(() => {
    void api.listStorageProviders().then(setStorageProviders).catch((error: unknown) => {
      setStorageFeedback(error instanceof Error ? error.message : '读取存储配置失败');
    });
  }, []);

  const startStorageDraft = (kind: StorageProviderConfig['kind']) => {
    setStorageFeedback(null);
    setStoragePresetId('custom');
    setStorageDraft({
      id: '',
      name: kind === 'local' ? '本机文件夹' : 'S3 兼容存储',
      kind,
      enabled: true,
      isDefault: false,
      ...(kind === 'local' ? { rootPath: 'data/files' } : { endpoint: '', region: 'us-east-1', bucket: '', accessKeyId: '', secretAccessKey: '', forcePathStyle: true }),
    });
  };

  /** 切换服务预设时只填入建议值，Endpoint、Bucket 和地域始终允许手动调整。 */
  const applyStoragePreset = (presetId: S3StoragePresetId) => {
    setStoragePresetId(presetId);
    if (!storageDraft || storageDraft.kind !== 's3-compatible' || presetId === 'custom') return;
    const preset = S3_STORAGE_PRESETS.find(item => item.id === presetId);
    if (!preset) return;
    setStorageDraft({
      ...storageDraft,
      name: storageDraft.id ? storageDraft.name : preset.name,
      endpoint: preset.endpoint,
      region: preset.region,
      forcePathStyle: preset.forcePathStyle,
    });
  };

  const storagePreset = S3_STORAGE_PRESETS.find(item => item.id === storagePresetId);
  const chatEndpointPresetId = findChatEndpointPreset(form.chat.baseUrl);

  /** 常见端点模板只预填服务地址，模型名与密钥由用户按服务配置。 */
  const applyChatEndpointPreset = (presetId: ChatEndpointPresetId) => {
    const preset = CHAT_ENDPOINT_PRESETS.find(item => item.id === presetId);
    if (!preset) return;
    setForm({ ...form, chat: { ...form.chat, baseUrl: preset.baseUrl } });
  };

  const saveStorageDraft = async () => {
    if (!storageDraft) return;
    setStorageBusy(true);
    setStorageFeedback(null);
    try {
      const saved = storageDraft.id
        ? await api.updateStorageProvider(storageDraft.id, storageDraft)
        : await api.createStorageProvider(storageDraft);
      setStorageProviders((current) => {
        const exists = current.some((provider) => provider.id === saved.id);
        return exists ? current.map((provider) => provider.id === saved.id ? saved : provider) : [...current, saved];
      });
      setStorageDraft(null);
      setStorageFeedback('存储配置已保存');
    } catch (error) {
      setStorageFeedback(error instanceof Error ? error.message : '保存存储配置失败');
    } finally {
      setStorageBusy(false);
    }
  };

  const checkStorageProvider = async (providerId: string) => {
    setStorageBusy(true);
    try {
      const health = await api.checkStorageProvider(providerId);
      setStorageFeedback(health.message);
    } catch (error) {
      setStorageFeedback(error instanceof Error ? error.message : '检查存储连接失败');
    } finally {
      setStorageBusy(false);
    }
  };

  const makeStorageDefault = async (providerId: string) => {
    setStorageBusy(true);
    try {
      await api.setDefaultStorageProvider(providerId);
      setStorageProviders(await api.listStorageProviders());
      setStorageFeedback('默认存储已切换，新文件将写入此存储');
    } catch (error) {
      setStorageFeedback(error instanceof Error ? error.message : '切换默认存储失败');
    } finally {
      setStorageBusy(false);
    }
  };

  const removeStorageProvider = async (providerId: string) => {
    setStorageBusy(true);
    try {
      await api.deleteStorageProvider(providerId);
      setStorageProviders(await api.listStorageProviders());
      setStorageFeedback('存储配置已移除');
    } catch (error) {
      setStorageFeedback(error instanceof Error ? error.message : '移除存储配置失败');
    } finally {
      setStorageBusy(false);
    }
  };

  const startStorageMigration = async () => {
    if (!migrationSourceId || !migrationTargetId || migrationSourceId === migrationTargetId) return;
    setStorageBusy(true);
    setStorageFeedback(null);
    try {
      const result = await api.createStorageMigration({ sourceProviderId: migrationSourceId, targetProviderId: migrationTargetId });
      setStorageFeedback(result.task ? `已创建存储迁移任务，将迁移 ${result.objectCount} 个文件` : '源存储没有需要迁移的文件');
      setMigrationSourceId('');
      setMigrationTargetId('');
    } catch (error) {
      setStorageFeedback(error instanceof Error ? error.message : '创建存储迁移任务失败');
    } finally {
      setStorageBusy(false);
    }
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      await onSave({
        ...form,
        imageUnderstanding: imageUnderstandingEnabled ? form.imageUnderstanding : null,
        audioTranscription: audioTranscriptionEnabled ? form.audioTranscription : null,
        audioSpeech: audioSpeechEnabled ? form.audioSpeech : null,
      });
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 1800);
    } catch (error) {
      setFetchFeedback(error instanceof Error ? error.message : '保存失败');
    } finally {
      setIsSaving(false);
    }
  };

  const handleFetchModels = async () => {
    setIsFetchingModels(true);
    setFetchFeedback(null);
    try {
      const res = await api.listModels({
        baseUrl: form.chat.baseUrl,
        apiKey: form.chat.apiKey,
      });
      onModelsLoaded(res.models);
      setFetchFeedback(`已拉取 ${res.models.length} 个可用模型`);
    } catch (error) {
      setFetchFeedback(
        error instanceof Error ? error.message : '拉取模型列表失败',
      );
    } finally {
      setIsFetchingModels(false);
    }
  };

  const handleTestEndpoint = async (capability: 'embedding' | 'reranker') => {
    setTestingEndpoint(capability);
    setEndpointTestFeedback(current => ({ ...current, [capability]: undefined }));
    try {
      const config = capability === 'embedding' ? form.embedding : form.reranker;
      const result = await api.testGlobalModelEndpoint(capability, config);
      if (result.capability === 'embedding') {
        setEndpointTestFeedback(current => ({ ...current, embedding: `Embedding 连接成功，返回 ${result.dimensions} 维向量，耗时 ${result.durationMs} ms` }));
      } else {
        setEndpointTestFeedback(current => ({ ...current, reranker: `Reranker 连接成功，返回 ${result.returnedCandidates} 个排序结果，耗时 ${result.durationMs} ms` }));
      }
    } catch (error) {
      setEndpointTestFeedback(current => ({ ...current, [capability]: error instanceof Error ? error.message : '模型服务连接检查失败' }));
    } finally {
      setTestingEndpoint(null);
    }
  };

  const [activeSettingsTab, setActiveSettingsTab] = useState<SettingsTab>(
    scope === 'storage' ? 'storage' : 'chat',
  );
  useEffect(() => {
    if (scope === 'storage') {
      setActiveSettingsTab('storage');
    } else if (scope === 'models' && (activeSettingsTab === 'storage' || activeSettingsTab === 'desktop')) {
      setActiveSettingsTab('chat');
    }
  }, [scope, activeSettingsTab]);

  const isDesktopApp = Boolean(window.knowriaDesktop);
  const allTabs: Array<{ id: SettingsTab; label: string; description: string; icon: typeof Cpu; iconKind: AdminIconKind }> = [
    { id: 'chat', label: '对话模型', description: 'Chat 主模型与预设', icon: Cpu, iconKind: 'chat-model' },
    { id: 'retrieval', label: '向量与重排', description: 'Embedding 与 Reranker', icon: SearchCode, iconKind: 'embedding-model' },
    { id: 'media', label: '多模态与语音', description: 'OCR、转写与朗读', icon: Image, iconKind: 'appearance' },
    { id: 'storage', label: '文件存储', description: '本地目录与 S3 迁移', icon: HardDrive, iconKind: 'storage' },
    ...(isDesktopApp ? [{ id: 'desktop' as const, label: '桌面更新', description: '检查与安装新版本', icon: Download, iconKind: 'sync' as const }] : []),
  ];
  const settingsTabs =
    scope === 'models'
      ? allTabs.filter((tab) => tab.id === 'chat' || tab.id === 'retrieval' || tab.id === 'media')
      : scope === 'storage'
        ? allTabs.filter((tab) => tab.id === 'storage')
        : allTabs;

  return (
    <div className={cn('flex min-h-0 flex-1 flex-col overflow-hidden', scope === 'all' && 'lg:flex-row')}>
      {/* 仅在独立模式显示二级侧边栏；在管理后台内改为轻量顶部分段标签，避免双侧边栏 */}
      {scope === 'all' && (
        <aside className="shrink-0 border-b border-line bg-sidebar/35 px-4 py-3 lg:w-[228px] lg:border-r lg:border-b-0 lg:px-3.5 lg:py-6">
          <div className="mb-3 hidden px-2.5 lg:block">
            <h1 className="text-heading-sm font-semibold tracking-[-0.02em] text-ink">
              偏好与模型设置
            </h1>
            <p className="mt-1 text-label leading-5 text-muted">
              API 密钥仅保存于系统凭据库
            </p>
          </div>
          <nav aria-label="设置分组" className="flex gap-1 overflow-x-auto lg:flex-col">
            {settingsTabs.map(({ id, label, description, icon: Icon }) => {
              const isActive = activeSettingsTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveSettingsTab(id)}
                  className={cn(
                    'flex shrink-0 items-center gap-2.5 rounded-xl px-3 py-2 text-left transition-colors lg:w-full',
                    isActive
                      ? 'bg-active font-medium text-ink'
                      : 'text-secondary hover:bg-hover hover:text-ink',
                  )}
                >
                  <Icon
                    size={15}
                    strokeWidth={1.75}
                    className={cn('shrink-0', isActive ? 'text-ink' : 'text-muted')}
                  />
                  <div className="min-w-0">
                    <div className="text-body-sm leading-tight">{label}</div>
                    <div className="mt-0.5 hidden truncate text-caption font-normal text-muted lg:block">
                      {description}
                    </div>
                  </div>
                </button>
              );
            })}
          </nav>
        </aside>
      )}

      {/* 右侧聚焦配置区 */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <div className="w-full max-w-[920px] space-y-5">
          {scope === 'models' && (
            <div className="flex flex-wrap items-center gap-1.5 border-b border-line pb-3">
              {settingsTabs.map(({ id, label, icon: Icon }) => {
                const isActive = activeSettingsTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setActiveSettingsTab(id)}
                    className={cn(
                      'inline-flex h-8.5 items-center gap-1.5 rounded-lg px-3 text-body-sm transition-colors',
                      isActive
                        ? 'bg-active font-medium text-ink'
                        : 'text-secondary hover:bg-hover hover:text-ink',
                    )}
                  >
                    <Icon
                      size={14.5}
                      strokeWidth={1.75}
                      className={cn('shrink-0', isActive ? 'text-ink' : 'text-muted')}
                    />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-5">
            <div className="flex items-center gap-3">
              <AdminModuleIcon
                kind={settingsTabs.find((t) => t.id === activeSettingsTab)?.iconKind ?? 'models'}
                size={40}
              />
              <div>
                <h2 className="text-heading font-semibold text-ink">
                  {settingsTabs.find((t) => t.id === activeSettingsTab)?.label ?? '模型与全局设置'}
                </h2>
                <p className="mt-0.5 text-body-sm text-muted">
                  {activeSettingsTab === 'storage'
                    ? '新文件写入默认存储，已有文件继续从原存储读取；支持本地目录与 S3 兼容对象存储迁移。'
                    : '全局配置持久化至数据库；各知识库可在「索引配置」中单独覆盖 Embedding 维度与 Reranker。'}
                </p>
              </div>
            </div>

            {activeSettingsTab !== 'storage' && activeSettingsTab !== 'desktop' && (
              <button
                type="button"
                disabled={isSaving}
                onClick={() => void handleSave()}
                className="flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-accent px-4 text-body-sm font-medium text-accent-fg shadow-md transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {isSaving ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : savedNotice ? (
                  <>
                    <Check size={14} />
                    <span>已保存</span>
                  </>
                ) : (
                  <span>保存配置</span>
                )}
              </button>
            )}
          </div>

          {activeSettingsTab === 'desktop' && <DesktopUpdatePanel />}

          {/* 对话模型 */}
          {activeSettingsTab === 'chat' && <section className="space-y-3.5 rounded-2xl border border-line bg-surface p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-body font-medium text-ink">默认对话模型（Chat）</h2>
              <p className="mt-0.5 text-label text-muted">
                兼容 OpenAI `/v1/models` 与 `/v1/chat/completions` 流式协议
              </p>
            </div>
            <button
              type="button"
              disabled={isFetchingModels}
              onClick={() => void handleFetchModels()}
              className="flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-canvas px-2.5 text-label text-ink transition-colors hover:bg-hover disabled:opacity-50"
            >
              <RefreshCw
                size={13}
                className={isFetchingModels ? 'animate-spin' : undefined}
              />
              <span>拉取模型列表</span>
            </button>
          </div>

          {fetchFeedback && (
            <div className="rounded-lg bg-subtle px-3 py-2 text-label text-secondary">
              {fetchFeedback}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1.5">
              <span className="flex items-center gap-1.5 text-body-sm font-medium text-secondary">
                <ModelProviderIcon provider={chatEndpointPresetId} size={18} />
                <span>服务预设</span>
              </span>
              <Select
                value={chatEndpointPresetId}
                onChange={(value) => applyChatEndpointPreset(String(value) as ChatEndpointPresetId)}
                options={[
                  { label: '自定义 OpenAI 兼容服务', value: 'custom' },
                  ...CHAT_ENDPOINT_PRESETS.map((preset) => ({
                    label: preset.name,
                    value: preset.id,
                  })),
                ]}
              />
              <span className="block text-label text-muted">模板只填写服务地址。模型名和密钥请以服务商配置为准。</span>
            </label>
            <label className="space-y-1.5">
              <span className="block text-label text-secondary">Base URL</span>
              <input
                type="text"
                value={form.chat.baseUrl}
                onChange={(event) =>
                  setForm({
                    ...form,
                    chat: { ...form.chat, baseUrl: event.target.value },
                  })
                }
                placeholder="https://api.openai.com/v1"
                className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none focus:border-ink/50"
              />
            </label>

            <label className="space-y-1.5">
              <span className="block text-body-sm font-medium text-secondary">默认模型</span>
              {availableModels.length > 0 ? (
                <Select
                  filterable
                  creatable
                  value={form.chat.model}
                  onChange={(value) =>
                    setForm({
                      ...form,
                      chat: { ...form.chat, model: String(value ?? '') },
                    })
                  }
                  options={[
                    ...(!availableModels.some((m) => m.id === form.chat.model) && form.chat.model
                      ? [{ label: form.chat.model, value: form.chat.model }]
                      : []),
                    ...availableModels.map((model) => ({
                      label: model.id,
                      value: model.id,
                    })),
                  ]}
                />
              ) : (
                <input
                  type="text"
                  value={form.chat.model}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      chat: { ...form.chat, model: event.target.value },
                    })
                  }
                  placeholder="deepseek-v4.1-flash"
                  className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none focus:border-ink/50"
                />
              )}
            </label>

            <label className="space-y-1.5 sm:col-span-2">
              <span className="block text-label text-secondary">API Key</span>
              <input
                type="password"
                value={form.chat.apiKey}
                onChange={(event) =>
                  setForm({
                    ...form,
                    chat: { ...form.chat, apiKey: event.target.value },
                  })
                }
                placeholder={form.chat.apiKeyConfigured ? '留空则保留已保存密钥' : 'Bearer Token'}
                className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none focus:border-ink/50"
              />
              <span className="block text-caption text-muted">{form.chat.apiKeyConfigured ? '密钥已保存在本机，留空会继续使用' : '密钥仅保存在本机，不会回传到界面'}</span>
            </label>
          </div>
        </section>}

        {activeSettingsTab === 'media' && <>
        <section className="space-y-3.5 rounded-2xl border border-line bg-surface p-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-body font-medium text-ink">图片内容理解</h2>
              <p className="mt-0.5 text-label leading-5 text-muted">
                启用后，PNG、JPEG、WebP 原图及扫描 PDF 页面会发送到此服务，提取文字和可检索描述后再建立索引。
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2 text-body-sm text-secondary">
              <Switch
                value={imageUnderstandingEnabled}
                onChange={(checked) => {
                  const enabled = Boolean(checked);
                  setImageUnderstandingEnabled(enabled);
                  if (enabled && !form.imageUnderstanding) {
                    setForm({
                      ...form,
                      imageUnderstanding: { providerId: 'openai-compatible', baseUrl: form.chat.baseUrl, apiKey: '', model: '' },
                    });
                  }
                }}
              />
              <span>{imageUnderstandingEnabled ? '已启用' : '未启用'}</span>
            </div>
          </div>
          {imageUnderstandingEnabled && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1.5">
                <span className="block text-label text-secondary">兼容 OpenAI 的 Base URL</span>
                <input
                  value={form.imageUnderstanding?.baseUrl ?? ''}
                  onChange={(event) => setForm({ ...form, imageUnderstanding: { providerId: form.imageUnderstanding?.providerId ?? 'openai-compatible', baseUrl: event.target.value, apiKey: form.imageUnderstanding?.apiKey ?? '', model: form.imageUnderstanding?.model ?? '' } })}
                  placeholder="https://api.example.com/v1"
                  className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none focus:border-ink/50"
                />
              </label>
              <label className="space-y-1.5">
                <span className="block text-label text-secondary">视觉模型</span>
                <input
                  value={form.imageUnderstanding?.model ?? ''}
                  onChange={(event) => setForm({ ...form, imageUnderstanding: { providerId: form.imageUnderstanding?.providerId ?? 'openai-compatible', baseUrl: form.imageUnderstanding?.baseUrl ?? '', apiKey: form.imageUnderstanding?.apiKey ?? '', model: event.target.value } })}
                  placeholder="支持图片输入的模型名称"
                  className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none focus:border-ink/50"
                />
              </label>
              <label className="space-y-1.5 sm:col-span-2">
                <span className="block text-label text-secondary">API Key（可选）</span>
                <input
                  type="password"
                  value={form.imageUnderstanding?.apiKey ?? ''}
                  onChange={(event) => setForm({ ...form, imageUnderstanding: { providerId: form.imageUnderstanding?.providerId ?? 'openai-compatible', baseUrl: form.imageUnderstanding?.baseUrl ?? '', apiKey: event.target.value, model: form.imageUnderstanding?.model ?? '' } })}
                  placeholder={form.imageUnderstanding?.apiKeyConfigured ? '留空则保留已保存密钥' : '免鉴权服务可留空'}
                  className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none focus:border-ink/50"
                />
                <span className="block text-caption text-muted">密钥保存在系统凭据库；上传图片只会在启用此能力后发送到该服务。</span>
              </label>
            </div>
          )}
        </section>

        <section className="space-y-3.5 rounded-xl border border-line bg-surface p-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-body font-medium text-ink">音频转写</h2>
              <p className="mt-0.5 text-label leading-5 text-muted">
                音频文件入库后，原件保存在当前文件存储中，转写文本用于检索。聊天录音会发送到此服务并插入识别文字，录音本身不会保存。
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2 text-body-sm text-secondary">
              <Switch
                value={audioTranscriptionEnabled}
                onChange={(checked) => {
                  const enabled = Boolean(checked);
                  setAudioTranscriptionEnabled(enabled);
                  if (enabled && !form.audioTranscription) {
                    setForm({
                      ...form,
                      audioTranscription: { providerId: 'openai-compatible', baseUrl: form.chat.baseUrl, apiKey: '', model: '', requestTimeoutMs: 180_000 },
                    });
                  }
                }}
              />
              <span>{audioTranscriptionEnabled ? '已启用' : '未启用'}</span>
            </div>
          </div>
          {audioTranscriptionEnabled && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1.5">
                <span className="block text-label text-secondary">兼容 OpenAI 的 Base URL</span>
                <input
                  value={form.audioTranscription?.baseUrl ?? ''}
                  onChange={(event) => setForm({ ...form, audioTranscription: { providerId: form.audioTranscription?.providerId ?? 'openai-compatible', baseUrl: event.target.value, apiKey: form.audioTranscription?.apiKey ?? '', model: form.audioTranscription?.model ?? '', requestTimeoutMs: form.audioTranscription?.requestTimeoutMs ?? 180_000 } })}
                  placeholder="https://api.example.com/v1"
                  className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none focus:border-ink/50"
                />
              </label>
              <label className="space-y-1.5">
                <span className="block text-label text-secondary">转写模型</span>
                <input
                  value={form.audioTranscription?.model ?? ''}
                  onChange={(event) => setForm({ ...form, audioTranscription: { providerId: form.audioTranscription?.providerId ?? 'openai-compatible', baseUrl: form.audioTranscription?.baseUrl ?? '', apiKey: form.audioTranscription?.apiKey ?? '', model: event.target.value, requestTimeoutMs: form.audioTranscription?.requestTimeoutMs ?? 180_000 } })}
                  placeholder="whisper-1"
                  className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none focus:border-ink/50"
                />
              </label>
              <label className="space-y-1.5 sm:col-span-2">
                <span className="block text-label text-secondary">API Key（可选）</span>
                <input
                  type="password"
                  value={form.audioTranscription?.apiKey ?? ''}
                  onChange={(event) => setForm({ ...form, audioTranscription: { providerId: form.audioTranscription?.providerId ?? 'openai-compatible', baseUrl: form.audioTranscription?.baseUrl ?? '', apiKey: event.target.value, model: form.audioTranscription?.model ?? '', requestTimeoutMs: form.audioTranscription?.requestTimeoutMs ?? 180_000 } })}
                  placeholder={form.audioTranscription?.apiKeyConfigured ? '留空则保留已保存密钥' : '免鉴权服务可留空'}
                  className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none focus:border-ink/50"
                />
                <span className="block text-caption text-muted">密钥保存在系统凭据库。导入音频、含音轨的视频或使用聊天语音输入时会调用此服务。</span>
              </label>
              <label className="space-y-1.5">
                <span className="block text-label text-secondary">请求超时（秒）</span>
                <input
                  type="number"
                  min={5}
                  max={300}
                  value={Math.floor((form.audioTranscription?.requestTimeoutMs ?? 180_000) / 1000)}
                  onChange={(event) => setForm({ ...form, audioTranscription: { providerId: form.audioTranscription?.providerId ?? 'openai-compatible', baseUrl: form.audioTranscription?.baseUrl ?? '', apiKey: form.audioTranscription?.apiKey ?? '', model: form.audioTranscription?.model ?? '', requestTimeoutMs: Math.max(5, Math.min(300, Number(event.target.value) || 180)) * 1000 } })}
                  className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none focus:border-ink/50"
                />
              </label>
            </div>
          )}
        </section>

        <section className="space-y-3.5 rounded-xl border border-line bg-surface p-5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-2.5">
              <Volume2 size={16} className="mt-0.5 shrink-0 text-secondary" />
              <div>
                <h2 className="text-body font-medium text-ink">回答语音朗读</h2>
                <p className="mt-0.5 text-label leading-5 text-muted">
                  通过独立的 OpenAI 兼容语音合成服务朗读回答。文本和生成音频只用于本次请求，不会保存在 Knowria。
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2 text-body-sm text-secondary">
              <Switch
                value={audioSpeechEnabled}
                onChange={(checked) => {
                  const enabled = Boolean(checked);
                  setAudioSpeechEnabled(enabled);
                  if (enabled && !form.audioSpeech) {
                    setForm({
                      ...form,
                      audioSpeech: { providerId: 'openai-compatible', baseUrl: form.chat.baseUrl, apiKey: '', model: '', voice: 'alloy', requestTimeoutMs: 90_000 },
                    });
                  }
                }}
              />
              <span>{audioSpeechEnabled ? '已启用' : '未启用'}</span>
            </div>
          </div>
          {audioSpeechEnabled && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1.5">
                <span className="block text-label text-secondary">兼容 OpenAI 的 Base URL</span>
                <input
                  value={form.audioSpeech?.baseUrl ?? ''}
                  onChange={(event) => setForm({ ...form, audioSpeech: { providerId: form.audioSpeech?.providerId ?? 'openai-compatible', baseUrl: event.target.value, apiKey: form.audioSpeech?.apiKey ?? '', model: form.audioSpeech?.model ?? '', voice: form.audioSpeech?.voice ?? 'alloy', requestTimeoutMs: form.audioSpeech?.requestTimeoutMs ?? 90_000 } })}
                  placeholder="https://api.example.com/v1"
                  className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none focus:border-ink/50"
                />
              </label>
              <label className="space-y-1.5">
                <span className="block text-label text-secondary">语音模型</span>
                <input
                  value={form.audioSpeech?.model ?? ''}
                  onChange={(event) => setForm({ ...form, audioSpeech: { providerId: form.audioSpeech?.providerId ?? 'openai-compatible', baseUrl: form.audioSpeech?.baseUrl ?? '', apiKey: form.audioSpeech?.apiKey ?? '', model: event.target.value, voice: form.audioSpeech?.voice ?? 'alloy', requestTimeoutMs: form.audioSpeech?.requestTimeoutMs ?? 90_000 } })}
                  placeholder="tts-1"
                  className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none focus:border-ink/50"
                />
              </label>
              <label className="space-y-1.5">
                <span className="block text-label text-secondary">音色</span>
                <input
                  value={form.audioSpeech?.voice ?? 'alloy'}
                  onChange={(event) => setForm({ ...form, audioSpeech: { providerId: form.audioSpeech?.providerId ?? 'openai-compatible', baseUrl: form.audioSpeech?.baseUrl ?? '', apiKey: form.audioSpeech?.apiKey ?? '', model: form.audioSpeech?.model ?? '', voice: event.target.value, requestTimeoutMs: form.audioSpeech?.requestTimeoutMs ?? 90_000 } })}
                  placeholder="alloy"
                  className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none focus:border-ink/50"
                />
              </label>
              <label className="space-y-1.5">
                <span className="block text-label text-secondary">请求超时（秒）</span>
                <input
                  type="number"
                  min={5}
                  max={300}
                  value={Math.floor((form.audioSpeech?.requestTimeoutMs ?? 90_000) / 1000)}
                  onChange={(event) => setForm({ ...form, audioSpeech: { providerId: form.audioSpeech?.providerId ?? 'openai-compatible', baseUrl: form.audioSpeech?.baseUrl ?? '', apiKey: form.audioSpeech?.apiKey ?? '', model: form.audioSpeech?.model ?? '', voice: form.audioSpeech?.voice ?? 'alloy', requestTimeoutMs: Math.max(5, Math.min(300, Number(event.target.value) || 90)) * 1000 } })}
                  className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none focus:border-ink/50"
                />
              </label>
              <label className="space-y-1.5 sm:col-span-2">
                <span className="block text-label text-secondary">API Key（可选）</span>
                <input
                  type="password"
                  value={form.audioSpeech?.apiKey ?? ''}
                  onChange={(event) => setForm({ ...form, audioSpeech: { providerId: form.audioSpeech?.providerId ?? 'openai-compatible', baseUrl: form.audioSpeech?.baseUrl ?? '', apiKey: event.target.value, model: form.audioSpeech?.model ?? '', voice: form.audioSpeech?.voice ?? 'alloy', requestTimeoutMs: form.audioSpeech?.requestTimeoutMs ?? 90_000 } })}
                  placeholder={form.audioSpeech?.apiKeyConfigured ? '留空则保留已保存密钥' : '免鉴权服务可留空'}
                  className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none focus:border-ink/50"
                />
                <span className="block text-caption text-muted">密钥保存在系统凭据库。朗读内容会发送到这里配置的服务。</span>
              </label>
            </div>
          )}
        </section>
        </>}

        {/* 全局 Embedding */}
        {activeSettingsTab === 'retrieval' && <>
        <section className="space-y-3.5 rounded-2xl border border-line bg-surface p-5">
          <div>
            <h2 className="text-body font-medium text-ink">
              全局默认 Embedding（向量化）
            </h2>
            <p className="mt-0.5 text-label text-muted">
              新建知识库默认继承此配置；单库可随时指定其他模型与向量维度
            </p>
          </div>
          {endpointTestFeedback.embedding && <div role="status" className="rounded-lg bg-subtle px-3 py-2 text-label text-secondary">{endpointTestFeedback.embedding}</div>}
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="space-y-1.5 sm:col-span-2">
              <span className="block text-label text-secondary">Base URL</span>
              <input
                type="text"
                value={form.embedding.baseUrl}
                onChange={(event) =>
                  setForm({
                    ...form,
                    embedding: { ...form.embedding, baseUrl: event.target.value },
                  })
                }
                placeholder="https://api.siliconflow.cn/v1"
                className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none focus:border-ink/50"
              />
            </label>
            <label className="space-y-1.5">
              <span className="block text-label text-secondary">输出维度</span>
              <input
                type="number"
                min={0}
                max={4096}
                value={form.embedding.dimensions}
                onChange={(event) =>
                  setForm({
                    ...form,
                    embedding: {
                      ...form.embedding,
                      dimensions: Number(event.target.value),
                    },
                  })
                }
                className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-body-sm tabular-nums text-ink outline-none focus:border-ink/50"
              />
              <span className="block text-caption text-muted">填写 0 时使用模型默认维度，或填写 64 到 4096 的具体维度。</span>
            </label>
            <label className="space-y-1.5">
              <span className="block text-label text-secondary">模型名称</span>
              <input
                type="text"
                value={form.embedding.model}
                onChange={(event) =>
                  setForm({
                    ...form,
                    embedding: { ...form.embedding, model: event.target.value },
                  })
                }
                placeholder="bge-m3"
                className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none focus:border-ink/50"
              />
            </label>
            <label className="space-y-1.5 sm:col-span-2">
              <span className="block text-label text-secondary">API Key（可选）</span>
              <input
                type="password"
                value={form.embedding.apiKey}
                onChange={(event) =>
                  setForm({
                    ...form,
                    embedding: { ...form.embedding, apiKey: event.target.value },
                  })
                }
                placeholder={form.embedding.apiKeyConfigured ? '留空则保留已保存密钥' : '免鉴权服务可留空'}
                className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none focus:border-ink/50"
              />
              <span className="block text-caption text-muted">{form.embedding.apiKeyConfigured ? '密钥已保存在本机，留空会继续使用' : '密钥仅保存在本机，不会回传到界面'}</span>
            </label>
          </div>
          <div className="flex items-center justify-between gap-3">
            <p className="text-caption leading-5 text-muted">检查会向服务发送一条固定文本，不会保存配置或索引内容。</p>
            <button type="button" disabled={testingEndpoint !== null} onClick={() => void handleTestEndpoint('embedding')} className="h-8 shrink-0 rounded-lg border border-line-strong bg-canvas px-3 text-label text-ink hover:bg-hover disabled:opacity-50">
              {testingEndpoint === 'embedding' ? '检查中…' : '检查 Embedding 连接'}
            </button>
          </div>
        </section>

        {/* 全局 Reranker */}
        <section className="space-y-3.5 rounded-xl border border-line bg-surface p-5">
          <div>
            <h2 className="text-body font-medium text-ink">
              全局默认 Reranker（重排）
            </h2>
            <p className="mt-0.5 text-label text-muted">
              对向量与全文混合召回的候选切片进行重排，提升回答引用精准度
            </p>
          </div>
          {endpointTestFeedback.reranker && <div role="status" className="rounded-lg bg-subtle px-3 py-2 text-label text-secondary">{endpointTestFeedback.reranker}</div>}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1.5">
              <span className="block text-label text-secondary">Base URL</span>
              <input
                type="text"
                value={form.reranker.baseUrl}
                onChange={(event) =>
                  setForm({
                    ...form,
                    reranker: { ...form.reranker, baseUrl: event.target.value },
                  })
                }
                placeholder="https://api.siliconflow.cn/v1/rerank"
                className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none focus:border-ink/50"
              />
            </label>
            <label className="space-y-1.5">
              <span className="block text-label text-secondary">模型名称</span>
              <input
                type="text"
                value={form.reranker.model}
                onChange={(event) =>
                  setForm({
                    ...form,
                    reranker: { ...form.reranker, model: event.target.value },
                  })
                }
                placeholder="bge-reranker-v2-m3"
                className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none focus:border-ink/50"
              />
            </label>
            <label className="space-y-1.5 sm:col-span-2">
              <span className="block text-label text-secondary">API Key（可选）</span>
              <input
                type="password"
                value={form.reranker.apiKey}
                onChange={(event) =>
                  setForm({
                    ...form,
                    reranker: { ...form.reranker, apiKey: event.target.value },
                  })
                }
                placeholder={form.reranker.apiKeyConfigured ? '留空则保留已保存密钥' : '免鉴权服务可留空'}
                className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-body-sm text-ink outline-none focus:border-ink/50"
              />
              <span className="block text-caption text-muted">{form.reranker.apiKeyConfigured ? '密钥已保存在本机，留空会继续使用' : '密钥仅保存在本机，不会回传到界面'}</span>
            </label>
          </div>
          <div className="flex items-center justify-between gap-3">
            <p className="text-caption leading-5 text-muted">检查会向服务发送一条固定查询和两段示例文本。</p>
            <button type="button" disabled={testingEndpoint !== null} onClick={() => void handleTestEndpoint('reranker')} className="h-8 shrink-0 rounded-lg border border-line-strong bg-canvas px-3 text-label text-ink hover:bg-hover disabled:opacity-50">
              {testingEndpoint === 'reranker' ? '检查中…' : '检查 Reranker 连接'}
            </button>
          </div>
        </section>
        </>}

        {activeSettingsTab === 'storage' && <section className="space-y-4 rounded-2xl border border-line bg-surface p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-body font-medium text-ink">文件存储</h2>
              <p className="mt-0.5 text-label text-muted">
                新文件写入默认存储，已有文件继续从原存储读取。支持本地目录和 S3 兼容服务，预设参数需按实际 Bucket 区域确认。
              </p>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => startStorageDraft('local')} className="flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-canvas px-2.5 text-label text-ink hover:bg-hover">
                <Plus size={13} /><span>本地目录</span>
              </button>
              <button type="button" onClick={() => startStorageDraft('s3-compatible')} className="flex h-8 items-center gap-1.5 rounded-lg bg-accent px-2.5 text-label text-accent-fg hover:opacity-90">
                <Plus size={13} /><span>S3 兼容</span>
              </button>
            </div>
          </div>

          {storageFeedback && <div className="rounded-lg bg-subtle px-3 py-2 text-label text-secondary">{storageFeedback}</div>}

          <div className="divide-y divide-line rounded-lg border border-line">
            {storageProviders.map((provider) => (
              <div key={provider.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  <StorageProviderIcon
                    provider={provider.kind === 'local' ? 'local' : findStoragePreset(provider)}
                    size={30}
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-body-sm font-medium text-ink">
                      <span>{provider.name}</span>
                      {provider.isDefault && <span className="rounded-full bg-accent/10 px-2 py-0.5 text-micro text-accent">默认</span>}
                      {!provider.enabled && <span className="rounded-full bg-subtle px-2 py-0.5 text-micro text-muted">已停用</span>}
                    </div>
                    <p className="mt-0.5 truncate text-caption text-muted">{provider.kind === 'local' ? provider.rootPath : `${provider.endpoint} · ${provider.bucket}`}</p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button type="button" disabled={storageBusy} onClick={() => void checkStorageProvider(provider.id)} className="rounded-md px-2 py-1 text-caption text-secondary hover:bg-hover disabled:opacity-50">检查</button>
                  {!provider.isDefault && provider.enabled && <button type="button" disabled={storageBusy} onClick={() => void makeStorageDefault(provider.id)} className="rounded-md px-2 py-1 text-caption text-secondary hover:bg-hover disabled:opacity-50">设为默认</button>}
                  <button type="button" disabled={storageBusy} aria-label={`编辑${provider.name}`} onClick={() => { setStoragePresetId(findStoragePreset(provider)); setStorageDraft({ ...provider, accessKeyId: '', secretAccessKey: '' }); }} className="rounded-md p-1.5 text-secondary hover:bg-hover disabled:opacity-50"><Pencil size={13} /></button>
                  {!provider.isDefault && <button type="button" disabled={storageBusy} aria-label={`移除${provider.name}`} onClick={() => void removeStorageProvider(provider.id)} className="rounded-md p-1.5 text-secondary hover:bg-hover disabled:opacity-50"><Trash2 size={13} /></button>}
                </div>
              </div>
            ))}
            {storageProviders.length === 0 && <p className="px-3 py-4 text-label text-muted">正在读取存储配置…</p>}
          </div>

          {canManageInstance && storageProviders.length > 1 && (
            <div className="space-y-3 rounded-lg border border-dashed border-line-strong bg-canvas p-4">
              <div>
                <h3 className="text-body-sm font-medium text-ink">迁移已有文件</h3>
                <p className="mt-0.5 text-caption leading-5 text-muted">逐个文件复制并校验 SHA-256，完成后才切换对象引用。迁移过程可在任务中心查看。</p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="w-48">
                  <Select
                    size="small"
                    placeholder="选择源存储"
                    value={migrationSourceId || undefined}
                    onChange={(value) => setMigrationSourceId(String(value ?? ''))}
                    options={storageProviders
                      .filter((provider) => provider.enabled)
                      .map((provider) => ({ label: provider.name, value: provider.id }))}
                  />
                </div>
                <span className="text-body-sm text-muted">→</span>
                <div className="w-48">
                  <Select
                    size="small"
                    placeholder="选择目标存储"
                    value={migrationTargetId || undefined}
                    onChange={(value) => setMigrationTargetId(String(value ?? ''))}
                    options={storageProviders
                      .filter((provider) => provider.enabled)
                      .map((provider) => ({ label: provider.name, value: provider.id }))}
                  />
                </div>
                <Button
                  theme="primary"
                  size="small"
                  disabled={storageBusy || !migrationSourceId || !migrationTargetId || migrationSourceId === migrationTargetId}
                  onClick={() => void startStorageMigration()}
                >
                  开始迁移
                </Button>
              </div>
            </div>
          )}

          {storageDraft && (
            <div className="space-y-3 rounded-lg border border-line bg-canvas p-4">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-body-sm font-medium text-ink">{storageDraft.id ? '编辑存储' : '添加存储'}</h3>
                <button type="button" onClick={() => setStorageDraft(null)} className="text-label text-muted hover:text-ink">取消</button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1.5">
                  <span className="block text-label text-secondary">显示名称</span>
                  <input value={storageDraft.name} onChange={(event) => setStorageDraft({ ...storageDraft, name: event.target.value })} className="h-9 w-full rounded-lg border border-line-strong bg-surface px-3 text-body-sm text-ink outline-none focus:border-ink/50" />
                </label>
                {storageDraft.kind === 'local' ? (
                  <label className="space-y-1.5">
                    <span className="block text-label text-secondary">服务器目录</span>
                    <input value={storageDraft.rootPath ?? ''} onChange={(event) => setStorageDraft({ ...storageDraft, rootPath: event.target.value })} placeholder="data/files" className="h-9 w-full rounded-lg border border-line-strong bg-surface px-3 text-body-sm text-ink outline-none focus:border-ink/50" />
                  </label>
                ) : (
                  <>
                    <label className="space-y-1.5 sm:col-span-2">
                      <span className="block text-body-sm font-medium text-secondary">存储服务预设</span>
                      <Select
                        value={storagePresetId}
                        onChange={(value) => applyStoragePreset(String(value) as S3StoragePresetId)}
                        options={[
                          { label: '自定义 S3 兼容服务', value: 'custom' },
                          ...S3_STORAGE_PRESETS.map((preset) => ({ label: preset.name, value: preset.id })),
                        ]}
                      />
                      {storagePreset && <span className="block text-label leading-5 text-muted">{storagePreset.guidance}</span>}
                    </label>
                    <label className="space-y-1.5">
                      <span className="block text-label text-secondary">S3 Endpoint</span>
                      <input value={storageDraft.endpoint ?? ''} onChange={(event) => setStorageDraft({ ...storageDraft, endpoint: event.target.value })} placeholder={storagePreset?.endpointPlaceholder ?? 'https://s3.example.com'} className="h-9 w-full rounded-lg border border-line-strong bg-surface px-3 text-body-sm text-ink outline-none focus:border-ink/50" />
                    </label>
                    <label className="space-y-1.5">
                      <span className="block text-label text-secondary">Bucket</span>
                      <input value={storageDraft.bucket ?? ''} onChange={(event) => setStorageDraft({ ...storageDraft, bucket: event.target.value })} className="h-9 w-full rounded-lg border border-line-strong bg-surface px-3 text-body-sm text-ink outline-none focus:border-ink/50" />
                    </label>
                    <label className="space-y-1.5">
                      <span className="block text-label text-secondary">地域</span>
                      <input value={storageDraft.region ?? ''} onChange={(event) => setStorageDraft({ ...storageDraft, region: event.target.value })} placeholder="us-east-1" className="h-9 w-full rounded-lg border border-line-strong bg-surface px-3 text-body-sm text-ink outline-none focus:border-ink/50" />
                    </label>
                    <label className="space-y-1.5">
                      <span className="block text-label text-secondary">Access Key ID</span>
                      <input type="password" autoComplete="off" value={storageDraft.accessKeyId ?? ''} onChange={(event) => setStorageDraft({ ...storageDraft, accessKeyId: event.target.value })} placeholder={storageDraft.credentialsConfigured ? '已配置，留空保持不变' : ''} className="h-9 w-full rounded-lg border border-line-strong bg-surface px-3 text-body-sm text-ink outline-none focus:border-ink/50" />
                    </label>
                    <label className="space-y-1.5 sm:col-span-2">
                      <span className="block text-label text-secondary">Secret Access Key</span>
                      <input type="password" autoComplete="new-password" value={storageDraft.secretAccessKey ?? ''} onChange={(event) => setStorageDraft({ ...storageDraft, secretAccessKey: event.target.value })} placeholder={storageDraft.credentialsConfigured ? '已配置，留空保持不变' : ''} className="h-9 w-full rounded-lg border border-line-strong bg-surface px-3 text-body-sm text-ink outline-none focus:border-ink/50" />
                    </label>
                    <div className="flex items-center gap-2.5 text-body-sm text-secondary sm:col-span-2">
                      <Switch
                        size="small"
                        value={storageDraft.forcePathStyle ?? true}
                        onChange={(checked) => setStorageDraft({ ...storageDraft, forcePathStyle: Boolean(checked) })}
                      />
                      <span>使用 Path Style（部分 S3 兼容服务需要）</span>
                    </div>
                    <p className="text-caption leading-5 text-muted sm:col-span-2">
                      配置由 Knowria 服务端使用。访问密钥仅保存于服务端凭据存储，保存后不会再次显示。保存后请先检查连接，再设为默认存储。
                    </p>
                  </>
                )}
                <div className="flex items-center gap-2.5 text-body-sm text-secondary sm:col-span-2">
                  <Switch
                    size="small"
                    value={storageDraft.enabled}
                    onChange={(checked) => setStorageDraft({ ...storageDraft, enabled: Boolean(checked) })}
                  />
                  <span>启用此存储驱动</span>
                </div>
              </div>
              <div className="flex justify-end">
                <button type="button" disabled={storageBusy} onClick={() => void saveStorageDraft()} className="flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-label text-accent-fg disabled:opacity-50">
                  {storageBusy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                  保存存储配置
                </button>
              </div>
            </div>
          )}
        </section>}
        </div>
      </div>
    </div>
  );
}
