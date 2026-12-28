import { randomUUID } from 'node:crypto';
import type { ChatMessageWidget } from '../../../shared/contracts.ts';
import type { HarnessToolRegistration } from '../../harness/tools.ts';
import type { KnowriaPluginDefinition } from '../types.ts';

export function createVisualsPlugin(): KnowriaPluginDefinition {
  const renderChartTool: HarnessToolRegistration = {
    definition: {
      name: 'chart_render',
      description: '在对话回答中插入一张可交互的数据图表卡片（柱状图 bar、折线图 line、面积图 area、饼图 pie、环形图 doughnut、雷达图 radar）。适合数据对比、趋势分析、占比展示；用户可以在卡片上切换图表样式、悬停查看数值、查看原始数据表。请把已核实的数据作为 categories 与 series 传入。',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '图表标题' },
          subtitle: { type: 'string', description: '可选副标题（如时间范围、数据说明）' },
          chartType: { type: 'string', enum: ['bar', 'line', 'area', 'pie', 'doughnut', 'radar'], description: '图表类型' },
          unit: { type: 'string', description: '数值单位（如 万元、%、个，可选）' },
          categories: { type: 'array', items: { type: 'string' }, description: '横轴分类标签（饼图/环形图时为各扇区名称）' },
          series: {
            type: 'array',
            minItems: 1,
            description: '数据系列列表（单指标就给 1 个，多组对比给多个）',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string', description: '系列名称（如图例「2025年」）' },
                values: { type: 'array', items: { type: 'number' }, description: '与 categories 一一对应的数值数组' },
              },
              required: ['name', 'values'],
            },
          },
        },
        required: ['chartType', 'categories', 'series'],
        additionalProperties: false,
      },
    },
    permission: 'read',
    scope: 'workspace',
    confirmation: 'none',
    async execute(input) {
      const rawCats = Array.isArray(input.categories) ? input.categories.map(c => String(c)).slice(0, 30) : [];
      const allowedTypes = ['bar', 'line', 'area', 'pie', 'doughnut', 'radar'];
      const chartType = allowedTypes.includes(String(input.chartType)) ? input.chartType as ChatMessageWidget['chartType'] : 'bar';
      if (rawCats.length === 0) throw new Error('categories 不能为空');
      const rawSeries = Array.isArray(input.series) ? input.series.slice(0, 8) : [];
      if (rawSeries.length === 0) throw new Error('series 不能为空');
      const series = rawSeries.map(s => {
        const r = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
        const vals = Array.isArray(r.values) ? r.values.slice(0, rawCats.length).map(v => Number(v) || 0) : [];
        while (vals.length < rawCats.length) vals.push(0);
        return { name: String(r.name || '系列'), values: vals };
      });
      const widget: ChatMessageWidget = {
        id: `wgt-${randomUUID().slice(0, 12)}`,
        kind: 'chart',
        ...(input.title ? { title: String(input.title).slice(0, 120) } : {}),
        ...(input.subtitle ? { subtitle: String(input.subtitle).slice(0, 200) } : {}),
        chartType,
        categories: rawCats,
        series,
        ...(input.unit ? { unit: String(input.unit).slice(0, 20) } : {}),
        allowTypeSwitch: true,
      };
      return {
        content: JSON.stringify({ chartRendered: true, widgetId: widget.id, note: '交互图表已作为卡片嵌入本轮回复中展示给用户，你可以继续用文字解释图表揭示的结论。' }),
        summary: `已插入交互图表《${widget.title || '数据图表'}》`,
        widgets: [widget],
      };
    },
  };

  return {
    manifest: {
      id: 'interactive-visuals',
      name: '交互视图',
      tagline: '在对话中创建交互图表与数据可视化',
      description: 'AI 在解释数据、对比方案、分析趋势时，可以直接在对话流里插入精美的交互图表。支持柱状、折线、面积、饼图、环形、雷达图切换、悬停数值提示与原始数据表查看。',
      icon: 'chart',
      version: '1.0.0',
      builtin: true,
      toolNames: [renderChartTool.definition.name],
    },
    tools: [renderChartTool],
    getPromptHints() {
      return '【交互视图插件】当用户明确要求画图/可视化、或纯问答场景涉及数值对比与趋势分析时，调用 chart_render 插入直观的交互图表并用文字总结。**注意：当用户要求的是生成 Excel/Word/PPT 文件本身时，请专注于把文件生成好交付给用户，除非用户另外明确要求图表，否则不要擅自额外调用 chart_render 画无关图表。**';
    },
  };
}
