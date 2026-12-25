import { AnimatePresence, motion } from 'framer-motion';
import {
  Check,
  Code2,
  Copy,
  FileUp,
  Loader2,
  RefreshCw,
  Send,
  Sparkles,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import { CustomSvgMarkup } from '../../lib/icon-registry';
import { ModelSelect } from '../ui/ModelSelect';
import { DRAWER_RIGHT_VARIANTS, MODAL_BACKDROP_VARIANTS } from '../../lib/motion';
import type {
  GlobalModelSettings,
  IconAssetCategory,
  IconAssetRecord,
  IconSvgStyle,
  RemoteModelInfo,
} from '../../types/workspace';

export interface SlotBindingOption {
  slotKey: string;
  label: string;
  category: IconAssetCategory;
}

export interface IconStudioInitialState {
  mode: 'ai' | 'upload';
  editingAsset?: IconAssetRecord | null;
  targetSlot?: SlotBindingOption | null;
  defaultCategory?: IconAssetCategory;
  defaultPrompt?: string;
  defaultName?: string;
}

interface IconStudioDrawerProps {
  open: boolean;
  initial: IconStudioInitialState | null;
  globalSettings: GlobalModelSettings;
  availableModels: RemoteModelInfo[];
  slotOptions: SlotBindingOption[];
  onClose: () => void;
  onSaved: (asset: IconAssetRecord) => void;
  onNotify?: (message: string, variant?: 'success' | 'error' | 'info') => void;
}

interface SelectableModelOption {
  key: string;
  label: string;
  model: string;
  endpoint: 'chat' | 'chatFallback' | 'toolSelection';
  group: string;
}

const STYLE_OPTIONS: Array<{ id: IconSvgStyle; label: string; desc: string }> = [
  { id: 'feishu-flat', label: '现代扁平双色', desc: '圆角浅底 + 干净几何主体' },
  { id: 'apple-minimal', label: '苹果原生极简', desc: '圆润对称 + 精致层次' },
  { id: 'duotone-badge', label: '双色圆角徽章', desc: '柔色底板 + 半透明叠层' },
  { id: 'line-clean', label: '极简线性', desc: '无底板 + 1.8px 圆角描边' },
];

const COLOR_SWATCHES: Array<{ label: string; value: string }> = [
  { label: '自动', value: '' },
  { label: '品牌紫', value: '#5b4ce6' },
  { label: '玉石绿', value: '#00A870' },
  { label: '琥珀橙', value: '#F59E0B' },
  { label: '靛紫', value: '#6366F1' },
  { label: '天青', value: '#0EA5E9' },
  { label: '玫瑰红', value: '#F43F5E' },
  { label: '石板黑', value: '#1F2329' },
];

const CATEGORY_OPTIONS: Array<{ id: IconAssetCategory; label: string }> = [
  { id: 'kb', label: '知识库图标' },
  { id: 'file_type', label: '文档类型' },
  { id: 'mcp', label: '扩展品牌' },
  { id: 'admin', label: '界面功能' },
  { id: 'custom', label: '独立自定义' },
];

const PROMPT_INSPIRATIONS = [
  '带微光星标的 AI 智能知识库徽章',
  '财务报表与上升趋势柱状图图标',
  '法务合同与盾牌印章图标',
  '云端文档同步与闪电连接图标',
  '科研论文与烧杯探索图标',
  '项目日程与看板卡片图标',
];

export function IconStudioDrawer({
  open,
  initial,
  globalSettings,
  availableModels,
  slotOptions,
  onClose,
  onSaved,
  onNotify,
}: IconStudioDrawerProps) {
  const [mode, setMode] = useState<'ai' | 'upload'>('ai');
  const [name, setName] = useState('');
  const [category, setCategory] = useState<IconAssetCategory>('kb');
  const [slotKey, setSlotKey] = useState<string>('');
  const [svgContent, setSvgContent] = useState('');
  const [prompt, setPrompt] = useState('');
  const [refinement, setRefinement] = useState('');
  const [style, setStyle] = useState<IconSvgStyle>('feishu-flat');
  const [primaryColor, setPrimaryColor] = useState('#5b4ce6');
  const [selectedModelKey, setSelectedModelKey] = useState('');
  const [lastModelUsed, setLastModelUsed] = useState<string | null>(null);
  const [showCodeEditor, setShowCodeEditor] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [extraRemoteModels, setExtraRemoteModels] = useState<RemoteModelInfo[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // 汇总所有可自由切换的模型（默认对话模型 + 备用/工具模型 + 远端已拉取模型列表）
  const modelOptions = useMemo<SelectableModelOption[]>(() => {
    const options: SelectableModelOption[] = [];
    const seen = new Set<string>();

    const pushOpt = (opt: SelectableModelOption) => {
      if (!opt.model || seen.has(opt.key)) return;
      seen.add(opt.key);
      options.push(opt);
    };

    if (globalSettings.chat.model?.trim()) {
      pushOpt({
        key: `chat::${globalSettings.chat.model.trim()}`,
        label: `${globalSettings.chat.model.trim()}（当前默认）`,
        model: globalSettings.chat.model.trim(),
        endpoint: 'chat',
        group: '已配置端点',
      });
    }
    if (globalSettings.chatFallback?.baseUrl?.trim() && globalSettings.chatFallback.model?.trim()) {
      pushOpt({
        key: `chatFallback::${globalSettings.chatFallback.model.trim()}`,
        label: `${globalSettings.chatFallback.model.trim()}（备用模型）`,
        model: globalSettings.chatFallback.model.trim(),
        endpoint: 'chatFallback',
        group: '已配置端点',
      });
    }
    if (globalSettings.toolSelectionModel?.baseUrl?.trim() && globalSettings.toolSelectionModel.model?.trim()) {
      pushOpt({
        key: `toolSelection::${globalSettings.toolSelectionModel.model.trim()}`,
        label: `${globalSettings.toolSelectionModel.model.trim()}（决策模型）`,
        model: globalSettings.toolSelectionModel.model.trim(),
        endpoint: 'toolSelection',
        group: '已配置端点',
      });
    }

    const mergedRemote = extraRemoteModels.length > 0 ? extraRemoteModels : availableModels;
    for (const remote of mergedRemote) {
      if (!remote.id?.trim()) continue;
      const modelId = remote.id.trim();
      pushOpt({
        key: `chat::${modelId}`,
        label: modelId,
        model: modelId,
        endpoint: 'chat',
        group: '当前服务端可用模型',
      });
    }

    return options;
  }, [availableModels, extraRemoteModels, globalSettings]);

  const handleRefreshModels = async () => {
    if (!globalSettings.chat.baseUrl?.trim()) return;
    setLoadingModels(true);
    try {
      const { models } = await api.listModels({
        baseUrl: globalSettings.chat.baseUrl,
        apiKey: globalSettings.chat.apiKey,
      });
      setExtraRemoteModels(models);
      onNotify?.(`已刷新 ${models.length} 个可用模型`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '拉取模型列表失败');
    } finally {
      setLoadingModels(false);
    }
  };

  useEffect(() => {
    if (!open || !initial) return;
    setError(null);
    setRefinement('');
    setCopied(false);

    if (initial.editingAsset) {
      const asset = initial.editingAsset;
      setMode(initial.mode);
      setName(asset.name);
      setCategory(asset.category);
      setSlotKey(asset.slotKey ?? '');
      setSvgContent(asset.svgContent);
      setPrompt(asset.prompt ?? '');
      setLastModelUsed(asset.modelUsed ?? null);
      setShowCodeEditor(initial.mode === 'upload');
    } else if (initial.targetSlot) {
      setMode(initial.mode);
      setName(initial.defaultName ?? initial.targetSlot.label);
      setCategory(initial.targetSlot.category);
      setSlotKey(initial.targetSlot.slotKey);
      setSvgContent('');
      setPrompt(initial.defaultPrompt ?? `为「${initial.targetSlot.label}」设计一枚清晰精致的 36x36 应用图标`);
      setLastModelUsed(null);
      setShowCodeEditor(initial.mode === 'upload');
    } else {
      setMode(initial.mode);
      setName(initial.defaultName ?? '');
      setCategory(initial.defaultCategory ?? 'kb');
      setSlotKey('');
      setSvgContent('');
      setPrompt(initial.defaultPrompt ?? '');
      setLastModelUsed(null);
      setShowCodeEditor(initial.mode === 'upload');
    }
  }, [open, initial]);

  useEffect(() => {
    if (!selectedModelKey && modelOptions.length > 0) {
      setSelectedModelKey(modelOptions[0]!.key);
    }
  }, [modelOptions, selectedModelKey]);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
    }
  }, [open]);

  const currentModelOption = useMemo(
    () => modelOptions.find((m) => m.key === selectedModelKey) ?? modelOptions[0],
    [modelOptions, selectedModelKey],
  );

  const handleGenerate = async (isRefine = false) => {
    const trimmedPrompt = prompt.trim();
    const trimmedRefine = refinement.trim();
    if (!isRefine && !trimmedPrompt) {
      setError('请先描述你想让 AI 生成的图标主题');
      return;
    }
    if (isRefine && !trimmedRefine) {
      setError('请输入希望 AI 微调的方向，例如：线条加粗、换绿色、圆角更大');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setGenerating(true);
    setError(null);

    try {
      const res = await api.generateIconSvg(
        {
          prompt: trimmedPrompt,
          style,
          ...(primaryColor ? { primaryColor } : {}),
          ...(currentModelOption
            ? { model: currentModelOption.model, endpoint: currentModelOption.endpoint }
            : {}),
          ...(isRefine && svgContent.trim()
            ? { previousSvg: svgContent.trim(), refinement: trimmedRefine }
            : {}),
        },
        controller.signal,
      );
      setSvgContent(res.svgContent);
      setLastModelUsed(res.modelUsed);
      if (!name.trim() && res.suggestedName) {
        setName(res.suggestedName);
      }
      if (isRefine) {
        setRefinement('');
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setError(err instanceof Error ? err.message : 'AI 生成 SVG 失败，请重试或切换其他模型');
      }
    } finally {
      setGenerating(false);
    }
  };

  const handleUploadFile = async (file: File) => {
    setError(null);
    if (!file.name.toLowerCase().endsWith('.svg') && file.type !== 'image/svg+xml') {
      setError('请选择 .svg 矢量图标文件');
      return;
    }
    if (file.size > 48 * 1024) {
      setError('SVG 文件不能超过 48 KB');
      return;
    }
    const text = await file.text();
    setSvgContent(text.trim());
    setShowCodeEditor(true);
    if (!name.trim()) {
      setName(file.name.replace(/\.svg$/iu, '').slice(0, 40));
    }
  };

  const handleCopySvg = async () => {
    if (!svgContent.trim()) return;
    try {
      await navigator.clipboard.writeText(svgContent);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      onNotify?.('复制失败，请手动选中代码复制', 'error');
    }
  };

  const handleSave = async () => {
    setError(null);
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('请填写图标名称');
      return;
    }
    if (!svgContent.trim()) {
      setError('请先使用 AI 生成图标，或粘贴/上传 SVG 代码');
      return;
    }

    setSaving(true);
    try {
      const editingAsset = initial?.editingAsset;
      const saved = editingAsset
        ? await api.updateIconAsset(editingAsset.id, {
            name: trimmedName,
            category,
            slotKey: slotKey || null,
            svgContent,
            prompt: prompt.trim() || null,
            modelUsed: lastModelUsed,
          })
        : await api.createIconAsset({
            name: trimmedName,
            category,
            slotKey: slotKey || null,
            svgContent,
            prompt: prompt.trim() || null,
            modelUsed: lastModelUsed,
            source: lastModelUsed ? 'ai' : slotKey ? 'builtin_override' : 'upload',
          });
      onSaved(saved);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存图标资产失败');
    } finally {
      setSaving(false);
    }
  };

  const filteredSlots = useMemo(() => {
    return slotOptions.filter((opt) => category === 'custom' || opt.category === category);
  }, [category, slotOptions]);

  const portalRoot = typeof document !== 'undefined' ? document.body : null;
  if (!portalRoot) return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          variants={MODAL_BACKDROP_VARIANTS}
          initial="initial"
          animate="animate"
          exit="exit"
          onClick={onClose}
          className="fixed inset-0 z-[2800] flex justify-end bg-black/30 backdrop-blur-[2px]"
        >
          <motion.div
            variants={DRAWER_RIGHT_VARIANTS}
            initial="initial"
            animate="animate"
            exit="exit"
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-full max-w-[680px] flex-col border-l border-line bg-canvas shadow-2xl"
          >
            {/* 抽屉头部 */}
            <header className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-6 py-4">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-soft text-brand">
                  {mode === 'ai' ? <Sparkles size={16} /> : <Upload size={16} />}
                </span>
                <div>
                  <h2 className="text-body-lg font-semibold text-ink">
                    {initial?.editingAsset
                      ? `编辑图标 · ${initial.editingAsset.name}`
                      : initial?.targetSlot
                        ? `替换系统图标 · ${initial.targetSlot.label}`
                        : '新建自定义图标'}
                  </h2>
                  <p className="text-micro text-muted">
                    支持 AI 生成或直接上传 SVG，保存后自动过滤不安全代码
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink"
              >
                <X size={16} />
              </button>
            </header>

            {/* 抽屉滚动正文 */}
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
              {/* 顶部模式切换 */}
              <div className="inline-flex items-center gap-1 rounded-xl border border-line bg-subtle p-1">
                <button
                  type="button"
                  onClick={() => setMode('ai')}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-label transition-all',
                    mode === 'ai'
                      ? 'border border-line/80 bg-surface font-semibold text-ink shadow-[0_1px_2px_rgba(0,0,0,0.07)]'
                      : 'border border-transparent font-medium text-muted hover:text-ink',
                  )}
                >
                  <Sparkles size={13.5} />
                  <span>AI 生成与微调</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('upload');
                    setShowCodeEditor(true);
                  }}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-label transition-all',
                    mode === 'upload'
                      ? 'border border-line/80 bg-surface font-semibold text-ink shadow-[0_1px_2px_rgba(0,0,0,0.07)]'
                      : 'border border-transparent font-medium text-muted hover:text-ink',
                  )}
                >
                  <Code2 size={13.5} />
                  <span>上传 / 粘贴 SVG</span>
                </button>
              </div>

              {error && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/8 px-3.5 py-2.5 text-caption text-rose-700 dark:text-rose-300">
                  {error}
                </div>
              )}

              {/* ===================== AI 生成区 ===================== */}
              {mode === 'ai' && (
                <section className="space-y-4 rounded-2xl border border-line bg-surface p-4">
                  {/* 模型自由切换器 */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-caption font-medium text-secondary">生成模型（可自由切换）</span>
                      <button
                        type="button"
                        disabled={loadingModels}
                        onClick={() => void handleRefreshModels()}
                        className="inline-flex items-center gap-1 text-caption text-brand-fg hover:underline disabled:opacity-50"
                      >
                        <RefreshCw size={11} className={loadingModels ? 'animate-spin' : ''} />
                        <span>刷新可用模型</span>
                      </button>
                    </div>
                    <ModelSelect
                      value={selectedModelKey}
                      options={modelOptions.map(opt => ({ value: opt.key, label: opt.label }))}
                      onChange={setSelectedModelKey}
                      placeholder={modelOptions.length === 0 ? '请先在「模型服务」中配置对话模型' : '选择生成模型'}
                      ariaLabel="生成模型"
                    />
                  </div>

                  {/* 视觉风格 + 主色板 */}
                  <div className="grid gap-3.5 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <span className="text-caption font-medium text-secondary">视觉风格</span>
                      <div className="grid grid-cols-2 gap-1.5">
                        {STYLE_OPTIONS.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setStyle(opt.id)}
                            title={opt.desc}
                            className={cn(
                              'rounded-lg border px-2.5 py-1.5 text-left text-caption transition-colors',
                              style === opt.id
                                ? 'border-brand/45 bg-brand-soft font-medium text-brand-fg'
                                : 'border-line bg-canvas text-secondary hover:text-ink',
                            )}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <span className="text-caption font-medium text-secondary">主色倾向</span>
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {COLOR_SWATCHES.map((swatch) => {
                          const active = primaryColor === swatch.value;
                          return (
                            <button
                              key={swatch.label}
                              type="button"
                              onClick={() => setPrimaryColor(swatch.value)}
                              className={cn(
                                'inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-micro transition-colors',
                                active
                                  ? 'border-brand/45 bg-brand-soft font-medium text-brand-fg'
                                  : 'border-line bg-canvas text-secondary hover:text-ink',
                              )}
                            >
                              {swatch.value ? (
                                <span
                                  className="h-2.5 w-2.5 rounded-full border border-black/10"
                                  style={{ backgroundColor: swatch.value }}
                                />
                              ) : (
                                <Wand2 size={11} />
                              )}
                              <span>{swatch.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* 提示词输入 */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-caption font-medium text-secondary">图标描述</span>
                      <span className="text-micro text-muted">越具体的图形意向效果越精准</span>
                    </div>
                    <textarea
                      rows={3}
                      value={prompt}
                      onChange={(e) => setPrompt(e.target.value)}
                      placeholder="例如：一枚圆角双色风格的财务分析图标，浅紫底板上有简洁的折线图和金币"
                      className="w-full resize-none rounded-xl border border-line bg-canvas p-3 text-body-sm text-ink outline-none placeholder:text-muted focus:border-brand"
                    />
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-micro text-muted">灵感示例：</span>
                      {PROMPT_INSPIRATIONS.map((idea) => (
                        <button
                          key={idea}
                          type="button"
                          onClick={() => setPrompt(idea)}
                          className="rounded-md border border-line bg-canvas px-2 py-0.5 text-caption text-secondary transition-colors hover:border-brand/40 hover:text-brand-fg"
                        >
                          {idea}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={generating || modelOptions.length === 0}
                      onClick={() => void handleGenerate(false)}
                      className="mc-btn mc-btn-primary"
                    >
                      {generating ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                      <span>{generating ? 'AI 正在绘制 SVG…' : svgContent ? '重新生成' : '立即生成 SVG'}</span>
                    </button>
                  </div>
                </section>
              )}

              {/* ===================== 上传 / 粘贴区 ===================== */}
              {mode === 'upload' && (
                <section className="space-y-3 rounded-2xl border border-line bg-surface p-4">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".svg,image/svg+xml"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleUploadFile(file);
                      e.target.value = '';
                    }}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-caption font-medium text-secondary">导入本地 .svg 文件或直接粘贴矢量代码</span>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="mc-btn mc-btn-secondary mc-btn-sm"
                    >
                      <FileUp size={13.5} />
                      <span>选择 .svg 文件</span>
                    </button>
                  </div>
                  <textarea
                    rows={6}
                    value={svgContent}
                    onChange={(e) => setSvgContent(e.target.value)}
                    placeholder='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36" fill="none">...</svg>'
                    className="w-full rounded-xl border border-line bg-canvas p-3 font-mono text-caption leading-5 text-ink outline-none placeholder:text-muted focus:border-brand"
                  />
                </section>
              )}

              {/* ===================== 实时多尺寸 / 浅深底预览舞台 ===================== */}
              {svgContent.trim() && (
                <section className="space-y-3.5 rounded-2xl border border-line bg-surface p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-caption font-semibold text-ink">实时矢量预览</span>
                      {lastModelUsed && (
                        <span className="rounded-md bg-brand-soft px-2 py-0.5 text-micro font-medium text-brand">
                          {lastModelUsed}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setShowCodeEditor((v) => !v)}
                        className="mc-btn mc-btn-secondary mc-btn-sm"
                      >
                        <Code2 size={12} />
                        <span>{showCodeEditor ? '收起源码' : '查看/编辑源码'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopySvg()}
                        className="mc-btn mc-btn-secondary mc-btn-sm"
                      >
                        {copied ? <Check size={12} className="text-emerald-600" /> : <Copy size={11.5} />}
                        <span>{copied ? '已复制' : '复制 SVG'}</span>
                      </button>
                    </div>
                  </div>

                  {/* 多尺寸 + 浅/深底对比 */}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="flex items-center justify-around rounded-xl border border-line bg-[#ffffff] px-4 py-4">
                      {[48, 32, 22, 16].map((sz) => (
                        <div key={`light-${sz}`} className="flex flex-col items-center gap-1.5">
                          <CustomSvgMarkup svg={svgContent} size={sz} />
                          <span className="text-[10px] tabular-nums text-[#8f959e]">{sz}px</span>
                        </div>
                      ))}
                    </div>
                    <div className="flex items-center justify-around rounded-xl border border-white/10 bg-[#1e2025] px-4 py-4">
                      {[48, 32, 22, 16].map((sz) => (
                        <div key={`dark-${sz}`} className="flex flex-col items-center gap-1.5">
                          <CustomSvgMarkup svg={svgContent} size={sz} />
                          <span className="text-[10px] tabular-nums text-[#8f959e]">{sz}px</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* 多轮对话微调 */}
                  {mode === 'ai' && (
                    <div className="flex items-center gap-2 pt-1">
                      <input
                        value={refinement}
                        onChange={(e) => setRefinement(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            void handleGenerate(true);
                          }
                        }}
                        placeholder="不满意？继续告诉 AI 怎么微调，如：主体放大一点、换成青绿色…"
                        className="h-9 flex-1 rounded-[10px] border border-line bg-canvas px-3 text-[13px] text-ink outline-none placeholder:text-muted focus:border-brand"
                      />
                      <button
                        type="button"
                        disabled={generating || !refinement.trim()}
                        onClick={() => void handleGenerate(true)}
                        className="mc-btn mc-btn-primary shrink-0"
                      >
                        {generating ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                        <span>继续微调</span>
                      </button>
                    </div>
                  )}

                  {showCodeEditor && mode === 'ai' && (
                    <textarea
                      rows={5}
                      value={svgContent}
                      onChange={(e) => setSvgContent(e.target.value)}
                      className="w-full rounded-xl border border-line bg-canvas p-3 font-mono text-caption leading-5 text-ink outline-none focus:border-brand"
                    />
                  )}
                </section>
              )}

              {/* ===================== 入库信息与系统槽位热替换 ===================== */}
              <section className="space-y-3.5 rounded-2xl border border-line bg-surface p-4">
                <div className="grid gap-3.5 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <span className="block text-caption font-medium text-secondary">图标名称</span>
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="例如：财务知识库 / PDF 图标"
                      className="h-9 w-full rounded-[10px] border border-line bg-canvas px-3 text-[13px] text-ink outline-none focus:border-brand"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <span className="block text-caption font-medium text-secondary">归属分类</span>
                    <ModelSelect
                      value={category}
                      options={CATEGORY_OPTIONS.map(opt => ({ value: opt.id, label: opt.label }))}
                      onChange={(val) => {
                        const next = val as IconAssetCategory;
                        setCategory(next);
                        if (slotKey && !slotKey.startsWith(`${next === 'file_type' ? 'file' : next}:`)) {
                          setSlotKey('');
                        }
                      }}
                      ariaLabel="归属分类"
                    />
                  </div>
                </div>

                <div className="block space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="block text-caption font-medium text-secondary">替换内置图标（可选）</span>
                    <span className="text-caption text-muted">不选则作为独立图标保存</span>
                  </div>
                  <ModelSelect
                    value={slotKey}
                    options={[
                      { value: '', label: '不替换内置图标（作为独立图标保存，知识库封面可直接选用）' },
                      ...filteredSlots.map(slot => ({ value: slot.slotKey, label: `替换内置「${slot.label}」` })),
                    ]}
                    onChange={setSlotKey}
                    ariaLabel="替换内置图标"
                  />
                </div>
              </section>
            </div>

            {/* 抽屉底部操作栏 */}
            <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-line bg-surface px-6 py-3.5">
              <span className="text-micro text-muted">
                {slotKey ? `保存后会立即替换「${slotOptions.find(s => s.slotKey === slotKey)?.label ?? ''}」的默认图标` : '保存后可在「我的图标」与知识库封面选择中使用'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="mc-btn mc-btn-secondary"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={saving || !svgContent.trim() || !name.trim()}
                  onClick={() => void handleSave()}
                  className="mc-btn mc-btn-primary"
                >
                  {saving && <Loader2 size={14} className="animate-spin" />}
                  <span>{slotKey ? '保存并替换' : '保存图标'}</span>
                </button>
              </div>
            </footer>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    portalRoot,
  );
}
