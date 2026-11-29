// The composition root with the real modules and the example game; how modules get Job submission.
import { createJobEngine } from "@erp4/jobs";
import { createLogger, type Database, type PlatformServices } from "@erp4/platform";
import { describe, expect, test } from "vitest";
import { assembleHost, GAMES } from "../../host/index.ts";
import { type JobsService, jobsServiceOf } from "../../host/jobs/jobs-service.ts";
import { validGame } from "./fixtures.ts";

const platform = {
  database: {},
  storage: {},
  audit: {},
  logger: createLogger({ level: "fatal" }),
} as unknown as PlatformServices;
const engine = { databaseUrl: "postgres://unused/unused", computeThreads: 1 };

describe("assembleHost", () => {
  test("assembles jobs, games and both games; the engine types are the games' adapted Jobs", () => {
    const host = assembleHost({
      platform,
      settings: { jobs: { compute_threads: 1 }, items: { import_max_bytes: 1024 } },
      engine,
    });
    expect([...host.assembled.services.keys()]).toEqual(["jobs", "games", "items", "production"]);
    // Modules build dependencies first, ties in listing order: jobs, games, items (depends on games), production;
    // production builds no routes (the Job interface is the jobs module's).
    expect(host.assembled.routes.map((r) => `${r.owner} ${r.value.method} ${r.value.url}`)).toEqual([
      "module jobs GET /api/games/:game_id/jobs",
      "module jobs POST /api/games/:game_id/jobs",
      "module jobs GET /api/games/:game_id/jobs/:job_id",
      "module jobs POST /api/games/:game_id/jobs/:job_id([^:/]+)::retry",
      "module jobs POST /api/games/:game_id/jobs/:job_id([^:/]+)::cancel",
      "module jobs GET /api/games/:game_id/jobs/:job_id/attempts",
      "module games GET /api/games",
      "module games GET /api/games/:game_id/products",
      "module games GET /api/games/:game_id/job-types",
      "module games GET /api/games/:game_id/presets",
      "module games GET /api/games/:game_id/error-codes",
      "module items POST /api/games/:game_id/items::search",
      "module items POST /api/games/:game_id/items::count",
      "module items POST /api/games/:game_id/items::import",
      "module items GET /api/games/:game_id/items/:item_id",
      "module items GET /api/games/:game_id/items/:item_id/lineage",
      "module items GET /api/games/:game_id/items/:item_id/content",
      "module items GET /api/games/:game_id/items/:item_id/report",
      "module items GET /api/games/:game_id/grade-ladders/:product_id",
    ]);
    expect(host.types.map((t) => [t.type, t.kind, t.execution, t.queue])).toEqual([
      ["notes.tally", "PLAIN", "LEAF", "jobs.default"],
      ["notes.write", "PRODUCTION", "LEAF", "jobs.default"],
      ["notes.compose", "PRODUCTION", "ORCHESTRATED", "jobs.orchestration"],
      ["notes.collect", "PRODUCTION", "LEAF", "jobs.default"],
      ["notes.make", "COMPOSITE", "ORCHESTRATED", "jobs.orchestration"],
      ["notes.batch", "BATCH", "ORCHESTRATED", "jobs.orchestration"],
      ["card.draw", "PRODUCTION", "LEAF", "jobs.default"],
      ["combo.make", "PRODUCTION", "LEAF", "jobs.default"],
      ["deck.make", "PRODUCTION", "ORCHESTRATED", "jobs.orchestration"],
      ["card.draw_batch", "BATCH", "ORCHESTRATED", "jobs.orchestration"],
    ]);
    expect(host.assembled.referenceCheckers.map((c) => `${c.owner} ${c.value.kind}`)).toEqual(["module jobs ITEM"]);
    expect(host.queues.map((q) => q.name)).toEqual(["jobs.orchestration", "jobs.default"]);
    expect(host.assembled.registry.games).toEqual(GAMES);
  });

  test("the games module received the jobs service: a view of the engine, frozen with every assembled type", () => {
    const host = assembleHost({
      platform,
      settings: { jobs: { compute_threads: 1 }, items: { import_max_bytes: 1024 } },
      engine,
    });
    const service = host.assembled.services.get("jobs") as JobsService;
    expect(Object.keys(service).sort()).toEqual(
      ["admit", "cancel", "readAttempts", "readJob", "retry", "setHandled", "types", "validate"].sort(),
    );
    expect(service.types()).toEqual(host.engine.types());
  });
});

describe("the jobs service", () => {
  test("refuses every call while the engine is not frozen", async () => {
    const unfrozen = createJobEngine({
      database: {} as Database,
      databaseUrl: "postgres://unused/unused",
      logger: createLogger({ level: "fatal" }),
      audit: { record: async () => undefined },
    });
    const service = jobsServiceOf(unfrozen);
    expect(() => service.types()).toThrow(/not frozen/);
    expect(() =>
      service.validate({} as never, { type: "x.y", params: {}, source: "CLI", game_id: null, request_id: "r" }),
    ).toThrow(/not frozen/);
    await expect(service.cancel("job")).rejects.toThrow(/not frozen/);
  });
});

describe("game Job types", () => {
  test("the host assembles and freezes a game with production, batch and orchestrated types", () => {
    const host = assembleHost({
      platform,
      settings: { jobs: { compute_threads: 1 }, items: { import_max_bytes: 1024 } },
      engine,
      games: [validGame()],
    });
    expect(host.types.map((t) => t.type)).toEqual(["card.draw", "deck.build", "card.draw_many", "card.stats"]);
  });
});
