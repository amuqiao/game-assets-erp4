// The `jobs` schema as SQL. The state-change trigger is SQL drizzle-kit cannot generate, so it stays here for the
// migration of M1 step 5; the tables mirror ./tables.ts until that migration is generated (an integration test compares
// the columns).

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

export const JOBS_TABLES_SQL = `
CREATE SCHEMA jobs;
CREATE TABLE jobs.jobs (
  id uuid PRIMARY KEY,
  game_id text,
  type text NOT NULL,
  state text NOT NULL CONSTRAINT jobs_state CHECK (state IN ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELED')),
  parent_job_id uuid,
  root_job_id uuid NOT NULL,
  call_key text,
  required boolean NOT NULL DEFAULT true,
  idempotency_key text,
  params jsonb NOT NULL,
  params_hash text NOT NULL,
  basis jsonb NOT NULL,
  target_kind text,
  target_id text,
  target_action text,
  priority integer NOT NULL DEFAULT 5,
  handled boolean NOT NULL DEFAULT false,
  source text NOT NULL,
  source_ref_kind text,
  source_ref_id text,
  request_id text NOT NULL,
  current_attempt integer NOT NULL,
  result jsonb,
  failure jsonb,
  progress jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  CONSTRAINT jobs_parent_call_key UNIQUE (parent_job_id, call_key),
  CONSTRAINT jobs_child_has_call_key CHECK ((parent_job_id IS NULL) = (call_key IS NULL))
);
CREATE UNIQUE INDEX jobs_idempotency_key ON jobs.jobs (coalesce(game_id, ''), idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX jobs_root_idx ON jobs.jobs (root_job_id);
CREATE INDEX jobs_game_created_idx ON jobs.jobs (game_id, created_at);
CREATE INDEX jobs_state_idx ON jobs.jobs (state);
CREATE TABLE jobs.attempts (
  id uuid PRIMARY KEY,
  job_id uuid NOT NULL REFERENCES jobs.jobs (id),
  attempt integer NOT NULL,
  state text NOT NULL CONSTRAINT attempts_state CHECK (state IN ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELED')),
  parent_attempt integer,
  deadline timestamptz,
  auto_retries integer NOT NULL DEFAULT 0,
  cost jsonb,
  failure jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  CONSTRAINT attempts_job_attempt UNIQUE (job_id, attempt)
);
CREATE INDEX attempts_state_idx ON jobs.attempts (state);
CREATE TABLE jobs.job_inputs (
  job_id uuid NOT NULL REFERENCES jobs.jobs (id),
  role text NOT NULL,
  ref_kind text NOT NULL,
  ref_id text NOT NULL,
  PRIMARY KEY (job_id, role, ref_kind, ref_id)
);
CREATE INDEX job_inputs_ref_idx ON jobs.job_inputs (ref_kind, ref_id);
CREATE TABLE jobs.job_outputs (
  job_id uuid NOT NULL REFERENCES jobs.jobs (id),
  ref_kind text NOT NULL,
  ref_id text NOT NULL,
  PRIMARY KEY (job_id, ref_kind, ref_id)
);
CREATE INDEX job_outputs_ref_idx ON jobs.job_outputs (ref_kind, ref_id);
CREATE TABLE jobs.job_files (
  job_id uuid NOT NULL REFERENCES jobs.jobs (id),
  name text NOT NULL,
  media_type text NOT NULL,
  size_bytes bigint NOT NULL,
  storage_key text NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (job_id, name)
);
CREATE TABLE jobs.workers (
  executor_id text PRIMARY KEY,
  started_at timestamptz NOT NULL,
  heartbeat_at timestamptz NOT NULL
);
`;
