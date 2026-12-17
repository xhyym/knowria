-- PostgreSQL 的 serial/bigserial 是建表时的列类型语法，不能用于 ALTER COLUMN TYPE。
-- 这里仅扩大既有整型列，原有自增序列和默认值继续由 PostgreSQL 管理。
ALTER TABLE "sync_changes" ALTER COLUMN "sequence" SET DATA TYPE bigint;--> statement-breakpoint
ALTER TABLE "sync_device_cursors" ALTER COLUMN "position" SET DATA TYPE bigint;--> statement-breakpoint
ALTER TABLE "sync_device_cursors" ALTER COLUMN "delivered_position" SET DATA TYPE bigint;
