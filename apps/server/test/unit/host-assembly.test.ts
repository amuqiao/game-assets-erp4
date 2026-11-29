// The composition root with the real modules and the example game; how modules get Job submission.
import { createJobEngine } from "@erp4/jobs";
import { createLogger, type Database, type ObjectStorage, type PlatformServices } from "@erp4/platform";
import { describe, expect, test } from "vitest";
import { assembleHost, createImageSends, GAMES } from "../../host/index.ts";
import { type JobsService, jobsServiceOf } from "../../host/jobs/jobs-service.ts";
import { validGame } from "./fixtures.ts";

const platform = {
  database: {},
  storage: {},
  audit: {},
  logger: createLogger({ level: "fatal" }),
} as unknown as PlatformServices;
const engine = { databaseUrl: "postgres://unused/unused", computeThreads: 1 };
const images = { openai: null, sends: createImageSends() };

describe("assembleHost", () => {
  test("assembles jobs, games and both games; the engine types are the games' adapted Jobs", () => {
    const host = assembleHost({
      platform,
      settings: { jobs: { compute_threads: 1 }, items: { import_max_bytes: 1024 } },
      engine,
      images,
    });
    expect([...host.assembled.services.keys()]).toEqual(["jobs", "games", "images", "items", "production"]);
    // Modules build dependencies first, ties by name: jobs, then games and images (both depend on jobs only), items
    // (depends on games), then albums and play, then production (depends on images and items); production builds no
    // routes (the Job interface is the jobs module's), albums and play no service yet.
    expect(host.assembled.routes.map((r) => `${r.owner} ${r.value.method} ${r.value.url}`)).toEqual([
      "module jobs GET /api/games/:game_id/jobs",
      "module jobs POST /api/games/:game_id/jobs",
      "module jobs GET /api/games/:game_id/jobs/:job_id",
      "module jobs POST /api/games/:game_id/jobs/:job_id([^:/]+)::retry",
      "module jobs POST /api/games/:game_id/jobs/:job_id([^:/]+)::cancel",
      "module jobs GET /api/games/:game_id/jobs/:job_id/attempts",
      "module jobs GET /api/games/:game_id/jobs/:job_id/files/:name",
      "module games GET /api/games",
      "module games GET /api/games/:game_id/products",
      "module games GET /api/games/:game_id/job-types",
      "module games GET /api/games/:game_id/presets",
      "module games GET /api/games/:game_id/error-codes",
      "module images GET /api/games/:game_id/image-evidence",
      "module images GET /api/games/:game_id/image-evidence/:evidence_id/content",
      "module images GET /api/games/:game_id/image-settings",
      "module images PUT /api/games/:game_id/image-settings",
      "module items POST /api/games/:game_id/items::search",
      "module items POST /api/games/:game_id/items::count",
      "module items POST /api/games/:game_id/items::import",
      "module items GET /api/games/:game_id/items/:item_id",
      "module items GET /api/games/:game_id/items/:item_id/lineage",
      "module items GET /api/games/:game_id/items/:item_id/content",
      "module items GET /api/games/:game_id/items/:item_id/report",
      "module items GET /api/games/:game_id/grade-ladders/:product_id",
      "module albums GET /api/games/:game_id/albums",
      "module albums POST /api/games/:game_id/albums",
      "module albums GET /api/games/:game_id/albums/:album_id",
      "module albums PATCH /api/games/:game_id/albums/:album_id",
      "module albums DELETE /api/games/:game_id/albums/:album_id",
      "module albums POST /api/games/:game_id/albums/:album_id([^:/]+)::set-slots",
      "module albums POST /api/games/:game_id/albums/:album_id([^:/]+)::publish",
      "module albums POST /api/games/:game_id/albums/:album_id([^:/]+)::withdraw",
      "module albums POST /api/games/:game_id/albums/:album_id([^:/]+)::copy",
      "module albums GET /api/games/:game_id/albums/:album_id/cells",
      "module albums POST /api/games/:game_id/albums/:album_id([^:/]+)::set-cells",
      "module albums POST /api/games/:game_id/albums/:album_id([^:/]+)::allocate",
      "module albums POST /api/games/:game_id/albums/:album_id([^:/]+)::apply-plan",
      "module albums POST /api/games/:game_id/albums/:album_id([^:/]+)::export",
      "module albums GET /api/games/:game_id/album-placements",
      "module albums POST /api/games/:game_id/albums/:album_id/candidates::search",
      "module albums GET /api/games/:game_id/allocators",
      "module albums GET /api/games/:game_id/exporters",
      "module play GET /api/games/:game_id/players",
      "module play POST /api/games/:game_id/play-shares",
      "module play GET /api/games/:game_id/play-shares",
      "module play POST /api/games/:game_id/play-shares/:share_id([^:/]+)::revoke",
      "module play GET /api/play/share",
      "module play GET /api/play/content",
      "module play GET /api/play/sources/:role",
    ]);
    // The gateway's routes are its group's (ADR-0013 §3); every other route is on the root scope.
    expect(host.assembled.routes.filter((r) => r.value.group !== undefined).map((r) => r.value.group)).toEqual([
      "play-gateway",
      "play-gateway",
      "play-gateway",
    ]);
    expect(host.types.map((t) => [t.type, t.kind, t.execution, t.queue])).toEqual([
      // Module types first (images.generate on its limited queue, the albums object actions on their partitioned
      // queues), then the games' adapted types (batches wait on their own queue: their entries may orchestrate).
      ["images.generate", "PLAIN", "LEAF", "images.generate"],
      ["albums.allocate", "OBJECT_ACTION", "LEAF", "albums.allocate"],
      ["albums.export", "OBJECT_ACTION", "LEAF", "albums.export"],
      ["notes.tally", "PLAIN", "LEAF", "jobs.default"],
      ["notes.write", "PRODUCTION", "LEAF", "jobs.default"],
      ["notes.compose", "PRODUCTION", "ORCHESTRATED", "jobs.orchestration"],
      ["notes.collect", "PRODUCTION", "LEAF", "jobs.default"],
      ["notes.make", "COMPOSITE", "ORCHESTRATED", "jobs.orchestration"],
      ["notes.batch", "BATCH", "ORCHESTRATED", "production.batch"],
      ["art.draw", "PRODUCTION", "ORCHESTRATED", "jobs.orchestration"],
      ["art.pick", "PRODUCTION", "LEAF", "jobs.default"],
      ["arts.draw", "BATCH", "ORCHESTRATED", "production.batch"],
      ["card.draw", "PRODUCTION", "LEAF", "jobs.default"],
      ["combo.make", "PRODUCTION", "LEAF", "jobs.default"],
      ["deck.make", "PRODUCTION", "ORCHESTRATED", "jobs.orchestration"],
      ["card.draw_batch", "BATCH", "ORCHESTRATED", "production.batch"],
      ["theme.record", "PRODUCTION", "LEAF", "jobs.default"],
      ["art.generate", "PRODUCTION", "ORCHESTRATED", "jobs.orchestration"],
      ["art.select", "PRODUCTION", "LEAF", "jobs.default"],
      ["level.make", "PRODUCTION", "LEAF", "jobs.default"],
      ["levels.make", "BATCH", "ORCHESTRATED", "production.batch"],
    ]);
    expect(host.assembled.referenceCheckers.map((c) => `${c.owner} ${c.value.kind}`)).toEqual([
      "module jobs ITEM",
      "module albums ITEM",
    ]);
    expect(host.queues.map((q) => q.name)).toEqual([
      "jobs.orchestration",
      "jobs.default",
      "images.generate",
      "albums.allocate",
      "albums.export",
      "production.batch",
    ]);
    expect(host.assembled.registry.games).toEqual(GAMES);
  });

  test("the games module received the jobs service: a view of the engine, frozen with every assembled type", () => {
    const host = assembleHost({
      platform,
      settings: { jobs: { compute_threads: 1 }, items: { import_max_bytes: 1024 } },
      engine,
      images,
    });
    const service = host.assembled.services.get("jobs") as JobsService;
    expect(Object.keys(service).sort()).toEqual(
      ["admit", "cancel", "inputHolders", "readAttempts", "readJob", "retry", "setHandled", "types", "validate"].sort(),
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
      storage: {} as ObjectStorage,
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
      images,
      games: [validGame()],
    });
    expect(host.types.map((t) => t.type)).toEqual([
      "images.generate",
      "albums.allocate",
      "albums.export",
      "card.draw",
      "deck.build",
      "card.draw_many",
      "card.stats",
    ]);
  });
});
