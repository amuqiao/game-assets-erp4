// The `jobs` schema (ADR-0012 §1, ADR-0014, ADR-0015): Jobs, attempts, neutral input/output references, temporary
// files and worker heartbeats. No business words. Exposed to migrations through @erp4/jobs/tables.
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const jobsSchema = pgSchema("jobs");

/**
 * The start order of orchestration attempts (ADR-0015 §3): taken once when an orchestration attempt starts running, it
 * orders that orchestration's children in the queues (the earlier-started orchestration's children first).
 */
export const orchestrationRunSeq = jobsSchema.sequence("orchestration_run_seq");

const at = (name: string) => timestamp(name, { withTimezone: true });

export const jobs = jobsSchema.table(
  "jobs",
  {
    id: uuid("id").primaryKey(),
    /** Null for platform-level Jobs (`scope = PLATFORM`). */
    game_id: text("game_id"),
    type: text("type").notNull(),
    /** The current attempt's state (a query copy, ADR-0014 §5). */
    state: text("state").notNull(),
    parent_job_id: uuid("parent_job_id"),
    root_job_id: uuid("root_job_id").notNull(),
    call_key: text("call_key"),
    /** Whether the parent fails when this child fails (children only; roots are `true`). */
    required: boolean("required").notNull().default(true),
    idempotency_key: text("idempotency_key"),
    params: jsonb("params").notNull(),
    params_hash: text("params_hash").notNull(),
    /** Frozen execution basis: `{ fingerprint, ...caller's basis }`. */
    basis: jsonb("basis").notNull(),
    target_kind: text("target_kind"),
    target_id: text("target_id"),
    target_action: text("target_action"),
    priority: integer("priority").notNull().default(5),
    handled: boolean("handled").notNull().default(false),
    source: text("source").notNull(),
    source_ref_kind: text("source_ref_kind"),
    source_ref_id: text("source_ref_id"),
    request_id: text("request_id").notNull(),
    current_attempt: integer("current_attempt").notNull(),
    result: jsonb("result"),
    failure: jsonb("failure"),
    progress: jsonb("progress"),
    created_at: at("created_at").notNull().defaultNow(),
    started_at: at("started_at"),
    finished_at: at("finished_at"),
  },
  (t) => [
    // Same key in the same game (the platform scope counting as one game) means the same submission (ADR-0009).
    uniqueIndex("jobs_idempotency_key")
      .on(sql`coalesce(${t.game_id}, '')`, t.idempotency_key)
      .where(sql`${t.idempotency_key} IS NOT NULL`),
    unique("jobs_parent_call_key").on(t.parent_job_id, t.call_key),
    check("jobs_child_has_call_key", sql`(${t.parent_job_id} IS NULL) = (${t.call_key} IS NULL)`),
    check("jobs_state", sql`${t.state} IN ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELED')`),
    index("jobs_root_idx").on(t.root_job_id),
    index("jobs_game_created_idx").on(t.game_id, t.created_at),
    index("jobs_state_idx").on(t.state),
    // The latest Jobs of an object action (an album's allocation plans and exports, ADR-0026 §3, J1 `target_*`).
    index("jobs_target_idx").on(t.target_kind, t.target_id, t.target_action, t.created_at),
  ],
);

export const attempts = jobsSchema.table(
  "attempts",
  {
    /** Also the DBOS workflow id (ADR-0014 §4). */
    id: uuid("id").primaryKey(),
    job_id: uuid("job_id")
      .notNull()
      .references(() => jobs.id),
    attempt: integer("attempt").notNull(),
    state: text("state").notNull(),
    /** The parent's attempt that opened this one (children only, ADR-0015 §4). */
    parent_attempt: integer("parent_attempt"),
    /** Set once when the attempt starts running: `min(deadline_cap, started_at + timeout_ms)` (ADR-0015 §6). */
    deadline: at("deadline"),
    /** The parent's deadline when the child was submitted: an absolute upper bound of this attempt's deadline. */
    deadline_cap: at("deadline_cap"),
    /** An orchestration attempt's start order, from `orchestration_run_seq`; null for leaves (ADR-0015 §3). */
    run_seq: bigint("run_seq", { mode: "number" }),
    /** Engine-level automatic retries made within this attempt (ADR-0015 §5). */
    auto_retries: integer("auto_retries").notNull().default(0),
    /** This attempt's own spending (ADR-0019 §5). */
    cost: jsonb("cost"),
    /** Keys of the spending already added (`<execution>:<n>`), so a re-run leaf step does not add it twice. */
    cost_keys: text("cost_keys").array().notNull().default(sql`'{}'::text[]`),
    failure: jsonb("failure"),
    created_at: at("created_at").notNull().defaultNow(),
    started_at: at("started_at"),
    finished_at: at("finished_at"),
  },
  (t) => [
    unique("attempts_job_attempt").on(t.job_id, t.attempt),
    check("attempts_state", sql`${t.state} IN ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELED')`),
    index("attempts_state_idx").on(t.state),
  ],
);

export const jobInputs = jobsSchema.table(
  "job_inputs",
  {
    job_id: uuid("job_id")
      .notNull()
      .references(() => jobs.id),
    role: text("role").notNull(),
    ref_kind: text("ref_kind").notNull(),
    ref_id: text("ref_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.job_id, t.role, t.ref_kind, t.ref_id] }),
    index("job_inputs_ref_idx").on(t.ref_kind, t.ref_id),
  ],
);

export const jobOutputs = jobsSchema.table(
  "job_outputs",
  {
    job_id: uuid("job_id")
      .notNull()
      .references(() => jobs.id),
    ref_kind: text("ref_kind").notNull(),
    ref_id: text("ref_id").notNull(),
    /** The order the registrant gave its outputs, from 0; `first` is position 0's reference. */
    position: integer("position").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.job_id, t.ref_kind, t.ref_id] }),
    unique("job_outputs_job_position").on(t.job_id, t.position),
    check("job_outputs_position", sql`${t.position} >= 0`),
    index("job_outputs_ref_idx").on(t.ref_kind, t.ref_id),
  ],
);

/** Temporary files a Job produced (exports, ADR-0018); filled from M3. */
export const jobFiles = jobsSchema.table(
  "job_files",
  {
    job_id: uuid("job_id")
      .notNull()
      .references(() => jobs.id),
    name: text("name").notNull(),
    media_type: text("media_type").notNull(),
    size_bytes: bigint("size_bytes", { mode: "number" }).notNull(),
    storage_key: text("storage_key").notNull(),
    expires_at: at("expires_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.job_id, t.name] })],
);

/** Worker heartbeats written by the engine's minute task (ADR-0014 §7, `GET /api/system-status`). */
export const workers = jobsSchema.table("workers", {
  executor_id: text("executor_id").primaryKey(),
  started_at: at("started_at").notNull(),
  heartbeat_at: at("heartbeat_at").notNull(),
});
