ALTER TABLE "items"."items" DROP CONSTRAINT "items_review_status";--> statement-breakpoint
ALTER TABLE "items"."items" ADD COLUMN "review_tags" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "items"."items" ADD CONSTRAINT "items_review_tags" CHECK (jsonb_typeof("items"."items"."review_tags") = 'array');--> statement-breakpoint
UPDATE "items"."items" SET "review_status" = 'PENDING' WHERE "review_status" = 'REWORK';--> statement-breakpoint
ALTER TABLE "items"."items" ADD CONSTRAINT "items_review_status" CHECK ("items"."items"."review_status" IN ('PENDING', 'APPROVED', 'REJECTED', 'REFERENCE'));