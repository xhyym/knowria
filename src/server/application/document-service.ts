// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { documentRepository, indexRepository, knowledgeBaseRepository, settingsRepository } from '../repositories/index.ts';
import type {
  DocumentChunk,
  DocumentContentSearchPage,
  DocumentContentSearchResult,
  DocumentReaderResult,
  KnowledgeDocumentFilters,
  KnowledgeDocument,
} from '../../shared/contracts.ts';
import { hasPendingStorageCleanupTasks, readDocumentSource } from '../storage/service.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { processStorageCleanupTasks } from '../storage/service.ts';
import { replaceDocumentChunks, resolveEffectiveRagConfig } from '../rag.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { cleanupExtractedDocumentImages } from './knowledge-enrichment-service.ts';

/** 读取知识库内的文档列表，保持 API 路由不直接依赖数据库实现。 */
export function listKnowledgeBaseDocuments(knowledgeBaseId: string) {
  return documentRepository.listByKnowledgeBase(knowledgeBaseId);
}

/** 通过资料仓储端口读取当前知识库的分页结果。 */
export function listKnowledgeBaseDocumentsPage(knowledgeBaseId: string, input: { offset: number; limit: number; query?: string } & KnowledgeDocumentFilters) {
  return documentRepository.listPageByKnowledgeBase(knowledgeBaseId, input);
}

/** 读取文档切片，供调试索引与检索结果使用。 */
export function listDocumentChunks(documentId: string) {
  return documentRepository.listChunks(documentId);
}

/** 编辑或新增切片前先重算整篇资料的向量，确保召回索引使用同一 Embedding 配置。 */
async function replaceChunksForDocument(
  documentId: string,
  chunks: Array<{ content: string; enabled: boolean }>,
  recordSyncChange = true,
): Promise<DocumentChunk[]> {
  const content = chunks.map(chunk => chunk.content);
  await replaceDocumentChunks({
    documentId,
    chunks: content,
    enabledChunks: chunks.map(chunk => chunk.enabled),
    recordSyncChange,
  });
  return documentRepository.listChunks(documentId);
}

/** 修改单条切片时保留其它切片的启用状态，并原子替换正文检索索引。 */
export async function updateDocumentChunkContent(
  documentId: string,
  chunkId: string,
  content: string,
): Promise<DocumentChunk[] | undefined> {
  const normalizedContent = content.trim();
  if (!normalizedContent || normalizedContent.length > 20_000 || /[\u0000\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(normalizedContent)) {
    throw new Error('切片内容不能为空、不能超过 20000 个字符或包含控制字符');
  }
  const existingChunks = await documentRepository.listChunks(documentId);
  const selectedIndex = existingChunks.findIndex(chunk => chunk.id === chunkId);
  if (selectedIndex < 0) return undefined;
  const updatedChunks = existingChunks.map((chunk, index) => ({
    content: index === selectedIndex ? normalizedContent : chunk.content,
    enabled: chunk.enabled,
  }));
  return replaceChunksForDocument(documentId, updatedChunks);
}

/** 手动增加标准问答切片，避免问答内容混入原文解析文件。 */
export async function addDocumentQuestionAnswerChunk(
  documentId: string,
  input: { question: string; answer: string },
): Promise<DocumentChunk[]> {
  const question = input.question.trim();
  const answer = input.answer.trim();
  if (!question || question.length > 2_000 || /[\u0000-\u001f\u007f]/u.test(question)) throw new Error('问题不能为空、不能超过 2000 个字符或包含控制字符');
  if (!answer || answer.length > 16_000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(answer)) throw new Error('答案不能为空、不能超过 16000 个字符或包含控制字符');
  const existingChunks = await documentRepository.listChunks(documentId);
  if (existingChunks.length >= 1_000) throw new Error('单篇资料最多支持 1000 条切片');
  return replaceChunksForDocument(documentId, [
    ...existingChunks.map(chunk => ({ content: chunk.content, enabled: chunk.enabled })),
    { content: `问题：${question}\n答案：${answer}`, enabled: true },
  ]);
}

/** 切换单条切片的召回状态，禁用内容仍保留给维护者查看。 */
export async function setDocumentChunkEnabled(
  documentId: string,
  chunkId: string,
  enabled: boolean,
  recordSyncChange = true,
): Promise<DocumentChunk | undefined> {
  return indexRepository.setChunkEnabled(documentId, chunkId, enabled, { recordSyncChange });
}

/** 校验并保存资料的文件夹路径与标签，供个人整理和后续团队筛选复用。 */
export async function updateDocumentOrganization(
  documentId: string,
  input: { folderPath?: string; tags?: string[] },
): Promise<KnowledgeDocument | undefined> {
  const document = await documentRepository.findById(documentId);
  if (!document) return undefined;
  const folderPath = input.folderPath?.trim() ?? document.folderPath;
  const tags = input.tags ?? document.tags;
  if (folderPath.length > 500 || /[\u0000-\u001f\u007f]/u.test(folderPath)) throw new Error('文件夹路径无效或超过 500 个字符');
  if (tags.length > 30 || tags.some(tag => typeof tag !== 'string' || !tag.trim() || tag.length > 50 || /[\u0000-\u001f\u007f]/u.test(tag))) throw new Error('标签数量或内容超出限制');
  const normalizedTags = [...new Set(tags.map(tag => tag.trim().toLocaleLowerCase()))];
  await documentRepository.update(documentId, { folderPath, tags: normalizedTags });
  return documentRepository.findById(documentId);
}

/** 将资料和已有索引原子移动到同工作区的另一个知识库。 */
export async function moveDocumentToKnowledgeBase(
  documentId: string,
  targetKnowledgeBaseId: string,
  expectedSourceKnowledgeBaseId?: string,
): Promise<KnowledgeDocument | undefined> {
  return documentRepository.moveToKnowledgeBase(documentId, targetKnowledgeBaseId, expectedSourceKnowledgeBaseId);
}

/** 批量移动逐篇执行，遇到单篇错误时保留其余成功结果供界面反馈。 */
export async function moveDocumentsToKnowledgeBase(
  documentIds: string[],
  sourceKnowledgeBaseId: string,
  targetKnowledgeBaseId: string,
): Promise<{ movedIds: string[]; failed: Array<{ documentId: string; message: string }> }> {
  const movedIds: string[] = [];
  const failed: Array<{ documentId: string; message: string }> = [];
  for (const documentId of documentIds) {
    try {
      const document = await documentRepository.findById(documentId);
      if (!document || document.knowledgeBaseId !== sourceKnowledgeBaseId) {
        failed.push({ documentId, message: '资料已不存在或不属于当前知识库' });
        continue;
      }
      const duplicate = await documentRepository.findByKnowledgeBaseAndTitle(targetKnowledgeBaseId, document.title);
      if (duplicate) {
        failed.push({ documentId, message: `目标知识库已有同名资料「${duplicate.title}」` });
        continue;
      }
      const moved = await documentRepository.moveToKnowledgeBase(documentId, targetKnowledgeBaseId, sourceKnowledgeBaseId);
      if (!moved) {
        failed.push({ documentId, message: '资料状态已变化，请刷新后重试' });
        continue;
      }
      movedIds.push(documentId);
    } catch (error) {
      failed.push({
        documentId,
        message: error instanceof Error ? error.message : '移动资料时发生未知错误',
      });
    }
  }
  return { movedIds, failed };
}

/** Embedding 空间变更后向量键不再匹配，目标知识库需要重建索引。 */
export async function shouldReindexAfterMovingDocuments(
  sourceKnowledgeBaseId: string,
  targetKnowledgeBaseId: string,
  movedDocumentIds: string[],
): Promise<boolean> {
  if (movedDocumentIds.length === 0) return false;
  const [sourceKnowledgeBase, targetKnowledgeBase, globalSettings, movedDocuments] = await Promise.all([
    knowledgeBaseRepository.findById(sourceKnowledgeBaseId),
    knowledgeBaseRepository.findById(targetKnowledgeBaseId),
    settingsRepository.readGlobal(),
    Promise.all(movedDocumentIds.map(documentId => documentRepository.findById(documentId))),
  ]);
  if (!sourceKnowledgeBase || !targetKnowledgeBase) return true;
  const sourceEmbedding = resolveEffectiveRagConfig(sourceKnowledgeBase, globalSettings).embedding;
  const targetEmbedding = resolveEffectiveRagConfig(targetKnowledgeBase, globalSettings).embedding;
  const normalizeEndpoint = (value: string): string => value.trim().replace(/\/+$/u, '');
  const sameEndpointAndModel = (sourceEmbedding.providerId ?? 'openai-compatible') === (targetEmbedding.providerId ?? 'openai-compatible')
    && normalizeEndpoint(sourceEmbedding.baseUrl) === normalizeEndpoint(targetEmbedding.baseUrl)
    && sourceEmbedding.model.trim() === targetEmbedding.model.trim();
  const configuredDimensionsDiffer = sourceEmbedding.dimensions !== targetEmbedding.dimensions
    && (sourceEmbedding.dimensions > 0 || targetEmbedding.dimensions > 0);
  const sourceDocumentIndexMismatch = movedDocuments.some(document => document !== undefined
    && ((document.embeddingModel !== undefined && document.embeddingModel !== sourceEmbedding.model)
      || (sourceEmbedding.dimensions > 0 && document.embeddingDimensions !== sourceEmbedding.dimensions)));
  const targetDimensionsMismatch = targetEmbedding.dimensions > 0
    && movedDocuments.some(document => document?.embeddingDimensions !== targetEmbedding.dimensions);
  return !sameEndpointAndModel || configuredDimensionsDiffer || sourceDocumentIndexMismatch || targetDimensionsMismatch;
}

/** 读取已解析正文，源文件二进制继续由独立下载接口处理。 */
export async function readDocumentForReader(documentId: string): Promise<DocumentReaderResult | undefined> {
  const document = await documentRepository.findById(documentId);
  if (!document) return undefined;
  let content = await documentRepository.readContent(documentId);
  if (!content) {
    try {
      // 历史纯文本/网页/笔记导入的正文在挂载对象存储时从 raw_content 释放，未写入 parsed_content 时从存储原件回读。
      content = await readDocumentSource(documentId);
    } catch {
      content = undefined;
    }
  }
  return { document, content: content ?? null };
}

function buildSafeFtsQuery(query: string): string {
  const tokens = query.match(/[\p{L}\p{N}_]+/gu) ?? [];
  return tokens.slice(0, 24).map(token => `"${token.replaceAll('"', '""')}"`).join(' OR ');
}

/** 使用知识库已有的全文索引检索正文切片，并保留命中顺序供阅读器定位。 */
export async function searchKnowledgeBaseDocumentContent(
  knowledgeBaseId: string,
  input: { query: string; offset: number; limit: number } & KnowledgeDocumentFilters,
): Promise<DocumentContentSearchPage> {
  const query = input.query.trim();
  if (!query) return { items: [], total: 0, offset: input.offset, limit: input.limit };
  const ftsQuery = buildSafeFtsQuery(query);
  let ranked: Array<{ chunkId: string; score: number }> = [];
  let total = 0;
  if (ftsQuery) {
    [ranked, total] = await Promise.all([
      indexRepository.searchChunksFts(knowledgeBaseId, ftsQuery, input.limit, input.offset, input),
      indexRepository.countChunksFts(knowledgeBaseId, ftsQuery, input),
    ]);
  }
  if (total === 0) {
    // FTS 的语言分词器可能无法处理某些混合中英文短语，保留精确子串兜底。
    const lowerQuery = query.toLocaleLowerCase();
    const matches = (await indexRepository.listKnowledgeBaseChunks(knowledgeBaseId, input))
      .filter(chunk => chunk.content.toLocaleLowerCase().includes(lowerQuery))
      .map(chunk => ({
        chunkId: chunk.id,
        score: Math.min(1, query.length / Math.max(1, chunk.content.length)),
        chunk,
      }));
    total = matches.length;
    return {
      items: matches.slice(input.offset, input.offset + input.limit).map(({ chunk, score }) => ({
        chunkId: chunk.id,
        documentId: chunk.documentId,
        documentTitle: chunk.documentTitle,
        chunkIndex: chunk.chunkIndex,
        content: chunk.content,
        score,
      })),
      total,
      offset: input.offset,
      limit: input.limit,
    };
  }
  const chunks = await indexRepository.getChunksByIds(ranked.map(item => item.chunkId));
  const chunksById = new Map(chunks.map(chunk => [chunk.chunkId, chunk]));
  const items: DocumentContentSearchResult[] = ranked.flatMap(result => {
    const chunk = chunksById.get(result.chunkId);
    return chunk ? [{
      chunkId: chunk.chunkId,
      documentId: chunk.documentId,
      documentTitle: chunk.documentTitle,
      chunkIndex: chunk.chunkIndex,
      content: chunk.content,
      score: result.score,
    }] : [];
  });
  return { items, total, offset: input.offset, limit: input.limit };
}

/** 批量删除逐篇复用清理流程，返回部分失败明细，便于前端保留未删除项。 */
export async function removeDocuments(documentIds: string[]): Promise<{
  deletedIds: string[];
  failed: Array<{ documentId: string; message: string }>;
}> {
  const deletedIds: string[] = [];
  const failed: Array<{ documentId: string; message: string }> = [];
  for (const documentId of documentIds) {
    try {
      const result = await removeDocument(documentId);
      if (result.deleted) deletedIds.push(documentId);
      else failed.push({ documentId, message: '文档不存在或已被删除' });
    } catch (error) {
      failed.push({ documentId, message: error instanceof Error ? error.message : '删除失败' });
    }
  }
  return { deletedIds, failed };
}

/** 删除文档后立即尝试清理对象存储，并返回仍待重试的清理状态。 */
export async function removeDocument(documentId: string): Promise<{ deleted: boolean; cleanupPending: boolean }> {
  await cleanupExtractedDocumentImages(documentId);
  const deleted = await documentRepository.delete(documentId);
  if (!deleted) return { deleted: false, cleanupPending: false };
  await processStorageCleanupTasks();
  return { deleted: true, cleanupPending: await hasPendingStorageCleanupTasks() };
}
