import { useId } from 'react';
import type { FestivalThemeDefinition, FestivalSvgElement } from '../../../../shared/festival-themes';

interface FestivalOverlayProps {
  theme: FestivalThemeDefinition;
  isDark: boolean;
  /** 用户开启了右下角陪伴玩偶时，右下角的节日装饰自动左移并排避让，不叠在一起 */
  avoidMascotCompanion?: boolean;
}

const CORNER_POSITION: Record<string, { sideX: 'left' | 'right'; sideY: 'top' | 'bottom' }> = {
  'top-left': { sideX: 'left', sideY: 'top' },
  'top-right': { sideX: 'right', sideY: 'top' },
  'bottom-left': { sideX: 'left', sideY: 'bottom' },
  'bottom-right': { sideX: 'right', sideY: 'bottom' },
};

function motionClass(motion: FestivalSvgElement['motion']): string {
  if (motion === 'fall') return 'ft-anim-fall';
  if (motion === 'sway') return 'ft-anim-sway';
  if (motion === 'float') return 'ft-anim-float';
  if (motion === 'twinkle') return 'ft-anim-twinkle';
  return '';
}

/**
 * 全画布节日氛围层：渲染在内容背后（pointer-events-none、z-0），不遮挡点击与文字阅读。
 * 挂在工作台主画布容器内部。
 */
export function FestivalOverlay({ theme, isDark, avoidMascotCompanion = false }: FestivalOverlayProps) {
  const cornerElements = theme.elements.filter(e => e.placement !== 'ambient');
  const ambientElements = theme.elements.filter(e => e.placement === 'ambient').map((el, idx) => ({
    ...el,
    // 将全画布飘落限制在左右两侧装饰带，避免干扰正文与输入框阅读
    xPercent: el.xPercent !== undefined
      ? (idx % 2 === 0 ? 1 + (el.xPercent % 13) : 86 + (el.xPercent % 12))
      : (idx % 2 === 0 ? 3 : 90),
  }));

  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-[15] overflow-hidden select-none">
      {/* 柔光氛围晕染 */}
      <div
        className="absolute inset-0 transition-opacity duration-500"
        style={{ background: isDark ? theme.auraDark : theme.auraLight }}
      />

      {/* 全画布飘落粒子层 */}
      {ambientElements.map((el, idx) => (
        <div
          key={`ambient-${idx}`}
          className="absolute top-0"
          style={{
            left: `${el.xPercent ?? (idx * 11) % 95}%`,
            top: 0,
            opacity: el.opacity,
          }}
        >
          <div
            className={motionClass(el.motion)}
            style={{
              animationDelay: `${el.delay ?? 0}s`,
              animationDuration: `${el.duration ?? 18}s`,
            }}
          >
            <div style={{ width: el.size, height: el.size, transform: el.rotate ? `rotate(${el.rotate}deg)` : undefined }}>
              <FestivalSvg svg={el.svg} />
            </div>
          </div>
        </div>
      ))}

      {/* 四个角落的小景装饰 */}
      {cornerElements.map((el, idx) => {
        // 开启右下角陪伴玩偶且右下有多个装饰时，只保留主装饰并排在玩偶左侧
        if (avoidMascotCompanion && el.corner === 'bottom-right') {
          const firstBottomRightIdx = cornerElements.findIndex(c => c.corner === 'bottom-right');
          if (idx !== firstBottomRightIdx) return null;
        }
        const pos = CORNER_POSITION[el.corner] ?? CORNER_POSITION['top-left']!;
        const xOffset = Math.max(6, el.offsetX) + (avoidMascotCompanion && el.corner === 'bottom-right' ? 96 : 0);
        const yOffset = Math.max(12, el.offsetY);
        return (
          <div
            key={`corner-${idx}`}
            className="absolute"
            style={{
              [pos.sideX]: `${xOffset}px`,
              [pos.sideY]: `${yOffset}px`,
              width: el.size,
              height: el.size,
              opacity: el.opacity,
            }}
          >
            <div
              className={`h-full w-full ${motionClass(el.motion)}`}
              style={{
                animationDelay: `${el.delay ?? 0}s`,
                animationDuration: `${el.duration ?? 5}s`,
                ...(el.rotate ? { rotate: `${el.rotate}deg` } : {}),
              }}
            >
              <FestivalSvg svg={el.svg} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function sanitizeFestivalSvg(raw: string, scopeId: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('<svg') || !trimmed.endsWith('</svg>')) return '';
  if (/<(?:script|iframe|object|embed|foreignobject|image)\b|on[a-z]+\s*=|javascript:/iu.test(trimmed)) {
    return '';
  }
  const safePrefix = `fest_${scopeId.replace(/[^a-zA-Z0-9_]/gu, '')}_`;
  const definedIds = new Set<string>();
  trimmed.replace(/\bid=(?:"([^"]+)"|'([^']+)')/gu, (_m, a?: string, b?: string) => {
    const id = a ?? b;
    if (id) definedIds.add(id);
    return _m;
  });
  let scoped = trimmed;
  for (const id of definedIds) {
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    const nextId = `${safePrefix}${id}`;
    scoped = scoped
      .replace(new RegExp(`\\bid=("|')${escaped}\\1`, 'gu'), `id="${nextId}"`)
      .replace(new RegExp(`url\\(\\s*#${escaped}\\s*\\)`, 'gu'), `url(#${nextId})`);
  }
  return scoped;
}

export function FestivalSvg({ svg, className }: { svg: string; className?: string }) {
  const scopeId = useId();
  const safeSvg = sanitizeFestivalSvg(svg, scopeId);
  if (!safeSvg) return null;
  return (
    <div
      className={`h-full w-full [&>svg]:block [&>svg]:h-full [&>svg]:w-full [&>svg]:overflow-visible ${className ?? ''}`}
      dangerouslySetInnerHTML={{ __html: safeSvg }}
    />
  );
}
