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
import { versionedGameJobs } from "../../host/game-code.ts";
import { servedRoutes } from "../../host/http/api-app.ts";
import {
  assembleHost,
  createAudioSends,
  createFakeMatcher,
  createImageSends,
  GAMES,
  MODULES,
} from "../../host/index.ts";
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
const audio = { gemini: null, sends: createAudioSends() };
const texts = { openai: null };

describe("assembleHost", () => {
  test("assembles jobs, games and every game; the engine types are the games' adapted Jobs", () => {
    // Pixel Bus 像素画链路由清单推出（B2-0017），这里取声明里的出画 Job。
    const chainJobs = (GAMES.find((g) => g.id === "pixel-bus")?.jobs ?? []).filter(
      (j) => j.type.startsWith("pixel_bus.art_") && j.kind === "PRODUCTION",
    ) as { type: string; execution: string }[];
    const host = assembleHost({
      platform,
      settings: {
        jobs: { compute_threads: 1 },
        production: {},
        items: { import_max_bytes: 1024 },
        images: {},
        audio: {},
      },
      engine,
      images,
      audio,
      texts,
    });
    for (const game of GAMES) {
      const versions = new Set(game.jobs.map((j) => host.types.find((t) => t.type === j.type)?.codeVersion));
      expect(versions.has(undefined)).toBe(false);
    }
    expect(host.types.find((t) => t.type === "jobs.purge_files")?.codeVersion).toBeUndefined();
    const bake = host.types.find((t) => t.type === "pixel_bus.fleet_bake");
    if (!bake) throw Error("Missing bake job");
    const version = (game: string, image: string) =>
      versionedGameJobs(GAMES, [{ ...bake, codeVersion: image }], () => game)[0]?.codeVersion;
    expect(version("A", "first")).not.toEqual(version("B", "first"));
    expect(version("A", "first")).not.toEqual(version("A", "second"));
    expect([...host.assembled.services.keys()]).toEqual([
      "jobs",
      "audio",
      "games",
      "images",
      "items",
      "albums",
      "production",
      "schedules",
      "products",
    ]);
    // 路由集合不在这里列：它就是提交的 openapi.json 的 paths（漂移测试比对，0040 双向比对），分组由装配时的
    // routeGroupProblems 强制。唯一能绕开文档与 0040 准入的是 `schema.hide`：模块路由一律不许隐藏（ADR-0005 §2）。
    expect(host.assembled.routes.length).toBeGreaterThan(0);
    expect(
      host.assembled.routes
        .filter((r) => (r.value.schema as { hide?: boolean } | undefined)?.hide === true)
        .map((r) => `${r.owner} ${r.value.method} ${r.value.url}`),
    ).toEqual([]);
    expect(host.types.map((t) => [t.type, t.kind, t.execution, t.queue])).toEqual([
      // Module types first (the INTERNAL maintenance types on the default queue, images.generate, images.match and texts.generate on their
      // limited queues, the item export one at a time, the albums object actions on their partitioned queues), then the games'
      // adapted types (batches wait on their own queue: their entries may orchestrate).
      ["jobs.purge_files", "PLAIN", "LEAF", "jobs.default"],
      ["jobs.purge_ticks", "PLAIN", "LEAF", "jobs.default"],
      ["audio.generate", "PLAIN", "LEAF", "audio.generate"],
      ["audio.custom", "PLAIN", "ORCHESTRATED", "jobs.default"],
      ["audio.purge_evidence", "PLAIN", "LEAF", "jobs.default"],
      ["audit.purge_expired", "PLAIN", "LEAF", "jobs.default"],
      ["games.retire", "OBJECT_ACTION", "LEAF", "games.retire"],
      ["games.upgrade", "OBJECT_ACTION", "LEAF", "games.upgrade"],
      ["images.generate", "PLAIN", "LEAF", "images.generate"],
      ["images.match", "PLAIN", "LEAF", "images.match"],
      ["images.purge_evidence", "PLAIN", "LEAF", "jobs.default"],
      ["images.custom", "PLAIN", "ORCHESTRATED", "jobs.default"],
      ["texts.generate", "PLAIN", "LEAF", "texts.generate"],
      ["items.export", "PLAIN", "LEAF", "items.export"],
      ["items.reclaim_blobs", "PLAIN", "LEAF", "jobs.default"],
      ["albums.allocate", "OBJECT_ACTION", "LEAF", "albums.allocate"],
      ["albums.export", "OBJECT_ACTION", "LEAF", "albums.export"],
      ["albums.publish", "OBJECT_ACTION", "LEAF", "albums.publish"],
      ["albums.reclaim_archives", "PLAIN", "LEAF", "jobs.default"],
      ["production.render_model", "PLAIN", "LEAF", "production.render"],
      ["products.apply", "OBJECT_ACTION", "LEAF", "products.apply"],
      ["example.notes_tally", "PLAIN", "LEAF", "jobs.default"],
      ["example.notes_write", "PRODUCTION", "LEAF", "jobs.default"],
      ["example.notes_compose", "PRODUCTION", "ORCHESTRATED", "jobs.orchestration"],
      ["example.notes_collect", "PRODUCTION", "LEAF", "jobs.default"],
      ["example.notes_make", "COMPOSITE", "ORCHESTRATED", "jobs.orchestration"],
      ["example.notes_batch", "BATCH", "ORCHESTRATED", "production.batch"],
      ["example.art_draw", "PRODUCTION", "ORCHESTRATED", "jobs.orchestration"],
      ["example.art_pick", "PRODUCTION", "LEAF", "jobs.default"],
      ["example.arts_draw", "BATCH", "ORCHESTRATED", "production.batch"],
      ["card_lab.card_draw", "PRODUCTION", "LEAF", "jobs.default"],
      ["card_lab.combo_make", "PRODUCTION", "LEAF", "jobs.default"],
      ["card_lab.deck_make", "PRODUCTION", "ORCHESTRATED", "jobs.orchestration"],
      ["card_lab.card_draw_batch", "BATCH", "ORCHESTRATED", "production.batch"],
      // pixel-bus 的像素画链路（B2-0017）：清单推出，出画 Job 都在默认队列。
      ["pixel_bus.creative_card_make", "PRODUCTION", "ORCHESTRATED", "jobs.orchestration"],
      ["pixel_bus.creative_card_make_batch", "BATCH", "ORCHESTRATED", "production.batch"],
      ...chainJobs.map((j) => [
        j.type,
        "PRODUCTION",
        j.execution,
        j.execution === "LEAF" ? "jobs.default" : "jobs.orchestration",
      ]),
      ["pixel_bus.art_import_batch", "BATCH", "ORCHESTRATED", "production.batch"],
      ["pixel_bus.sprite_openai", "PRODUCTION", "ORCHESTRATED", "jobs.orchestration"],
      ["pixel_bus.backdrop_openai", "PRODUCTION", "ORCHESTRATED", "jobs.orchestration"],
      ["pixel_bus.backdrop_procedural", "PRODUCTION", "LEAF", "jobs.default"],
      ["pixel_bus.art_split_openai", "COMPOSITE", "ORCHESTRATED", "production.batch"],
      // 付费出图的批量（B2-0017 §4）：每条一个单张，平台批量按偏好推荐。
      ["pixel_bus.sprite_openai_batch", "BATCH", "ORCHESTRATED", "production.batch"],
      ["pixel_bus.backdrop_openai_batch", "BATCH", "ORCHESTRATED", "production.batch"],
      ["pixel_bus.level_make", "PRODUCTION", "ORCHESTRATED", "jobs.compute_orchestration"],
      ["pixel_bus.level_remeasure", "PRODUCTION", "LEAF", "jobs.compute"],
      // The CPU leaves of pixel-bus's level orchestration run on the thread-pool queue (B2-0010 §6).
      ["pixel_bus.level_build", "PLAIN", "LEAF", "jobs.compute"],
      ["pixel_bus.level_measure", "PLAIN", "LEAF", "jobs.compute"],
      ["pixel_bus.levels_make", "BATCH", "ORCHESTRATED", "production.batch"],
      // 风格（ADR-0042 §3）：定版是叶子，参考图生成编排一个生图子 Job。
      ["pixel_bus.style_finalize", "PRODUCTION", "LEAF", "jobs.default"],
      ["pixel_bus.reference_image_generate", "PRODUCTION", "ORCHESTRATED", "jobs.orchestration"],
      ["pixel_bus.source_artwork_generate", "PRODUCTION", "ORCHESTRATED", "jobs.orchestration"],
      ["pixel_bus.source_artwork_generate_batch", "BATCH", "ORCHESTRATED", "production.batch"],
      // 皮肤图、界面图与零件套（ADR-0042 §4）：各编排一个生图子 Job。
      ["pixel_bus.skin_image_generate", "PRODUCTION", "ORCHESTRATED", "jobs.orchestration"],
      ["pixel_bus.home_image_generate", "PRODUCTION", "ORCHESTRATED", "jobs.orchestration"],
      ["pixel_bus.ui_image_generate", "PRODUCTION", "ORCHESTRATED", "jobs.orchestration"],
      ["pixel_bus.vehicle_skin_compose", "PRODUCTION", "LEAF", "jobs.default"],
      ["pixel_bus.passenger_skin_compose", "PRODUCTION", "LEAF", "jobs.default"],
      // 组图（ADR-0042 §4、§6）：生成编排一个生图子 Job；两个切分是免费的叶子。
      ["pixel_bus.asset_sheet_generate", "PRODUCTION", "ORCHESTRATED", "jobs.orchestration"],
      ["pixel_bus.asset_sheet_slice", "PRODUCTION", "LEAF", "jobs.compute"],
      ["pixel_bus.asset_sheet_slice_ui", "PRODUCTION", "LEAF", "jobs.compute"],
      ["pixel_bus.sheet_compose", "COMPOSITE", "ORCHESTRATED", "production.batch"],
      ...["fleet", "passengers"].flatMap((craft) => [
        [`pixel_bus.${craft}_bake`, "PRODUCTION", "LEAF", "production.render"],
        [`pixel_bus.${craft}_make`, "COMPOSITE", "ORCHESTRATED", "jobs.orchestration"],
      ]),
      // 音频（ADR-0042 §7）：生成编排一个音频子 Job；本地合成与规整是叶子。
      ["pixel_bus.audio_generate", "PRODUCTION", "ORCHESTRATED", "jobs.orchestration"],
      ["pixel_bus.audio_synthesize", "PRODUCTION", "LEAF", "jobs.compute"],
      ["pixel_bus.audio_conform", "PRODUCTION", "LEAF", "jobs.compute"],
      ["pixel_bus.audio_batch", "COMPOSITE", "ORCHESTRATED", "jobs.orchestration"],
      ["pixel_bus.audio_generate_batch", "COMPOSITE", "ORCHESTRATED", "production.batch"],
      ["pixel_bus.audio_conform_batch", "COMPOSITE", "ORCHESTRATED", "jobs.orchestration"],

      ["pixel_bus.model_skin", "PRODUCTION", "LEAF", "jobs.default"],
      ["pixel_bus.model_ui", "PRODUCTION", "LEAF", "jobs.default"],
      ["pixel_bus.home_title", "PRODUCTION", "LEAF", "production.render"],
      ["pixel_bus.motion_generate", "PRODUCTION", "LEAF", "jobs.default"],
      ["pixel_bus.home_image_focus", "PRODUCTION", "LEAF", "jobs.default"],
    ]);
    // Reference checkers are static declarations (phase 1); trash kinds and config checkers come from builds.
    expect(host.assembled.referenceCheckers.map((c) => `${c.owner} ${c.value.kind}`)).toEqual([
      "module jobs ITEM",
      "module items ITEM",
      "module albums ITEM",
    ]);
    expect(host.assembled.trashKinds.map((t) => `${t.owner} ${t.value.kind} after [${t.value.restoreAfter}]`)).toEqual([
      "module items ITEM after []",
      "module albums ALBUM after [ITEM]",
    ]);
    expect(host.assembled.configCheckers.map((c) => `${c.owner} ${c.value.code}`)).toEqual([
      "module audio AUDIO_PROVIDER_NOT_SET",
      "module images IMAGE_PROVIDER_NOT_SET",
      "module texts TEXT_PROVIDER_NOT_SET",
      "module items GRADE_LADDER_INVALID",
      "module albums EXPORTER_NOT_FOUND",
      "module albums ALBUM_SPEC_UNMET",
      "module albums EXPORTER_RENAME_BLOCKED",
      "module production PRODUCTION_BUILDER_IMAGE_INVALID",
      "module schedules SCHEDULE_DEFINITION_INVALID",
    ]);
    expect(host.queues.map((q) => q.name)).toEqual([
      "jobs.orchestration",
      "jobs.default",
      "jobs.compute",
      "jobs.compute_orchestration",
      "audio.generate",
      "games.retire",
      "games.upgrade",
      "images.generate",
      "images.match",
      "texts.generate",
      "items.export",
      "albums.allocate",
      "albums.export",
      "albums.publish",
      "production.batch",
      "production.render",
      "products.apply",
    ]);
    // 维护定时（ADR-0017 §3）：每个都在，cron 是 6 段以内的合法写法；具体时刻是可调默认值，不在这里锁。
    expect(host.assembled.schedules.map((s) => `${s.owner} ${s.value.key} ${s.value.scope}`)).toEqual([
      "module jobs purge_files PLATFORM",
      "module jobs purge_ticks PLATFORM",
      "module audio purge_evidence GAME",
      "module audit purge_expired GAME",
      "module images purge_evidence GAME",
      "module items reclaim_blobs PLATFORM",
      "module albums reclaim_archives PLATFORM",
    ]);
    for (const s of host.assembled.schedules) expect(s.value.cron.split(" ").length).toBeGreaterThanOrEqual(5);
    expect(host.assembled.registry.games).toEqual(GAMES);
  });

  test("the CPU queue runs as many leaves as the pool has threads; every queue games may declare exists", () => {
    const host = assembleHost({
      platform,
      settings: {
        jobs: { compute_threads: 3 },
        production: {},
        items: { import_max_bytes: 1024 },
        images: {},
        audio: {},
      },
      engine: { ...engine, computeThreads: 3 },
      images,
      audio,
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
      settings: {
        jobs: { compute_threads: 1 },
        production: {},
        items: { import_max_bytes: 1024 },
        images: {},
        audio: {},
      },
      engine,
      images,
      audio,
      texts,
    });
    const service = host.assembled.services.get("jobs") as JobsService;
    expect(Object.keys(service).sort()).toEqual(
      [
        ...["admit", "cancel", "cancelIn", "cancelWorkflows", "checkDefinition", "inputHolders", "listJobs"],
        ...["jobSummaries", "readAttempts", "readJob", "retry", "retryIn", "setHandled", "types", "validate"],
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
      settings: {
        jobs: { compute_threads: 1 },
        production: {},
        items: { import_max_bytes: 1024 },
        images: {},
        audio: {},
      },
      engine,
      images,
      audio,
      texts,
      games: [validGame()],
    });
    expect(host.types.map((t) => t.type)).toEqual([
      "jobs.purge_files",
      "jobs.purge_ticks",
      "audio.generate",
      "audio.custom",
      "audio.purge_evidence",
      "audit.purge_expired",
      "games.retire",
      "games.upgrade",
      "images.generate",
      "images.match",
      "images.purge_evidence",
      "images.custom",
      "texts.generate",
      "items.export",
      "items.reclaim_blobs",
      "albums.allocate",
      "albums.export",
      "albums.publish",
      "albums.reclaim_archives",
      "production.render_model",
      "products.apply",
      "card_lab.card_draw",
      "card_lab.deck_build",
      "card_lab.card_draw_many",
      "card_lab.card_stats",
    ]);
  });
});

describe("the platform registries (ADR-0013 §2「装配前建、冻结后可调用」)", () => {
  const settings = {
    jobs: { compute_threads: 1 },
    production: {},
    items: { import_max_bytes: 1024 },
    images: {},
    audio: {},
  };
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
    expect(() =>
      assembleHost({ platform, settings, engine, images, audio, texts, modules: [...MODULES, calling] }),
    ).toThrow(/not frozen/);
  });

  test("a module keeps them while building and calls them after assembly, bound to every module's registration", async () => {
    let kept: PlatformServices | undefined;
    const host = assembleHost({
      platform,
      settings,
      engine,
      images,
      audio,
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
    expect(() => assembleHost({ platform, settings, engine, images, audio, texts, games: [never] })).toThrow(
      /game card-lab: schedule nightly: cron "0 0 30 2 \*" never fires/,
    );
    const zone = {
      ...game,
      schedules: [{ ...(game.schedules?.[0] as NonNullable<typeof game.schedules>[number]), timezone: "Mars/Base" }],
    };
    expect(() => assembleHost({ platform, settings, engine, images, audio, texts, games: [zone] })).toThrow(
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
      settings: {
        jobs: { compute_threads: 1 },
        production: {},
        items: { import_max_bytes: 1024 },
        images: {},
        audio: {},
      },
      engine,
      images,
      audio,
      texts,
      games: [example, game],
    });
    const row = (gameId: string | null, owner: string, key: string) =>
      host.systemSchedules.find((r) => r.game_id === gameId && r.owner === owner && r.key === key);
    expect(host.systemSchedules.map((r) => `${r.game_id ?? "-"} ${r.owner} ${r.key}`)).toEqual([
      "- jobs purge_files",
      "- jobs purge_ticks",
      "example audio purge_evidence",
      "card-lab audio purge_evidence",
      "example audit purge_expired",
      "card-lab audit purge_expired",
      "example images purge_evidence",
      "card-lab images purge_evidence",
      "- items reclaim_blobs",
      "- albums reclaim_archives",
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
    expect(row("card-lab", "card-lab", "nightly")).toMatchObject({
      timezone: "UTC",
      job: { type: "card_lab.card_stats" },
    });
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
