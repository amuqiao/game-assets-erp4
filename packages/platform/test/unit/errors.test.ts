import { describe, expect, test } from "vitest";
import { z } from "zod";
import { AppError } from "../../src/errors/app-error.ts";
import { errorDefinitionProblems } from "../../src/errors/definition.ts";
import { fieldErrorsFromZod, jsonPointer } from "../../src/errors/field-errors.ts";
import { PLATFORM_ERRORS } from "../../src/errors/platform-errors.ts";
import {
  checkedExtensions,
  FAILURE_EXTENSIONS,
  internalProblem,
  ProblemMappingError,
  problemOf,
} from "../../src/errors/problem.ts";
import { createErrorRegistry } from "../../src/errors/registry.ts";

const registry = createErrorRegistry([
  ...PLATFORM_ERRORS,
  { code: "ITEM_HAS_HOLDERS", status: 409, title: "件仍被引用", retryable: false },
  { code: "ALBUM_CHANGED", status: null, title: "册已变化", retryable: false },
]);

function issues(schema: z.ZodType, input: unknown) {
  const result = schema.safeParse(input);
  if (result.success) throw new Error("expected a failure");
  return fieldErrorsFromZod(result.error.issues, input);
}

describe("field errors from zod", () => {
  const body = z.strictObject({
    name: z.string().min(2).max(4),
    count: z.int().min(1).max(9),
    tags: z.array(z.string()).max(1),
    kind: z.enum(["A", "B"]),
    code: z.string().regex(/^[A-Z]+$/),
    nested: z.strictObject({ "a/b~c": z.boolean() }),
  });

  test("maps each issue to a FieldErrorCode with a JSON Pointer into the body", () => {
    const errors = issues(body, {
      count: 10,
      tags: ["x", "y"],
      kind: "C",
      code: "abc",
      nested: { "a/b~c": "yes" },
      extra: 1,
    });
    expect(errors).toEqual([
      { pointer: "/name", code: "REQUIRED", message: "必填" },
      { pointer: "/count", code: "OUT_OF_RANGE", message: "不能大于 9" },
      { pointer: "/tags", code: "TOO_LONG", message: "最多 1 项" },
      { pointer: "/kind", code: "NOT_ALLOWED", message: "取值不在允许范围内：A / B" },
      { pointer: "/code", code: "PATTERN_MISMATCH", message: "格式不对（regex）" },
      { pointer: "/nested/a~1b~0c", code: "TYPE_MISMATCH", message: "类型不对，应为 boolean" },
      { pointer: "/extra", code: "UNKNOWN_FIELD", message: "未知字段" },
    ]);
  });

  test("string lengths are TOO_SHORT / TOO_LONG", () => {
    const base = { count: 1, tags: [], kind: "A", code: "A", nested: { "a/b~c": true } };
    expect(issues(body, { ...base, name: "x" })).toEqual([
      { pointer: "/name", code: "TOO_SHORT", message: "长度不能少于 2" },
    ]);
    expect(issues(body, { ...base, name: "xxxxx" })).toEqual([
      { pointer: "/name", code: "TOO_LONG", message: "长度不能超过 4" },
    ]);
  });

  test("a custom issue may name its code", () => {
    const schema = z.string().superRefine((_, ctx) => {
      ctx.addIssue({ code: "custom", message: "重复", params: { code: "DUPLICATE" } });
      ctx.addIssue({ code: "custom", message: "不行" });
    });
    expect(issues(schema, "x")).toEqual([
      { pointer: "", code: "DUPLICATE", message: "重复" },
      { pointer: "", code: "NOT_ALLOWED", message: "不行" },
    ]);
  });

  test("a missing enum or custom field is REQUIRED, not a wrong value", () => {
    const schema = z.strictObject({
      kind: z.enum(["A", "B"]),
      file: z.custom<Uint8Array>((v) => v instanceof Uint8Array, { params: { code: "TYPE_MISMATCH" } }),
    });
    expect(issues(schema, {}).map((e) => [e.pointer, e.code])).toEqual([
      ["/kind", "REQUIRED"],
      ["/file", "REQUIRED"],
    ]);
    expect(issues(schema, { kind: "A", file: "x" }).map((e) => [e.pointer, e.code])).toEqual([
      ["/file", "TYPE_MISMATCH"],
    ]);
  });

  test("a prefix names the request part for non-body parameters", () => {
    const result = z.strictObject({ page: z.int() }).safeParse({ page: "x" });
    if (result.success) throw new Error("expected a failure");
    expect(fieldErrorsFromZod(result.error.issues, { page: "x" }, ["query"])[0]?.pointer).toBe("/query/page");
  });

  test("jsonPointer escapes ~ and /", () => {
    expect(jsonPointer(["a/b", "c~d", 0])).toBe("/a~1b/c~0d/0");
    expect(jsonPointer([])).toBe("");
  });
});

describe("problems", () => {
  test("a registered code becomes problem+json with the registry title and the request id", () => {
    const problem = problemOf(
      new AppError("VALIDATION_FAILED", {
        detail: "画作尺寸不符",
        errors: [{ pointer: "/params/size", code: "OUT_OF_RANGE", message: "超出" }],
      }),
      registry,
      "req-1",
    );
    expect(problem).toEqual({
      type: "about:blank",
      title: "参数不成立",
      status: 422,
      detail: "画作尺寸不符",
      code: "VALIDATION_FAILED",
      errors: [{ pointer: "/params/size", code: "OUT_OF_RANGE", message: "超出" }],
      request_id: "req-1",
    });
  });

  test("registered extension members are checked and kept", () => {
    const holders = [{ kind: "ALBUM", id: "a1", name: "第一册" }];
    const problem = problemOf(new AppError("ITEM_HAS_HOLDERS", { extensions: { holders } }), registry, "r");
    expect(problem.holders).toEqual(holders);
  });

  test("unregistered members, malformed members, unknown codes and Job-only codes cannot be shown", () => {
    const map = (error: AppError) => () => problemOf(error, registry, "r");
    expect(map(new AppError("ITEM_HAS_HOLDERS", { extensions: { conflicts: [] } }))).toThrow(ProblemMappingError);
    expect(map(new AppError("ITEM_HAS_HOLDERS", { extensions: { holders: [{ id: 1 }] } }))).toThrow(
      ProblemMappingError,
    );
    expect(map(new AppError("VALIDATION_FAILED", { extensions: { title: "x" } }))).toThrow(ProblemMappingError);
    expect(map(new AppError("NO_SUCH_CODE"))).toThrow("not registered");
    expect(map(new AppError("ALBUM_CHANGED"))).toThrow("no HTTP status");
  });

  test("a member registered for Job failures is checked on failures and never shown on an HTTP problem", () => {
    const problems = [{ cell_id: "c1", code: "EXAMPLE_TOO_SHORT", message: "太短" }];
    expect(checkedExtensions("ALBUM_EXPORT_REJECTED", { problems }, FAILURE_EXTENSIONS)).toEqual({ problems });
    expect(() => checkedExtensions("ALBUM_EXPORT_REJECTED", { problems })).toThrow(ProblemMappingError);
    expect(() => checkedExtensions("ALBUM_CHANGED", { problems }, FAILURE_EXTENSIONS)).toThrow(ProblemMappingError);
    expect(() => checkedExtensions("ALBUM_EXPORT_REJECTED", { problems: [{ code: 1 }] }, FAILURE_EXTENSIONS)).toThrow(
      ProblemMappingError,
    );
  });

  test("a publish refusal carries its located problems on the HTTP problem, an export rejection only on the failure", () => {
    const problems = [{ slot_index: 2, cell_id: "c1", code: "CELL_SPEC_MISMATCH", message: "高不符" }];
    expect(checkedExtensions("ALBUM_SPEC_UNMET", { problems })).toEqual({ problems });
    expect(checkedExtensions("ALBUM_SLOTS_STALE", { problems })).toEqual({ problems });
    expect(checkedExtensions("ALBUM_DELIVERY_UNMET", { problems })).toEqual({ problems });
    expect(() => checkedExtensions("ALBUM_SPEC_UNMET", { problems }, FAILURE_EXTENSIONS)).toThrow(ProblemMappingError);
  });

  test("the internal problem says nothing about the cause", () => {
    expect(internalProblem("r")).toEqual({
      type: "about:blank",
      title: "服务内部错误",
      status: 500,
      code: "INTERNAL_ERROR",
      request_id: "r",
    });
  });

  test("error definitions are checked on their own", () => {
    expect(PLATFORM_ERRORS.flatMap(errorDefinitionProblems)).toEqual([]);
    expect(errorDefinitionProblems({ code: "bad-code", status: 200, title: " ", hint: "", retryable: false })).toEqual([
      'error code "bad-code" must be UPPER_SNAKE',
      'error code "bad-code" has status 200; use a 4xx/5xx status or null for Job-only codes',
      'error code "bad-code" has no title',
      'error code "bad-code" has an empty hint; leave it out instead',
    ]);
  });

  test("the registry refuses a code twice", () => {
    expect(() => createErrorRegistry([...PLATFORM_ERRORS, ...PLATFORM_ERRORS])).toThrow("registered twice");
  });
});
