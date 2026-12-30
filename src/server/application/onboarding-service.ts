import { spawnSync } from 'node:child_process';
import { mkdir, writeFile, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
// @ts-ignore
import type { OnboardingEnvironmentSnapshot, OnboardingStatus } from '../../shared/contracts.ts';
// @ts-ignore
import { settingsRepository, storageProviderRepository, storageMigrationRepository } from '../repositories/index.ts';
// @ts-ignore
import { loadEnvConfig } from '../env.ts';
// @ts-ignore
import { getCredentialStoreKind } from '../credential-store.ts';
// @ts-ignore
import { detectSandboxEnvironment } from '../sandbox/runner.ts';
// @ts-ignore
import { findSofficeExecutable } from './office-render-service.ts';
// @ts-ignore
import { checkStorageProviderHealth, listPublicStorageProviders } from './storage-provider-service.ts';
// @ts-ignore
import type { RequestContext } from './access-control-service.ts';

function keyForUser(userId: string): string {
  return `onboarding_settings:${userId || 'local-user'}`;
}

const GLOBAL_FIRST_RUN_KEY = 'onboarding_first_run_v1';

export async function readOnboardingStatus(userId: string): Promise<OnboardingStatus> {
  try {
    const raw = await settingsRepository.readAppSettingDoc(keyForUser(userId));
    if (raw && typeof raw === 'object') {
      const doc = raw as Record<string, unknown>;
      return {
        completed: doc.completed === true,
        skipped: doc.skipped === true,
        ...(typeof doc.completedAt === 'string' ? { completedAt: doc.completedAt } : {}),
        ...(typeof doc.updatedAt === 'string' ? { updatedAt: doc.updatedAt } : {}),
      };
    }
  } catch { /* fallback to default */ }
  return { completed: false, skipped: false };
}

export async function saveOnboardingStatus(
  userId: string,
  input: { completed?: boolean; skipped?: boolean },
  canUpdateGlobal = false,
): Promise<OnboardingStatus> {
  const current = await readOnboardingStatus(userId);
  const completed = typeof input.completed === 'boolean' ? input.completed : current.completed;
  const skipped = typeof input.skipped === 'boolean' ? input.skipped : current.skipped;
  const now = new Date().toISOString();
  const next: OnboardingStatus = {
    completed,
    skipped,
    ...(completed ? { completedAt: current.completedAt || now } : {}),
    updatedAt: now,
  };
  await settingsRepository.saveAppSettingDoc(keyForUser(userId), next);
  if (canUpdateGlobal && (completed || skipped)) {
    try { await settingsRepository.saveAppSettingDoc(GLOBAL_FIRST_RUN_KEY, { completed, skipped, updatedAt: now }); } catch { /* ignore */ }
  }
  return next;
}

/** 判断桌面/首次启动是否需要弹出独立的系统级引导窗口（非实例管理员无需触发实例初始化引导） */
export async function shouldShowFirstRunOnboarding(userId = 'local-user', isInstanceAdmin = true): Promise<boolean> {
  try {
    if (!isInstanceAdmin) return false;

    // 1. 已配置对话模型的老用户永不弹
    const { readEffectiveModelSettings } = await import('./model-config-service.ts');
    const chat = await readEffectiveModelSettings();
    if (chat.chat?.baseUrl?.trim() && chat.chat?.model?.trim()) return false;

    // 2. 已标记过完成或跳过则不自动弹
    const flag = await settingsRepository.readAppSettingDoc(GLOBAL_FIRST_RUN_KEY) as Record<string, unknown> | undefined;
    if (flag && (flag.completed === true || flag.skipped === true)) return false;

    // 3. 若当前用户或默认本地用户曾单独标记过也尊重
    const userStatus = await readOnboardingStatus(userId);
    if (userStatus.completed || userStatus.skipped) return false;
    if (userId !== 'local-user') {
      const localUser = await readOnboardingStatus('local-user');
      if (localUser.completed || localUser.skipped) return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function checkLocalStorageWritable(rootPath: string): Promise<{ writable: boolean; message: string }> {
  const abs = resolve(rootPath);
  const probeFile = join(abs, `.knowria-write-probe-${randomUUID()}.tmp`);
  try {
    await mkdir(abs, { recursive: true });
    await writeFile(probeFile, 'ok', { encoding: 'utf8', mode: 0o600 });
    await unlink(probeFile);
    return { writable: true, message: '目录读写正常' };
  } catch (err) {
    try { await unlink(probeFile); } catch { /* ignore */ }
    return { writable: false, message: `目录无法写入：${err instanceof Error ? err.message : '权限不足'}` };
  }
}

function probeFfmpeg(): { ffmpegOk: boolean; ffprobeOk: boolean } {
  const cfg = loadEnvConfig();
  const probe = (bin: string) => {
    try {
      const r = spawnSync(bin, ['-version'], { timeout: 2000, stdio: 'ignore' });
      return r.status === 0;
    } catch { return false; }
  };
  return { ffmpegOk: probe(cfg.ffmpegPath), ffprobeOk: probe(cfg.ffprobePath) };
}

export async function collectEnvironmentSnapshot(context: RequestContext): Promise<OnboardingEnvironmentSnapshot> {
  const canManageInstance = context.isInstanceAdmin === true;
  const envCfg = loadEnvConfig();

  const storagePromise = (async () => {
    if (canManageInstance) {
      try {
        const providers = await listPublicStorageProviders();
        const def = providers.find(p => p.isDefault && p.enabled) || providers[0];
        if (def) {
          if (def.kind === 'local') {
            const res = await checkLocalStorageWritable(def.rootPath || envCfg.storageRoot);
            return {
              providerName: def.name,
              kind: 'local' as const,
              pathOrBucket: resolve(def.rootPath || envCfg.storageRoot),
              writable: res.writable,
              message: res.message,
              ...(def.stats ? { fileCount: def.stats.fileCount } : {}),
            };
          }
          // 云存储驱动：调用已有的真实连接健康检查
          try {
            const health = await checkStorageProviderHealth(def.id);
            return {
              providerName: def.name,
              kind: 's3-compatible' as const,
              pathOrBucket: def.bucket ? `${def.bucket}${def.endpoint ? ` · ${def.endpoint}` : ''}` : (def.endpoint || def.name),
              writable: Boolean(health?.available),
              message: health?.message || (health?.available ? '云端存储连接正常' : '云端存储连接失败'),
              ...(def.stats ? { fileCount: def.stats.fileCount } : {}),
            };
          } catch (err) {
            return {
              providerName: def.name,
              kind: 's3-compatible' as const,
              pathOrBucket: def.bucket || def.name,
              writable: false,
              message: err instanceof Error ? err.message : '云端存储检测失败',
            };
          }
        }
      } catch { /* fallback to env storage root */ }
    }
    // 非实例管理员或无 provider 时只展示环境配置的本地目录（不抛 403）
    const abs = resolve(envCfg.storageRoot);
    const res = await checkLocalStorageWritable(abs);
    let fileCount: number | undefined;
    try {
      const providers = await storageProviderRepository.list();
      const def = providers.find(p => p.isDefault);
      if (def) {
        const objects = await storageMigrationRepository.listObjects(def.id);
        fileCount = objects.filter(o => o.status === 'ready').length;
      }
    } catch { /* ignore */ }
    return {
      providerName: '本机文件夹',
      kind: 'local' as const,
      pathOrBucket: abs,
      writable: res.writable,
      message: res.message,
      ...(fileCount !== undefined ? { fileCount } : {}),
    };
  })();

  const credKind = getCredentialStoreKind();
  const sandboxPromise = detectSandboxEnvironment();
  const ffmpegPromise = Promise.resolve().then(probeFfmpeg);
  const sofficePromise = Promise.resolve().then(() => findSofficeExecutable());

  const [storage, sandbox, ffmpeg, soffice] = await Promise.all([storagePromise, sandboxPromise, ffmpegPromise, sofficePromise]);

  return {
    storage,
    credential: {
      available: true,
      label: credKind === 'os-keychain' ? '系统钥匙串保护' : '本地加密文件保护',
      detail: credKind === 'os-keychain' ? 'API 密钥加密保存在系统凭据库中' : 'API 密钥经 AES-256-GCM 加密保存在本机凭据文件',
    },
    sandbox: {
      available: sandbox.osSandboxAvailable || sandbox.jsAvailable,
      label: sandbox.osSandboxAvailable ? '系统级断网沙箱已就绪' : '代码沙箱已启用（执行前确认保护）',
      detail: sandbox.osSandboxAvailable
        ? '脚本在独立沙箱目录与 macOS 内核断网策略下运行'
        : 'JS 权限隔离已开启；脚本执行前会请求你的确认',
      pythonAvailable: sandbox.pythonAvailable,
      ...(sandbox.pythonVersion ? { pythonVersion: sandbox.pythonVersion } : {}),
      osSandboxAvailable: sandbox.osSandboxAvailable,
    },
    ffmpeg: {
      available: ffmpeg.ffmpegOk && ffmpeg.ffprobeOk,
      label: (ffmpeg.ffmpegOk && ffmpeg.ffprobeOk) ? 'FFmpeg 视频解析可用' : '未安装 FFmpeg',
      detail: (ffmpeg.ffmpegOk && ffmpeg.ffprobeOk) ? '支持导入视频文件并提取音轨与画面' : '可选组件 · 不影响 Word、Excel、PPT、PDF 与文本资料',
    },
    libreOffice: {
      available: Boolean(soffice),
      label: soffice ? 'LibreOffice 已安装' : '未安装 LibreOffice',
      detail: soffice ? '可在「设置 → 行为」按需开启原版排版增强' : '可选组件 · 内置纯 Web 预览已完整支持 Office 与 PDF',
    },
    checkedAt: new Date().toISOString(),
  };
}
