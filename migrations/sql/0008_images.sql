CREATE SCHEMA "images";
--> statement-breakpoint
CREATE TABLE "images"."calls" (
	"job_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"game_id" text NOT NULL,
	"root_job_id" uuid NOT NULL,
	"state" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"sent_by_attempt" integer,
	"sender_boot_id" uuid,
	"usage" jsonb,
	"cost" jsonb,
	"sha256" text,
	"image_key" text,
	"response_key" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "calls_pkey" PRIMARY KEY("job_id","seq"),
	CONSTRAINT "calls_state" CHECK ("images"."calls"."state" IN ('OPENED', 'SENDING', 'RECEIVED', 'RECORDED', 'REJECTED', 'UNKNOWN')),
	CONSTRAINT "calls_seq" CHECK ("images"."calls"."seq" >= 0),
	CONSTRAINT "calls_sent_by_attempt" CHECK ("images"."calls"."sent_by_attempt" >= 1),
	CONSTRAINT "calls_sender" CHECK ("images"."calls"."state" = 'OPENED' OR ("images"."calls"."sent_by_attempt" IS NOT NULL AND "images"."calls"."sender_boot_id" IS NOT NULL)),
	CONSTRAINT "calls_received" CHECK ("images"."calls"."state" NOT IN ('RECEIVED', 'RECORDED') OR ("images"."calls"."sha256" IS NOT NULL AND "images"."calls"."cost" IS NOT NULL)),
	CONSTRAINT "calls_sha256" CHECK ("images"."calls"."sha256" IS NULL OR "images"."calls"."sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "images"."evidence" (
	"id" uuid PRIMARY KEY NOT NULL,
	"game_id" text NOT NULL,
	"job_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"root_job_id" uuid NOT NULL,
	"media_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"sha256" text NOT NULL,
	"object_key" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "evidence_call" UNIQUE("job_id","seq"),
	CONSTRAINT "evidence_size" CHECK ("images"."evidence"."size_bytes" >= 0),
	CONSTRAINT "evidence_sha256" CHECK ("images"."evidence"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "evidence_expiry" CHECK ("images"."evidence"."expires_at" > "images"."evidence"."created_at")
);
--> statement-breakpoint
CREATE TABLE "images"."settings" (
	"game_id" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"default_model" text NOT NULL,
	"revision" bigint NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "settings_provider" CHECK ("images"."settings"."provider" IN ('OPENAI', 'FAKE')),
	CONSTRAINT "settings_revision" CHECK ("images"."settings"."revision" >= 1)
);
--> statement-breakpoint
ALTER TABLE "images"."evidence" ADD CONSTRAINT "evidence_call_fk" FOREIGN KEY ("job_id","seq") REFERENCES "images"."calls"("job_id","seq") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "calls_root_inflight_idx" ON "images"."calls" USING btree ("root_job_id") WHERE "images"."calls"."state" IN ('SENDING', 'UNKNOWN');--> statement-breakpoint
CREATE INDEX "calls_expires_idx" ON "images"."calls" USING btree ("expires_at") WHERE "images"."calls"."state" <> 'RECORDED';--> statement-breakpoint
CREATE INDEX "evidence_game_created_idx" ON "images"."evidence" USING btree ("game_id","created_at");--> statement-breakpoint
CREATE INDEX "evidence_root_idx" ON "images"."evidence" USING btree ("root_job_id");--> statement-breakpoint
CREATE INDEX "evidence_expires_idx" ON "images"."evidence" USING btree ("expires_at");