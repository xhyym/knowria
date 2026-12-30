import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync, copyFileSync, chmodSync } from 'node:fs';
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { loadEnvConfig } from '../env.ts';
import type { PluginRuntimeInfo } from '../plugins/types.ts';

const MAX_STDIO_CHARS = 32_000;
const MAX_SINGLE_OUTPUT_BYTES = 25 * 1024 * 1024;
const MAX_TOTAL_OUTPUT_BYTES = 100 * 1024 * 1024;
const MAX_OUTPUT_FILES = 20;

const OUTPUT_EXTENSION_WHITELIST = new Set([
  '.docx', '.xlsx', '.pptx', '.pdf', '.csv', '.tsv', '.txt', '.md', '.markdown', '.json', '.png', '.jpg', '.jpeg', '.zip', '.html',
]);

export interface SandboxInputFile {
  fileName: string;
  bytes: Uint8Array;
}

export interface SandboxOutputFile {
  fileName: string;
  bytes: Uint8Array;
}

export interface SandboxRunResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  aborted: boolean;
  durationMs: number;
  stdout: string;
  stderr: string;
  osSandboxUsed: boolean;
  outputs: SandboxOutputFile[];
  skippedOutputs: string[];
}

export interface SandboxRunOptions {
  workspaceId: string;
  threadId: string;
  language: 'js' | 'python';
  code: string;
  timeoutSeconds?: number;
  inputFiles?: SandboxInputFile[];
  signal?: AbortSignal;
}

let runtimeInfoCache: Promise<PluginRuntimeInfo> | null = null;

export function detectSandboxEnvironment(): Promise<PluginRuntimeInfo> {
  if (!runtimeInfoCache) {
    runtimeInfoCache = Promise.resolve().then(() => {
      const sandboxExec = process.platform === 'darwin' && existsSync('/usr/bin/sandbox-exec');
      let pythonAvailable = false;
      let pythonVersion: string | undefined;
      const candidates = [
        'python3',
        '/opt/homebrew/bin/python3',
        '/usr/local/bin/python3',
        '/usr/bin/python3',
      ];
      for (const candidate of candidates) {
        try {
          const res = spawnSync(candidate, ['-I', '-B', '-c', 'import sys; print(f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}")'], {
            timeout: 3000,
            env: { PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin' },
            stdio: ['ignore', 'pipe', 'ignore'],
            encoding: 'utf8',
          });
          if (res.status === 0 && res.stdout && /^\d+\.\d+/.test(res.stdout.trim())) {
            pythonAvailable = true;
            pythonVersion = res.stdout.trim();
            break;
          }
        } catch { /* try next */ }
      }
      return {
        jsAvailable: true,
        pythonAvailable,
        ...(pythonVersion ? { pythonVersion } : {}),
        osSandboxAvailable: sandboxExec,
        osSandboxKind: sandboxExec ? ('sandbox-exec' as const) : ('none' as const),
      };
    });
  }
  return runtimeInfoCache;
}

function resolveRuntimeDir(): string {
  const candidates: string[] = [];
  if (process.env.KNOWRIA_SANDBOX_RUNTIME_DIR) candidates.push(process.env.KNOWRIA_SANDBOX_RUNTIME_DIR);
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    // 源码模式：src/server/sandbox/runtime；打包模式（out/main/runtime）：runner 位于 out/main 分包下，向上最多查 2 级
    candidates.push(join(here, 'runtime'));
    candidates.push(join(dirname(here), 'runtime'));
    candidates.push(join(dirname(dirname(here)), 'runtime'));
  } catch { /* ignore */ }
  candidates.push(resolve(process.cwd(), 'src/server/sandbox/runtime'));
  candidates.push(resolve(process.cwd(), 'out/main/runtime'));
  const expanded: string[] = [];
  for (const dir of candidates) {
    expanded.push(dir);
    if (dir.includes('.asar')) expanded.push(dir.replace(/\.asar(?=[\\/])/u, '.asar.unpacked'));
  }
  for (const dir of expanded) {
    if (existsSync(join(dir, 'bridge.cjs')) && existsSync(join(dir, 'sandbox-libs.cjs'))) {
      return realpathSync(dir);
    }
  }
  throw new Error('找不到沙箱运行时文件（bridge.cjs / sandbox-libs.cjs），请确认桌面端构建已包含沙箱运行时');
}

function escapeSbPath(value: string): string {
  return value.replace(/\\/gu, '\\\\').replace(/"/gu, '\\"');
}

function sanitizeSegment(value: string, fallback: string): string {
  const clean = value.replace(/[^a-zA-Z0-9_-]/gu, '').slice(0, 80);
  return clean || fallback;
}

/** 清理文件名，防止路径逃逸与隐藏文件污染，保证 basename 安全。 */
export function sanitizeSandboxFileName(name: string): string {
  const base = name.replace(/\\/gu, '/').split('/').pop() ?? '';
  const withoutControl = base.replace(/[\u0000-\u001f\u007f]/gu, '').trim();
  const clean = withoutControl.replace(/[<>:"|?*]/gu, '_').slice(0, 120);
  if (!clean || clean === '.' || clean === '..' || clean.startsWith('.')) return `file-${Date.now()}.txt`;
  return clean;
}

function snapshotDirFiles(dir: string): Map<string, { size: number; mtimeMs: number }> {
  const out = new Map<string, { size: number; mtimeMs: number }>();
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (entry.startsWith('.')) continue;
    const full = join(dir, entry);
    try {
      const st = statSync(full);
      if (st.isFile()) out.set(entry, { size: st.size, mtimeMs: st.mtimeMs });
    } catch { /* ignore */ }
  }
  return out;
}

/** 将二进制字节编码为 Python/JS 通用安全的 Node 权限模型可读路径 */
function isPathInside(child: string, parent: string): boolean {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

export async function runInSandbox(options: SandboxRunOptions): Promise<SandboxRunResult> {
  const runtime = await detectSandboxEnvironment();
  if (options.language === 'python' && !runtime.pythonAvailable) {
    throw new Error('当前电脑未检测到可用的 Python 3 环境，请改用 JS（language: "js"）执行脚本');
  }
  const cleanWorkspace = sanitizeSegment(options.workspaceId, 'default');
  const cleanThread = sanitizeSegment(options.threadId, 'default-thread');
  const envConfig = loadEnvConfig();
  const storageRoot = realpathSync(resolve(process.cwd(), envConfig.storageRoot));
  const sandboxDir = join(storageRoot, '.sandboxes', cleanWorkspace, cleanThread);
  const workDir = join(sandboxDir, 'work');
  const inputsDir = join(sandboxDir, 'inputs');
  const outputsDir = join(sandboxDir, 'outputs');
  const tmpDir = join(sandboxDir, 'tmp');

  for (const dir of [sandboxDir, workDir, inputsDir, outputsDir, tmpDir]) {
    mkdirSync(dir, { recursive: true });
  }

  // 同步本轮输入文件到 inputs/（同名且大小一致则跳过，减少磁盘写入）
  const usedInputNames = new Set<string>();
  for (const input of options.inputFiles ?? []) {
    let name = sanitizeSandboxFileName(input.fileName);
    let counter = 2;
    while (usedInputNames.has(name)) {
      const ext = extname(name);
      name = `${name.slice(0, 100)}-${counter++}${ext}`;
    }
    usedInputNames.add(name);
    const dest = join(inputsDir, name);
    try {
      if (existsSync(dest) && statSync(dest).size === input.bytes.byteLength) continue;
      writeFileSync(dest, input.bytes);
    } catch { /* ignore single file write failure */ }
  }

  // 共享运行时放在沙箱目录之外：仅在缺失或文件变化时写入，并用临时文件原子覆盖避免并发竞态
  mkdirSync(join(storageRoot, '.sandboxes', '.runtime'), { recursive: true });
  const sharedRuntimeDir = realpathSync(join(storageRoot, '.sandboxes', '.runtime'));
  const sourceRuntimeDir = resolveRuntimeDir();
  for (const runtimeFile of ['bridge.cjs', 'sandbox-libs.cjs']) {
    const src = join(sourceRuntimeDir, runtimeFile);
    const dst = join(sharedRuntimeDir, runtimeFile);
    let needCopy = true;
    try {
      const srcSt = statSync(src);
      const dstSt = statSync(dst);
      if (srcSt.size === dstSt.size && dstSt.mtimeMs >= srcSt.mtimeMs) needCopy = false;
    } catch { /* need copy */ }
    if (needCopy) {
      const tmpDst = join(sharedRuntimeDir, `.${runtimeFile}.${process.pid}.${Date.now()}.tmp`);
      copyFileSync(src, tmpDst);
      try {
        // 用 rename 覆盖减少并发读到半截文件的风险
        const { renameSync } = await import('node:fs');
        renameSync(tmpDst, dst);
      } catch {
        try { rmSync(tmpDst, { force: true }); } catch { /* ignore */ }
      }
    }
  }
  const bridgePath = realpathSync(join(sharedRuntimeDir, 'bridge.cjs'));

  // 写出用户代码
  const isJs = options.language === 'js';
  const scriptExt = isJs ? '.mjs' : '.py';
  const scriptPath = join(workDir, `.script-${process.pid}-${Date.now()}${scriptExt}`);
  writeFileSync(scriptPath, options.code, 'utf8');

  // 最小化环境变量：绝不继承主进程任何密钥或 KNOWRIA_* 配置
  const isElectron = Boolean(process.versions.electron);
  const cleanEnv: Record<string, string> = {
    PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin',
    HOME: sandboxDir,
    TMPDIR: tmpDir,
    TMP: tmpDir,
    TEMP: tmpDir,
    LANG: 'zh_CN.UTF-8',
    LC_ALL: 'zh_CN.UTF-8',
    PYTHONIOENCODING: 'utf-8',
  };
  if (isJs && isElectron) cleanEnv.ELECTRON_RUN_AS_NODE = '1';

  let args: string[];
  if (isJs) {
    args = [
      '--permission',
      `--allow-fs-read=${sandboxDir}`,
      `--allow-fs-read=${sharedRuntimeDir}`,
      `--allow-fs-write=${sandboxDir}`,
      '--require', bridgePath,
      scriptPath,
    ];
  } else {
    args = ['-I', '-B', '-u', scriptPath];
  }

  // 外层 Seatbelt（macOS）：断网 + 禁写沙箱外 + Python 采用默认拒绝读取白名单防止越权读宿主机/跨空间文件
  let osSandboxUsed = false;
  let profilePath: string | null = null;
  const executable = isJs ? process.execPath : 'python3';
  let spawnCommand = executable;
  let spawnArgs = args;

  if (runtime.osSandboxAvailable) {
    const profileLines: string[] = [
      '(version 1)',
      '(allow default)',
      '(deny network*)',
      `(deny file-write* (require-not (require-any (subpath "${escapeSbPath(sandboxDir)}") (literal "/dev/null") (subpath "/dev/fd"))))`,
    ];

    if (isJs) {
      // JS 另有 Node --permission 严格限制 fs-read/fs-write，这里再兜底禁止直接读数据库与凭据文件
      const dbReal = resolve(process.cwd(), envConfig.dbPath);
      const credReal = resolve(process.cwd(), envConfig.credentialStorePath);
      for (const f of [dbReal, `${dbReal}-wal`, `${dbReal}-shm`, credReal, `${credReal}.key`, resolve(process.cwd(), '.env'), resolve(process.cwd(), '.env.local')]) {
        if (isPathInside(sandboxDir, f) || isPathInside(f, sandboxDir)) continue;
        let resolvedPath = f;
        try { resolvedPath = realpathSync(f); } catch { /* keep unresolved */ }
        profileLines.push(`(deny file-read* file-write* (literal "${escapeSbPath(resolvedPath)}"))`);
      }
    } else {
      // Python 没有语言级 fs 权限模型：改用默认拒绝 file-read-data，仅白名单放行系统运行库与当前 sandboxDir
      const allowedReadSubpaths = [
        '/System',
        '/usr',
        '/bin',
        '/sbin',
        '/opt/homebrew',
        '/Library/Frameworks',
        '/Library/Developer',
        '/Library/Apple',
        '/Applications/Xcode.app',
        '/private/etc',
        '/private/var/db',
        '/dev',
        sandboxDir,
      ];
      profileLines.push('(deny file-read-data)');
      profileLines.push('(allow file-read-data (literal "/"))');
      for (const sub of allowedReadSubpaths) {
        profileLines.push(`(allow file-read-data (subpath "${escapeSbPath(sub)}"))`);
      }
    }

    profileLines.push('');
    // 每次运行独立 profile 文件，彻底消除多会话并发覆写共享 profile.sb 的竞态
    profilePath = join(workDir, `.profile-${process.pid}-${Date.now()}.sb`);
    writeFileSync(profilePath, profileLines.join('\n'), 'utf8');
    chmodSync(profilePath, 0o600);
    spawnCommand = '/usr/bin/sandbox-exec';
    spawnArgs = ['-f', profilePath, '--', executable, ...args];
    osSandboxUsed = true;
  }

  // 超时秒数限制
  const timeoutMs = Math.max(5, Math.min(120, Math.round(options.timeoutSeconds ?? 30))) * 1000;
  const beforeOutputs = snapshotDirFiles(outputsDir);
  const startedAt = performance.now();

  const { exitCode, signal, timedOut, aborted, stdout, stderr } = await new Promise<{
    exitCode: number | null;
    signal: NodeJS.Signals | null;
    timedOut: boolean;
    aborted: boolean;
    stdout: string;
    stderr: string;
  }>((resolvePromise, rejectPromise) => {
    let child;
    try {
      child = spawn(spawnCommand, spawnArgs, {
        cwd: sandboxDir,
        env: cleanEnv,
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (error) {
      rejectPromise(error);
      return;
    }

    let outBuf = '';
    let errBuf = '';
    let wasTimedOut = false;
    let wasAborted = false;
    let finished = false;

    const killGroup = () => {
      if (child.pid && process.platform !== 'win32') {
        try { process.kill(-child.pid, 'SIGKILL'); return; } catch { /* fallback */ }
      }
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
    };

    const timer = setTimeout(() => {
      wasTimedOut = true;
      killGroup();
    }, timeoutMs);

    const onAbort = () => {
      wasAborted = true;
      killGroup();
    };
    if (options.signal) {
      if (options.signal.aborted) onAbort();
      else options.signal.addEventListener('abort', onAbort, { once: true });
    }

    const cleanup = () => {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
    };

    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      if (outBuf.length < MAX_STDIO_CHARS * 2) outBuf += chunk;
    });
    child.stderr?.on('data', (chunk: string) => {
      if (errBuf.length < MAX_STDIO_CHARS * 2) errBuf += chunk;
    });
    child.on('error', (err) => {
      if (finished) return;
      finished = true;
      cleanup();
      rejectPromise(err);
    });
    child.on('close', (code, sig) => {
      if (finished) return;
      finished = true;
      cleanup();
      // 若脚本派生后台孙进程仍持有管道，close 已触发即继续；给 outputs 写盘一点点落盘余量
      resolvePromise({
        exitCode: code,
        signal: sig,
        timedOut: wasTimedOut,
        aborted: wasAborted,
        stdout: outBuf.length > MAX_STDIO_CHARS ? `${outBuf.slice(0, MAX_STDIO_CHARS)}\n...[stdout 超过 32 KiB，已截断]` : outBuf,
        stderr: errBuf.length > MAX_STDIO_CHARS ? `${errBuf.slice(0, MAX_STDIO_CHARS)}\n...[stderr 超过 32 KiB，已截断]` : errBuf,
      });
    });
  });

  const durationMs = Math.round(performance.now() - startedAt);
  // 清理脚本文件与本次临时 Seatbelt profile
  try { rmSync(scriptPath, { force: true }); } catch { /* ignore */ }
  if (profilePath) {
    try { rmSync(profilePath, { force: true }); } catch { /* ignore */ }
  }

  // 收集 outputs/ 新增或变更的文件（不入 outputs 子目录，仅收顶层文件，防止嵌套炸弹）
  const afterOutputs = snapshotDirFiles(outputsDir);
  const outputs: SandboxOutputFile[] = [];
  const skippedOutputs: string[] = [];
  let totalBytes = 0;

  for (const [entry, meta] of afterOutputs) {
    const prev = beforeOutputs.get(entry);
    if (prev && prev.size === meta.size && Math.abs(prev.mtimeMs - meta.mtimeMs) < 2) continue;
    const safeName = sanitizeSandboxFileName(entry);
    const ext = extname(safeName).toLowerCase();
    if (!OUTPUT_EXTENSION_WHITELIST.has(ext)) {
      skippedOutputs.push(`${safeName}（格式不在允许交付类型内）`);
      continue;
    }
    if (meta.size <= 0 || meta.size > MAX_SINGLE_OUTPUT_BYTES) {
      skippedOutputs.push(`${safeName}（大小 ${Math.round(meta.size / 1024)} KB 超出 0–25MB 交付限制）`);
      continue;
    }
    if (outputs.length >= MAX_OUTPUT_FILES || totalBytes + meta.size > MAX_TOTAL_OUTPUT_BYTES) {
      skippedOutputs.push(`${safeName}（超出单次最多交付 ${MAX_OUTPUT_FILES} 个文件 / 100MB 上限）`);
      continue;
    }
    const full = join(outputsDir, safeName);
    try {
      // 防符号链接逃逸：确认 realpath 仍在 outputsDir 内
      const realOut = realpathSync(full);
      const realBase = realpathSync(outputsDir);
      if (!isPathInside(realOut, realBase)) {
        skippedOutputs.push(`${safeName}（非法链接路径）`);
        continue;
      }
      const bytes = readFileSync(realOut);
      totalBytes += bytes.byteLength;
      outputs.push({ fileName: safeName, bytes });
    } catch {
      skippedOutputs.push(`${safeName}（读取失败）`);
    }
  }

  return {
    exitCode,
    signal,
    timedOut,
    aborted,
    durationMs,
    stdout,
    stderr,
    osSandboxUsed,
    outputs,
    skippedOutputs,
  };
}

export function sha256OfBytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}
