CREATE TABLE "albums"."releases" (
	"album_id" uuid NOT NULL,
	"game_id" text NOT NULL,
	"album_name" text NOT NULL,
	"revision" bigint NOT NULL,
	"review_digest" text NOT NULL,
	"rule_version" text NOT NULL,
	"archives" jsonb NOT NULL,
	"item_ids" uuid[] NOT NULL,
	"published_at" timestamp with time zone NOT NULL,
	"withdrawn_at" timestamp with time zone,
	CONSTRAINT "release_revision" UNIQUE("album_id","revision")
);
--> statement-breakpoint
ALTER TABLE "albums"."albums" ADD COLUMN "content_version" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "release_items_idx" ON "albums"."releases" USING gin ("item_ids");