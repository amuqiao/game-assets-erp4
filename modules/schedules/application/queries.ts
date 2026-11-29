// S1, S2, S11 (ADR-0040 §2.6): the schedules of a game (or the platform-level ones), one schedule, and its rings.
// A schedule path under a game reaches that game's schedules and the platform-level ones (as Jobs do).
import { type Page, pageOffset, pageResult, type Tx } from "@erp4/platform";
import type { ScheduleOrigin, ScheduleRunOutcome, ScheduleState } from "../contract/schemas.ts";
import { notFound, requireGame, type SchedulesDeps } from "./deps.ts";
import { runBodies, type ScheduleBody, type ScheduleRunBody, scheduleBodies, scheduleView } from "./views.ts";

export interface ScheduleListInput {
  readonly scope: "GAME" | "PLATFORM";
  readonly origin?: readonly ScheduleOrigin[] | undefined;
  /** Absent: every state but DONE (ADR-0040 S1). */
  readonly state?: readonly ScheduleState[] | undefined;
  readonly job_type?: readonly string[] | undefined;
  readonly q?: string | undefined;
  readonly sort?: readonly string[] | undefined;
  readonly page: number;
  readonly page_size: number;
}

export interface RunListInput {
  readonly outcome?: readonly ScheduleRunOutcome[] | undefined;
  readonly due_at_from?: string | undefined;
  readonly due_at_to?: string | undefined;
  readonly sort?: readonly string[] | undefined;
  readonly page: number;
  readonly page_size: number;
}

const DEFAULT_STATES: readonly ScheduleState[] = ["ACTIVE", "PAUSED", "EXPIRED"];
/** The page's order when none is asked for: next due first (paused and finished last), newest first among them. */
const DEFAULT_SORT = ["next_run_at", "-created_at"];

export async function listSchedules(
  tx: Tx,
  deps: Pick<SchedulesDeps, "store" | "jobs" | "registry" | "now">,
  gameId: string,
  input: ScheduleListInput,
): Promise<Page<ScheduleBody>> {
  requireGame(deps, gameId);
  const { rows, total } = await deps.store.list(tx, {
    filter: {
      game_id: input.scope === "PLATFORM" ? null : gameId,
      states: input.state ?? DEFAULT_STATES,
      ...(input.origin === undefined ? {} : { origins: input.origin }),
      ...(input.job_type === undefined ? {} : { job_types: input.job_type }),
      ...(input.q === undefined ? {} : { q: input.q }),
    },
    sort: input.sort ?? DEFAULT_SORT,
    offset: pageOffset(input),
    limit: input.page_size,
  });
  return pageResult(await scheduleBodies(tx, deps, rows, deps.now()), total, input);
}

export async function getSchedule(
  tx: Tx,
  deps: Pick<SchedulesDeps, "store" | "jobs" | "registry" | "now">,
  gameId: string,
  scheduleId: string,
): Promise<ScheduleBody> {
  requireGame(deps, gameId);
  const schedule = await deps.store.find(tx, gameId, scheduleId);
  if (schedule === undefined) throw notFound(scheduleId);
  return scheduleView(tx, deps, schedule, deps.now());
}

export async function listRuns(
  tx: Tx,
  deps: Pick<SchedulesDeps, "store" | "jobs" | "registry">,
  gameId: string,
  scheduleId: string,
  input: RunListInput,
): Promise<Page<ScheduleRunBody>> {
  requireGame(deps, gameId);
  const schedule = await deps.store.find(tx, gameId, scheduleId);
  if (schedule === undefined) throw notFound(scheduleId);
  const { rows, total } = await deps.store.listRuns(tx, {
    filter: {
      schedule_id: schedule.id,
      ...(input.outcome === undefined ? {} : { outcomes: input.outcome }),
      ...(input.due_at_from === undefined ? {} : { due_at_from: new Date(input.due_at_from) }),
      ...(input.due_at_to === undefined ? {} : { due_at_to: new Date(input.due_at_to) }),
    },
    sort: input.sort ?? ["-due_at"],
    offset: pageOffset(input),
    limit: input.page_size,
  });
  return pageResult(await runBodies(tx, deps, rows), total, input);
}
