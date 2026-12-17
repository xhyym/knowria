import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import asar from '@electron/asar';

const projectDirectory = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const [platform, architecture] = process.argv.slice(2);
const platformSuffix = {
  'darwin-arm64': 'darwin-arm64',
  'darwin-x64': 'darwin-x64',
  'linux-arm64': 'linux-arm64-gnu',
  'linux-x64': 'linux-x64-gnu',
  'win32-arm64': 'win32-arm64-msvc',
  'win32-x64': 'win32-x64-msvc',
}[`${platform}-${architecture}`];

if (!platformSuffix) throw new Error(`桌面原生模块校验不支持目标 ${platform}-${architecture}。`);

const appArchivePath = platform === 'darwin'
  ? path.join(projectDirectory, `release/mac-${architecture}/Knowria.app/Contents/Resources/app.asar`)
  : path.join(projectDirectory, `release/${platform === 'win32' ? 'win' : 'linux'}${architecture === 'x64' ? '' : `-${architecture}`}-unpacked/resources/app.asar`);
const archivedFiles = asar.listPackage(appArchivePath);
const nativePackages = ['canvas', 'keyring'];

function readBinaryArchitecture(binary) {
  if (binary.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46]))) {
    return binary.readUInt16LE(18) === 62 ? 'x64' : binary.readUInt16LE(18) === 183 ? 'arm64' : 'unknown';
  }

  if (binary.subarray(0, 2).toString() === 'MZ') {
    const peHeaderOffset = binary.readUInt32LE(0x3c);
    if (binary.subarray(peHeaderOffset, peHeaderOffset + 4).toString() !== 'PE\0\0') return 'unknown';
    const machine = binary.readUInt16LE(peHeaderOffset + 4);
    return machine === 0x8664 ? 'x64' : machine === 0xaa64 ? 'arm64' : 'unknown';
  }

  const magic = binary.readUInt32LE(0);
  if (magic === 0xfeedfacf || magic === 0xcffaedfe) {
    const cpuType = binary.readUInt32LE(4);
    return cpuType === 0x01000007 ? 'x64' : cpuType === 0x0100000c ? 'arm64' : 'unknown';
  }
  return 'unknown';
}

for (const packageName of nativePackages) {
  const expectedPackageName = `@napi-rs/${packageName}-${platformSuffix}`;
  const nativeFilePath = `node_modules/${expectedPackageName}/${packageName === 'canvas' ? 'skia' : 'keyring'}.${platformSuffix}.node`;
  if (!archivedFiles.includes(`/${nativeFilePath}`)) {
    throw new Error(`桌面安装包缺少目标平台原生模块 ${expectedPackageName}。`);
  }

  const fileMetadata = asar.statFile(appArchivePath, nativeFilePath);
  if (!fileMetadata.unpacked) throw new Error(`桌面安装包未将原生模块解包到文件系统：${nativeFilePath}`);

  const unpackedFilePath = `${appArchivePath}.unpacked/${nativeFilePath}`;
  const binary = await readFile(unpackedFilePath);
  const actualArchitecture = readBinaryArchitecture(binary);
  if (actualArchitecture !== architecture) {
    throw new Error(`桌面安装包原生模块架构错误：${nativeFilePath} 是 ${actualArchitecture}，预期为 ${architecture}。`);
  }

  for (const archivedFile of archivedFiles) {
    if (!archivedFile.startsWith('/node_modules/@napi-rs/') || !archivedFile.endsWith('.node')) continue;
    if (!archivedFile.includes(`-${platformSuffix}/`)) {
      throw new Error(`桌面安装包包含不匹配的原生模块：${archivedFile}`);
    }
  }
}

console.log(`桌面包原生模块校验通过：${platform}-${architecture}。`);
