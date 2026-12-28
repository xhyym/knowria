/** 允许接收较大 JSON 参数的 Harness 工具（用于整篇文档/幻灯片生成与修改、大段脚本代码）。 */
export const LARGE_ARGUMENT_TOOLS = new Set([
  'office_generate', 'sandbox_run',
  'word_create', 'word_revise',
  'sheet_create', 'sheet_edit',
  'slide_create', 'slide_revise',
]);
