/** 对常见工具参数别名做兼容归一，降低不同模型（尤其国产模型）按直觉传错键名导致的工具失败。 */
export function normalizeHarnessToolArguments(toolName: string, input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...input };

  const alias = (canonical: string, alternatives: string[]) => {
    if (out[canonical] !== undefined && out[canonical] !== null && out[canonical] !== '') return;
    for (const alt of alternatives) {
      if (out[alt] !== undefined && out[alt] !== null) {
        out[canonical] = out[alt];
        return;
      }
    }
  };

  // chart_render 常见别名：type / labels / data / xAxis / name
  if (toolName === 'chart_render') {
    alias('chartType', ['type', 'chart_type', 'kind']);
    alias('categories', ['labels', 'xAxis', 'x_axis', 'keys']);
    if (Array.isArray(out.series)) {
      out.series = (out.series as Array<Record<string, unknown>>).map(s => {
        if (!s || typeof s !== 'object') return s;
        const item: Record<string, unknown> = { ...s };
        if (item.values === undefined) item.values = item.data ?? item.valuesList ?? item.points;
        if (item.name === undefined) item.name = item.label ?? item.title ?? '系列';
        return item;
      });
    } else if (Array.isArray(out.data) && out.data.every(v => typeof v === 'number')) {
      out.series = [{ name: String(out.title || '数值'), values: out.data }];
    }
  }

  // Office 工具常见别名
  if (toolName === 'word_create' || toolName === 'word_revise' || toolName === 'sheet_create' || toolName === 'slide_create') {
    alias('fileName', ['filename', 'file_name', 'name', 'title']);
    if (toolName === 'slide_create') alias('slides', ['pages', 'slides_list', 'slideList']);
    if (toolName === 'word_create') alias('blocks', ['content_blocks', 'sections', 'paragraphs']);
  }

  if (toolName === 'slide_revise' || toolName === 'sheet_edit' || toolName === 'word_revise') {
    alias('fileId', ['file_id', 'id']);
    if (toolName !== 'word_revise') alias('operations', ['ops', 'actions', 'edits']);
  }

  if (toolName === 'image_search') {
    alias('query', ['q', 'keyword', 'keywords', 'searchQuery']);
  }

  if (toolName === 'web_read_url' || toolName === 'web_save_to_kb') {
    alias('url', ['link', 'href', 'webUrl']);
  }

  if (toolName.endsWith('_read') && (toolName.startsWith('word_') || toolName.startsWith('sheet_') || toolName.startsWith('slide_') || toolName.startsWith('pdf_') || toolName.startsWith('office_'))) {
    alias('fileId', ['file_id', 'fileID']);
    alias('documentId', ['document_id', 'docId', 'doc_id']);
  }

  return out;
}
