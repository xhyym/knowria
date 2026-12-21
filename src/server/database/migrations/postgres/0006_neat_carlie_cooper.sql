CREATE TABLE "knowledge_base_permissions" (
	"knowledge_base_id" text NOT NULL,
	"user_id" text NOT NULL,
	"permission" text NOT NULL,
	"updated_at" text NOT NULL,
	CONSTRAINT "knowledge_base_permissions_pk" PRIMARY KEY("knowledge_base_id","user_id"),
	CONSTRAINT "knowledge_base_permissions_permission_check" CHECK ("knowledge_base_permissions"."permission" IN ('viewer', 'editor', 'blocked'))
);
--> statement-breakpoint
CREATE TABLE "knowledge_base_share_links" (
	"id" text PRIMARY KEY NOT NULL,
	"knowledge_base_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" text NOT NULL,
	"expires_at" text,
	"revoked_at" text,
	"last_used_at" text
);
--> statement-breakpoint
ALTER TABLE "knowledge_base_permissions" ADD CONSTRAINT "knowledge_base_permissions_knowledge_base_id_knowledge_bases_id_fk" FOREIGN KEY ("knowledge_base_id") REFERENCES "public"."knowledge_bases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_base_permissions" ADD CONSTRAINT "knowledge_base_permissions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_base_share_links" ADD CONSTRAINT "knowledge_base_share_links_knowledge_base_id_knowledge_bases_id_fk" FOREIGN KEY ("knowledge_base_id") REFERENCES "public"."knowledge_bases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_base_share_links" ADD CONSTRAINT "knowledge_base_share_links_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_knowledge_base_permissions_user" ON "knowledge_base_permissions" USING btree ("user_id","knowledge_base_id");--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_base_share_links_token_hash_unique" ON "knowledge_base_share_links" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "idx_knowledge_base_share_links_kb" ON "knowledge_base_share_links" USING btree ("knowledge_base_id","created_at" DESC NULLS LAST);