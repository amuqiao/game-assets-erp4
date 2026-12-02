import { AppError, createErrorRegistry, PLATFORM_ERRORS } from "@erp4/platform";
import { describe, expect, test } from "vitest";
import { z } from "zod";
import { defineJob } from "../../src/contract/define.ts";
import { JOBS_ERRORS } from "../../src/contract/errors.ts";
import { canonicalJson, paramsHash } from "../../src/domain/canonical.ts";
import { attemptSummaries, jobCost, sumCosts } from "../../src/domain/cost.ts";
import { deadlineOf } from "../../src/domain/deadline.ts";
import { failureOf, storedErrorOf } from "../../src/domain/failure.ts";
import { fingerprintOf } from "../../src/domain/fingerprint.ts";
import { autoRetry } from "../../src/domain/retry.ts";

describe("canonical hashes", () => {
  test("key order does not matter", () => {
    expect(canonicalJson({ b: 1, a: [{ d: 2, c: 3 }] })).toBe('{"a":[{"c":3,"d":2}],"b":1}');
    expect(paramsHash("t.x", { a: 1, b: 2 })).toBe(paramsHash("t.x", { b: 2, a: 1 }));
    expect(paramsHash("t.x", { a: 1 })).not.toBe(paramsHash("t.y", { a: 1 }));
  });

  test("the fingerprint follows the parameter schema and the code version", () => {
    const base = {
      type: "t.x",
      title: "",
      description: "",
      visibility: "PUBLIC",
      kind: "PLAIN",
      execution: "LEAF",
      queue: "q",
      result: z.null(),
      errors: [],
      execute: async () => null,
    } as const;
    const a = defineJob({ ...base, params: z.strictObject({ n: z.int() }) });
    const b = defineJob({ ...base, params: z.strictObject({ n: z.string() }) });
    expect(fingerprintOf(a)).toBe(fingerprintOf({ ...a }));
    expect(fingerprintOf(a)).not.toBe(fingerprintOf(b));
    expect(fingerprintOf(a)).not.toBe(fingerprintOf({ ...a, codeVersion: "2" }));
  });
});

describe("automatic retry", () => {
  const policy = { max: 2, backoff_ms: 100, on: ["FLAKY"] };
  test("listed, retryable, known spending, retries left → exponential backoff", () => {
    expect(autoRetry(policy, 1, { code: "FLAKY" }, true)).toEqual({ retry: true, delayMs: 100 });
    expect(autoRetry(policy, 2, { code: "FLAKY" }, true)).toEqual({ retry: true, delayMs: 200 });
    expect(autoRetry(policy, 3, { code: "FLAKY" }, true)).toEqual({ retry: false });
  });
  test("never for unlisted, non-retryable, unknown spending or without a policy", () => {
    expect(autoRetry(policy, 1, { code: "OTHER" }, true).retry).toBe(false);
    expect(autoRetry(policy, 1, { code: "FLAKY" }, false).retry).toBe(false);
    expect(autoRetry({ ...policy, on: ["COST_UNKNOWN"] }, 1, { code: "COST_UNKNOWN" }, true).retry).toBe(false);
    expect(autoRetry(undefined, 1, { code: "FLAKY" }, true).retry).toBe(false);
    // The deadline belongs to the attempt: a retry within the same attempt cannot beat it, even when listed.
    expect(autoRetry({ ...policy, on: ["JOB_TIMEOUT"] }, 1, { code: "JOB_TIMEOUT" }, true).retry).toBe(false);
  });
});

describe("failures", () => {
  const registry = createErrorRegistry([
    ...PLATFORM_ERRORS,
    ...JOBS_ERRORS,
    { code: "G_X", status: null, title: "x", retryable: true },
  ]);
  test("declared codes keep their code; others become INTERNAL_ERROR", () => {
    expect(storedErrorOf(new AppError("G_X", { detail: "d" }), new Set(["G_X"]), "code")).toEqual({
      code: "G_X",
      detail: "d",
    });
    expect(storedErrorOf(new AppError("G_X"), new Set(), "code")).toMatchObject({ code: "INTERNAL_ERROR" });
    expect(storedErrorOf(new TypeError("boom"), new Set(["G_X"]), "engine")).toEqual({ code: "INTERNAL_ERROR" });
  });
  test("the record takes title and hint from the registry; retryable may be overridden", () => {
    expect(failureOf(registry, { code: "JOB_TIMEOUT" })).toEqual({
      code: "JOB_TIMEOUT",
      title: "执行超时",
      hint: "可以重试",
      retryable: true,
    });
    expect(failureOf(registry, { code: "JOB_CHILD_FAILED", retryable: false }).retryable).toBe(false);
    expect(() => failureOf(registry, { code: "NOPE" })).toThrow("not registered");
  });
});

describe("cost", () => {
  test("sums per currency; PENDING wins; free is null", () => {
    expect(sumCosts([null, null])).toBeNull();
    expect(
      sumCosts([
        { status: "CONFIRMED", micros: { USD: 1 } },
        { status: "PENDING", micros: { USD: 2, CNY: 5 } },
      ]),
    ).toEqual({ status: "PENDING", micros: { USD: 3, CNY: 5 } });
  });
  test("an attempt's summary includes the child attempts it opened; the Job sums its attempts", () => {
    const usd = (n: number) => ({ status: "CONFIRMED" as const, micros: { USD: n } });
    const attempts = [
      { job_id: "p", attempt: 1, parent_job_id: null, parent_attempt: null, cost: null },
      { job_id: "p", attempt: 2, parent_job_id: null, parent_attempt: null, cost: usd(1) },
      { job_id: "c", attempt: 1, parent_job_id: "p", parent_attempt: 1, cost: usd(10) },
      { job_id: "c", attempt: 2, parent_job_id: "p", parent_attempt: 2, cost: usd(100) },
      { job_id: "g", attempt: 1, parent_job_id: "c", parent_attempt: 2, cost: usd(1000) },
    ];
    const summaries = attemptSummaries(attempts);
    expect(summaries.get("p#1")).toEqual(usd(10));
    expect(summaries.get("p#2")).toEqual(usd(1101));
    expect(jobCost("p", attempts)).toEqual(usd(1111));
    expect(jobCost("c", attempts)).toEqual(usd(1110));
  });
});

describe("deadlines", () => {
  const t0 = new Date("2026-01-01T00:00:00Z");
  test("own timeout, capped by the parent's deadline", () => {
    expect(deadlineOf(t0, undefined, null)).toBeNull();
    expect(deadlineOf(t0, 1000, null)).toEqual(new Date("2026-01-01T00:00:01Z"));
    expect(deadlineOf(t0, 5000, new Date("2026-01-01T00:00:02Z"))).toEqual(new Date("2026-01-01T00:00:02Z"));
    expect(deadlineOf(t0, undefined, new Date("2026-01-01T00:00:02Z"))).toEqual(new Date("2026-01-01T00:00:02Z"));
  });
});
