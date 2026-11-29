CREATE SCHEMA "items";
--> statement-breakpoint
CREATE TABLE "items"."blobs" (
	"sha256" text PRIMARY KEY NOT NULL,
	"size_bytes" bigint NOT NULL,
	"unreferenced_since" timestamp with time zone,
	CONSTRAINT "blobs_sha256" CHECK ("items"."blobs"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "blobs_size" CHECK ("items"."blobs"."size_bytes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "items"."grade_ladders" (
	"game_id" text NOT NULL,
	"product_id" text NOT NULL,
	"source" text NOT NULL,
	"grades" jsonb NOT NULL,
	"digest" text NOT NULL,
	"revision" bigint NOT NULL,
	CONSTRAINT "grade_ladders_game_id_product_id_pk" PRIMARY KEY("game_id","product_id"),
	CONSTRAINT "grade_ladders_source" CHECK ("items"."grade_ladders"."source" IN ('CODE', 'NONE')),
	CONSTRAINT "grade_ladders_grades" CHECK (jsonb_typeof("items"."grade_ladders"."grades") = 'array'),
	CONSTRAINT "grade_ladders_revision" CHECK ("items"."grade_ladders"."revision" >= 0)
);
--> statement-breakpoint
CREATE TABLE "items"."item_sources" (
	"item_id" uuid NOT NULL,
	"role" text NOT NULL,
	"position" integer NOT NULL,
	"source_item_id" uuid NOT NULL,
	CONSTRAINT "item_sources_item_id_role_position_pk" PRIMARY KEY("item_id","role","position"),
	CONSTRAINT "item_sources_position" CHECK ("items"."item_sources"."position" >= 0)
);
--> statement-breakpoint
CREATE TABLE "items"."items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"game_id" text NOT NULL,
	"product_id" text NOT NULL,
	"attributes" jsonb NOT NULL,
	"content_sha256" text NOT NULL,
	"content_size_bytes" bigint NOT NULL,
	"media_type" text NOT NULL,
	"report_sha256" text,
	"report_size_bytes" bigint,
	"report_media_type" text,
	"grade" text NOT NULL,
	"recommended" boolean NOT NULL,
	"producer_job_id" uuid,
	"import_key" text,
	"created_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	"deletion_generation" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "items_attributes_object" CHECK (jsonb_typeof("items"."items"."attributes") = 'object'),
	CONSTRAINT "items_content_sha256" CHECK ("items"."items"."content_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "items_content_size" CHECK ("items"."items"."content_size_bytes" >= 0),
	CONSTRAINT "items_report_complete" CHECK (("items"."items"."report_sha256" IS NULL) = ("items"."items"."report_size_bytes" IS NULL) AND ("items"."items"."report_sha256" IS NULL) = ("items"."items"."report_media_type" IS NULL)),
	CONSTRAINT "items_report_sha256" CHECK ("items"."items"."report_sha256" IS NULL OR "items"."items"."report_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "items_deletion_generation" CHECK ("items"."items"."deletion_generation" >= 0)
);
--> statement-breakpoint
ALTER TABLE "items"."item_sources" ADD CONSTRAINT "item_sources_item" FOREIGN KEY ("item_id") REFERENCES "items"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "blobs_unreferenced" ON "items"."blobs" USING btree ("unreferenced_since") WHERE "items"."blobs"."unreferenced_since" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "item_sources_source" ON "items"."item_sources" USING btree ("source_item_id");--> statement-breakpoint
CREATE INDEX "items_game_product_created" ON "items"."items" USING btree ("game_id","product_id","created_at");--> statement-breakpoint
CREATE INDEX "items_game_created" ON "items"."items" USING btree ("game_id","created_at","id");--> statement-breakpoint
CREATE INDEX "items_attributes" ON "items"."items" USING gin ("attributes" jsonb_path_ops);--> statement-breakpoint
CREATE INDEX "items_producer_job" ON "items"."items" USING btree ("producer_job_id") WHERE "items"."items"."producer_job_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "items_content_sha256" ON "items"."items" USING btree ("content_sha256");--> statement-breakpoint
CREATE INDEX "items_report_sha256" ON "items"."items" USING btree ("report_sha256") WHERE "items"."items"."report_sha256" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "items_game_import_key" ON "items"."items" USING btree ("game_id","import_key") WHERE "items"."items"."import_key" IS NOT NULL;