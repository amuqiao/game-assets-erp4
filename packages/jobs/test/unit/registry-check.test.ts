import { createErrorRegistry, createLogger, type Database, type ObjectStorage, PLATFORM_ERRORS } from "@erp4/platform";
import { describe, expect, test } from "vitest";
import { z } from "zod";
import {
  type AnyJobType,
  COMPUTE_ORCHESTRATION_QUEUE_NAME,
  COMPUTE_QUEUE_NAME,
  defineJob,
  defineQueue,
} from "../../src/contract/define.ts";
import { JOBS_ERRORS } from "../../src/contract/errors.ts";
import { JobRegistryError, registryProblems } from "../../src/domain/registry-check.ts";
import { createJobEngine } from "../../src/engine.ts";
import {
  computeOrchestrationQueue,
  computeQueue,
  DEFAULT_QUEUE,
  HOT_QUEUE_POLLING_MS,
  ORCHESTRATION_QUEUE,
} from "../../src/module.ts";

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

  test("the CPU queue takes leaves under an orchestration, but no orchestration itself", () => {
    const cpu = computeQueue(2);
    const orchestration = defineQueue({ name: "q.orchestration", workerConcurrency: 64 });
    const fine = [orchestrated("t.root", "q.orchestration", ["t.search"]), leaf("t.search", COMPUTE_QUEUE_NAME)];
    expect(registryProblems(fine, [orchestration, cpu], known)).toEqual([]);
    const wrong = [orchestrated("t.root", COMPUTE_QUEUE_NAME, ["t.other"]), leaf("t.other", "q.orchestration")];
    expect(registryProblems(wrong, [orchestration, cpu], known)).toEqual([
      "job type t.root: queue jobs.compute is for leaf types only; orchestration waits would hold its slots",
    ]);
  });

  test("the compute-orchestration queue takes orchestrations over CPU leaves, and no leaf (ADR-0015 §3)", () => {
    const cpu = computeQueue(2);
    const heavy = computeOrchestrationQueue(2);
    expect(heavy).toMatchObject({ name: COMPUTE_ORCHESTRATION_QUEUE_NAME, workerConcurrency: 4 });
    const fine = [
      orchestrated("t.root", COMPUTE_ORCHESTRATION_QUEUE_NAME, ["t.search"]),
      leaf("t.search", COMPUTE_QUEUE_NAME),
    ];
    expect(registryProblems(fine, [heavy, cpu], known)).toEqual([]);
    expect(registryProblems([leaf("t.leaf", COMPUTE_ORCHESTRATION_QUEUE_NAME)], [heavy, cpu], known)).toEqual([
      "job type t.leaf: queue jobs.compute_orchestration is for orchestrated types only",
    ]);
  });

  test("the hot queues poll at 200 ms; the other platform queues keep DBOS's default (ADR-0014 §8)", () => {
    expect(HOT_QUEUE_POLLING_MS).toBe(200);
    for (const queue of [ORCHESTRATION_QUEUE, DEFAULT_QUEUE, computeQueue(2), computeOrchestrationQueue(2)])
      expect(queue.minPollingIntervalMs).toBe(200);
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

  test("a file-writing type's result must be an object schema without files (the shell adds them)", () => {
    const files = (type: string, result: z.ZodType) =>
      defineJob({
        type,
        title: type,
        description: "",
        visibility: "PUBLIC",
        kind: "PLAIN",
        execution: "LEAF",
        files: true,
        queue: "q.open",
        params: z.strictObject({}),
        result,
        errors: [],
        execute: async () => ({ value: {}, files: [] }),
      });
    const types = [
      files("t.good", z.strictObject({ count: z.int() })),
      files("t.scalar", z.null()),
      files("t.clash", z.strictObject({ files: z.array(z.string()) })),
    ];
    expect(registryProblems(types as AnyJobType[], [open], known)).toEqual([
      "job type t.scalar: a file-writing type's result must be an object schema without a files key",
      "job type t.clash: a file-writing type's result must be an object schema without a files key",
    ]);
  });

  test("freeze refuses an invalid registry before touching anything", () => {
    const engine = createJobEngine({
      database: {} as Database,
      databaseUrl: "postgres://unused/unused",
      logger: createLogger({ level: "fatal" }),
      audit: { record: async () => undefined },
      storage: {} as ObjectStorage,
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
      storage: new Proxy({}, { get: () => expect.unreachable("storage touched") }) as ObjectStorage,
    });
  const request = { type: "t.one", params: { key: "k" }, source: "CLI", game_id: null, request_id: "r" } as const;

  test("types are registered in parts after creation; every call before freeze throws", async () => {
    const engine = create();
    engine.register({ types: [leaf("t.one", "q.free")], queues: [] });
    engine.register({ types: [leaf("t.two", "q.free")], queues: [defineQueue({ name: "q.free" })] });
    expect(() => engine.validate({} as never, request)).toThrow(/not frozen/);
    expect(() => engine.types()).toThrow(/not frozen/);
    await expect(engine.connect()).rejects.toThrow(/not frozen/);
    await expect(engine.launchWorker()).rejects.toThrow(/not frozen/);
    engine.freeze(errors);
    expect(engine.types().map((t) => t.type)).toEqual(["t.one", "t.two"]);
  });

  test("after freeze nothing more can be registered and it cannot freeze again", () => {
    const engine = create();
    engine.register({ types: [], queues: [] });
    engine.freeze(errors);
    expect(() => engine.register({ types: [leaf("t.late", "q.free")], queues: [] })).toThrow(/frozen/);
    expect(() => engine.freeze(errors)).toThrow(/frozen/);
  });
});

test("native tasks validate the same flow bindings as game declarations", () => {
  const child = leaf("t.child", "q.limited");
  const parent = { ...orchestrated("t.parent", "q.open", [child.type]), steps: [{ key: "prepare", title: "准备" }] };
  const flow = [
    { key: "prepare", title: "准备", kind: "STEP", after: [] },
    { key: "children", title: "子任务", kind: "CHILD", child_types: [child.type], after: ["prepare"] },
  ] as const;
  expect(registryProblems([{ ...parent, flow }, child], [limited, open], known)).toEqual([]);
  for (const invalid of [
    [{ ...flow[0], key: "unknown" }],
    [{ ...flow[1], after: [], child_types: ["t.missing"] }],
    [flow[0], { ...flow[1], after: ["unknown"] }],
    [flow[0], flow[0]],
    [
      { ...flow[1], after: [] },
      { ...flow[1], key: "again", after: [] },
    ],
  ])
    expect(registryProblems([{ ...parent, flow: invalid }, child], [limited, open], known)).toEqual([
      expect.stringContaining("Invalid production flow"),
    ]);
});
