// What the schedules use cases share: their dependencies (the store, the jobs and items services, the registry, the
// audit port, the clock) and the steps every write takes: find the schedule of the game (404) → lock its row → the
// operation's refusal (the same function the `actions` use) → write → audit.
import type { JobEngine } from "@erp4/jobs";
import type { ItemsService } from "@erp4/mod-items";
import { AppError, type Audit, type FrozenRegistry, type Logger, type ObjectRef, type Tx } from "@erp4/platform";
import type { Refusal } from "../domain/rules.ts";
import type { ScheduleRecord, ScheduleStore } from "./ports.ts";

/** The part of the jobs service schedules use. */
export type SchedulesJobs = Pick<JobEngine, "admit" | "validate" | "checkDefinition" | "readJob" | "jobSummaries">;

export interface SchedulesDeps {
  readonly store: ScheduleStore;
  readonly jobs: SchedulesJobs;
  readonly items: Pick<ItemsService, "countStock">;
  readonly registry: Pick<FrozenRegistry, "game" | "games" | "errors">;
  readonly audit: Audit;
  readonly logger: Pick<Logger, "error">;
  readonly newId: () => string;
  /** The clock of the user operations (the scan gets the engine's tick time instead). */
  readonly now: () => Date;
  /** One savepoint of the caller's transaction (the platform's; unit tests give the memory store's). */
  savepoint<T>(tx: Tx, work: () => Promise<T>): Promise<T>;
}

/** GAME_NOT_FOUND when the host does not run the game. */
export function requireGame(deps: Pick<SchedulesDeps, "registry">, gameId: string): void {
  if (deps.registry.game(gameId) === undefined) throw new AppError("GAME_NOT_FOUND", { detail: gameId });
}

export function notFound(scheduleId: string): AppError {
  return new AppError("NOT_FOUND", { detail: `定时 ${scheduleId}` });
}

export function refusalError(refusal: Refusal): AppError {
  return refusal.reason === undefined
    ? new AppError(refusal.code)
    : new AppError(refusal.code, { detail: refusal.reason });
}

export function scheduleRef(schedule: Pick<ScheduleRecord, "id" | "name">): ObjectRef {
  return { kind: "SCHEDULE", id: schedule.id, name: schedule.name };
}

/** The schedule of the game (or platform-level) locked FOR UPDATE; 404 otherwise. */
export async function lockSchedule(
  tx: Tx,
  deps: Pick<SchedulesDeps, "store">,
  gameId: string,
  scheduleId: string,
): Promise<ScheduleRecord> {
  const schedule = await deps.store.lock(tx, gameId, scheduleId);
  if (schedule === undefined) throw notFound(scheduleId);
  return schedule;
}

/** The business fields of a schedule for the audit record. */
export function auditFields(schedule: ScheduleRecord): Record<string, unknown> {
  return {
    name: schedule.name,
    rule:
      schedule.rule.kind === "ONCE"
        ? { kind: "ONCE", at: schedule.rule.at.toISOString() }
        : { kind: "RECURRING", cron: schedule.rule.cron, timezone: schedule.rule.timezone },
    job: schedule.job,
    condition: schedule.condition,
    state: schedule.state,
    pause_reason: schedule.pause_reason,
    next_run_at: schedule.next_run_at?.toISOString() ?? null,
  };
}
