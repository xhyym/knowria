import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { handleSharedKnowledgeRoute } from './routes/shared-knowledge.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { handlePublicMcpOrOpenApiRequest } from './mcp/server.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { handlePublicMcpOAuthCallback } from './routes/mcp.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { loadEnvConfig } from './env.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { applyCors, configureAllowedOrigins, errorMessage, HttpInputError, isAllowedOrigin, sendJson } from './http.ts';

const config = loadEnvConfig();

type ServerRuntime = {
  AccessControlError: typeof import('./application/access-control-service.ts').AccessControlError;
  resolveAuthenticatedIdentity: typeof import('./application/access-control-service.ts').resolveAuthenticatedIdentity;
  resolveRequestContext: typeof import('./application/access-control-service.ts').resolveRequestContext;
  dispatchApiRequest: typeof import('./routes/index.ts').dispatchApiRequest;
  handleWorkspaceInvitationAcceptance: typeof import('./routes/workspace.ts').handleWorkspaceInvitationAcceptance;
  handleWorkspaceList: typeof import('./routes/workspace.ts').handleWorkspaceList;
  startBackgroundTaskRecovery: typeof import('./tasks.ts').startBackgroundTaskRecovery;
  resumeInterruptedIndexing: typeof import('./rag.ts').resumeInterruptedIndexing;
  recoverStorageOperations: typeof import('./storage/service.ts').recoverStorageOperations;
  processStorageCleanupTasks: typeof import('./storage/service.ts').processStorageCleanupTasks;
  recoverInterruptedHarnessRuns: typeof import('./application/harness-service.ts').recoverInterruptedHarnessRuns;
  cleanupSyncTombstones: typeof import('./application/sync-service.ts').cleanupSyncTombstones;
  cleanupOrphanedStagedUploads: typeof import('./application/upload-staging-service.ts').cleanupOrphanedStagedUploads;
  startAllFolderWatches: typeof import('./application/folder-watch-service.ts').startAllFolderWatches;
  stopAllFolderWatches: typeof import('./application/folder-watch-service.ts').stopAllFolderWatches;
  startAutomationScheduler: typeof import('./application/automation-service.ts').startAutomationScheduler;
  stopAutomationScheduler: typeof import('./application/automation-service.ts').stopAutomationScheduler;
  listProtectedUploadStagingIds: () => Promise<Set<string>>;
  runWithSyncDeviceId?: typeof import('./database/sqlite-sync-transactions.ts').runWithSyncDeviceId;
  close(): Promise<void>;
};

let serverRuntime: ServerRuntime | undefined;

async function initializeServerRuntime(): Promise<ServerRuntime> {
  configureAllowedOrigins(config.allowedOrigins);
  const repositories = await import('./repositories/index.ts');
  let closeDatabase = async (): Promise<void> => {};
  let runWithSyncDeviceId: ServerRuntime['runWithSyncDeviceId'];

  if (config.databaseDriver === 'postgres') {
    const { createPostgresDatabase, migratePostgresDatabase } = await import('./database/postgres-drizzle.ts');
    if (!config.databaseUrl) throw new Error('PostgreSQL 模式缺少数据库连接字符串');
    if (!config.credentialEncryptionKey) throw new Error('PostgreSQL 模式缺少凭据加密密钥');
    const credentialStore = await import('./credential-store.ts');
    credentialStore.registerCredentialStore(new credentialStore.EncryptedFileCredentialStore(
      config.credentialStorePath,
      config.credentialEncryptionKey,
    ));
    const connection = createPostgresDatabase(config.databaseUrl);
    try {
      await migratePostgresDatabase(connection, resolve(process.cwd(), config.postgresMigrationsFolder));
      await repositories.configurePostgresRepositories(connection.orm);
      await repositories.settingsRepository.readGlobal();
      closeDatabase = connection.close;
    } catch (error) {
      await connection.close().catch(closeError => console.error('PostgreSQL 启动失败后关闭连接池时发生错误。', closeError));
      throw new Error('初始化 PostgreSQL 运行时失败', { cause: error });
    }
  } else {
    // 桌面打包版通过 KNOWRIA_CREDENTIAL_BACKEND=file 使用本地加密凭据文件，避免无签名应用访问系统钥匙串反复弹密码框。
    if (process.env.KNOWRIA_CREDENTIAL_BACKEND === 'file') {
      const { ensureLocalCredentialMasterKey, EncryptedFileCredentialStore } = await import('./credential-store.ts');
      const credentialStore = await import('./credential-store.ts');
      const masterKey = config.credentialEncryptionKey || ensureLocalCredentialMasterKey(`${config.credentialStorePath}.key`);
      credentialStore.registerCredentialStore(new EncryptedFileCredentialStore(config.credentialStorePath, masterKey));
    }
    await repositories.configureSqliteRepositories();
    const sqlite = await import('./db.ts');
    runWithSyncDeviceId = (await import('./database/sqlite-sync-transactions.ts')).runWithSyncDeviceId;
    closeDatabase = async (): Promise<void> => {
      sqlite.database.close();
    };
  }

  const [access, identityProvider, routes, workspaceRoutes, tasks, rag, storage, harness, sync, uploadStaging, folderWatch, automations, personalTools] = await Promise.all([
    import('./application/access-control-service.ts'),
    import('./application/oidc-identity-provider.ts'),
    import('./routes/index.ts'),
    import('./routes/workspace.ts'),
    import('./tasks.ts'),
    import('./rag.ts'),
    import('./storage/service.ts'),
    import('./application/harness-service.ts'),
    import('./application/sync-service.ts'),
    import('./application/upload-staging-service.ts'),
    import('./application/folder-watch-service.ts'),
    import('./application/automation-service.ts'),
    import('./harness/personal-tools.ts'),
  ]);
  // 注册内置插件（Office 办公套件、本机代码沙箱）与个人代理手脚工具（受控本地目录、受控网页抓取）
  const { bootstrapBuiltinPlugins } = await import('./plugins/registry.ts');
  await bootstrapBuiltinPlugins();
  personalTools.registerPersonalHarnessTools();

  if (config.identity.issuer && config.identity.jwksUrl) {
    access.registerRequestIdentityProvider(identityProvider.createOidcIdentityProvider({
      issuer: config.identity.issuer,
      audience: config.identity.audience,
      jwksUrl: config.identity.jwksUrl,
      instanceAdminSubjects: config.identity.instanceAdminSubjects,
    }));
  }
  return {
    AccessControlError: access.AccessControlError,
    resolveAuthenticatedIdentity: access.resolveAuthenticatedIdentity,
    resolveRequestContext: access.resolveRequestContext,
    dispatchApiRequest: routes.dispatchApiRequest,
    handleWorkspaceInvitationAcceptance: workspaceRoutes.handleWorkspaceInvitationAcceptance,
    handleWorkspaceList: workspaceRoutes.handleWorkspaceList,
    startBackgroundTaskRecovery: tasks.startBackgroundTaskRecovery,
    resumeInterruptedIndexing: rag.resumeInterruptedIndexing,
    recoverStorageOperations: storage.recoverStorageOperations,
    processStorageCleanupTasks: storage.processStorageCleanupTasks,
    recoverInterruptedHarnessRuns: harness.recoverInterruptedHarnessRuns,
    cleanupSyncTombstones: sync.cleanupSyncTombstones,
    cleanupOrphanedStagedUploads: uploadStaging.cleanupOrphanedStagedUploads,
    startAllFolderWatches: folderWatch.startAllFolderWatches,
    stopAllFolderWatches: folderWatch.stopAllFolderWatches,
    startAutomationScheduler: automations.startAutomationScheduler,
    stopAutomationScheduler: automations.stopAutomationScheduler,
    listProtectedUploadStagingIds: () => Promise.resolve(repositories.backgroundTaskRepository.listProtectedUploadStagingIds()),
    ...(runWithSyncDeviceId ? { runWithSyncDeviceId } : {}),
    close: async () => {
      automations.stopAutomationScheduler();
      folderWatch.stopAllFolderWatches();
      await closeDatabase();
    },
  };
}

const STATIC_CONTENT_TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.bcmap': 'application/octet-stream',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

async function serveRendererFile(request: IncomingMessage, response: ServerResponse, pathname: string, rendererRoot: string): Promise<void> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    sendJson(response, 405, { error: '页面资源只允许 GET 或 HEAD 请求' });
    return;
  }

  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch (error) {
    sendJson(response, 400, { error: `页面路径编码无效：${pathname}` });
    return;
  }

  const relativePath = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
  const normalizedRoot = resolve(rendererRoot);
  const filePath = resolve(normalizedRoot, relativePath);
  if (filePath !== normalizedRoot && !filePath.startsWith(`${normalizedRoot}${sep}`)) {
    sendJson(response, 403, { error: '页面资源路径超出应用目录' });
    return;
  }

  try {
    const fileStat = await stat(filePath);
    if (!fileStat.isFile()) {
      sendJson(response, 404, { error: '页面资源不存在' });
      return;
    }
    const extension = extname(filePath).toLowerCase();
    response.writeHead(200, {
      'Content-Type': STATIC_CONTENT_TYPES[extension] ?? 'application/octet-stream',
      'Content-Length': fileStat.size,
      'Cache-Control': extension === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    });
    if (request.method === 'HEAD') {
      response.end();
      return;
    }
    const stream = createReadStream(filePath);
    stream.on('error', error => {
      console.error(`读取桌面页面资源失败：${filePath}`, error);
      if (!response.headersSent) sendJson(response, 500, { error: '读取页面资源失败' });
      else response.destroy(error);
    });
    stream.pipe(response);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' || (error as NodeJS.ErrnoException).code === 'ENOTDIR') {
      sendJson(response, 404, { error: '页面资源不存在' });
      return;
    }
    throw new Error(`读取桌面页面资源失败：${filePath}`, { cause: error });
  }
}

async function handleRequest(request: IncomingMessage, response: ServerResponse, rendererRoot?: string): Promise<void> {
  applyCors(request, response);
  if (!isAllowedOrigin(request.headers.origin)) {
    sendJson(response, 403, { error: '不允许此来源访问本地服务' });
    return;
  }
  if (request.method === 'OPTIONS') {
    response.writeHead(204);
    response.end();
    return;
  }
  try {
    const activeRuntime = serverRuntime;
    if (!activeRuntime) {
      sendJson(response, 503, { error: 'Knowria 服务正在初始化' });
      return;
    }
    const requestUrl = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
    if (request.method === 'GET' && requestUrl.pathname === '/api/health') {
      sendJson(response, 200, { ok: true, service: 'knowria-server' });
      return;
    }
    if (request.method === 'GET' && requestUrl.pathname === '/api/auth/config') {
      sendJson(response, 200, {
        enabled: Boolean(config.identity.issuer && config.identity.clientId),
        ...(config.identity.issuer ? { issuer: config.identity.issuer } : {}),
        ...(config.identity.clientId ? { clientId: config.identity.clientId } : {}),
        audience: config.identity.audience,
      });
      return;
    }
    if (requestUrl.pathname.startsWith('/api/shared/knowledge-bases/')) {
      const handled = await handleSharedKnowledgeRoute(request, response, requestUrl.pathname);
      if (handled) return;
    }
    if (requestUrl.pathname === '/api/mcp' || requestUrl.pathname === '/api/v1/retrieve') {
      const handled = await handlePublicMcpOrOpenApiRequest(request, response, requestUrl.pathname);
      if (handled) return;
    }
    if (requestUrl.pathname === '/api/integrations/mcp-servers/oauth/callback') {
      const handled = await handlePublicMcpOAuthCallback(request, response, requestUrl);
      if (handled) return;
    }
    if (rendererRoot && !requestUrl.pathname.startsWith('/api')) {
      await serveRendererFile(request, response, requestUrl.pathname, rendererRoot);
      return;
    }
    if (request.method === 'POST' && requestUrl.pathname === '/api/workspace-invitations/accept') {
      const identity = await activeRuntime.resolveAuthenticatedIdentity(request);
      await activeRuntime.handleWorkspaceInvitationAcceptance(request, response, requestUrl.pathname, identity);
      return;
    }
    if (request.method === 'GET' && requestUrl.pathname === '/api/workspaces') {
      const identity = await activeRuntime.resolveAuthenticatedIdentity(request);
      await activeRuntime.handleWorkspaceList(request, response, requestUrl.pathname, identity);
      return;
    }
    const context = await activeRuntime.resolveRequestContext(request);
    const dispatch = (): Promise<boolean> => activeRuntime.dispatchApiRequest(request, response, requestUrl.pathname, context);
    const handled = activeRuntime.runWithSyncDeviceId
      ? await activeRuntime.runWithSyncDeviceId(context.syncDeviceId, dispatch)
      : await dispatch();
    if (!handled) sendJson(response, 404, { error: '接口不存在' });
  } catch (error) {
    if (request.aborted || response.destroyed) {
      return;
    }
    if (response.headersSent) {
      response.end();
      console.error('处理已开始发送响应的请求时发生错误。', error);
      return;
    }
    const statusCode = error instanceof HttpInputError || (serverRuntime && error instanceof serverRuntime.AccessControlError) ? error.statusCode : 500;
    sendJson(response, statusCode, { error: errorMessage(error) });
  }
}

/** 启动本地 API 服务并恢复未完成的后台操作。 */
export function startServer(port = config.port, options: { rendererRoot?: string } = {}): Server {
  const server = createServer((request, response) => { void handleRequest(request, response, options.rendererRoot); });
  server.on('error', error => console.error('Knowria 服务启动或监听失败，请检查数据库配置、迁移状态和端口占用。', error));
  server.once('close', () => {
    if (serverRuntime) void serverRuntime.close().catch(error => console.error('关闭 Knowria 数据库连接失败。', error));
  });
  void initializeServerRuntime().then(runtime => {
    serverRuntime = runtime;
    server.listen(port, config.host, () => {
    const address = server.address();
    const actualPort = address && typeof address === 'object' ? address.port : port;
    if (options.rendererRoot) configureAllowedOrigins([...config.allowedOrigins, `http://${config.host}:${actualPort}`]);
    console.log(`Knowria 服务已启动，数据库模式：${config.databaseDriver}，监听端口：${actualPort}。`);
    void runtime.recoverInterruptedHarnessRuns().catch(error => console.error('恢复中断的 Harness 运行记录失败，记录仍保留供后续检查。', error));
    void runtime.listProtectedUploadStagingIds().then(ids => runtime.cleanupOrphanedStagedUploads(ids))
      .then(removed => { if (removed > 0) console.log(`已清理 ${removed} 个中断后遗留的上传暂存文件。`); })
      .catch(error => console.error('清理上传暂存文件失败，后续启动会继续尝试。', error));
    void runtime.recoverStorageOperations()
      .then(() => runtime.resumeInterruptedIndexing())
      .then(() => runtime.startBackgroundTaskRecovery())
      .then(() => runtime.startAllFolderWatches())
      .then(() => runtime.startAutomationScheduler())
      .catch(error => console.error('文件存储和索引恢复任务启动失败，待恢复记录仍保留在数据库中。', error));
    const cleanupTimer = setInterval(() => {
      void runtime.processStorageCleanupTasks().catch(error => console.error('文件清理任务执行失败，任务会在后续周期继续重试。', error));
    }, 60_000);
    cleanupTimer.unref();
    void runtime.cleanupSyncTombstones().then(count => {
      if (count > 0) console.log(`启动时清理了 ${count} 条已确认的同步墓碑。`);
    }).catch(error => console.error('启动时清理同步墓碑失败，后续周期会继续尝试。', error));
    const syncCleanupTimer = setInterval(() => {
      void runtime.cleanupSyncTombstones().then(count => {
        if (count > 0) console.log(`定时清理了 ${count} 条已确认的同步墓碑。`);
      }).catch(error => console.error('定时清理同步墓碑失败，后续周期会继续尝试。', error));
    }, 60 * 60_000);
    syncCleanupTimer.unref();
    const stagingCleanupTimer = setInterval(() => {
      void runtime.listProtectedUploadStagingIds().then(ids => runtime.cleanupOrphanedStagedUploads(ids))
        .then(removed => { if (removed > 0) console.log(`定时清理了 ${removed} 个上传暂存文件。`); })
        .catch(error => console.error('定时清理上传暂存文件失败，后续周期会继续尝试。', error));
    }, 60 * 60_000);
    stagingCleanupTimer.unref();
    });
  }).catch(error => server.emit('error', error));
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) startServer();
