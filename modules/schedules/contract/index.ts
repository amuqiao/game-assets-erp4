// Public contract of the schedules module (pure declarations): its id, errors, resource schemas and the service the
// host wires (ADR-0012 §1, ADR-0017). The engine's minute task calls `scan` once the host hands it over through
// `register({ scanners })` (roadmap M5 step 3); assembly asks `cronProblem` about every system schedule.
import type { Tx } from "@erp4/platform";

export const SCHEDULES_MODULE_ID = "schedules";

export { SCHEDULES_ERRORS, type SchedulesErrorCode } from "./errors.ts";
export {
  SCHEDULE_CONDITION_KINDS,
  SCHEDULE_ORIGINS,
  SCHEDULE_PAUSE_REASONS,
  SCHEDULE_RULE_KINDS,
  SCHEDULE_RUN_OUTCOMES,
  SCHEDULE_STATES,
  Schedule,
  ScheduleCondition,
  type ScheduleConditionKind,
  ScheduleConditionKindSchema,
  ScheduleInput,
  ScheduleJob,
  type ScheduleOrigin,
  ScheduleOriginSchema,
  type SchedulePauseReason,
  SchedulePauseReasonSchema,
  ScheduleRule,
  type ScheduleRuleKind,
  ScheduleRuleKindSchema,
  ScheduleRun,
  type ScheduleRunOutcome,
  ScheduleRunOutcomeSchema,
  type ScheduleState,
  ScheduleStateSchema,
} from "./schemas.ts";

/** The time zone of system schedules that declare none (they are the platform's own): UTC. The host fills it in. */
export const SYSTEM_TIMEZONE = "UTC";

/** A system schedule as the code declares it, one per (game, owner, key): the host expands per-game declarations. */
export interface SystemScheduleRow {
  /** Null for a platform-level schedule (`scope = PLATFORM`). */
  readonly game_id: string | null;
  /** The declaring module or game. */
  readonly owner: string;
  readonly key: string;
  readonly name: string;
  readonly cron: string;
  /** IANA time zone; declarations without one run in UTC (`SYSTEM_TIMEZONE`). */
  readonly timezone: string;
  readonly job: { readonly type: string; readonly params: Readonly<Record<string, unknown>> };
}

/** What a start-up sync changed, by `<game>/<owner>/<key>`. */
export interface SystemSyncReport {
  readonly created: readonly string[];
  readonly updated: readonly string[];
  readonly removed: readonly string[];
}

export interface SchedulesService {
  /**
   * The minute scan (ADR-0017 §1): in the caller's transaction, lock every due row at once, then per row in a savepoint
   * settle its open rings and handle the due ring; `now` is the engine's tick time. A row's error is logged and rolls
   * back that row only. Handed to the engine as a scanner by the host (`register({ scanners })`).
   */
  scan(tx: Tx, now: Date): Promise<void>;
  /**
   * The start-up sync of system schedules (ADR-0017 §1), api process only, in the caller's transaction: upsert the
   * declared rows (paused ones stay paused, an unchanged rule keeps `next_run_at`), delete the undeclared ones.
   */
  syncSystem(tx: Tx, declared: readonly SystemScheduleRow[], now: Date): Promise<SystemSyncReport>;
  /**
   * Why a system schedule's cron cannot be used (not five fields, rejected by the shared croner wrapper, never fires,
   * unknown time zone), or null. Assembly reports every system schedule's problem at once (ADR-0013 §4).
   */
  cronProblem(cron: string, timezone: string | undefined): string | null;
  /**
   * The product's deletion (ADR-0043 §5), in the caller's transaction: every ACTIVE schedule of the game whose stock
   * condition names the product, or whose Job type is one of `jobTypes` (the types bound to it), is paused
   * (`DEFINITION_INVALID`, the reason in its detail) and audited; the user deletes them. Returns their ids.
   */
  pauseForProduct(
    tx: Tx,
    gameId: string,
    product: { readonly id: string; readonly job_types: readonly string[] },
  ): Promise<readonly string[]>;
  /** A product's rename (ADR-0043 §5), in the caller's transaction: stock conditions follow the new id. Returns the schedule ids. */
  renameProduct(
    tx: Tx,
    gameId: string,
    rename: { readonly from: string; readonly to: string },
  ): Promise<readonly string[]>;
}
