/** 历史消息里若曾落入 DSML / 内联工具 XML 标签（模型在旧版本工具耗尽时手写标签），在界面展示前剔除标签块，只保留自然语言。 */
export function stripInlineToolMarkupForDisplay(text: string): string {
  if (!text || (!text.includes('DSML') && !text.includes('<tool_call>'))) return text;
  return text
    .replace(/<\s*\|?\s*[｜|]\s*DSML[\s\S]*?(?:<\s*\/\s*[｜|]\s*DSML\s*[｜|]\s*calls\s*>|$)/giu, '')
    .replace(/<\|DSML\|[\s\S]*?(?:<\/\|DSML\|[^>]*>|$)/giu, '')
    .replace(/<tool_call>[\s\S]*?(?:<\/tool_call>|$)/giu, '')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();
}

