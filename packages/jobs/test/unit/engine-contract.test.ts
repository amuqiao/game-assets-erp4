// The engine's M5 contract without a database (ADR-0014 §7, ADR-0015 §6, ADR-0017 §2, ADR-0027): scanners come with
// `register` and are checked at `freeze`; step titles are checked with the types; `checkDefinition` checks a stored
// submission's type and parameters only and reports visibility and kind.
import { createErrorRegistry, createLogger, type Database, type ObjectStorage, PLATFORM_ERRORS } from "@erp4/platform";
import { expect, test } from "vitest";
import { z } from "zod";
import { type AnyJobType, defineJob, defineQueue } from "../../src/contract/define.ts";
import { JOBS_ERRORS } from "../../src/contract/errors.ts";
import { createJobEngine } from "../../src/engine.ts";

const queue = defineQueue({ name: "q.open" });
const errors = createErrorRegistry([...PLATFORM_ERRORS, ...JOBS_ERRORS]);

const leaf = (type: string, extra: Partial<AnyJobType> = {}) =>
  defineJob({
    type,
    title: type,
    description: "",
    visibility: "PUBLIC",
    kind: "PLAIN",
    execution: "LEAF",
    queue: queue.name,
    params: z.strictObject({ count: z.int().min(1) }),
    result: z.null(),
    errors: [],
    execute: async () => null,
    ...(extra as object),
  });

const engine = () =>
  createJobEngine({
    database: {} as Database,
    databaseUrl: "postgres://unused/unused",
    logger: createLogger({ level: "fatal" }),
    audit: { record: async () => undefined },
    storage: {} as ObjectStorage,
  });

const scanner = (name: string) => ({ name, scan: async () => undefined });

test("scanners register with the types, before freeze only, and a name twice is a registry problem", () => {
  const twice = engine();
  twice.register({ types: [leaf("t.a")], queues: [queue], scanners: [scanner("schedules")] });
  twice.register({ types: [], queues: [], scanners: [scanner("schedules")] });
  expect(() => twice.freeze(errors)).toThrow(/scanner schedules is registered twice/);

  const frozen = engine();
  frozen.register({ types: [leaf("t.a")], queues: [queue] });
  frozen.freeze(errors);
  expect(() => frozen.register({ types: [], queues: [], scanners: [scanner("late")] })).toThrow(/frozen/);
});

test("step titles need one title per key and no empty one", () => {
  const steps = engine();
  steps.register({
    types: [
      leaf("t.a", {
        steps: [
          { key: "draft", title: "起草" },
          { key: "draft", title: "再起草" },
          { key: "settle", title: " " },
        ],
      }),
    ],
    queues: [queue],
  });
  expect(() => steps.freeze(errors)).toThrow(/step draft has more than one title[\s\S]*need a key and a title/);
});

test("checkDefinition checks the type and its parameters only, and reports visibility and kind", () => {
  const checked = engine();
  checked.register({ types: [leaf("t.a"), leaf("t.hidden", { visibility: "INTERNAL" })], queues: [queue] });
  expect(() => checked.checkDefinition("t.a", { count: 1 })).toThrow(/not frozen/);
  checked.freeze(errors);
  expect(checked.checkDefinition("t.a", { count: 1 })).toEqual({ visibility: "PUBLIC", kind: "PLAIN" });
  expect(checked.checkDefinition("t.hidden", { count: 1 })).toEqual({ visibility: "INTERNAL", kind: "PLAIN" });
  expect(() => checked.checkDefinition("t.gone", {})).toThrow(expect.objectContaining({ code: "JOB_TYPE_NOT_FOUND" }));
  expect(() => checked.checkDefinition("t.a", { count: 0 })).toThrow(
    expect.objectContaining({
      code: "VALIDATION_FAILED",
      errors: [expect.objectContaining({ pointer: "/params/count", code: "OUT_OF_RANGE" })],
    }),
  );
});
