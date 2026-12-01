CREATE SCHEMA "texts";
--> statement-breakpoint
CREATE TABLE "texts"."settings" (
	"game_id" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"default_model" text NOT NULL,
	"revision" bigint NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "settings_provider" CHECK ("texts"."settings"."provider" IN ('OPENAI', 'FAKE')),
	CONSTRAINT "settings_revision" CHECK ("texts"."settings"."revision" >= 1)
);
