CREATE TABLE "app_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value_json" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "background_tasks" (
	"id" text PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"status" text NOT NULL,
	"payload_json" text NOT NULL,
	"progress" integer DEFAULT 0 NOT NULL,
	"message" text,
	"error_message" text,
	"result_id" text,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chunk_embeddings" (
	"chunk_id" text PRIMARY KEY NOT NULL,
	"document_id" text NOT NULL,
	"knowledge_base_id" text NOT NULL,
	"embedding_key" text NOT NULL,
	"dimensions" integer NOT NULL,
	"vector_blob" "bytea" NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chunks_fts" (
	"chunk_id" text PRIMARY KEY NOT NULL,
	"knowledge_base_id" text NOT NULL,
	"content" text NOT NULL,
	"search_vector" "tsvector" NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_chunks" (
	"id" text PRIMARY KEY NOT NULL,
	"document_id" text NOT NULL,
	"knowledge_base_id" text NOT NULL,
	"chunk_index" integer NOT NULL,
	"content" text NOT NULL,
	"token_estimate" integer NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"knowledge_base_id" text NOT NULL,
	"title" text NOT NULL,
	"source_type" text NOT NULL,
	"mime_type" text NOT NULL,
	"raw_content" text NOT NULL,
	"parsed_content" text DEFAULT '' NOT NULL,
	"size_bytes" integer NOT NULL,
	"chunk_count" integer DEFAULT 0 NOT NULL,
	"status" text NOT NULL,
	"error_message" text,
	"embedding_model" text,
	"embedding_dimensions" integer,
	"parser_version" text,
	"chunker_version" text,
	"storage_object_id" text,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "harness_run_events" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"sequence" integer NOT NULL,
	"event_json" text NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "harness_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"thread_id" text NOT NULL,
	"status" text NOT NULL,
	"current_step" text NOT NULL,
	"query" text NOT NULL,
	"knowledge_base_id" text,
	"chat_provider_id" text,
	"model" text,
	"error_message" text,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL,
	"completed_at" text,
	"workspace_id" text DEFAULT 'default' NOT NULL,
	"created_by" text DEFAULT 'local-user' NOT NULL,
	"retry_context_json" text DEFAULT '{}' NOT NULL,
	"checkpoint_json" text
);
--> statement-breakpoint
CREATE TABLE "harness_tool_approvals" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"created_by" text NOT NULL,
	"tool_call_id" text NOT NULL,
	"tool_name" text NOT NULL,
	"summary" text NOT NULL,
	"status" text NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL,
	CONSTRAINT "harness_tool_approvals_status_check" CHECK ("harness_tool_approvals"."status" IN ('pending', 'approved', 'denied', 'consumed', 'interrupted'))
);
--> statement-breakpoint
CREATE TABLE "knowledge_bases" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"created_by" text NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"rag_config_json" text NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" text PRIMARY KEY NOT NULL,
	"thread_id" text NOT NULL,
	"role" text NOT NULL,
	"content" text NOT NULL,
	"reasoning" text,
	"citations_json" text,
	"citation_validation_json" text,
	"knowledge_base_id" text,
	"knowledge_base_name" text,
	"model" text,
	"attachments_json" text,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notes" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"created_by" text NOT NULL,
	"title" text NOT NULL,
	"content" text NOT NULL,
	"source_thread_id" text,
	"linked_knowledge_base_id" text,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "source_migration_events" (
	"id" text PRIMARY KEY NOT NULL,
	"task_id" text NOT NULL,
	"document_id" text NOT NULL,
	"outcome" text NOT NULL,
	"details" text,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "storage_cleanup_tasks" (
	"id" text PRIMARY KEY NOT NULL,
	"provider_id" text NOT NULL,
	"object_key" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" text NOT NULL,
	"last_error" text,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "storage_objects" (
	"id" text PRIMARY KEY NOT NULL,
	"document_id" text NOT NULL,
	"knowledge_base_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"object_key" text NOT NULL,
	"size_bytes" integer DEFAULT 0 NOT NULL,
	"content_type" text NOT NULL,
	"checksum" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"last_error" text,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL,
	CONSTRAINT "storage_objects_document_id_unique" UNIQUE("document_id")
);
--> statement-breakpoint
CREATE TABLE "storage_providers" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"config_json" text NOT NULL,
	"enabled" integer DEFAULT 1 NOT NULL,
	"is_default" integer DEFAULT 0 NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sync_changes" (
	"sequence" serial PRIMARY KEY NOT NULL,
	"change_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"operation" text NOT NULL,
	"base_revision" integer NOT NULL,
	"revision" integer NOT NULL,
	"device_id" text NOT NULL,
	"updated_at" text NOT NULL,
	"data_json" text,
	CONSTRAINT "sync_changes_change_id_unique" UNIQUE("change_id"),
	CONSTRAINT "sync_changes_operation_check" CHECK ("sync_changes"."operation" IN ('upsert', 'delete'))
);
--> statement-breakpoint
CREATE TABLE "sync_conflicts" (
	"conflict_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"local_change_json" text NOT NULL,
	"remote_change_json" text NOT NULL,
	"detected_at" text NOT NULL,
	"resolved_at" text,
	"resolution" text,
	CONSTRAINT "sync_conflicts_resolution_check" CHECK ("sync_conflicts"."resolution" IS NULL OR "sync_conflicts"."resolution" IN ('local', 'remote', 'merged', 'manual'))
);
--> statement-breakpoint
CREATE TABLE "sync_device_cursors" (
	"device_id" text NOT NULL,
	"user_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"delivered_position" integer DEFAULT 0 NOT NULL,
	"acknowledged_at" text DEFAULT '' NOT NULL,
	CONSTRAINT "sync_device_cursors_pk" PRIMARY KEY("device_id","user_id","workspace_id"),
	CONSTRAINT "sync_device_cursors_position_check" CHECK ("sync_device_cursors"."position" >= 0 AND "sync_device_cursors"."delivered_position" >= 0)
);
--> statement-breakpoint
CREATE TABLE "sync_devices" (
	"device_id" text NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"status" text NOT NULL,
	"created_at" text NOT NULL,
	"last_seen_at" text NOT NULL,
	"trusted_at" text,
	"revoked_at" text,
	CONSTRAINT "sync_devices_pk" PRIMARY KEY("device_id","user_id"),
	CONSTRAINT "sync_devices_status_check" CHECK ("sync_devices"."status" IN ('pending', 'trusted', 'revoked'))
);
--> statement-breakpoint
CREATE TABLE "sync_entity_versions" (
	"workspace_id" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"revision" integer NOT NULL,
	"device_id" text NOT NULL,
	"operation" text NOT NULL,
	"updated_at" text NOT NULL,
	"data_json" text,
	"change_id" text NOT NULL,
	CONSTRAINT "sync_entity_versions_pk" PRIMARY KEY("workspace_id","entity_type","entity_id"),
	CONSTRAINT "sync_entity_versions_operation_check" CHECK ("sync_entity_versions"."operation" IN ('upsert', 'delete'))
);
--> statement-breakpoint
CREATE TABLE "sync_remote_receipts" (
	"change_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT '' NOT NULL,
	"status" text NOT NULL,
	"local_change_id" text,
	"conflict_id" text,
	"received_at" text NOT NULL,
	CONSTRAINT "sync_remote_receipts_status_check" CHECK ("sync_remote_receipts"."status" IN ('applied', 'conflict'))
);
--> statement-breakpoint
CREATE TABLE "threads" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"created_by" text NOT NULL,
	"title" text NOT NULL,
	"knowledge_base_id" text,
	"model" text,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"display_name" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_invitations" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"role" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" text NOT NULL,
	"expires_at" text NOT NULL,
	"accepted_by" text,
	"accepted_at" text,
	"revoked_at" text,
	CONSTRAINT "workspace_invitations_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "workspace_invitations_role_check" CHECK ("workspace_invitations"."role" IN ('owner', 'admin', 'member', 'viewer'))
);
--> statement-breakpoint
CREATE TABLE "workspace_members" (
	"workspace_id" text NOT NULL,
	"user_id" text NOT NULL,
	"role" text NOT NULL,
	"joined_at" text NOT NULL,
	CONSTRAINT "workspace_members_pk" PRIMARY KEY("workspace_id","user_id"),
	CONSTRAINT "workspace_members_role_check" CHECK ("workspace_members"."role" IN ('owner', 'admin', 'member', 'viewer'))
);
--> statement-breakpoint
CREATE TABLE "workspaces" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL,
	CONSTRAINT "workspaces_kind_check" CHECK ("workspaces"."kind" IN ('personal', 'team'))
);
--> statement-breakpoint
ALTER TABLE "chunk_embeddings" ADD CONSTRAINT "chunk_embeddings_chunk_id_document_chunks_id_fk" FOREIGN KEY ("chunk_id") REFERENCES "public"."document_chunks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_chunks" ADD CONSTRAINT "document_chunks_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_chunks" ADD CONSTRAINT "document_chunks_knowledge_base_id_knowledge_bases_id_fk" FOREIGN KEY ("knowledge_base_id") REFERENCES "public"."knowledge_bases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_knowledge_base_id_knowledge_bases_id_fk" FOREIGN KEY ("knowledge_base_id") REFERENCES "public"."knowledge_bases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "harness_run_events" ADD CONSTRAINT "harness_run_events_run_id_harness_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."harness_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "harness_tool_approvals" ADD CONSTRAINT "harness_tool_approvals_run_id_harness_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."harness_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_thread_id_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "storage_cleanup_tasks" ADD CONSTRAINT "storage_cleanup_tasks_provider_id_storage_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."storage_providers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "storage_objects" ADD CONSTRAINT "storage_objects_provider_id_storage_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."storage_providers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_device_cursors" ADD CONSTRAINT "sync_device_cursors_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_device_cursors" ADD CONSTRAINT "sync_device_cursors_device_fk" FOREIGN KEY ("device_id","user_id") REFERENCES "public"."sync_devices"("device_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_devices" ADD CONSTRAINT "sync_devices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_invitations" ADD CONSTRAINT "workspace_invitations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_invitations" ADD CONSTRAINT "workspace_invitations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_invitations" ADD CONSTRAINT "workspace_invitations_accepted_by_users_id_fk" FOREIGN KEY ("accepted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_chunk_embeddings_lookup" ON "chunk_embeddings" USING btree ("knowledge_base_id","embedding_key");--> statement-breakpoint
CREATE INDEX "idx_chunks_fts_knowledge_base" ON "chunks_fts" USING btree ("knowledge_base_id");--> statement-breakpoint
CREATE INDEX "idx_chunks_fts_vector" ON "chunks_fts" USING gin ("search_vector");--> statement-breakpoint
CREATE INDEX "idx_chunks_kb" ON "document_chunks" USING btree ("knowledge_base_id");--> statement-breakpoint
CREATE INDEX "idx_documents_kb" ON "documents" USING btree ("knowledge_base_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "idx_harness_run_events_unique" ON "harness_run_events" USING btree ("run_id","sequence");--> statement-breakpoint
CREATE INDEX "idx_harness_run_events_run" ON "harness_run_events" USING btree ("run_id","sequence");--> statement-breakpoint
CREATE INDEX "idx_harness_runs_thread" ON "harness_runs" USING btree ("thread_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "idx_harness_tool_approvals_unique" ON "harness_tool_approvals" USING btree ("run_id","tool_call_id");--> statement-breakpoint
CREATE INDEX "idx_harness_tool_approvals_run" ON "harness_tool_approvals" USING btree ("run_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_knowledge_bases_workspace_created" ON "knowledge_bases" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_messages_thread" ON "messages" USING btree ("thread_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_source_migration_events_task" ON "source_migration_events" USING btree ("task_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_sync_changes_workspace_sequence" ON "sync_changes" USING btree ("workspace_id","sequence");--> statement-breakpoint
CREATE INDEX "idx_sync_conflicts_workspace" ON "sync_conflicts" USING btree ("workspace_id","detected_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_sync_devices_user_status" ON "sync_devices" USING btree ("user_id","status","last_seen_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_threads_updated" ON "threads" USING btree ("updated_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_threads_workspace_updated" ON "threads" USING btree ("workspace_id","updated_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_workspace_invitations_workspace" ON "workspace_invitations" USING btree ("workspace_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_workspace_members_user" ON "workspace_members" USING btree ("user_id","workspace_id");