import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  CloudUpload,
  ExternalLink,
  FolderOpen,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Star,
  Trash2,
} from 'lucide-react';
import { Dialog } from 'tdesign-react';
import type {
  BackgroundTask,
  StorageProviderConfig,
  StorageProviderHealth,
} from '../../../../shared/contracts';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import { notifyError, notifySuccess } from '../../lib/notify';
import { openExternalUrl } from '../../lib/open-external';
import { confirmAction } from '../ui/ConfirmDialogHost';
import { ModelSelect } from '../ui/ModelSelect';
import { WorkspaceBackupPanel } from './WorkspaceBackupPanel';
import type { RestoreSummary } from '../../../../shared/workspace-backup';
import { StorageProviderIcon, type StorageProviderBrandId } from '../icons/BrandIcons';

/* -------------------------------------------------------------------------- */
/*  厂商目录与格式化辅助                                                       */
/* -------------------------------------------------------------------------- */

type StorageVendorId =
  | 'local'
  | 'aliyun-oss'
  | 'tencent-cos'
  | 'cloudflare-r2'
  | 'volcengine-tos'
  | 'aws'
  | 'minio'
  | 'custom';

interface StorageVendorLinks {
  consoleUrl: string;
  consoleLabel: string;
  keysUrl?: string;
  keysLabel?: string;
  docsUrl?: string;
  docsLabel?: string;
}

interface CustomS3Preset {
  id: string;
  label: string;
  endpoint: string;
  region: string;
  forcePathStyle: boolean;
  guidance: string;
  links: StorageVendorLinks;
}

interface StorageVendorDef {
  id: StorageVendorId;
  kind: StorageProviderConfig['kind'];
  brand: StorageProviderBrandId;
  name: string;
  shortName: string;
  desc: string;
  defaultEndpoint: string;
  endpointPlaceholder: string;
  defaultRegion: string;
  forcePathStyle: boolean;
  endpointEditable: boolean;
  guidance: string;
  defaultBucketHint: string;
  links?: StorageVendorLinks;
}

const CUSTOM_S3_PRESETS: CustomS3Preset[] = [
  {
    id: 'qiniu-kodo',
    label: '七牛云 Kodo',
    endpoint: 'https://s3.cn-east-1.qiniucs.com',
    region: 'cn-east-1',
    forcePathStyle: true,
    guidance: '已按七牛华东（cn-east-1）S3 地址预填；Bucket 名称请填空间概览里的「S3 空间名」（与空间名称不同时以 S3 空间名为准）。其他地域请点上方「地域 Endpoint 对照」查看并替换。',
    links: {
      consoleUrl: 'https://portal.qiniu.com/kodo/bucket',
      consoleLabel: '空间管理控制台',
      keysUrl: 'https://portal.qiniu.com/user/key',
      keysLabel: '获取 AK / SK',
      docsUrl: 'https://developer.qiniu.com/products/kodo/development-guidelines/aws-s3-compatible/0-s3-access-domainname',
      docsLabel: '地域 Endpoint 对照',
    },
  },
  {
    id: 'huawei-obs',
    label: '华为云 OBS',
    endpoint: 'https://obs.cn-north-4.myhuaweicloud.com',
    region: 'cn-north-4',
    forcePathStyle: false,
    guidance: '已按华为云华北-北京四预填；Endpoint 与地域需和你的桶所在区域一致，可在桶概览页直接复制 Endpoint。',
    links: {
      consoleUrl: 'https://console.huaweicloud.com/obs/?region=cn-north-4#/obs/buckets',
      consoleLabel: 'OBS 桶列表',
      keysUrl: 'https://console.huaweicloud.com/iam/?region=cn-north-4#/mine/accessKey',
      keysLabel: '获取 AccessKey',
      docsUrl: 'https://console.huaweicloud.com/apiexplorer/#/endpoint',
      docsLabel: '地域 Endpoint 查询',
    },
  },
];

const STORAGE_VENDORS: StorageVendorDef[] = [
  {
    id: 'local',
    kind: 'local',
    brand: 'local',
    name: '本机硬盘 / 文件夹',
    shortName: '本机硬盘',
    desc: '存在你自己的电脑目录里，零配置、零流量费',
    defaultEndpoint: '',
    endpointPlaceholder: '',
    defaultRegion: '',
    forcePathStyle: true,
    endpointEditable: true,
    guidance: '所有原件保存在本机目录中，离线可用、不上传到第三方。',
    defaultBucketHint: '',
  },
  {
    id: 'aliyun-oss',
    kind: 's3-compatible',
    brand: 'aliyun-oss',
    name: '阿里云 OSS',
    shortName: '阿里云 OSS',
    desc: '阿里云对象存储，兼容 S3 协议',
    defaultEndpoint: 'https://oss-cn-hangzhou.aliyuncs.com',
    endpointPlaceholder: 'https://oss-cn-<地域>.aliyuncs.com',
    defaultRegion: 'oss-cn-hangzhou',
    forcePathStyle: false,
    endpointEditable: true,
    guidance: 'Endpoint 与地域需与 Bucket 所在地域一致；若 Bucket 在其他地域，请到控制台复制外网访问 Endpoint 替换。',
    defaultBucketHint: '例如 my-knowria-docs',
    links: {
      consoleUrl: 'https://oss.console.aliyun.com/bucket',
      consoleLabel: 'OSS 控制台',
      keysUrl: 'https://ram.console.aliyun.com/profile/access-keys',
      keysLabel: '获取 AccessKey',
      docsUrl: 'https://help.aliyun.com/zh/oss/user-guide/regions-and-endpoints',
      docsLabel: '地域 Endpoint 对照',
    },
  },
  {
    id: 'tencent-cos',
    kind: 's3-compatible',
    brand: 'tencent-cos',
    name: '腾讯云 COS',
    shortName: '腾讯云 COS',
    desc: '腾讯云对象存储，兼容 S3 协议',
    defaultEndpoint: 'https://cos.ap-guangzhou.myqcloud.com',
    endpointPlaceholder: 'https://cos.<地域>.myqcloud.com',
    defaultRegion: 'ap-guangzhou',
    forcePathStyle: false,
    endpointEditable: true,
    guidance: 'Bucket 名称需包含控制台给出的 APPID 后缀（例如 my-docs-1250000000）。',
    defaultBucketHint: '例如 my-docs-1250000000',
    links: {
      consoleUrl: 'https://console.cloud.tencent.com/cos/bucket',
      consoleLabel: 'COS 存储桶列表',
      keysUrl: 'https://console.cloud.tencent.com/cam/capi',
      keysLabel: '获取 API 密钥',
      docsUrl: 'https://cloud.tencent.com/document/product/436/6224',
      docsLabel: '地域和访问域名',
    },
  },
  {
    id: 'cloudflare-r2',
    kind: 's3-compatible',
    brand: 'cloudflare-r2',
    name: 'Cloudflare R2',
    shortName: 'Cloudflare R2',
    desc: '免出口流量费的全球对象存储',
    defaultEndpoint: '',
    endpointPlaceholder: 'https://<账户ID>.r2.cloudflarestorage.com',
    defaultRegion: 'auto',
    forcePathStyle: true,
    endpointEditable: true,
    guidance: '地域填 auto；Endpoint 在 Cloudflare R2 控制台「管理 R2 API 令牌」处复制 S3 兼容地址。开启后免费额度对个人使用很充裕。',
    defaultBucketHint: '例如 knowria-files',
    links: {
      consoleUrl: 'https://dash.cloudflare.com/?to=/:account/r2/overview',
      consoleLabel: 'R2 存储桶概览',
      keysUrl: 'https://dash.cloudflare.com/?to=/:account/r2/api-tokens',
      keysLabel: '管理 R2 API 令牌',
      docsUrl: 'https://developers.cloudflare.com/r2/get-started/',
      docsLabel: 'S3 接入指引',
    },
  },
  {
    id: 'volcengine-tos',
    kind: 's3-compatible',
    brand: 'volcengine-tos',
    name: '火山引擎 TOS',
    shortName: '火山引擎 TOS',
    desc: '字节跳动火山引擎对象存储',
    defaultEndpoint: 'https://tos-s3-cn-beijing.volces.com',
    endpointPlaceholder: 'https://tos-s3-<地域>.volces.com',
    defaultRegion: 'cn-beijing',
    forcePathStyle: false,
    endpointEditable: true,
    guidance: '注意：火山 TOS 的 S3 兼容地址带有 -s3（例如 https://tos-s3-cn-beijing.volces.com），不带 -s3 的原生地址不兼容 S3 签名！同时地域（Region）填 cn-beijing。',
    defaultBucketHint: '例如 knowria-docs',
    links: {
      consoleUrl: 'https://console.volcengine.com/tos',
      consoleLabel: 'TOS 桶列表',
      keysUrl: 'https://console.volcengine.com/iam/keymanage/',
      keysLabel: '获取 AccessKey',
      docsUrl: 'https://www.volcengine.com/docs/6349/107356',
      docsLabel: '地域和访问域名',
    },
  },
  {
    id: 'aws',
    kind: 's3-compatible',
    brand: 'aws',
    name: 'AWS S3',
    shortName: 'AWS S3',
    desc: '亚马逊官方 S3 标准对象存储',
    defaultEndpoint: 'https://s3.us-east-1.amazonaws.com',
    endpointPlaceholder: 'https://s3.<地域>.amazonaws.com',
    defaultRegion: 'us-east-1',
    forcePathStyle: false,
    endpointEditable: true,
    guidance: 'Endpoint 与地域需与 Bucket 所在 AWS 区域一致。',
    defaultBucketHint: '例如 my-knowria-bucket',
    links: {
      consoleUrl: 'https://s3.console.aws.amazon.com/s3/buckets',
      consoleLabel: 'S3 Buckets',
      keysUrl: 'https://console.aws.amazon.com/iam/home#/security_credentials',
      keysLabel: 'IAM 访问密钥',
      docsUrl: 'https://docs.aws.amazon.com/AmazonS3/latest/userguide/Welcome.html',
      docsLabel: 'S3 官方文档',
    },
  },
  {
    id: 'minio',
    kind: 's3-compatible',
    brand: 'minio',
    name: 'MinIO（私有部署）',
    shortName: 'MinIO',
    desc: '自建的 S3 兼容对象存储服务器',
    defaultEndpoint: 'http://127.0.0.1:9000',
    endpointPlaceholder: 'http://127.0.0.1:9000',
    defaultRegion: 'us-east-1',
    forcePathStyle: true,
    endpointEditable: true,
    guidance: '默认开启 Path Style（MinIO 默认使用路径式 Bucket 访问），默认区域 us-east-1。AccessKey / SecretKey 为你启动 MinIO 服务时设置的账号与密码，Web 管理台默认端口为 9001。',
    defaultBucketHint: '例如 knowria',
    links: {
      consoleUrl: 'http://127.0.0.1:9001',
      consoleLabel: '本机 MinIO 控制台',
      docsUrl: 'https://min.io/docs/minio/linux/index.html',
      docsLabel: 'MinIO 官方文档',
    },
  },
  {
    id: 'custom',
    kind: 's3-compatible',
    brand: 'custom',
    name: '自定义 S3 兼容',
    shortName: 'S3 兼容',
    desc: '支持七牛 Kodo、华为云 OBS 及其他 S3 兼容存储',
    defaultEndpoint: '',
    endpointPlaceholder: 'https://s3.example.com',
    defaultRegion: 'us-east-1',
    forcePathStyle: true,
    endpointEditable: true,
    guidance: '填入服务商提供的 S3 兼容 Endpoint 与密钥；若连接失败可尝试切换「使用 Path Style」。',
    defaultBucketHint: 'Bucket 名称',
  },
];

function findVendorForProvider(provider: StorageProviderConfig): StorageVendorDef {
  if (provider.kind === 'local') return STORAGE_VENDORS[0]!;
  const endpoint = (provider.endpoint || '').toLowerCase();
  const match = STORAGE_VENDORS.find(v => {
    if (v.id === 'custom' || v.id === 'local') return false;
    if (v.id === 'aliyun-oss') return endpoint.includes('aliyuncs.com');
    if (v.id === 'tencent-cos') return endpoint.includes('myqcloud.com');
    if (v.id === 'cloudflare-r2') return endpoint.includes('r2.cloudflarestorage.com');
    if (v.id === 'volcengine-tos') return endpoint.includes('volces.com');
    if (v.id === 'aws') return endpoint.includes('amazonaws.com');
    if (v.id === 'minio') return endpoint.includes(':9000') || endpoint.includes('minio');
    return false;
  });
  return match ?? STORAGE_VENDORS.find(v => v.id === 'custom')!;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 100 || idx === 0 ? Math.round(val) : val.toFixed(1)} ${units[idx]}`;
}

interface StorageDraftForm {
  id?: string;
  vendorId: StorageVendorId;
  kind: StorageProviderConfig['kind'];
  name: string;
  rootPath: string;
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
  enabled: boolean;
  credentialsConfigured?: boolean;
  customPresetId?: string;
}

function resolveCustomPreset(endpoint: string): CustomS3Preset | undefined {
  const ep = endpoint.toLowerCase();
  if (ep.includes('qiniucs.com') || ep.includes('qiniucloud.net')) return CUSTOM_S3_PRESETS[0]!;
  if (ep.includes('myhuaweicloud.com')) return CUSTOM_S3_PRESETS[1]!;
  return undefined;
}

/* -------------------------------------------------------------------------- */
/*  主面板                                                                    */
/* -------------------------------------------------------------------------- */

export function StorageSettingsPanel({ canManageInstance = true, onBackupRestored }: { canManageInstance?: boolean; onBackupRestored?: (summary: RestoreSummary) => Promise<void> }) {
  const [providers, setProviders] = useState<StorageProviderConfig[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [healthMap, setHealthMap] = useState<Record<string, StorageProviderHealth>>({});
  const [recentTasks, setRecentTasks] = useState<BackgroundTask[]>([]);

  // 弹窗状态
  const [dialogOpen, setDialogOpen] = useState(false);
  const [step, setStep] = useState<'pick' | 'form'>('pick');
  const [draft, setDraft] = useState<StorageDraftForm | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSaving, setFormSaving] = useState(false);
  const [formStage, setFormStage] = useState<string>('');

  // 迁移折叠卡
  const [migrationOpen, setMigrationOpen] = useState(false);
  const [migrationSourceId, setMigrationSourceId] = useState('');
  const [migrationTargetId, setMigrationTargetId] = useState('');
  const [migrationStarting, setMigrationStarting] = useState(false);

  const refreshAll = useCallback(async () => {
    const [list, tasks] = await Promise.all([
      api.listStorageProviders(),
      api.listTasks().catch(() => [] as BackgroundTask[]),
    ]);
    setProviders(list);
    setRecentTasks(tasks);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        await refreshAll();
      } catch (e) {
        if (!cancelled) notifyError(e instanceof Error ? e.message : '读取存储配置失败', e);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [refreshAll]);

  // 精确按任务状态变化检测迁移完成/失败（对比上次快照中运行中的任务）
  const prevTaskStatusRef = useRef<Map<string, string>>(new Map());
  useEffect(() => {
    const nextMap = new Map<string, string>();
    for (const task of recentTasks) {
      if (task.type !== 'storage-migration') continue;
      nextMap.set(task.id, task.status);
      const prev = prevTaskStatusRef.current.get(task.id);
      if ((prev === 'running' || prev === 'queued') && task.status === 'succeeded') {
        notifySuccess('文件迁移已完成，所有原件已复制并校验完整性');
        void api.listStorageProviders().then(setProviders).catch(() => {});
      } else if ((prev === 'running' || prev === 'queued') && task.status === 'failed') {
        notifyError(`文件迁移未完成：${task.errorMessage || task.message || '部分文件复制失败'}`);
      }
    }
    prevTaskStatusRef.current = nextMap;
  }, [recentTasks]);

  // 有迁移活动时每 2 秒轮询；平时每 15 秒静默刷新一次文件数量与占用统计
  const activeMigIds = useMemo(() => providers.map(p => p.activeMigration?.taskId || '').join(','), [providers]);
  useEffect(() => {
    const hasActive = Boolean(activeMigIds) || recentTasks.some(t => t.type === 'storage-migration' && (t.status === 'queued' || t.status === 'running'));
    const intervalMs = hasActive ? 2000 : 15000;
    const timer = window.setInterval(() => {
      void refreshAll().catch(() => {});
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [activeMigIds, recentTasks, refreshAll]);

  const defaultProvider = useMemo(() => providers.find(p => p.isDefault) ?? providers.find(p => p.enabled) ?? providers[0], [providers]);
  const otherProviders = useMemo(() => providers.filter(p => p.id !== defaultProvider?.id), [providers, defaultProvider]);

  const openAddPicker = () => {
    setDraft(null);
    setFormError(null);
    setStep('pick');
    setDialogOpen(true);
  };

  const pickVendor = (vendor: StorageVendorDef) => {
    setDraft({
      vendorId: vendor.id,
      kind: vendor.kind,
      name: vendor.id === 'local' ? '本机文件夹' : vendor.shortName,
      rootPath: 'data/files',
      endpoint: vendor.defaultEndpoint,
      bucket: '',
      region: vendor.defaultRegion,
      accessKeyId: '',
      secretAccessKey: '',
      forcePathStyle: vendor.forcePathStyle,
      enabled: true,
      customPresetId: undefined,
    });
    setFormError(null);
    setFormStage('');
    setStep('form');
  };

  const openEditProvider = (provider: StorageProviderConfig) => {
    const vendor = findVendorForProvider(provider);
    setDraft({
      id: provider.id,
      vendorId: vendor.id,
      kind: provider.kind,
      name: provider.name,
      rootPath: provider.rootPath ?? 'data/files',
      endpoint: provider.endpoint ?? vendor.defaultEndpoint,
      bucket: provider.bucket ?? '',
      region: provider.region ?? vendor.defaultRegion,
      accessKeyId: '',
      secretAccessKey: '',
      forcePathStyle: provider.forcePathStyle ?? vendor.forcePathStyle,
      enabled: provider.enabled,
      credentialsConfigured: provider.credentialsConfigured,
      customPresetId: vendor.id === 'custom' ? resolveCustomPreset(provider.endpoint || '')?.id : undefined,
    });
    setFormError(null);
    setFormStage('');
    setStep('form');
    setDialogOpen(true);
  };

  const handlePickDesktopFolder = async () => {
    if (!window.knowriaDesktop?.selectStorageFolder) return;
    try {
      const res = await window.knowriaDesktop.selectStorageFolder();
      if (!res.canceled && res.path && draft) {
        setDraft({ ...draft, rootPath: res.path });
      }
    } catch (e) {
      notifyError(e instanceof Error ? e.message : '选择文件夹失败', e);
    }
  };

  /** 保存并立即测试连通：失败会给出明确报错，连接不通绝不视为可用 */
  const saveAndTestDraft = async (alsoSetDefault: boolean) => {
    if (!draft) return;
    const vendor = STORAGE_VENDORS.find(v => v.id === draft.vendorId) ?? STORAGE_VENDORS[7]!;
    setFormError(null);

    if (!draft.name.trim()) { setFormError('请填写一个名称方便辨认'); return; }
    if (draft.kind === 'local') {
      if (!draft.rootPath.trim()) { setFormError('请填写本机文件夹路径'); return; }
    } else {
      if (!draft.endpoint.trim()) { setFormError(`请填写 ${vendor.shortName} 的服务地址 (Endpoint)`); return; }
      if (!draft.bucket.trim()) { setFormError('请填写 Bucket 名称'); return; }
      if (!draft.region.trim()) { setFormError('请填写地域 (Region)'); return; }
      if (!draft.id && (!draft.accessKeyId.trim() || !draft.secretAccessKey.trim())) {
        setFormError('请填写完整的 Access Key ID 与 Secret Access Key');
        return;
      }
      if (draft.id && !draft.credentialsConfigured && (!draft.accessKeyId.trim() || !draft.secretAccessKey.trim())) {
        setFormError('请填写完整的 Access Key ID 与 Secret Access Key');
        return;
      }
    }

    setFormSaving(true);
    try {
      setFormStage('正在写入配置…');
      const payload: Partial<StorageProviderConfig> & { name: string; kind: StorageProviderConfig['kind']; enabled: boolean } = {
        name: draft.name.trim(),
        kind: draft.kind,
        enabled: true,
        ...(draft.kind === 'local'
          ? { rootPath: draft.rootPath.trim() }
          : {
              endpoint: draft.endpoint.trim().replace(/\/+$/u, ''),
              bucket: draft.bucket.trim(),
              region: draft.region.trim(),
              forcePathStyle: draft.forcePathStyle,
              ...(draft.accessKeyId.trim() ? { accessKeyId: draft.accessKeyId.trim() } : {}),
              ...(draft.secretAccessKey.trim() ? { secretAccessKey: draft.secretAccessKey.trim() } : {}),
            }),
      };

      const saved = draft.id
        ? await api.updateStorageProvider(draft.id, payload as StorageProviderConfig)
        : await api.createStorageProvider(payload as StorageProviderConfig);

      setFormStage('正在测试存储连接…');
      const health = await api.checkStorageProvider(saved.id);
      setHealthMap(prev => ({ ...prev, [saved.id]: health }));

      if (!health.available) {
        // 连接失败：不关闭弹窗，保留用户输入与已保存草稿，明确告知原因
        setFormError(`配置已保存，但连接测试未通过：${health.message}。请检查地址、Bucket 名称与密钥权限后重试。`);
        await refreshAll();
        return;
      }

      if (alsoSetDefault && !saved.isDefault) {
        setFormStage('连接正常，正在设为默认存储…');
        await api.setDefaultStorageProvider(saved.id);
      }

      await refreshAll();
      setDialogOpen(false);
      notifySuccess(alsoSetDefault ? `「${saved.name}」已连接并设为默认存储` : `「${saved.name}」连接正常，已保存`);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : '保存存储配置失败');
    } finally {
      setFormSaving(false);
      setFormStage('');
    }
  };

  const handleCheckHealth = async (providerId: string) => {
    setBusyId(providerId);
    try {
      const health = await api.checkStorageProvider(providerId);
      setHealthMap(prev => ({ ...prev, [providerId]: health }));
      if (health.available) notifySuccess('存储连接正常');
      else notifyError(health.message || '存储连接失败');
    } catch (e) {
      notifyError(e instanceof Error ? e.message : '检查存储连接失败', e);
    } finally {
      setBusyId(null);
    }
  };

  const handleSetDefault = async (providerId: string, name: string) => {
    setBusyId(providerId);
    try {
      await api.setDefaultStorageProvider(providerId);
      await refreshAll();
      notifySuccess(`默认存储已切换为「${name}」，新导入的文件将存入这里`);
    } catch (e) {
      notifyError(e instanceof Error ? e.message : '切换默认存储失败', e);
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (provider: StorageProviderConfig) => {
    const fileCount = provider.stats?.fileCount ?? 0;
    if (fileCount > 0) {
      notifyError(`「${provider.name}」中仍存有 ${fileCount} 个文件原件，请先在下方「数据迁移与备份」迁移到其他存储后再移除`);
      return;
    }
    const ok = await confirmAction({
      title: `移除存储位置「${provider.name}」？`,
      description: '只会移除这里的连接配置，你本地磁盘或云桶里的文件不会被删除。',
      confirmText: '移除',
      danger: true,
    });
    if (!ok) return;
    setBusyId(provider.id);
    try {
      await api.deleteStorageProvider(provider.id);
      await refreshAll();
      notifySuccess('已移除该存储配置');
    } catch (e) {
      notifyError(e instanceof Error ? e.message : '移除存储失败', e);
    } finally {
      setBusyId(null);
    }
  };

  const handleStartMigration = async () => {
    if (!migrationSourceId || !migrationTargetId || migrationSourceId === migrationTargetId) return;
    setMigrationStarting(true);
    try {
      const result = await api.createStorageMigration({
        sourceProviderId: migrationSourceId,
        targetProviderId: migrationTargetId,
      });
      if (result.task) {
        notifySuccess(`已开始迁移 ${result.objectCount} 个文件，进度会实时显示在这里`);
      } else {
        notifySuccess('源存储没有需要迁移的文件');
      }
      await refreshAll();
    } catch (e) {
      notifyError(e instanceof Error ? e.message : '创建迁移任务失败', e);
    } finally {
      setMigrationStarting(false);
    }
  };

  // 收集所有活动/最近迁移任务用于进度条展示
  const activeMigrationTasks = useMemo(() => {
    const fromTasks = recentTasks.filter(t => t.type === 'storage-migration' && (t.status === 'queued' || t.status === 'running'));
    return fromTasks;
  }, [recentTasks]);

  const totalFiles = useMemo(() => providers.reduce((sum, p) => sum + (p.stats?.fileCount ?? 0), 0), [providers]);
  const totalBytes = useMemo(() => providers.reduce((sum, p) => sum + (p.stats?.totalBytes ?? 0), 0), [providers]);

  const renderStorageCard = (provider: StorageProviderConfig, prominent = false) => {
    const vendor = findVendorForProvider(provider);
    const health = healthMap[provider.id];
    const stats = provider.stats ?? { fileCount: 0, totalBytes: 0 };
    const activeMig = provider.activeMigration;

    return (
      <div
        key={provider.id}
        className={cn(
          'rounded-2xl border p-5 transition-colors',
          prominent ? 'border-brand/30 bg-surface shadow-[0_4px_24px_-12px_rgba(20,18,45,0.1)]' : 'border-line bg-surface',
        )}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3.5">
            <div className={cn('flex shrink-0 items-center justify-center rounded-2xl', prominent ? 'bg-subtle/70 p-2' : 'bg-subtle/60 p-1.5')}>
              <StorageProviderIcon provider={vendor.brand} size={prominent ? 38 : 32} />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className={cn('font-semibold text-ink', prominent ? 'text-heading-sm' : 'text-body-lg')}>
                  {vendor.shortName === provider.name || prominent ? provider.name : provider.name}
                </h3>
                {provider.isDefault ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2 py-0.5 text-caption font-medium text-brand-fg">
                    <Star size={10} className="fill-current" /> 默认存储位置
                  </span>
                ) : (
                  <span className="rounded-full bg-subtle px-2 py-0.5 text-caption text-muted">{vendor.shortName}</span>
                )}
                {health ? (
                  health.available ? (
                    <span className="inline-flex items-center gap-1 text-caption text-success"><CheckCircle2 size={12} /> 连接正常</span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-caption text-danger" title={health.message}><AlertCircle size={12} /> 连接异常</span>
                  )
                ) : null}
              </div>

              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm text-muted">
                {provider.kind === 'local' ? (
                  <span className="inline-flex items-center gap-1 font-mono text-[12.5px]">
                    <FolderOpen size={13} />
                    <span className="max-w-[340px] truncate" title={provider.rootPath}>{provider.rootPath}</span>
                  </span>
                ) : (
                  <>
                    <span className="font-medium text-secondary">{provider.bucket}</span>
                    <span className="max-w-[300px] truncate font-mono text-[12px]" title={provider.endpoint}>{provider.endpoint}</span>
                  </>
                )}
              </div>

              {/* 真实文件与空间统计 */}
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-body-sm text-secondary">
                <span>已存放 <strong className="font-semibold text-ink">{stats.fileCount}</strong> 个文件</span>
                <span className="text-muted">·</span>
                <span>占用空间 <strong className="font-semibold text-ink">{formatBytes(stats.totalBytes)}</strong></span>
              </div>

              {activeMig && (
                <div className="mt-3 max-w-[360px] space-y-1">
                  <div className="flex justify-between text-caption text-muted">
                    <span>文件迁移中（{activeMig.totalObjects} 个）</span>
                    <span>{Math.round(activeMig.progress)}%</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-subtle">
                    <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${Math.min(100, activeMig.progress)}%` }} />
                  </div>
                </div>
              )}

              {health && !health.available && (
                <p className="mt-2 text-caption leading-relaxed text-danger">原因：{health.message}</p>
              )}
            </div>
          </div>

          {/* 右侧操作 */}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={busyId === provider.id} onClick={() => void handleCheckHealth(provider.id)} className="mc-btn mc-btn-secondary mc-btn-sm">
              {busyId === provider.id ? <Loader2 size={13} className="animate-spin" /> : <ShieldCheck size={13} />}
              <span>测试连接</span>
            </button>
            {!provider.isDefault && provider.enabled && (
              <button type="button" disabled={busyId === provider.id || Boolean(activeMig)} onClick={() => void handleSetDefault(provider.id, provider.name)} className="mc-btn mc-btn-primary mc-btn-sm">
                设为默认
              </button>
            )}
            <button
              type="button"
              onClick={() => openEditProvider(provider)}
              disabled={!provider.isDefault && false}
              title="编辑配置"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-ink"
            >
              <Pencil size={14} />
            </button>
            {!provider.isDefault && (
              <button
                type="button"
                onClick={() => void handleDelete(provider)}
                title="移除配置"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-danger-soft hover:text-danger"
              >
                <Trash2 size={14} />
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 py-20 text-body-sm text-muted">
        <Loader2 size={16} className="animate-spin" />
        <span>正在读取存储配置…</span>
      </div>
    );
  }

  const vendorOptionsForMigration = providers.filter(p => p.enabled).map(p => ({ label: p.name, value: p.id }));

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-canvas px-6 py-5">
      <div className="mx-auto w-full max-w-[820px] space-y-5">

        {/* 顶部概览栏 */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-heading-sm font-semibold text-ink">文件与资料存储位置</h2>
            <p className="mt-1 text-body-sm text-muted">
              上传的资料原件存在这里。目前共 <strong className="text-ink">{totalFiles}</strong> 个文件（{formatBytes(totalBytes)}），新文件会写入「默认存储位置」。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => void refreshAll()} className="mc-btn mc-btn-secondary mc-btn-sm">
              <RefreshCw size={13} />
              <span>刷新</span>
            </button>
            <button
              type="button"
              disabled={!canManageInstance}
              onClick={openAddPicker}
              className="mc-btn mc-btn-primary"
            >
              <Plus size={14} />
              <span>添加存储位置</span>
            </button>
          </div>
        </div>

        {!canManageInstance && (
          <div className="rounded-xl border border-line bg-subtle px-4 py-3 text-body-sm text-secondary">
            当前实例的存储配置由管理员统一管理，你可以查看文件存放位置和占用情况。
          </div>
        )}

        {/* 默认存储大卡 */}
        {defaultProvider ? renderStorageCard(defaultProvider, true) : (
          <div className="rounded-2xl border border-dashed border-line-strong p-8 text-center text-body-sm text-muted">
            还没有配置存储位置，点击右上角「添加存储位置」开始。
          </div>
        )}

        {/* 其他存储位置 */}
        {otherProviders.length > 0 && (
          <div className="space-y-2.5">
            <div className="px-1 text-label font-medium text-muted">其他已配置的存储位置（{otherProviders.length}）</div>
            {otherProviders.map(p => renderStorageCard(p, false))}
          </div>
        )}

        {/* 底部数据迁移与备份折叠卡 */}
        <div className="rounded-2xl border border-line bg-surface p-4.5">
          <button
            type="button"
            onClick={() => setMigrationOpen(v => !v)}
            className="flex w-full items-center justify-between gap-3 text-left"
          >
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-soft text-brand-fg">
                <CloudUpload size={18} />
              </span>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-body font-semibold text-ink">数据迁移与备份</span>
                  {activeMigrationTasks.length > 0 && (
                    <span className="rounded-full bg-brand-soft px-2 py-0.5 text-caption font-medium text-brand-fg">迁移进行中</span>
                  )}
                </div>
                <p className="mt-0.5 text-body-sm text-muted">
                  把旧位置的已有文件复制到新存储，逐个文件校验完整性后才更新引用（不影响正常使用）。
                </p>
              </div>
            </div>
            <ChevronDown size={16} className={cn('text-muted transition-transform', migrationOpen && 'rotate-180')} />
          </button>

          {migrationOpen && (
            <div className="mt-4 space-y-4 border-t border-line/70 pt-4">
              {activeMigrationTasks.length > 0 && (
                <div className="space-y-2.5 rounded-xl bg-brand-soft/30 p-3.5">
                  {activeMigrationTasks.map(task => (
                    <div key={task.id} className="space-y-1.5">
                      <div className="flex items-center justify-between text-body-sm text-ink">
                        <span>
                          {task.message || '正在复制并校验文件…'}
                          {task.storageMigration ? `（共 ${task.storageMigration.totalObjects} 个文件）` : ''}
                        </span>
                        <span className="font-medium tabular-nums text-brand-fg">{Math.round(task.progress)}%</span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-subtle">
                        <div className="h-full rounded-full bg-accent transition-all duration-500" style={{ width: `${Math.min(100, Math.max(2, task.progress))}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {providers.filter(p => p.enabled).length < 2 ? (
                <p className="rounded-xl bg-subtle/50 px-3.5 py-3 text-body-sm text-muted">
                  至少配置两个可用的存储位置后，才能在这里把已有文件从一个位置迁移到另一个位置。你可以先点击「添加存储位置」添加另一个目录或云存储。
                </p>
              ) : (
                <div className="space-y-3">
                  <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto_1fr]">
                    <div className="space-y-1.5">
                      <span className="block text-label text-secondary">从哪个位置迁出</span>
                      <ModelSelect
                        value={migrationSourceId}
                        options={vendorOptionsForMigration}
                        onChange={(v) => { setMigrationSourceId(v); if (v === migrationTargetId) setMigrationTargetId(''); }}
                        placeholder="选择源存储"
                      />
                    </div>
                    <div className="flex h-9 items-center justify-center text-muted">
                      <ArrowRight size={16} />
                    </div>
                    <div className="space-y-1.5">
                      <span className="block text-label text-secondary">迁到哪个新位置</span>
                      <ModelSelect
                        value={migrationTargetId}
                        options={vendorOptionsForMigration.filter(o => o.value !== migrationSourceId)}
                        onChange={setMigrationTargetId}
                        placeholder="选择目标存储"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-caption leading-relaxed text-muted">
                      迁移过程逐个文件复制并校验 SHA-256 指纹，校验通过后才会把文档引用切到新位置，原文件安全不丢失。
                    </span>
                    <button
                      type="button"
                      disabled={migrationStarting || !canManageInstance || !migrationSourceId || !migrationTargetId || migrationSourceId === migrationTargetId || activeMigrationTasks.length > 0}
                      onClick={() => void handleStartMigration()}
                      className="mc-btn mc-btn-primary"
                    >
                      {migrationStarting ? '正在创建任务…' : '开始迁移文件'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
        {canManageInstance && (
          <WorkspaceBackupPanel
            providers={providers}
            onRestored={async (summary) => {
              await refreshAll();
              await onBackupRestored?.(summary);
            }}
          />
        )}
      </div>

      {/* 添加 / 编辑存储弹窗 */}
      <Dialog
        visible={dialogOpen}
        attach="body"
        zIndex={3000}
        header={
          step === 'pick'
            ? '添加存储位置'
            : `${draft?.id ? '编辑存储位置' : '配置存储位置'}${draft ? ` · ${STORAGE_VENDORS.find(v => v.id === draft.vendorId)?.shortName}` : ''}`
        }
        onClose={() => { if (!formSaving) setDialogOpen(false); }}
        footer={false}
        width={step === 'pick' ? 680 : 560}
      >
        {step === 'pick' ? (
          <div className="space-y-4 pt-1">
            <p className="text-body-sm text-muted">选择资料要存放的位置类型，下一步只需填写连接信息，保存时会自动测试连通性。</p>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {STORAGE_VENDORS.map((v, idx) => (
                <div
                  key={v.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => pickVendor(v)}
                  onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickVendor(v); } }}
                  className={cn(
                    'group flex cursor-pointer items-start gap-3 rounded-2xl border p-3.5 text-left transition-all hover:border-brand/45 hover:bg-brand-soft/20',
                    idx === 0 ? 'sm:col-span-2 border-brand/30 bg-brand-soft/15' : 'border-line bg-surface',
                  )}
                >
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-canvas p-1.5">
                    <StorageProviderIcon provider={v.brand} size={32} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-body font-semibold text-ink">{v.name}</span>
                        {idx === 0 && <span className="rounded bg-brand-soft px-1.5 py-0.5 text-caption text-brand-fg">推荐默认</span>}
                      </div>
                      {v.links && (
                        <span className="flex items-center gap-2.5">
                          <button
                            type="button"
                            title={`打开${v.shortName}官方控制台（新标签页）`}
                            onClick={(e) => { e.stopPropagation(); openExternalUrl(v.links!.consoleUrl); }}
                            className="inline-flex items-center gap-0.5 text-label text-brand-fg hover:underline"
                          >
                            控制台 <ExternalLink size={11} />
                          </button>
                          {v.links.keysUrl && (
                            <button
                              type="button"
                              title={`前往${v.shortName}官方页面${v.links.keysLabel || '获取密钥'}`}
                              onClick={(e) => { e.stopPropagation(); openExternalUrl(v.links!.keysUrl!); }}
                              className="inline-flex items-center gap-0.5 text-label text-muted hover:text-brand-fg"
                            >
                              密钥 <ExternalLink size={10} />
                            </button>
                          )}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-body-sm leading-relaxed text-muted">{v.desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : draft ? (
          <div className="space-y-4 pt-1">
            <div className="flex items-center justify-between gap-3 rounded-xl bg-subtle/60 px-3 py-2.5">
              <div className="flex items-center gap-2.5">
                <StorageProviderIcon provider={STORAGE_VENDORS.find(v => v.id === draft.vendorId)?.brand ?? 'custom'} size={24} />
                <span className="text-body-sm font-medium text-ink">{STORAGE_VENDORS.find(v => v.id === draft.vendorId)?.name}</span>
              </div>
              {!draft.id && (
                <button type="button" onClick={() => setStep('pick')} disabled={formSaving} className="text-label text-brand-fg hover:underline">
                  更换类型
                </button>
              )}
            </div>

            <label className="block space-y-1.5">
              <span className="block text-label font-medium text-secondary">显示名称</span>
              <input
                value={draft.name}
                onChange={e => setDraft({ ...draft, name: e.target.value })}
                placeholder="给这个位置起个好记的名字"
                className="h-9 w-full rounded-[10px] border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-brand"
              />
            </label>

            {draft.kind === 'local' ? (
              <div className="space-y-1.5">
                <span className="block text-label font-medium text-secondary">存放文件夹路径</span>
                <div className="flex gap-2">
                  <input
                    value={draft.rootPath}
                    onChange={e => setDraft({ ...draft, rootPath: e.target.value })}
                    placeholder="例如 /Users/你的名字/Documents/Knowria 或 data/files"
                    className="h-9 min-w-0 flex-1 rounded-[10px] border border-line bg-surface px-3 font-mono text-[13px] text-ink outline-none focus:border-brand"
                  />
                  {window.knowriaDesktop?.selectStorageFolder && (
                    <button type="button" onClick={() => void handlePickDesktopFolder()} className="mc-btn mc-btn-secondary shrink-0">
                      <FolderOpen size={14} />
                      <span>选择</span>
                    </button>
                  )}
                </div>
                <p className="text-caption leading-5 text-muted">
                  {draft.rootPath === 'data/files' ? '当前默认保存在应用数据目录下的 data/files 中。' : '将直接在此文件夹下存放原件。'}
                </p>
              </div>
            ) : (
              (() => {
                const vendor = STORAGE_VENDORS.find(v => v.id === draft.vendorId) ?? STORAGE_VENDORS[7]!;
                const activePreset = vendor.id === 'custom' && draft.customPresetId
                  ? CUSTOM_S3_PRESETS.find(p => p.id === draft.customPresetId)
                  : (vendor.id === 'custom' ? resolveCustomPreset(draft.endpoint) : undefined);
                const links = activePreset ? activePreset.links : vendor.links;
                const guidance = activePreset ? activePreset.guidance : vendor.guidance;
                return (
                  <div className="space-y-3.5">
                    {links && (
                      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 rounded-xl border border-brand/20 bg-brand-soft/35 px-3 py-2.5 text-body-sm">
                        <span className="text-muted">第一次配置？去官网开通或取密钥：</span>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <button
                            type="button"
                            onClick={() => openExternalUrl(links.consoleUrl)}
                            className="inline-flex items-center gap-0.5 font-medium text-brand-fg hover:underline"
                          >
                            {links.consoleLabel} <ExternalLink size={12} />
                          </button>
                          {links.keysUrl && (
                            <button
                              type="button"
                              onClick={() => openExternalUrl(links.keysUrl!)}
                              className="inline-flex items-center gap-0.5 font-medium text-brand-fg hover:underline"
                            >
                              {links.keysLabel || '获取密钥'} <ExternalLink size={12} />
                            </button>
                          )}
                          {links.docsUrl && (
                            <button
                              type="button"
                              onClick={() => openExternalUrl(links.docsUrl!)}
                              className="inline-flex items-center gap-0.5 text-muted hover:text-ink hover:underline"
                            >
                              {links.docsLabel || '接入文档'} <ExternalLink size={11} />
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {vendor.id === 'custom' && (
                      <div className="space-y-1.5">
                        <span className="block text-label text-muted">常用 S3 服务快捷填入（仅填地址，密钥自己填）</span>
                        <div className="flex flex-wrap items-center gap-2">
                          {CUSTOM_S3_PRESETS.map(p => {
                            const selected = activePreset?.id === p.id;
                            return (
                              <button
                                key={p.id}
                                type="button"
                                onClick={() => setDraft({
                                  ...draft,
                                  endpoint: p.endpoint,
                                  region: p.region,
                                  forcePathStyle: p.forcePathStyle,
                                  customPresetId: p.id,
                                  name: draft.id ? draft.name : p.label,
                                })}
                                className={cn(
                                  'inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[12.5px] font-medium transition-colors',
                                  selected
                                    ? 'border-brand/40 bg-brand-soft text-brand-fg'
                                    : 'border-line bg-surface text-secondary hover:border-brand/30 hover:text-ink',
                                )}
                              >
                                {p.label} <ArrowRight size={11} />
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="grid gap-3.5 sm:grid-cols-2">
                      <label className="space-y-1.5">
                        <span className="block text-label font-medium text-secondary">Bucket 名称</span>
                        <input
                          value={draft.bucket}
                          onChange={e => setDraft({ ...draft, bucket: e.target.value })}
                          placeholder={vendor.defaultBucketHint}
                          className="h-9 w-full rounded-[10px] border border-line bg-surface px-3 font-mono text-[13px] text-ink outline-none focus:border-brand"
                        />
                      </label>
                      <label className="space-y-1.5">
                        <span className="block text-label font-medium text-secondary">地域 (Region)</span>
                        <input
                          value={draft.region}
                          onChange={e => setDraft({ ...draft, region: e.target.value })}
                          placeholder="例如 ap-guangzhou"
                          className="h-9 w-full rounded-[10px] border border-line bg-surface px-3 font-mono text-[13px] text-ink outline-none focus:border-brand"
                        />
                      </label>
                    </div>

                    <label className="block space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="block text-label font-medium text-secondary">服务地址 (Endpoint)</span>
                        {links && (
                          <button
                            type="button"
                            onClick={() => openExternalUrl(links.consoleUrl)}
                            className="inline-flex items-center gap-0.5 text-label text-brand-fg hover:underline"
                          >
                            去控制台复制地址 <ExternalLink size={11} />
                          </button>
                        )}
                      </div>
                      <input
                        value={draft.endpoint}
                        onChange={e => setDraft({ ...draft, endpoint: e.target.value })}
                        placeholder={vendor.endpointPlaceholder}
                        className="h-9 w-full rounded-[10px] border border-line bg-surface px-3 font-mono text-[13px] text-ink outline-none focus:border-brand"
                      />
                    </label>

                    <div className="grid gap-3.5 sm:grid-cols-2">
                      <label className="space-y-1.5">
                        <span className="block text-label font-medium text-secondary">Access Key ID</span>
                        <input
                          type="password"
                          autoComplete="off"
                          value={draft.accessKeyId}
                          onChange={e => setDraft({ ...draft, accessKeyId: e.target.value })}
                          placeholder={draft.credentialsConfigured ? '已加密保存，留空不变' : '填入 Access Key ID'}
                          className="h-9 w-full rounded-[10px] border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-brand"
                        />
                      </label>
                      <label className="space-y-1.5">
                        <span className="block text-label font-medium text-secondary">Secret Access Key</span>
                        <input
                          type="password"
                          autoComplete="new-password"
                          value={draft.secretAccessKey}
                          onChange={e => setDraft({ ...draft, secretAccessKey: e.target.value })}
                          placeholder={draft.credentialsConfigured ? '已加密保存，留空不变' : '填入 Secret Key'}
                          className="h-9 w-full rounded-[10px] border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-brand"
                        />
                      </label>
                    </div>

                    <details className="rounded-xl border border-line/70 bg-subtle/30 px-3 py-2">
                      <summary className="cursor-pointer text-label font-medium text-secondary">高级连接选项（通常无需修改）</summary>
                      <div className="mt-2.5 space-y-2">
                        <label className="flex cursor-pointer items-center justify-between text-body-sm text-secondary">
                          <span>使用 Path Style（MinIO / 部分 S3 服务需要开启）</span>
                          <input
                            type="checkbox"
                            checked={draft.forcePathStyle}
                            onChange={e => setDraft({ ...draft, forcePathStyle: e.target.checked })}
                            className="h-4 w-4 accent-current"
                          />
                        </label>
                      </div>
                    </details>

                    <p className="rounded-xl bg-subtle/50 px-3 py-2 text-caption leading-relaxed text-muted">
                      {guidance} 密钥仅加密保存在服务端凭据库，不会回传到界面明文显示。
                    </p>
                  </div>
                );
              })()
            )}

            {formError && (
              <div className="flex items-start gap-2 rounded-xl bg-danger-soft px-3 py-2.5 text-body-sm leading-relaxed text-danger">
                <AlertCircle size={15} className="mt-0.5 shrink-0" />
                <span className="break-all">{formError}</span>
              </div>
            )}
            {formStage && (
              <div className="flex items-center gap-2 text-body-sm text-muted">
                <Loader2 size={14} className="animate-spin" />
                <span>{formStage}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3.5">
              <button type="button" disabled={formSaving} onClick={() => setDialogOpen(false)} className="mc-btn mc-btn-secondary">
                取消
              </button>
              <div className="flex items-center gap-2">
                <button type="button" disabled={formSaving || !canManageInstance} onClick={() => void saveAndTestDraft(false)} className="mc-btn mc-btn-secondary">
                  <Check size={14} />
                  <span>保存并测试</span>
                </button>
                {(!providers.find(pr => pr.id === draft.id)?.isDefault) && (
                  <button type="button" disabled={formSaving || !canManageInstance} onClick={() => void saveAndTestDraft(true)} className="mc-btn mc-btn-primary">
                    {formSaving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                    <span>{draft.kind === 'local' && !draft.id ? '保存并设为默认' : '保存并设为默认'}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}
