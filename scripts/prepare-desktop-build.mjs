import { copyFile, mkdir, writeFile } from 'node:fs/promises';

const mainOutputDirectory = new URL('../out/main/', import.meta.url);
await mkdir(mainOutputDirectory, { recursive: true });
await writeFile(
  new URL('package.json', mainOutputDirectory),
  `${JSON.stringify({ type: 'module' }, null, 2)}\n`,
  'utf8',
);

// 将本机代码沙箱运行时桥与预打包库复制到 out/main/runtime（子进程以 Node 权限模型加载，要求物理文件可读）
const runtimeSourceDir = new URL('../src/server/sandbox/runtime/', import.meta.url);
const runtimeOutputDir = new URL('../out/main/runtime/', import.meta.url);
await mkdir(runtimeOutputDir, { recursive: true });
await copyFile(new URL('bridge.cjs', runtimeSourceDir), new URL('bridge.cjs', runtimeOutputDir));
await copyFile(new URL('sandbox-libs.cjs', runtimeSourceDir), new URL('sandbox-libs.cjs', runtimeOutputDir));
