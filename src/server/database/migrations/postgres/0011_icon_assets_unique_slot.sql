CREATE UNIQUE INDEX IF NOT EXISTS "idx_icon_assets_workspace_slot" ON "icon_assets" ("workspace_id", "slot_key") WHERE "slot_key" IS NOT NULL AND "slot_key" <> '';
CREATE INDEX IF NOT EXISTS "idx_notes_workspace_updated" ON "notes" ("workspace_id", "updated_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_storage_objects_provider" ON "storage_objects" ("provider_id");
CREATE INDEX IF NOT EXISTS "idx_sync_device_cursors_workspace" ON "sync_device_cursors" ("workspace_id", "device_id", "user_id");
