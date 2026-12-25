import { cp, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const packageArguments = process.argv.slice(2);
let requestedExitCode = 0;
process.on('SIGINT', () => {
  requestedExitCode = 130;
});
process.on('SIGTERM', () => {
  requestedExitCode = 143;
});
const requestedPlatforms = [
  ...(packageArguments.includes('--mac') ? ['darwin'] : []),
  ...(packageArguments.includes('--win') ? ['win32'] : []),
  ...(packageArguments.includes('--linux') ? ['linux'] : []),
];
if (requestedPlatforms.length > 1) throw new Error('一次桌面打包只能指定一个目标平台。');

const platform = requestedPlatforms[0] ?? process.platform;
const architecture = packageArguments.includes('--arm64')
  ? 'arm64'
  : packageArguments.includes('--ia32') ? 'ia32' : packageArguments.includes('--x64') ? 'x64' : process.arch;

function runCommand(command, argumentsList) {
  const result = spawnSync(command, argumentsList, { stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.error) throw new Error(`执行 ${command} 失败。`, { cause: result.error });
  if (result.status !== 0 || requestedExitCode !== 0) {
    throw new Error(`${command} 退出码为 ${requestedExitCode || result.status || '未知'}。`);
  }
}

runCommand('npm', ['run', 'build:desktop']);
runCommand(process.execPath, ['scripts/generate-desktop-icons.mjs']);
if (platform === 'darwin' && !process.env.KNOWRIA_MAC_SIGN_IDENTITY?.trim()) {
  runCommand(process.execPath, ['scripts/mac-open-helper.mjs']);
}
runCommand(process.execPath, [
  'scripts/prepare-desktop-native-deps.mjs', `--platform=${platform}`, `--arch=${architecture}`,
]);

const projectDirectory = process.cwd();
const nativeStagingDirectory = path.join(projectDirectory, '.desktop-native-deps', `${platform}-${architecture}`, 'node_modules', '@napi-rs');
const nativeModulesDirectory = path.join(projectDirectory, 'node_modules', '@napi-rs');
const backupDirectory = path.join(projectDirectory, '.desktop-native-deps', `${platform}-${architecture}`, 'host-backup');
const nativePackagePrefixes = ['canvas-', 'keyring-'];
const existingNativePackages = (await readdir(nativeModulesDirectory, { withFileTypes: true }))
  .filter(entry => entry.isDirectory() && nativePackagePrefixes.some(prefix => entry.name.startsWith(prefix)))
  .map(entry => entry.name);

await rm(backupDirectory, { recursive: true, force: true });
let nativeDependenciesSwapped = false;
try {
  // 先完整备份宿主模块，再替换目录，避免备份失败时破坏开发依赖。
  for (const packageName of existingNativePackages) {
    await cp(path.join(nativeModulesDirectory, packageName), path.join(backupDirectory, packageName), { recursive: true });
  }

  nativeDependenciesSwapped = true;
  for (const packageName of existingNativePackages) {
    await rm(path.join(nativeModulesDirectory, packageName), { recursive: true, force: true });
  }

  // electron-builder 依据 node_modules 收集运行依赖，因此构建期间临时放入目标平台二进制。
  const targetNativePackages = await readdir(nativeStagingDirectory, { withFileTypes: true });
  for (const entry of targetNativePackages) {
    if (!entry.isDirectory()) continue;
    await cp(path.join(nativeStagingDirectory, entry.name), path.join(nativeModulesDirectory, entry.name), { recursive: true });
  }

  runCommand(process.execPath, [
    'node_modules/electron-builder/cli.js', '--config', 'electron-builder.config.cjs', ...packageArguments,
  ]);
  runCommand(process.execPath, ['scripts/verify-desktop-native-package.mjs', platform, architecture]);
} finally {
  if (nativeDependenciesSwapped) {
    for (const entry of await readdir(nativeModulesDirectory, { withFileTypes: true })) {
      if (entry.isDirectory() && nativePackagePrefixes.some(prefix => entry.name.startsWith(prefix))) {
        await rm(path.join(nativeModulesDirectory, entry.name), { recursive: true, force: true });
      }
    }
    for (const packageName of existingNativePackages) {
      await cp(path.join(backupDirectory, packageName), path.join(nativeModulesDirectory, packageName), { recursive: true });
    }
    await rm(backupDirectory, { recursive: true, force: true });
  }
}
