CREATE TABLE "items"."model_renders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"model_id" uuid NOT NULL,
	"name" text NOT NULL,
	"recipe" jsonb NOT NULL,
	"model_sha256" text NOT NULL,
	"image_id" text NOT NULL,
	"content_sha256" text NOT NULL,
	"content_size_bytes" bigint NOT NULL,
	"is_cover" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "model_renders_digest" CHECK ("items"."model_renders"."content_sha256" ~ '^[a-f0-9]{64}$' AND "items"."model_renders"."model_sha256" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "model_renders_size" CHECK ("items"."model_renders"."content_size_bytes" > 0)
);
--> statement-breakpoint
CREATE TABLE "items"."render_presets" (
	"game_id" text PRIMARY KEY NOT NULL,
	"presets" jsonb NOT NULL,
	"revision" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "items"."model_renders" ADD CONSTRAINT "model_renders_model_id_items_id_fk" FOREIGN KEY ("model_id") REFERENCES "items"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "model_renders_model_created" ON "items"."model_renders" USING btree ("model_id","created_at","id");--> statement-breakpoint
CREATE INDEX "model_renders_content" ON "items"."model_renders" USING btree ("content_sha256");--> statement-breakpoint
CREATE UNIQUE INDEX "model_renders_cover" ON "items"."model_renders" USING btree ("model_id") WHERE "items"."model_renders"."is_cover";