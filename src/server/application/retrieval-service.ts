// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { RetrieveRequest, RetrieveResponse } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { retrieveFromKnowledgeBase } from '../rag.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { readRuntimeSettings } from './settings-service.ts';

/** 校验检索输入并使用当前模型配置执行知识库检索。 */
export async function retrieveKnowledgeBase(knowledgeBaseId: string, request: RetrieveRequest, options: { signal?: AbortSignal } = {}): Promise<RetrieveResponse> {
  const query = request.query.trim();
  if (query.length > 4000) throw new Error('检索问题不能超过 4000 个字符');
  return retrieveFromKnowledgeBase(knowledgeBaseId, { ...request, query }, await readRuntimeSettings(), options);
}
