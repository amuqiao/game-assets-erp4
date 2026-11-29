// The schedules module (ADR-0012 §1, ADR-0017): user and system schedules in one table, the minute scan the engine's
// tick calls (handed over by the host through `register({ scanners })`), the routes S1–S3, S6–S11 and the
// configuration checker of definitions that no longer hold. Depends on `jobs` (definition checks, submission, Job
// states), `items` (the stock condition) and `games`. The behaviour arrives with M5 2A; the contract is written now.
import { defineModule } from "@erp4/platform";
import { SCHEDULES_ERRORS } from "./contract/errors.ts";
import { SCHEDULES_MODULE_ID, type SchedulesService } from "./contract/index.ts";
import { cronProblem, SYSTEM_TIMEZONE } from "./domain/rule.ts";
import { scheduleDefinitionChecker } from "./interface/config-checker.ts";
import { schedulesRoutes } from "./interface/routes.ts";

function notImplemented(block: string): never {
  throw new Error(`Not implemented: M5 ${block}`);
}

export const schedulesModule = defineModule<undefined, SchedulesService>({
  name: SCHEDULES_MODULE_ID,
  depends: ["jobs", "games", "items"],
  errors: SCHEDULES_ERRORS,
  build() {
    const service: SchedulesService = {
      scan: async () => notImplemented("2A"),
      cronProblem: (cron, timezone) => cronProblem(cron, timezone ?? SYSTEM_TIMEZONE, new Date()),
    };
    return { service, routes: schedulesRoutes(), configCheckers: [scheduleDefinitionChecker()] };
  },
});
