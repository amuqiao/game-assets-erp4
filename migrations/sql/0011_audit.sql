CREATE TABLE "audit"."settings" (
	"game_id" text PRIMARY KEY NOT NULL,
	"retention_days" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "settings_retention_days" CHECK ("audit"."settings"."retention_days" BETWEEN 7 AND 3650)
);
