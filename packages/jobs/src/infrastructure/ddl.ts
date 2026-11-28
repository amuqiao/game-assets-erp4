// SQL of the `jobs` schema that drizzle-kit cannot generate: the state-change trigger. The hand-written migration
// `migrations/sql/0001_jobs_notify.sql` carries the same SQL; the tables come from ./tables.ts through drizzle-kit.

/** The channel the state-change trigger notifies with the Job id (ADR-0015 §2). */
export const JOB_CHANGED_CHANNEL = "erp4_job_changed";

export const JOBS_NOTIFY_SQL = `
CREATE FUNCTION jobs.notify_job_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('${JOB_CHANGED_CHANNEL}', NEW.id::text);
  RETURN NEW;
END $$;
CREATE TRIGGER jobs_notify_insert AFTER INSERT ON jobs.jobs
  FOR EACH ROW EXECUTE FUNCTION jobs.notify_job_changed();
CREATE TRIGGER jobs_notify_state AFTER UPDATE OF state, current_attempt ON jobs.jobs
  FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state OR OLD.current_attempt IS DISTINCT FROM NEW.current_attempt)
  EXECUTE FUNCTION jobs.notify_job_changed();
`;
