// The schedule resources (ADR-0040 §2.6, §1.6): enums as named components, the rule and condition as discriminated
// unions, `Schedule`, `ScheduleRun` and the body of S3 / S6.
import { JobSummary } from "@erp4/jobs";
import { ActionState } from "@erp4/platform";
import { z } from "zod";

export const SCHEDULE_STATES = ["ACTIVE", "PAUSED", "EXPIRED", "DONE"] as const;
export type ScheduleState = (typeof SCHEDULE_STATES)[number];
export const SCHEDULE_ORIGINS = ["USER", "SYSTEM"] as const;
export type ScheduleOrigin = (typeof SCHEDULE_ORIGINS)[number];
export const SCHEDULE_RULE_KINDS = ["ONCE", "RECURRING"] as const;
export type ScheduleRuleKind = (typeof SCHEDULE_RULE_KINDS)[number];
export const SCHEDULE_CONDITION_KINDS = ["ITEMS_STOCK_BELOW"] as const;
export type ScheduleConditionKind = (typeof SCHEDULE_CONDITION_KINDS)[number];
export const SCHEDULE_PAUSE_REASONS = [
  "MANUAL",
  "CONSECUTIVE_FAILURES",
  "CONDITION_ERROR",
  "DEFINITION_INVALID",
] as const;
export type SchedulePauseReason = (typeof SCHEDULE_PAUSE_REASONS)[number];
/** What one ring did (ADR-0017 §2; `REJECTED` and `MISSED` added by the M5 review). */
export const SCHEDULE_RUN_OUTCOMES = [
  "SUBMITTED",
  "SKIPPED_RUNNING",
  "CONDITION_FALSE",
  "REJECTED",
  "MISSED",
  "PAUSED",
  "EXPIRED",
] as const;
export type ScheduleRunOutcome = (typeof SCHEDULE_RUN_OUTCOMES)[number];

export const ScheduleStateSchema = z.enum(SCHEDULE_STATES).meta({ id: "ScheduleState" });
export const ScheduleOriginSchema = z.enum(SCHEDULE_ORIGINS).meta({ id: "ScheduleOrigin" });
export const ScheduleRuleKindSchema = z.enum(SCHEDULE_RULE_KINDS).meta({ id: "ScheduleRuleKind" });
export const ScheduleConditionKindSchema = z.enum(SCHEDULE_CONDITION_KINDS).meta({ id: "ScheduleConditionKind" });
export const SchedulePauseReasonSchema = z.enum(SCHEDULE_PAUSE_REASONS).meta({ id: "SchedulePauseReason" });
export const ScheduleRunOutcomeSchema = z.enum(SCHEDULE_RUN_OUTCOMES).meta({ id: "ScheduleRunOutcome" });

/**
 * When it rings: once at a whole minute within a year, or by a five-field cron in an IANA time zone (required, no
 * default: the workbench pre-fills the browser's zone, ADR-0017 §2).
 */
export const ScheduleRule = z
  .discriminatedUnion("kind", [
    z.strictObject({ kind: ScheduleRuleKindSchema.extract(["ONCE"]), at: z.iso.datetime() }),
    z.strictObject({
      kind: ScheduleRuleKindSchema.extract(["RECURRING"]),
      cron: z.string().min(1).max(200),
      timezone: z.string().min(1).max(100),
    }),
  ])
  .meta({ id: "ScheduleRule" });

/** Submit only while the product's stock (exactly `grade` when given) is below `threshold` (ADR-0017 §2). */
export const ScheduleCondition = z
  .discriminatedUnion("kind", [
    z.strictObject({
      kind: ScheduleConditionKindSchema.extract(["ITEMS_STOCK_BELOW"]),
      product_id: z.string(),
      grade: z.string().optional(),
      threshold: z.int32().min(1),
    }),
  ])
  .meta({ id: "ScheduleCondition" });

/** The Job a schedule submits: a type and its fixed parameters. */
export const ScheduleJob = z
  .strictObject({ type: z.string(), params: z.record(z.string(), z.unknown()) })
  .meta({ id: "ScheduleJob" });

/** S3 / S6 body (S6 replaces the whole definition). */
export const ScheduleInput = z
  .strictObject({
    name: z.string().trim().min(1).max(100),
    rule: ScheduleRule,
    job: ScheduleJob,
    condition: ScheduleCondition.optional(),
  })
  .meta({ id: "ScheduleInput" });

export const Schedule = z
  .strictObject({
    id: z.string(),
    name: z.string(),
    origin: ScheduleOriginSchema,
    rule: ScheduleRule,
    job: ScheduleJob,
    condition: ScheduleCondition.nullable(),
    state: ScheduleStateSchema,
    pause_reason: z.strictObject({ reason: SchedulePauseReasonSchema, detail: z.string().optional() }).nullable(),
    next_run_at: z.iso.datetime().nullable(),
    consecutive_failures: z.int32().min(0),
    /** The latest ring, for the list row. */
    last_run: z
      .strictObject({ outcome: ScheduleRunOutcomeSchema, at: z.iso.datetime(), job: JobSummary.nullable() })
      .nullable(),
    /** System schedules only (ADR-0017 §3): overdue when the last success is older than the third-last due time. */
    health: z
      .strictObject({
        last_round_at: z.iso.datetime().nullable(),
        last_success_at: z.iso.datetime().nullable(),
        overdue: z.boolean(),
      })
      .nullable(),
    created_at: z.iso.datetime(),
    updated_at: z.iso.datetime(),
    actions: z.strictObject({
      edit: ActionState,
      pause: ActionState,
      resume: ActionState,
      trigger: ActionState,
      delete: ActionState,
    }),
  })
  .meta({ id: "Schedule" });

/** One ring of a schedule. */
export const ScheduleRun = z
  .strictObject({
    id: z.string(),
    due_at: z.iso.datetime(),
    outcome: ScheduleRunOutcomeSchema,
    manual: z.boolean(),
    job: JobSummary.nullable(),
    detail: z.string().nullable(),
  })
  .meta({ id: "ScheduleRun" });
