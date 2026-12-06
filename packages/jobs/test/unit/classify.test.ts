// 失败分类（ADR-0014 §5）：基础设施判别、程序错误判别与按来源的存储形式。
import { AppError, createErrorRegistry, PLATFORM_ERRORS } from "@erp4/platform";
import { RegistryContractError } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { z } from "zod";
import { JOBS_ERRORS } from "../../src/contract/errors.ts";
import {
  asInfrastructure,
  InfrastructureError,
  isInfrastructureError,
  isProgramError,
  issuesDetail,
  TaskCodeError,
} from "../../src/domain/classify.ts";
import { AppFailure, failureOf, resultInvalid, storedErrorOf } from "../../src/domain/failure.ts";

const withCode = (message: string, code: string, name = "Error") => Object.assign(new Error(message), { code, name });

describe("infrastructure errors", () => {
  test.each([
    ["pg connection loss", new Error("Connection terminated unexpectedly")],
    ["pg SQLSTATE class 08", withCode("connection failure", "08006")],
    ["pg admin shutdown", withCode("terminating connection", "57P01")],
    ["pg deadlock", withCode("deadlock detected", "40P01")],
    ["Node errno", withCode("read ECONNRESET", "ECONNRESET")],
    [
      "undici fetch failure with the errno in its cause",
      new TypeError("fetch failed", { cause: withCode("x", "ECONNREFUSED") }),
    ],
    ["S3 timeout", Object.assign(new Error("Request timed out"), { name: "TimeoutError" })],
    ["an AggregateError holding one", new AggregateError([new Error("x"), withCode("y", "ETIMEDOUT")])],
    ["a cause chain", new Error("outer", { cause: new Error("inner", { cause: withCode("deep", "EAI_AGAIN") }) })],
    ["a marked error", new InfrastructureError(new Error("anything"))],
  ])("%s", (_, error) => expect(isInfrastructureError(error)).toBe(true));

  test.each([
    ["query_canceled", withCode("canceling statement due to statement timeout", "57014")],
    ["a unique violation", withCode("duplicate key", "23505")],
    ["a plain program error", new Error("solver diverged")],
    ["a TypeError", new TypeError("x is not a function")],
    ["a ZodError", z.string().safeParse(1).error],
  ])("%s is not", (_, error) => expect(isInfrastructureError(error)).toBe(false));

  test("a cycle in the cause chain ends", () => {
    const a = new Error("a");
    const b = new Error("b", { cause: a });
    Object.assign(a, { cause: b });
    expect(isInfrastructureError(a)).toBe(false);
  });
});

describe("program errors", () => {
  test("the errors of deterministic code", () => {
    expect(isProgramError(new Error("plain"))).toBe(true);
    expect(isProgramError(new TypeError("undefined is not a function"))).toBe(true);
    expect(isProgramError(new RangeError("too deep"))).toBe(true);
    expect(isProgramError(new ReferenceError("x"))).toBe(true);
    expect(isProgramError(new SyntaxError("x"))).toBe(true);
    expect(isProgramError(z.string().safeParse(1).error)).toBe(true);
    expect(isProgramError(new TaskCodeError("RangeError", "x"))).toBe(true);
  });

  test("a registry contract error is a program error, also when rebuilt from a thread", () => {
    expect(isProgramError(new RegistryContractError("layout/ring@1", "OUTPUT_INVALID", ["x"]))).toBe(true);
    expect(isProgramError(new TaskCodeError("RegistryContractError", "layout/ring@1 FAILED: x"))).toBe(true);
  });

  test("a TypeError with a cause, a subclass of Error and a thread error of another name are not", () => {
    expect(isProgramError(new TypeError("fetch failed", { cause: new Error("x") }))).toBe(false);
    class Custom extends Error {}
    expect(isProgramError(new Custom("x"))).toBe(false);
    expect(isProgramError(new TaskCodeError("CustomError", "x"))).toBe(false);
  });
});

describe("the stored form by origin", () => {
  const allowed = new Set<string>();
  const registry = createErrorRegistry([...PLATFORM_ERRORS, ...JOBS_ERRORS]);

  test("Job code's program error is JOB_EXECUTION_ERROR with a diagnostic, never retryable", () => {
    const stored = storedErrorOf(new Error("solver diverged"), allowed, "code");
    expect(stored).toEqual({ code: "JOB_EXECUTION_ERROR", detail: "Error: solver diverged" });
    expect(failureOf(registry, stored)).toMatchObject({ code: "JOB_EXECUTION_ERROR", retryable: false });
  });

  test("the same error from the engine, or an infrastructure error from Job code, is INTERNAL_ERROR without detail", () => {
    expect(storedErrorOf(new Error("x"), allowed, "engine")).toEqual({ code: "INTERNAL_ERROR" });
    expect(storedErrorOf(new InfrastructureError(new Error("x")), allowed, "code")).toEqual({ code: "INTERNAL_ERROR" });
    expect(storedErrorOf(new Error("Connection terminated unexpectedly"), allowed, "code")).toEqual({
      code: "INTERNAL_ERROR",
    });
  });

  test("an AppFailure carries its own retryability into the record", () => {
    const stored = storedErrorOf(
      new AppFailure("JOB_BATCH_ENTRY_FAILED", false),
      new Set(["JOB_BATCH_ENTRY_FAILED"]),
      "code",
    );
    expect(failureOf(registry, stored).retryable).toBe(false);
  });

  test("a result that does not match its schema names the paths, truncated to 500 characters", () => {
    const parsed = z
      .strictObject({ a: z.int(), nested: z.object({ b: z.string() }) })
      .safeParse({ a: "x", nested: { b: 1 } });
    if (parsed.success) throw new Error("expected a failure");
    const stored = resultInvalid(parsed.error);
    expect(stored.code).toBe("JOB_RESULT_INVALID");
    expect(stored.detail).toMatch(/^a: .*；nested\.b: /);
    const long = z.object({ x: z.string().max(1) }).safeParse({ x: "y".repeat(10) });
    expect(
      issuesDetail(new z.ZodError(Array.from({ length: 80 }, () => long.error?.issues[0] as z.core.$ZodIssue))).length,
    ).toBeLessThanOrEqual(500);
    expect(failureOf(registry, stored).retryable).toBe(false);
  });
});

describe("marking at a capability's boundary", () => {
  const passes = (error: unknown) => error instanceof AppError;

  test("an unmarked error becomes an InfrastructureError with the original as its cause", async () => {
    const original = new Error("pool is closed");
    const error = await asInfrastructure(() => Promise.reject(original), passes).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(InfrastructureError);
    expect((error as Error).cause).toBe(original);
  });

  test("a business error passes unchanged and a value is returned as is", async () => {
    const business = new AppError("X");
    await expect(asInfrastructure(() => Promise.reject(business), passes)).rejects.toBe(business);
    await expect(asInfrastructure(async () => 7, passes)).resolves.toBe(7);
  });
});
