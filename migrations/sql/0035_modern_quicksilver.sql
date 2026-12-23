CREATE TABLE "items"."audio_workspace_items" (
	"game_id" text NOT NULL,
	"item_id" uuid NOT NULL,
	CONSTRAINT "audio_workspace_items_game_id_item_id_pk" PRIMARY KEY("game_id","item_id")
);
--> statement-breakpoint
CREATE TABLE "items"."audio_workspaces" (
	"game_id" text PRIMARY KEY NOT NULL,
	"workspace" jsonb NOT NULL,
	"revision" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "items"."audio_workspace_items" ADD CONSTRAINT "audio_workspace_items_game_id_audio_workspaces_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "items"."audio_workspaces"("game_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audio_workspace_items_item" ON "items"."audio_workspace_items" USING btree ("item_id");