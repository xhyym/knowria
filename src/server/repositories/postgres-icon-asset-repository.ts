import { and, desc, eq } from 'drizzle-orm';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { IconAssetCategory, IconAssetRecord, IconAssetSource } from '../../shared/contracts.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import type { PostgresDrizzleDatabase } from '../database/postgres-drizzle.ts';
import { iconAssets } from '../database/schema/postgres.ts';
import type { IconAssetRepository, UpsertIconAssetInput } from './icon-asset-repository.ts';

function mapIconAsset(row: typeof iconAssets.$inferSelect): IconAssetRecord {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    category: row.category as IconAssetCategory,
    slotKey: row.slotKey,
    svgContent: row.svgContent,
    prompt: row.prompt,
    modelUsed: row.modelUsed,
    source: row.source as IconAssetSource,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class PostgresIconAssetRepository implements IconAssetRepository {
  constructor(private readonly database: PostgresDrizzleDatabase) {}

  async listIconAssets(workspaceId: string): Promise<IconAssetRecord[]> {
    const rows = await this.database.select().from(iconAssets)
      .where(eq(iconAssets.workspaceId, workspaceId))
      .orderBy(desc(iconAssets.updatedAt));
    return rows.map(mapIconAsset);
  }

  async findIconAsset(workspaceId: string, id: string): Promise<IconAssetRecord | undefined> {
    const [row] = await this.database.select().from(iconAssets)
      .where(and(eq(iconAssets.workspaceId, workspaceId), eq(iconAssets.id, id)))
      .limit(1);
    return row ? mapIconAsset(row) : undefined;
  }

  async findIconAssetBySlot(workspaceId: string, slotKey: string): Promise<IconAssetRecord | undefined> {
    const [row] = await this.database.select().from(iconAssets)
      .where(and(eq(iconAssets.workspaceId, workspaceId), eq(iconAssets.slotKey, slotKey)))
      .limit(1);
    return row ? mapIconAsset(row) : undefined;
  }

  async saveIconAsset(input: UpsertIconAssetInput): Promise<IconAssetRecord> {
    const values = {
      id: input.id,
      workspaceId: input.workspaceId,
      name: input.name,
      category: input.category,
      slotKey: input.slotKey ?? null,
      svgContent: input.svgContent,
      prompt: input.prompt ?? null,
      modelUsed: input.modelUsed ?? null,
      source: input.source,
      createdAt: input.createdAt,
      updatedAt: input.updatedAt,
    };
    await this.database.insert(iconAssets).values(values).onConflictDoUpdate({
      target: iconAssets.id,
      set: {
        name: values.name,
        category: values.category,
        slotKey: values.slotKey,
        svgContent: values.svgContent,
        prompt: values.prompt,
        modelUsed: values.modelUsed,
        source: values.source,
        updatedAt: values.updatedAt,
      },
    });
    return mapIconAsset(values);
  }

  async deleteIconAsset(workspaceId: string, id: string): Promise<boolean> {
    const existing = await this.findIconAsset(workspaceId, id);
    if (!existing) return false;
    await this.database.delete(iconAssets).where(and(eq(iconAssets.workspaceId, workspaceId), eq(iconAssets.id, id)));
    return true;
  }

  async deleteIconAssetBySlot(workspaceId: string, slotKey: string): Promise<boolean> {
    const existing = await this.findIconAssetBySlot(workspaceId, slotKey);
    if (!existing) return false;
    await this.database.delete(iconAssets).where(and(eq(iconAssets.workspaceId, workspaceId), eq(iconAssets.slotKey, slotKey)));
    return true;
  }
}
