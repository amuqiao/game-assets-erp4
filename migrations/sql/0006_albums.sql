CREATE SCHEMA "albums";
--> statement-breakpoint
CREATE TABLE "albums"."albums" (
	"id" uuid PRIMARY KEY NOT NULL,
	"game_id" text NOT NULL,
	"name" text NOT NULL,
	"state" text NOT NULL,
	"revision" bigint DEFAULT 0 NOT NULL,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	"deletion_generation" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "albums_state" CHECK ("albums"."albums"."state" IN ('DRAFT', 'PUBLISHED')),
	CONSTRAINT "albums_revision" CHECK ("albums"."albums"."revision" >= 0)
);
--> statement-breakpoint
CREATE TABLE "albums"."cells" (
	"id" uuid PRIMARY KEY NOT NULL,
	"album_id" uuid NOT NULL,
	"slot_id" uuid NOT NULL,
	"product_id" text NOT NULL,
	"item_id" uuid,
	"ordinal" integer NOT NULL,
	CONSTRAINT "cells_ordinal" CHECK ("albums"."cells"."ordinal" >= 0)
);
--> statement-breakpoint
CREATE TABLE "albums"."slots" (
	"id" uuid PRIMARY KEY NOT NULL,
	"album_id" uuid NOT NULL,
	"name" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "slots_id_album" UNIQUE("id","album_id"),
	CONSTRAINT "slots_position" CHECK ("albums"."slots"."position" >= 0)
);
--> statement-breakpoint
ALTER TABLE "albums"."cells" ADD CONSTRAINT "cells_slot_album_fk" FOREIGN KEY ("slot_id","album_id") REFERENCES "albums"."slots"("id","album_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "albums"."slots" ADD CONSTRAINT "slots_album_id_albums_id_fk" FOREIGN KEY ("album_id") REFERENCES "albums"."albums"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "albums_game_updated_idx" ON "albums"."albums" USING btree ("game_id","updated_at");--> statement-breakpoint
CREATE INDEX "cells_slot_idx" ON "albums"."cells" USING btree ("slot_id","product_id","ordinal");--> statement-breakpoint
CREATE INDEX "cells_item_idx" ON "albums"."cells" USING btree ("item_id") WHERE "albums"."cells"."item_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "slots_album_position_idx" ON "albums"."slots" USING btree ("album_id","position");--> statement-breakpoint
CREATE INDEX "jobs_target_idx" ON "jobs"."jobs" USING btree ("target_kind","target_id","target_action","created_at");