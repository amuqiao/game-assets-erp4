// The `schedules` schema (ADR-0012 §1, ADR-0017; columns in the module README). One table of schedules, user and
// system alike, and one row per ring. Cross-module references (`game_id`, `last_job_id`, `job_id`, the Job type) are
// plain ids; rings belong to their schedule (same module: foreign key, cascade).
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  jsonb,
  pgSchema,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const schedulesSchema = pgSchema("schedules");

const at = (name: string) => timestamp(name, { withTimezone: true });

export const schedules = schedulesSchema.table(
  "schedules",
  {
    id: uuid("id").primaryKey(),
    /** Null for platform-level system schedules (`scope = PLATFORM`). */
    game_id: text("game_id"),
    /** `USER` (created in the workbench) or `SYSTEM` (synced from a declaration at api start-up). */
    origin: text("origin").notNull(),
    /** The declaring module or game of a system schedule; with `key`, its identity across syncs. */
    owner: text("owner"),
    key: text("key"),
    name: text("name").notNull(),
    /** `ONCE` (`run_at`) or `RECURRING` (`cron` in `timezone`). */
    rule_kind: text("rule_kind").notNull(),
    run_at: at("run_at"),
    cron: text("cron"),
    timezone: text("timezone"),
    job_type: text("job_type").notNull(),
    job_params: jsonb("job_params").notNull(),
    /** `{ kind: ITEMS_STOCK_BELOW, product_id, grade?, threshold }` or null. */
    condition: jsonb("condition"),
    state: text("state").notNull(),
    pause_reason: text("pause_reason"),
    pause_detail: text("pause_detail"),
    /** Set exactly while ACTIVE; the scan picks rows with `next_run_at <= now`. */
    next_run_at: at("next_run_at"),
    /** Rings created before it no longer count towards consecutive failures (reset by edit and resume). */
    counted_from: at("counted_from").notNull(),
    /** Health of a system schedule (ADR-0017 §3). */
    last_round_at: at("last_round_at"),
    last_success_at: at("last_success_at"),
    last_job_id: uuid("last_job_id"),
    created_at: at("created_at").notNull(),
    updated_at: at("updated_at").notNull(),
  },
  (t) => [
    check("schedules_origin", sql`${t.origin} IN ('USER', 'SYSTEM')`),
    check(
      "schedules_system_identity",
      sql`(${t.origin} = 'SYSTEM') = (${t.owner} IS NOT NULL AND ${t.key} IS NOT NULL)`,
    ),
    check("schedules_platform_system", sql`${t.game_id} IS NOT NULL OR ${t.origin} = 'SYSTEM'`),
    check("schedules_rule_kind", sql`${t.rule_kind} IN ('ONCE', 'RECURRING')`),
    check(
      "schedules_rule",
      sql`(${t.rule_kind} = 'ONCE' AND ${t.run_at} IS NOT NULL AND ${t.cron} IS NULL AND ${t.timezone} IS NULL) OR (${t.rule_kind} = 'RECURRING' AND ${t.run_at} IS NULL AND ${t.cron} IS NOT NULL AND ${t.timezone} IS NOT NULL)`,
    ),
    check("schedules_job_params", sql`jsonb_typeof(${t.job_params}) = 'object'`),
    check("schedules_condition", sql`${t.condition} IS NULL OR jsonb_typeof(${t.condition}) = 'object'`),
    check("schedules_state", sql`${t.state} IN ('ACTIVE', 'PAUSED', 'EXPIRED', 'DONE')`),
    check(
      "schedules_pause_reason",
      sql`${t.pause_reason} IS NULL OR ${t.pause_reason} IN ('MANUAL', 'CONSECUTIVE_FAILURES', 'CONDITION_ERROR', 'DEFINITION_INVALID')`,
    ),
    check("schedules_paused", sql`(${t.state} = 'PAUSED') = (${t.pause_reason} IS NOT NULL)`),
    check("schedules_pause_detail", sql`${t.pause_detail} IS NULL OR ${t.pause_reason} IS NOT NULL`),
    check("schedules_next_run", sql`(${t.state} = 'ACTIVE') = (${t.next_run_at} IS NOT NULL)`),
    // A system schedule's identity, the platform-level ones (no game) included: `coalesce` makes the empty game id one
    // value, as UNIQUE NULLS NOT DISTINCT would (drizzle's index builder has no NULLS NOT DISTINCT; same as jobs).
    uniqueIndex("schedules_system_key")
      .on(sql`coalesce(${t.game_id}, '')`, t.owner, t.key)
      .where(sql`${t.origin} = 'SYSTEM'`),
    index("schedules_due").on(t.next_run_at).where(sql`${t.state} = 'ACTIVE'`),
    index("schedules_game_created").on(t.game_id, t.created_at),
  ],
);

export const runs = schedulesSchema.table(
  "runs",
  {
    id: uuid("id").primaryKey(),
    schedule_id: uuid("schedule_id").notNull(),
    /** The due time this ring answered (a manual trigger's is the request time). */
    due_at: at("due_at").notNull(),
    outcome: text("outcome").notNull(),
    /** `:trigger` (ADR-0017 §4): not counted towards consecutive failures, never skipped for overlap. */
    manual: boolean("manual").notNull(),
    job_id: uuid("job_id"),
    /** Why: the refusal's code, the condition's error, how many rings were missed. */
    detail: text("detail"),
    created_at: at("created_at").notNull(),
    /** When the scan read the Job's terminal state (ADR-0017 §2 「结算」); null while the Job runs or without a Job. */
    settled_at: at("settled_at"),
    /** The Job's terminal state, recorded when settled. */
    job_state: text("job_state"),
  },
  (t) => [
    foreignKey({ columns: [t.schedule_id], foreignColumns: [schedules.id], name: "runs_schedule" }).onDelete("cascade"),
    check(
      "runs_outcome",
      sql`${t.outcome} IN ('SUBMITTED', 'SKIPPED_RUNNING', 'CONDITION_FALSE', 'REJECTED', 'MISSED', 'PAUSED', 'EXPIRED')`,
    ),
    check("runs_settled", sql`${t.settled_at} IS NULL OR ${t.job_id} IS NOT NULL`),
    check("runs_job_state", sql`(${t.job_state} IS NULL) = (${t.settled_at} IS NULL)`),
    check(
      "runs_job_state_terminal",
      sql`${t.job_state} IS NULL OR ${t.job_state} IN ('SUCCEEDED', 'FAILED', 'CANCELED')`,
    ),
    index("runs_schedule_due").on(t.schedule_id, t.due_at.desc()),
    index("runs_unsettled").on(t.schedule_id).where(sql`${t.job_id} IS NOT NULL AND ${t.settled_at} IS NULL`),
  ],
);
