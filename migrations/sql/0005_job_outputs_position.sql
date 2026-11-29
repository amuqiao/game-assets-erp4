ALTER TABLE "jobs"."job_outputs" ADD COLUMN "position" integer NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs"."job_outputs" ADD CONSTRAINT "job_outputs_job_position" UNIQUE("job_id","position");--> statement-breakpoint
ALTER TABLE "jobs"."job_outputs" ADD CONSTRAINT "job_outputs_position" CHECK ("jobs"."job_outputs"."position" >= 0);