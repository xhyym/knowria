import {
  Check,
  Copy,
  Pencil,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import { CustomSvgMarkup, refreshIconRegistry, useIconAssets } from '../../lib/icon-registry';
import type {
  GlobalModelSettings,
  IconAssetCategory,
  IconAssetRecord,
  RemoteModelInfo,
} from '../../types/workspace';
import { AdminModuleIcon, type AdminIconKind } from '../icons/AdminIcons';
import { ConnectorBrandIcon, type ConnectorBrandId } from '../icons/ConnectorBrandIcons';
import { FileTypeIcon, type FileIconKind } from '../icons/FileTypeIcon';
import { KNOWLEDGE_BASE_ICON_PRESETS, KnowledgeBaseIcon } from '../icons/KnowledgeBaseIcon';
import { confirmAction } from '../ui/ConfirmDialogHost';
import {
  IconStudioDrawer,
  type IconStudioInitialState,
  type SlotBindingOption,
} from './IconStudioDrawer';
import { CONNECTOR_CATALOG } from './mcp-connector-catalog';

interface ResourceCenterViewProps {
  globalSettings: GlobalModelSettings;
  availableModels: RemoteModelInfo[];
  canWrite?: boolean;
  onNotify?: (message: string, variant?: 'success' | 'error' | 'info') => void;
}

type FilterTab = 'all' | 'custom_only' | 'kb' | 'file_type' | 'mcp' | 'admin';

const FILE_TYPE_SLOTS: Array<{ kind: FileIconKind; label: string }> = [
  { kind: 'pdf', label: 'PDF 文档' },
  { kind: 'docx', label: 'Word 文档' },
  { kind: 'excel', label: 'Excel 表格' },
  { kind: 'ppt', label: 'PPT 演示' },
  { kind: 'markdown', label: 'Markdown' },
  { kind: 'csv', label: 'CSV 数据' },
  { kind: 'json', label: 'JSON 数据' },
  { kind: 'code', label: '源代码文件' },
  { kind: 'html', label: 'HTML 网页' },
  { kind: 'image', label: '图片素材' },
  { kind: 'audio', label: '音频文件' },
  { kind: 'video', label: '视频文件' },
  { kind: 'url', label: '网页链接' },
  { kind: 'note', label: '站内笔记' },
  { kind: 'archive', label: '压缩包' },
  { kind: 'text', label: '纯文本' },
];

const ADMIN_MODULE_SLOTS: Array<{ kind: AdminIconKind; label: string }> = [
  { kind: 'overview', label: '空间首页' },
  { kind: 'channels', label: '连接与扩展' },
  { kind: 'workspace', label: '空间与同步' },
  { kind: 'models', label: '模型服务' },
  { kind: 'knowledge', label: '知识库索引' },
  { kind: 'notes', label: '笔记' },
  { kind: 'storage', label: '文件存储' },
  { kind: 'tasks', label: '后台任务' },
  { kind: 'harness', label: 'AI 运行记录' },
  { kind: 'resources', label: '图标资源' },
  { kind: 'appearance', label: '外观与主题' },
  { kind: 'shield', label: '安全与权限' },
];

const CATEGORY_LABELS: Record<IconAssetCategory, string> = {
  kb: '知识库',
  file_type: '文件格式',
  mcp: '扩展品牌',
  admin: '界面功能',
  custom: '自定义',
};

interface BuiltinSlotDescriptor {
  slotKey: string;
  label: string;
  category: IconAssetCategory;
  render: () => React.ReactNode;
}

export function ResourceCenterView({
  globalSettings,
  availableModels,
  canWrite = true,
  onNotify,
}: ResourceCenterViewProps) {
  const assets = useIconAssets();
  const [activeTab, setActiveTab] = useState<FilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [studioOpen, setStudioOpen] = useState(false);
  const [studioInitial, setStudioInitial] = useState<IconStudioInitialState | null>(null);

  const overrideBySlot = useMemo(() => {
    const map = new Map<string, IconAssetRecord>();
    for (const asset of assets) {
      if (asset.slotKey) map.set(asset.slotKey, asset);
    }
    return map;
  }, [assets]);

  const standaloneAssets = useMemo(
    () => assets.filter((asset) => !asset.slotKey),
    [assets],
  );

  const builtinSlots = useMemo<BuiltinSlotDescriptor[]>(() => {
    const list: BuiltinSlotDescriptor[] = [];
    for (const preset of KNOWLEDGE_BASE_ICON_PRESETS) {
      list.push({
        slotKey: `kb:${preset.id}`,
        label: preset.label,
        category: 'kb',
        render: () => <KnowledgeBaseIcon name={preset.label} icon={preset.id} size="lg" />,
      });
    }
    for (const ft of FILE_TYPE_SLOTS) {
      list.push({
        slotKey: `file:${ft.kind}`,
        label: ft.label,
        category: 'file_type',
        render: () => <FileTypeIcon kind={ft.kind} size={36} />,
      });
    }
    const seenBrands = new Set<ConnectorBrandId>();
    for (const connector of CONNECTOR_CATALOG) {
      if (seenBrands.has(connector.brand)) continue;
      seenBrands.add(connector.brand);
      list.push({
        slotKey: `mcp:${connector.brand}`,
        label: connector.name,
        category: 'mcp',
        render: () => <ConnectorBrandIcon brand={connector.brand} size={36} />,
      });
    }
    for (const mod of ADMIN_MODULE_SLOTS) {
      list.push({
        slotKey: `admin:${mod.kind}`,
        label: mod.label,
        category: 'admin',
        render: () => <AdminModuleIcon kind={mod.kind} size={36} />,
      });
    }
    return list;
  }, []);

  const slotOptions = useMemo<SlotBindingOption[]>(
    () => builtinSlots.map((item) => ({ slotKey: item.slotKey, label: item.label, category: item.category })),
    [builtinSlots],
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredStandalone = useMemo(() => {
    if (activeTab !== 'all' && activeTab !== 'custom_only') return [];
    return standaloneAssets.filter((asset) => {
      if (!normalizedQuery) return true;
      return (
        asset.name.toLowerCase().includes(normalizedQuery) ||
        (asset.prompt ?? '').toLowerCase().includes(normalizedQuery)
      );
    });
  }, [activeTab, normalizedQuery, standaloneAssets]);

  const customOnlyDisplayAssets = useMemo(() => {
    if (activeTab !== 'custom_only') return [];
    return assets.filter(a => !normalizedQuery || a.name.toLowerCase().includes(normalizedQuery) || (a.prompt ?? '').toLowerCase().includes(normalizedQuery));
  }, [activeTab, assets, normalizedQuery]);

  const filteredSlots = useMemo(() => {
    if (activeTab === 'custom_only') return [];
    return builtinSlots.filter((slot) => {
      if (activeTab !== 'all' && slot.category !== activeTab) return false;
      if (!normalizedQuery) return true;
      return slot.label.toLowerCase().includes(normalizedQuery);
    });
  }, [activeTab, builtinSlots, normalizedQuery]);

  const openStudio = (init: IconStudioInitialState) => {
    setStudioInitial(init);
    setStudioOpen(true);
  };

  const handleCopySvg = async (id: string, svg: string) => {
    try {
      await navigator.clipboard.writeText(svg);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1500);
      onNotify?.('SVG 代码已复制');
    } catch {
      onNotify?.('复制失败，请重试', 'error');
    }
  };

  const handleDeleteAsset = async (asset: IconAssetRecord) => {
    const confirmed = await confirmAction({
      title: `删除图标「${asset.name}」？`,
      description: asset.slotKey
        ? '删掉后会自动换回原来的默认图标。'
        : '删除后不可恢复；如果知识库正在使用这个图标，会自动换回默认图标。',
      confirmText: '删除',
      danger: true,
    });
    if (!confirmed) return;
    try {
      await api.deleteIconAsset(asset.id);
      await refreshIconRegistry();
      onNotify?.('图标已删除');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '删除失败', 'error');
    }
  };

  const handleResetSlot = async (slot: BuiltinSlotDescriptor) => {
    const confirmed = await confirmAction({
      title: '恢复默认图标？',
      description: `「${slot.label}」会换回 Knowria 自带的图标，你替换的这个图标也会从列表移除。`,
      confirmText: '恢复默认',
      danger: false,
    });
    if (!confirmed) return;
    try {
      await api.resetIconSlot(slot.slotKey);
      await refreshIconRegistry();
      onNotify?.(`已恢复「${slot.label}」的默认图标`);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '恢复默认失败', 'error');
    }
  };

  const tabItems: Array<{ id: FilterTab; label: string }> = [
    { id: 'all', label: '全部' },
    { id: 'custom_only', label: `我的图标${assets.length > 0 ? ` (${assets.length})` : ''}` },
    { id: 'kb', label: '知识库' },
    { id: 'file_type', label: '文件格式' },
    { id: 'mcp', label: '扩展品牌' },
    { id: 'admin', label: '界面功能' },
  ];

  const overriddenCount = overrideBySlot.size;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-canvas px-6 py-5">
      <div className="mx-auto flex w-full max-w-[820px] flex-col gap-5">
        {/* 顶部 */}
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-heading-sm font-semibold text-ink">图标资源</h2>
            <p className="mt-1 text-body-sm text-muted">
              用 AI 画一套自己喜欢的图标，或直接上传 SVG，替换知识库封面和界面里的默认图标。
            </p>
          </div>
          {canWrite && (
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => openStudio({ mode: 'upload', defaultCategory: 'kb' })} className="mc-btn mc-btn-secondary">
                <Upload size={14} />
                <span>上传 SVG</span>
              </button>
              <button type="button" onClick={() => openStudio({ mode: 'ai', defaultCategory: 'kb' })} className="mc-btn mc-btn-primary">
                <Sparkles size={14} />
                <span>AI 生成图标</span>
              </button>
            </div>
          )}
        </header>

        {/* 筛选 + 搜索（一行排齐不折行） */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-1 rounded-xl bg-subtle p-1">
                {tabItems.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={cn(
                      'rounded-lg px-2.5 py-1.5 text-caption font-medium transition-colors',
                      activeTab === tab.id ? 'bg-surface text-ink shadow-[0_1px_2px_rgba(0,0,0,0.06)]' : 'text-muted hover:text-ink',
                    )}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <div className="relative w-full sm:w-[210px]">
                <Search size={13} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜索图标…"
                  className="h-9 w-full rounded-[10px] border border-line bg-surface pr-3 pl-8 text-[13px] text-ink outline-none placeholder:text-muted focus:border-brand"
                />
              </div>
        </div>

        {/* 我的图标（有自定义内容时才显示这块区域；空时提供紧凑引导） */}
        {(activeTab === 'all' || activeTab === 'custom_only') && (
          <section>
            <div className="mb-2.5 flex items-center justify-between">
              <h3 className="text-body font-semibold text-ink">我的图标</h3>
              {assets.length > 0 && (
                <span className="text-caption text-muted">{assets.length} 个{overriddenCount > 0 ? ` · ${overriddenCount} 个正在替换默认图标` : ''}</span>
              )}
            </div>

            {activeTab === 'custom_only' && assets.length === 0 || activeTab === 'all' && filteredStandalone.length === 0 && !normalizedQuery ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-line-strong bg-surface px-4 py-4">
                <div>
                  <p className="text-body-sm font-medium text-ink">还没有上传或生成过自己的图标</p>
                  <p className="mt-0.5 text-caption text-muted">分类为「知识库」的自定义图标，会自动出现在新建知识库的封面选择里。</p>
                </div>
                {canWrite && (
                  <button type="button" onClick={() => openStudio({ mode: 'ai', defaultCategory: 'kb' })} className="mc-btn mc-btn-secondary mc-btn-sm">
                    <Sparkles size={13} />
                    <span>画第一枚图标</span>
                  </button>
                )}
              </div>
            ) : activeTab === 'all' && filteredStandalone.length === 0 && normalizedQuery ? null : (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-3">
                {(activeTab === 'custom_only' ? customOnlyDisplayAssets : filteredStandalone).map((asset) => (
                  <div key={asset.id} className="group flex flex-col rounded-2xl border border-line bg-surface p-4 transition-colors hover:border-brand/35">
                    <div className="flex items-start gap-3">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-subtle/70">
                        <CustomSvgMarkup svg={asset.svgContent} size={30} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <h4 className="truncate text-body font-semibold text-ink" title={asset.name}>{asset.name}</h4>
                        <p className="mt-0.5 text-caption text-muted">
                          {CATEGORY_LABELS[asset.category]} · {asset.source === 'ai' ? 'AI 生成' : '手动上传'}
                        </p>
                      </div>
                    </div>
                    {asset.slotKey && (
                      <p className="mt-2 truncate text-caption text-brand-fg">正在替换内置「{builtinSlots.find(s => s.slotKey === asset.slotKey)?.label ?? '默认图标'}」</p>
                    )}
                    <div className="mt-3 flex items-center justify-between gap-2 border-t border-line/60 pt-2.5">
                      <div className="flex items-center gap-1.5">
                        {canWrite && (
                          <button type="button" onClick={() => openStudio({ mode: 'ai', editingAsset: asset })} className="mc-btn mc-btn-secondary mc-btn-sm">
                            <Pencil size={12} />
                            <span>编辑</span>
                          </button>
                        )}
                        <button type="button" onClick={() => void handleCopySvg(asset.id, asset.svgContent)} className="flex h-8 items-center gap-1 rounded-lg px-2 text-caption text-muted hover:bg-hover hover:text-ink">
                          {copiedId === asset.id ? <Check size={12} className="text-success" /> : <Copy size={12} />}
                          <span>{copiedId === asset.id ? '已复制' : '复制 SVG'}</span>
                        </button>
                      </div>
                      {canWrite && (
                        <button type="button" onClick={() => void handleDeleteAsset(asset)} title="删除" aria-label={`删除图标 ${asset.name}`} className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-danger-soft hover:text-danger">
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* 内置图标 */}
        {(activeTab !== 'custom_only') && (
          <section>
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-body font-semibold text-ink">内置图标</h3>
              <span className="text-caption text-muted">点「替换」可以用自己的图标换掉它，随时可还原</span>
            </div>


            {filteredSlots.length === 0 ? (
              <p className="rounded-xl border border-line py-10 text-center text-body-sm text-muted">没有找到匹配的图标。</p>
            ) : (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(175px,1fr))] gap-2.5">
                {filteredSlots.map((slot) => {
                  const override = overrideBySlot.get(slot.slotKey);
                  return (
                    <div
                      key={slot.slotKey}
                      className={cn(
                        'group flex flex-col justify-between rounded-2xl border bg-surface p-3.5 transition-colors',
                        override ? 'border-brand/40' : 'border-line hover:border-line-strong',
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-subtle/60">
                          {override ? <CustomSvgMarkup svg={override.svgContent} size={28} /> : slot.render()}
                        </div>
                        {override && (
                          <span className="rounded-full bg-brand-soft px-2 py-0.5 text-caption font-medium text-brand-fg">自定义中</span>
                        )}
                      </div>
                      <div className="mt-2.5 truncate text-body-sm font-medium text-ink" title={slot.label}>{slot.label}</div>

                      {canWrite && (
                        <div className="mt-2.5 flex items-center justify-between gap-1.5 border-t border-line/60 pt-2.5">
                          <button
                            type="button"
                            onClick={() =>
                              openStudio({
                                mode: 'ai',
                                editingAsset: override ?? null,
                                targetSlot: override ? null : { slotKey: slot.slotKey, label: slot.label, category: slot.category },
                              })
                            }
                            className="inline-flex items-center gap-1 text-caption font-medium text-brand-fg hover:underline"
                          >
                            <Sparkles size={11} />
                            <span>AI 画</span>
                          </button>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                openStudio({
                                  mode: 'upload',
                                  editingAsset: override ?? null,
                                  targetSlot: override ? null : { slotKey: slot.slotKey, label: slot.label, category: slot.category },
                                })
                              }
                              className="text-caption text-secondary hover:text-ink"
                            >
                              替换
                            </button>
                            {override && (
                              <button
                                type="button"
                                onClick={() => void handleResetSlot(slot)}
                                title="恢复默认图标"
                                className="inline-flex items-center gap-0.5 text-caption text-muted hover:text-danger"
                              >
                                <RotateCcw size={11} />
                                <span>还原</span>
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </div>

      <IconStudioDrawer
        open={studioOpen}
        initial={studioInitial}
        globalSettings={globalSettings}
        availableModels={availableModels}
        slotOptions={slotOptions}
        onClose={() => setStudioOpen(false)}
        onSaved={(saved) => {
          void refreshIconRegistry();
          onNotify?.(
            saved.slotKey
              ? `「${saved.name}」已保存并替换默认图标`
              : `图标「${saved.name}」已保存`,
          );
        }}
        onNotify={onNotify}
      />
    </div>
  );
}
