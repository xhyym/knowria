import type { IncomingMessage, ServerResponse } from 'node:http';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { RestoreMode } from '../../shared/workspace-backup.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { authorizeWorkspaceAction, type RequestContext } from '../application/access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import {
  backupWorkspaceToProvider,
  createWorkspaceBackupZip,
  inspectCloudBackup,
  inspectWorkspaceBackupZip,
  listCloudBackups,
  restoreCloudBackup,
  restoreWorkspaceBackup,
} from '../application/workspace-backup-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { HttpInputError, objectBody, readBinaryBody, readBody, sendJson, stringValue } from '../http.ts';

export async function handleWorkspaceBackupRoute(
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  context: RequestContext,
): Promise<boolean> {
  if (!pathname.startsWith('/api/workspace-backup')) return false;

  // 下载全量备份 zip 到本地（仅空间管理员/所有者可导出全量备份）
  if (request.method === 'GET' && pathname === '/api/workspace-backup/download') {
    authorizeWorkspaceAction(context, 'manage-workspace');
    try {
      const { buffer, manifest } = await createWorkspaceBackupZip(context);
      const filename = `Knowria-backup-${manifest.createdAt.slice(0, 10)}.zip`;
      response.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Length': String(buffer.length),
        'Content-Disposition': `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
        'Cache-Control': 'no-store',
      });
      response.end(buffer);
    } catch (error) {
      sendJson(response, 400, { error: error instanceof Error ? error.message : '生成备份包失败' });
    }
    return true;
  }

  // 本地 zip 预检（不修改任何数据）
  if (request.method === 'POST' && pathname === '/api/workspace-backup/inspect') {
    authorizeWorkspaceAction(context, 'read');
    try {
      const bytes = await readBinaryBody(request, 520 * 1024 * 1024);
      const result = await inspectWorkspaceBackupZip(Buffer.from(bytes));
      sendJson(response, 200, { ok: result.ok, manifest: result.manifest, validation: { ok: result.ok, warnings: result.warnings } });
    } catch (error) {
      const msg = error instanceof Error ? error.message : '解析备份包失败';
      sendJson(response, error instanceof HttpInputError ? error.statusCode : 400, { error: msg });
    }
    return true;
  }

  // 本地 zip 恢复执行
  if (request.method === 'POST' && pathname === '/api/workspace-backup/restore') {
    authorizeWorkspaceAction(context, 'write');
    try {
      const url = new URL(request.url || '/', 'http://127.0.0.1');
      const modeParam = url.searchParams.get('mode');
      const mode: RestoreMode = modeParam === 'merge_current_workspace' ? 'merge_current_workspace' : 'into_new_workspace';
      if (mode === 'into_new_workspace') authorizeWorkspaceAction(context, 'manage-workspace');
      const bytes = await readBinaryBody(request, 520 * 1024 * 1024);
      const summary = await restoreWorkspaceBackup(Buffer.from(bytes), mode, context);
      sendJson(response, 200, summary);
    } catch (error) {
      sendJson(response, error instanceof HttpInputError ? error.statusCode : 400, { error: error instanceof Error ? error.message : '从备份恢复失败' });
    }
    return true;
  }

  // 备份到指定的云存储位置
  if (request.method === 'POST' && pathname === '/api/workspace-backup/to-cloud') {
    authorizeWorkspaceAction(context, 'manage-instance');
    try {
      const body = objectBody(await readBody(request));
      const providerId = stringValue(body.providerId, '');
      if (!providerId) throw new HttpInputError('请选择一个目标存储位置', 400);
      const result = await backupWorkspaceToProvider(providerId, context);
      sendJson(response, 200, result);
    } catch (error) {
      sendJson(response, error instanceof HttpInputError ? error.statusCode : 400, { error: error instanceof Error ? error.message : '备份到云存储失败' });
    }
    return true;
  }

  // 列出指定存储位置里的备份包
  if (request.method === 'GET' && pathname === '/api/workspace-backup/cloud-list') {
    authorizeWorkspaceAction(context, 'manage-instance');
    try {
      const url = new URL(request.url || '/', 'http://127.0.0.1');
      const providerId = url.searchParams.get('providerId') || '';
      if (!providerId) throw new HttpInputError('请指定存储位置', 400);
      const files = await listCloudBackups(providerId, context);
      sendJson(response, 200, { files });
    } catch (error) {
      sendJson(response, 400, { error: error instanceof Error ? error.message : '读取云备份列表失败' });
    }
    return true;
  }

  // 预览云存储备份包内容清单（只读）
  if (request.method === 'POST' && pathname === '/api/workspace-backup/inspect-cloud') {
    authorizeWorkspaceAction(context, 'manage-instance');
    try {
      const body = objectBody(await readBody(request));
      const providerId = stringValue(body.providerId, '');
      const key = stringValue(body.key, '');
      if (!providerId || !key) throw new HttpInputError('缺少云存储位置或备份文件标识', 400);
      const manifest = await inspectCloudBackup(providerId, key, context);
      sendJson(response, 200, { ok: true, manifest });
    } catch (error) {
      sendJson(response, error instanceof HttpInputError ? error.statusCode : 400, { error: error instanceof Error ? error.message : '读取云端备份清单失败' });
    }
    return true;
  }

  // 从云存储备份恢复
  if (request.method === 'POST' && pathname === '/api/workspace-backup/restore-from-cloud') {
    authorizeWorkspaceAction(context, 'manage-instance');
    try {
      const body = objectBody(await readBody(request));
      const providerId = stringValue(body.providerId, '');
      const key = stringValue(body.key, '');
      const mode: RestoreMode = body.mode === 'merge_current_workspace' ? 'merge_current_workspace' : 'into_new_workspace';
      if (!providerId || !key) throw new HttpInputError('缺少云存储位置或备份文件标识', 400);
      if (mode === 'into_new_workspace') authorizeWorkspaceAction(context, 'manage-workspace');
      const summary = await restoreCloudBackup(providerId, key, mode, context);
      sendJson(response, 200, summary);
    } catch (error) {
      sendJson(response, error instanceof HttpInputError ? error.statusCode : 400, { error: error instanceof Error ? error.message : '从云端备份恢复失败' });
    }
    return true;
  }

  return false;
}
