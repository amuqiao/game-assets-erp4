CREATE TABLE "games"."product_changes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"game_id" text NOT NULL,
	"product_id" text NOT NULL,
	"category" text NOT NULL,
	"changes" jsonb NOT NULL,
	"items_affected" integer NOT NULL,
	"items_trashed" integer NOT NULL,
	"source" text NOT NULL,
	"job_id" uuid,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "product_changes_category" CHECK ("games"."product_changes"."category" IN ('REGISTER', 'LOSSLESS', 'IMPACT', 'RENAME', 'DELETE'))
);
--> statement-breakpoint
CREATE TABLE "games"."product_plans" (
	"game_id" text PRIMARY KEY NOT NULL,
	"entries" jsonb NOT NULL,
	"code_digest" text NOT NULL,
	"computed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "product_plans_entries" CHECK (jsonb_typeof("games"."product_plans"."entries") = 'array')
);
--> statement-breakpoint
ALTER TABLE "games"."products" ADD COLUMN "frozen" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "games"."products" ADD COLUMN "renamed_from" text;--> statement-breakpoint
CREATE INDEX "product_changes_product" ON "games"."product_changes" USING btree ("game_id","product_id","created_at");