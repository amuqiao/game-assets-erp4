CREATE SCHEMA "audit";
--> statement-breakpoint
CREATE SCHEMA "jobs";
--> statement-breakpoint
CREATE SCHEMA "games";
--> statement-breakpoint
CREATE TABLE "audit"."records" (
	"id" uuid PRIMARY KEY NOT NULL,
	"game_id" text,
	"request_id" text NOT NULL,
	"source" text NOT NULL,
	"job_id" uuid,
	"object_kind" text NOT NULL,
	"object_id" text NOT NULL,
	"object_name" text NOT NULL,
	"action" text NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "jobs"."attempts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"job_id" uuid NOT NULL,
	"attempt" integer NOT NULL,
	"state" text NOT NULL,
	"parent_attempt" integer,
	"deadline" timestamp with time zone,
	"auto_retries" integer DEFAULT 0 NOT NULL,
	"cost" jsonb,
	"failure" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "attempts_job_attempt" UNIQUE("job_id","attempt"),
	CONSTRAINT "attempts_state" CHECK ("jobs"."attempts"."state" IN ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELED'))
);
--> statement-breakpoint
CREATE TABLE "jobs"."job_files" (
	"job_id" uuid NOT NULL,
	"name" text NOT NULL,
	"media_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"storage_key" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "job_files_job_id_name_pk" PRIMARY KEY("job_id","name")
);
--> statement-breakpoint
CREATE TABLE "jobs"."job_inputs" (
	"job_id" uuid NOT NULL,
	"role" text NOT NULL,
	"ref_kind" text NOT NULL,
	"ref_id" text NOT NULL,
	CONSTRAINT "job_inputs_job_id_role_ref_kind_ref_id_pk" PRIMARY KEY("job_id","role","ref_kind","ref_id")
);
--> statement-breakpoint
CREATE TABLE "jobs"."job_outputs" (
	"job_id" uuid NOT NULL,
	"ref_kind" text NOT NULL,
	"ref_id" text NOT NULL,
	CONSTRAINT "job_outputs_job_id_ref_kind_ref_id_pk" PRIMARY KEY("job_id","ref_kind","ref_id")
);
--> statement-breakpoint
CREATE TABLE "jobs"."jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"game_id" text,
	"type" text NOT NULL,
	"state" text NOT NULL,
	"parent_job_id" uuid,
	"root_job_id" uuid NOT NULL,
	"call_key" text,
	"required" boolean DEFAULT true NOT NULL,
	"idempotency_key" text,
	"params" jsonb NOT NULL,
	"params_hash" text NOT NULL,
	"basis" jsonb NOT NULL,
	"target_kind" text,
	"target_id" text,
	"target_action" text,
	"priority" integer DEFAULT 5 NOT NULL,
	"handled" boolean DEFAULT false NOT NULL,
	"source" text NOT NULL,
	"source_ref_kind" text,
	"source_ref_id" text,
	"request_id" text NOT NULL,
	"current_attempt" integer NOT NULL,
	"result" jsonb,
	"failure" jsonb,
	"progress" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "jobs_parent_call_key" UNIQUE("parent_job_id","call_key"),
	CONSTRAINT "jobs_child_has_call_key" CHECK (("jobs"."jobs"."parent_job_id" IS NULL) = ("jobs"."jobs"."call_key" IS NULL)),
	CONSTRAINT "jobs_state" CHECK ("jobs"."jobs"."state" IN ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELED'))
);
--> statement-breakpoint
CREATE TABLE "jobs"."workers" (
	"executor_id" text PRIMARY KEY NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"heartbeat_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "games"."products" (
	"game_id" text NOT NULL,
	"product_id" text NOT NULL,
	"declaration" jsonb NOT NULL,
	"position" integer NOT NULL,
	"registered_at" timestamp with time zone NOT NULL,
	"deactivated_at" timestamp with time zone,
	CONSTRAINT "products_game_id_product_id_pk" PRIMARY KEY("game_id","product_id")
);
--> statement-breakpoint
ALTER TABLE "jobs"."attempts" ADD CONSTRAINT "attempts_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "jobs"."jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs"."job_files" ADD CONSTRAINT "job_files_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "jobs"."jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs"."job_inputs" ADD CONSTRAINT "job_inputs_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "jobs"."jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs"."job_outputs" ADD CONSTRAINT "job_outputs_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "jobs"."jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "records_game_created_idx" ON "audit"."records" USING btree ("game_id","created_at");--> statement-breakpoint
CREATE INDEX "records_object_idx" ON "audit"."records" USING btree ("object_kind","object_id");--> statement-breakpoint
CREATE INDEX "records_request_idx" ON "audit"."records" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX "attempts_state_idx" ON "jobs"."attempts" USING btree ("state");--> statement-breakpoint
CREATE INDEX "job_inputs_ref_idx" ON "jobs"."job_inputs" USING btree ("ref_kind","ref_id");--> statement-breakpoint
CREATE INDEX "job_outputs_ref_idx" ON "jobs"."job_outputs" USING btree ("ref_kind","ref_id");--> statement-breakpoint
CREATE UNIQUE INDEX "jobs_idempotency_key" ON "jobs"."jobs" USING btree (coalesce("game_id", ''),"idempotency_key") WHERE "jobs"."jobs"."idempotency_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "jobs_root_idx" ON "jobs"."jobs" USING btree ("root_job_id");--> statement-breakpoint
CREATE INDEX "jobs_game_created_idx" ON "jobs"."jobs" USING btree ("game_id","created_at");--> statement-breakpoint
CREATE INDEX "jobs_state_idx" ON "jobs"."jobs" USING btree ("state");