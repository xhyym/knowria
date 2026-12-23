import { motion } from 'framer-motion';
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
import { NAV_PILL_SPRING } from '../../lib/motion';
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
  onNotify?: (message: string) => void;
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
  { kind: 'overview', label: '系统概览' },
  { kind: 'channels', label: '连接与扩展' },
  { kind: 'workspace', label: '团队与同步' },
  { kind: 'models', label: '模型服务' },
  { kind: 'knowledge', label: '知识库运维' },
  { kind: 'notes', label: '笔记沉淀' },
  { kind: 'storage', label: '存储与迁移' },
  { kind: 'tasks', label: '任务中心' },
  { kind: 'harness', label: '运行审计' },
  { kind: 'resources', label: '资源中心' },
  { kind: 'appearance', label: '外观与更新' },
  { kind: 'shield', label: '安全与凭据' },
];

const CATEGORY_LABELS: Record<IconAssetCategory, string> = {
  kb: '知识库',
  file_type: '文档类型',
  mcp: 'MCP 品牌',
  admin: '后台模块',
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

  // 独立新增（未绑定覆盖槽位）的 AI / 上传图标
  const standaloneAssets = useMemo(
    () => assets.filter((asset) => !asset.slotKey),
    [assets],
  );

  // 所有内置系统槽位清单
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
        render: () => <FileTypeIcon kind={ft.kind} size={40} />,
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
        render: () => <ConnectorBrandIcon brand={connector.brand} size={40} />,
      });
    }

    for (const mod of ADMIN_MODULE_SLOTS) {
      list.push({
        slotKey: `admin:${mod.kind}`,
        label: mod.label,
        category: 'admin',
        render: () => <AdminModuleIcon kind={mod.kind} size={40} />,
      });
    }

    return list;
  }, []);

  const slotOptions = useMemo<SlotBindingOption[]>(
    () =>
      builtinSlots.map((item) => ({
        slotKey: item.slotKey,
        label: item.label,
        category: item.category,
      })),
    [builtinSlots],
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredStandalone = useMemo(() => {
    return standaloneAssets.filter((asset) => {
      if (activeTab !== 'all' && activeTab !== 'custom_only' && asset.category !== activeTab) {
        return false;
      }
      if (!normalizedQuery) return true;
      return (
        asset.name.toLowerCase().includes(normalizedQuery) ||
        (asset.prompt ?? '').toLowerCase().includes(normalizedQuery) ||
        (asset.modelUsed ?? '').toLowerCase().includes(normalizedQuery)
      );
    });
  }, [activeTab, normalizedQuery, standaloneAssets]);

  const filteredSlots = useMemo(() => {
    if (activeTab === 'custom_only') return [];
    return builtinSlots.filter((slot) => {
      if (activeTab !== 'all' && slot.category !== activeTab) return false;
      if (!normalizedQuery) return true;
      const override = overrideBySlot.get(slot.slotKey);
      return (
        slot.label.toLowerCase().includes(normalizedQuery) ||
        slot.slotKey.toLowerCase().includes(normalizedQuery) ||
        (override?.name.toLowerCase().includes(normalizedQuery) ?? false)
      );
    });
  }, [activeTab, builtinSlots, normalizedQuery, overrideBySlot]);

  const openStudio = (init: IconStudioInitialState) => {
    setStudioInitial(init);
    setStudioOpen(true);
  };

  const handleCopySvg = async (id: string, svg: string) => {
    try {
      await navigator.clipboard.writeText(svg);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1500);
      onNotify?.('已复制 SVG 源码');
    } catch {
      onNotify?.('复制失败');
    }
  };

  const handleDeleteAsset = async (asset: IconAssetRecord) => {
    const confirmed = await confirmAction({
      title: `删除图标「${asset.name}」？`,
      description: asset.slotKey
        ? '删除后对应的系统槽位将立即恢复为内置默认图标。'
        : '删除后该自定义图标会从资源中心移除（已绑定该图标的知识库会自动回退为默认图标）。',
      confirmText: '确认删除',
      danger: true,
    });
    if (!confirmed) return;
    try {
      await api.deleteIconAsset(asset.id);
      await refreshIconRegistry();
      onNotify?.(`已删除图标「${asset.name}」`);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '删除失败');
    }
  };

  const handleResetSlot = async (slot: BuiltinSlotDescriptor) => {
    const confirmed = await confirmAction({
      title: `恢复「${slot.label}」为默认图标？`,
      description: '将移除当前的自定义热替换，全站立即恢复为内置默认矢量图标。',
      confirmText: '恢复默认',
      danger: false,
    });
    if (!confirmed) return;
    try {
      await api.resetIconSlot(slot.slotKey);
      await refreshIconRegistry();
      onNotify?.(`已恢复「${slot.label}」为系统默认图标`);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '恢复默认失败');
    }
  };

  const tabItems: Array<{ id: FilterTab; label: string }> = [
    { id: 'all', label: `全部 (${builtinSlots.length + standaloneAssets.length})` },
    { id: 'custom_only', label: `AI 与自定义 (${assets.length})` },
    { id: 'kb', label: `知识库 (${KNOWLEDGE_BASE_ICON_PRESETS.length})` },
    { id: 'file_type', label: `文档类型 (${FILE_TYPE_SLOTS.length})` },
    { id: 'mcp', label: `MCP 品牌 (${builtinSlots.filter((s) => s.category === 'mcp').length})` },
    { id: 'admin', label: `后台模块 (${ADMIN_MODULE_SLOTS.length})` },
  ];

  const overriddenCount = overrideBySlot.size;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-canvas px-6 py-5">
      <div className="flex w-full flex-col gap-6">
        {/* 顶部标题区 */}
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <AdminModuleIcon kind="resources" size={40} />
            <div>
              <h1 className="text-heading font-semibold tracking-tight text-ink">资源中心</h1>
              <p className="mt-0.5 text-body-sm text-secondary">
                统一管理全站 SVG 图标资产——支持自由切换模型让 AI 生成与微调矢量图标、导入 SVG，并全站实时热替换
              </p>
            </div>
          </div>

          {canWrite && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => openStudio({ mode: 'upload', defaultCategory: 'kb' })}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3.5 text-label font-medium text-ink transition-colors hover:border-line-strong hover:bg-hover"
              >
                <Upload size={14} strokeWidth={1.75} className="text-secondary" />
                <span>上传 / 粘贴 SVG</span>
              </button>
              <button
                type="button"
                onClick={() => openStudio({ mode: 'ai', defaultCategory: 'kb' })}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-label font-medium text-accent-fg transition-opacity hover:opacity-90"
              >
                <Sparkles size={14} strokeWidth={1.9} />
                <span>AI 生成图标</span>
              </button>
            </div>
          )}
        </header>

        {/* 概览摘要条 */}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3">
          <div className="rounded-xl border border-line bg-surface px-4 py-3">
            <div className="text-caption text-muted">系统内置图标槽位</div>
            <div className="mt-1 text-heading font-semibold tabular-nums text-ink">{builtinSlots.length}</div>
          </div>
          <div className="rounded-xl border border-line bg-surface px-4 py-3">
            <div className="text-caption text-muted">AI 生成与自定义资产</div>
            <div className="mt-1 text-heading font-semibold tabular-nums text-brand">{assets.length}</div>
          </div>
          <div className="rounded-xl border border-line bg-surface px-4 py-3">
            <div className="text-caption text-muted">已热替换系统槽位</div>
            <div className="mt-1 text-heading font-semibold tabular-nums text-ink">{overriddenCount}</div>
          </div>
          <div className="rounded-xl border border-line bg-surface px-4 py-3">
            <div className="text-caption text-muted">当前默认生成模型</div>
            <div className="mt-1 truncate text-body font-medium text-ink">
              {globalSettings.chat.model || '未配置（可在抽屉切换）'}
            </div>
          </div>
        </div>

        {/* 分类切换 + 搜索栏 */}
        <section className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3.5">
          <div className="flex flex-wrap items-center gap-1 rounded-xl border border-line bg-subtle p-1">
            {tabItems.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    'relative rounded-lg px-3 py-1.5 text-label transition-colors',
                    active ? 'font-semibold text-ink' : 'font-medium text-muted hover:text-ink',
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="resource-center-tab-pill"
                      transition={NAV_PILL_SPRING}
                      className="absolute inset-0 rounded-lg border border-line/80 bg-surface shadow-[0_1px_3px_rgba(0,0,0,0.08)]"
                    />
                  )}
                  <span className="relative z-10">{tab.label}</span>
                </button>
              );
            })}
          </div>

          <div className="relative w-full sm:w-[260px]">
            <Search size={14} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索图标名称、槽位或提示词…"
              className="h-9 w-full rounded-lg border border-line bg-surface pr-3 pl-8.5 text-body-sm text-ink outline-none placeholder:text-muted focus:border-brand"
            />
          </div>
        </section>

        {/* ===================== AI 与自定义独立资产区 ===================== */}
        {(activeTab === 'custom_only' || filteredStandalone.length > 0) && (
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-body font-semibold text-ink">
                {activeTab === 'custom_only' ? '全部 AI 生成与自定义资产' : '自定义与 AI 生成图标'}
              </h2>
              <span className="text-caption text-muted">
                分类为「知识库 / 自定义」的新图标会自动出现在新建知识库的图标选择器中
              </span>
            </div>

            {(() => {
              const displayAssets =
                activeTab === 'custom_only'
                  ? assets.filter(
                      (a) =>
                        !normalizedQuery ||
                        a.name.toLowerCase().includes(normalizedQuery) ||
                        (a.slotKey ?? '').toLowerCase().includes(normalizedQuery) ||
                        (a.prompt ?? '').toLowerCase().includes(normalizedQuery),
                    )
                  : filteredStandalone;

              if (displayAssets.length === 0) {
                return (
                  <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-line bg-surface/50 px-6 py-12 text-center">
                    <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-soft text-brand">
                      <Sparkles size={20} />
                    </span>
                    <div className="mt-3 text-body font-medium text-ink">还没有自定义的 SVG 图标资产</div>
                    <p className="mt-1 max-w-[380px] text-caption text-muted">
                      点击右上角「AI 生成图标」，可自由挑选已配置的模型直接绘制矢量 SVG，或上传/粘贴本地 SVG 代码。
                    </p>
                    {canWrite && (
                      <button
                        type="button"
                        onClick={() => openStudio({ mode: 'ai', defaultCategory: 'kb' })}
                        className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-label font-medium text-accent-fg hover:opacity-90"
                      >
                        <Sparkles size={14} />
                        <span>用 AI 生成第一枚图标</span>
                      </button>
                    )}
                  </div>
                );
              }

              return (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3.5">
                  {displayAssets.map((asset) => (
                    <div
                      key={asset.id}
                      className="group flex flex-col justify-between rounded-2xl border border-line bg-surface p-4 transition-all hover:border-brand/35 hover:shadow-[0_6px_20px_rgba(31,35,41,0.06)]"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-line bg-subtle/60">
                            <CustomSvgMarkup svg={asset.svgContent} size={36} />
                          </div>
                          <span className="rounded-md bg-brand-soft px-2 py-0.5 text-micro font-medium text-brand">
                            {asset.source === 'ai' ? 'AI 生成' : '自定义'}
                          </span>
                        </div>
                        <div className="mt-3 flex flex-wrap items-center gap-1.5">
                          <h3 className="truncate text-body font-semibold text-ink">{asset.name}</h3>
                          <span className="rounded bg-subtle px-1.5 py-0.5 text-micro text-secondary">
                            {CATEGORY_LABELS[asset.category]}
                          </span>
                        </div>
                        <p className="mt-1 line-clamp-2 text-caption text-muted">
                          {asset.slotKey
                            ? `已热替换槽位：${asset.slotKey}`
                            : asset.prompt || (asset.modelUsed ? `由 ${asset.modelUsed} 生成` : '自定义 SVG 矢量图标')}
                        </p>
                      </div>

                      <div className="mt-3.5 flex items-center justify-between gap-1.5 border-t border-line/70 pt-2.5">
                        <div className="flex items-center gap-1">
                          {canWrite && (
                            <button
                              type="button"
                              onClick={() => openStudio({ mode: 'ai', editingAsset: asset })}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-canvas px-2 text-micro font-medium text-ink transition-colors hover:border-brand hover:text-brand"
                            >
                              <Pencil size={11} />
                              <span>编辑 / 微调</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleCopySvg(asset.id, asset.svgContent)}
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-canvas px-2 text-micro text-secondary hover:text-ink"
                          >
                            {copiedId === asset.id ? <Check size={11} className="text-emerald-600" /> : <Copy size={11} />}
                            <span>复制</span>
                          </button>
                        </div>
                        {canWrite && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteAsset(asset)}
                            title="删除图标"
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-rose-500/10 hover:text-rose-600"
                          >
                            <Trash2 size={12.5} />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              );
            })()}
          </section>
        )}

        {/* ===================== 系统内置图标槽位（支持热替换与一键还原） ===================== */}
        {filteredSlots.length > 0 && (
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-body font-semibold text-ink">系统图标槽位（实时热替换）</h2>
              <span className="text-caption text-muted">
                点击「AI 重绘」或「替换 SVG」即可原地覆盖全站对应图标，随时可一键还原
              </span>
            </div>

            <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-3.5">
              {filteredSlots.map((slot) => {
                const override = overrideBySlot.get(slot.slotKey);
                return (
                  <div
                    key={slot.slotKey}
                    className={cn(
                      'group flex flex-col justify-between rounded-2xl border bg-surface p-4 transition-all hover:border-brand/35 hover:shadow-[0_6px_20px_rgba(31,35,41,0.05)]',
                      override ? 'border-brand/40' : 'border-line',
                    )}
                  >
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-line/70 bg-subtle/40">
                        {slot.render()}
                      </div>
                      {override ? (
                        <span className="rounded-md bg-brand-soft px-2 py-0.5 text-micro font-medium text-brand">
                          已热替换
                        </span>
                      ) : (
                        <span className="rounded-md bg-subtle px-2 py-0.5 text-micro text-muted">
                          内置默认
                        </span>
                      )}
                    </div>

                    <div className="mt-3">
                      <div className="flex items-center gap-1.5">
                        <h3 className="truncate text-body font-medium text-ink">{slot.label}</h3>
                        <span className="rounded bg-subtle px-1.5 py-0.5 text-[10px] text-secondary">
                          {CATEGORY_LABELS[slot.category]}
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono text-micro text-muted">{slot.slotKey}</div>
                    </div>

                    {canWrite && (
                      <div className="mt-3.5 flex items-center justify-between gap-1.5 border-t border-line/70 pt-2.5">
                        <button
                          type="button"
                          onClick={() =>
                            openStudio({
                              mode: 'ai',
                              editingAsset: override ?? null,
                              targetSlot: override
                                ? null
                                : { slotKey: slot.slotKey, label: slot.label, category: slot.category },
                            })
                          }
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-brand/25 bg-brand-soft px-2.5 text-micro font-medium text-brand transition-colors hover:bg-brand hover:text-white"
                        >
                          <Sparkles size={11} />
                          <span>{override ? 'AI 微调' : 'AI 重绘'}</span>
                        </button>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              openStudio({
                                mode: 'upload',
                                editingAsset: override ?? null,
                                targetSlot: override
                                  ? null
                                  : { slotKey: slot.slotKey, label: slot.label, category: slot.category },
                              })
                            }
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-canvas px-2 text-micro text-secondary hover:text-ink"
                          >
                            <span>替换</span>
                          </button>
                          {override && (
                            <button
                              type="button"
                              onClick={() => void handleResetSlot(slot)}
                              title="还原为系统内置默认图标"
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-canvas px-2 text-micro text-secondary hover:border-rose-500/40 hover:text-rose-600"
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
              ? `已保存「${saved.name}」并全站热替换 ${saved.slotKey}`
              : `已保存图标「${saved.name}」到资源中心`,
          );
        }}
        onNotify={onNotify}
      />
    </div>
  );
}
