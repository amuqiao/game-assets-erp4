ALTER TABLE "albums"."albums" ADD COLUMN "exporter" text DEFAULT 'zip' NOT NULL;--> statement-breakpoint
ALTER TABLE "albums"."albums" ALTER COLUMN "exporter" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "albums"."albums" ADD COLUMN "manifest_pack" text;--> statement-breakpoint
ALTER TABLE "albums"."albums" ADD COLUMN "manifest_digest" text;--> statement-breakpoint
ALTER TABLE "albums"."slots" ADD COLUMN "spec" jsonb;--> statement-breakpoint
ALTER TABLE "albums"."slots" ADD COLUMN "state" text DEFAULT 'ACTIVE' NOT NULL;--> statement-breakpoint
ALTER TABLE "albums"."slots" ADD COLUMN "title" text;--> statement-breakpoint
ALTER TABLE "albums"."slots" ADD COLUMN "brief" text;--> statement-breakpoint
ALTER TABLE "albums"."albums" ADD CONSTRAINT "albums_game_pack" UNIQUE("game_id","manifest_pack");--> statement-breakpoint
ALTER TABLE "albums"."albums" ADD CONSTRAINT "albums_manifest_pair" CHECK (("albums"."albums"."manifest_pack" IS NULL) = ("albums"."albums"."manifest_digest" IS NULL));--> statement-breakpoint
ALTER TABLE "albums"."slots" ADD CONSTRAINT "slots_state" CHECK ("albums"."slots"."state" IN ('ACTIVE', 'STALE'));