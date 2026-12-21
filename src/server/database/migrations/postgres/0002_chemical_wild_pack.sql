CREATE TABLE "document_images" (
	"id" text PRIMARY KEY NOT NULL,
	"knowledge_base_id" text NOT NULL,
	"document_id" text NOT NULL,
	"image_index" integer NOT NULL,
	"page_number" integer,
	"mime_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"width" integer,
	"height" integer,
	"caption" text,
	"storage_provider_id" text NOT NULL,
	"object_key" text NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_mindmaps" (
	"document_id" text PRIMARY KEY NOT NULL,
	"knowledge_base_id" text NOT NULL,
	"status" text NOT NULL,
	"model" text NOT NULL,
	"chunk_count" integer DEFAULT 0 NOT NULL,
	"root_title" text DEFAULT '' NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"tree_json" text NOT NULL,
	"error_message" text,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "knowledge_base_mindmaps" (
	"knowledge_base_id" text PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"model" text NOT NULL,
	"document_count" integer DEFAULT 0 NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"tree_json" text NOT NULL,
	"error_message" text,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "folder_path" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "tags_json" text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE "document_images" ADD CONSTRAINT "document_images_knowledge_base_id_knowledge_bases_id_fk" FOREIGN KEY ("knowledge_base_id") REFERENCES "public"."knowledge_bases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_images" ADD CONSTRAINT "document_images_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_mindmaps" ADD CONSTRAINT "document_mindmaps_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_mindmaps" ADD CONSTRAINT "document_mindmaps_knowledge_base_id_knowledge_bases_id_fk" FOREIGN KEY ("knowledge_base_id") REFERENCES "public"."knowledge_bases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_base_mindmaps" ADD CONSTRAINT "knowledge_base_mindmaps_knowledge_base_id_knowledge_bases_id_fk" FOREIGN KEY ("knowledge_base_id") REFERENCES "public"."knowledge_bases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_document_images_kb" ON "document_images" USING btree ("knowledge_base_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_document_images_doc" ON "document_images" USING btree ("document_id","image_index");--> statement-breakpoint
CREATE INDEX "idx_document_mindmaps_kb" ON "document_mindmaps" USING btree ("knowledge_base_id","updated_at" DESC NULLS LAST);