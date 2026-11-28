import { Writable } from "node:stream";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { z } from "zod";
import { currentContext } from "../../src/context/request-context.ts";
import { AppError } from "../../src/errors/app-error.ts";
import { PLATFORM_ERRORS } from "../../src/errors/platform-errors.ts";
import { createErrorRegistry } from "../../src/errors/registry.ts";
import { checkIfMatch, etagOf } from "../../src/http/etag.ts";
import { pageOf, pageResult } from "../../src/http/list.ts";
import { pageParams, sortParam } from "../../src/http/params.ts";
import { createHttpServer, type HttpServer } from "../../src/http/server.ts";
import {
  VALIDATION_PASSED,
  ValidationPassed,
  validateOnlyParam,
  validateOnlyResponses,
} from "../../src/http/validate-only.ts";
import { createLogger } from "../../src/logging/logger.ts";

const errors = createErrorRegistry([
  ...PLATFORM_ERRORS,
  { code: "ITEM_HAS_HOLDERS", status: 409, title: "件仍被引用", retryable: false },
]);
const logLines: Record<string, unknown>[] = [];
const logger = createLogger({
  level: "info",
  destination: new Writable({
    write(chunk, _encoding, done) {
      logLines.push(JSON.parse(String(chunk)));
      done();
    },
  }),
});

let app: HttpServer;
let revision = 1;
const HOST = { host: "127.0.0.1:5401" };
const WRITE = { ...HOST, "x-client": "WORKBENCH" };

beforeAll(async () => {
  app = await createHttpServer({ logger, errors });
  app.get(
    "/api/games/:game_id/things",
    {
      schema: {
        params: z.strictObject({ game_id: z.string() }),
        querystring: z.strictObject({ ...pageParams, sort: sortParam(["title"]).optional() }),
        response: { 200: pageOf(z.strictObject({ id: z.string() })) },
      },
    },
    async (request) => pageResult([{ id: "t1" }], 1, request.query),
  );
  app.get("/api/context/:game_id", async () => ({ ...currentContext() }));
  app.post(
    "/api/games/:game_id/jobs",
    {
      schema: {
        params: z.strictObject({ game_id: z.string() }),
        querystring: z.strictObject({ validate_only: validateOnlyParam }),
        body: z.strictObject({ type: z.string(), params: z.strictObject({ count: z.int().min(1) }) }),
        response: validateOnlyResponses({
          check: ValidationPassed,
          status: 202,
          result: z.strictObject({ id: z.string() }),
        }),
      },
    },
    async (request, reply) => {
      if (request.body.type === "missing") throw new AppError("VALIDATION_FAILED", { detail: "类型不存在" });
      if (request.query.validate_only) return VALIDATION_PASSED;
      return reply.code(202).send({ id: "job-1" });
    },
  );
  app.delete("/api/items/:id", async () => {
    throw new AppError("ITEM_HAS_HOLDERS", { extensions: { holders: [{ kind: "ALBUM", id: "a1", name: "第一册" }] } });
  });
  app.get("/api/boom", async () => {
    throw new Error("database password leaked in message");
  });
  app.get("/api/albums/1", async (_request, reply) => reply.header("etag", etagOf(revision)).send({ revision }));
  app.post("/api/albums/1/:publish", async (request) => {
    checkIfMatch(request.headers["if-match"], etagOf(revision));
    revision += 1;
    return { revision };
  });
  await app.ready();
});

afterAll(() => app.close());

describe("request context", () => {
  test("every response echoes a request id; a valid X-Request-Id is kept", async () => {
    const generated = await app.inject({ method: "GET", url: "/api/games/example/things", headers: HOST });
    expect(generated.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
    const given = await app.inject({
      method: "GET",
      url: "/api/games/example/things",
      headers: { ...HOST, "x-request-id": "cli.42" },
    });
    expect(given.headers["x-request-id"]).toBe("cli.42");
  });

  test("an invalid X-Request-Id is refused with a fresh id", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/games/example/things",
      headers: { ...HOST, "x-request-id": "bad id!" },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: "INVALID_REQUEST", errors: [{ pointer: "/headers/x-request-id" }] });
    expect(response.json().request_id).toBe(response.headers["x-request-id"]);
  });

  test("handlers see request_id, source from X-Client and the route's game_id", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/context/example",
      headers: { ...HOST, "x-client": "CLI", "x-request-id": "r-9" },
    });
    expect(response.json()).toEqual({ request_id: "r-9", source: "CLI", game_id: "example" });
  });

  test("one completion line per request, carrying the request id", async () => {
    await app.inject({
      method: "GET",
      url: "/api/games/example/things",
      headers: { ...HOST, "x-request-id": "log-1" },
    });
    expect(logLines.find((line) => line.request_id === "log-1")).toMatchObject({
      event: "http.request_completed",
      status: 200,
      game_id: "example",
    });
  });
});

describe("local access (ADR-0039)", () => {
  test("a foreign Host is refused", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/games/example/things",
      headers: { host: "evil.example:5401" },
    });
    expect(response.statusCode).toBe(400);
    expect(response.headers["content-type"]).toMatch(/^application\/problem\+json/);
    expect(response.json()).toMatchObject({
      code: "INVALID_REQUEST",
      errors: [{ pointer: "/headers/host", code: "NOT_ALLOWED" }],
    });
  });

  test("a write without X-Client is refused; a read does not need it", async () => {
    const write = await app.inject({
      method: "POST",
      url: "/api/games/example/jobs",
      headers: HOST,
      payload: { type: "x", params: { count: 1 } },
    });
    expect(write.statusCode).toBe(400);
    expect(write.json().errors).toEqual([
      { pointer: "/headers/x-client", code: "REQUIRED", message: "写请求必须带 X-Client 请求头" },
    ]);
    const read = await app.inject({ method: "GET", url: "/api/games/example/things", headers: HOST });
    expect(read.statusCode).toBe(200);
  });

  test("an unknown X-Client value is refused", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/games/example/things",
      headers: { ...HOST, "x-client": "BROWSER" },
    });
    expect(response.json().errors[0]).toMatchObject({ pointer: "/headers/x-client", code: "NOT_ALLOWED" });
  });

  test("a multipart write needs X-Client too", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/games/example/jobs",
      headers: { ...HOST, "content-type": "multipart/form-data; boundary=x" },
      payload: "--x--",
    });
    expect(response.json().errors[0]).toMatchObject({ pointer: "/headers/x-client", code: "REQUIRED" });
  });
});

describe("validation → 400 INVALID_REQUEST", () => {
  test("body problems carry JSON Pointers relative to the body", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/games/example/jobs",
      headers: WRITE,
      payload: { params: { count: 0 }, extra: true },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      type: "about:blank",
      title: "请求不合法",
      status: 400,
      code: "INVALID_REQUEST",
      errors: expect.arrayContaining([
        { pointer: "/type", code: "REQUIRED", message: "必填" },
        { pointer: "/params/count", code: "OUT_OF_RANGE", message: "不能小于 1" },
        { pointer: "/extra", code: "UNKNOWN_FIELD", message: "未知字段" },
      ]),
    });
  });

  test("query problems name the query part; unknown query parameters are refused", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/games/example/things?page=0&q=x&sort=title&sort=-title",
      headers: HOST,
    });
    expect(response.statusCode).toBe(400);
    const pointers = response.json().errors.map((e: { pointer: string }) => e.pointer);
    expect(pointers).toEqual(expect.arrayContaining(["/query/page", "/query/q", "/query/sort/1"]));
  });

  test("malformed JSON and unsupported content types are 400 too", async () => {
    const json = await app.inject({
      method: "POST",
      url: "/api/games/example/jobs",
      headers: { ...WRITE, "content-type": "application/json" },
      payload: "{",
    });
    expect(json.statusCode).toBe(400);
    expect(json.json().code).toBe("INVALID_REQUEST");
    const xml = await app.inject({
      method: "POST",
      url: "/api/games/example/jobs",
      headers: { ...WRITE, "content-type": "application/xml" },
      payload: "<a/>",
    });
    expect(xml.json()).toMatchObject({ code: "INVALID_REQUEST", errors: [{ pointer: "/headers/content-type" }] });
  });
});

describe("validate_only", () => {
  test("the same path answers the check with 200 { ok: true } and the real request with 202", async () => {
    const payload = { type: "x", params: { count: 1 } };
    const check = await app.inject({
      method: "POST",
      url: "/api/games/example/jobs?validate_only=true",
      headers: WRITE,
      payload,
    });
    expect(check.statusCode).toBe(200);
    expect(check.json()).toEqual({ ok: true });
    const real = await app.inject({ method: "POST", url: "/api/games/example/jobs", headers: WRITE, payload });
    expect(real.statusCode).toBe(202);
  });

  test("a failing check is the same problem as the real request", async () => {
    const payload = { type: "missing", params: { count: 1 } };
    const check = await app.inject({
      method: "POST",
      url: "/api/games/example/jobs?validate_only=true",
      headers: WRITE,
      payload,
    });
    const real = await app.inject({ method: "POST", url: "/api/games/example/jobs", headers: WRITE, payload });
    expect(check.statusCode).toBe(422);
    expect({ ...check.json(), request_id: "" }).toEqual({ ...real.json(), request_id: "" });
  });
});

describe("problems", () => {
  test("business errors carry their registered extension members", async () => {
    const response = await app.inject({ method: "DELETE", url: "/api/items/i1", headers: WRITE });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      code: "ITEM_HAS_HOLDERS",
      title: "件仍被引用",
      holders: [{ kind: "ALBUM", id: "a1" }],
    });
  });

  test("unknown routes are 404 NOT_FOUND problems", async () => {
    const response = await app.inject({ method: "GET", url: "/api/nope", headers: HOST });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ code: "NOT_FOUND", title: "对象不存在" });
  });

  test("unforeseen errors are 500 without internal details, and are logged", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/boom",
      headers: { ...HOST, "x-request-id": "boom-1" },
    });
    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain("password");
    expect(response.json()).toEqual({
      type: "about:blank",
      title: "服务内部错误",
      status: 500,
      code: "INTERNAL_ERROR",
      request_id: "boom-1",
    });
    expect(logLines.some((line) => line.event === "http.unhandled_error" && line.request_id === "boom-1")).toBe(true);
  });
});

describe("ETag / If-Match", () => {
  test("GET returns the tag; writes without it get 428, with a stale one 412, with the current one succeed", async () => {
    const first = await app.inject({ method: "GET", url: "/api/albums/1", headers: HOST });
    const tag = first.headers.etag as string;
    const missing = await app.inject({ method: "POST", url: "/api/albums/1/:publish", headers: WRITE });
    expect(missing.statusCode).toBe(428);
    expect(missing.json().code).toBe("PRECONDITION_REQUIRED");
    const ok = await app.inject({
      method: "POST",
      url: "/api/albums/1/:publish",
      headers: { ...WRITE, "if-match": tag },
    });
    expect(ok.statusCode).toBe(200);
    const stale = await app.inject({
      method: "POST",
      url: "/api/albums/1/:publish",
      headers: { ...WRITE, "if-match": tag },
    });
    expect(stale.statusCode).toBe(412);
    expect(stale.json()).toMatchObject({ code: "PRECONDITION_FAILED", title: "对象已被修改" });
  });
});
