// S6 (ADR-0040 §2.6, ADR-0017 §2): replaces a user schedule's whole definition. An ACTIVE schedule rings next by the
// new rule from now; a PAUSED one stays paused (resume it after fixing what paused it); `counted_from` restarts, so
// earlier rings no longer count towards consecutive failures. `validate_only` checks under the same lock, writes nothing.
import type { Tx } from "@erp4/platform";
import { nextDue } from "../../domain/rule.ts";
import { editRefusal } from "../../domain/rules.ts";
import { auditFields, lockSchedule, refusalError, requireGame, type SchedulesDeps, scheduleRef } from "../deps.ts";
import { factsOf } from "../views.ts";
import type { WriteOutcome } from "./create-schedule.ts";
import { checkDefinitionInput, definitionOf, type ScheduleInputBody } from "./definition-input.ts";

export async function replaceSchedule(
  tx: Tx,
  deps: SchedulesDeps,
  gameId: string,
  scheduleId: string,
  body: ScheduleInputBody,
  options: { readonly validateOnly: boolean },
): Promise<WriteOutcome> {
  requireGame(deps, gameId);
  const now = deps.now();
  const schedule = await lockSchedule(tx, deps, gameId, scheduleId);
  const refusal = editRefusal(factsOf(deps, schedule));
  if (refusal !== null) throw refusalError(refusal);
  const definition = definitionOf(body);
  await checkDefinitionInput(tx, deps, gameId, definition, now);
  if (options.validateOnly) return { kind: "CHECKED" };
  const replaced = await deps.store.update(tx, schedule.id, {
    ...definition,
    ...(schedule.state === "ACTIVE" ? { next_run_at: nextDue(definition.rule, now) } : {}),
    counted_from: now,
    updated_at: now,
  });
  await deps.audit.record(tx, {
    object: scheduleRef(replaced),
    action: "SCHEDULE_UPDATE",
    before: auditFields(schedule),
    after: auditFields(replaced),
  });
  return { kind: "WRITTEN", schedule: replaced };
}
