ALTER TABLE "items"."items" ADD COLUMN "review_status" text DEFAULT 'PENDING' NOT NULL;--> statement-breakpoint
ALTER TABLE "items"."items" ADD COLUMN "review_revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "items"."items" ADD COLUMN "review_note" text;--> statement-breakpoint
ALTER TABLE "items"."items" ADD CONSTRAINT "items_review_status" CHECK ("items"."items"."review_status" IN ('PENDING', 'APPROVED', 'REJECTED', 'REWORK', 'REFERENCE'));--> statement-breakpoint
ALTER TABLE "items"."items" ADD CONSTRAINT "items_review_revision" CHECK ("items"."items"."review_revision" >= 0);