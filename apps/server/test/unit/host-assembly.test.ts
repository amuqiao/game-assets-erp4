// The composition root with the real modules and the example game; how modules get Job submission.
import { createJobEngine } from "@erp4/jobs";
import { createLogger, type Database, type PlatformServices } from "@erp4/platform";
import { defineGame, defineJob, z } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { AssemblyError } from "../../host/assembly/problems.ts";
import { assembleHost, GAMES } from "../../host/index.ts";
import { gameJobTypes } from "../../host/jobs/game-jobs.ts";
import { type JobsService, jobsServiceOf } from "../../host/jobs/jobs-service.ts";
import { cardDraw } from "./fixtures.ts";

const platform = {
  database: {},
  storage: {},
  audit: {},
  logger: createLogger({ level: "fatal" }),
} as unknown as PlatformServices;
const engine = { databaseUrl: "postgres://unused/unused", computeThreads: 1 };

describe("assembleHost", () => {
  test("assembles jobs, games and the example game; the engine types are the example's adapted Job", () => {
    const host = assembleHost({ platform, settings: { jobs: { compute_threads: 1 } }, engine });
    expect([...host.assembled.services.keys()]).toEqual(["jobs", "games"]);
    expect(host.assembled.routes.map((r) => `${r.value.method} ${r.value.url}`)).toEqual([
      "GET /api/games",
      "GET /api/games/:game_id/products",
      "GET /api/games/:game_id/job-types",
    ]);
    expect(host.types.map((t) => [t.type, t.kind, t.execution, t.queue])).toEqual([
      ["notes.tally", "PLAIN", "LEAF", "jobs.default"],
    ]);
    expect(host.queues.map((q) => q.name)).toEqual(["jobs.orchestration", "jobs.default"]);
    expect(host.assembled.registry.games).toEqual(GAMES);
  });

  test("the games module received the jobs service: a view of the engine, frozen with every assembled type", () => {
    const host = assembleHost({ platform, settings: { jobs: { compute_threads: 1 } }, engine });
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
  test("kinds the host cannot run yet fail assembly, all listed at once", () => {
    const orchestrated = defineJob({
      type: "card.combo",
      title: "组合",
      description: "组合",
      kind: "PLAIN",
      execution: "ORCHESTRATED",
      params: z.strictObject({}),
      result: z.strictObject({}),
      async run() {
        return {};
      },
    });
    const game = defineGame({
      id: "card-lab",
      title: "卡",
      errorPrefix: "CARD_LAB",
      products: [],
      jobs: [cardDraw, orchestrated],
    });
    const error = (() => {
      try {
        gameJobTypes([game]);
      } catch (e) {
        return e;
      }
    })();
    expect(error).toBeInstanceOf(AssemblyError);
    expect((error as AssemblyError).problems).toEqual([
      'game card-lab job "card.draw": kind PRODUCTION runs from M2 (production module)',
      'game card-lab job "card.combo": ORCHESTRATED plain types run from M2',
    ]);
  });
});
