ALTER TABLE "audio"."evidence" DROP CONSTRAINT "evidence_expiry";--> statement-breakpoint
ALTER TABLE "images"."evidence" DROP CONSTRAINT "evidence_expiry";--> statement-breakpoint
DROP INDEX "audio"."calls_expires_idx";--> statement-breakpoint
DROP INDEX "audio"."evidence_expires_idx";--> statement-breakpoint
DROP INDEX "images"."calls_expires_idx";--> statement-breakpoint
DROP INDEX "images"."evidence_expires_idx";--> statement-breakpoint
CREATE INDEX "calls_created_idx" ON "audio"."calls" USING btree ("created_at") WHERE "audio"."calls"."state" <> 'RECORDED';--> statement-breakpoint
CREATE INDEX "calls_created_idx" ON "images"."calls" USING btree ("created_at") WHERE "images"."calls"."state" <> 'RECORDED';--> statement-breakpoint
ALTER TABLE "audio"."calls" DROP COLUMN "expires_at";--> statement-breakpoint
ALTER TABLE "audio"."evidence" DROP COLUMN "expires_at";--> statement-breakpoint
ALTER TABLE "images"."calls" DROP COLUMN "expires_at";--> statement-breakpoint
ALTER TABLE "images"."evidence" DROP COLUMN "expires_at";