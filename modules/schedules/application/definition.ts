// The Job definition of a schedule (ADR-0017 §1–§2): only the engine's definition check (type, visibility, parameters —
// no admission hook; business checks run at each ring). A user schedule needs a PUBLIC type that is not an object
// action (the engine refuses INTERNAL types from client sources, and the scan submits as SCHEDULE); a system schedule
// may name an INTERNAL type. A game's own types belong to that game only (as POST /jobs). Creating and replacing
// refuse with the endpoint's codes; a stored definition that stopped holding is SCHEDULE_DEFINITION_INVALID (ring,
// trigger, resume, configuration checker) — all from this one judgment.
import { AppError, type FieldError, isAppError } from "@erp4/platform";
import type { ScheduleOrigin } from "../contract/schemas.ts";
import type { SchedulesDeps } from "./deps.ts";
import type { JobDefinition } from "./ports.ts";

/** Why a definition cannot be scheduled: the endpoint's code, a reason, field errors (pointers under `/job`). */
export interface DefinitionIssue {
  readonly code: "SCHEDULE_JOB_TYPE_NOT_SCHEDULABLE" | "VALIDATION_FAILED";
  readonly reason: string;
  readonly errors?: readonly FieldError[];
}

function gameOwning(deps: Pick<SchedulesDeps, "registry">, type: string): string | undefined {
  return deps.registry.games.find((g) => g.jobs.some((j) => j.type === type))?.id;
}

/** The definition check of `job` for a schedule of `origin` in `gameId` (null: platform-level). */
export function definitionIssue(
  deps: Pick<SchedulesDeps, "jobs" | "registry">,
  origin: ScheduleOrigin,
  gameId: string | null,
  job: JobDefinition,
): DefinitionIssue | null {
  const owner = gameOwning(deps, job.type);
  if (owner !== undefined && owner !== gameId)
    return { code: "SCHEDULE_JOB_TYPE_NOT_SCHEDULABLE", reason: `Job 类型 ${job.type} 属于另一个游戏` };
  let checked: ReturnType<SchedulesDeps["jobs"]["checkDefinition"]>;
  try {
    checked = deps.jobs.checkDefinition(job.type, job.params);
  } catch (error) {
    if (!isAppError(error)) throw error;
    if (error.code === "JOB_TYPE_NOT_FOUND")
      return { code: "SCHEDULE_JOB_TYPE_NOT_SCHEDULABLE", reason: `Job 类型 ${job.type} 不存在` };
    if (error.code === "VALIDATION_FAILED")
      return {
        code: "VALIDATION_FAILED",
        reason: `Job 参数不合 ${job.type} 的声明`,
        errors: (error.errors ?? []).map((e) => ({ ...e, pointer: `/job${e.pointer}` })),
      };
    throw error;
  }
  if (checked.kind === "OBJECT_ACTION")
    return { code: "SCHEDULE_JOB_TYPE_NOT_SCHEDULABLE", reason: `${job.type} 是对象动作` };
  if (origin === "USER" && checked.visibility !== "PUBLIC")
    return { code: "SCHEDULE_JOB_TYPE_NOT_SCHEDULABLE", reason: `${job.type} 不是公开类型` };
  return null;
}

/** A stored definition: the reason it no longer holds, or null. */
export function definitionProblem(
  deps: Pick<SchedulesDeps, "jobs" | "registry">,
  schedule: { readonly origin: ScheduleOrigin; readonly game_id: string | null; readonly job: JobDefinition },
): string | null {
  return definitionIssue(deps, schedule.origin, schedule.game_id, schedule.job)?.reason ?? null;
}

/** Creating or replacing: the endpoint's problem for an issue. */
export function definitionError(issue: DefinitionIssue): AppError {
  return issue.errors === undefined
    ? new AppError(issue.code, { detail: issue.reason })
    : new AppError(issue.code, { detail: issue.reason, errors: issue.errors });
}
