CREATE TABLE "items"."grade_tombstones" (
	"game_id" text NOT NULL,
	"product_id" text NOT NULL,
	"grade_id" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "grade_tombstones_game_id_product_id_grade_id_pk" PRIMARY KEY("game_id","product_id","grade_id")
);
--> statement-breakpoint
ALTER TABLE "items"."grade_ladders" DROP CONSTRAINT "grade_ladders_source";--> statement-breakpoint
ALTER TABLE "items"."grade_ladders" ADD COLUMN "code_digest" text;--> statement-breakpoint
-- Hand-edited: rows written before M5 are CODE / NONE, so the rules in effect are the code default's.
UPDATE "items"."grade_ladders" SET "code_digest" = "digest";--> statement-breakpoint
ALTER TABLE "items"."grade_ladders" ALTER COLUMN "code_digest" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "items"."grade_ladders" ADD COLUMN "invalid" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "items"."grade_ladders" ADD COLUMN "updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "items"."grade_tombstones" ADD CONSTRAINT "grade_tombstones_ladder" FOREIGN KEY ("game_id","product_id") REFERENCES "items"."grade_ladders"("game_id","product_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "items"."grade_ladders" ADD CONSTRAINT "grade_ladders_invalid" CHECK (NOT "items"."grade_ladders"."invalid" OR "items"."grade_ladders"."source" = 'RUNTIME');--> statement-breakpoint
ALTER TABLE "items"."grade_ladders" ADD CONSTRAINT "grade_ladders_source" CHECK ("items"."grade_ladders"."source" IN ('CODE', 'RUNTIME', 'NONE'));