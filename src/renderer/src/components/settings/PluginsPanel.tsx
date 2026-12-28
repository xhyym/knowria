import { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  ChevronDown,
  ChevronRight,
  FileSpreadsheet,
  FileText,
  Globe,
  Image as ImageIcon,
  Presentation,
  Search,
  Terminal,
} from 'lucide-react';
import { Switch } from 'tdesign-react';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import { notifyError, notifySuccess } from '../../lib/notify';
import { ModelSelect } from '../ui/ModelSelect';

type PluginsResponse = Awaited<ReturnType<typeof api.listPlugins>>;

const TOOL_CN_NAMES: Record<string, string> = {
  word_read: '读取 Word',
  word_create: '创建 Word',
  word_revise: '编辑修订 Word',
  sheet_read: '读取 Excel',
  sheet_create: '创建 Excel',
  sheet_edit: '编辑修订 Excel',
  slide_read: '读取 PPT',
  slide_create: '创建 PPT',
  slide_revise: '编辑修订 PPT',
  pdf_read: '审阅 PDF',
  pdf_merge: '合并 PDF',
  pdf_extract_pages: '拆分提取页',
  pdf_export_images: '导出页面图片',
  image_search: '搜索配图',
  image_download: '下载图片',
  chart_render: '生成交互图表',
  web_read_url: '读取网页正文',
  web_save_to_kb: '网页剪藏入库',
  knowria_guide: '查阅使用指南',
  sandbox_run: '运行沙箱脚本',
};

interface PluginVisual {
  icon: typeof FileText;
  bgClass: string;
  fgClass: string;
  order: number;
}

const PLUGIN_VISUALS: Record<string, PluginVisual> = {
  'pdf-toolkit': { icon: FileText, bgClass: 'bg-[#e74c3c]/12', fgClass: 'text-[#e74c3c]', order: 1 },
  'pptx-slides': { icon: Presentation, bgClass: 'bg-[#f59e0b]/14', fgClass: 'text-[#d97706]', order: 2 },
  'excel-sheets': { icon: FileSpreadsheet, bgClass: 'bg-[#10b981]/14', fgClass: 'text-[#059669]', order: 3 },
  'word-docs': { icon: FileText, bgClass: 'bg-[#2563eb]/12', fgClass: 'text-[#2563eb]', order: 4 },
  'interactive-visuals': { icon: BarChart3, bgClass: 'bg-[#6366f1]/12', fgClass: 'text-[#4f46e5]', order: 5 },
  'image-search': { icon: ImageIcon, bgClass: 'bg-[#14b8a6]/14', fgClass: 'text-[#0d9488]', order: 6 },
  'web-reader': { icon: Globe, bgClass: 'bg-[#0ea5e9]/12', fgClass: 'text-[#0284c7]', order: 7 },
  'sandbox-runner': { icon: Terminal, bgClass: 'bg-zinc-500/12', fgClass: 'text-zinc-600', order: 8 },
  'knowria-guide': { icon: BookOpen, bgClass: 'bg-amber-500/14', fgClass: 'text-amber-600', order: 9 },
};

const FALLBACK_VISUAL: PluginVisual = { icon: FileText, bgClass: 'bg-brand-soft', fgClass: 'text-brand-fg', order: 99 };

// 与 ZCode 截图一致的精炼一句话描述
const DISPLAY_TAGLINES: Record<string, string> = {
  'pdf-toolkit': '审阅 PDF 内容，合并多份文档、按页拆分提取并导出高清图片。',
  'pptx-slides': '创建、编辑与审阅演示文档（PPTX），支持配图与演讲者备注。',
  'excel-sheets': '创建、编辑与审阅电子表格（XLSX），保留公式与格式修改。',
  'word-docs': '创建、编辑与审阅 Word 文档（DOCX），支持排版与插图。',
  'interactive-visuals': '在对话中创建交互图表，直观呈现数据对比与趋势。',
  'image-search': '查找插图、配图与参考图片，可自动嵌入文档与幻灯片。',
  'web-reader': '抓取网页正文进行总结，一键剪藏保存到知识库。',
  'sandbox-runner': '在安全沙箱中用脚本处理复杂数据清洗与多文件批量加工。',
  'knowria-guide': '提供 Knowria 配置指南与常见问题解答，回答产品用法更准。',
};

export function PluginsPanel() {
  const [data, setData] = useState<PluginsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [savingId, setSavingId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.listPlugins()
      .then(res => { if (!cancelled) setData(res); })
      .catch(e => { if (!cancelled) notifyError(e instanceof Error ? e.message : '读取插件列表失败', e); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  const handleTogglePlugin = async (pluginId: string, enabled: boolean) => {
    if (!data || savingId) return;
    setSavingId(pluginId);
    const currentDisabled = new Set(data.settings.disabledPluginIds);
    if (enabled) currentDisabled.delete(pluginId);
    else currentDisabled.add(pluginId);
    try {
      const next = await api.savePluginSettings({ disabledPluginIds: [...currentDisabled] });
      setData(next);
      notifySuccess(enabled ? `已启用「${data.plugins.find(p => p.id === pluginId)?.name || ''}」` : `已停用「${data.plugins.find(p => p.id === pluginId)?.name || ''}」`);
    } catch (e) {
      notifyError(e instanceof Error ? e.message : '切换插件状态失败', e);
    } finally {
      setSavingId(null);
    }
  };

  const filteredPlugins = useMemo(() => {
    const list = [...(data?.plugins ?? [])].sort((a, b) => {
      const oa = PLUGIN_VISUALS[a.id]?.order ?? 99;
      const ob = PLUGIN_VISUALS[b.id]?.order ?? 99;
      return oa - ob || a.name.localeCompare(b.name, 'zh-CN');
    });
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(p => {
      const tagline = DISPLAY_TAGLINES[p.id] || p.tagline;
      return p.name.toLowerCase().includes(q) || tagline.toLowerCase().includes(q) || p.description.toLowerCase().includes(q);
    });
  }, [data, query]);

  const enabledCount = data?.plugins.filter(p => p.enabled).length ?? 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl px-8 py-8">
        {/* 顶部搜索与说明 */}
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-title font-semibold text-ink">插件</h2>
            <p className="mt-1 text-body-sm text-muted">
              开启后直接在对话里说需求即可，AI 会自动调用对应能力（已开启 {enabledCount} 个）。
            </p>
          </div>
          <div className="relative w-full sm:w-56">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="搜索插件…"
              className="h-9 w-full rounded-xl border border-line bg-surface pl-9 pr-3 text-body-sm text-ink outline-none transition-colors placeholder:text-placeholder focus:border-brand/50"
            />
          </div>
        </div>

        {loading ? (
          <div className="py-16 text-center text-body-sm text-muted">正在加载插件…</div>
        ) : filteredPlugins.length === 0 ? (
          <div className="py-12 text-center text-body-sm text-muted">没有找到匹配的插件</div>
        ) : (
          <div className="divide-y divide-line/70">
            {filteredPlugins.map(plugin => {
              const visual = PLUGIN_VISUALS[plugin.id] ?? FALLBACK_VISUAL;
              const Icon = visual.icon;
              const expanded = expandedIds.has(plugin.id);
              return (
                <div key={plugin.id} className="py-1">
                  <div className="flex items-center justify-between gap-4 rounded-xl px-2 py-3.5 transition-colors hover:bg-subtle/45">
                    <button
                      type="button"
                      onClick={() => setExpandedIds(prev => {
                        const next = new Set(prev);
                        if (next.has(plugin.id)) next.delete(plugin.id); else next.add(plugin.id);
                        return next;
                      })}
                      className="flex min-w-0 flex-1 items-center gap-3.5 text-left"
                    >
                      <span className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-xl', visual.bgClass, visual.fgClass)}>
                        <Icon size={23} strokeWidth={1.9} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-body font-semibold text-ink">{plugin.name}</span>
                        <span className="mt-0.5 block text-body-sm text-muted">{DISPLAY_TAGLINES[plugin.id] || plugin.tagline}</span>
                      </span>
                      <span className="hidden shrink-0 text-muted sm:inline-flex" title={expanded ? '收起工具详情' : '查看包含的工具'}>
                        {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                      </span>
                    </button>
                    <div className="shrink-0 pr-1">
                      <Switch
                        value={plugin.enabled}
                        disabled={savingId === plugin.id}
                        onChange={val => void handleTogglePlugin(plugin.id, Boolean(val))}
                        aria-label={`启用${plugin.name}`}
                      />
                    </div>
                  </div>

                  {expanded && (
                    <div className="mb-3 ml-16 mr-3 rounded-xl bg-subtle/60 px-4 py-3 text-body-sm">
                      <p className="leading-relaxed text-secondary">{plugin.description}</p>
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {plugin.tools.map(t => (
                          <span key={t.name} className="rounded-md bg-surface px-2 py-0.5 text-caption text-secondary ring-1 ring-line">
                            {TOOL_CN_NAMES[t.name] || t.name}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* 沙箱运行环境补充说明（轻量） */}
        <div className="mt-8 rounded-2xl bg-subtle/50 p-4 text-body-sm text-muted">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <p className="font-medium text-ink">沙箱运行环境</p>
              <p className="text-caption leading-relaxed">
                脚本沙箱用于复杂数据计算与批量文件处理：JS 内置可用，Python {data?.runtime.pythonAvailable ? `已检测到（${data.runtime.pythonVersion}）` : '未安装（自动使用 JS）'}。
                {data?.runtime.osSandboxKind === 'sandbox-exec' ? ' 当前系统已启用内核级断网隔离。' : ' 当前系统执行脚本前会向你请求确认。'}
              </p>
            </div>
            <div className="w-40 shrink-0">
              <ModelSelect
                value={String(data?.settings.sandboxTimeoutSeconds ?? 30)}
                options={[
                  { value: '15', label: '超时 15 秒' },
                  { value: '30', label: '超时 30 秒' },
                  { value: '60', label: '超时 60 秒' },
                  { value: '120', label: '超时 120 秒' },
                ]}
                onChange={async (v) => {
                  try {
                    const next = await api.savePluginSettings({ sandboxTimeoutSeconds: Number(v) });
                    setData(next);
                    notifySuccess(`沙箱超时已设为 ${v} 秒`);
                  } catch (e) {
                    notifyError(e instanceof Error ? e.message : '保存超时设置失败', e);
                  }
                }}
                ariaLabel="沙箱超时时间"
              />
            </div>
          </div>
          <p className="mt-2.5 text-caption text-muted">开启「仅知识库回答」时，所有插件自动停用以确保严格溯源。外部 MCP 服务在「连接与扩展」中管理。</p>
        </div>
      </div>
    </div>
  );
}
