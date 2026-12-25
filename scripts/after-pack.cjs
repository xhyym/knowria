const path = require('node:path');
const { pathToFileURL } = require('node:url');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  // 配置了 Apple 开发者证书时由 electron-builder 官方签名与公证流程处理，不介入
  if (process.env.KNOWRIA_MAC_SIGN_IDENTITY?.trim()) return;

  const appName = `${context.packager.appInfo.productFilename}.app`;
  const appPath = path.join(context.appOutDir, appName);

  // 先执行 fuses（若配置了），保证签名覆盖最终二进制
  if (context.packager.config?.electronFuses) {
    await context.packager.doAddElectronFuses(context);
  }

  const scriptUrl = pathToFileURL(path.join(__dirname, 'macos-adhoc-resign.mjs')).href;
  const { resignMacAppAdHoc } = await import(scriptUrl);
  console.log(`[afterPack] 未配置 Apple 开发者证书，对 ${appName} 执行完整 ad-hoc 重签…`);
  resignMacAppAdHoc(appPath);
  console.log(`[afterPack] ad-hoc 重签完成，已通过 codesign --verify --deep --strict 严格校验。`);
};
