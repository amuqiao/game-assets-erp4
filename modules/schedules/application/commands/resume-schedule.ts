// S9 (ADR-0040 §2.6, ADR-0017 §2): resumes a paused schedule whose definition still holds. The next due time is
// computed from now (a one-off rule keeps its instant: past it, the next scan expires it); `counted_from = now` clears
// the consecutive-failure count.
import type { Tx } from "@erp4/platform";
import { nextDue } from "../../domain/rule.ts";
import { resumeRefusal } from "../../domain/rules.ts";
import { auditFields, lockSchedule, refusalError, requireGame, type SchedulesDeps, scheduleRef } from "../deps.ts";
import type { ScheduleRecord } from "../ports.ts";
import { factsOf } from "../views.ts";

export async function resumeSchedule(
  tx: Tx,
  deps: SchedulesDeps,
  gameId: string,
  scheduleId: string,
): Promise<ScheduleRecord> {
  requireGame(deps, gameId);
  const now = deps.now();
  const schedule = await lockSchedule(tx, deps, gameId, scheduleId);
  const refusal = resumeRefusal(factsOf(deps, schedule));
  if (refusal !== null) throw refusalError(refusal);
  const resumed = await deps.store.update(tx, schedule.id, {
    state: "ACTIVE",
    pause_reason: null,
    pause_detail: null,
    next_run_at: nextDue(schedule.rule, now),
    counted_from: now,
    updated_at: now,
  });
  await deps.audit.record(tx, {
    object: scheduleRef(resumed),
    action: "SCHEDULE_RESUME",
    before: auditFields(schedule),
    after: auditFields(resumed),
  });
  return resumed;
}
