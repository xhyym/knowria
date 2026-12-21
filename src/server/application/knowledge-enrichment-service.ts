import { randomUUID } from 'node:crypto';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type {
  DocumentMindMapNode,
  DocumentMindMapRecord,
  DocumentMindMapStatusSummary,
  KnowledgeGalleryImage,
  KnowledgeGalleryPage,
  KnowledgeMindMapRecord,
  KnowledgeMindMapTopicNode,
  MindMapGenerationProgress,
} from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { streamChatCompletion } from '../ai.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { ExtractedDocumentImage } from '../parsers/types.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import {
  documentRepository,
  knowledgeBaseRepository,
  knowledgeEnrichmentRepository,
  settingsRepository,
} from '../repositories/index.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { StoredDocumentImageRecord } from '../repositories/knowledge-enrichment-repository.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import {
  deleteStoredObjectBestEffort,
  readStoredObjectBytes,
  storeExtractedDocumentImage,
} from '../storage/service.ts';

/** 文档入库后持久化自动提取的内嵌图片资产，并回收旧记录对象。 */
export async function persistExtractedDocumentImages(
  documentId: string,
  knowledgeBaseId: string,
  extractedImages: ExtractedDocumentImage[] | undefined,
): Promise<number> {
  const previous = await knowledgeEnrichmentRepository.listDocumentImagesByDocument(documentId);
  if (!extractedImages || extractedImages.length === 0) {
    if (previous.length > 0) {
      await knowledgeEnrichmentRepository.deleteDocumentImagesByDocument(documentId);
      await Promise.all(previous.map(item => deleteStoredObjectBestEffort(item.storageProviderId, item.objectKey)));
    }
    return 0;
  }

  const now = new Date().toISOString();
  const storedRecords: StoredDocumentImageRecord[] = [];
  for (const img of extractedImages) {
    const imageId = randomUUID();
    try {
      const stored = await storeExtractedDocumentImage({
        imageId,
        documentId,
        knowledgeBaseId,
        bytes: img.bytes,
        contentType: img.mimeType,
      });
      storedRecords.push({
        id: imageId,
        knowledgeBaseId,
        documentId,
        imageIndex: img.imageIndex,
        ...(img.pageNumber !== undefined ? { pageNumber: img.pageNumber } : {}),
        mimeType: img.mimeType,
        sizeBytes: stored.sizeBytes,
        ...(img.width !== undefined ? { width: img.width } : {}),
        ...(img.height !== undefined ? { height: img.height } : {}),
        ...(img.caption ? { caption: img.caption } : {}),
        storageProviderId: stored.providerId,
        objectKey: stored.objectKey,
        createdAt: now,
      });
    } catch (error) {
      console.error(`保存文档 ${documentId} 的第 ${img.imageIndex} 张提取图片失败：`, error);
    }
  }

  await knowledgeEnrichmentRepository.replaceDocumentImages(documentId, storedRecords);
  if (previous.length > 0) {
    await Promise.all(previous.map(item => deleteStoredObjectBestEffort(item.storageProviderId, item.objectKey)));
  }
  return storedRecords.length;
}

/** 删除文档前清理其所有提取图片的底层存储对象。 */
export async function cleanupExtractedDocumentImages(documentId: string): Promise<void> {
  const removed = await knowledgeEnrichmentRepository.deleteDocumentImagesByDocument(documentId);
  if (removed.length === 0) return;
  await Promise.all(removed.map(item => deleteStoredObjectBestEffort(item.storageProviderId, item.objectKey)));
}

/** 汇总知识库内所有真实图片（文档自动抽出的内嵌图 + 独立上传的图片文档）。 */
export async function listKnowledgeBaseGalleryImages(knowledgeBaseId: string): Promise<KnowledgeGalleryImage[]> {
  const [docs, extracted] = await Promise.all([
    documentRepository.listByKnowledgeBase(knowledgeBaseId),
    knowledgeEnrichmentRepository.listDocumentImagesByKnowledgeBase(knowledgeBaseId),
  ]);
  const docMap = new Map(docs.map(doc => [doc.id, doc]));
  const items: KnowledgeGalleryImage[] = [];

  // 1. 文档内自动提取出的插图 / 图表
  for (const img of extracted) {
    const parent = docMap.get(img.documentId);
    if (!parent) continue;
    items.push({
      id: img.id,
      kind: 'extracted',
      knowledgeBaseId: img.knowledgeBaseId,
      documentId: img.documentId,
      documentTitle: parent.title,
      documentMimeType: parent.mimeType,
      documentSourceType: parent.sourceType,
      imageIndex: img.imageIndex,
      ...(img.pageNumber !== undefined ? { pageNumber: img.pageNumber } : {}),
      mimeType: img.mimeType,
      sizeBytes: img.sizeBytes,
      ...(img.width !== undefined ? { width: img.width } : {}),
      ...(img.height !== undefined ? { height: img.height } : {}),
      ...(img.caption ? { caption: img.caption } : {}),
      createdAt: img.createdAt,
    });
  }

  // 2. 用户直接上传的独立图片文件
  for (const doc of docs) {
    if (doc.status !== 'ready' || !doc.mimeType.toLowerCase().startsWith('image/')) continue;
    items.push({
      id: `doc:${doc.id}`,
      kind: 'document',
      knowledgeBaseId: doc.knowledgeBaseId,
      documentId: doc.id,
      documentTitle: doc.title,
      documentMimeType: doc.mimeType,
      documentSourceType: doc.sourceType,
      imageIndex: 1,
      mimeType: doc.mimeType,
      sizeBytes: doc.sizeBytes,
      createdAt: doc.createdAt,
    });
  }

  items.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || a.imageIndex - b.imageIndex);
  return items;
}

/** 返回单篇文档提取出的所有内嵌插图（按 imageIndex 升序），供文档预览器内联渲染。 */
export async function listDocumentGalleryImages(documentId: string): Promise<KnowledgeGalleryImage[]> {
  const [parent, extracted] = await Promise.all([
    documentRepository.findById(documentId),
    knowledgeEnrichmentRepository.listDocumentImagesByDocument(documentId),
  ]);
  if (!parent) return [];
  return extracted
    .map((img): KnowledgeGalleryImage => ({
      id: img.id,
      kind: 'extracted',
      knowledgeBaseId: img.knowledgeBaseId,
      documentId: img.documentId,
      documentTitle: parent.title,
      documentMimeType: parent.mimeType,
      documentSourceType: parent.sourceType,
      imageIndex: img.imageIndex,
      ...(img.pageNumber !== undefined ? { pageNumber: img.pageNumber } : {}),
      mimeType: img.mimeType,
      sizeBytes: img.sizeBytes,
      ...(img.width !== undefined ? { width: img.width } : {}),
      ...(img.height !== undefined ? { height: img.height } : {}),
      ...(img.caption ? { caption: img.caption } : {}),
      createdAt: img.createdAt,
    }))
    .sort((a, b) => a.imageIndex - b.imageIndex);
}

/** 分页返回知识库图片画廊（默认每批 24 张），供前端触底式无限加载使用。 */
export async function listKnowledgeBaseGalleryPage(
  knowledgeBaseId: string,
  options: { offset?: number; limit?: number } = {},
): Promise<KnowledgeGalleryPage> {
  const allItems = await listKnowledgeBaseGalleryImages(knowledgeBaseId);
  const rawLimit = typeof options.limit === 'number' && Number.isFinite(options.limit) ? Math.trunc(options.limit) : 24;
  const limit = Math.max(1, Math.min(100, rawLimit));
  const rawOffset = typeof options.offset === 'number' && Number.isFinite(options.offset) ? Math.trunc(options.offset) : 0;
  const offset = Math.max(0, rawOffset);

  const documentImageCounts: Record<string, number> = {};
  for (const item of allItems) {
    if (item.kind === 'extracted') {
      documentImageCounts[item.documentId] = (documentImageCounts[item.documentId] ?? 0) + 1;
    }
  }

  const items = allItems.slice(offset, offset + limit);
  return {
    items,
    total: allItems.length,
    offset,
    limit,
    hasMore: offset + items.length < allItems.length,
    documentImageCounts,
  };
}

export async function readExtractedGalleryImage(imageId: string): Promise<{
  record: StoredDocumentImageRecord;
  bytes: Uint8Array;
} | undefined> {
  const record = await knowledgeEnrichmentRepository.findDocumentImageById(imageId);
  if (!record) return undefined;
  const bytes = await readStoredObjectBytes(record.storageProviderId, record.objectKey);
  return { record, bytes };
}

export async function getKnowledgeBaseMindMap(knowledgeBaseId: string): Promise<KnowledgeMindMapRecord | null> {
  return (await knowledgeEnrichmentRepository.getMindMap(knowledgeBaseId)) ?? null;
}

function extractJsonObject(rawText: string): Record<string, unknown> {
  const trimmed = rawText.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/iu.exec(trimmed);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace <= firstBrace) {
    throw new Error('模型未返回有效的 JSON 结构');
  }
  return JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;
}

/** 增量扫描尚未闭合的流式 JSON，实时提取已生成的摘要和节点标题与层级，用于前端可视化进度。 */
function extractStreamingMindMapPreview(rawText: string): {
  summary?: string;
  nodes: Array<{ title: string; depth: number }>;
} {
  let inString = false;
  let escaped = false;
  let currentString = '';
  let lastKey: string | null = null;
  let expectingValue = false;
  let braceDepth = 0;
  let summary: string | undefined;
  const nodes: Array<{ title: string; depth: number }> = [];

  const startIdx = rawText.indexOf('{');
  if (startIdx < 0) return { nodes };

  for (let i = startIdx; i < rawText.length; i += 1) {
    const ch = rawText[i]!;
    if (inString) {
      if (escaped) {
        if (ch === 'n' || ch === 'r' || ch === 't') currentString += ' ';
        else if (ch === '"' || ch === '\\' || ch === '/') currentString += ch;
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = false;
        if (expectingValue && lastKey) {
          const val = currentString.trim();
          if (lastKey === 'summary' && braceDepth === 1 && val && !summary) {
            summary = val.slice(0, 100);
          } else if (lastKey === 'title' && braceDepth >= 2 && val) {
            nodes.push({ title: val.slice(0, 42), depth: Math.min(2, braceDepth - 2) });
          }
          expectingValue = false;
          lastKey = null;
        } else {
          lastKey = currentString;
        }
        currentString = '';
        continue;
      }
      currentString += ch;
      continue;
    }

    if (ch === '"') {
      inString = true;
      currentString = '';
    } else if (ch === ':') {
      expectingValue = true;
    } else if (ch === '{') {
      braceDepth += 1;
      expectingValue = false;
      lastKey = null;
    } else if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
      expectingValue = false;
      lastKey = null;
    } else if (ch === ',' || ch === '[' || ch === ']') {
      expectingValue = false;
    }
  }

  return { ...(summary ? { summary } : {}), nodes };
}

function normalizeTopicNodes(
  rawNodes: unknown,
  validDocIds: Set<string>,
  coveredDocIds: Set<string>,
  depth = 0,
): KnowledgeMindMapTopicNode[] {
  if (!Array.isArray(rawNodes) || depth > 2) return [];
  const result: KnowledgeMindMapTopicNode[] = [];
  for (let i = 0; i < rawNodes.length && result.length < 8; i += 1) {
    const item = rawNodes[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const title = typeof rec.title === 'string' ? rec.title.trim().slice(0, 32) : '';
    if (!title) continue;
    const summary = typeof rec.summary === 'string' ? rec.summary.trim().slice(0, 80) : undefined;
    const docIds = Array.isArray(rec.documentIds)
      ? Array.from(
          new Set(
            rec.documentIds
              .filter((id): id is string => typeof id === 'string' && validDocIds.has(id)),
          ),
        )
      : [];
    for (const id of docIds) coveredDocIds.add(id);

    const children = normalizeTopicNodes(rec.children, validDocIds, coveredDocIds, depth + 1);
    if (docIds.length === 0 && children.length === 0) continue;

    result.push({
      id: `topic-${depth}-${i}-${randomUUID().slice(0, 6)}`,
      title,
      ...(summary ? { summary } : {}),
      documentIds: docIds,
      ...(children.length > 0 ? { children } : {}),
    });
  }
  return result;
}

/** 调用当前配置的对话模型分析知识库文档与核心切片，构建结构化 AI 主题知识导图并持久化。 */
export async function generateKnowledgeBaseMindMap(
  knowledgeBaseId: string,
  options: {
    signal?: AbortSignal;
    onProgress?: (progress: MindMapGenerationProgress) => void;
  } = {},
): Promise<KnowledgeMindMapRecord> {
  const emit = (progress: MindMapGenerationProgress) => options.onProgress?.(progress);
  const kb = await knowledgeBaseRepository.findById(knowledgeBaseId);
  if (!kb) throw new Error('知识库不存在');

  emit({
    stage: 'reading',
    progress: 10,
    message: `正在读取「${kb.name}」的文档清单与代表性切片…`,
  });

  const allDocs = await documentRepository.listByKnowledgeBase(knowledgeBaseId);
  const readyDocs = allDocs.filter(doc => doc.status === 'ready');
  if (readyDocs.length === 0) {
    throw new Error('当前知识库还没有已完成索引的资料，请先上传文档后再生成知识导图');
  }

  const settings = await settingsRepository.readGlobal();
  if (!settings.chat.baseUrl.trim() || !settings.chat.model.trim()) {
    throw new Error('尚未配置对话模型端点，请先在「管理后台 → 模型服务」中配置对话模型');
  }

  // 为每篇文档提取标题 + 前 2 段代表性切片（控制总输入长度确保响应迅速）
  const maxDocsForContext = readyDocs.slice(0, 50);
  const docBriefs: string[] = [];
  let charBudget = 13_000;

  for (const doc of maxDocsForContext) {
    const chunks = await documentRepository.listChunks(doc.id);
    const snippet = chunks
      .slice(0, 2)
      .map(c => c.content.replace(/\s+/gu, ' ').trim())
      .join(' ')
      .slice(0, 240);
    const line = `- [ID:${doc.id}] 标题：《${doc.title}》 (${doc.chunkCount}切片)${snippet ? ` 摘要：${snippet}` : ''}`;
    if (charBudget - line.length < 0 && docBriefs.length > 0) break;
    docBriefs.push(line);
    charBudget -= line.length;
  }

  const systemPrompt = [
    '你是 Knowria 知识架构师，擅长将零散资料归纳为清晰、克制的中文思维导图结构。',
    '请根据给定的知识库文档列表，按**内容主题与业务维度**（严禁按 PDF/Word/图片 等文件格式分类）提炼出 2 到 6 个核心主题分支，并将每篇文档的 ID 归类到最贴切的主题节点下（如有必要可再拆 1 层子主题）。',
    '必须只输出一个合法 JSON 对象，不要包含额外解释，格式如下：',
    '{',
    '  "summary": "用一句话（不超过45字）概括本知识库的核心知识脉络",',
    '  "topics": [',
    '    {',
    '      "title": "主题名称（2到10个中文字符）",',
    '      "summary": "一句话说明该主题涵盖的内容（不超过30字）",',
    '      "documentIds": ["文档ID1", "文档ID2"],',
    '      "children": [',
    '        { "title": "可选子主题", "summary": "简短说明", "documentIds": ["文档ID3"] }',
    '      ]',
    '    }',
    '  ]',
    '}',
  ].join('\n');

  const userPrompt = `知识库名称：${kb.name}\n知识库简介：${kb.description || '无'}\n资料列表（共 ${readyDocs.length} 篇）：\n${docBriefs.join('\n')}`;

  emit({
    stage: 'analyzing',
    progress: 24,
    model: settings.chat.model,
    chunkCount: readyDocs.length,
    inputChars: userPrompt.length,
    message: `已读取 ${readyDocs.length} 篇资料（${userPrompt.length} 字符），正在调用 ${settings.chat.model} 归纳主题…`,
  });

  let rawOutput = '';
  let lastEmitTime = 0;
  let lastNodeCount = 0;
  let lastSummary: string | undefined;

  for await (const event of streamChatCompletion(
    settings.chat,
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    { enableThinking: false, signal: options.signal },
  )) {
    if (event.type === 'delta') {
      rawOutput += event.delta;
      const now = Date.now();
      const preview = extractStreamingMindMapPreview(rawOutput);
      const changed = preview.nodes.length !== lastNodeCount || preview.summary !== lastSummary;
      if (changed || now - lastEmitTime >= 220) {
        lastEmitTime = now;
        lastNodeCount = preview.nodes.length;
        lastSummary = preview.summary;
        const pct = Math.min(92, 28 + Math.round(64 * (1 - Math.exp(-rawOutput.length / 750))));
        emit({
          stage: 'streaming',
          progress: pct,
          model: settings.chat.model,
          chunkCount: readyDocs.length,
          inputChars: userPrompt.length,
          charsGenerated: rawOutput.length,
          ...(preview.summary ? { discoveredSummary: preview.summary } : {}),
          discoveredNodes: preview.nodes,
          message:
            preview.nodes.length > 0
              ? `正在流式生成主题分支：已提炼 ${preview.nodes.length} 个节点（${rawOutput.length} 字符）`
              : `模型正在输出导图结构（已接收 ${rawOutput.length} 字符）…`,
        });
      }
    }
  }

  const finalPreview = extractStreamingMindMapPreview(rawOutput);
  emit({
    stage: 'saving',
    progress: 96,
    model: settings.chat.model,
    charsGenerated: rawOutput.length,
    ...(finalPreview.summary ? { discoveredSummary: finalPreview.summary } : {}),
    discoveredNodes: finalPreview.nodes,
    message: '结构生成完成，正在校验文档归类并保存缓存…',
  });

  const parsed = extractJsonObject(rawOutput);
  const validDocIds = new Set(readyDocs.map(doc => doc.id));
  const coveredDocIds = new Set<string>();
  const topics = normalizeTopicNodes(parsed.topics, validDocIds, coveredDocIds, 0);

  // 确保所有已就绪文档都在脑图中可见，不遗漏任何资料
  const uncovered = readyDocs.filter(doc => !coveredDocIds.has(doc.id)).map(doc => doc.id);
  if (uncovered.length > 0) {
    topics.push({
      id: `topic-other-${randomUUID().slice(0, 6)}`,
      title: topics.length === 0 ? '全部知识资料' : '其他参考资料',
      summary: '待进一步归类的知识库文档',
      documentIds: uncovered,
    });
  }

  const summary =
    typeof parsed.summary === 'string' && parsed.summary.trim()
      ? parsed.summary.trim().slice(0, 120)
      : `共梳理 ${readyDocs.length} 份资料，提炼为 ${topics.length} 个核心主题分支`;

  return knowledgeEnrichmentRepository.upsertMindMap({
    knowledgeBaseId,
    status: 'ready',
    model: settings.chat.model,
    documentCount: readyDocs.length,
    summary,
    topics,
    updatedAt: new Date().toISOString(),
  });
}

export async function getDocumentMindMap(documentId: string): Promise<DocumentMindMapRecord | null> {
  return (await knowledgeEnrichmentRepository.getDocumentMindMap(documentId)) ?? null;
}

export async function listKnowledgeBaseDocumentMindMapStatuses(
  knowledgeBaseId: string,
): Promise<DocumentMindMapStatusSummary[]> {
  return knowledgeEnrichmentRepository.listDocumentMindMapStatusesByKnowledgeBase(knowledgeBaseId);
}

function normalizeDocumentMindMapNodes(
  rawNodes: unknown,
  maxChunkIndex: number,
  depth = 0,
): DocumentMindMapNode[] {
  if (!Array.isArray(rawNodes) || depth > 2) return [];
  const limit = depth === 0 ? 7 : depth === 1 ? 6 : 5;
  const result: DocumentMindMapNode[] = [];
  for (let i = 0; i < rawNodes.length && result.length < limit; i += 1) {
    const item = rawNodes[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const title = typeof rec.title === 'string' ? rec.title.trim().slice(0, 42) : '';
    if (!title) continue;
    const summary = typeof rec.summary === 'string' ? rec.summary.trim().slice(0, 96) : undefined;
    const chunkIndices = Array.isArray(rec.chunkIndices)
      ? Array.from(
          new Set(
            rec.chunkIndices
              .map(v => (typeof v === 'number' ? Math.trunc(v) : Number.parseInt(String(v), 10)))
              .filter(n => Number.isFinite(n) && n >= 1 && n <= maxChunkIndex),
          ),
        ).sort((a, b) => a - b)
      : undefined;
    const children = normalizeDocumentMindMapNodes(rec.children, maxChunkIndex, depth + 1);
    result.push({
      id: `docnode-${depth}-${i}-${randomUUID().slice(0, 6)}`,
      title,
      ...(summary ? { summary } : {}),
      ...(chunkIndices && chunkIndices.length > 0 ? { chunkIndices } : {}),
      ...(children.length > 0 ? { children } : {}),
    });
  }
  return result;
}

/** 调用当前配置的对话模型深度拆解单篇文档的章节结构、核心论点与关键细节，构建并持久化单文档思维导图。 */
export async function generateDocumentMindMap(
  documentId: string,
  options: {
    signal?: AbortSignal;
    onProgress?: (progress: MindMapGenerationProgress) => void;
  } = {},
): Promise<DocumentMindMapRecord> {
  const emit = (progress: MindMapGenerationProgress) => options.onProgress?.(progress);
  const doc = await documentRepository.findById(documentId);
  if (!doc) throw new Error('文档不存在');
  if (doc.status !== 'ready') {
    throw new Error('该文档尚未完成索引，请等待解析完成后再生成知识导图');
  }

  emit({
    stage: 'reading',
    progress: 12,
    message: `正在读取《${doc.title}》的文本切片…`,
  });

  const chunks = await documentRepository.listChunks(documentId);
  if (chunks.length === 0) {
    throw new Error('该文档暂无可用文本切片，无法提炼知识导图');
  }

  const settings = await settingsRepository.readGlobal();
  if (!settings.chat.baseUrl.trim() || !settings.chat.model.trim()) {
    throw new Error('尚未配置对话模型端点，请先在「管理后台 → 模型服务」中配置对话模型');
  }

  // 在 16,000 字符预算内覆盖整篇文档（超长文档按首/中/尾均匀抽样，避免只看开头遗漏后半部分）
  const CHAR_BUDGET = 16_000;
  const maxSampledChunks = Math.min(chunks.length, 32);
  const selectedChunks: typeof chunks = [];
  if (chunks.length <= maxSampledChunks) {
    selectedChunks.push(...chunks);
  } else {
    for (let i = 0; i < maxSampledChunks; i += 1) {
      const idx = Math.min(
        chunks.length - 1,
        Math.round((i * (chunks.length - 1)) / (maxSampledChunks - 1)),
      );
      const picked = chunks[idx]!;
      if (!selectedChunks.some(item => item.id === picked.id)) {
        selectedChunks.push(picked);
      }
    }
  }

  const perChunkCap = Math.max(260, Math.floor(CHAR_BUDGET / Math.max(1, selectedChunks.length)));
  const chunkBlocks: string[] = [];
  let remainingBudget = CHAR_BUDGET;
  for (const chunk of selectedChunks) {
    const cleanText = chunk.content.replace(/\r\n/gu, '\n').trim();
    const excerpt = cleanText.slice(0, Math.min(perChunkCap, remainingBudget));
    if (!excerpt) break;
    const block = `[片段#${chunk.chunkIndex + 1}]\n${excerpt}`;
    chunkBlocks.push(block);
    remainingBudget -= block.length;
    if (remainingBudget <= 120) break;
  }

  const cleanDocTitle = doc.title.replace(/\.(md|markdown|docx|doc|pdf|txt|csv|json|html)$/iu, '').trim() || doc.title;

  const systemPrompt = [
    '你是 Knowria 文档知识架构师，擅长将一篇技术或业务文档深度拆解为结构清晰、层次分明的中文思维导图（类似 XMind / NotebookLM 导图）。',
    '请仔细阅读提供的文档片段，按文档自身的逻辑结构提炼出 3 到 6 个一级核心模块，每个一级模块下拆解出 2 到 5 个二级核心要点，必要时可继续下钻 1 层三级具体结论/步骤/关键参数（总共最多 3 层分支）。',
    '每个节点尽量标出它主要来源的片段编号数组 chunkIndices（例如 [1, 2]，编号对应输入中的 [片段#N]），方便用户点击节点溯源原文。',
    '严禁照抄整段原文，每个节点标题要精炼准确、一眼可读；必须只输出一个合法 JSON 对象，不要包含额外解释：',
    '{',
    '  "rootTitle": "精炼的文档中心主题（不超过28字）",',
    '  "summary": "用一句话（不超过55字）概括整篇文档的核心主旨与价值",',
    '  "nodes": [',
    '    {',
    '      "title": "一级核心模块（2~14字）",',
    '      "summary": "一句话说明该模块核心观点（不超过36字）",',
    '      "chunkIndices": [1],',
    '      "children": [',
    '        {',
    '          "title": "二级核心要点（2~20字）",',
    '          "summary": "补充说明或核心结论（可选，不超过42字）",',
    '          "chunkIndices": [1],',
    '          "children": [',
    '            { "title": "三级具体参数 / 步骤 / 案例（可选，2~24字）", "chunkIndices": [1] }',
    '          ]',
    '        }',
    '      ]',
    '    }',
    '  ]',
    '}',
  ].join('\n');

  const userPrompt = `文档标题：《${doc.title}》\n总切片数：${chunks.length}\n\n文档内容片段：\n${chunkBlocks.join('\n\n')}`;

  emit({
    stage: 'analyzing',
    progress: 24,
    model: settings.chat.model,
    chunkCount: chunks.length,
    inputChars: userPrompt.length,
    message: `已读取 ${selectedChunks.length}/${chunks.length} 个切片（${userPrompt.length} 字符），正在调用 ${settings.chat.model} 深度拆解…`,
  });

  let rawOutput = '';
  let lastEmitTime = 0;
  let lastNodeCount = 0;
  let lastSummary: string | undefined;

  for await (const event of streamChatCompletion(
    settings.chat,
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    { enableThinking: false, signal: options.signal },
  )) {
    if (event.type === 'delta') {
      rawOutput += event.delta;
      const now = Date.now();
      const preview = extractStreamingMindMapPreview(rawOutput);
      const changed = preview.nodes.length !== lastNodeCount || preview.summary !== lastSummary;
      if (changed || now - lastEmitTime >= 220) {
        lastEmitTime = now;
        lastNodeCount = preview.nodes.length;
        lastSummary = preview.summary;
        const l1Count = preview.nodes.filter(n => n.depth === 0).length;
        const subCount = preview.nodes.length - l1Count;
        const pct = Math.min(92, 28 + Math.round(64 * (1 - Math.exp(-rawOutput.length / 1100))));
        emit({
          stage: 'streaming',
          progress: pct,
          model: settings.chat.model,
          chunkCount: chunks.length,
          inputChars: userPrompt.length,
          charsGenerated: rawOutput.length,
          ...(preview.summary ? { discoveredSummary: preview.summary } : {}),
          discoveredNodes: preview.nodes,
          message:
            l1Count > 0
              ? `已实时拆解出 ${l1Count} 个核心模块、${subCount} 个要点（${rawOutput.length} 字符）`
              : `模型正在输出文档脉络（已接收 ${rawOutput.length} 字符）…`,
        });
      }
    }
  }

  const finalDocPreview = extractStreamingMindMapPreview(rawOutput);
  emit({
    stage: 'saving',
    progress: 96,
    model: settings.chat.model,
    chunkCount: chunks.length,
    charsGenerated: rawOutput.length,
    ...(finalDocPreview.summary ? { discoveredSummary: finalDocPreview.summary } : {}),
    discoveredNodes: finalDocPreview.nodes,
    message: '模型输出完成，正在校验节点层级与原文切片索引并写入缓存…',
  });

  const parsed = extractJsonObject(rawOutput);
  const nodes = normalizeDocumentMindMapNodes(parsed.nodes, chunks.length, 0);
  if (nodes.length === 0) {
    throw new Error('模型未能从文档中提炼出有效的导图节点，请重试');
  }

  const rootTitle =
    typeof parsed.rootTitle === 'string' && parsed.rootTitle.trim()
      ? parsed.rootTitle.trim().slice(0, 42)
      : cleanDocTitle.slice(0, 42);

  const summary =
    typeof parsed.summary === 'string' && parsed.summary.trim()
      ? parsed.summary.trim().slice(0, 120)
      : `已拆解为 ${nodes.length} 个核心模块，覆盖文档 ${chunks.length} 个片段`;

  return knowledgeEnrichmentRepository.upsertDocumentMindMap({
    documentId,
    knowledgeBaseId: doc.knowledgeBaseId,
    status: 'ready',
    model: settings.chat.model,
    chunkCount: chunks.length,
    rootTitle,
    summary,
    nodes,
    updatedAt: new Date().toISOString(),
  });
}
