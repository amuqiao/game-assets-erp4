// S7 (ADR-0040 §2.6): deletes a user schedule; its rings go with it (cascade), its Jobs stay findable by
// `source_ref_id`. System schedules are read-only.
import type { Tx } from "@erp4/platform";
import { deleteRefusal } from "../../domain/rules.ts";
import { auditFields, lockSchedule, refusalError, requireGame, type SchedulesDeps, scheduleRef } from "../deps.ts";
import { factsOf } from "../views.ts";

export async function deleteSchedule(tx: Tx, deps: SchedulesDeps, gameId: string, scheduleId: string): Promise<void> {
  requireGame(deps, gameId);
  const schedule = await lockSchedule(tx, deps, gameId, scheduleId);
  const refusal = deleteRefusal(factsOf(deps, schedule));
  if (refusal !== null) throw refusalError(refusal);
  await deps.store.remove(tx, schedule.id);
  await deps.audit.record(tx, {
    object: scheduleRef(schedule),
    action: "SCHEDULE_DELETE",
    before: auditFields(schedule),
  });
}
