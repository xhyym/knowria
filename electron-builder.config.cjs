const path = require('node:path');

function readUpdateUrl() {
  const configuredUrl = process.env.KNOWRIA_UPDATE_URL?.trim();
  if (!configuredUrl) return undefined;

  let parsedUrl;
  try {
    parsedUrl = new URL(configuredUrl);
  } catch (error) {
    throw new Error('KNOWRIA_UPDATE_URL 必须是有效的 HTTPS 地址。', { cause: error });
  }
  if (parsedUrl.protocol !== 'https:' || parsedUrl.username || parsedUrl.password || parsedUrl.search || parsedUrl.hash) {
    throw new Error('KNOWRIA_UPDATE_URL 仅支持不含凭据、查询参数或片段的 HTTPS 地址。');
  }
  return parsedUrl.href.endsWith('/') ? parsedUrl.href : `${parsedUrl.href}/`;
}

const updateUrl = readUpdateUrl();
const macIdentity = process.env.KNOWRIA_MAC_SIGN_IDENTITY?.trim();
const windowsCertificateFile = process.env.KNOWRIA_WINDOWS_CERTIFICATE_FILE?.trim();
const windowsCertificatePassword = process.env.KNOWRIA_WINDOWS_CERTIFICATE_PASSWORD;
const customElectronDistribution = process.env.KNOWRIA_ELECTRON_DIST?.trim();
const requestedArchitecture = process.argv.includes('--arm64')
  ? 'arm64'
  : process.argv.includes('--ia32')
    ? 'ia32'
    : process.argv.includes('--x64')
      ? 'x64'
      : process.arch;
const requestedPlatforms = [
  ...(process.argv.includes('--mac') ? ['darwin'] : []),
  ...(process.argv.includes('--win') ? ['win32'] : []),
  ...(process.argv.includes('--linux') ? ['linux'] : []),
];
const singleRequestedPlatform = requestedPlatforms.length === 1 ? requestedPlatforms[0] : process.platform;
const useInstalledElectron = singleRequestedPlatform === process.platform;
const nativeDependencyDirectory = path.join(__dirname, '.desktop-native-deps', `${singleRequestedPlatform}-${requestedArchitecture}`, 'node_modules');

module.exports = {
  appId: 'com.knowria.desktop',
  productName: 'Knowria',
  artifactName: '${productName}-${version}-${os}-${arch}.${ext}',
  directories: {
    output: 'release',
    buildResources: path.join(__dirname, 'assets/brand/generated'),
  },
  files: [
    'out/**/*',
    'package.json',
  ],
  ...(customElectronDistribution
    ? { electronDist: path.resolve(customElectronDistribution) }
    : useInstalledElectron ? { electronDist: path.join(__dirname, 'node_modules/electron/dist') } : {}),
  asar: true,
  // 沙箱子进程以 ELECTRON_RUN_AS_NODE 独立运行，不加载 asar 虚拟文件系统补丁，运行时桥文件必须解包到磁盘
  asarUnpack: ['out/main/runtime/**'],
  // N-API 原生模块已按目标平台准备，跨平台打包时不能让宿主机重建覆盖目标模块。
  npmRebuild: false,
  // afterPack 在 DMG/ZIP 打包之前运行；identity:null 禁止 electron-builder 自动挑选本机其它证书导致签名指纹漂移
  afterPack: './scripts/after-pack.cjs',
  ...(singleRequestedPlatform === 'darwin' ? { mac: {
    category: 'public.app-category.productivity',
    target: ['dmg', 'zip'],
    icon: 'assets/brand/generated/knowria-app-icon.icns',
    identity: macIdentity || null,
    ...(macIdentity ? { hardenedRuntime: true, gatekeeperAssess: false, notarize: true } : { hardenedRuntime: false, gatekeeperAssess: false, notarize: false }),
  } } : {}),
  ...(singleRequestedPlatform === 'darwin' ? { dmg: {
    // 有开发者证书时不附带放行脚本；无证书分发时随 DMG 提供一键放行脚本，普通用户双击即可打开
    ...(macIdentity ? {} : {
      contents: [
        { x: 130, y: 220 },
        { x: 410, y: 220, type: 'link', path: '/Applications' },
        { x: 270, y: 370, type: 'file', name: '首次打开Knowria双击我.command', path: 'assets/brand/generated/首次打开Knowria双击我.command' },
      ],
    }),
  } } : {}),
  ...(singleRequestedPlatform === 'win32' ? { win: {
    target: ['nsis'],
    icon: 'assets/brand/generated/knowria-app-icon.ico',
    ...(windowsCertificateFile ? { certificateFile: windowsCertificateFile } : {}),
    ...(windowsCertificatePassword ? { certificatePassword: windowsCertificatePassword } : {}),
  }, nsis: {
    oneClick: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    deleteAppDataOnUninstall: false,
  } } : {}),
  ...(singleRequestedPlatform === 'linux' ? { linux: {
    category: 'Office',
    syncDesktopName: true,
    target: ['AppImage'],
    icon: 'assets/brand/generated',
  } } : {}),
  ...(updateUrl ? { publish: [{ provider: 'generic', url: updateUrl }] } : {}),
};
