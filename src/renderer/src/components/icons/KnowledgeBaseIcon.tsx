import { cn } from '../../lib/cn';
import { CustomSvgMarkup, useIconAssetById, useIconAssets, useIconSlotOverride } from '../../lib/icon-registry';
import type { BuiltinKnowledgeBaseIconId, KnowledgeBaseIconId } from '../../types/workspace';

export interface KnowledgeBaseIconPreset {
  id: BuiltinKnowledgeBaseIconId;
  label: string;
  bgClass: string;
  strokeClass: string;
}

export const KNOWLEDGE_BASE_ICON_PRESETS: readonly KnowledgeBaseIconPreset[] = [
  {
    id: 'book',
    label: '书卷典藏',
    bgClass: 'bg-stone-100 dark:bg-stone-800/80',
    strokeClass: 'text-stone-700 dark:text-stone-200',
  },
  {
    id: 'folder',
    label: '资料归档',
    bgClass: 'bg-sky-50 dark:bg-sky-950/60',
    strokeClass: 'text-sky-700 dark:text-sky-300',
  },
  {
    id: 'code',
    label: '研发技术',
    bgClass: 'bg-indigo-50 dark:bg-indigo-950/60',
    strokeClass: 'text-indigo-700 dark:text-indigo-300',
  },
  {
    id: 'layers',
    label: '产品架构',
    bgClass: 'bg-violet-50 dark:bg-violet-950/60',
    strokeClass: 'text-violet-700 dark:text-violet-300',
  },
  {
    id: 'compass',
    label: '研究探索',
    bgClass: 'bg-emerald-50 dark:bg-emerald-950/60',
    strokeClass: 'text-emerald-700 dark:text-emerald-300',
  },
  {
    id: 'bulb',
    label: '灵感笔记',
    bgClass: 'bg-amber-50 dark:bg-amber-950/60',
    strokeClass: 'text-amber-700 dark:text-amber-300',
  },
  {
    id: 'shield',
    label: '制度合规',
    bgClass: 'bg-rose-50 dark:bg-rose-950/60',
    strokeClass: 'text-rose-700 dark:text-rose-300',
  },
  {
    id: 'chart',
    label: '数据分析',
    bgClass: 'bg-teal-50 dark:bg-teal-950/60',
    strokeClass: 'text-teal-700 dark:text-teal-300',
  },
  {
    id: 'chat',
    label: '客服问答',
    bgClass: 'bg-orange-50 dark:bg-orange-950/60',
    strokeClass: 'text-orange-700 dark:text-orange-300',
  },
  {
    id: 'globe',
    label: '外部百科',
    bgClass: 'bg-cyan-50 dark:bg-cyan-950/60',
    strokeClass: 'text-cyan-700 dark:text-cyan-300',
  },
  {
    id: 'cpu',
    label: 'AI 模型',
    bgClass: 'bg-purple-50 dark:bg-purple-950/60',
    strokeClass: 'text-purple-700 dark:text-purple-300',
  },
  {
    id: 'briefcase',
    label: '项目协作',
    bgClass: 'bg-zinc-100 dark:bg-zinc-800/80',
    strokeClass: 'text-zinc-700 dark:text-zinc-200',
  },
] as const;

const PRESET_MAP = new Map<BuiltinKnowledgeBaseIconId, KnowledgeBaseIconPreset>(
  KNOWLEDGE_BASE_ICON_PRESETS.map((item) => [item.id, item]),
);

export function inferKnowledgeBaseIconId(name: string, id?: string): BuiltinKnowledgeBaseIconId {
  const n = name.toLowerCase();
  if (/研发|代码|技术|工程|api|dev|code|tech/iu.test(n)) return 'code';
  if (/产品|需求|设计|架构|规划|prd|product/iu.test(n)) return 'layers';
  if (/ai|模型|算法|rag|llm|agent|智能/iu.test(n)) return 'cpu';
  if (/客服|售后|支持|问答|faq|help|support/iu.test(n)) return 'chat';
  if (/制度|法务|合规|合同|规范|安全|hr|policy/iu.test(n)) return 'shield';
  if (/数据|报表|指标|财务|分析|bi|metric/iu.test(n)) return 'chart';
  if (/行业|调研|研究|论文|探索|study|research/iu.test(n)) return 'compass';
  if (/灵感|想法|创意|随笔|笔记|idea|note/iu.test(n)) return 'bulb';
  if (/业务|销售|客户|运营|市场|项目|商务/iu.test(n)) return 'briefcase';
  if (/网页|外部|百科|资讯|新闻|web|wiki/iu.test(n)) return 'globe';
  if (/读书|书单|课程|学习|典藏/iu.test(n)) return 'book';
  if (/默认|归档|合集|公共|通用|资料/iu.test(n)) return 'folder';
  const seed = id || name;
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return KNOWLEDGE_BASE_ICON_PRESETS[hash % KNOWLEDGE_BASE_ICON_PRESETS.length]!.id;
}

function OriginalKbSvg({ id, size }: { id: BuiltinKnowledgeBaseIconId; size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      {id === 'book' && (
        <>
          <path
            d="M4 5.5C4 4.67 4.67 4 5.5 4H10.5C11.33 4 12 4.67 12 5.5V19.5C12 18.67 11.33 18 10.5 18H5.5C4.67 18 4 17.33 4 16.5V5.5Z"
            fill="currentColor"
            fillOpacity="0.14"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinejoin="round"
          />
          <path
            d="M20 5.5C20 4.67 19.33 4 18.5 4H13.5C12.67 4 12 4.67 12 5.5V19.5C12 18.67 12.67 18 13.5 18H18.5C19.33 18 20 17.33 20 16.5V5.5Z"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinejoin="round"
          />
          <path d="M15.2 4V9.5L16.7 8.4L18.2 9.5V4" stroke="currentColor" strokeWidth="1.45" strokeLinejoin="round" />
        </>
      )}

      {id === 'folder' && (
        <>
          <path
            d="M3.5 7.2C3.5 6.1 4.4 5.2 5.5 5.2H9.4L11.2 7.3H18.5C19.6 7.3 20.5 8.2 20.5 9.3V17.3C20.5 18.4 19.6 19.3 18.5 19.3H5.5C4.4 19.3 3.5 18.4 3.5 17.3V7.2Z"
            fill="currentColor"
            fillOpacity="0.14"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinejoin="round"
          />
          <path d="M7.5 12.5H16.5M7.5 15.5H13" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" />
        </>
      )}

      {id === 'code' && (
        <>
          <rect
            x="3.5"
            y="4.5"
            width="17"
            height="15"
            rx="2.6"
            fill="currentColor"
            fillOpacity="0.13"
            stroke="currentColor"
            strokeWidth="1.65"
          />
          <path d="M3.5 8.5H20.5" stroke="currentColor" strokeWidth="1.4" strokeOpacity="0.45" />
          <path
            d="M9.5 12L7.2 14L9.5 16M14.5 12L16.8 14L14.5 16M12.6 11.4L11.4 16.6"
            stroke="currentColor"
            strokeWidth="1.55"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}

      {id === 'layers' && (
        <>
          <path
            d="M12 4L20 8.2L12 12.4L4 8.2L12 4Z"
            fill="currentColor"
            fillOpacity="0.16"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinejoin="round"
          />
          <path
            d="M4 12.2L12 16.4L20 12.2"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M4 16.2L12 20.4L20 16.2"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}

      {id === 'compass' && (
        <>
          <circle
            cx="12"
            cy="12"
            r="8.2"
            fill="currentColor"
            fillOpacity="0.12"
            stroke="currentColor"
            strokeWidth="1.65"
          />
          <path
            d="M15.6 8.4L13.5 13.5L8.4 15.6L10.5 10.5L15.6 8.4Z"
            fill="currentColor"
            fillOpacity="0.22"
            stroke="currentColor"
            strokeWidth="1.55"
            strokeLinejoin="round"
          />
          <circle cx="12" cy="12" r="1" fill="currentColor" />
        </>
      )}

      {id === 'bulb' && (
        <>
          <path
            d="M12 3.8C8.6 3.8 6 6.4 6 9.6C6 11.8 7.2 13.6 8.8 14.7C9.2 15 9.5 15.6 9.5 16.2V17H14.5V16.2C14.5 15.6 14.8 15 15.2 14.7C16.8 13.6 18 11.8 18 9.6C18 6.4 15.4 3.8 12 3.8Z"
            fill="currentColor"
            fillOpacity="0.15"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinejoin="round"
          />
          <path d="M9.6 19.6H14.4M10.4 13.2L12 10.2L13.6 13.2" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}

      {id === 'shield' && (
        <>
          <path
            d="M12 3.6L19 6.3V11.8C19 16 16.1 19.3 12 20.6C7.9 19.3 5 16 5 11.8V6.3L12 3.6Z"
            fill="currentColor"
            fillOpacity="0.14"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinejoin="round"
          />
          <path d="M9.2 12L11.1 13.9L15 10" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}

      {id === 'chart' && (
        <>
          <path d="M4.5 19.5H19.5" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
          <rect x="6" y="12.5" width="3" height="7" rx="0.9" fill="currentColor" fillOpacity="0.2" stroke="currentColor" strokeWidth="1.5" />
          <rect x="10.5" y="9" width="3" height="10.5" rx="0.9" fill="currentColor" fillOpacity="0.16" stroke="currentColor" strokeWidth="1.5" />
          <rect x="15" y="5.5" width="3" height="14" rx="0.9" fill="currentColor" fillOpacity="0.24" stroke="currentColor" strokeWidth="1.5" />
        </>
      )}

      {id === 'chat' && (
        <>
          <path
            d="M4.5 6.8C4.5 5.53 5.53 4.5 6.8 4.5H17.2C18.47 4.5 19.5 5.53 19.5 6.8V13.8C19.5 15.07 18.47 16.1 17.2 16.1H10.6L6.4 19.3C5.8 19.75 4.95 19.33 4.95 18.58V16.1H6.8C5.53 16.1 4.5 15.07 4.5 13.8V6.8Z"
            fill="currentColor"
            fillOpacity="0.14"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinejoin="round"
          />
          <path d="M8.5 9.2H15.5M8.5 12.2H13" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" />
        </>
      )}

      {id === 'globe' && (
        <>
          <circle cx="12" cy="12" r="8.2" fill="currentColor" fillOpacity="0.12" stroke="currentColor" strokeWidth="1.65" />
          <ellipse cx="12" cy="12" rx="3.7" ry="8.2" stroke="currentColor" strokeWidth="1.5" />
          <path d="M4.2 9.5H19.8M4.2 14.5H19.8" stroke="currentColor" strokeWidth="1.45" />
        </>
      )}

      {id === 'cpu' && (
        <>
          <rect
            x="6.5"
            y="6.5"
            width="11"
            height="11"
            rx="2.2"
            fill="currentColor"
            fillOpacity="0.14"
            stroke="currentColor"
            strokeWidth="1.65"
          />
          <rect x="9.5" y="9.5" width="5" height="5" rx="1" fill="currentColor" fillOpacity="0.28" stroke="currentColor" strokeWidth="1.4" />
          <path
            d="M9.5 4V6.5M14.5 4V6.5M9.5 17.5V20M14.5 17.5V20M4 9.5H6.5M4 14.5H6.5M17.5 9.5H20M17.5 14.5H20"
            stroke="currentColor"
            strokeWidth="1.55"
            strokeLinecap="round"
          />
        </>
      )}

      {id === 'briefcase' && (
        <>
          <rect
            x="3.8"
            y="7.5"
            width="16.4"
            height="12"
            rx="2.4"
            fill="currentColor"
            fillOpacity="0.14"
            stroke="currentColor"
            strokeWidth="1.65"
          />
          <path d="M8.8 7.5V5.8C8.8 5 9.4 4.4 10.2 4.4H13.8C14.6 4.4 15.2 5 15.2 5.8V7.5" stroke="currentColor" strokeWidth="1.6" />
          <path d="M3.8 12.2H20.2M11 12.2H13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
}

interface KnowledgeBaseIconProps {
  name: string;
  id?: string;
  icon?: KnowledgeBaseIconId;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_MAP = {
  sm: { box: 'h-6 w-6 rounded-md', icon: 14, full: 24 },
  md: { box: 'h-8 w-8 rounded-lg', icon: 17, full: 32 },
  lg: { box: 'h-10 w-10 rounded-xl', icon: 20, full: 40 },
};

/** 12 枚原创极简双色 SVG 知识库徽标（支持资源中心热替换以及 AI 生成自定义图标）。 */
export function KnowledgeBaseIcon({
  name,
  id,
  icon,
  size = 'md',
  className,
}: KnowledgeBaseIconProps) {
  const customAssetId = typeof icon === 'string' && icon.startsWith('asset:') ? icon.slice(6) : null;
  const customAsset = useIconAssetById(customAssetId);
  const resolvedBuiltinId: BuiltinKnowledgeBaseIconId =
    (icon && !customAssetId && PRESET_MAP.has(icon as BuiltinKnowledgeBaseIconId)
      ? (icon as BuiltinKnowledgeBaseIconId)
      : null) ?? inferKnowledgeBaseIconId(name, id);
  const slotOverride = useIconSlotOverride(`kb:${resolvedBuiltinId}`);
  const preset = PRESET_MAP.get(resolvedBuiltinId) ?? KNOWLEDGE_BASE_ICON_PRESETS[0]!;
  const dims = SIZE_MAP[size];

  if (customAsset) {
    return (
      <CustomSvgMarkup
        svg={customAsset.svgContent}
        size={dims.full}
        className={cn(dims.box, className)}
      />
    );
  }

  if (slotOverride) {
    return (
      <CustomSvgMarkup
        svg={slotOverride.svgContent}
        size={dims.full}
        className={cn(dims.box, className)}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 items-center justify-center',
        dims.box,
        preset.bgClass,
        preset.strokeClass,
        className,
      )}
    >
      <OriginalKbSvg id={preset.id} size={dims.icon} />
    </span>
  );
}

/** 知识库原创图标选择器（支持内置 12 枚与资源中心新增/AI 生成的知识库图标）。 */
export function KnowledgeBaseIconPicker({
  value,
  onChange,
}: {
  value: KnowledgeBaseIconId;
  onChange: (icon: KnowledgeBaseIconId) => void;
}) {
  const allAssets = useIconAssets();
  const customKbAssets = allAssets.filter(
    (asset) => (asset.category === 'kb' || asset.category === 'custom') && !asset.slotKey,
  );
  const slotOverrides = new Map(
    allAssets.filter((a) => a.slotKey?.startsWith('kb:')).map((a) => [a.slotKey!, a]),
  );

  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-6 gap-2">
        {KNOWLEDGE_BASE_ICON_PRESETS.map((preset) => {
          const selected = value === preset.id;
          const override = slotOverrides.get(`kb:${preset.id}`);
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => onChange(preset.id)}
              title={preset.label}
              aria-label={`选择图标：${preset.label}`}
              aria-pressed={selected}
              className={cn(
                'group flex flex-col items-center gap-1 rounded-xl border p-2 transition-all',
                selected
                  ? 'border-brand bg-brand-soft shadow-xs'
                  : 'border-line bg-canvas hover:border-line-strong hover:bg-hover/60',
              )}
            >
              {override ? (
                <CustomSvgMarkup svg={override.svgContent} size={32} className="rounded-lg transition-transform group-hover:scale-105" />
              ) : (
                <span
                  className={cn(
                    'flex h-8 w-8 items-center justify-center rounded-lg transition-transform group-hover:scale-105',
                    preset.bgClass,
                    preset.strokeClass,
                  )}
                >
                  <OriginalKbSvg id={preset.id} size={18} />
                </span>
              )}
              <span className={cn('max-w-full truncate text-[10.5px]', selected ? 'font-medium text-brand' : 'text-secondary')}>
                {preset.label}
              </span>
            </button>
          );
        })}
      </div>

      {customKbAssets.length > 0 && (
        <div className="space-y-1.5 border-t border-line pt-2.5">
          <div className="text-[11px] font-medium text-muted">资源中心自定义 / AI 生成图标</div>
          <div className="grid grid-cols-6 gap-2">
            {customKbAssets.map((asset) => {
              const iconId: KnowledgeBaseIconId = `asset:${asset.id}`;
              const selected = value === iconId;
              return (
                <button
                  key={asset.id}
                  type="button"
                  onClick={() => onChange(iconId)}
                  title={asset.name}
                  aria-label={`选择自定义图标：${asset.name}`}
                  aria-pressed={selected}
                  className={cn(
                    'group flex flex-col items-center gap-1 rounded-xl border p-2 transition-all',
                    selected
                      ? 'border-brand bg-brand-soft shadow-xs'
                      : 'border-line bg-canvas hover:border-line-strong hover:bg-hover/60',
                  )}
                >
                  <CustomSvgMarkup svg={asset.svgContent} size={32} className="rounded-lg transition-transform group-hover:scale-105" />
                  <span className={cn('max-w-full truncate text-[10.5px]', selected ? 'font-medium text-brand' : 'text-secondary')}>
                    {asset.name}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
