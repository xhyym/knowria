CREATE TABLE "api_keys" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"key_prefix" text NOT NULL,
	"key_hash" text NOT NULL,
	"scope" text DEFAULT 'read' NOT NULL,
	"allowed_knowledge_base_ids_json" text DEFAULT '[]' NOT NULL,
	"created_by" text NOT NULL,
	"created_at" text NOT NULL,
	"expires_at" text,
	"revoked_at" text,
	"last_used_at" text
);
--> statement-breakpoint
CREATE TABLE "icon_assets" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"category" text DEFAULT 'custom' NOT NULL,
	"slot_key" text,
	"svg_content" text NOT NULL,
	"prompt" text,
	"model_used" text,
	"source" text DEFAULT 'upload' NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mcp_servers" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"category" text DEFAULT 'custom' NOT NULL,
	"transport" text NOT NULL,
	"auth_type" text DEFAULT 'none' NOT NULL,
	"oauth_status" text DEFAULT 'unauthenticated' NOT NULL,
	"oauth_expires_at" text,
	"oauth_scope" text,
	"oauth_client_id" text,
	"enabled" integer DEFAULT 1 NOT NULL,
	"endpoint_url" text,
	"command" text,
	"args_json" text DEFAULT '[]' NOT NULL,
	"header_names_json" text DEFAULT '[]' NOT NULL,
	"env_keys_json" text DEFAULT '[]' NOT NULL,
	"bound_knowledge_base_ids_json" text DEFAULT '[]' NOT NULL,
	"enabled_tools_json" text DEFAULT '[]' NOT NULL,
	"require_confirmation" integer DEFAULT 1 NOT NULL,
	"discovered_tools_json" text DEFAULT '[]' NOT NULL,
	"last_connected_at" text,
	"last_error" text,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icon_assets" ADD CONSTRAINT "icon_assets_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_servers" ADD CONSTRAINT "mcp_servers_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_api_keys_workspace" ON "api_keys" USING btree ("workspace_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_api_keys_hash" ON "api_keys" USING btree ("key_hash");--> statement-breakpoint
CREATE INDEX "idx_icon_assets_workspace" ON "icon_assets" USING btree ("workspace_id","updated_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_mcp_servers_workspace" ON "mcp_servers" USING btree ("workspace_id","updated_at" DESC NULLS LAST);