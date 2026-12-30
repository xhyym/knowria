import { randomUUID } from 'node:crypto';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ChatMessage, ChatMessageArtifact, CitationItem, CitationValidation } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { BackupManifest, CloudBackupFile, RestoreMode, RestoreSummary } from '../../shared/workspace-backup.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { buildZipBuffer, readZipBuffer } from '../zip-writer.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import {
  conversationRepository,
  documentRepository,
  indexRepository,
  knowledgeBaseRepository,
  noteRepository,
  storageProviderRepository,
  workspaceRepository,
  pluginFileRepository,
} from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { getStorageDriver, readDocumentSourceBytes, readStoredObjectBytes, storeDocumentSource } from '../storage/service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { RequestContext } from './access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { assertKnowledgeBaseAccess, authorizeWorkspaceAction } from './access-control-service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { markdownChunker } from '../chunking/markdown-chunker.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { createDefaultKnowledgeBaseRagConfig } from '../models/default-settings.ts';

const CLOUD_BACKUP_PREFIX = 'knowria-backups/';
const MAX_BACKUP_BYTES = 512 * 1024 * 1024; // 512 MB 单个备份包上限

interface BackupPayload {
  manifest: BackupManifest;
  knowledgeBases: Array<{ id: string; name: string; description: string; rag: unknown }>;
  documents: Array<{
    id: string;
    knowledgeBaseId: string;
    title: string;
    sourceType: string;
    sourceUrl?: string;
    mimeType: string;
    folderPath: string;
    tags: string[];
    summary: string;
    keywords: string[];
    content: string;
    chunks: Array<{ content: string; enabled: boolean }>;
    hasBinary: boolean;
  }>;
  notes: Array<{ id: string; title: string; content: string; createdAt: string }>;
  threads: Array<{
    title: string;
    knowledgeBaseIds: string[];
    model?: string;
    createdAt: string;
    updatedAt: string;
    messages: Array<{
      role: string;
      content: string;
      reasoning?: string;
      citations?: CitationItem[];
      citationValidation?: CitationValidation;
      knowledgeBaseId?: string | null;
      knowledgeBaseIds?: string[];
      knowledgeBaseName?: string;
      attachments?: string[];
      artifacts?: ChatMessageArtifact[];
      widgets?: ChatMessage['widgets'];
      createdAt: string;
    }>;
  }>;
  pluginFileRecords?: Array<{ id: string; kind: 'upload' | 'artifact'; fileName: string; mimeType: string; checksum: string }>;
  pluginBinaries?: Map<string, Uint8Array>;
  binaries: Map<string, Uint8Array>;
}

function readZipEntries(zipBuffer: Buffer): Promise<Map<string, Buffer>> {
  return Promise.resolve(readZipBuffer(zipBuffer, MAX_BACKUP_BYTES * 2));
}

function readJson<T>(map: Map<string, Buffer>, path: string): T | undefined {
  const buf = map.get(path);
  if (!buf) return undefined;
  try { return JSON.parse(buf.toString('utf8')) as T; } catch { return undefined; }
}

/** 剥离知识库 RAG 配置中的明文 API 密钥，严禁随工作区备份 ZIP 导出。 */
function sanitizeRagForBackup(rag: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!rag || typeof rag !== 'object') return undefined;
  const copy: Record<string, unknown> = { ...rag };
  if (copy.embedding && typeof copy.embedding === 'object') {
    const emb = { ...(copy.embedding as Record<string, unknown>) };
    delete emb.apiKey;
    copy.embedding = emb;
  }
  if (copy.reranker && typeof copy.reranker === 'object') {
    const rer = { ...(copy.reranker as Record<string, unknown>) };
    delete rer.apiKey;
    copy.reranker = rer;
  }
  return copy;
}

/** 打包当前工作区的完整逻辑快照为 zip（包含知识库、资料正文与切片、原件二进制、笔记、对话；严格剥离所有明文密钥并校验知识库 ACL）。 */
export async function createWorkspaceBackupZip(context: RequestContext): Promise<{ buffer: Buffer; manifest: BackupManifest }> {
  authorizeWorkspaceAction(context, 'manage-workspace');
  const workspaceId = context.workspaceId;
  const workspace = await workspaceRepository.findById(workspaceId);
  const workspaceName = workspace?.name || '个人工作区';

  const rawKnowledgeBases = (await knowledgeBaseRepository.list(workspaceId)).filter(kb => kb.workspaceId === workspaceId);
  const knowledgeBases = [];
  for (const kb of rawKnowledgeBases) {
    try {
      await assertKnowledgeBaseAccess(context, kb.id, 'read');
      knowledgeBases.push(kb);
    } catch {
      // 跳过无权访问（如 blocked）的知识库，防止越权导出
    }
  }
  const kbList: BackupPayload['knowledgeBases'] = knowledgeBases.map(kb => ({
    id: kb.id,
    name: kb.name,
    description: kb.description ?? '',
    rag: sanitizeRagForBackup(kb.rag as unknown as Record<string, unknown>),
  }));

  const binaries = new Map<string, Uint8Array>();
  const documentsOut: BackupPayload['documents'] = [];
  const seenDocIds = new Set<string>();
  for (const kb of knowledgeBases) {
    const docs = await documentRepository.listByKnowledgeBase(kb.id);
    for (const doc of docs) {
      if (seenDocIds.has(doc.id)) continue;
      if (doc.status !== 'ready' && doc.status !== 'processing') continue;
      seenDocIds.add(doc.id);
      let content = (await documentRepository.readContent(doc.id)) || '';
      let hasBinary = false;
      try {
        const src = await readDocumentSourceBytes(doc.id);
        if (src && src.bytes && src.bytes.byteLength > 0) {
          // 将原件二进制一并打包进 zip，确保 PDF/Word 预览与下载完整可恢复
          const binPath = `sources/${doc.id}.bin`;
          binaries.set(binPath, src.bytes);
          hasBinary = true;
          if (!content.trim() && doc.sourceType !== 'file') {
            content = new TextDecoder().decode(src.bytes);
          }
        }
      } catch { /* 原件对象已丢失时仅恢复已解析正文 */ }

      const chunks = await documentRepository.listChunks(doc.id);
      documentsOut.push({
        id: doc.id,
        knowledgeBaseId: kb.id,
        title: doc.title,
        sourceType: doc.sourceType,
        ...(doc.sourceUrl ? { sourceUrl: doc.sourceUrl } : {}),
        mimeType: doc.mimeType,
        folderPath: doc.folderPath || '',
        tags: doc.tags || [],
        summary: doc.summary || '',
        keywords: doc.keywords || [],
        content,
        chunks: chunks.map(c => ({ content: c.content, enabled: c.enabled !== false })),
        hasBinary,
      });
    }
  }

  // 读取当前工作区全部笔记
  const notePage = await noteRepository.listPage(workspaceId, { offset: 0, limit: 5000 });
  const noteList: BackupPayload['notes'] = [];
  for (const n of notePage.items) {
    const full = await noteRepository.findById(n.id, workspaceId);
    noteList.push({ id: n.id, title: n.title, content: full?.content ?? '', createdAt: n.createdAt });
  }

  const pluginMetaOut: NonNullable<BackupPayload['pluginFileRecords']> = [];
  const pluginBinsOut: NonNullable<BackupPayload['pluginBinaries']> = new Map();
  try {
    const allPluginRecords = await pluginFileRepository.listByWorkspace(workspaceId);
    for (const rec of allPluginRecords) {
      try {
        const bytes = await readStoredObjectBytes(rec.providerId, rec.objectKey);
        pluginBinsOut.set(`plugin-files/${rec.id}`, bytes);
        pluginMetaOut.push({ id: rec.id, kind: rec.kind, fileName: rec.fileName, mimeType: rec.mimeType, checksum: rec.checksum });
      } catch { /* 文件已丢失跳过 */ }
    }
  } catch { /* 插件文件仓储不可用时跳过 */ }

  const threadList: BackupPayload['threads'] = [];
  const threadsPage = await conversationRepository.listPage(workspaceId, { offset: 0, limit: 5000, query: '' });
  let totalMessages = 0;
  for (const t of threadsPage.items) {
    const detail = await conversationRepository.findById(t.id, workspaceId);
    if (!detail) continue;
    totalMessages += detail.messages.length;
    threadList.push({
      title: detail.title,
      knowledgeBaseIds: detail.knowledgeBaseIds ?? (detail.knowledgeBaseId ? [detail.knowledgeBaseId] : []),
      ...(detail.model ? { model: detail.model } : {}),
      createdAt: detail.createdAt,
      updatedAt: detail.updatedAt,
      messages: detail.messages.map(m => ({
        role: m.role, content: m.content,
        ...(m.reasoning ? { reasoning: m.reasoning } : {}),
        ...(m.citations && m.citations.length > 0 ? { citations: m.citations } : {}),
        ...(m.citationValidation ? { citationValidation: m.citationValidation } : {}),
        ...(m.knowledgeBaseId ? { knowledgeBaseId: m.knowledgeBaseId } : {}),
        ...(m.knowledgeBaseIds && m.knowledgeBaseIds.length > 0 ? { knowledgeBaseIds: m.knowledgeBaseIds } : {}),
        ...(m.knowledgeBaseName ? { knowledgeBaseName: m.knowledgeBaseName } : {}),
        ...(m.attachments && m.attachments.length > 0 ? { attachments: m.attachments } : {}),
        ...(m.artifacts && m.artifacts.length > 0 ? { artifacts: m.artifacts } : {}),
        ...(m.widgets && m.widgets.length > 0 ? { widgets: m.widgets } : {}),
        createdAt: m.createdAt,
      })),
    });
  }

  const manifest: BackupManifest = {
    format: 'knowria-workspace-backup',
    version: 1,
    createdAt: new Date().toISOString(),
    workspaceName,
    counts: {
      knowledgeBases: kbList.length,
      documents: documentsOut.length,
      notes: noteList.length,
      threads: threadList.length,
      messages: totalMessages,
      binaryFiles: binaries.size,
    },
    files: [],
  };

  const zipEntries: Array<{ name: string; data: Buffer }> = [
    { name: 'workspace.json', data: Buffer.from(JSON.stringify({ knowledgeBases: kbList, documents: documentsOut, notes: noteList, threads: threadList, pluginFileRecords: pluginMetaOut }), 'utf8') },
  ];
  for (const [binPath, bytes] of binaries) {
    zipEntries.push({ name: binPath, data: Buffer.from(bytes) });
  }
  for (const [binPath, bytes] of pluginBinsOut) {
    zipEntries.push({ name: binPath, data: Buffer.from(bytes) });
  }

  const filesWithSize = zipEntries.map(e => ({ path: e.name, size: e.data.length }));
  manifest.files = filesWithSize;

  // 预检 zip 总大小（含原件），防止超大包撑爆内存
  const estimatedBytes = zipEntries.reduce((s, e) => s + e.data.length, 0);
  if (estimatedBytes > MAX_BACKUP_BYTES) {
    throw new Error(`工作区原件总体积超过 ${Math.round(MAX_BACKUP_BYTES / 1024 / 1024)} MB 单包备份上限，建议先按知识库分别导出`);
  }

  const manifestBuffer = Buffer.from(JSON.stringify(manifest, null, 2), 'utf8');
  const buffer = buildZipBuffer([{ name: 'manifest.json', data: manifestBuffer }, ...zipEntries]);
  return { buffer, manifest };
}

/** 解析并校验备份包（恢复前预检）。 */
export async function inspectWorkspaceBackupZip(zipBuffer: Buffer): Promise<{ ok: boolean; manifest: BackupManifest; warnings: string[]; payload: BackupPayload }> {
  if (!zipBuffer || zipBuffer.length === 0) throw new Error('备份文件为空');
  if (zipBuffer.length > MAX_BACKUP_BYTES) throw new Error('备份文件超过 512 MB 单包大小上限');
  const entries = await readZipEntries(zipBuffer);
  const manifest = readJson<BackupManifest>(entries, 'manifest.json');
  if (!manifest || manifest.format !== 'knowria-workspace-backup') {
    throw new Error('这不是 Knowria 的全量备份包（缺少 manifest.json 标识）');
  }
  if (manifest.version !== 1) throw new Error(`备份包版本 ${manifest.version} 暂不支持恢复`);
  const payload = readJson<Pick<BackupPayload, 'knowledgeBases' | 'documents' | 'notes' | 'threads' | 'pluginFileRecords'>>(entries, 'workspace.json');
  if (!payload || !Array.isArray(payload.knowledgeBases) || !Array.isArray(payload.documents)) {
    throw new Error('备份包中的 workspace.json 数据不完整');
  }

  const warnings: string[] = [];
  let binaryCount = 0;
  const binaries = new Map<string, Uint8Array>();
  const pluginBinaries = new Map<string, Uint8Array>();
  for (const pf of payload.pluginFileRecords ?? []) {
    const b = entries.get(`plugin-files/${pf.id}`);
    if (b) pluginBinaries.set(pf.id, new Uint8Array(b));
  }
  for (const doc of payload.documents) {
    const bin = entries.get(`sources/${doc.id}.bin`);
    if (bin) { binaries.set(`sources/${doc.id}.bin`, new Uint8Array(bin)); binaryCount += 1; }
    if (!doc.content && !bin) warnings.push(`资料《${doc.title}》在备份中没有正文或原件文件，已跳过`);
  }
  if (manifest.counts.documents !== payload.documents.length) {
    warnings.push('资料数量与清单记录略有出入（已按实际可恢复条目处理）');
  }

  const fullPayload: BackupPayload = {
    manifest: { ...manifest, counts: { ...manifest.counts, binaryFiles: binaryCount } },
    knowledgeBases: payload.knowledgeBases,
    documents: payload.documents,
    notes: payload.notes ?? [],
    threads: payload.threads ?? [],
    pluginFileRecords: payload.pluginFileRecords ?? [],
    pluginBinaries,
    binaries,
  };
  return { ok: true, manifest: fullPayload.manifest, warnings, payload: fullPayload };
}

/**
 * 执行恢复：
 * - into_new_workspace：创建一个新空间（推荐，完全不触碰现有空间任何数据）
 * - merge_current_workspace：合并到当前工作区（知识库同名则按标题跳过重复项或新建独立名称，全部资料用新 ID 写入，绝不覆盖现有资料）
 */
export async function restoreWorkspaceBackup(
  zipBuffer: Buffer,
  mode: RestoreMode,
  context: RequestContext,
): Promise<RestoreSummary> {
  authorizeWorkspaceAction(context, 'write');
  const { manifest, payload, warnings } = await inspectWorkspaceBackupZip(zipBuffer);
  const restoreWarnings: string[] = [...warnings];

  let targetWorkspaceId = context.workspaceId;
  let targetWorkspaceName = manifest.workspaceName;

  if (mode === 'into_new_workspace') {
    const newWsId = `workspace-${randomUUID()}`;
    targetWorkspaceName = `${manifest.workspaceName}（恢复 ${new Date().toLocaleDateString('zh-CN')}）`.slice(0, 100);
    await workspaceRepository.create({ id: newWsId, name: targetWorkspaceName, kind: 'team', createdBy: context.userId });
    targetWorkspaceId = newWsId;
  }

  // 逐库恢复知识库，建立 oldKbId -> newKbId 映射
  const kbIdMap = new Map<string, string>();
  const existingKbs = await knowledgeBaseRepository.list(targetWorkspaceId);
  let restoredKbs = 0;

  for (const kb of payload.knowledgeBases) {
    let name = kb.name || '恢复的知识库';
    if (existingKbs.some(k => k.name === name)) {
      name = `${name}（恢复）`.slice(0, 80);
      // 若仍有重名再追加序号
      let suffix = 2;
      while (existingKbs.some(k => k.name === name)) name = `${kb.name}（恢复 ${suffix++}）`.slice(0, 80);
    }
    // 检索参数保留备份值，但向量/重排凭据与端点统一跟随目标机器的全局模型配置，避免跨机密钥失效
    const ragBackup = kb.rag && typeof kb.rag === 'object' ? kb.rag as Record<string, unknown> : {};
    const safeRag = createDefaultKnowledgeBaseRagConfig();
    if (typeof ragBackup.chunkSize === 'number' && ragBackup.chunkSize >= 100) safeRag.chunkSize = ragBackup.chunkSize;
    if (typeof ragBackup.chunkOverlap === 'number' && ragBackup.chunkOverlap >= 0) safeRag.chunkOverlap = ragBackup.chunkOverlap;
    if (typeof ragBackup.topK === 'number' && ragBackup.topK >= 1) safeRag.topK = ragBackup.topK;
    if (typeof ragBackup.scoreThreshold === 'number') safeRag.scoreThreshold = ragBackup.scoreThreshold;
    if (ragBackup.retrievalMode === 'vector' || ragBackup.retrievalMode === 'keyword' || ragBackup.retrievalMode === 'hybrid') {
      safeRag.retrievalMode = ragBackup.retrievalMode;
    }
    if (typeof ragBackup.icon === 'string' && ragBackup.icon) {
      safeRag.icon = ragBackup.icon as typeof safeRag.icon;
    }
    const created = await knowledgeBaseRepository.create(name, kb.description || '从备份包恢复', safeRag, targetWorkspaceId, context.userId);
    kbIdMap.set(kb.id, created.id);
    existingKbs.push(created);
    restoredKbs += 1;
  }

  let restoredDocs = 0;
  const docIdMap = new Map<string, string>();
  for (const doc of payload.documents) {
    const targetKbId = kbIdMap.get(doc.knowledgeBaseId);
    if (!targetKbId) continue;
    const bin = payload.binaries.get(`sources/${doc.id}.bin`);
    const contentText = doc.content || (bin && doc.mimeType.startsWith('text/') ? new TextDecoder().decode(bin) : '') || '';
    try {
      const created = await documentRepository.create({
        knowledgeBaseId: targetKbId,
        title: doc.title || '未命名资料',
        sourceType: doc.sourceType || (bin ? 'file' : 'text'),
        ...(doc.sourceUrl ? { sourceUrl: doc.sourceUrl } : {}),
        mimeType: doc.mimeType || 'text/plain',
        content: contentText || '(二进制原件，已恢复)',
        parsedContent: contentText || undefined,
        summary: doc.summary || '',
        keywords: doc.keywords || [],
        folderPath: doc.folderPath || '',
        sizeBytes: bin ? bin.byteLength : Buffer.byteLength(contentText, 'utf8'),
        status: 'ready',
      });
      await documentRepository.update(created.id, { tags: doc.tags || [], folderPath: doc.folderPath || '' });

      // 恢复原件二进制到当前默认存储驱动
      if (bin) {
        await storeDocumentSource({
          documentId: created.id,
          knowledgeBaseId: targetKbId,
          content: contentText,
          contentType: doc.mimeType || 'application/octet-stream',
          sourceBytes: bin,
          recordSyncChange: false,
        });
      }

      // 恢复切片（使用全文索引让资料立即可搜；语义向量可由用户点「一键补建语义索引」生成）
      const chunks = doc.chunks?.filter(c => c.content.trim()) ?? [];
      if (chunks.length > 0) {
        await indexRepository.replaceDocumentTextIndex({
          documentId: created.id,
          knowledgeBaseId: targetKbId,
          chunks: chunks.map(c => c.content),
          enabledChunks: chunks.map(c => c.enabled),
          chunkerVersion: 'backup-restore-v1',
          recordSyncChange: false,
        });
      } else if (contentText.trim()) {
        const autoChunks = markdownChunker.chunk(contentText, { chunkSize: 900, chunkOverlap: 120 });
        await indexRepository.replaceDocumentTextIndex({
          documentId: created.id,
          knowledgeBaseId: targetKbId,
          chunks: autoChunks,
          chunkerVersion: 'backup-restore-auto',
          recordSyncChange: false,
        });
      }

      docIdMap.set(doc.id, created.id);
      restoredDocs += 1;
    } catch (error) {
      restoreWarnings.push(`资料《${doc.title}》恢复失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // 恢复笔记（写入目标工作区）
  let restoredNotes = 0;
  for (const n of payload.notes) {
    try {
      await noteRepository.create(n.title || '未命名笔记', n.content || '', null, targetWorkspaceId, context.userId);
      restoredNotes += 1;
    } catch (error) {
      restoreWarnings.push(`笔记《${n.title}》恢复失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // 恢复插件文件（新 ID 写入默认存储驱动，建立 oldFileId -> newFileId 映射）
  const fileIdMap = new Map<string, string>();
  const { createArtifactPluginFile, createUploadedPluginFile } = await import('./plugin-file-service.ts');
  for (const meta of payload.pluginFileRecords ?? []) {
    const bytes = payload.pluginBinaries?.get(meta.id);
    if (!bytes) continue;
    try {
      const created = meta.kind === 'artifact'
        ? await createArtifactPluginFile({ workspaceId: targetWorkspaceId, fileName: meta.fileName, mimeType: meta.mimeType, bytes })
        : await createUploadedPluginFile({ workspaceId: targetWorkspaceId, fileName: meta.fileName, mimeType: meta.mimeType, bytes });
      fileIdMap.set(meta.id, created.id);
    } catch (error) {
      restoreWarnings.push(`对话文件《${meta.fileName}》恢复失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // 恢复对话（映射知识库 ID 引用到新库）
  let restoredThreads = 0;
  for (const t of payload.threads) {
    try {
      const mapKb = (id?: string | null) => (id ? kbIdMap.get(id) : undefined);
      const mappedKbIds = (t.knowledgeBaseIds ?? []).map(id => mapKb(id)).filter((v): v is string => Boolean(v));
      const baseTime = Date.parse(t.createdAt || new Date().toISOString());
      await conversationRepository.importThreadDetail({
        id: randomUUID(),
        title: t.title,
        knowledgeBaseId: mappedKbIds[0] ?? null,
        knowledgeBaseIds: mappedKbIds,
        ...(t.model ? { model: t.model } : {}),
        messageCount: t.messages.length,
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
        messages: t.messages.map((m, i) => {
          const mKbIds = (m.knowledgeBaseIds && m.knowledgeBaseIds.length > 0 ? m.knowledgeBaseIds : (m.knowledgeBaseId ? [m.knowledgeBaseId] : []))
            .map(id => mapKb(id))
            .filter((v): v is string => Boolean(v));
          const finalKbIds = mKbIds.length > 0 ? mKbIds : mappedKbIds;
          const mappedCitations = (m.citations ?? [])
            .map(c => {
              const mappedDocId = docIdMap.get(c.documentId);
              const mappedKbId = mapKb(c.knowledgeBaseId);
              // 引用指向的资料若未随备份恢复，则不挂悬空引用
              if (!mappedDocId || !mappedKbId) return null;
              return { ...c, documentId: mappedDocId, knowledgeBaseId: mappedKbId };
            })
            .filter((c): c is CitationItem => c !== null);
          const validIso = m.createdAt && !Number.isNaN(Date.parse(m.createdAt))
            ? m.createdAt
            : new Date(baseTime + i).toISOString();
          return {
            id: randomUUID(),
            threadId: '',
            role: (m.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
            content: m.content,
            ...(m.reasoning ? { reasoning: m.reasoning } : {}),
            ...(mappedCitations.length > 0 ? { citations: mappedCitations } : {}),
            ...(m.citationValidation && mappedCitations.length > 0 ? { citationValidation: m.citationValidation } : {}),
            knowledgeBaseId: mapKb(m.knowledgeBaseId) ?? finalKbIds[0] ?? null,
            ...(m.knowledgeBaseName ? { knowledgeBaseName: m.knowledgeBaseName } : {}),
            knowledgeBaseIds: finalKbIds,
            ...(t.model ? { model: t.model } : {}),
            attachments: (m.attachments ?? []).map(name => name),
            ...(m.artifacts && m.artifacts.length > 0 ? {
              artifacts: m.artifacts.map(a => {
                const mappedId = fileIdMap.get(a.id);
                return mappedId ? { ...a, id: mappedId } : null;
              }).filter((a): a is ChatMessageArtifact => a !== null),
            } : {}),
            ...(m.widgets && m.widgets.length > 0 ? { widgets: m.widgets.map(w => ({ ...w })) } : {}),
            createdAt: validIso,
          };
        }),
      }, targetWorkspaceId, context.userId);
      restoredThreads += 1;
    } catch (error) {
      restoreWarnings.push(`对话《${t.title}》恢复失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return {
    workspaceId: targetWorkspaceId,
    workspaceName: targetWorkspaceName,
    restored: { knowledgeBases: restoredKbs, documents: restoredDocs, notes: restoredNotes, threads: restoredThreads },
    warnings: restoreWarnings,
  };
}

/* ==================== 云存储上的备份（上传到用户选定的存储位置） ==================== */

export async function backupWorkspaceToProvider(providerId: string, context: RequestContext): Promise<{ key: string; sizeBytes: number; manifest: BackupManifest }> {
  authorizeWorkspaceAction(context, 'manage-instance');
  const provider = await storageProviderRepository.findById(providerId);
  if (!provider || !provider.enabled) throw new Error('指定的存储位置不存在或未启用');
  const { buffer, manifest } = await createWorkspaceBackupZip(context);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safeName = manifest.workspaceName.replace(/[\\/:*?"<>|\s]+/g, '-');
  const key = `${CLOUD_BACKUP_PREFIX}${safeName}-${stamp}.zip`;
  const driver = await getStorageDriver(providerId);
  await driver.put(key, buffer, 'application/zip');
  return { key, sizeBytes: buffer.length, manifest };
}

async function listPrefixObjects(providerId: string, prefix: string): Promise<CloudBackupFile[]> {
  const config = await storageProviderRepository.findById(providerId);
  if (!config) throw new Error('存储配置不存在');
  if (config.kind === 'local') {
    const { readdir, stat } = await import('node:fs/promises');
    const { join, resolve: r } = await import('node:path');
    const dir = r(config.rootPath || 'data/files', prefix);
    try {
      const entries = await readdir(dir);
      const out: CloudBackupFile[] = [];
      for (const name of entries) {
        if (!name.endsWith('.zip')) continue;
        const full = join(dir, name);
        const st = await stat(full);
        out.push({ key: `${prefix}${name}`, sizeBytes: st.size, lastModified: st.mtime.toISOString() });
      }
      return out.sort((a, b) => (b.lastModified || '').localeCompare(a.lastModified || ''));
    } catch {
      return [];
    }
  }
  // S3 兼容：调用 ListObjectsV2Command
  const { S3Client, ListObjectsV2Command } = await import('@aws-sdk/client-s3');
  const client = new S3Client({
    endpoint: config.endpoint || '',
    region: config.region || 'auto',
    forcePathStyle: config.forcePathStyle ?? false,
    credentials: config.accessKeyId && config.secretAccessKey ? { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey } : undefined,
  });
  const res = await client.send(new ListObjectsV2Command({ Bucket: config.bucket!, Prefix: prefix }));
  return (res.Contents || [])
    .filter(o => o.Key && o.Key.endsWith('.zip'))
    .map(o => ({ key: o.Key!, sizeBytes: o.Size || 0, ...(o.LastModified ? { lastModified: o.LastModified.toISOString() } : {}) }))
    .sort((a, b) => (b.lastModified || '').localeCompare(a.lastModified || ''));
}

export async function listCloudBackups(providerId: string, context: RequestContext): Promise<CloudBackupFile[]> {
  authorizeWorkspaceAction(context, 'manage-instance');
  return listPrefixObjects(providerId, CLOUD_BACKUP_PREFIX);
}

async function readCloudObject(providerId: string, key: string): Promise<Buffer> {
  if (!key.startsWith(CLOUD_BACKUP_PREFIX) || key.includes('..')) throw new Error('非法的备份对象路径');
  const config = await storageProviderRepository.findById(providerId);
  if (!config) throw new Error('存储配置不存在');
  const driver = await getStorageDriver(providerId);
  const stream = await driver.get(key);
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  return Buffer.from(bytes);
}

export async function inspectCloudBackup(providerId: string, key: string, context: RequestContext): Promise<BackupManifest> {
  authorizeWorkspaceAction(context, 'manage-instance');
  const buffer = await readCloudObject(providerId, key);
  const { manifest } = await inspectWorkspaceBackupZip(buffer);
  return manifest;
}

export async function restoreCloudBackup(providerId: string, key: string, mode: RestoreMode, context: RequestContext): Promise<RestoreSummary> {
  authorizeWorkspaceAction(context, 'manage-instance');
  const buffer = await readCloudObject(providerId, key);
  return restoreWorkspaceBackup(buffer, mode, context);
}
