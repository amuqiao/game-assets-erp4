CREATE SCHEMA "schedules";
--> statement-breakpoint
CREATE TABLE "schedules"."runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"schedule_id" uuid NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"outcome" text NOT NULL,
	"manual" boolean NOT NULL,
	"job_id" uuid,
	"detail" text,
	"created_at" timestamp with time zone NOT NULL,
	"settled_at" timestamp with time zone,
	"job_state" text,
	CONSTRAINT "runs_outcome" CHECK ("schedules"."runs"."outcome" IN ('SUBMITTED', 'SKIPPED_RUNNING', 'CONDITION_FALSE', 'REJECTED', 'MISSED', 'PAUSED', 'EXPIRED')),
	CONSTRAINT "runs_settled" CHECK ("schedules"."runs"."settled_at" IS NULL OR "schedules"."runs"."job_id" IS NOT NULL),
	CONSTRAINT "runs_job_state" CHECK (("schedules"."runs"."job_state" IS NULL) = ("schedules"."runs"."settled_at" IS NULL)),
	CONSTRAINT "runs_job_state_terminal" CHECK ("schedules"."runs"."job_state" IS NULL OR "schedules"."runs"."job_state" IN ('SUCCEEDED', 'FAILED', 'CANCELED'))
);
--> statement-breakpoint
CREATE TABLE "schedules"."schedules" (
	"id" uuid PRIMARY KEY NOT NULL,
	"game_id" text,
	"origin" text NOT NULL,
	"owner" text,
	"key" text,
	"name" text NOT NULL,
	"rule_kind" text NOT NULL,
	"run_at" timestamp with time zone,
	"cron" text,
	"timezone" text,
	"job_type" text NOT NULL,
	"job_params" jsonb NOT NULL,
	"condition" jsonb,
	"state" text NOT NULL,
	"pause_reason" text,
	"pause_detail" text,
	"next_run_at" timestamp with time zone,
	"counted_from" timestamp with time zone NOT NULL,
	"last_round_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"last_job_id" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "schedules_origin" CHECK ("schedules"."schedules"."origin" IN ('USER', 'SYSTEM')),
	CONSTRAINT "schedules_system_identity" CHECK (("schedules"."schedules"."origin" = 'SYSTEM') = ("schedules"."schedules"."owner" IS NOT NULL AND "schedules"."schedules"."key" IS NOT NULL)),
	CONSTRAINT "schedules_platform_system" CHECK ("schedules"."schedules"."game_id" IS NOT NULL OR "schedules"."schedules"."origin" = 'SYSTEM'),
	CONSTRAINT "schedules_rule_kind" CHECK ("schedules"."schedules"."rule_kind" IN ('ONCE', 'RECURRING')),
	CONSTRAINT "schedules_rule" CHECK (("schedules"."schedules"."rule_kind" = 'ONCE' AND "schedules"."schedules"."run_at" IS NOT NULL AND "schedules"."schedules"."cron" IS NULL AND "schedules"."schedules"."timezone" IS NULL) OR ("schedules"."schedules"."rule_kind" = 'RECURRING' AND "schedules"."schedules"."run_at" IS NULL AND "schedules"."schedules"."cron" IS NOT NULL AND "schedules"."schedules"."timezone" IS NOT NULL)),
	CONSTRAINT "schedules_job_params" CHECK (jsonb_typeof("schedules"."schedules"."job_params") = 'object'),
	CONSTRAINT "schedules_condition" CHECK ("schedules"."schedules"."condition" IS NULL OR jsonb_typeof("schedules"."schedules"."condition") = 'object'),
	CONSTRAINT "schedules_state" CHECK ("schedules"."schedules"."state" IN ('ACTIVE', 'PAUSED', 'EXPIRED', 'DONE')),
	CONSTRAINT "schedules_pause_reason" CHECK ("schedules"."schedules"."pause_reason" IS NULL OR "schedules"."schedules"."pause_reason" IN ('MANUAL', 'CONSECUTIVE_FAILURES', 'CONDITION_ERROR', 'DEFINITION_INVALID')),
	CONSTRAINT "schedules_paused" CHECK (("schedules"."schedules"."state" = 'PAUSED') = ("schedules"."schedules"."pause_reason" IS NOT NULL)),
	CONSTRAINT "schedules_pause_detail" CHECK ("schedules"."schedules"."pause_detail" IS NULL OR "schedules"."schedules"."pause_reason" IS NOT NULL),
	CONSTRAINT "schedules_next_run" CHECK (("schedules"."schedules"."state" = 'ACTIVE') = ("schedules"."schedules"."next_run_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "schedules"."runs" ADD CONSTRAINT "runs_schedule" FOREIGN KEY ("schedule_id") REFERENCES "schedules"."schedules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "runs_schedule_due" ON "schedules"."runs" USING btree ("schedule_id","due_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "runs_unsettled" ON "schedules"."runs" USING btree ("schedule_id") WHERE "schedules"."runs"."job_id" IS NOT NULL AND "schedules"."runs"."settled_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "schedules_system_key" ON "schedules"."schedules" USING btree (coalesce("game_id", ''),"owner","key") WHERE "schedules"."schedules"."origin" = 'SYSTEM';--> statement-breakpoint
CREATE INDEX "schedules_due" ON "schedules"."schedules" USING btree ("next_run_at") WHERE "schedules"."schedules"."state" = 'ACTIVE';--> statement-breakpoint
CREATE INDEX "schedules_game_created" ON "schedules"."schedules" USING btree ("game_id","created_at");