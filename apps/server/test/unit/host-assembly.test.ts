// The composition root with the real modules and the example game; how modules get Job submission.
import type { JobEngine } from "@erp4/jobs";
import type { PlatformServices } from "@erp4/platform";
import { defineGame, defineJob, z } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { AssemblyError } from "../../host/assembly/problems.ts";
import { assembleHost, GAMES } from "../../host/index.ts";
import { gameJobTypes } from "../../host/jobs/game-jobs.ts";
import { createJobsService } from "../../host/jobs/jobs-service.ts";
import { cardDraw } from "./fixtures.ts";

const platform = { database: {}, storage: {}, audit: {}, logger: {} } as unknown as PlatformServices;

describe("assembleHost", () => {
  test("assembles jobs, games and the example game; the engine types are the example's adapted Job", () => {
    const host = assembleHost({ platform, settings: { jobs: { compute_threads: 1 } } });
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

  test("the games module received the jobs service, which refuses calls until the engine is bound", () => {
    const host = assembleHost({ platform, settings: { jobs: { compute_threads: 1 } } });
    const service = host.assembled.services.get("jobs");
    expect(service).toBe(host.jobs.service);
    expect(() => host.jobs.service.types()).toThrow(/not assembled yet/);
  });
});

describe("the jobs service", () => {
  test("forwards to the engine once bound, and binds only once", () => {
    const handle = createJobsService();
    const engine = { validate: () => ({ ok: "validated" }) } as unknown as JobEngine;
    expect(() =>
      handle.service.validate({ type: "x.y", params: {}, source: "CLI", game_id: null, request_id: "r" }),
    ).toThrow(/not assembled yet/);
    handle.bind(engine, []);
    expect(handle.service.validate({ type: "x.y", params: {}, source: "CLI", game_id: null, request_id: "r" })).toEqual(
      {
        ok: "validated",
      },
    );
    expect(handle.service.types()).toEqual([]);
    expect(() => handle.bind(engine, [])).toThrow(/already bound/);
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
