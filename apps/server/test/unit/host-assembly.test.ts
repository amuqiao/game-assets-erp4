// The composition root with the real modules and the example game; how modules get Job submission.

import { createJobEngine } from "@erp4/jobs";
import {
  createLogger,
  type Database,
  defineModule,
  type ModuleRoute,
  type ObjectStorage,
  type PlatformServices,
  type Tx,
} from "@erp4/platform";
import { GAME_QUEUES } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import type { HostModule } from "../../host/assembly/assemble.ts";
import { servedRoutes } from "../../host/http/api-app.ts";
import { assembleHost, createFakeMatcher, createImageSends, GAMES, MODULES } from "../../host/index.ts";
import { type JobsService, jobsServiceOf } from "../../host/jobs/jobs-service.ts";
import { validGame } from "./fixtures.ts";

const platform = {
  database: {},
  storage: {},
  audit: {},
  logger: createLogger({ level: "fatal" }),
} as unknown as PlatformServices;
const engine = { databaseUrl: "postgres://unused/unused", computeThreads: 1 };
const images = { openai: null, sends: createImageSends(), matcher: createFakeMatcher() };
const texts = { openai: null };

describe("assembleHost", () => {
  test("assembles jobs, games and both games; the engine types are the games' adapted Jobs", () => {
    const host = assembleHost({
      platform,
      settings: { jobs: { compute_threads: 1 }, items: { import_max_bytes: 1024 } },
      engine,
      images,
      texts,
    });
    expect([...host.assembled.services.keys()]).toEqual([
      "jobs",
      "games",
      "images",
      "items",
      "production",
      "schedules",
    ]);
    // Modules build dependencies first, ties by name: jobs and trash (no dependency), then audit, games and images
    // (they depend on jobs only), items (depends on games), then albums, play, production and schedules; production
    // builds no routes (the Job interface is the jobs module's); albums, play, trash and audit no service.
    expect(host.assembled.routes.map((r) => `${r.owner} ${r.value.method} ${r.value.url}`)).toEqual([
      "module jobs GET /api/games/:game_id/jobs",
      "module jobs POST /api/games/:game_id/jobs",
      "module jobs GET /api/games/:game_id/jobs/:job_id",
      "module jobs POST /api/games/:game_id/jobs/:job_id([^:/]+)::retry",
      "module jobs POST /api/games/:game_id/jobs/:job_id([^:/]+)::cancel",
      "module jobs PATCH /api/games/:game_id/jobs/:job_id",
      "module jobs POST /api/games/:game_id/jobs::batch-retry",
      "module jobs POST /api/games/:game_id/jobs::batch-cancel",
      "module jobs GET /api/games/:game_id/jobs/:job_id/attempts",
      "module jobs GET /api/games/:game_id/jobs/:job_id/files/:name",
      "module trash GET /api/games/:game_id/trash-entries",
      "module trash POST /api/games/:game_id/trash-entries::batch-restore",
      "module trash POST /api/games/:game_id/trash-entries::batch-purge",
      "module audit GET /api/games/:game_id/audit-records",
      "module audit GET /api/games/:game_id/audit-records/export",
      "module audit GET /api/games/:game_id/audit-settings",
      "module audit PUT /api/games/:game_id/audit-settings",
      "module games GET /api/games",
      "module games GET /api/games/:game_id/products",
      "module games GET /api/games/:game_id/job-types",
      "module games GET /api/games/:game_id/presets",
      "module games GET /api/games/:game_id/error-codes",
      "module games GET /api/games/:game_id/tools",
      "module games POST /api/games/:game_id/tools/:tool_name([^:/]+)::call",
      "module images GET /api/games/:game_id/image-evidence",
      "module images GET /api/games/:game_id/image-evidence/:evidence_id/content",
      "module images GET /api/games/:game_id/image-settings",
      "module images PUT /api/games/:game_id/image-settings",
      "module texts GET /api/games/:game_id/text-settings",
      "module texts PUT /api/games/:game_id/text-settings",
      "module items POST /api/games/:game_id/items::search",
      "module items POST /api/games/:game_id/items::count",
      "module items POST /api/games/:game_id/items::import",
      "module items GET /api/games/:game_id/items/:item_id",
      "module items GET /api/games/:game_id/items/:item_id/lineage",
      "module items GET /api/games/:game_id/items/:item_id/content",
      "module items GET /api/games/:game_id/items/:item_id/report",
      "module items GET /api/games/:game_id/grade-ladders/:product_id",
      "module items DELETE /api/games/:game_id/items/:item_id",
      "module items POST /api/games/:game_id/items::batch-delete",
      "module items POST /api/games/:game_id/items::export",
      "module items POST /api/games/:game_id/items::clear",
      "module items GET /api/games/:game_id/grade-ladders",
      "module items PUT /api/games/:game_id/grade-ladders/:product_id",
      "module items DELETE /api/games/:game_id/grade-ladders/:product_id",
      "module items POST /api/games/:game_id/grade-ladders/:product_id([^:/]+)::preview",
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
      "module schedules GET /api/games/:game_id/schedules",
      "module schedules POST /api/games/:game_id/schedules",
      "module schedules GET /api/games/:game_id/schedules/:schedule_id",
      "module schedules PUT /api/games/:game_id/schedules/:schedule_id",
      "module schedules DELETE /api/games/:game_id/schedules/:schedule_id",
      "module schedules POST /api/games/:game_id/schedules/:schedule_id([^:/]+)::pause",
      "module schedules POST /api/games/:game_id/schedules/:schedule_id([^:/]+)::resume",
      "module schedules POST /api/games/:game_id/schedules/:schedule_id([^:/]+)::trigger",
      "module schedules GET /api/games/:game_id/schedules/:schedule_id/runs",
    ]);
    // The gateway's routes are its group's (ADR-0013 §3); every other route is on the root scope.
    expect(host.assembled.routes.filter((r) => r.value.group !== undefined).map((r) => r.value.group)).toEqual([
      "play-gateway",
      "play-gateway",
      "play-gateway",
    ]);
    expect(host.types.map((t) => [t.type, t.kind, t.execution, t.queue])).toEqual([
      // Module types first (the INTERNAL maintenance types on the default queue, images.generate, images.match and texts.generate on their
      // limited queues, the item export one at a time, the albums object actions on their partitioned queues), then the games'
      // adapted types (batches wait on their own queue: their entries may orchestrate).
      ["jobs.purge_files", "PLAIN", "LEAF", "jobs.default"],
      ["audit.purge_expired", "PLAIN", "LEAF", "jobs.default"],
      ["images.generate", "PLAIN", "LEAF", "images.generate"],
      ["images.match", "PLAIN", "LEAF", "images.match"],
      ["images.purge_evidence", "PLAIN", "LEAF", "jobs.default"],
      ["images.custom", "PLAIN", "ORCHESTRATED", "jobs.default"],
      ["texts.generate", "PLAIN", "LEAF", "texts.generate"],
      ["items.export", "PLAIN", "LEAF", "items.export"],
      ["items.reclaim_blobs", "PLAIN", "LEAF", "jobs.default"],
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
      ["bead_bus2.art_generate", "PRODUCTION", "ORCHESTRATED", "jobs.orchestration"],
      ["bead_bus2.art_select", "PRODUCTION", "LEAF", "jobs.default"],
      ["bead_bus2.level_make", "PRODUCTION", "ORCHESTRATED", "jobs.compute_orchestration"],
      // The CPU leaves of bead-bus2's level orchestration run on the thread-pool queue (B2-0010 §6).
      ["bead_bus2.level_build", "PLAIN", "LEAF", "jobs.compute"],
      ["bead_bus2.level_measure", "PLAIN", "LEAF", "jobs.compute"],
      ["bead_bus2.levels_make", "BATCH", "ORCHESTRATED", "production.batch"],
    ]);
    // Reference checkers are static declarations (phase 1); trash kinds and config checkers come from builds.
    expect(host.assembled.referenceCheckers.map((c) => `${c.owner} ${c.value.kind}`)).toEqual([
      "module jobs ITEM",
      "module albums ITEM",
    ]);
    expect(host.assembled.trashKinds.map((t) => `${t.owner} ${t.value.kind} after [${t.value.restoreAfter}]`)).toEqual([
      "module items ITEM after []",
      "module albums ALBUM after [ITEM]",
    ]);
    expect(host.assembled.configCheckers.map((c) => `${c.owner} ${c.value.code}`)).toEqual([
      "module images IMAGE_PROVIDER_NOT_SET",
      "module texts TEXT_PROVIDER_NOT_SET",
      "module items GRADE_LADDER_INVALID",
      "module schedules SCHEDULE_DEFINITION_INVALID",
    ]);
    expect(host.queues.map((q) => q.name)).toEqual([
      "jobs.orchestration",
      "jobs.default",
      "jobs.compute",
      "jobs.compute_orchestration",
      "images.generate",
      "images.match",
      "texts.generate",
      "items.export",
      "albums.allocate",
      "albums.export",
      "production.batch",
    ]);
    // The maintenance schedules (ADR-0017 §3): temporary files hourly, the rest daily.
    expect(host.assembled.schedules.map((s) => `${s.owner} ${s.value.key} ${s.value.scope} ${s.value.cron}`)).toEqual([
      "module jobs purge_files PLATFORM 0 * * * *",
      "module audit purge_expired GAME 30 3 * * *",
      "module images purge_evidence GAME 0 4 * * *",
      "module items reclaim_blobs PLATFORM 30 3 * * *",
    ]);
    expect(host.assembled.registry.games).toEqual(GAMES);
  });

  test("the CPU queue runs as many leaves as the pool has threads; every queue games may declare exists", () => {
    const host = assembleHost({
      platform,
      settings: { jobs: { compute_threads: 3 }, items: { import_max_bytes: 1024 } },
      engine: { ...engine, computeThreads: 3 },
      images,
      texts,
    });
    // The CPU queue is as wide as the pool; the compute-orchestration queue twice that (ADR-0015 §3, M7).
    expect(host.queues.find((q) => q.name === "jobs.compute")).toMatchObject({ workerConcurrency: 3 });
    expect(host.queues.find((q) => q.name === "jobs.compute_orchestration")).toMatchObject({ workerConcurrency: 6 });
    const names = new Set(host.queues.map((q) => q.name));
    expect(GAME_QUEUES.filter((name) => !names.has(name))).toEqual([]);
  });

  test("the games module received the jobs service: a view of the engine, frozen with every assembled type", () => {
    const host = assembleHost({
      platform,
      settings: { jobs: { compute_threads: 1 }, items: { import_max_bytes: 1024 } },
      engine,
      images,
      texts,
    });
    const service = host.assembled.services.get("jobs") as JobsService;
    expect(Object.keys(service).sort()).toEqual(
      [
        ...["admit", "cancel", "cancelIn", "cancelWorkflows", "checkDefinition", "inputHolders", "readAttempts"],
        ...["jobSummaries", "readJob", "retry", "retryIn", "setHandled", "types", "validate"],
      ].sort(),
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
      texts,
      games: [validGame()],
    });
    expect(host.types.map((t) => t.type)).toEqual([
      "jobs.purge_files",
      "audit.purge_expired",
      "images.generate",
      "images.match",
      "images.purge_evidence",
      "images.custom",
      "texts.generate",
      "items.export",
      "items.reclaim_blobs",
      "albums.allocate",
      "albums.export",
      "card.draw",
      "deck.build",
      "card.draw_many",
      "card.stats",
    ]);
  });
});

describe("the platform registries (ADR-0013 §2「装配前建、冻结后可调用」)", () => {
  const settings = { jobs: { compute_threads: 1 }, items: { import_max_bytes: 1024 } };
  const probe = (onBuild: (platform: PlatformServices) => void): HostModule => ({
    module: defineModule({
      name: "probe",
      depends: [],
      build: (ctx) => {
        onBuild(ctx.platform);
        return {};
      },
    }),
    packageName: "@erp4/mod-probe",
    packageDependencies: ["@erp4/platform"],
  });

  test("a module that calls them while building fails assembly: they are frozen only after phase 2", () => {
    const calling = probe((platform) => void platform.trash.all());
    expect(() => assembleHost({ platform, settings, engine, images, texts, modules: [...MODULES, calling] })).toThrow(
      /not frozen/,
    );
  });

  test("a module keeps them while building and calls them after assembly, bound to every module's registration", async () => {
    let kept: PlatformServices | undefined;
    const host = assembleHost({
      platform,
      settings,
      engine,
      images,
      texts,
      modules: [
        ...MODULES,
        probe((p) => {
          kept = p;
        }),
      ],
    });
    expect(kept?.trash.all().map((t) => t.kind)).toEqual(["ITEM", "ALBUM"]);
    expect(await kept?.references.holders({} as Tx, "ITEM", [])).toEqual([]);
    expect(host.configIssues).toBeDefined();
  });

  test("a system schedule's cron is judged by the schedules module's croner wrapper, every problem at once", () => {
    const game = validGame();
    const never = {
      ...game,
      schedules: [{ ...(game.schedules?.[0] as NonNullable<typeof game.schedules>[number]), cron: "0 0 30 2 *" }],
    };
    expect(() => assembleHost({ platform, settings, engine, images, texts, games: [never] })).toThrow(
      /game card-lab: schedule nightly: cron "0 0 30 2 \*" never fires/,
    );
    const zone = {
      ...game,
      schedules: [{ ...(game.schedules?.[0] as NonNullable<typeof game.schedules>[number]), timezone: "Mars/Base" }],
    };
    expect(() => assembleHost({ platform, settings, engine, images, texts, games: [zone] })).toThrow(
      /time zone "Mars\/Base"/,
    );
  });
});

describe("system schedules (ADR-0017 §1, §3)", () => {
  test("expanded for the sync: a GAME declaration per game, a PLATFORM one with no game, UTC when undeclared", () => {
    const game = validGame();
    const example = GAMES.find((g) => g.id === "example");
    if (example === undefined) throw new Error("the example game is not listed");
    const host = assembleHost({
      platform,
      settings: { jobs: { compute_threads: 1 }, items: { import_max_bytes: 1024 } },
      engine,
      images,
      texts,
      games: [example, game],
    });
    const row = (gameId: string | null, owner: string, key: string) =>
      host.systemSchedules.find((r) => r.game_id === gameId && r.owner === owner && r.key === key);
    expect(host.systemSchedules.map((r) => `${r.game_id ?? "-"} ${r.owner} ${r.key}`)).toEqual([
      "- jobs purge_files",
      "example audit purge_expired",
      "card-lab audit purge_expired",
      "example images purge_evidence",
      "card-lab images purge_evidence",
      "- items reclaim_blobs",
      "card-lab card-lab nightly",
    ]);
    expect(row(null, "jobs", "purge_files")).toEqual({
      game_id: null,
      owner: "jobs",
      key: "purge_files",
      name: "清理 Job 临时文件",
      cron: "0 * * * *",
      timezone: "UTC",
      job: { type: "jobs.purge_files", params: {} },
    });
    expect(row("card-lab", "card-lab", "nightly")).toMatchObject({ timezone: "UTC", job: { type: "card.stats" } });
  });
});

describe("dev endpoints (ADR-0040 §5.2)", () => {
  const route = (tags: string[]): ModuleRoute =>
    ({ method: "POST", url: `/${tags.join("-")}`, schema: { tags }, handler: async () => null }) as ModuleRoute;

  test("are served only with ERP4_DEV_ENDPOINTS=true; the offline document keeps them", () => {
    const routes = [route(["items"]), route(["dev"])];
    expect(servedRoutes(routes, { devEndpoints: false }).map((r) => r.url)).toEqual(["/items"]);
    expect(servedRoutes(routes, { devEndpoints: true }).map((r) => r.url)).toEqual(["/items", "/dev"]);
  });
});
