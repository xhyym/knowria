import type { HarnessToolContext, HarnessToolRegistration } from '../../harness/tools.ts';
import type { KnowriaPluginDefinition } from '../types.ts';
import { generateDocxBuffer, type DocxBlock } from './generator-docx.ts';
import { generateXlsxBuffer, type XlsxSheetSpec } from './generator-xlsx.ts';
import { generatePptxBuffer } from './generator-pptx.ts';
import { executeOfficeRead } from './reader.ts';
import {
  deliverArtifact,
  executeSheetEdit,
  executeSlideRevise,
  executeWordRevise,
  hydrateImageBlocks,
  hydratePptImages,
  normalizeSlideSpecs,
  sanitizeOutName,
} from './editors.ts';

function makeReadTool(name: string, kindLabel: string, extraDesc: string, toRequestContext: (ctx: HarnessToolContext) => Parameters<typeof executeOfficeRead>[1]): HarnessToolRegistration {
  return {
    definition: {
      name,
      description: `审阅/读取${kindLabel}内容（支持对话中上传的附件 fileId 或知识库文件 documentId）。${extraDesc} 大文件请分段读取（利用返回的 nextOffset/nextStartRow 或页码区间）。`,
      parameters: {
        type: 'object',
        properties: {
          fileId: { type: 'string', description: '对话中上传或生成的文件 ID' },
          documentId: { type: 'string', description: '知识库中的文档 ID' },
          sheet: { type: 'string', description: '仅 Excel：指定工作表名称（不传则列出所有工作表概览）' },
          startRow: { type: 'integer', minimum: 1, description: '仅 Excel：起始行号' },
          endRow: { type: 'integer', minimum: 1, description: '仅 Excel：结束行号（单次最多 300 行）' },
          startPage: { type: 'integer', minimum: 1, description: '起始页码（PDF/PPT）' },
          endPage: { type: 'integer', minimum: 1, description: '结束页码（PDF/PPT）' },
          offset: { type: 'integer', minimum: 0, description: '起始字符位置（Word 等文本型文档翻页读取用）' },
          maxChars: { type: 'integer', minimum: 500, maximum: 20000, description: '单次最大返回字符数（默认 12000）' },
        },
        additionalProperties: false,
      },
    },
    permission: 'read',
    scope: 'workspace',
    confirmation: 'none',
    async execute(input, context) {
      const content = await executeOfficeRead(input, toRequestContext(context), context.signal);
      const parsed = JSON.parse(content) as Record<string, unknown>;
      return { content, summary: `已读取《${String(parsed.fileName || kindLabel)}》` };
    },
  };
}

const toReqCtx = (context: HarnessToolContext) => ({
  userId: context.userId,
  workspaceId: context.workspaceId,
  role: context.role,
  isInstanceAdmin: Boolean(context.isInstanceAdmin),
});

/* ==================== 1. Word 文档插件 ==================== */
function createWordPlugin(): KnowriaPluginDefinition {
  const readTool = makeReadTool('word_read', 'Word 文档（.docx）', '支持 Word 文档段落、表格文本读取。', toReqCtx);

  const createTool: HarnessToolRegistration = {
    definition: {
      name: 'word_create',
      description: '创建全新的精美 Word（.docx）文档，支持封面标题、多级标题、段落加粗、列表、引用、表格、配图与三种排版主题。生成后自动以文件卡片交付给用户。',
      parameters: {
        type: 'object',
        properties: {
          fileName: { type: 'string', description: '文件名（可不含 .docx 后缀）' },
          theme: { type: 'string', enum: ['business', 'official', 'academic'], description: 'business 商务现代、official 公文正式（红/仿宋）、academic 学术简洁' },
          blocks: {
            type: 'array',
            description: '文档内容块列表（请写完整正文，不要留占位符）',
            items: {
              type: 'object',
              properties: {
                type: { type: 'string', enum: ['title', 'subtitle', 'heading', 'paragraph', 'bullets', 'numbered', 'table', 'quote', 'callout', 'pageBreak', 'image'] },
                level: { type: 'integer', description: 'heading 层级 1/2/3' },
                text: { type: 'string', description: '段落/标题/引用文本（支持 **加粗**）' },
                items: { type: 'array', items: { type: 'string' }, description: '列表条目（bullets/numbered）' },
                headers: { type: 'array', items: { type: 'string' }, description: '表格表头' },
                rows: { type: 'array', items: { type: 'array', items: { type: ['string', 'number'] } }, description: '表格数据行' },
                imageUrl: { type: 'string', description: 'type=image 时：图片 URL（可先用 image_search 搜图获得）' },
                fileId: { type: 'string', description: 'type=image 时：本地图片文件 ID' },
                caption: { type: 'string', description: 'type=image 时：图片下方图注（建议注明来源）' },
              },
              required: ['type'],
            },
          },
        },
        required: ['fileName', 'blocks'],
        additionalProperties: false,
      },
    },
    permission: 'write',
    scope: 'workspace',
    confirmation: 'none',
    maxArgumentChars: 64_000,
    async execute(input, context) {
      if (!Array.isArray(input.blocks) || input.blocks.length === 0) throw new Error('blocks 不能为空');
      const blocks: DocxBlock[] = (input.blocks as Array<Record<string, unknown>>).slice(0, 300).map(b => ({
        type: String(b.type) as DocxBlock['type'],
        ...(b.level !== undefined ? { level: Number(b.level) } : {}),
        ...(b.text !== undefined ? { text: String(b.text).slice(0, 20_000) } : {}),
        ...(Array.isArray(b.items) ? { items: b.items.map(String).slice(0, 200) } : {}),
        ...(Array.isArray(b.headers) ? { headers: b.headers.map(String).slice(0, 20) } : {}),
        ...(Array.isArray(b.rows) ? { rows: (b.rows as unknown[]).filter(Array.isArray).slice(0, 500).map(r => (r as unknown[]).slice(0, 20).map(c => (typeof c === 'number' ? c : String(c ?? '')))) } : {}),
        ...(b.imageUrl ? { imageUrl: String(b.imageUrl) } as Record<string, unknown> : {}),
        ...(b.fileId ? { fileId: String(b.fileId) } as Record<string, unknown> : {}),
        ...(b.caption !== undefined ? { caption: String(b.caption).slice(0, 300) } : {}),
      }));
      const hydrated = await hydrateImageBlocks(blocks, context);
      const title = blocks.find(b => b.type === 'title')?.text || String(input.fileName).replace(/\.docx$/iu, '');
      const bytes = await generateDocxBuffer(title, hydrated, typeof input.theme === 'string' ? input.theme : 'business');
      const outName = sanitizeOutName(String(input.fileName), 'docx');
      return deliverArtifact(context, outName, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes, `已创建 Word《${outName}》`);
    },
  };

  const reviseTool: HarnessToolRegistration = {
    definition: {
      name: 'word_revise',
      description: '在原 Word 文件上直接修改文字并另存为「修订版」（绝不覆盖原文件，完整保留原文档的字体、颜色、字号、表格样式、内嵌图片与页眉页脚，绝不更换配色主题）。支持按原文片段查找替换、删除指定段落、修改首行标题文字、文末追加段落/表格。',
      parameters: {
        type: 'object',
        properties: {
          fileId: { type: 'string', description: '原 Word 文件的 fileId（对话上传或之前生成的文件）' },
          documentId: { type: 'string', description: '原 Word 在知识库中的 documentId（与 fileId 二选一）' },
          title: { type: 'string', description: '可选：新的文档大标题' },
          replacements: {
            type: 'array',
            description: '查找替换列表：{ find: 要替换的原文片段, replace: 新文本 }',
            items: { type: 'object', properties: { find: { type: 'string' }, replace: { type: 'string' } }, required: ['find', 'replace'] },
          },
          removeContaining: { type: 'array', items: { type: 'string' }, description: '删除包含这些关键词的段落' },
          appendBlocks: {
            type: 'array',
            description: '文末追加的内容块（格式同 word_create 的 blocks）',
            items: { type: 'object', properties: { type: { type: 'string' }, level: { type: 'integer' }, text: { type: 'string' }, items: { type: 'array', items: { type: 'string' } }, headers: { type: 'array', items: { type: 'string' } }, rows: { type: 'array', items: { type: 'array', items: { type: ['string', 'number'] } } } }, required: ['type'] },
          },
        },
        additionalProperties: false,
      },
    },
    permission: 'write',
    scope: 'workspace',
    confirmation: 'none',
    maxArgumentChars: 64_000,
    async execute(input, context) {
      return executeWordRevise(input, context);
    },
  };

  return {
    manifest: {
      id: 'word-docs',
      name: 'Word文档',
      tagline: '创建、编辑与审阅 Word 文档（DOCX）',
      description: '直接生成带精美排版（商务/公文/学术）的 Word 文档；在原有文档基础上做文本替换、删改段落、追加章节生成修订版（不覆盖原件）；支持插入网络配图。',
      icon: 'file-text',
      version: '1.1.0',
      builtin: true,
      toolNames: [readTool.definition.name, createTool.definition.name, reviseTool.definition.name],
    },
    tools: [readTool, createTool, reviseTool],
    getPromptHints() {
      return '【Word 插件】用户引用「第 N 页」并附带「该页原文参考：…」时，Word 重排后页码可能有偏移，请优先根据提供的原文片段定位需要修改的段落（用 word_revise 的 replacements 精准替换该页内容，不要凭空重写整篇）。创建文档用 word_create；用户说「修改/改一下/调整这份 Word/把里面某句话改成…」时用 word_revise（在历史消息提供的 fileId 找到原文件，优先 replacements 精准替换；word_revise 会在原文件上直接改文字并保留原配色与样式，不要试图给它传 theme 换主题色，除非用户明确要求更换配色方案）。若上下文已有合适文件，直接动手生成不要反问用户确认。';
    },
  };
}

/* ==================== 2. 电子表格插件 ==================== */
function createExcelPlugin(): KnowriaPluginDefinition {
  const readTool = makeReadTool('sheet_read', '电子表格（.xlsx）', '先不传 sheet 查看所有工作表名称与表头，再指定 sheet + startRow/endRow 精准读取行区间。', toReqCtx);

  const createTool: HarnessToolRegistration = {
    definition: {
      name: 'sheet_create',
      description: '创建全新的精美 Excel（.xlsx）工作簿，支持多个工作表、表头样式、冻结首行、自动筛选、自适应列宽、数值格式与 SUM/AVERAGE 等公式。',
      parameters: {
        type: 'object',
        properties: {
          fileName: { type: 'string', description: '文件名（可不含 .xlsx）' },
          sheets: {
            type: 'array',
            description: '工作表列表',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string', description: '工作表名称' },
                columns: {
                  type: 'array',
                  items: { type: 'object', properties: { header: { type: 'string' }, width: { type: 'number' }, numFmt: { type: 'string', description: '如 #,##0.00 或 0.0%' } }, required: ['header'] },
                },
                rows: { type: 'array', items: { type: 'array', items: { type: ['string', 'number', 'boolean', 'null'] } }, description: '数据行（不含表头）' },
                formulas: { type: 'object', description: '单元格公式映射，如 {"B10": "SUM(B2:B9)"}' },
              },
              required: ['name'],
            },
          },
        },
        required: ['fileName', 'sheets'],
        additionalProperties: false,
      },
    },
    permission: 'write',
    scope: 'workspace',
    confirmation: 'none',
    maxArgumentChars: 64_000,
    async execute(input, context) {
      if (!Array.isArray(input.sheets) || input.sheets.length === 0) throw new Error('sheets 不能为空');
      const specs: XlsxSheetSpec[] = (input.sheets as Array<Record<string, unknown>>).slice(0, 20).map(s => ({
        name: String(s?.name || 'Sheet1'),
        ...(Array.isArray(s?.columns) ? { columns: (s.columns as Array<Record<string, unknown>>).slice(0, 40).map(c => ({ header: String(c.header || ''), ...(typeof c.width === 'number' ? { width: c.width } : {}), ...(typeof c.numFmt === 'string' ? { numFmt: c.numFmt } : {}) })) } : {}),
        ...(Array.isArray(s?.rows) ? { rows: (s.rows as unknown[]).filter(Array.isArray).slice(0, 2000) as unknown[][] } : {}),
        ...(s?.formulas && typeof s.formulas === 'object' ? { formulas: s.formulas as Record<string, string> } : {}),
      }));
      const bytes = await generateXlsxBuffer(specs);
      const outName = sanitizeOutName(String(input.fileName), 'xlsx');
      return deliverArtifact(context, outName, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes, `已创建 Excel《${outName}》`);
    },
  };

  const editTool: HarnessToolRegistration = {
    definition: {
      name: 'sheet_edit',
      description: '在原有 Excel（.xlsx）基础上编辑并生成「修订版」新文件（保留原工作簿公式、格式和其他工作表，绝不覆盖原文件）。支持修改指定单元格、按列匹配批量更新行、追加行、删除行、新增工作表。',
      parameters: {
        type: 'object',
        properties: {
          fileId: { type: 'string', description: '原 Excel 文件的 fileId' },
          documentId: { type: 'string', description: '原 Excel 在知识库中的 documentId（与 fileId 二选一）' },
          operations: {
            type: 'array',
            description: '编辑操作序列，按顺序执行',
            items: {
              type: 'object',
              properties: {
                op: { type: 'string', enum: ['setCell', 'appendRows', 'updateRowsWhere', 'deleteRows', 'addSheet'] },
                sheet: { type: 'string', description: '目标工作表名称（addSheet 不需要）' },
                cell: { type: 'string', description: 'setCell：单元格地址如 B4（value 传 "=SUM(B2:B3)" 可写公式）' },
                value: { type: ['string', 'number', 'boolean', 'null'], description: 'setCell：新值' },
                rows: { type: 'array', items: { type: 'array', items: { type: ['string', 'number', 'boolean', 'null'] } }, description: 'appendRows / addSheet：追加的数据行' },
                columns: { type: 'array', items: { type: 'string' }, description: 'addSheet：表头列名' },
                name: { type: 'string', description: 'addSheet：新工作表名称' },
                matchColumn: { type: 'string', description: 'updateRowsWhere：匹配的列字母如 "A"' },
                matchValue: { type: 'string', description: 'updateRowsWhere：要匹配的值（精确或包含匹配）' },
                values: { type: 'object', description: 'updateRowsWhere：要更新的 { 列字母: 新值 } 映射，如 {"C": 1200}' },
                startRow: { type: 'integer', minimum: 1, description: 'deleteRows：起始行号' },
                count: { type: 'integer', minimum: 1, description: 'deleteRows：删除行数' },
              },
              required: ['op'],
            },
          },
        },
        additionalProperties: false,
      },
    },
    permission: 'write',
    scope: 'workspace',
    confirmation: 'none',
    maxArgumentChars: 64_000,
    async execute(input, context) {
      return executeSheetEdit(input, context);
    },
  };

  return {
    manifest: {
      id: 'excel-sheets',
      name: '电子表格',
      tagline: '创建、编辑与审阅电子表格（XLSX）',
      description: '生成带多 Sheet、公式、样式和自动筛选的 Excel；读取指定工作表区间数据；在保留原公式和格式的前提下修改单元格、批量更新或追加数据生成修订版。',
      icon: 'table',
      version: '1.1.0',
      builtin: true,
      toolNames: [readTool.definition.name, createTool.definition.name, editTool.definition.name],
    },
    tools: [readTool, createTool, editTool],
    getPromptHints() {
      return '【电子表格插件】新建表用 sheet_create；修改已有 Excel 优先用 sheet_edit 在原文件上修改（上下文或附件里会给出 fileId，格式为 fileId="..."，直接提取该 ID 传给 sheet_edit 的 fileId 参数，不要凭记忆重造数据！）。严格遵守用户给定的数据范围：**不要擅自添加用户没要求的「合计」行、汇总行或额外说明行**。文件生成后直接用一两句话告知用户已生成即可交付，不要追问「需要我再改吗」。';
    },
  };
}

/* ==================== 3. 演示文档插件 ==================== */
function createPptPlugin(): KnowriaPluginDefinition {
  const readTool = makeReadTool('slide_read', '演示文档（.pptx）', '支持按 startPage/endPage 读取指定页码范围的幻灯片标题、要点、表格和备注。', toReqCtx);

  const createTool: HarnessToolRegistration = {
    definition: {
      name: 'slide_create',
      description: '创建一份排版精美的演示文稿 PowerPoint（.pptx），支持封面、目录、要点页、双栏对比页、表格页、金句页、全幅配图页（imageFull）、左文右图页（imageSide）与结束页，自动附演讲者备注和页码。需要配图时可先用 image_search 搜图拿到 imageUrl。',
      parameters: {
        type: 'object',
        properties: {
          fileName: { type: 'string', description: '文件名（可不含 .pptx）' },
          theme: { type: 'string', enum: ['violet', 'ocean', 'warm'], description: 'violet 星雾紫、ocean 海洋蓝、warm 暖橙商务' },
          slides: {
            type: 'array',
            description: '幻灯片页面列表（建议 6–15 页）',
            items: {
              type: 'object',
              properties: {
                layout: { type: 'string', enum: ['cover', 'toc', 'titleContent', 'twoColumn', 'table', 'quote', 'imageFull', 'imageSide', 'end'] },
                title: { type: 'string' },
                subtitle: { type: 'string' },
                bullets: { type: 'array', items: { oneOf: [{ type: 'string' }, { type: 'object', properties: { text: { type: 'string' }, level: { type: 'integer' } }, required: ['text'] }] } },
                leftTitle: { type: 'string' },
                rightTitle: { type: 'string' },
                leftBullets: { type: 'array', items: { type: 'string' } },
                rightBullets: { type: 'array', items: { type: 'string' } },
                tableHeaders: { type: 'array', items: { type: 'string' } },
                tableRows: { type: 'array', items: { type: 'array', items: { type: ['string', 'number'] } } },
                quote: { type: 'string' },
                imageUrl: { type: 'string', description: '图片 URL（用于 cover / imageFull / imageSide 版式，建议用 image_search 搜到的图）' },
                imageCaption: { type: 'string', description: '图片来源说明' },
                notes: { type: 'string', description: '演讲者备注' },
              },
              required: ['layout'],
            },
          },
        },
        required: ['fileName', 'slides'],
        additionalProperties: false,
      },
    },
    permission: 'write',
    scope: 'workspace',
    confirmation: 'none',
    maxArgumentChars: 64_000,
    async execute(input, context) {
      const slides = await hydratePptImages(normalizeSlideSpecs(input.slides), context);
      if (slides.length === 0) throw new Error('slides 不能为空');
      const bytes = await generatePptxBuffer(String(input.fileName).replace(/\.pptx$/iu, ''), slides, typeof input.theme === 'string' ? input.theme : 'violet');
      const outName = sanitizeOutName(String(input.fileName), 'pptx');
      return deliverArtifact(context, outName, 'application/vnd.openxmlformats-officedocument.presentationml.presentation', bytes, `已创建 PPT《${outName}》（共 ${slides.length} 页）`);
    },
  };

  const reviseTool: HarnessToolRegistration = {
    definition: {
      name: 'slide_revise',
      description: '修改一份已有的 PowerPoint（.pptx）并生成「修订版」新文件（不覆盖原文件）。支持修改指定页的标题与要点、重做某页版式、插入新页、末尾追加页面、删除某页、给页面补配图。',
      parameters: {
        type: 'object',
        properties: {
          fileId: { type: 'string', description: '原 PPT 文件的 fileId' },
          documentId: { type: 'string', description: '原 PPT 在知识库中的 documentId（与 fileId 二选一）' },
          theme: { type: 'string', enum: ['violet', 'ocean', 'warm'] },
          operations: {
            type: 'array',
            description: '修改操作序列',
            items: {
              type: 'object',
              properties: {
                op: { type: 'string', enum: ['setTitleBullets', 'replaceSlide', 'insertSlide', 'appendSlides', 'deleteSlide'] },
                slideNumber: { type: 'integer', minimum: 1, description: '目标页码（1 起；appendSlides 不需要）' },
                title: { type: 'string', description: 'setTitleBullets：新标题' },
                bullets: { type: 'array', items: { type: 'string' }, description: 'setTitleBullets：新要点列表' },
                slide: { type: 'object', description: 'replaceSlide / insertSlide：单页完整结构（layout/title/bullets/imageUrl 等）' },
                slides: { type: 'array', items: { type: 'object' }, description: 'appendSlides：要追加的页面列表' },
              },
              required: ['op'],
            },
          },
        },
        additionalProperties: false,
      },
    },
    permission: 'write',
    scope: 'workspace',
    confirmation: 'none',
    maxArgumentChars: 64_000,
    async execute(input, context) {
      return executeSlideRevise(input, context);
    },
  };

  return {
    manifest: {
      id: 'pptx-slides',
      name: '演示文档',
      tagline: '创建、编辑与审阅演示文档（PPTX）',
      description: '生成 16:9 多版式精美演示文稿（含双栏、图表表格、配图页与演讲者备注）；读取幻灯片内容；在原有 PPT 基础上改标题要点、增删页或补配图生成修订版。',
      icon: 'presentation',
      version: '1.1.0',
      builtin: true,
      toolNames: [readTool.definition.name, createTool.definition.name, reviseTool.definition.name],
    },
    tools: [readTool, createTool, reviseTool],
    getPromptHints() {
      return '【演示文档插件】新建 PPT 用 slide_create（用户要求配图或题材适合配图时，可用 image_search 搜图选 1 张合适的 imageUrl 放进封面或配图页，不要反复搜图超过 2 次以免拖慢；搜不到或图不相关就直接做纯文字商务版，不耽误交付）；修改已有 PPT 用 slide_revise（从历史消息提取原 fileId 修改，不要重造）';
    },
  };
}

export function createOfficePlugins(): KnowriaPluginDefinition[] {
  return [createWordPlugin(), createExcelPlugin(), createPptPlugin()];
}
