import { AnimatePresence, motion } from 'framer-motion';
import { Palette } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { getThemePack } from '../../themes/packs';
import type { MascotMood, ThemePackId } from '../../themes/types';
import { MascotSvg } from './MascotSvg';

function pickRandom(items: string[], fallback = ''): string {
  if (items.length === 0) return fallback;
  return items[Math.floor(Math.random() * items.length)] ?? fallback;
}

/** 挂载位 1：趴在对话输入框上沿的小玩偶（打字/思考/点击有表情和气泡互动） */
export function ComposerPerchMascot({
  packId,
  isTyping,
  isStreaming,
  onOpenWardrobe,
}: {
  packId: ThemePackId;
  isTyping: boolean;
  isStreaming: boolean;
  onOpenWardrobe?: () => void;
}) {
  const pack = getThemePack(packId);
  const [happyUntil, setHappyUntil] = useState(false);
  const [bubbleText, setBubbleText] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  if (!pack.hasMascot) return null;

  const mood: MascotMood = happyUntil
    ? 'happy'
    : isStreaming
      ? 'thinking'
      : isTyping
        ? 'typing'
        : 'idle';

  const handlePat = () => {
    setHappyUntil(true);
    setBubbleText(pickRandom(pack.quotes.click, `${pack.mascotName}在陪你哦~`));
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setHappyUntil(false);
      setBubbleText(null);
    }, 2600);
  };

  return (
    <div className="pointer-events-none absolute -top-[49px] right-6 z-20 flex flex-col items-end select-none">
      <AnimatePresence>
        {(bubbleText || isStreaming) && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.96 }}
            transition={{ duration: 0.18 }}
            className="popover-shadow mb-1 max-w-[220px] rounded-2xl rounded-br-sm border border-line bg-elevated px-3 py-1.5 text-[12px] leading-snug text-ink"
          >
            {bubbleText || pack.quotes.thinking[0] || '正在认真思考…'}
          </motion.div>
        )}
      </AnimatePresence>

      <motion.button
        type="button"
        whileHover={{ y: -2 }}
        whileTap={{ scale: 0.94, y: 1 }}
        onClick={handlePat}
        onDoubleClick={onOpenWardrobe}
        title={`点击摸摸${pack.mascotName} · 双击打开主题衣橱`}
        aria-label={`互动玩偶 ${pack.mascotName}`}
        className="pointer-events-auto cursor-pointer bg-transparent p-0 outline-none"
      >
        <MascotSvg
          packId={packId}
          variant="perch"
          mood={mood}
          className="h-[56px] w-[88px] drop-shadow-[0_3px_6px_rgba(15,23,42,0.1)]"
        />
      </motion.button>
    </div>
  );
}

/** 挂载位 2：挂在侧边栏轻轻晃动的玩偶吊坠，点击直接打开主题衣橱 */
export function SidebarCharmMascot({
  packId,
  isStreaming,
  onOpenWardrobe,
}: {
  packId: ThemePackId;
  isStreaming: boolean;
  onOpenWardrobe: () => void;
}) {
  const pack = getThemePack(packId);
  if (!pack.hasMascot) return null;

  return (
    <div className="px-3 pb-2">
      <button
        type="button"
        onClick={onOpenWardrobe}
        className="group relative flex w-full items-center gap-2.5 overflow-hidden rounded-2xl border border-line bg-surface/90 px-3 py-2 text-left transition-all hover:border-brand/40 hover:bg-surface"
      >
        <div className="mascot-charm-pendulum -mt-2 shrink-0">
          <MascotSvg
            packId={packId}
            variant="charm"
            mood={isStreaming ? 'thinking' : 'idle'}
            className="h-[52px] w-[48px]"
          />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[13px] font-medium text-ink">
              {pack.mascotName}
            </span>
            <span className="rounded-md bg-brand-soft px-1.5 py-0.5 text-[10.5px] font-medium text-brand">
              挂件中
            </span>
          </div>
          <p className="mt-0.5 truncate text-[11.5px] text-muted">
            {pack.name} · 点击换装
          </p>
        </div>
        <Palette
          size={15}
          className="shrink-0 text-muted transition-colors group-hover:text-brand"
        />
      </button>
    </div>
  );
}

/** 挂载位 3：右下角坐姿陪伴桌宠，支持点击冒泡互动与后台任务提醒 */
export function CornerCompanionMascot({
  packId,
  isStreaming,
  activeTaskCount,
  isCitationOpen,
  onOpenWardrobe,
}: {
  packId: ThemePackId;
  isStreaming: boolean;
  activeTaskCount: number;
  isCitationOpen: boolean;
  onOpenWardrobe: () => void;
}) {
  const pack = getThemePack(packId);
  const [happy, setHappy] = useState(false);
  const [quote, setQuote] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  if (!pack.hasMascot) return null;

  const mood: MascotMood = happy
    ? 'happy'
    : isStreaming || activeTaskCount > 0
      ? 'thinking'
      : 'idle';

  const handleClick = () => {
    setHappy(true);
    setQuote(pickRandom(pack.quotes.click, `${pack.mascotName}正在陪你学习~`));
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setHappy(false);
      setQuote(null);
    }, 3000);
  };

  const liveMessage =
    quote ||
    (activeTaskCount > 0 ? `正在后台处理 ${activeTaskCount} 项任务…` : null);

  return (
    <div
      className={`pointer-events-none fixed bottom-5 z-20 hidden flex-col items-end select-none transition-all duration-200 xl:flex ${
        isCitationOpen ? 'right-[400px]' : 'right-6'
      }`}
    >
      <AnimatePresence>
        {liveMessage && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.95 }}
            className="popover-shadow mb-1.5 max-w-[210px] rounded-2xl rounded-br-sm border border-line bg-elevated px-3 py-1.5 text-[12px] leading-snug text-ink"
          >
            {liveMessage}
          </motion.div>
        )}
      </AnimatePresence>

      <div className="group pointer-events-auto relative">
        <button
          type="button"
          onClick={onOpenWardrobe}
          title="切换玩偶主题装扮"
          aria-label="切换玩偶主题装扮"
          className="popover-shadow absolute -top-1 -left-1 flex h-6 w-6 items-center justify-center rounded-full border border-line bg-surface text-muted opacity-0 transition-all hover:border-brand hover:text-brand group-hover:opacity-100"
        >
          <Palette size={12} />
        </button>

        <motion.button
          type="button"
          whileHover={{ scale: 1.06, y: -3 }}
          whileTap={{ scale: 0.94 }}
          onClick={handleClick}
          title={`摸摸${pack.mascotName}`}
          aria-label={`角落桌宠 ${pack.mascotName}`}
          className="cursor-pointer rounded-2xl bg-transparent p-0 outline-none"
        >
          <MascotSvg
            packId={packId}
            variant="companion"
            mood={mood}
            className="h-[74px] w-[74px] drop-shadow-[0_6px_14px_rgba(15,23,42,0.12)]"
          />
        </motion.button>
      </div>
    </div>
  );
}
