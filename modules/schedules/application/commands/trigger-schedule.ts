// S10 (ADR-0040 §2.6, ADR-0017 §4): «立即执行» submits the schedule's Job once, now — no condition, no overlap check,
// never counted towards consecutive failures; allowed while paused (R3), state unchanged. The Job is admitted as
// `source = SCHEDULE` with `source_ref = { SCHEDULE, id }` and the request's id; a `manual = true` ring records it, so
// the scan counts it as running (no overlap whichever comes first). The schedule row is locked first: a trigger and a
// scan of the same schedule are serialised. A same-key replay answers before the state refusal (ADR-0014 §3) and
// records nothing new.
import type { JobView } from "@erp4/jobs";
import { AppError, requireContext, type Tx } from "@erp4/platform";
import { triggerRefusal } from "../../domain/rules.ts";
import { lockSchedule, refusalError, requireGame, type SchedulesDeps, scheduleRef } from "../deps.ts";
import { factsOf } from "../views.ts";

export interface Triggered {
  readonly job: JobView;
  readonly replayed: boolean;
}

export async function triggerSchedule(
  tx: Tx,
  deps: SchedulesDeps,
  gameId: string,
  scheduleId: string,
  idempotencyKey: string | undefined,
): Promise<Triggered> {
  requireGame(deps, gameId);
  const now = deps.now();
  const schedule = await lockSchedule(tx, deps, gameId, scheduleId);
  const facts = factsOf(deps, schedule);
  // A definition that no longer holds refuses first: the engine would refuse a vanished type before any replay too.
  if (facts.definitionProblem !== null)
    throw new AppError("SCHEDULE_DEFINITION_INVALID", { detail: facts.definitionProblem });
  const context = requireContext();
  const admitted = await deps.jobs.admit(tx, {
    game_id: schedule.game_id,
    type: schedule.job.type,
    params: schedule.job.params,
    source: "SCHEDULE",
    source_ref: { kind: "SCHEDULE", id: schedule.id },
    request_id: context.request_id,
    ...(idempotencyKey === undefined ? {} : { idempotency_key: idempotencyKey }),
    precheck: async () => {
      const refusal = triggerRefusal(facts);
      if (refusal !== null) throw refusalError(refusal);
    },
  });
  if (!admitted.replayed) {
    await deps.store.insertRun(tx, {
      id: deps.newId(),
      schedule_id: schedule.id,
      due_at: now,
      outcome: "SUBMITTED",
      manual: true,
      job_id: admitted.job.id,
      detail: null,
      created_at: now,
      settled_at: null,
      job_state: null,
    });
    await deps.store.update(tx, schedule.id, { last_job_id: admitted.job.id, updated_at: now });
    await deps.audit.record(tx, {
      object: scheduleRef(schedule),
      action: "SCHEDULE_TRIGGER",
      after: { job_id: admitted.job.id, job_type: schedule.job.type },
    });
  }
  const job = await deps.jobs.readJob(tx, admitted.job.id);
  if (job === undefined) throw new Error(`Job ${admitted.job.id} vanished after admission`);
  return { job, replayed: admitted.replayed };
}
