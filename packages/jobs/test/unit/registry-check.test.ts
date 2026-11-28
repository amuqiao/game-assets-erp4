import { createErrorRegistry, createLogger, type Database, PLATFORM_ERRORS } from "@erp4/platform";
import { describe, expect, test } from "vitest";
import { z } from "zod";
import { type AnyJobType, defineJob, defineQueue } from "../../src/contract/define.ts";
import { JOBS_ERRORS } from "../../src/contract/errors.ts";
import { JobRegistryError, registryProblems } from "../../src/domain/registry-check.ts";
import { createJobEngine } from "../../src/engine.ts";

const leaf = (type: string, queue: string, extra: Partial<AnyJobType> = {}) =>
  defineJob({
    type,
    title: type,
    description: "",
    visibility: "PUBLIC",
    kind: "PLAIN",
    execution: "LEAF",
    queue,
    params: z.strictObject({ key: z.string() }),
    result: z.null(),
    errors: [],
    execute: async () => null,
    ...(extra as object),
  });

const orchestrated = (type: string, queue: string, childTypes: string[]) =>
  defineJob({
    type,
    title: type,
    description: "",
    visibility: "PUBLIC",
    kind: "COMPOSITE",
    execution: "ORCHESTRATED",
    queue,
    params: z.strictObject({}),
    result: z.null(),
    errors: [],
    childTypes,
    run: async () => null,
  });

const limited = defineQueue({ name: "q.limited", globalConcurrency: 4 });
const open = defineQueue({ name: "q.open" });
const partitioned = defineQueue({ name: "q.partitioned", partitionConcurrency: 1 });
const known = (code: string) => ["FIXTURE_X"].includes(code);

describe("engine assembly checks", () => {
  test("a valid registry has no problems", () => {
    const types = [orchestrated("t.parent", "q.open", ["t.child"]), leaf("t.child", "q.limited")];
    expect(registryProblems(types, [limited, open], known)).toEqual([]);
  });

  test("queue dead-lock: an orchestration on a limited queue its descendants also use is rejected", () => {
    const types = [
      orchestrated("t.parent", "q.limited", ["t.middle"]),
      orchestrated("t.middle", "q.open", ["t.child"]),
      leaf("t.child", "q.limited"),
    ];
    expect(registryProblems(types, [limited, open], known)).toEqual([
      expect.stringContaining(
        "job type t.parent: queue q.limited has limits and is also used by its descendants t.child",
      ),
    ]);
  });

  test("an unlimited queue shared with descendants is fine", () => {
    const types = [orchestrated("t.parent", "q.open", ["t.child"]), leaf("t.child", "q.open")];
    expect(registryProblems(types, [open], known)).toEqual([]);
  });

  test("everything wrong is reported at once", () => {
    const types = [
      leaf("t.part", "q.partitioned"),
      leaf("BadName", "q.missing", { errors: ["NOPE"], timeout_ms: 0 } as Partial<AnyJobType>),
      leaf("t.retry", "q.open", { retry: { max: 0, backoff_ms: 10, on: ["FIXTURE_X"] } } as Partial<AnyJobType>),
      orchestrated("t.parent", "q.open", ["t.ghost"]),
      leaf("t.part", "q.open"),
    ];
    const problems = registryProblems(types, [open, partitioned, open], known);
    expect(problems).toEqual(
      expect.arrayContaining([
        "queue q.open is declared twice",
        "job type t.part is registered twice",
        expect.stringContaining(
          "job type t.part: queue q.partitioned is partitioned, so the type needs a partitionKey",
        ),
        expect.stringContaining("job type BadName: name must be"),
        "job type BadName: queue q.missing is not declared",
        "job type BadName: timeout_ms must be a positive integer",
        "job type BadName: error code NOPE is not registered",
        "job type t.retry: retry.max must be a positive integer",
        "job type t.retry: retry.on code FIXTURE_X is not in its errors",
        "job type t.parent: child type t.ghost is not registered",
      ]),
    );
  });

  test("freeze refuses an invalid registry before touching anything", () => {
    const engine = createJobEngine({
      database: {} as Database,
      databaseUrl: "postgres://unused/unused",
      logger: createLogger({ level: "fatal" }),
      audit: { record: async () => undefined },
    });
    engine.register({
      types: [orchestrated("t.parent", "q.limited", ["t.child"]), leaf("t.child", "q.limited")],
      queues: [limited],
    });
    const freeze = () => engine.freeze(createErrorRegistry([...PLATFORM_ERRORS, ...JOBS_ERRORS]));
    expect(freeze).toThrow(JobRegistryError);
    expect(freeze).toThrow(/dead-lock|has limits/);
  });
});

describe("engine lifecycle", () => {
  const errors = createErrorRegistry([...PLATFORM_ERRORS, ...JOBS_ERRORS]);
  const create = () =>
    createJobEngine({
      // Never touched before connect / launchWorker (the offline OpenAPI export builds an engine too).
      database: new Proxy({}, { get: () => expect.unreachable("database touched") }) as Database,
      databaseUrl: "postgres://unused/unused",
      logger: createLogger({ level: "fatal" }),
      audit: { record: async () => undefined },
    });
  const request = { type: "t.one", params: { key: "k" }, source: "CLI", game_id: null, request_id: "r" } as const;

  test("types are registered in parts after creation; every call before freeze throws", async () => {
    const engine = create();
    engine.register({ types: [leaf("t.one", "q.free")], queues: [] });
    engine.register({ types: [leaf("t.two", "q.free")], queues: [defineQueue({ name: "q.free" })] });
    expect(() => engine.validate(request)).toThrow(/not frozen/);
    expect(() => engine.types()).toThrow(/not frozen/);
    await expect(engine.connect()).rejects.toThrow(/not frozen/);
    await expect(engine.launchWorker()).rejects.toThrow(/not frozen/);
    engine.freeze(errors);
    expect(engine.types().map((t) => t.type)).toEqual(["t.one", "t.two"]);
    expect(engine.validate(request)).toMatchObject({ type: { type: "t.one" } });
  });

  test("after freeze nothing more can be registered and it cannot freeze again", () => {
    const engine = create();
    engine.register({ types: [], queues: [] });
    engine.freeze(errors);
    expect(() => engine.register({ types: [leaf("t.late", "q.free")], queues: [] })).toThrow(/frozen/);
    expect(() => engine.freeze(errors)).toThrow(/frozen/);
  });
});
