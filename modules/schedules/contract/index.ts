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

export interface SchedulesService {
  /**
   * The minute scan (ADR-0017 §1): in the caller's transaction, settle each due schedule's open rings, then handle the
   * due ring; `now` is the engine's tick time. M5 2A.
   */
  scan(tx: Tx, now: Date): Promise<void>;
  /**
   * Why a system schedule's cron cannot be used (not five fields, rejected by the shared croner wrapper, never fires,
   * unknown time zone), or null. Assembly reports every system schedule's problem at once (ADR-0013 §4).
   */
  cronProblem(cron: string, timezone: string | undefined): string | null;
}
