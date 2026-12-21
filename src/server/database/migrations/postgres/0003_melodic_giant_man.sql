ALTER TABLE "documents" ADD COLUMN "summary" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "keywords_json" text DEFAULT '[]' NOT NULL;