export interface ChunkingOptions {
  chunkSize: number;
  chunkOverlap: number;
}

/** 切分器可替换，索引服务只依赖此接口，不绑定具体文本策略。 */
export interface TextChunker {
  readonly id: string;
  chunk(text: string, options: ChunkingOptions): string[];
}
