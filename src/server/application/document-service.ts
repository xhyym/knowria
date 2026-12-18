// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { documentRepository } from '../repositories/index.ts';
import { hasPendingStorageCleanupTasks } from '../storage/service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { processStorageCleanupTasks } from '../storage/service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { cleanupExtractedDocumentImages } from './knowledge-enrichment-service.ts';

/** 读取知识库内的文档列表，保持 API 路由不直接依赖数据库实现。 */
export function listKnowledgeBaseDocuments(knowledgeBaseId: string) {
  return documentRepository.listByKnowledgeBase(knowledgeBaseId);
}

/** 通过资料仓储端口读取当前知识库的分页结果。 */
export function listKnowledgeBaseDocumentsPage(knowledgeBaseId: string, input: { offset: number; limit: number; query?: string }) {
  return documentRepository.listPageByKnowledgeBase(knowledgeBaseId, input);
}

/** 读取文档切片，供调试索引与检索结果使用。 */
export function listDocumentChunks(documentId: string) {
  return documentRepository.listChunks(documentId);
}

/** 删除文档后立即尝试清理对象存储，并返回仍待重试的清理状态。 */
export async function removeDocument(documentId: string): Promise<{ deleted: boolean; cleanupPending: boolean }> {
  await cleanupExtractedDocumentImages(documentId);
  const deleted = await documentRepository.delete(documentId);
  if (!deleted) return { deleted: false, cleanupPending: false };
  await processStorageCleanupTasks();
  return { deleted: true, cleanupPending: await hasPendingStorageCleanupTasks() };
}
