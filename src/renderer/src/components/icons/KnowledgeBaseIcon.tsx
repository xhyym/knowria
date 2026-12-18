import {
  BookOpen,
  Briefcase,
  Code2,
  FolderKanban,
  GraduationCap,
  Headphones,
  Layers,
  Scale,
} from 'lucide-react';
import { cn } from '../../lib/cn';

interface KnowledgeBaseIconProps {
  name: string;
  id?: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const KB_PALETTES = [
  'bg-stone-100 text-stone-700 dark:bg-stone-800/80 dark:text-stone-200',
  'bg-sky-50 text-sky-700 dark:bg-sky-950/70 dark:text-sky-300',
  'bg-amber-50 text-amber-700 dark:bg-amber-950/70 dark:text-amber-300',
  'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300',
  'bg-rose-50 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300',
  'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300',
] as const;

function hashString(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i += 1) {
    hash = (hash * 31 + input.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

function pickKbIcon(name: string) {
  const n = name.toLowerCase();
  if (/研发|代码|技术|工程|架构|api|dev|code|tech/iu.test(n)) return Code2;
  if (/产品|需求|项目|设计|规划|prd|product/iu.test(n)) return FolderKanban;
  if (/客服|售后|支持|问答|faq|help|support/iu.test(n)) return Headphones;
  if (/制度|法务|合规|合同|规范|hr|policy/iu.test(n)) return Scale;
  if (/读书|学习|课程|论文|研究|study|research/iu.test(n)) return GraduationCap;
  if (/业务|销售|客户|运营|市场|商务/iu.test(n)) return Briefcase;
  if (/归档|合集|公共|通用|资料/iu.test(n)) return Layers;
  return BookOpen;
}

const SIZE_MAP = {
  sm: { box: 'h-7 w-7 rounded-lg', icon: 14 },
  md: { box: 'h-9 w-9 rounded-xl', icon: 17 },
  lg: { box: 'h-10 w-10 rounded-xl', icon: 19 },
};

/** 知识库语义微图标（根据名称智能匹配图标与柔和低饱和色块，像飞书知识库 / 语雀） */
export function KnowledgeBaseIcon({
  name,
  id,
  size = 'md',
  className,
}: KnowledgeBaseIconProps) {
  const Icon = pickKbIcon(name);
  const tone = KB_PALETTES[hashString(id || name) % KB_PALETTES.length];
  const dims = SIZE_MAP[size];

  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 items-center justify-center border border-black/[0.04] dark:border-white/[0.06]',
        dims.box,
        tone,
        className,
      )}
    >
      <Icon size={dims.icon} strokeWidth={1.85} />
    </span>
  );
}
