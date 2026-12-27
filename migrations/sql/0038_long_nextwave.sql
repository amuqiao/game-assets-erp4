ALTER TABLE "items"."items" DROP CONSTRAINT "items_review_status";--> statement-breakpoint
UPDATE "items"."items" SET "review_status" = 'PENDING' WHERE "review_status" = 'REFERENCE';--> statement-breakpoint
ALTER TABLE "items"."items" ADD CONSTRAINT "items_review_status" CHECK ("items"."items"."review_status" IN ('PENDING', 'APPROVED', 'REJECTED'));