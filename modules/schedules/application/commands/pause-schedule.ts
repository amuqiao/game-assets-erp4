// S8 (ADR-0040 §2.6): pauses by hand (`MANUAL`); no next due time while paused. System schedules may be paused.
import type { Tx } from "@erp4/platform";
import { pauseRefusal } from "../../domain/rules.ts";
import { auditFields, lockSchedule, refusalError, requireGame, type SchedulesDeps, scheduleRef } from "../deps.ts";
import type { ScheduleRecord } from "../ports.ts";
import { factsOf } from "../views.ts";

export async function pauseSchedule(
  tx: Tx,
  deps: SchedulesDeps,
  gameId: string,
  scheduleId: string,
): Promise<ScheduleRecord> {
  requireGame(deps, gameId);
  const schedule = await lockSchedule(tx, deps, gameId, scheduleId);
  const refusal = pauseRefusal(factsOf(deps, schedule));
  if (refusal !== null) throw refusalError(refusal);
  const paused = await deps.store.update(tx, schedule.id, {
    state: "PAUSED",
    pause_reason: "MANUAL",
    pause_detail: null,
    next_run_at: null,
    updated_at: deps.now(),
  });
  await deps.audit.record(tx, {
    object: scheduleRef(paused),
    action: "SCHEDULE_PAUSE",
    before: auditFields(schedule),
    after: auditFields(paused),
  });
  return paused;
}
