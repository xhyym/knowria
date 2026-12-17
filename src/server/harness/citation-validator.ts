// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { CitationItem, CitationValidation } from '../../shared/contracts.ts';

/** 只接受本轮检索发出的编号，避免把模型自造的编号当成有效引用保存。 */
export function validateCitationReferences(answer: string, citations: CitationItem[]): CitationValidation {
  const validIndexes = new Set(citations.map(citation => citation.index));
  const referencedIndexes = [...new Set([...answer.matchAll(/\[(\d+)\]/gu)].map(match => Number(match[1])))].sort((left, right) => left - right);
  const invalidIndexes = referencedIndexes.filter(index => !validIndexes.has(index));
  return {
    valid: invalidIndexes.length === 0,
    checkedReferenceCount: referencedIndexes.length,
    referencedIndexes,
    invalidIndexes,
  };
}
