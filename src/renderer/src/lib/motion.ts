import type { Transition, Variants } from 'framer-motion';

/** Apple / Linear 风格克制缓出曲线（干脆、无拖尾回弹） */
export const EASE_OUT_EXPO: [number, number, number, number] = [0.22, 1, 0.36, 1];

export const PAGE_TRANSITION: Transition = {
  duration: 0.19,
  ease: EASE_OUT_EXPO,
};

export const SIDEBAR_TRANSITION: Transition = {
  duration: 0.22,
  ease: EASE_OUT_EXPO,
};

export const NAV_PILL_SPRING: Transition = {
  type: 'spring',
  stiffness: 520,
  damping: 38,
  mass: 0.7,
};

export const MODAL_BACKDROP_VARIANTS: Variants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0.16, ease: 'easeOut' } },
  exit: { opacity: 0, transition: { duration: 0.13, ease: 'easeIn' } },
};

export const MODAL_PANEL_VARIANTS: Variants = {
  hidden: { opacity: 0, scale: 0.97, y: 8 },
  visible: {
    opacity: 1,
    scale: 1,
    y: 0,
    transition: { duration: 0.19, ease: EASE_OUT_EXPO },
  },
  exit: {
    opacity: 0,
    scale: 0.98,
    y: 4,
    transition: { duration: 0.13, ease: 'easeIn' },
  },
};

export const DRAWER_RIGHT_VARIANTS: Variants = {
  hidden: { opacity: 0, x: 24 },
  visible: {
    opacity: 1,
    x: 0,
    transition: { duration: 0.2, ease: EASE_OUT_EXPO },
  },
  exit: {
    opacity: 0,
    x: 20,
    transition: { duration: 0.15, ease: 'easeIn' },
  },
};

export const VIEW_FADE_VARIANTS: Variants = {
  hidden: { opacity: 0, y: 6 },
  visible: {
    opacity: 1,
    y: 0,
    transition: PAGE_TRANSITION,
  },
  exit: {
    opacity: 0,
    y: -3,
    transition: { duration: 0.11, ease: 'easeIn' },
  },
};

export const COLLAPSE_VARIANTS: Variants = {
  hidden: { opacity: 0, height: 0 },
  visible: {
    opacity: 1,
    height: 'auto',
    transition: { duration: 0.2, ease: EASE_OUT_EXPO },
  },
  exit: {
    opacity: 0,
    height: 0,
    transition: { duration: 0.15, ease: 'easeInOut' },
  },
};
