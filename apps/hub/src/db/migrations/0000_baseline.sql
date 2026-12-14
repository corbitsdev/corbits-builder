CREATE TABLE "account" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"id_token" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "artifact" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"tenant_id" text NOT NULL,
	"principal_id" text,
	"owner_principal_id" text,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"content" text NOT NULL,
	"source" jsonb,
	"version" integer DEFAULT 1 NOT NULL,
	"metadata" jsonb,
	"content_sha256" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "artifact_version_gte_1" CHECK ("artifact"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "artifact_approval" (
	"artifact_id" text NOT NULL,
	"version" integer NOT NULL,
	"tenant_id" text NOT NULL,
	"project_id" text NOT NULL,
	"approved_by_user_id" text NOT NULL,
	"kind" text NOT NULL,
	"sha256" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "artifact_approval_artifact_id_version_pk" PRIMARY KEY("artifact_id","version")
);
--> statement-breakpoint
CREATE TABLE "artifact_version" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"artifact_id" text NOT NULL,
	"version" integer NOT NULL,
	"title" text NOT NULL,
	"content" text NOT NULL,
	"author_id" text NOT NULL,
	"metadata" jsonb,
	"source" jsonb,
	"content_sha256" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "artifact_version_artifact_id_version" UNIQUE("artifact_id","version"),
	CONSTRAINT "artifact_version_version_gte_1" CHECK ("artifact_version"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "check_run" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"project_id" text NOT NULL,
	"plugin" text NOT NULL,
	"action" text NOT NULL,
	"input" jsonb NOT NULL,
	"versions" jsonb NOT NULL,
	"result" text NOT NULL,
	"summary" text NOT NULL,
	"evidence" jsonb NOT NULL,
	"triggered_by" text NOT NULL,
	"skipped_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "check_run_result_check" CHECK ("check_run"."result" in ('pass', 'fail', 'skipped'))
);
--> statement-breakpoint
CREATE TABLE "credential" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"owner_user_id" text,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"sealed_material" text NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credential_tenant_name" UNIQUE("tenant_id","name"),
	CONSTRAINT "credential_kind_check" CHECK ("credential"."kind" in ('api-key', 'http', 'http-header', 'ssh', 'oauth')),
	CONSTRAINT "credential_status_check" CHECK ("credential"."status" in ('active', 'revoked', 'expired'))
);
--> statement-breakpoint
CREATE TABLE "credential_use" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"project_id" text NOT NULL,
	"handle" text NOT NULL,
	"call_id" text NOT NULL,
	"credential_id" text NOT NULL,
	"used_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credential_use_call_handle" UNIQUE("run_id","call_id","handle")
);
--> statement-breakpoint
CREATE TABLE "custom_model_provider" (
	"id" text PRIMARY KEY NOT NULL,
	"model_provider_id" text NOT NULL,
	"name" text NOT NULL,
	"models" jsonb NOT NULL,
	"keyless" boolean NOT NULL,
	CONSTRAINT "custom_model_provider_model_provider_id_unique" UNIQUE("model_provider_id")
);
--> statement-breakpoint
CREATE TABLE "device_code" (
	"id" text PRIMARY KEY NOT NULL,
	"device_code" text NOT NULL,
	"user_code" text NOT NULL,
	"user_id" text,
	"expires_at" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"last_polled_at" timestamp with time zone,
	"polling_interval" integer,
	"client_id" text,
	"scope" text,
	CONSTRAINT "device_code_device_code_unique" UNIQUE("device_code"),
	CONSTRAINT "device_code_user_code_unique" UNIQUE("user_code")
);
--> statement-breakpoint
CREATE TABLE "device_session" (
	"session_id" text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gate_answer" (
	"run_id" text NOT NULL,
	"gate_id" text NOT NULL,
	"claimed_by_user_id" text NOT NULL,
	"answer" jsonb,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gate_answer_run_id_gate_id_pk" PRIMARY KEY("run_id","gate_id")
);
--> statement-breakpoint
CREATE TABLE "invitation" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"email" text NOT NULL,
	"role_id" text NOT NULL,
	"role_sha256" text NOT NULL,
	"invited_by_user_id" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"payload_sha256" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"accepted_at" timestamp with time zone,
	"accepted_membership_id" text,
	"revoked_at" timestamp with time zone,
	"revoked_by_user_id" text,
	CONSTRAINT "invitation_idempotency" UNIQUE("tenant_id","invited_by_user_id","idempotency_key"),
	CONSTRAINT "invitation_terminal_check" CHECK (NOT ("invitation"."accepted_at" IS NOT NULL AND "invitation"."revoked_at" IS NOT NULL)),
	CONSTRAINT "invitation_revocation_check" CHECK (("invitation"."revoked_at" IS NULL) = ("invitation"."revoked_by_user_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "membership" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"user_id" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "membership_tenant_user" UNIQUE("tenant_id","user_id"),
	CONSTRAINT "membership_status_check" CHECK ("membership"."status" in ('active', 'suspended'))
);
--> statement-breakpoint
CREATE TABLE "membership_role" (
	"membership_id" text NOT NULL,
	"role_id" text NOT NULL,
	CONSTRAINT "membership_role_membership_id_role_id_pk" PRIMARY KEY("membership_id","role_id")
);
--> statement-breakpoint
CREATE TABLE "model_provider" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"base_url" text NOT NULL,
	"credential_id" text,
	"disabled" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "model_provider_tenant_name" UNIQUE("tenant_id","name")
);
--> statement-breakpoint
CREATE TABLE "mutation_receipt" (
	"tenant_id" text NOT NULL,
	"actor_kind" text NOT NULL,
	"actor_id" text NOT NULL,
	"command" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"payload_sha256" text NOT NULL,
	"result" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mutation_receipt_pk" PRIMARY KEY("tenant_id","actor_kind","actor_id","command","idempotency_key"),
	CONSTRAINT "mutation_receipt_actor_kind_check" CHECK ("mutation_receipt"."actor_kind" in ('person', 'run', 'host'))
);
--> statement-breakpoint
CREATE TABLE "outbox" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"event_type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "project" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"title" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"version_of_project_id" text,
	"shipped_at" timestamp with time zone,
	"following" text[] DEFAULT '{}' NOT NULL,
	"values" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"plan" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_tenant_id_unique" UNIQUE("tenant_id"),
	CONSTRAINT "project_status_check" CHECK ("project"."status" in ('active', 'archived'))
);
--> statement-breakpoint
CREATE TABLE "project_coordinator" (
	"run_id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"ordinal" integer NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "project_coordinator_project_ordinal" UNIQUE("project_id","ordinal")
);
--> statement-breakpoint
CREATE TABLE "role" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text,
	"name" text NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "role_tenant_name" UNIQUE NULLS NOT DISTINCT("tenant_id","name")
);
--> statement-breakpoint
CREATE TABLE "role_grant" (
	"id" text PRIMARY KEY NOT NULL,
	"role_id" text NOT NULL,
	"resource" text NOT NULL,
	"action" text NOT NULL,
	"effect" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "role_grant_role_resource_action" UNIQUE("role_id","resource","action"),
	CONSTRAINT "role_grant_effect_check" CHECK ("role_grant"."effect" in ('allow', 'deny'))
);
--> statement-breakpoint
CREATE TABLE "run_action" (
	"run_id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"parent_run_id" text NOT NULL,
	"plugin" text NOT NULL,
	"action" text NOT NULL,
	"agent" text NOT NULL,
	"role" text NOT NULL,
	"slot" text NOT NULL,
	"plan_step" text,
	"concept" text,
	"record" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "server_key" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"project_id" text NOT NULL,
	"name" text NOT NULL,
	"issuer" text NOT NULL,
	"stage" text NOT NULL,
	"public_key" text NOT NULL,
	"sealed_private_key" text,
	"label" text NOT NULL,
	"bound_host" text,
	"bound_port" integer,
	"host_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"bound_at" timestamp with time zone,
	CONSTRAINT "server_key_tenant_name" UNIQUE("tenant_id","name"),
	CONSTRAINT "server_key_stage_check" CHECK ("server_key"."stage" in ('issued', 'bound')),
	CONSTRAINT "server_key_stage_fields_check" CHECK (("server_key"."stage" = 'issued' and "server_key"."sealed_private_key" is not null and "server_key"."bound_host" is null and "server_key"."bound_port" is null and "server_key"."host_key" is null and "server_key"."bound_at" is null) or ("server_key"."stage" = 'bound' and "server_key"."sealed_private_key" is null and "server_key"."bound_host" is not null and "server_key"."bound_port" is not null and "server_key"."host_key" is not null and "server_key"."bound_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"token" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"tenant_id" text NOT NULL,
	"scope_key" text NOT NULL,
	"project_id" text,
	"fields" jsonb NOT NULL,
	CONSTRAINT "settings_tenant_id_scope_key_pk" PRIMARY KEY("tenant_id","scope_key")
);
--> statement-breakpoint
CREATE TABLE "sign_in_client" (
	"redirect_uri" text NOT NULL,
	"name" text NOT NULL,
	"client_id" text NOT NULL,
	"registered_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sign_in_client_redirect_uri_name_pk" PRIMARY KEY("redirect_uri","name")
);
--> statement-breakpoint
CREATE TABLE "tenant" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"parent_id" text,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenant_slug_unique" UNIQUE("slug"),
	CONSTRAINT "tenant_kind_check" CHECK ("tenant"."kind" in ('install', 'workspace', 'project')),
	CONSTRAINT "tenant_root_check" CHECK (("tenant"."kind" = 'install') = ("tenant"."parent_id" is null)),
	CONSTRAINT "tenant_slug_dns_label_check" CHECK ("tenant"."slug" ~ '^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$' and length("tenant"."slug") <= 63)
);
--> statement-breakpoint
CREATE TABLE "tool_grant" (
	"run_id" text NOT NULL,
	"tool" text NOT NULL,
	"granted_by_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_grant_run_id_tool_pk" PRIMARY KEY("run_id","tool")
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artifact_approval" ADD CONSTRAINT "artifact_approval_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artifact_approval" ADD CONSTRAINT "artifact_approval_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artifact_approval" ADD CONSTRAINT "artifact_approval_approved_by_user_id_user_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artifact_version" ADD CONSTRAINT "artifact_version_artifact_id_artifact_id_fk" FOREIGN KEY ("artifact_id") REFERENCES "public"."artifact"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "check_run" ADD CONSTRAINT "check_run_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "check_run" ADD CONSTRAINT "check_run_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "check_run" ADD CONSTRAINT "check_run_skipped_by_user_id_user_id_fk" FOREIGN KEY ("skipped_by_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credential_use" ADD CONSTRAINT "credential_use_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custom_model_provider" ADD CONSTRAINT "custom_model_provider_model_provider_id_model_provider_id_fk" FOREIGN KEY ("model_provider_id") REFERENCES "public"."model_provider"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_session" ADD CONSTRAINT "device_session_session_id_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gate_answer" ADD CONSTRAINT "gate_answer_claimed_by_user_id_user_id_fk" FOREIGN KEY ("claimed_by_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_role_id_role_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."role"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_invited_by_user_id_user_id_fk" FOREIGN KEY ("invited_by_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_accepted_membership_id_membership_id_fk" FOREIGN KEY ("accepted_membership_id") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_revoked_by_user_id_user_id_fk" FOREIGN KEY ("revoked_by_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership" ADD CONSTRAINT "membership_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership" ADD CONSTRAINT "membership_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_role" ADD CONSTRAINT "membership_role_membership_id_membership_id_fk" FOREIGN KEY ("membership_id") REFERENCES "public"."membership"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_role" ADD CONSTRAINT "membership_role_role_id_role_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."role"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_provider" ADD CONSTRAINT "model_provider_credential_id_credential_id_fk" FOREIGN KEY ("credential_id") REFERENCES "public"."credential"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mutation_receipt" ADD CONSTRAINT "mutation_receipt_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbox" ADD CONSTRAINT "outbox_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_version_of_project_id_project_id_fk" FOREIGN KEY ("version_of_project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_coordinator" ADD CONSTRAINT "project_coordinator_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role" ADD CONSTRAINT "role_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_grant" ADD CONSTRAINT "role_grant_role_id_role_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."role"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_action" ADD CONSTRAINT "run_action_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant" ADD CONSTRAINT "tenant_parent_id_tenant_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_grant" ADD CONSTRAINT "tool_grant_granted_by_user_id_user_id_fk" FOREIGN KEY ("granted_by_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_user_idx" ON "account" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "artifact_tenant_updated_id_idx" ON "artifact" USING btree ("tenant_id","updated_at","id");--> statement-breakpoint
CREATE INDEX "artifact_tenant_kind_title_idx" ON "artifact" USING btree ("tenant_id","kind","title");--> statement-breakpoint
CREATE INDEX "artifact_approval_tenant_idx" ON "artifact_approval" USING btree ("tenant_id","artifact_id");--> statement-breakpoint
CREATE INDEX "check_run_project_idx" ON "check_run" USING btree ("project_id","plugin","action","created_at");--> statement-breakpoint
CREATE INDEX "credential_use_project_idx" ON "credential_use" USING btree ("project_id","used_at");--> statement-breakpoint
CREATE INDEX "invitation_recipient_idx" ON "invitation" USING btree ("email","created_at");--> statement-breakpoint
CREATE INDEX "membership_user_idx" ON "membership" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "membership_role_role_idx" ON "membership_role" USING btree ("role_id");--> statement-breakpoint
CREATE INDEX "outbox_project_time_id_idx" ON "outbox" USING btree ("project_id","occurred_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_coordinator_open_idx" ON "project_coordinator" USING btree ("project_id") WHERE "project_coordinator"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "run_action_project_slot_idx" ON "run_action" USING btree ("project_id","slot");--> statement-breakpoint
CREATE INDEX "run_action_parent_idx" ON "run_action" USING btree ("parent_run_id");--> statement-breakpoint
CREATE INDEX "session_user_idx" ON "session" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "tenant_parent_idx" ON "tenant" USING btree ("parent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tenant_one_install_idx" ON "tenant" USING btree ("kind") WHERE "tenant"."kind" = 'install';--> statement-breakpoint
CREATE INDEX "verification_identifier_idx" ON "verification" USING btree ("identifier");