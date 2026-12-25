/**
 * electron-builder 未配置 Apple 开发者证书时，不会正确重签 app bundle，
 * 导致主程序残留 Electron 出厂 linker 签名（Info.plist=not bound），在写入新 Resources 后
 * 触发 Gatekeeper `code has no resources but signature indicates they must be present`，
 * 用户看到的是「已损坏，无法打开，应移到废纸篓」，且系统设置里不会出现「仍要打开」。
 *
 * 本脚本负责在未配置开发者证书时，自内向外对所有原生二进制与 Frameworks 及整个 .app 做完整 ad-hoc 重签，
 * 让 Gatekeeper 把应用识别为普通的「未公证应用（身份不明的开发者）」，用户可在系统设置「隐私与安全性」中点「仍要打开」。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export function runCodesign(args) {
  const result = spawnSync('codesign', args, { encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`codesign ${args.join(' ')} 失败：\n${result.stderr || result.stdout}`);
  }
}

function walk(dir, { files = [], dirs = [] } = {}) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      dirs.push(fullPath);
      walk(fullPath, { files, dirs });
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return { files, dirs };
}

function isMachOFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (['.dylib', '.so', '.node'].includes(ext)) return true;
  try {
    const fd = fs.openSync(filePath, 'r');
    const header = Buffer.alloc(4);
    fs.readSync(fd, header, 0, 4, 0);
    fs.closeSync(fd);
    const magic = header.readUInt32BE(0);
    return magic === 0xfeedface || magic === 0xfeedfacf || magic === 0xcafebabe || magic === 0xcefaedfe;
  } catch {
    return false;
  }
}

function signAdHoc(target) {
  runCodesign(['--force', '--sign', '-', '--timestamp=none', target]);
}

/**
 * 对 macOS .app 做从内到外的 ad-hoc 重签，并用 codesign --verify --deep --strict 校验通过。
 */
export function resignMacAppAdHoc(appPath) {
  const contentsDir = path.join(appPath, 'Contents');
  if (!fs.existsSync(contentsDir)) {
    throw new Error(`未找到 macOS 应用目录：${appPath}`);
  }

  // 1. 清除扩展属性与 AppleDouble 隐藏文件（它们会破坏资源 seal）
  spawnSync('xattr', ['-cr', appPath], { stdio: 'inherit' });
  const all = walk(appPath);
  for (const file of all.files) {
    if (path.basename(file).startsWith('._')) {
      fs.rmSync(file, { force: true });
    }
  }

  // 2. 签所有 Mach-O 可执行文件与动态库（含 Helper.app 内的可执行文件、framework 内的 ShipIt 等；
  //    此时外层 bundle 尚未重签，内层先签不会触发父 bundle 资源失效）
  const binaries = all.files.filter(file => isMachOFile(file));
  for (const binary of binaries) {
    signAdHoc(binary);
  }

  // 3. 按路径深度从深到浅签所有 .app 子包（如 Electron Helper (GPU).app）与 .framework（不含顶层 .app 自身）
  const subBundles = all.dirs
    .filter(dir => (dir.endsWith('.app') && dir !== appPath) || dir.endsWith('.framework'))
    .sort((a, b) => b.split(path.sep).length - a.split(path.sep).length);
  for (const bundle of subBundles) {
    signAdHoc(bundle);
  }

  // 4. 最后签外层 .app（重算 Sealed Resources，绑定 Info.plist）
  signAdHoc(appPath);

  // 5. 严格自检：必须 valid on disk，否则打包直接失败，不把坏包发给别人
  runCodesign(['--verify', '--deep', '--strict', appPath]);
}
