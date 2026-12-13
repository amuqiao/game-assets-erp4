CREATE SCHEMA "audio";
--> statement-breakpoint
CREATE TABLE "audio"."calls" (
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
	"audio_key" text,
	"audio_media_type" text,
	"response_key" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "calls_pkey" PRIMARY KEY("job_id","seq"),
	CONSTRAINT "calls_state" CHECK ("audio"."calls"."state" IN ('OPENED', 'SENDING', 'RECEIVED', 'RECORDED', 'REJECTED', 'UNKNOWN')),
	CONSTRAINT "calls_seq" CHECK ("audio"."calls"."seq" >= 0),
	CONSTRAINT "calls_sent_by_attempt" CHECK ("audio"."calls"."sent_by_attempt" >= 1),
	CONSTRAINT "calls_sender" CHECK ("audio"."calls"."state" = 'OPENED' OR ("audio"."calls"."sent_by_attempt" IS NOT NULL AND "audio"."calls"."sender_boot_id" IS NOT NULL)),
	CONSTRAINT "calls_received" CHECK ("audio"."calls"."state" NOT IN ('RECEIVED', 'RECORDED') OR ("audio"."calls"."sha256" IS NOT NULL AND "audio"."calls"."cost" IS NOT NULL)),
	CONSTRAINT "calls_sha256" CHECK ("audio"."calls"."sha256" IS NULL OR "audio"."calls"."sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "audio"."evidence" (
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
	CONSTRAINT "evidence_size" CHECK ("audio"."evidence"."size_bytes" >= 0),
	CONSTRAINT "evidence_sha256" CHECK ("audio"."evidence"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "evidence_expiry" CHECK ("audio"."evidence"."expires_at" > "audio"."evidence"."created_at")
);
--> statement-breakpoint
CREATE TABLE "audio"."evidence_pins" (
	"evidence_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	CONSTRAINT "evidence_pins_pk" PRIMARY KEY("evidence_id","item_id")
);
--> statement-breakpoint
CREATE TABLE "audio"."settings" (
	"game_id" text PRIMARY KEY NOT NULL,
	"sfx_provider" text NOT NULL,
	"sfx_model" text NOT NULL,
	"music_provider" text NOT NULL,
	"music_model" text NOT NULL,
	"revision" bigint NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "settings_sfx_provider" CHECK ("audio"."settings"."sfx_provider" IN ('GEMINI', 'FAKE')),
	CONSTRAINT "settings_music_provider" CHECK ("audio"."settings"."music_provider" IN ('GEMINI', 'FAKE')),
	CONSTRAINT "settings_revision" CHECK ("audio"."settings"."revision" >= 1)
);
--> statement-breakpoint
ALTER TABLE "audio"."evidence" ADD CONSTRAINT "evidence_call_fk" FOREIGN KEY ("job_id","seq") REFERENCES "audio"."calls"("job_id","seq") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audio"."evidence_pins" ADD CONSTRAINT "evidence_pins_evidence_fk" FOREIGN KEY ("evidence_id") REFERENCES "audio"."evidence"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "calls_root_inflight_idx" ON "audio"."calls" USING btree ("root_job_id") WHERE "audio"."calls"."state" IN ('SENDING', 'UNKNOWN');--> statement-breakpoint
CREATE INDEX "calls_expires_idx" ON "audio"."calls" USING btree ("expires_at") WHERE "audio"."calls"."state" <> 'RECORDED';--> statement-breakpoint
CREATE INDEX "evidence_game_created_idx" ON "audio"."evidence" USING btree ("game_id","created_at");--> statement-breakpoint
CREATE INDEX "evidence_root_idx" ON "audio"."evidence" USING btree ("root_job_id");--> statement-breakpoint
CREATE INDEX "evidence_expires_idx" ON "audio"."evidence" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "evidence_pins_item_idx" ON "audio"."evidence_pins" USING btree ("item_id");