// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { EmbeddingConfig } from '../../shared/contracts.ts';

const EMBEDDING_INDEX_KEY_VERSION = 1;

/** 按实际输出向量空间生成稳定隔离键，避免不同适配器共用同名模型时串索引。 */
export function createEmbeddingIndexKey(config: EmbeddingConfig, outputDimensions: number): string {
  if (!Number.isInteger(outputDimensions) || outputDimensions < 1) throw new Error(`Embedding 输出维度无效：${outputDimensions}`);
  const endpoint = config.baseUrl.trim().replace(/\/+$/u, '');
  const identity = [
    EMBEDDING_INDEX_KEY_VERSION,
    config.providerId ?? 'openai-compatible',
    endpoint,
    config.model.trim(),
    outputDimensions,
  ];
  return JSON.stringify(identity);
}

/** 校验适配器返回的向量形状，阻止空向量、非有限数值和维度漂移写入索引。 */
export function validateEmbeddingVectors(
  vectors: number[][],
  config: EmbeddingConfig,
  operation: string,
  allowEmpty = false,
): number {
  if (vectors.length === 0) {
    if (allowEmpty) return config.dimensions;
    throw new Error(`${operation}未返回向量`);
  }
  const outputDimensions = vectors[0]?.length ?? 0;
  if (outputDimensions < 1) throw new Error(`${operation}返回了空向量`);
  if (config.dimensions > 0 && outputDimensions !== config.dimensions) {
    throw new Error(`${operation}向量维度不匹配，配置为 ${config.dimensions}，实际为 ${outputDimensions}`);
  }
  for (let index = 0; index < vectors.length; index += 1) {
    const vector = vectors[index]!;
    if (vector.length !== outputDimensions) throw new Error(`${operation}同批向量维度不一致，序号 ${index + 1}`);
    if (vector.some(value => !Number.isFinite(value))) throw new Error(`${operation}包含非有限数值，序号 ${index + 1}`);
  }
  return outputDimensions;
}
