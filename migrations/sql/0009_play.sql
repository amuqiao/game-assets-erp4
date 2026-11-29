CREATE SCHEMA "play";
--> statement-breakpoint
CREATE TABLE "play"."shares" (
	"id" uuid PRIMARY KEY NOT NULL,
	"game_id" text NOT NULL,
	"item_id" uuid NOT NULL,
	"player_id" text NOT NULL,
	"purpose" text NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "shares_token_hash" UNIQUE("token_hash"),
	CONSTRAINT "shares_purpose" CHECK ("play"."shares"."purpose" IN ('PLAY', 'PREVIEW')),
	CONSTRAINT "shares_token_hash_hex" CHECK ("play"."shares"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "shares_expiry" CHECK ("play"."shares"."expires_at" > "play"."shares"."created_at"),
	CONSTRAINT "shares_revoked" CHECK ("play"."shares"."revoked_at" IS NULL OR "play"."shares"."revoked_at" >= "play"."shares"."created_at")
);
--> statement-breakpoint
CREATE INDEX "shares_game_purpose_created_idx" ON "play"."shares" USING btree ("game_id","purpose","created_at");--> statement-breakpoint
CREATE INDEX "shares_item_idx" ON "play"."shares" USING btree ("game_id","item_id");