CREATE SEQUENCE "jobs"."orchestration_run_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
ALTER TABLE "jobs"."attempts" ADD COLUMN "deadline_cap" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "jobs"."attempts" ADD COLUMN "run_seq" bigint;