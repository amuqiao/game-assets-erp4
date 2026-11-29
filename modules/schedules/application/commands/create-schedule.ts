// S3 (ADR-0040 §2.6, ADR-0017): a user schedule of the game, ACTIVE from now on (`next_run_at` from now,
// `counted_from = now`); `validate_only` runs the same checks and writes nothing.
import type { Tx } from "@erp4/platform";
import { nextDue } from "../../domain/rule.ts";
import { auditFields, requireGame, type SchedulesDeps, scheduleRef } from "../deps.ts";
import type { ScheduleRecord } from "../ports.ts";
import { checkDefinitionInput, definitionOf, type ScheduleInputBody } from "./definition-input.ts";

export type WriteOutcome =
  | { readonly kind: "CHECKED" }
  | { readonly kind: "WRITTEN"; readonly schedule: ScheduleRecord };

export async function createSchedule(
  tx: Tx,
  deps: SchedulesDeps,
  gameId: string,
  body: ScheduleInputBody,
  options: { readonly validateOnly: boolean },
): Promise<WriteOutcome> {
  requireGame(deps, gameId);
  const now = deps.now();
  const definition = definitionOf(body);
  await checkDefinitionInput(tx, deps, gameId, definition, now);
  if (options.validateOnly) return { kind: "CHECKED" };
  const schedule: ScheduleRecord = {
    id: deps.newId(),
    game_id: gameId,
    origin: "USER",
    owner: null,
    key: null,
    ...definition,
    state: "ACTIVE",
    pause_reason: null,
    pause_detail: null,
    next_run_at: nextDue(definition.rule, now),
    counted_from: now,
    last_round_at: null,
    last_success_at: null,
    last_job_id: null,
    created_at: now,
    updated_at: now,
  };
  await deps.store.insert(tx, schedule);
  await deps.audit.record(tx, {
    object: scheduleRef(schedule),
    action: "SCHEDULE_CREATE",
    after: auditFields(schedule),
  });
  return { kind: "WRITTEN", schedule };
}
