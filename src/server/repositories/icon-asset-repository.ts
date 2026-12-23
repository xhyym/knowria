// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { IconAssetCategory, IconAssetRecord, IconAssetSource } from '../../shared/contracts.ts';

export interface UpsertIconAssetInput {
  id: string;
  workspaceId: string;
  name: string;
  category: IconAssetCategory;
  slotKey?: string | null;
  svgContent: string;
  prompt?: string | null;
  modelUsed?: string | null;
  source: IconAssetSource;
  createdAt: string;
  updatedAt: string;
}

export interface IconAssetRepository {
  listIconAssets(workspaceId: string): Promise<IconAssetRecord[]>;
  findIconAsset(workspaceId: string, id: string): Promise<IconAssetRecord | undefined>;
  findIconAssetBySlot(workspaceId: string, slotKey: string): Promise<IconAssetRecord | undefined>;
  saveIconAsset(input: UpsertIconAssetInput): Promise<IconAssetRecord>;
  deleteIconAsset(workspaceId: string, id: string): Promise<boolean>;
  deleteIconAssetBySlot(workspaceId: string, slotKey: string): Promise<boolean>;
}
