import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectDirectory = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const packageLock = JSON.parse(await readFile(path.join(projectDirectory, 'package-lock.json'), 'utf8'));
const argumentsList = process.argv.slice(2);
const platformArgument = argumentsList.find(argument => argument.startsWith('--platform='));
const architectureArgument = argumentsList.find(argument => argument.startsWith('--arch='));
const platform = platformArgument?.split('=')[1];
const architecture = architectureArgument?.split('=')[1];

const supportedTargets = {
  'darwin-arm64': { keyring: 'darwin-arm64', canvas: 'darwin-arm64' },
  'darwin-x64': { keyring: 'darwin-x64', canvas: 'darwin-x64' },
  'linux-arm64': { keyring: 'linux-arm64-gnu', canvas: 'linux-arm64-gnu' },
  'linux-x64': { keyring: 'linux-x64-gnu', canvas: 'linux-x64-gnu' },
  'win32-arm64': { keyring: 'win32-arm64-msvc', canvas: 'win32-arm64-msvc' },
  'win32-x64': { keyring: 'win32-x64-msvc', canvas: 'win32-x64-msvc' },
};

const targetKey = `${platform}-${architecture}`;
const targetPackages = supportedTargets[targetKey];
if (!targetPackages) {
  throw new Error(`桌面原生依赖暂不支持目标平台 ${targetKey}，请使用 macOS/Linux/Windows 的 x64 或 arm64。`);
}

const nativeDependencyRoot = path.join(projectDirectory, '.desktop-native-deps', targetKey);
const stagedNodeModules = path.join(nativeDependencyRoot, 'node_modules');
const tarballDirectory = path.join(nativeDependencyRoot, 'tarballs');
await rm(nativeDependencyRoot, { recursive: true, force: true });
await mkdir(tarballDirectory, { recursive: true });

for (const [dependencyName, platformSuffix] of Object.entries(targetPackages)) {
  const packageName = `@napi-rs/${dependencyName}-${platformSuffix}`;
  const packageVersion = packageLock.packages[`node_modules/@napi-rs/${dependencyName}`]?.version;
  if (!packageVersion) throw new Error(`package-lock.json 中找不到 ${dependencyName} 的固定版本。`);

  const packageDirectory = path.join(stagedNodeModules, ...packageName.split('/'));
  const localInstalledDirectory = path.join(projectDirectory, 'node_modules', ...packageName.split('/'));
  let copiedFromLocal = false;
  if (platform === process.platform && architecture === process.arch) {
    try {
      const localMeta = JSON.parse(await readFile(path.join(localInstalledDirectory, 'package.json'), 'utf8'));
      if (localMeta.name === packageName && localMeta.version === packageVersion) {
        await mkdir(path.dirname(packageDirectory), { recursive: true });
        await cp(localInstalledDirectory, packageDirectory, { recursive: true });
        copiedFromLocal = true;
      }
    } catch {
      // 本地不存在或版本不匹配时回退至 npm pack 下载
    }
  }

  if (!copiedFromLocal) {
    let packedPackages;
    try {
      const output = execFileSync('npm', [
        'pack', `${packageName}@${packageVersion}`, '--json', `--pack-destination=${tarballDirectory}`,
      ], { cwd: projectDirectory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      packedPackages = JSON.parse(output);
    } catch (error) {
      throw new Error(`下载桌面原生依赖 ${packageName}@${packageVersion} 失败。请检查 npm registry 和网络连接。`, { cause: error });
    }

    const archiveName = packedPackages[0]?.filename;
    if (!archiveName) throw new Error(`npm pack 未返回 ${packageName} 的归档文件名。`);
    await mkdir(packageDirectory, { recursive: true });
    try {
      execFileSync('tar', [
        '-xzf', path.join(tarballDirectory, archiveName), '-C', packageDirectory, '--strip-components=1',
      ], { cwd: projectDirectory, stdio: 'pipe' });
    } catch (error) {
      throw new Error(`解压桌面原生依赖 ${packageName} 失败。`, { cause: error });
    }
  }
}

// 在 electron-builder 开始打包前核对包名、锁定版本和原生文件，尽早发现镜像缺包或架构映射错误。
for (const [dependencyName, platformSuffix] of Object.entries(targetPackages)) {
  const packageName = `@napi-rs/${dependencyName}-${platformSuffix}`;
  const packageDirectory = path.join(stagedNodeModules, ...packageName.split('/'));
  const metadata = JSON.parse(await readFile(path.join(packageDirectory, 'package.json'), 'utf8'));
  const binaryName = dependencyName === 'canvas' ? 'skia' : 'keyring';
  const binaryPath = path.join(packageDirectory, `${binaryName}.${platformSuffix}.node`);
  if (metadata.name !== packageName || metadata.version !== packageLock.packages[`node_modules/@napi-rs/${dependencyName}`].version) {
    throw new Error(`桌面原生依赖元信息不匹配：${packageName}。`);
  }
  try {
    await readFile(binaryPath);
  } catch (error) {
    throw new Error(`桌面原生依赖缺少二进制文件：${binaryPath}。`, { cause: error });
  }
}

console.log(`已为 ${targetKey} 准备并核对 keyring 和 canvas 原生模块。`);
