// System schedules in the host (ADR-0017 §1, §3; ADR-0013 §4): the module and game declarations expanded into the rows
// the schedules module syncs (a `GAME` declaration once per game, a `PLATFORM` one once with no game, the time zone
// filled with UTC when undeclared), their crons judged by the module's croner wrapper at assembly, and the module's
// scan handed to the engine's minute task. The host asks the schedules service, never its internals.
import type { MaintenanceScanner } from "@erp4/jobs";
import { type SchedulesService, SYSTEM_TIMEZONE, type SystemScheduleRow } from "@erp4/mod-schedules";
import type { Assembled } from "./assembly/assemble.ts";

function schedulesOf(assembled: Assembled): SchedulesService | undefined {
  return assembled.services.get("schedules") as SchedulesService | undefined;
}

/**
 * Every declared system schedule, one row per (game, owner, key): modules own theirs by module name, games by game id.
 * Rows come in declaration order (modules in build order, then games).
 */
export function systemScheduleRows(assembled: Assembled): SystemScheduleRow[] {
  const games = assembled.registry.games;
  const fromModules = assembled.schedules.flatMap(({ module, value }) =>
    (value.scope === "PLATFORM" ? [null] : games.map((g) => g.id)).map((gameId) => ({
      game_id: gameId,
      owner: module,
      key: value.key,
      name: value.name,
      cron: value.cron,
      timezone: value.timezone ?? SYSTEM_TIMEZONE,
      job: value.job,
    })),
  );
  const fromGames = games.flatMap((game) =>
    (game.schedules ?? []).map((value) => ({
      game_id: game.id,
      owner: game.id,
      key: value.key,
      name: value.name,
      cron: value.cron,
      timezone: value.timezone ?? SYSTEM_TIMEZONE,
      job: value.job,
    })),
  );
  return [...fromModules, ...fromGames];
}

/** Every system schedule whose cron the schedules module rejects, at once (none when the module is not assembled). */
export function systemScheduleProblems(assembled: Assembled): string[] {
  const schedules = schedulesOf(assembled);
  if (schedules === undefined) return [];
  const declared = [
    ...assembled.schedules.map((s) => ({ owner: s.owner, ...s.value })),
    ...assembled.registry.games.flatMap((game) =>
      (game.schedules ?? []).map((s) => ({ owner: `game ${game.id}`, ...s })),
    ),
  ];
  return declared.flatMap(({ owner, key, cron, timezone }) => {
    const problem = schedules.cronProblem(cron, timezone);
    return problem === null ? [] : [`${owner}: schedule ${key}: ${problem}`];
  });
}

/** The minute task's scanners (ADR-0014 §7): the schedules scan, when the module is assembled. */
export function maintenanceScanners(assembled: Assembled): MaintenanceScanner[] {
  const schedules = schedulesOf(assembled);
  return schedules === undefined ? [] : [{ name: "schedules.scan", scan: (tx, now) => schedules.scan(tx, now) }];
}

/** The schedules service, for the api's start-up sync; a host without the module cannot sync. */
export function requireSchedules(assembled: Assembled): SchedulesService {
  const schedules = schedulesOf(assembled);
  if (schedules === undefined) throw new Error("The schedules module is not assembled: system schedules cannot sync");
  return schedules;
}
