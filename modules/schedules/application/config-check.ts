// The schedules configuration check (Y2; ADR-0017 §2, ADR-0013 §3): every schedule of the game that can still ring —
// not DONE or EXPIRED — whose Job definition no longer holds (type gone, no longer public for a user schedule,
// parameters no longer parsing). The same judgment pauses it at its next ring and refuses `:resume` / `:trigger`.
import type { ConfigIssue, Tx } from "@erp4/platform";
import { definitionProblem } from "./definition.ts";
import { requireGame, type SchedulesDeps, scheduleRef } from "./deps.ts";

export async function scheduleDefinitionIssues(
  tx: Tx,
  deps: Pick<SchedulesDeps, "store" | "jobs" | "registry">,
  gameId: string,
): Promise<ConfigIssue[]> {
  requireGame(deps, gameId);
  const title = deps.registry.errors.get("SCHEDULE_DEFINITION_INVALID")?.title;
  if (title === undefined) throw new Error("SCHEDULE_DEFINITION_INVALID is not registered");
  const schedules = await deps.store.ofGame(tx, gameId);
  return schedules.flatMap((schedule) => {
    if (schedule.state === "DONE" || schedule.state === "EXPIRED") return [];
    const problem = definitionProblem(deps, schedule);
    return problem === null
      ? []
      : [{ title, detail: `「${schedule.name}」：${problem}`, object: scheduleRef(schedule) }];
  });
}
