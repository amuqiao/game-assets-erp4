import { describe, expect, test } from "vitest";
import { z } from "zod";
import type { AppError } from "../../src/errors/app-error.ts";
import { checkIfMatch, etagOf } from "../../src/http/etag.ts";
import { pageOf, pageOffset, pageResult } from "../../src/http/list.ts";
import { isLoopbackHost } from "../../src/http/local-access.ts";
import { arrayParam, booleanParam, pageParams, sortParam, sortValues } from "../../src/http/params.ts";
import { ValidationPassed, validateOnlyParam, validateOnlyResponses } from "../../src/http/validate-only.ts";

const listQuery = z.strictObject({
  ...pageParams,
  sort: sortParam(["created_at", "title"]).optional(),
  state: arrayParam(z.enum(["FAILED", "CANCELED"])).optional(),
  handled: booleanParam().optional(),
  validate_only: validateOnlyParam,
});

describe("query parameters", () => {
  test("page and page_size default to 1 and 50 and convert from text", () => {
    expect(listQuery.parse({})).toEqual({ page: 1, page_size: 50, validate_only: false });
    expect(listQuery.parse({ page: "3", page_size: "200" })).toMatchObject({ page: 3, page_size: 200 });
  });

  test("out-of-range or non-integer pages are rejected, never coerced", () => {
    for (const bad of [{ page: "0" }, { page_size: "201" }, { page: "1.5" }, { page: "abc" }, { page: "" }])
      expect(listQuery.safeParse(bad).success).toBe(false);
  });

  test("a single repeated parameter becomes a one-element array", () => {
    expect(listQuery.parse({ state: "FAILED" }).state).toEqual(["FAILED"]);
    expect(listQuery.parse({ state: ["FAILED", "CANCELED"] }).state).toEqual(["FAILED", "CANCELED"]);
  });

  test("sort is an enum array of fields and their descending forms, without repeats", () => {
    expect(sortValues(["created_at", "title"])).toEqual(["created_at", "title", "-created_at", "-title"]);
    expect(listQuery.parse({ sort: ["-created_at", "title"] }).sort).toEqual(["-created_at", "title"]);
    expect(listQuery.safeParse({ sort: "state" }).success).toBe(false);
    const repeated = listQuery.safeParse({ sort: ["title", "-title"] });
    expect(repeated.success).toBe(false);
    expect(repeated.error?.issues[0]).toMatchObject({ path: ["sort", 1], params: { code: "DUPLICATE" } });
  });

  test("booleans are only true / false", () => {
    expect(listQuery.parse({ handled: "true", validate_only: "true" })).toMatchObject({
      handled: true,
      validate_only: true,
    });
    expect(listQuery.safeParse({ handled: "1" }).success).toBe(false);
  });

  test("unknown parameters are refused", () => {
    expect(listQuery.safeParse({ q: "x" }).success).toBe(false);
  });
});

describe("list responses", () => {
  test("Page<T> and its offset", () => {
    const schema = pageOf(z.strictObject({ id: z.string() }));
    const page = pageResult([{ id: "a" }], 51, { page: 2, page_size: 50 });
    expect(schema.parse(page)).toEqual({ items: [{ id: "a" }], total: 51, page: 2, page_size: 50 });
    expect(pageOffset({ page: 3, page_size: 20 })).toBe(40);
  });
});

describe("validate_only", () => {
  test("the response map has the check result on 200 and the real result on its status", () => {
    const job = z.strictObject({ id: z.string() });
    const responses = validateOnlyResponses({ check: ValidationPassed, status: 202, result: job });
    expect(Object.keys(responses)).toEqual(["200", "202"]);
    expect(responses[200].parse({ ok: true })).toEqual({ ok: true });
  });
});

describe("ETag / If-Match", () => {
  const current = etagOf(7);

  test("tags are strong, opaque and change with the revision inputs", () => {
    expect(current).toMatch(/^"[A-Za-z0-9_-]+"$/);
    expect(etagOf(7)).toBe(current);
    expect(etagOf(8)).not.toBe(current);
    expect(etagOf(3, "digest")).not.toBe(etagOf(3, "other"));
  });

  const code = (header: string | undefined, optional?: boolean) => {
    try {
      checkIfMatch(header, current, optional === undefined ? {} : { optional });
      return "ok";
    } catch (error) {
      return (error as AppError).code;
    }
  };

  test("missing → 428, mismatch → 412, match or * passes, weak tags never match", () => {
    expect(code(undefined)).toBe("PRECONDITION_REQUIRED");
    expect(code(etagOf(6))).toBe("PRECONDITION_FAILED");
    expect(code(current)).toBe("ok");
    expect(code(`${etagOf(1)}, ${current}`)).toBe("ok");
    expect(code("*")).toBe("ok");
    expect(code(`W/${current}`)).toBe("PRECONDITION_FAILED");
  });

  test("a validate_only check may leave If-Match out, but a wrong one still fails", () => {
    expect(code(undefined, true)).toBe("ok");
    expect(code(etagOf(6), true)).toBe("PRECONDITION_FAILED");
  });
});

describe("Host check", () => {
  test("only localhost and 127.0.0.1, any port", () => {
    for (const host of ["localhost", "127.0.0.1:5401", "LOCALHOST:5400"]) expect(isLoopbackHost(host)).toBe(true);
    for (const host of ["evil.example:5401", "127.0.0.1.nip.io", "192.168.1.5:5401", "localhost:abc", ""])
      expect(isLoopbackHost(host)).toBe(false);
  });
});
