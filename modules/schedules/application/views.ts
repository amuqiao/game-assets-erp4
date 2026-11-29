// Schedule representations (ADR-0040 §2.6): `Schedule` with its latest ring, the consecutive-failure count, the health
// of system schedules and `actions` (the same refusal functions the use cases throw with, ADR-0010), and `ScheduleRun`.
// A page is read with a fixed number of queries: latest rings, counted rings and the Jobs in brief, each in one batch.
import type { JobSummaryView } from "@erp4/jobs";
import type { ActionState, ErrorRegistry, Tx } from "@erp4/platform";
import type { z } from "zod";
import type { Schedule, ScheduleRun } from "../contract/schemas.ts";
import { consecutiveFailures } from "../domain/failures.ts";
import { healthOf } from "../domain/health.ts";
import {
  deleteRefusal,
  editRefusal,
  pauseRefusal,
  type Refusal,
  resumeRefusal,
  type ScheduleFacts,
  triggerRefusal,
} from "../domain/rules.ts";
import { definitionProblem } from "./definition.ts";
import type { SchedulesDeps } from "./deps.ts";
import type { RunRecord, ScheduleRecord } from "./ports.ts";

export type ScheduleBody = z.output<typeof Schedule>;
export type ScheduleRunBody = z.output<typeof ScheduleRun>;
type JobSummaryBody = NonNullable<ScheduleRunBody["job"]>;

export function actionState(errors: ErrorRegistry, refusal: Refusal | null): ActionState {
  if (refusal === null) return { allowed: true };
  const definition = errors.get(refusal.code);
  if (definition === undefined) throw new Error(`Action reason ${refusal.code} is not a registered error code`);
  return { allowed: false, reason_code: refusal.code, reason: refusal.reason ?? definition.title };
}

export function factsOf(deps: Pick<SchedulesDeps, "jobs" | "registry">, schedule: ScheduleRecord): ScheduleFacts {
  return { origin: schedule.origin, state: schedule.state, definitionProblem: definitionProblem(deps, schedule) };
}

function jobSummary(view: JobSummaryView): JobSummaryBody {
  return {
    id: view.id,
    type: view.type,
    state: view.state,
    created_at: view.created_at.toISOString(),
    finished_at: view.finished_at?.toISOString() ?? null,
    failure: view.failure,
  };
}

/** A ring's Job in brief; a Job id the engine does not know is a broken invariant (Jobs are never deleted). */
function jobOf(jobs: ReadonlyMap<string, JobSummaryView>, jobId: string | null): JobSummaryBody | null {
  if (jobId === null) return null;
  const view = jobs.get(jobId);
  if (view === undefined) throw new Error(`Job ${jobId} of a schedule ring does not exist`);
  return jobSummary(view);
}

const ruleBody = (schedule: ScheduleRecord): ScheduleBody["rule"] =>
  schedule.rule.kind === "ONCE"
    ? { kind: "ONCE", at: schedule.rule.at.toISOString() }
    : { kind: "RECURRING", cron: schedule.rule.cron, timezone: schedule.rule.timezone };

export function scheduleBody(
  deps: Pick<SchedulesDeps, "jobs" | "registry">,
  schedule: ScheduleRecord,
  extra: {
    readonly lastRun: RunRecord | undefined;
    readonly counted: readonly RunRecord[];
    readonly jobs: ReadonlyMap<string, JobSummaryView>;
    readonly now: Date;
  },
): ScheduleBody {
  const facts = factsOf(deps, schedule);
  const errors = deps.registry.errors;
  const health =
    schedule.origin === "SYSTEM"
      ? healthOf(
          {
            rule: schedule.rule,
            state: schedule.state,
            last_round_at: schedule.last_round_at,
            last_success_at: schedule.last_success_at,
            created_at: schedule.created_at,
          },
          extra.now,
        )
      : null;
  return {
    id: schedule.id,
    name: schedule.name,
    origin: schedule.origin,
    rule: ruleBody(schedule),
    job: { type: schedule.job.type, params: { ...schedule.job.params } },
    condition: schedule.condition === null ? null : { ...schedule.condition },
    state: schedule.state,
    pause_reason:
      schedule.pause_reason === null
        ? null
        : {
            reason: schedule.pause_reason,
            ...(schedule.pause_detail === null ? {} : { detail: schedule.pause_detail }),
          },
    next_run_at: schedule.next_run_at?.toISOString() ?? null,
    consecutive_failures: consecutiveFailures(extra.counted),
    last_run:
      extra.lastRun === undefined
        ? null
        : {
            outcome: extra.lastRun.outcome,
            at: extra.lastRun.created_at.toISOString(),
            job: jobOf(extra.jobs, extra.lastRun.job_id),
          },
    health:
      health === null
        ? null
        : {
            last_round_at: health.last_round_at?.toISOString() ?? null,
            last_success_at: health.last_success_at?.toISOString() ?? null,
            overdue: health.overdue,
          },
    created_at: schedule.created_at.toISOString(),
    updated_at: schedule.updated_at.toISOString(),
    actions: {
      edit: actionState(errors, editRefusal(facts)),
      pause: actionState(errors, pauseRefusal(facts)),
      resume: actionState(errors, resumeRefusal(facts)),
      trigger: actionState(errors, triggerRefusal(facts)),
      delete: actionState(errors, deleteRefusal(facts)),
    },
  };
}

async function jobsById(tx: Tx, deps: Pick<SchedulesDeps, "jobs">, ids: readonly (string | null)[]) {
  const wanted = ids.filter((id): id is string => id !== null);
  return new Map((await deps.jobs.jobSummaries(tx, wanted)).map((j) => [j.id, j]));
}

/** The representations of `schedules`, in order, with a fixed number of queries. */
export async function scheduleBodies(
  tx: Tx,
  deps: Pick<SchedulesDeps, "store" | "jobs" | "registry">,
  schedules: readonly ScheduleRecord[],
  now: Date,
): Promise<ScheduleBody[]> {
  const ids = schedules.map((s) => s.id);
  const lastRuns = await deps.store.lastRuns(tx, ids);
  const counted = await deps.store.countedRuns(tx, ids);
  const jobs = await jobsById(
    tx,
    deps,
    [...lastRuns.values()].map((r) => r.job_id),
  );
  return schedules.map((schedule) =>
    scheduleBody(deps, schedule, {
      lastRun: lastRuns.get(schedule.id),
      counted: counted.get(schedule.id) ?? [],
      jobs,
      now,
    }),
  );
}

export async function scheduleView(
  tx: Tx,
  deps: Pick<SchedulesDeps, "store" | "jobs" | "registry">,
  schedule: ScheduleRecord,
  now: Date,
): Promise<ScheduleBody> {
  const [body] = await scheduleBodies(tx, deps, [schedule], now);
  if (body === undefined) throw new Error(`Schedule ${schedule.id} has no representation`);
  return body;
}

export async function runBodies(
  tx: Tx,
  deps: Pick<SchedulesDeps, "jobs">,
  runs: readonly RunRecord[],
): Promise<ScheduleRunBody[]> {
  const jobs = await jobsById(
    tx,
    deps,
    runs.map((r) => r.job_id),
  );
  return runs.map((run) => ({
    id: run.id,
    due_at: run.due_at.toISOString(),
    outcome: run.outcome,
    manual: run.manual,
    job: jobOf(jobs, run.job_id),
    detail: run.detail,
  }));
}
