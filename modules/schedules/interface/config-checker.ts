// The schedules configuration checker (Y2; ADR-0017 §2, ADR-0013 §3): a schedule whose Job type is gone, no longer
// public (user schedules) or whose parameters no longer parse is reported as SCHEDULE_DEFINITION_INVALID.
import type { ConfigChecker } from "@erp4/platform";
import { scheduleDefinitionIssues } from "../application/config-check.ts";
import type { SchedulesDeps } from "../application/deps.ts";

export function scheduleDefinitionChecker(deps: Pick<SchedulesDeps, "store" | "jobs" | "registry">): ConfigChecker {
  return { code: "SCHEDULE_DEFINITION_INVALID", check: (tx, gameId) => scheduleDefinitionIssues(tx, deps, gameId) };
}
