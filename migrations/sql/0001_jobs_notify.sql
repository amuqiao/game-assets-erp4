-- Hand-written (drizzle-kit cannot express triggers): the Job state-change notification of ADR-0015 §2, the same SQL as
-- JOBS_NOTIFY_SQL in packages/jobs (channel `erp4_job_changed`, payload the Job id), in the same transaction as the change.
CREATE FUNCTION jobs.notify_job_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('erp4_job_changed', NEW.id::text);
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER jobs_notify_insert AFTER INSERT ON jobs.jobs
  FOR EACH ROW EXECUTE FUNCTION jobs.notify_job_changed();
--> statement-breakpoint
CREATE TRIGGER jobs_notify_state AFTER UPDATE OF state, current_attempt ON jobs.jobs
  FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state OR OLD.current_attempt IS DISTINCT FROM NEW.current_attempt)
  EXECUTE FUNCTION jobs.notify_job_changed();
