CREATE TABLE "plugin_files" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"thread_id" text,
	"message_id" text,
	"kind" text NOT NULL,
	"file_name" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"checksum" text DEFAULT '' NOT NULL,
	"provider_id" text NOT NULL,
	"object_key" text NOT NULL,
	"saved_document_id" text,
	"created_at" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "artifacts_json" text;--> statement-breakpoint
CREATE INDEX "idx_plugin_files_workspace" ON "plugin_files" USING btree ("workspace_id","created_at");