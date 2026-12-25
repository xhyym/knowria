import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outDir = path.join(rootDir, 'assets', 'brand', 'generated');
mkdirSync(outDir, { recursive: true });

const helperName = '首次打开Knowria双击我.command';
const helperPath = path.join(outDir, helperName);

// 脚本随 DMG 一起分发，用户挂载 DMG 后可先拖到桌面运行，也可以直接右键 App -> 打开。
// 若运行目录里就有 Knowria.app（直接挂载 DMG 运行时），自动处理 DMG 内的路径（macOS 只读卷，自动定位到 /Applications 或用户目录副本）。
const script = `#!/bin/bash
# Knowria 首次打开放行工具（用于未经过 Apple 公证的第三方安装包）
cd "$(dirname "$0")" || exit 1

APP_NAME="Knowria.app"
TARGET=""

if [ -d "$APP_NAME" ]; then
  # 如果当前目录是只读 DMG 卷，先把 App 复制到「应用程序」目录
  DIR_MOUNT_WRITE_TEST="$(touch .knowria_write_test 2>/dev/null && echo ok)"
  rm -f .knowria_write_test 2>/dev/null
  if [ "$DIR_MOUNT_WRITE_TEST" = "ok" ]; then
    TARGET="$(pwd)/$APP_NAME"
  else
    DEST_DIR="/Applications"
    if [ ! -w "$DEST_DIR" ]; then DEST_DIR="$HOME/Applications"; mkdir -p "$DEST_DIR" 2>/dev/null; fi
    echo "正在把 Knowria 安装到：$DEST_DIR ..."
    rm -rf "$DEST_DIR/$APP_NAME"
    cp -R "$APP_NAME" "$DEST_DIR/$APP_NAME" || { echo "复制失败"; read -r -p "按回车键退出..."; exit 1; }
    TARGET="$DEST_DIR/$APP_NAME"
  fi
elif [ -d "/Applications/$APP_NAME" ]; then
  TARGET="/Applications/$APP_NAME"
fi

if [ -z "$TARGET" ]; then
  echo "没有找到 Knowria.app，请先把 Knowria.app 拖入「应用程序」文件夹后再运行本脚本。"
  read -r -p "按回车键关闭窗口..." _
  exit 1
fi

echo "正在清除 Knowria 的下载隔离标记…"
xattr -cr "$TARGET"
echo "已处理完成！正在为你打开 Knowria…"
open "$TARGET"
sleep 1
exit 0
`;

writeFileSync(helperPath, script, 'utf8');
chmodSync(helperPath, 0o755);
console.log(`已生成 Mac 首次打开放行脚本：${helperPath}`);
