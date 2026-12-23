// The schedules module (ADR-0012 §1, ADR-0017): user and system schedules in one table, the minute scan the engine's
// tick calls (handed over by the host through `register({ scanners })`), the start-up sync of system schedules, the
// routes S1–S3, S6–S11 and the configuration checker of definitions that no longer hold. Depends on `jobs`
// (definition checks, submission, Job states), `items` (the stock condition) and `games`.
import type { ItemsService } from "@erp4/mod-items";
import {
  type Audit,
  type Database,
  defineModule,
  type FrozenRegistry,
  type Logger,
  newId,
  savepoint,
  type Tx,
} from "@erp4/platform";
import type { WriteOutcome } from "./application/commands/create-schedule.ts";
import { createSchedule } from "./application/commands/create-schedule.ts";
import { deleteSchedule } from "./application/commands/delete-schedule.ts";
import { pauseSchedule } from "./application/commands/pause-schedule.ts";
import { replaceSchedule } from "./application/commands/replace-schedule.ts";
import { resumeSchedule } from "./application/commands/resume-schedule.ts";
import { triggerSchedule } from "./application/commands/trigger-schedule.ts";
import { requireGame, type SchedulesDeps, type SchedulesJobs } from "./application/deps.ts";
import type { ScheduleStore } from "./application/ports.ts";
import { pauseForProduct, renameProduct } from "./application/product-lifecycle.ts";
import { getSchedule, listRuns, listSchedules } from "./application/queries.ts";
import { scanSchedules } from "./application/scan.ts";
import { syncSystemSchedules } from "./application/sync-system.ts";
import { scheduleView } from "./application/views.ts";
import { SCHEDULES_ERRORS } from "./contract/errors.ts";
import { SCHEDULES_MODULE_ID, type SchedulesService, SYSTEM_TIMEZONE } from "./contract/index.ts";
import { cronProblem } from "./domain/rule.ts";
import { schedulesGameData } from "./infrastructure/game-data.ts";
import { scheduleStore } from "./infrastructure/schedule-store.ts";
import { scheduleDefinitionChecker } from "./interface/config-checker.ts";
import { type SchedulesUseCases, schedulesRoutes } from "./interface/routes.ts";

export interface SchedulesPartsOptions {
  readonly registry: Pick<FrozenRegistry, "game" | "games" | "errors">;
  readonly database: Pick<Database, "transaction">;
  readonly audit: Audit;
  readonly logger: Pick<Logger, "error">;
  readonly jobs: SchedulesJobs;
  readonly items: Pick<ItemsService, "countStock">;
  /** Defaults to the real clock; tests pin it. */
  readonly now?: () => Date;
  /** Defaults to the SQL store (unit tests pass the memory store and its savepoint). */
  readonly store?: ScheduleStore;
  readonly savepoint?: SchedulesDeps["savepoint"];
}

/** The wired parts: dependencies, use cases, the service, routes and the checker (tests use the same wiring). */
export function schedulesParts(options: SchedulesPartsOptions) {
  const deps: SchedulesDeps = {
    store: options.store ?? scheduleStore(),
    jobs: options.jobs,
    items: options.items,
    registry: options.registry,
    audit: options.audit,
    logger: options.logger,
    newId,
    now: options.now ?? (() => new Date()),
    savepoint: options.savepoint ?? savepoint,
  };
  const written = async (tx: Tx, outcome: WriteOutcome) =>
    outcome.kind === "CHECKED"
      ? outcome
      : { kind: "WRITTEN" as const, schedule: await scheduleView(tx, deps, outcome.schedule, deps.now()) };
  const useCases: SchedulesUseCases = {
    requireGame: (gameId) => requireGame(deps, gameId),
    list: (tx, gameId, query) => listSchedules(tx, deps, gameId, query),
    get: (tx, gameId, scheduleId) => getSchedule(tx, deps, gameId, scheduleId),
    create: async (tx, gameId, body, validateOnly) =>
      written(tx, await createSchedule(tx, deps, gameId, body, { validateOnly })),
    replace: async (tx, gameId, scheduleId, body, validateOnly) =>
      written(tx, await replaceSchedule(tx, deps, gameId, scheduleId, body, { validateOnly })),
    remove: (tx, gameId, scheduleId) => deleteSchedule(tx, deps, gameId, scheduleId),
    pause: async (tx, gameId, scheduleId) =>
      scheduleView(tx, deps, await pauseSchedule(tx, deps, gameId, scheduleId), deps.now()),
    resume: async (tx, gameId, scheduleId) =>
      scheduleView(tx, deps, await resumeSchedule(tx, deps, gameId, scheduleId), deps.now()),
    trigger: (tx, gameId, scheduleId, idempotencyKey) => triggerSchedule(tx, deps, gameId, scheduleId, idempotencyKey),
    runs: (tx, gameId, scheduleId, query) => listRuns(tx, deps, gameId, scheduleId, query),
  };
  const service: SchedulesService = {
    scan: (tx, now) => scanSchedules(tx, deps, now),
    syncSystem: (tx, declared, now) => syncSystemSchedules(tx, deps, declared, now),
    cronProblem: (cron, timezone) => cronProblem(cron, timezone ?? SYSTEM_TIMEZONE, deps.now()),
    pauseForProduct: (tx, gameId, product) => pauseForProduct(tx, deps, gameId, product),
    renameProduct: (tx, gameId, rename) => renameProduct(tx, deps, gameId, rename),
  };
  const routes = schedulesRoutes({ database: options.database, useCases });
  return { deps, useCases, service, routes, configChecker: scheduleDefinitionChecker(deps) };
}

export const schedulesModule = defineModule<undefined, SchedulesService>({
  name: SCHEDULES_MODULE_ID,
  depends: ["jobs", "games", "items"],
  errors: SCHEDULES_ERRORS,
  build(ctx) {
    const { service, routes, configChecker } = schedulesParts({
      registry: ctx.registry,
      database: ctx.platform.database,
      audit: ctx.platform.audit,
      logger: ctx.platform.logger,
      jobs: ctx.use<SchedulesJobs>("jobs"),
      items: ctx.use<ItemsService>("items"),
    });
    return { service, routes, configCheckers: [configChecker], gameData: [schedulesGameData()] };
  },
});
