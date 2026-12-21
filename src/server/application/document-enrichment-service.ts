import type { ProviderEndpointConfig } from '../../shared/contracts.ts';
import { streamChatCompletion } from '../ai.ts';

export interface DocumentSummaryAndKeywords {
  summary: string;
  keywords: string[];
}

const KEYWORD_STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'into', 'about', 'this', 'that', 'your', 'using', 'guide', 'notes',
  '文档', '资料', '说明', '介绍', '指南', '方案', '总结', '记录', '内容', '相关', '以及', '一个', '进行',
]);

function trimSentence(value: string, maxCharacters: number): string {
  const normalized = value.replace(/\s+/gu, ' ').trim();
  if (normalized.length <= maxCharacters) return normalized;
  return `${normalized.slice(0, maxCharacters - 1).trimEnd()}…`;
}

function fallbackSummary(content: string, title: string): string {
  const paragraphs = content
    .replace(/```[\s\S]*?```/gu, ' ')
    .split(/\n+/u)
    .map(line => line.replace(/^\s{0,3}#{1,6}\s*/u, '').replace(/[`*_>#-]/gu, '').trim())
    .filter(line => line.length >= 12 && !/^https?:\/\//iu.test(line));
  const source = paragraphs[0] ?? title.replace(/\.[^.]+$/u, '');
  return trimSentence(source, 88);
}

function fallbackKeywords(content: string, title: string): string[] {
  const candidates = new Map<string, number>();
  const addCandidate = (value: string, weight: number): void => {
    const normalized = value.trim().replace(/^#+\s*/u, '').replace(/[：:，,。；;、|/\\]+$/u, '');
    const lower = normalized.toLocaleLowerCase();
    if (normalized.length < 2 || normalized.length > 20 || KEYWORD_STOP_WORDS.has(lower)) return;
    candidates.set(normalized, (candidates.get(normalized) ?? 0) + weight);
  };

  for (const heading of content.matchAll(/^\s{0,3}#{1,4}\s+(.{2,60})$/gmu)) addCandidate(heading[1] ?? '', 4);
  for (const token of title.replace(/\.[^.]+$/u, '').split(/[\s_，,。；;、|/\\-]+/u)) addCandidate(token, 3);
  for (const match of content.matchAll(/\b[A-Z][A-Za-z0-9+.#_-]{1,24}\b/gu)) addCandidate(match[0], 2);
  for (const match of content.matchAll(/[\p{Script=Han}]{2,8}/gu)) addCandidate(match[0], 1);

  return [...candidates.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].length - right[0].length)
    .slice(0, 3)
    .map(([keyword]) => keyword);
}

function parseModelEnrichment(raw: string): DocumentSummaryAndKeywords | undefined {
  const trimmed = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/iu.exec(trimmed)?.[1]?.trim();
  const source = fenced ?? trimmed;
  const start = source.indexOf('{');
  const end = source.lastIndexOf('}');
  if (start < 0 || end <= start) return undefined;
  try {
    const parsed: unknown = JSON.parse(source.slice(start, end + 1));
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    const record = parsed as Record<string, unknown>;
    if (typeof record.summary !== 'string' || !Array.isArray(record.keywords)
      || record.keywords.some(keyword => typeof keyword !== 'string')) return undefined;
    const summary = trimSentence(record.summary, 100);
    const keywords = [...new Set((record.keywords as string[]).map(keyword => keyword.trim()).filter(Boolean))].slice(0, 3);
    if (!summary || keywords.length === 0) return undefined;
    return { summary, keywords };
  } catch {
    return undefined;
  }
}

/** 优先调用已配置的对话模型生成摘要和关键词，失败时采用稳定的本地摘要。 */
export async function createDocumentSummaryAndKeywords(input: {
  title: string;
  content: string;
  chatConfig: ProviderEndpointConfig;
  signal?: AbortSignal;
}): Promise<DocumentSummaryAndKeywords> {
  const localContext = input.content.slice(0, 12_000);
  const fallback = {
    summary: fallbackSummary(localContext, input.title),
    keywords: fallbackKeywords(localContext, input.title),
  };
  if (!input.chatConfig.baseUrl.trim() || !input.chatConfig.model.trim() || !input.content.trim()) return fallback;

  const context = input.content.slice(0, 10_000);
  const prompt = [
    '请根据资料内容生成一行简体中文摘要和 2 到 3 个简洁关键词。',
    '摘要应保留核心主题或结论，最多 80 个字符。关键词应来自资料中的明确概念。',
    '只输出 JSON 对象，不添加 Markdown 代码围栏或说明，结构为 {"summary":"...","keywords":["...","..."]}。',
  ].join('\n');
  let rawOutput = '';
  try {
    for await (const event of streamChatCompletion(input.chatConfig, [
      { role: 'system', content: prompt },
      { role: 'user', content: `标题：${input.title}\n\n资料正文：\n${context}` },
    ], { enableThinking: false, signal: input.signal })) {
      if (event.type === 'delta') rawOutput += event.delta;
    }
  } catch (error) {
    if (input.signal?.aborted) throw new Error(`生成资料摘要时任务已取消：${input.title}`, { cause: error });
    console.error(`资料「${input.title}」的模型摘要生成失败，将使用本地摘要。`, error);
    return fallback;
  }
  return parseModelEnrichment(rawOutput) ?? fallback;
}
