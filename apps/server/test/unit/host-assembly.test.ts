// The composition root with the real modules and the example game; how modules get Job submission.
import { type AnyJobType, createJobEngine, type OrchestrationContext } from "@erp4/jobs";
import { createLogger, type Database, type PlatformServices } from "@erp4/platform";
import { defineJob, z } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { assembleHost, GAMES } from "../../host/index.ts";
import { gameJobTypes } from "../../host/jobs/game-jobs.ts";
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
  test("assembles jobs, games and the example game; the engine types are the example's adapted Job", () => {
    const host = assembleHost({
      platform,
      settings: { jobs: { compute_threads: 1 }, items: { import_max_bytes: 1024 } },
      engine,
    });
    expect([...host.assembled.services.keys()]).toEqual(["jobs", "games", "items"]);
    // Modules build dependencies first, ties in listing order: jobs, games, items (depends on games), production.
    expect(host.assembled.routes.map((r) => `${r.owner} ${r.value.method} ${r.value.url}`)).toEqual([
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
      "module production GET /api/games/:game_id/jobs",
      "module production POST /api/games/:game_id/jobs",
      "module production GET /api/games/:game_id/jobs/:job_id",
      "module production POST /api/games/:game_id/jobs/:job_id([^:/]+)::retry",
      "module production POST /api/games/:game_id/jobs/:job_id([^:/]+)::cancel",
      "module production GET /api/games/:game_id/jobs/:job_id/attempts",
    ]);
    expect(host.types.map((t) => [t.type, t.kind, t.execution, t.queue])).toEqual([
      ["notes.tally", "PLAIN", "LEAF", "jobs.default"],
    ]);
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
    expect(() => service.validate({ type: "x.y", params: {}, source: "CLI", game_id: null, request_id: "r" })).toThrow(
      /not frozen/,
    );
    await expect(service.cancel("job")).rejects.toThrow(/not frozen/);
  });
});

describe("game Job adapters", () => {
  const types = () => new Map(gameJobTypes([validGame()]).map((t) => [t.type, t]));

  test("every game kind becomes an engine type; orchestrations default to the orchestration queue", () => {
    expect(
      [...types().values()].map((t) => [
        t.type,
        t.kind,
        t.execution,
        t.queue,
        t.execution === "ORCHESTRATED" ? t.childTypes : null,
      ]),
    ).toEqual([
      ["card.draw", "PRODUCTION", "LEAF", "jobs.default", null],
      ["deck.build", "PRODUCTION", "ORCHESTRATED", "jobs.orchestration", ["card.stats"]],
      ["card.draw_many", "BATCH", "ORCHESTRATED", "jobs.orchestration", ["card.draw"]],
      ["card.stats", "PLAIN", "LEAF", "jobs.default", null],
    ]);
  });

  test("a production type accepts the platform's preference and target_grade besides the game's parameters", () => {
    const draw = types().get("card.draw") as AnyJobType;
    expect(z.toJSONSchema(draw.params, { io: "input" })).toMatchObject({
      properties: {
        count: { type: "integer" },
        theme: { type: "string" },
        preference: { enum: ["power_first"], default: "power_first" },
        target_grade: { type: "string", "x-ref": { kind: "GRADE", product: "card" } },
      },
      required: ["count", "theme"],
    });
    expect(draw.params.parse({ count: 1, theme: "火" })).toEqual({ count: 1, theme: "火", preference: "power_first" });
  });

  test("production and batch types fail with NOT_IMPLEMENTED until the production module runs them", async () => {
    const draw = types().get("card.draw") as AnyJobType;
    const batch = types().get("card.draw_many") as AnyJobType;
    expect(draw.errors).toEqual(["CARD_LAB_DECK_EMPTY", "NOT_IMPLEMENTED"]);
    if (draw.execution !== "LEAF" || batch.execution !== "ORCHESTRATED") throw new Error("unexpected executions");
    await expect(draw.execute({} as never, {})).rejects.toMatchObject({ code: "NOT_IMPLEMENTED" });
    await expect(batch.run({} as never, {})).rejects.toMatchObject({ code: "NOT_IMPLEMENTED" });
  });

  test("a composite runs the game's code with the SDK's orchestration context", async () => {
    const combo = defineJob({
      type: "card.combo",
      title: "组合",
      description: "组合",
      kind: "COMPOSITE",
      execution: "ORCHESTRATED",
      child_types: ["card.stats"],
      params: z.strictObject({}),
      result: z.unknown(),
      async run(ctx) {
        const before = await ctx.step("count", async () => 2);
        await ctx.submitChild("a", "card.stats", {}, { required: false });
        const waited = await ctx.awaitChildren(["a"]);
        const failed = waited.children.a;
        if (failed?.state !== "SUCCEEDED") ctx.fail("CARD_LAB_DECK_EMPTY", failed?.code);
        return { before, waited };
      },
    });
    const [type] = gameJobTypes([{ ...validGame(), jobs: [combo] }]);
    if (type?.execution !== "ORCHESTRATED") throw new Error("expected an orchestrated type");
    expect(type).toMatchObject({ kind: "COMPOSITE", queue: "jobs.orchestration", childTypes: ["card.stats"] });
    const submitted: unknown[] = [];
    const outcome = (state: "SUCCEEDED" | "FAILED") =>
      ({
        kind: "DONE",
        children: { a: state === "SUCCEEDED" ? { state, job_id: "c", result: 1 } : { state, job_id: "c", code: "X" } },
      }) as const;
    const engineContext = (state: "SUCCEEDED" | "FAILED") =>
      ({
        job_id: "j",
        params: {},
        step: async (_name: string, work: (signal: AbortSignal) => Promise<unknown>) =>
          work(new AbortController().signal),
        submitChild: async (...args: unknown[]) => {
          submitted.push(args);
        },
        awaitChildren: async () => outcome(state),
      }) as unknown as OrchestrationContext<unknown>;
    await expect(type.run(engineContext("SUCCEEDED"), {})).resolves.toEqual({
      before: 2,
      waited: outcome("SUCCEEDED"),
    });
    expect(submitted).toEqual([["a", "card.stats", {}, { required: false }]]);
    // ctx.fail ends the Job with the declared code, as an AppError the engine records.
    await expect(type.run(engineContext("FAILED"), {})).rejects.toMatchObject({
      name: "AppError",
      code: "CARD_LAB_DECK_EMPTY",
      detail: "X",
    });
  });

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
