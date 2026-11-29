// Ports of the schedules module: the store infrastructure implements (SQL lives there only) and the rows it exchanges.
// Lock order: a schedule row (FOR UPDATE) before anything the ring submits locks (the Job admission's own locks).
import type { Tx } from "@erp4/platform";
import type { SystemScheduleRow } from "../contract/index.ts";
import type { ScheduleOrigin, SchedulePauseReason, ScheduleRunOutcome, ScheduleState } from "../contract/schemas.ts";
import type { RuleValue } from "../domain/rule.ts";

export type { SystemScheduleRow };

export interface StockCondition {
  readonly kind: "ITEMS_STOCK_BELOW";
  readonly product_id: string;
  readonly grade?: string;
  readonly threshold: number;
}

export interface JobDefinition {
  readonly type: string;
  readonly params: Readonly<Record<string, unknown>>;
}

export interface ScheduleRecord {
  readonly id: string;
  /** Null for platform-level system schedules. */
  readonly game_id: string | null;
  readonly origin: ScheduleOrigin;
  readonly owner: string | null;
  readonly key: string | null;
  readonly name: string;
  readonly rule: RuleValue;
  readonly job: JobDefinition;
  readonly condition: StockCondition | null;
  readonly state: ScheduleState;
  readonly pause_reason: SchedulePauseReason | null;
  readonly pause_detail: string | null;
  readonly next_run_at: Date | null;
  readonly counted_from: Date;
  readonly last_round_at: Date | null;
  readonly last_success_at: Date | null;
  readonly last_job_id: string | null;
  readonly created_at: Date;
  readonly updated_at: Date;
}

/** The fields a write changes; `updated_at` is the caller's (the use case's clock). */
export type ScheduleChange = Partial<
  Pick<
    ScheduleRecord,
    | "name"
    | "rule"
    | "job"
    | "condition"
    | "state"
    | "pause_reason"
    | "pause_detail"
    | "next_run_at"
    | "counted_from"
    | "last_round_at"
    | "last_success_at"
    | "last_job_id"
  >
> & { readonly updated_at: Date };

export interface RunRecord {
  readonly id: string;
  readonly schedule_id: string;
  readonly due_at: Date;
  readonly outcome: ScheduleRunOutcome;
  readonly manual: boolean;
  readonly job_id: string | null;
  readonly detail: string | null;
  readonly created_at: Date;
  readonly settled_at: Date | null;
  readonly job_state: string | null;
}

export interface ScheduleListFilter {
  /** Null lists the platform-level schedules (`scope = PLATFORM`). */
  readonly game_id: string | null;
  readonly origins?: readonly ScheduleOrigin[];
  readonly states: readonly ScheduleState[];
  readonly job_types?: readonly string[];
  /** Name contains, case-insensitive. */
  readonly q?: string;
}

export interface ListPlan<F> {
  readonly filter: F;
  /** Fields with `-` for descending; the id breaks ties. */
  readonly sort: readonly string[];
  readonly offset: number;
  readonly limit: number;
}

export interface RunListFilter {
  readonly schedule_id: string;
  readonly outcomes?: readonly ScheduleRunOutcome[];
  readonly due_at_from?: Date;
  readonly due_at_to?: Date;
}

/** How many rings the consecutive-failure count looks at per schedule (it stops at 3 in practice). */
export const FAILURE_WINDOW = 20;

export interface ScheduleStore {
  /** The schedule if it is the game's or platform-level (no lock); malformed ids name none. */
  find(tx: Tx, gameId: string, id: string): Promise<ScheduleRecord | undefined>;
  /** Same, locked FOR UPDATE. */
  lock(tx: Tx, gameId: string, id: string): Promise<ScheduleRecord | undefined>;
  /** A schedule by id alone, without locking (the scan reads the rows it locked). */
  get(tx: Tx, id: string): Promise<ScheduleRecord | undefined>;
  /**
   * The ids of up to `limit` ACTIVE schedules due at `now`, locked FOR UPDATE SKIP LOCKED in (next_run_at, id) order:
   * the scan takes them all at once, outside any savepoint (ADR-0017 §1).
   */
  lockDue(tx: Tx, now: Date, limit: number): Promise<string[]>;
  insert(tx: Tx, record: ScheduleRecord): Promise<void>;
  update(tx: Tx, id: string, change: ScheduleChange): Promise<ScheduleRecord>;
  remove(tx: Tx, id: string): Promise<void>;
  list(tx: Tx, plan: ListPlan<ScheduleListFilter>): Promise<{ rows: ScheduleRecord[]; total: number }>;
  /** Every schedule of the game (configuration checks). */
  ofGame(tx: Tx, gameId: string): Promise<ScheduleRecord[]>;
  /** Every system schedule, locked FOR UPDATE in id order (the start-up sync). */
  lockSystem(tx: Tx): Promise<ScheduleRecord[]>;
  /**
   * Inserts a system schedule unless one with the same (game, owner, key) exists (`ON CONFLICT DO NOTHING` on the
   * partial unique index): concurrent start-ups insert it once. Returns whether this call inserted it.
   */
  insertSystem(tx: Tx, record: ScheduleRecord): Promise<boolean>;
  insertRun(tx: Tx, run: RunRecord): Promise<void>;
  /** Rings with a Job not settled yet, oldest first. */
  unsettledRuns(tx: Tx, scheduleId: string): Promise<RunRecord[]>;
  settleRuns(
    tx: Tx,
    settled: readonly { readonly id: string; readonly settled_at: Date; readonly job_state: string }[],
  ): Promise<void>;
  /** Per schedule, its latest ring (by creation), if any. */
  lastRuns(tx: Tx, scheduleIds: readonly string[]): Promise<Map<string, RunRecord>>;
  /**
   * Per schedule, the rings the consecutive-failure count reads (not manual, created at or after `counted_from`, REJECTED
   * or settled), newest due time first, at most `FAILURE_WINDOW`.
   */
  countedRuns(tx: Tx, scheduleIds: readonly string[]): Promise<Map<string, RunRecord[]>>;
  listRuns(tx: Tx, plan: ListPlan<RunListFilter>): Promise<{ rows: RunRecord[]; total: number }>;
}
