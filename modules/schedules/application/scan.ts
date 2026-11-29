// The minute scan (ADR-0017 §1 「扫描的事务形状」), in the engine tick's transaction with the tick's `now`:
// 1. outside any savepoint, lock every due ACTIVE row at once (FOR UPDATE SKIP LOCKED): rows a trigger, edit or pause
//    holds are left to the next minute, and a failed row stays locked by this transaction — never picked twice;
// 2. each row in its own savepoint and context (`request_id = schedule:<id>:<due ISO>`, `source = SCHEDULE`): an error
//    rolls back that row only and is logged; the row is retried next minute (missed by then if past the grace period);
// 3. per row: settle its open rings first (Job states read through the jobs service; the engine never calls back),
//    then let the decision table answer this due time; the ring record, the row's transition and the Job are written
//    in the same savepoint. The submission's key `schedule:<id>:<due ISO>` makes any replay find the same Job.
import { isTerminal } from "@erp4/jobs";
import { isAppError, runInContext, type Tx } from "@erp4/platform";
import { consecutiveFailures } from "../domain/failures.ts";
import { afterSubmission, type ConditionResult, decideRing, type RingRecord, type Submission } from "../domain/ring.ts";
import { nextDue } from "../domain/rule.ts";
import { evaluateCondition, reasonOf } from "./condition.ts";
import { definitionProblem } from "./definition.ts";
import type { SchedulesDeps } from "./deps.ts";
import type { ScheduleChange, ScheduleRecord } from "./ports.ts";

/** Rows one scan takes at most; the rest wait for the next minute. */
export const SCAN_LIMIT = 500;

/** The submission key and request id of a ring (`schedule:` is reserved for it, ADR-0017 §1). */
export function ringKey(scheduleId: string, due: Date): string {
  return `schedule:${scheduleId}:${due.toISOString()}`;
}

export async function scanSchedules(tx: Tx, deps: SchedulesDeps, now: Date): Promise<void> {
  const ids = await deps.store.lockDue(tx, now, SCAN_LIMIT);
  for (const id of ids) {
    try {
      await deps.savepoint(tx, () => ring(tx, deps, id, now));
    } catch (error) {
      deps.logger.error({ event: "schedules.ring_failed", schedule_id: id, err: error }, "schedule ring failed");
    }
  }
}

/** Settles the schedule's rings whose Job finished; returns whether a Job of an open ring is still running. */
async function settle(tx: Tx, deps: SchedulesDeps, schedule: ScheduleRecord, now: Date): Promise<{ running: boolean }> {
  const open = await deps.store.unsettledRuns(tx, schedule.id);
  if (open.length === 0) return { running: false };
  const jobs = new Map(
    (
      await deps.jobs.jobSummaries(
        tx,
        open.map((r) => r.job_id as string),
      )
    ).map((j) => [j.id, j]),
  );
  const settled: { id: string; settled_at: Date; job_state: string }[] = [];
  let running = false;
  let lastSuccess: Date | null = null;
  for (const run of open) {
    const job = jobs.get(run.job_id as string);
    if (job === undefined) throw new Error(`Job ${run.job_id} of ring ${run.id} does not exist`);
    if (!isTerminal(job.state)) {
      running = true;
      continue;
    }
    settled.push({ id: run.id, settled_at: now, job_state: job.state });
    if (
      job.state === "SUCCEEDED" &&
      job.finished_at !== null &&
      (lastSuccess === null || job.finished_at > lastSuccess)
    )
      lastSuccess = job.finished_at;
  }
  await deps.store.settleRuns(tx, settled);
  if (lastSuccess !== null && (schedule.last_success_at === null || lastSuccess > schedule.last_success_at))
    await deps.store.update(tx, schedule.id, { last_success_at: lastSuccess, updated_at: now });
  return { running };
}

async function failuresOf(tx: Tx, deps: SchedulesDeps, scheduleId: string): Promise<number> {
  return consecutiveFailures((await deps.store.countedRuns(tx, [scheduleId])).get(scheduleId) ?? []);
}

/** Admits the ring's Job in a savepoint of its own: a refusal leaves nothing of the admission behind. */
async function submit(
  tx: Tx,
  deps: SchedulesDeps,
  schedule: ScheduleRecord,
  due: Date,
): Promise<{ submission: Submission; jobId: string | null }> {
  const key = ringKey(schedule.id, due);
  try {
    const admitted = await deps.savepoint(tx, () =>
      deps.jobs.admit(tx, {
        game_id: schedule.game_id,
        type: schedule.job.type,
        params: schedule.job.params,
        idempotency_key: key,
        source: "SCHEDULE",
        source_ref: { kind: "SCHEDULE", id: schedule.id },
        request_id: key,
      }),
    );
    return { submission: { kind: "SUBMITTED", replayed: admitted.replayed }, jobId: admitted.job.id };
  } catch (error) {
    if (!isAppError(error)) throw error;
    return { submission: { kind: "REJECTED", code: error.code, detail: reasonOf(deps, error) }, jobId: null };
  }
}

/** The row change of a ring's transition. */
function transitionChange(schedule: ScheduleRecord, decision: RingRecord, now: Date): ScheduleChange {
  const transition = decision.transition;
  if (transition.kind === "ADVANCE") return { next_run_at: nextDue(schedule.rule, now), updated_at: now };
  if (transition.kind === "FINISH") return { state: transition.state, next_run_at: null, updated_at: now };
  return {
    state: "PAUSED",
    pause_reason: transition.reason,
    pause_detail: transition.detail,
    next_run_at: null,
    updated_at: now,
  };
}

async function ring(tx: Tx, deps: SchedulesDeps, scheduleId: string, now: Date): Promise<void> {
  const locked = await deps.store.get(tx, scheduleId);
  if (locked === undefined || locked.next_run_at === null)
    throw new Error(`Due schedule ${scheduleId} vanished or lost its due time under the scan's lock`);
  const due = locked.next_run_at;
  const key = ringKey(locked.id, due);
  await runInContext(
    { request_id: key, source: "SCHEDULE", ...(locked.game_id === null ? {} : { game_id: locked.game_id }) },
    async () => {
      const { running } = await settle(tx, deps, locked, now);
      const failures = await failuresOf(tx, deps, locked.id);
      const facts = {
        rule: locked.rule,
        due,
        now,
        failures,
        definitionProblem: definitionProblem(deps, locked),
        running,
        hasCondition: locked.condition !== null,
      };
      let decision = decideRing(facts);
      if (decision.kind === "NEED_CONDITION") {
        if (locked.condition === null) throw new Error("The decision table asked for a condition the schedule lacks");
        const condition: ConditionResult = await evaluateCondition(tx, deps, locked.game_id, locked.condition);
        decision = decideRing({ ...facts, condition });
      }
      let jobId: string | null = null;
      if (decision.kind === "SUBMIT") {
        const submitted = await submit(tx, deps, locked, due);
        jobId = submitted.jobId;
        decision = afterSubmission(locked.rule, submitted.submission, failures);
      }
      if (decision.kind !== "RECORD") throw new Error(`Unexpected ring decision ${decision.kind}`);
      await deps.store.insertRun(tx, {
        id: deps.newId(),
        schedule_id: locked.id,
        due_at: due,
        outcome: decision.outcome,
        manual: false,
        job_id: jobId,
        detail: decision.detail,
        created_at: now,
        settled_at: null,
        job_state: null,
      });
      await deps.store.update(tx, locked.id, {
        ...transitionChange(locked, decision, now),
        last_round_at: now,
        ...(jobId === null ? {} : { last_job_id: jobId }),
      });
    },
  );
}
