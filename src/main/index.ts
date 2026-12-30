import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Notification, screen, session, shell, systemPreferences, type IpcMainInvokeEvent } from 'electron';
import electronUpdater from 'electron-updater';
import { randomBytes, randomUUID } from 'node:crypto';
import { appendFile, chmod, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import { MAX_DOCUMENT_UPLOAD_BYTES, SUPPORTED_DOCUMENT_EXTENSIONS, getDocumentMimeType } from '../shared/document-types';
import type { DesktopFilePickerResult, DesktopNavigateTarget, DesktopQuickBarStatus, DesktopSelectedFile, DesktopUpdateState } from '../shared/contracts';

const { autoUpdater } = electronUpdater;
const currentDirectory = fileURLToPath(new URL('.', import.meta.url));
const desktopApiPort = Number(process.env.KNOWRIA_DESKTOP_SERVER_PORT ?? 3880);
const hasSingleInstanceLock = app.requestSingleInstanceLock();
let mainWindow: BrowserWindow | undefined;
let onboardingWindow: BrowserWindow | undefined;
let quickBarWindow: BrowserWindow | undefined;
let quickBarRendererUrl = '';
let quickBarEnabled = true;
let quickBarAccelerator = 'Alt+Space';
let quickBarRegistered = false;
let quickBarPinned = false;
let pendingMainNavigateTarget: DesktopNavigateTarget | undefined;
let apiServer: Server | undefined;
let shutdownStarted = false;
let shutdownCompleted = false;
const selectedDocumentFiles = new Map<string, { path: string; name: string; mimeType: string; sizeBytes: number; selectedAt: number }>();
let updateState: DesktopUpdateState = {
  status: 'unsupported',
  currentVersion: app.getVersion(),
  message: '桌面更新尚未初始化',
};

/** 只接受当前主窗口主框架发起的受限桌面能力请求。 */
function isTrustedRendererRequest(event: IpcMainInvokeEvent): boolean {
  return Boolean(mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents && event.senderFrame === mainWindow.webContents.mainFrame);
}

/** 引导小窗仅允许调用极少量必要 IPC（打开外部文档链接、完成引导）。 */
function isTrustedOnboardingOrMainRequest(event: IpcMainInvokeEvent): boolean {
  if (isTrustedRendererRequest(event)) return true;
  return Boolean(onboardingWindow && !onboardingWindow.isDestroyed() && event.sender === onboardingWindow.webContents && event.senderFrame === onboardingWindow.webContents.mainFrame);
}

/** 快捷浮窗仅允许调用极少量必要 IPC（隐藏、调整高度、固定、跳回主窗口、打开外链）。 */
function isTrustedQuickBarRequest(event: IpcMainInvokeEvent): boolean {
  return Boolean(quickBarWindow && !quickBarWindow.isDestroyed() && event.sender === quickBarWindow.webContents && event.senderFrame === quickBarWindow.webContents.mainFrame);
}

function isTrustedQuickBarOrMainRequest(event: IpcMainInvokeEvent): boolean {
  return isTrustedRendererRequest(event) || isTrustedQuickBarRequest(event);
}

function removeExpiredFileSelections(): void {
  const expiration = Date.now() - 10 * 60 * 1000;
  for (const [fileId, selection] of selectedDocumentFiles) {
    if (selection.selectedAt < expiration) selectedDocumentFiles.delete(fileId);
  }
}

ipcMain.handle('knowria:select-storage-folder', async (event): Promise<{ canceled: boolean; path?: string }> => {
  if (!isTrustedRendererRequest(event)) throw new Error('目录选择请求来源无效');
  const hostWindow = mainWindow && !mainWindow.isDestroyed() ? mainWindow : (onboardingWindow && !onboardingWindow.isDestroyed() ? onboardingWindow : undefined);
  const dialogProps = { properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'> };
  const selection = hostWindow ? await dialog.showOpenDialog(hostWindow, dialogProps) : await dialog.showOpenDialog(dialogProps);
  if (selection.canceled || selection.filePaths.length === 0) return { canceled: true };
  return { canceled: false, path: selection.filePaths[0]! };
});

ipcMain.handle('knowria:open-external', async (event, url: unknown): Promise<void> => {
  if (!isTrustedOnboardingOrMainRequest(event) && !isTrustedQuickBarRequest(event)) throw new Error('外部链接请求来源无效');
  if (typeof url !== 'string' || !/^https?:\/\//iu.test(url)) throw new Error('只支持打开 http(s) 外部链接');
  const parsed = new URL(url);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('不支持的链接协议');
  await shell.openExternal(parsed.toString());
});

ipcMain.handle('knowria:select-document-files', async (event): Promise<DesktopFilePickerResult> => {
  if (!isTrustedRendererRequest(event)) throw new Error('文件选择请求来源无效');
  if (!mainWindow) throw new Error('Knowria 窗口尚未准备好');
  removeExpiredFileSelections();

  const selection = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: '支持的资料', extensions: SUPPORTED_DOCUMENT_EXTENSIONS }],
  });
  if (selection.canceled) return { canceled: true, files: [] };

  const files: DesktopSelectedFile[] = [];
  for (const path of selection.filePaths) {
    const name = path.split(/[\\/]/u).at(-1) ?? '';
    const extension = name.toLowerCase().split('.').at(-1) ?? '';
    const mimeType = extension === 'webm' ? 'video/webm' : getDocumentMimeType(name);
    if (!mimeType) throw new Error(`所选文件类型不受支持：${name}`);
    const info = await stat(path);
    if (!info.isFile() || info.size <= 0) throw new Error(`所选文件为空或不是普通文件：${name}`);
    if (info.size > MAX_DOCUMENT_UPLOAD_BYTES) throw new Error(`文件超过 25 MiB 限制：${name}`);
    if (selectedDocumentFiles.size >= 100) throw new Error('待上传文件过多，请分批选择，每批最多 100 个文件');

    const id = randomUUID();
    selectedDocumentFiles.set(id, { path, name, mimeType, sizeBytes: info.size, selectedAt: Date.now() });
    files.push({ id, name, mimeType, sizeBytes: info.size });
  }
  return { canceled: false, files };
});

ipcMain.handle('knowria:read-selected-document-file', async (event, fileId: unknown): Promise<Uint8Array> => {
  if (!isTrustedRendererRequest(event)) throw new Error('文件读取请求来源无效');
  if (typeof fileId !== 'string' || !/^[0-9a-f-]{36}$/iu.test(fileId)) throw new Error('文件选择标识无效');
  const selection = selectedDocumentFiles.get(fileId);
  if (!selection) throw new Error('所选文件已过期，请重新选择');
  selectedDocumentFiles.delete(fileId);

  try {
    const info = await stat(selection.path);
    if (!info.isFile() || info.size <= 0 || info.size > MAX_DOCUMENT_UPLOAD_BYTES) {
      throw new Error(`所选文件大小已变化或超出 25 MiB 限制：${selection.name}`);
    }
    const bytes = await readFile(selection.path);
    if (bytes.byteLength !== info.size) throw new Error(`读取文件时大小发生变化：${selection.name}`);
    return new Uint8Array(bytes);
  } catch (error) {
    throw new Error(`读取所选文件失败：${selection.name}`, { cause: error });
  }
});

/** 只允许当前窗口发送短文本系统通知，避免 Renderer 直接接触 Electron 能力。 */
ipcMain.handle('knowria:show-notification', (event, title: unknown, body: unknown): void => {
  if (!isTrustedRendererRequest(event)) throw new Error('系统通知请求来源无效');
  if (typeof title !== 'string' || title.trim().length === 0 || title.length > 120) throw new Error('系统通知标题无效');
  if (typeof body !== 'string' || body.trim().length === 0 || body.length > 500) throw new Error('系统通知内容无效');
  if (!Notification.isSupported()) return;
  new Notification({ title: title.trim(), body: body.trim(), silent: false }).show();
});

function updateStatus(nextState: DesktopUpdateState): void {
  updateState = nextState;
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
  mainWindow.webContents.send('knowria:update-state', updateState);
}

function validateUpdateUrl(value: string): string {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(value);
  } catch (error) {
    throw new Error('KNOWRIA_UPDATE_URL 必须是有效的 HTTPS 地址。', { cause: error });
  }
  if (parsedUrl.protocol !== 'https:' || parsedUrl.username || parsedUrl.password || parsedUrl.search || parsedUrl.hash) {
    throw new Error('KNOWRIA_UPDATE_URL 仅支持不含凭据、查询参数或片段的 HTTPS 地址。');
  }
  return parsedUrl.href.endsWith('/') ? parsedUrl.href : `${parsedUrl.href}/`;
}

function configureAutomaticUpdates(isDevelopment: boolean): void {
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;

  const updateUrl = process.env.KNOWRIA_UPDATE_URL?.trim();
  if (updateUrl) {
    try {
      autoUpdater.setFeedURL({ provider: 'generic', url: validateUpdateUrl(updateUrl) });
    } catch (error) {
      updateStatus({
        status: 'error',
        currentVersion: app.getVersion(),
        message: error instanceof Error ? error.message : '更新源配置无效',
      });
      return;
    }
  }

  if (isDevelopment) {
    updateStatus({ status: 'unsupported', currentVersion: app.getVersion(), message: '开发模式不执行自动更新' });
    return;
  }
  if (!autoUpdater.getFeedURL()) {
    updateStatus({ status: 'unsupported', currentVersion: app.getVersion(), message: '此安装包未配置 HTTPS 更新源' });
    return;
  }

  autoUpdater.on('checking-for-update', () => {
    updateStatus({ status: 'checking', currentVersion: app.getVersion(), message: '正在检查更新' });
  });
  autoUpdater.on('update-available', info => {
    updateStatus({ status: 'available', currentVersion: app.getVersion(), version: info.version, message: `发现新版本 ${info.version}` });
  });
  autoUpdater.on('update-not-available', info => {
    updateStatus({ status: 'not-available', currentVersion: app.getVersion(), version: info.version, message: '当前已是最新版本' });
  });
  autoUpdater.on('download-progress', progress => {
    updateStatus({
      status: 'downloading',
      currentVersion: app.getVersion(),
      ...(updateState.version ? { version: updateState.version } : {}),
      percent: Math.max(0, Math.min(100, progress.percent)),
      transferredBytes: progress.transferred,
      totalBytes: progress.total,
      message: '正在下载更新',
    });
  });
  autoUpdater.on('update-downloaded', info => {
    updateStatus({ status: 'downloaded', currentVersion: app.getVersion(), version: info.version, message: '更新已下载，重启后安装' });
  });
  autoUpdater.on('error', error => {
    console.error('Knowria 自动更新失败。请检查 HTTPS 更新源、版本元数据和网络连接。', error.name);
    updateStatus({ status: 'error', currentVersion: app.getVersion(), message: '更新失败，请检查网络连接或稍后重试' });
  });
  updateStatus({ status: 'idle', currentVersion: app.getVersion(), message: '可以检查更新' });
}

ipcMain.handle('knowria:get-update-state', (event): DesktopUpdateState => {
  if (!isTrustedRendererRequest(event)) throw new Error('更新状态请求来源无效');
  return updateState;
});

ipcMain.handle('knowria:check-for-updates', async (event): Promise<void> => {
  if (!isTrustedRendererRequest(event)) throw new Error('更新检查请求来源无效');
  if (updateState.status === 'unsupported') throw new Error(updateState.message ?? '此安装包不支持自动更新');
  try {
    const result = await autoUpdater.checkForUpdates();
    if (!result) throw new Error('更新器当前不可用');
  } catch (error) {
    updateStatus({ status: 'error', currentVersion: app.getVersion(), message: '检查更新失败，请检查网络或稍后重试' });
    throw new Error('检查更新失败，请检查网络或稍后重试', { cause: error });
  }
});

ipcMain.handle('knowria:download-update', async (event): Promise<void> => {
  if (!isTrustedRendererRequest(event)) throw new Error('更新下载请求来源无效');
  if (updateState.status !== 'available') throw new Error('当前没有可下载的更新');
  try {
    await autoUpdater.downloadUpdate();
  } catch (error) {
    updateStatus({ status: 'error', currentVersion: app.getVersion(), message: '下载更新失败，请检查网络或稍后重试' });
    throw new Error('下载更新失败，请检查网络或稍后重试', { cause: error });
  }
});

ipcMain.handle('knowria:install-update', (event): void => {
  if (!isTrustedRendererRequest(event)) throw new Error('更新安装请求来源无效');
  if (updateState.status !== 'downloaded') throw new Error('更新尚未下载完成');
  autoUpdater.quitAndInstall(false, true);
});

function waitForServerListening(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    if (server.listening) {
      resolve();
      return;
    }
    server.once('listening', resolve);
    server.once('error', error => reject(new Error('Knowria 本地服务启动失败，请检查端口占用和应用数据目录权限。', { cause: error })));
  });
}

function createMainWindow(rendererUrl: string): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 840,
    minHeight: 620,
    title: 'Knowria · 知识工作台',
    backgroundColor: '#ffffff',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 14, y: 14 },
    webPreferences: {
      preload: join(currentDirectory, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // 外部 http(s) 链接统一交给系统默认浏览器打开；MCP OAuth 的命名 about:blank 弹窗仍走内嵌窗口
  mainWindow.webContents.setWindowOpenHandler(({ url, frameName }) => {
    if (url === 'about:blank' && frameName === 'knowria-mcp-oauth') {
      return { action: 'allow' };
    }
    if (/^https?:\/\//iu.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    try {
      if (new URL(url).origin !== new URL(rendererUrl).origin) {
        event.preventDefault();
        if (/^https?:\/\//iu.test(url)) void shell.openExternal(url);
      }
    } catch {
      event.preventDefault();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = undefined;
  });
  mainWindow.webContents.on('did-finish-load', () => {
    if (pendingMainNavigateTarget && mainWindow && !mainWindow.isDestroyed()) {
      const target = pendingMainNavigateTarget;
      pendingMainNavigateTarget = undefined;
      mainWindow.webContents.send('knowria:navigate-target', target);
    }
  });
  void mainWindow.loadURL(rendererUrl).catch((error: unknown) => {
    console.error('加载 Knowria 页面失败，请检查桌面构建产物和本地服务状态。', error);
    dialog.showErrorBox('Knowria 页面加载失败', error instanceof Error ? error.message : String(error));
  });
}

async function recordStartupFailure(error: unknown): Promise<string> {
  const logDirectory = join(app.getPath('userData'), 'logs');
  const logPath = join(logDirectory, 'desktop-startup.log');
  const errorDetails: string[] = [];
  let currentError: unknown = error;
  while (currentError instanceof Error && !errorDetails.includes(currentError.stack ?? currentError.message)) {
    errorDetails.push(`${currentError.name}: ${currentError.message}\n${currentError.stack ?? ''}`);
    currentError = 'cause' in currentError ? currentError.cause : undefined;
  }
  if (errorDetails.length === 0) errorDetails.push(String(error));
  const detail = errorDetails.join('\n导致原因：\n');
  await mkdir(logDirectory, { recursive: true, mode: 0o700 });
  await appendFile(logPath, `[${new Date().toISOString()}] Knowria 桌面启动失败\n${detail}\n\n`, { mode: 0o600 });
  return logPath;
}

async function recordStartupStage(stage: string): Promise<void> {
  const logDirectory = join(app.getPath('userData'), 'logs');
  await mkdir(logDirectory, { recursive: true, mode: 0o700 });
  await appendFile(join(logDirectory, 'desktop-startup.log'), `[${new Date().toISOString()}] ${stage}\n`, { mode: 0o600 });
}

function configureMicrophonePermissions(rendererOrigin: string): void {
  session.defaultSession.setPermissionCheckHandler((webContents, permission, origin, details) => {
    return permission === 'media'
      && webContents === mainWindow?.webContents
      && details.isMainFrame
      && details.mediaType === 'audio'
      && origin === rendererOrigin;
  });
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const isAudioOnlyRequest = 'mediaTypes' in details
      && details.mediaTypes?.includes('audio') === true
      && !details.mediaTypes.includes('video');
    let usesTrustedOrigin = false;
    if ('requestingUrl' in details && typeof details.requestingUrl === 'string') {
      try {
        usesTrustedOrigin = new URL(details.requestingUrl).origin === rendererOrigin;
      } catch {
        usesTrustedOrigin = false;
      }
    }
    const isTrustedRequest = permission === 'media'
      && webContents === mainWindow?.webContents
      && 'isMainFrame' in details
      && details.isMainFrame
      && isAudioOnlyRequest
      && usesTrustedOrigin;
    if (!isTrustedRequest) {
      callback(false);
      return;
    }
    if (process.platform !== 'darwin') {
      callback(true);
      return;
    }
    void systemPreferences.askForMediaAccess('microphone')
      .then(callback)
      .catch(error => {
        console.error('请求 macOS 麦克风权限失败，请检查系统隐私设置。', error);
        callback(false);
      });
  });
}


function openMainWindowNow(): void {
  const isDevelopment = Boolean(process.env.ELECTRON_RENDERER_URL);
  const rendererUrl = isDevelopment
    ? process.env.ELECTRON_RENDERER_URL!
    : `http://127.0.0.1:${desktopApiPort}/`;
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow(rendererUrl);
  } else {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
}

async function completeOnboardingAndOpenMain(options: { skip?: boolean; reloadMain?: boolean } = {}): Promise<void> {
  if (isCompletingOnboarding) return;
  isCompletingOnboarding = true;
  try {
    if (options.skip) {
      try {
        // 仅在尚未完成过首次引导时才写入 skipped，避免手动重开引导点关闭覆盖掉已完成的记录
        const { settingsRepository } = await import('../server/repositories/index');
        const existing = await settingsRepository.readAppSettingDoc('onboarding_first_run_v1') as Record<string, unknown> | undefined;
        if (!existing || existing.completed !== true) {
          await settingsRepository.saveAppSettingDoc('onboarding_first_run_v1', { skipped: true, completed: false, updatedAt: new Date().toISOString() });
        }
      } catch { /* ignore */ }
    }
    const win = onboardingWindow;
    onboardingWindow = undefined;
    const hadExistingMain = Boolean(mainWindow && !mainWindow.isDestroyed());
    openMainWindowNow();
    // 手动重跑引导完成时刷新主窗口，同步最新保存的模型与知识库状态
    if (hadExistingMain && options.reloadMain && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.reload();
    }
    if (win && !win.isDestroyed()) win.destroy();
  } finally {
    isCompletingOnboarding = false;
  }
}

async function createOnboardingWindow(rendererUrl: string): Promise<void> {
  if (onboardingWindow && !onboardingWindow.isDestroyed()) {
    if (onboardingWindow.isMinimized()) onboardingWindow.restore();
    onboardingWindow.show();
    onboardingWindow.focus();
    return;
  }
  const hadVisibleMain = Boolean(mainWindow && !mainWindow.isDestroyed());

  const win = new BrowserWindow({
    width: 760,
    height: 560,
    resizable: false,
    maximizable: false,
    minimizable: true,
    title: '欢迎使用 Knowria',
    backgroundColor: '#fafafc',
    autoHideMenuBar: true,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 16, y: 16 },
    webPreferences: {
      preload: join(currentDirectory, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  onboardingWindow = win;

  const allowedOrigin = new URL(rendererUrl).origin;
  // 安全：禁止引导小窗导航到任何外部源，外部链接一律交给系统浏览器
  win.webContents.on('will-navigate', (event, navigationUrl) => {
    try {
      const targetOrigin = new URL(navigationUrl).origin;
      if (targetOrigin === allowedOrigin) return;
    } catch { /* deny invalid url */ }
    event.preventDefault();
    if (/^https?:\/\//iu.test(navigationUrl)) void shell.openExternal(navigationUrl);
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//iu.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  win.on('close', (event) => {
    // 用户点窗口关闭按钮：视为「跳过引导，进入主界面」，绝不退出应用或卡死
    if (!win.isDestroyed() && !isCompletingOnboarding) {
      event.preventDefault();
      void completeOnboardingAndOpenMain({ skip: true, reloadMain: false });
    }
  });

  win.on('closed', () => {
    if (onboardingWindow === win) onboardingWindow = undefined;
  });

  const targetUrl = `${rendererUrl}${rendererUrl.includes('?') ? '&' : '?'}window=onboarding`;
  try {
    await win.loadURL(targetUrl);
    // 加载成功后再隐藏原主窗口，避免 loadURL 失败导致无可见窗口
    if (hadVisibleMain && mainWindow && !mainWindow.isDestroyed()) mainWindow.hide();
  } catch (error) {
    if (onboardingWindow === win) onboardingWindow = undefined;
    if (!win.isDestroyed()) win.destroy();
    if (hadVisibleMain && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
    }
    throw error;
  }
}

let isCompletingOnboarding = false;

ipcMain.handle('knowria:complete-onboarding', async (event) => {
  if (!isTrustedOnboardingOrMainRequest(event)) throw new Error('无效来源');
  await completeOnboardingAndOpenMain({ skip: false, reloadMain: true });
});

ipcMain.handle('knowria:open-onboarding', async (event) => {
  if (!isTrustedRendererRequest(event)) throw new Error('无效来源');
  const isDevelopment = Boolean(process.env.ELECTRON_RENDERER_URL);
  const rendererUrl = isDevelopment
    ? process.env.ELECTRON_RENDERER_URL!
    : `http://127.0.0.1:${desktopApiPort}/`;
  await createOnboardingWindow(rendererUrl);
});

const ALLOWED_QUICKBAR_ACCELERATORS = new Set([
  'Alt+Space',
  'CommandOrControl+Shift+K',
  'Alt+Shift+Space',
  'CommandOrControl+Alt+Space',
]);

function getQuickBarPrefsPath(): string {
  return join(app.getPath('userData'), 'data', 'quickbar-prefs.json');
}

async function loadQuickBarPrefs(): Promise<void> {
  try {
    const raw = await readFile(getQuickBarPrefsPath(), 'utf8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (typeof parsed.enabled === 'boolean') quickBarEnabled = parsed.enabled;
    if (typeof parsed.accelerator === 'string' && ALLOWED_QUICKBAR_ACCELERATORS.has(parsed.accelerator)) {
      quickBarAccelerator = parsed.accelerator;
    }
  } catch {
    // 使用默认配置
  }
}

async function saveQuickBarPrefs(): Promise<void> {
  const prefsPath = getQuickBarPrefsPath();
  await mkdir(join(app.getPath('userData'), 'data'), { recursive: true, mode: 0o700 });
  await writeFile(prefsPath, JSON.stringify({ enabled: quickBarEnabled, accelerator: quickBarAccelerator }, null, 2), { encoding: 'utf8', mode: 0o600 });
}

function getQuickBarStatusSnapshot(): DesktopQuickBarStatus {
  return {
    supported: true,
    enabled: quickBarEnabled,
    accelerator: quickBarAccelerator,
    registered: quickBarRegistered,
  };
}

function positionQuickBarOnActiveDisplay(win: BrowserWindow): void {
  const cursor = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursor);
  const { x, y, width, height } = display.workArea;
  const [winWidth] = win.getSize();
  const nextX = Math.round(x + (width - winWidth) / 2);
  const nextY = Math.round(y + Math.max(48, Math.min(160, height * 0.16)));
  win.setPosition(nextX, nextY, false);
}

async function ensureQuickBarWindow(): Promise<BrowserWindow> {
  if (quickBarWindow && !quickBarWindow.isDestroyed()) return quickBarWindow;
  const isDevelopment = Boolean(process.env.ELECTRON_RENDERER_URL);
  const baseUrl = quickBarRendererUrl || (isDevelopment ? process.env.ELECTRON_RENDERER_URL! : `http://127.0.0.1:${desktopApiPort}/`);
  const win = new BrowserWindow({
    width: 680,
    height: 220,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    webPreferences: {
      preload: join(currentDirectory, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  quickBarWindow = win;
  if (process.platform === 'darwin') {
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  }
  const allowedOrigin = new URL(baseUrl).origin;
  win.webContents.on('will-navigate', (event, navigationUrl) => {
    try {
      if (new URL(navigationUrl).origin === allowedOrigin) return;
    } catch { /* deny */ }
    event.preventDefault();
    if (/^https?:\/\//iu.test(navigationUrl)) void shell.openExternal(navigationUrl);
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//iu.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.on('blur', () => {
    if (!quickBarPinned && !win.isDestroyed() && win.isVisible()) {
      win.hide();
    }
  });
  win.on('closed', () => {
    if (quickBarWindow === win) quickBarWindow = undefined;
  });

  const targetUrl = `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}window=quickbar`;
  await win.loadURL(targetUrl);
  return win;
}

async function toggleQuickBar(): Promise<void> {
  if (quickBarWindow && !quickBarWindow.isDestroyed() && quickBarWindow.isVisible()) {
    quickBarWindow.hide();
    return;
  }
  try {
    const win = await ensureQuickBarWindow();
    if (win.isDestroyed()) return;
    positionQuickBarOnActiveDisplay(win);
    win.show();
    win.focus();
    win.webContents.send('knowria:quickbar-focus');
  } catch (error) {
    console.error('呼出 Knowria 快捷浮窗失败：', error);
  }
}

function registerQuickBarShortcut(preferred?: string): DesktopQuickBarStatus {
  globalShortcut.unregisterAll();
  quickBarRegistered = false;
  if (!quickBarEnabled) return getQuickBarStatusSnapshot();

  const candidates = preferred && ALLOWED_QUICKBAR_ACCELERATORS.has(preferred)
    ? [preferred]
    : [quickBarAccelerator, 'CommandOrControl+Shift+K', 'Alt+Shift+Space'];

  for (const candidate of [...new Set(candidates)]) {
    try {
      if (globalShortcut.register(candidate, () => { void toggleQuickBar(); })) {
        quickBarAccelerator = candidate;
        quickBarRegistered = true;
        break;
      }
    } catch {
      // 尝试下一个候选快捷键
    }
  }
  return getQuickBarStatusSnapshot();
}

ipcMain.handle('knowria:hide-quickbar', (event): void => {
  if (!isTrustedQuickBarRequest(event)) throw new Error('无效来源');
  if (quickBarWindow && !quickBarWindow.isDestroyed()) quickBarWindow.hide();
});

ipcMain.handle('knowria:resize-quickbar', (event, height: unknown): void => {
  if (!isTrustedQuickBarRequest(event)) throw new Error('无效来源');
  if (typeof height !== 'number' || !Number.isFinite(height)) return;
  if (!quickBarWindow || quickBarWindow.isDestroyed()) return;
  const clampedHeight = Math.max(136, Math.min(560, Math.ceil(height)));
  const [currentWidth, currentHeight] = quickBarWindow.getSize();
  if (Math.abs(currentHeight - clampedHeight) >= 2) {
    quickBarWindow.setSize(currentWidth, clampedHeight, false);
  }
});

ipcMain.handle('knowria:set-quickbar-pinned', (event, pinned: unknown): void => {
  if (!isTrustedQuickBarRequest(event)) throw new Error('无效来源');
  quickBarPinned = pinned === true;
});

ipcMain.handle('knowria:quickbar-open-main', (event, target: unknown): void => {
  if (!isTrustedQuickBarRequest(event)) throw new Error('无效来源');
  if (quickBarWindow && !quickBarWindow.isDestroyed()) quickBarWindow.hide();
  let safeTarget: DesktopNavigateTarget | undefined;
  if (target && typeof target === 'object' && !Array.isArray(target)) {
    const raw = target as Record<string, unknown>;
    if (raw.section === 'chat' || raw.section === 'notes' || raw.section === 'knowledge') {
      safeTarget = {
        section: raw.section,
        ...(typeof raw.threadId === 'string' && raw.threadId.trim() ? { threadId: raw.threadId.trim() } : {}),
        ...(typeof raw.noteId === 'string' && raw.noteId.trim() ? { noteId: raw.noteId.trim() } : {}),
        ...(typeof raw.knowledgeBaseId === 'string' && raw.knowledgeBaseId.trim() ? { knowledgeBaseId: raw.knowledgeBaseId.trim() } : {}),
      };
    }
  }
  const hadLoadedMain = Boolean(mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isLoading());
  if (!hadLoadedMain && safeTarget) pendingMainNavigateTarget = safeTarget;
  openMainWindowNow();
  if (hadLoadedMain && safeTarget && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('knowria:navigate-target', safeTarget);
  }
});

ipcMain.handle('knowria:get-quickbar-status', (event): DesktopQuickBarStatus => {
  if (!isTrustedQuickBarOrMainRequest(event)) throw new Error('无效来源');
  return getQuickBarStatusSnapshot();
});

ipcMain.handle('knowria:set-quickbar-config', async (event, patch: unknown): Promise<DesktopQuickBarStatus> => {
  if (!isTrustedRendererRequest(event)) throw new Error('无效来源');
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('配置格式无效');
  const record = patch as Record<string, unknown>;
  if (typeof record.enabled === 'boolean') quickBarEnabled = record.enabled;
  if (typeof record.accelerator === 'string') {
    if (!ALLOWED_QUICKBAR_ACCELERATORS.has(record.accelerator)) throw new Error('不支持的全局快捷键组合');
    quickBarAccelerator = record.accelerator;
  }
  const status = registerQuickBarShortcut(typeof record.accelerator === 'string' ? record.accelerator : undefined);
  await saveQuickBarPrefs().catch(() => undefined);
  return status;
});

ipcMain.handle('knowria:toggle-quickbar', async (event): Promise<void> => {
  if (!isTrustedRendererRequest(event)) throw new Error('无效来源');
  await toggleQuickBar();
});

async function startDesktopRuntime(): Promise<void> {
  await recordStartupStage('桌面主进程进入启动流程');
  const applicationDataRoot = join(app.getPath('userData'), 'data');

  // 桌面数据必须放在系统应用数据目录，避免写入只读的安装目录或开发工作区。
  process.env.KNOWRIA_DB_PATH = join(applicationDataRoot, 'knowria.db');
  process.env.KNOWRIA_STORAGE_ROOT = join(applicationDataRoot, 'files');
  process.env.KNOWRIA_UPLOAD_STAGING_ROOT = join(applicationDataRoot, 'staging', 'uploads');
  process.env.KNOWRIA_SERVER_HOST = '127.0.0.1';

  const isDevelopment = Boolean(process.env.ELECTRON_RENDERER_URL);
  if (!isDevelopment) {
    // 打包分发的应用没有固定 Apple 开发者签名时，系统钥匙串会因二进制指纹变化反复弹密码框甚至拒绝读取。
    // 改用应用数据目录下的本地加密凭据文件（AES-256-GCM + 0600 权限），密钥仅存本机，不依赖钥匙串授权。
    const masterKeyPath = join(applicationDataRoot, 'credentials-master.key');
    await mkdir(applicationDataRoot, { recursive: true, mode: 0o700 });
    let masterKey = '';
    try {
      masterKey = (await readFile(masterKeyPath, 'utf8')).trim();
    } catch {
      masterKey = '';
    }
    if (!masterKey) {
      masterKey = randomBytes(32).toString('hex');
      try {
        await writeFile(masterKeyPath, masterKey, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      } catch {
        // 并发或已存在时重新读取
      }
      masterKey = (await readFile(masterKeyPath, 'utf8')).trim();
    }
    await chmod(masterKeyPath, 0o600).catch(() => {});
    if (!/^[a-f0-9]{64}$/iu.test(masterKey)) throw new Error('本机凭据主密钥文件损坏，无法读取已保存的密钥');
    process.env.KNOWRIA_CREDENTIAL_BACKEND = 'file';
    process.env.KNOWRIA_CREDENTIAL_STORE_PATH = join(applicationDataRoot, 'credentials.enc');
    process.env.KNOWRIA_CREDENTIAL_ENCRYPTION_KEY = masterKey;
  }
  await recordStartupStage('桌面数据目录配置完成');

  configureAutomaticUpdates(isDevelopment);
  if (!Number.isInteger(desktopApiPort) || desktopApiPort < 1 || desktopApiPort > 65535) {
    throw new Error('KNOWRIA_DESKTOP_SERVER_PORT 必须是 1 到 65535 之间的整数');
  }
  await recordStartupStage('开始加载本地服务模块');
  const { startServer } = await import('../server/index');
  await recordStartupStage('本地服务模块加载完成');
  apiServer = startServer(desktopApiPort, {
    ...(!isDevelopment ? { rendererRoot: join(currentDirectory, '../renderer') } : {}),
  });
  await recordStartupStage('等待本地服务监听');
  await waitForServerListening(apiServer);
  await recordStartupStage('本地服务已开始监听');

  const address = apiServer.address();
  if (!address || typeof address === 'string') throw new Error('无法读取 Knowria 本地服务监听地址');
  const rendererUrl = isDevelopment
    ? process.env.ELECTRON_RENDERER_URL!
    : `http://127.0.0.1:${desktopApiPort}/`;
  quickBarRendererUrl = rendererUrl;
  await loadQuickBarPrefs();
  registerQuickBarShortcut();
  configureMicrophonePermissions(new URL(rendererUrl).origin);
  await recordStartupStage('开始判断是否需要首次引导');
  let needOnboarding = false;
  try {
    const { shouldShowFirstRunOnboarding } = await import('../server/application/onboarding-service');
    needOnboarding = await shouldShowFirstRunOnboarding();
  } catch { needOnboarding = false; }
  if (needOnboarding) {
    await recordStartupStage('创建独立首次引导小窗口');
    await createOnboardingWindow(rendererUrl);
  } else {
    await recordStartupStage('开始创建桌面主窗口');
    createMainWindow(rendererUrl);
  }
}

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (onboardingWindow && !onboardingWindow.isDestroyed()) {
      if (onboardingWindow.isMinimized()) onboardingWindow.restore();
      onboardingWindow.focus();
      return;
    }
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(async () => {
    await recordStartupStage('Electron 已就绪');
    await startDesktopRuntime();
  }).catch(async (error: unknown) => {
    console.error('Knowria 桌面服务启动失败，请检查应用配置。', error);
    const errorMessage = error instanceof Error ? error.message : String(error);
    try {
      const logPath = await recordStartupFailure(error);
      dialog.showErrorBox('Knowria 启动失败', `${errorMessage}\n\n详细日志：${logPath}`);
    } catch (logError) {
      console.error('写入 Knowria 启动诊断日志失败。', logError);
      dialog.showErrorBox('Knowria 启动失败', errorMessage);
    }
    app.quit();
  });

  app.on('activate', () => {
    if (onboardingWindow && !onboardingWindow.isDestroyed()) {
      onboardingWindow.show();
      onboardingWindow.focus();
      return;
    }
    if (!mainWindow && apiServer?.listening) {
      const address = apiServer.address();
      if (!address || typeof address === 'string') return;
      const rendererUrl = process.env.ELECTRON_RENDERER_URL ?? `http://127.0.0.1:${desktopApiPort}/`;
      createMainWindow(rendererUrl);
    }
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
  });

  app.on('before-quit', event => {
    if (quickBarWindow && !quickBarWindow.isDestroyed()) quickBarWindow.destroy();
    if (!apiServer?.listening || shutdownCompleted) return;
    event.preventDefault();
    if (shutdownStarted) return;
    shutdownStarted = true;
    apiServer.close(() => {
      shutdownCompleted = true;
      app.exit(0);
    });
    apiServer.closeAllConnections();
  });

  app.on('window-all-closed', () => {
    // 引导小窗关闭进入主窗口过程中跳过退出
    if (isCompletingOnboarding || (mainWindow && !mainWindow.isDestroyed())) return;
    if (process.platform !== 'darwin' && apiServer?.listening) app.quit();
  });
}
