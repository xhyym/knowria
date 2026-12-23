import { useId, useSyncExternalStore } from 'react';
import type { IconAssetRecord } from '../types/workspace';
import { api } from './api';
import { cn } from './cn';

interface IconRegistrySnapshot {
  assets: IconAssetRecord[];
  byId: Map<string, IconAssetRecord>;
  bySlot: Map<string, IconAssetRecord>;
}

let snapshot: IconRegistrySnapshot = {
  assets: [],
  byId: new Map(),
  bySlot: new Map(),
};

const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

function buildSnapshot(assets: IconAssetRecord[]): IconRegistrySnapshot {
  const byId = new Map<string, IconAssetRecord>();
  const bySlot = new Map<string, IconAssetRecord>();
  for (const asset of assets) {
    byId.set(asset.id, asset);
    if (asset.slotKey) {
      bySlot.set(asset.slotKey, asset);
    }
  }
  return { assets, byId, bySlot };
}

export function setIconRegistryAssets(assets: IconAssetRecord[]): void {
  snapshot = buildSnapshot(assets);
  emit();
}

export async function refreshIconRegistry(): Promise<IconAssetRecord[]> {
  try {
    const assets = await api.listIconAssets();
    setIconRegistryAssets(assets);
    return assets;
  } catch {
    return snapshot.assets;
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): IconRegistrySnapshot {
  return snapshot;
}

export function useIconAssets(): IconAssetRecord[] {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot).assets;
}

export function useIconSlotOverride(slotKey: string): IconAssetRecord | undefined {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot).bySlot.get(slotKey);
}

export function useIconAssetById(assetId: string | null | undefined): IconAssetRecord | undefined {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  if (!assetId) return undefined;
  return snap.byId.get(assetId);
}

/** 前端二次防线：确保渲染到 DOM 的 SVG 始终安全、自适应容器宽高，并隔离内部 gradient/clipPath ID 避免多图标冲突。 */
function normalizeRenderableSvg(raw: string, scopeId: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('<svg') || !trimmed.endsWith('</svg>')) return '';
  if (/<(?:script|iframe|object|embed|foreignobject)\b|on[a-z]+\s*=|javascript:/iu.test(trimmed)) {
    return '';
  }
  const safePrefix = `svg_${scopeId.replace(/[^a-zA-Z0-9_]/gu, '')}_`;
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

  return scoped.replace(
    /^<svg\b([^>]*)>/iu,
    (_full, attrs: string) =>
      `<svg${attrs.replace(/\s+(?:width|height)\s*=\s*(?:"[^"]*"|'[^']*')/giu, '')} width="100%" height="100%" style="display:block;width:100%;height:100%;">`,
  );
}

export function CustomSvgMarkup({
  svg,
  size,
  className,
}: {
  svg: string;
  size: number;
  className?: string;
}) {
  const scopeId = useId();
  const safeMarkup = normalizeRenderableSvg(svg, scopeId);
  if (!safeMarkup) return null;
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size }}
      className={cn('inline-flex shrink-0 items-center justify-center overflow-hidden select-none', className)}
      dangerouslySetInnerHTML={{ __html: safeMarkup }}
    />
  );
}
