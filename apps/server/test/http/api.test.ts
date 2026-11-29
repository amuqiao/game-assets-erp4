// The api listener as the process builds it (real assembly, no database): platform guards, G1, G3, G4, G9, Y1, Y3 and
// the M2 routes that refuse before opening a transaction.
import type { HttpServer } from "@erp4/platform";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createOfflineApiApp } from "../../host/openapi.ts";
import type { SystemStatus } from "../../host/system-status.ts";

const HOST = { host: "127.0.0.1:5401" };
const STATUS: SystemStatus = {
  database: { status: "UP", migration_version: "0001_jobs_notify" },
  object_storage: { status: "DOWN" },
  worker: { status: "UP", last_heartbeat_at: "2026-11-29T00:00:00.000Z" },
  play_gateway: { status: "DISABLED", address: null },
  config_issues: [],
};

let app: HttpServer;
beforeAll(async () => {
  app = await createOfflineApiApp(async () => STATUS);
});
afterAll(() => app.close());

test("G1 lists the registered games", async () => {
  const response = await app.inject({ method: "GET", url: "/api/games", headers: HOST });
  expect(response.statusCode).toBe(200);
  expect(response.headers["x-request-id"]).toBeTruthy();
  expect(response.json()).toEqual({
    items: [
      { id: "example", title: "示例游戏", error_prefix: "EXAMPLE" },
      { id: "card-lab", title: "卡牌实验", error_prefix: "CARD_LAB" },
    ],
    total: 2,
    page: 1,
    page_size: 50,
  });
});

test("G3 reads the frozen engine's types in the offline app, without database or DBOS", async () => {
  const response = await app.inject({ method: "GET", url: "/api/games/example/job-types", headers: HOST });
  expect(response.statusCode).toBe(200);
  expect(response.json().items.map((t: { type: string }) => t.type)).toContain("notes.tally");
});

test("Y1 reports components with 200 even when one is down", async () => {
  const response = await app.inject({ method: "GET", url: "/api/system-status", headers: HOST });
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual(STATUS);
});

test("Y3 serves the OpenAPI 3.1 document with the M1 and M2 paths", async () => {
  const response = await app.inject({ method: "GET", url: "/api/openapi.json", headers: HOST });
  expect(response.statusCode).toBe(200);
  const document = response.json();
  expect(document.openapi).toBe("3.1.0");
  expect(Object.keys(document.paths).sort()).toEqual(
    [
      "/api/games",
      "/api/games/{game_id}/error-codes",
      "/api/games/{game_id}/grade-ladders/{product_id}",
      "/api/games/{game_id}/items/{item_id}",
      "/api/games/{game_id}/items/{item_id}/content",
      "/api/games/{game_id}/items/{item_id}/lineage",
      "/api/games/{game_id}/items/{item_id}/report",
      "/api/games/{game_id}/items:count",
      "/api/games/{game_id}/items:import",
      "/api/games/{game_id}/items:search",
      "/api/games/{game_id}/job-types",
      "/api/games/{game_id}/jobs",
      "/api/games/{game_id}/jobs/{job_id}",
      "/api/games/{game_id}/jobs/{job_id}/attempts",
      "/api/games/{game_id}/jobs/{job_id}:cancel",
      "/api/games/{game_id}/jobs/{job_id}:retry",
      "/api/games/{game_id}/presets",
      "/api/games/{game_id}/products",
      "/api/openapi.json",
      "/api/system-status",
    ].sort(),
  );
});

// G4 and G9 read the frozen registry only, so the offline app answers them.
test("G4 lists the example's presets and G9 its error codes", async () => {
  const presets = await app.inject({ method: "GET", url: "/api/games/example/presets", headers: HOST });
  expect(presets.statusCode).toBe(200);
  expect(presets.json().total).toBe(3);
  expect(presets.json().items[0]).toEqual({
    key: "calm_note",
    title: "写一张平静的便签",
    description: "三行、平静",
    job_type: "notes.write",
    params: { title: "今天", lines: 3, mood: "CALM" },
    fill: [],
  });
  const codes = await app.inject({ method: "GET", url: "/api/games/example/error-codes?page_size=200", headers: HOST });
  expect(codes.statusCode).toBe(200);
  expect(codes.json().items).toEqual(
    expect.arrayContaining([
      {
        code: "EXAMPLE_SCORES_TOO_HIGH",
        status: null,
        title: "分数合计超过上限",
        hint: "减少分数个数或数值",
        retryable: false,
        origin: "GAME",
      },
      expect.objectContaining({ code: "JOB_INPUT_MISSING", status: null, retryable: false, origin: "PLATFORM" }),
    ]),
  );
});

// The Job routes are the platform's (packages/jobs): an unknown game is refused before any transaction opens.
test.each([
  ["GET", "/api/games/nope/jobs", undefined],
  ["POST", "/api/games/nope/jobs?validate_only=true", { type: "notes.tally", params: {} }],
  ["GET", "/api/games/nope/jobs/j1", undefined],
  ["POST", "/api/games/nope/jobs/j1:retry", {}],
  ["POST", "/api/games/nope/jobs/j1:cancel", undefined],
  ["GET", "/api/games/nope/jobs/j1/attempts", undefined],
] as const)("%s %s runs its handler: unknown game is 404 GAME_NOT_FOUND", async (method, url, payload) => {
  const response = await app.inject({
    method,
    url,
    headers: { ...HOST, ...(method === "POST" ? { "x-client": "CLI" } : {}) },
    ...(payload === undefined ? {} : { payload }),
  });
  expect(response.statusCode).toBe(404);
  expect(response.json()).toMatchObject({ code: "GAME_NOT_FOUND", status: 404 });
});

// The items routes run their use cases (M2 step 2): an unknown game is refused before any transaction opens, which
// the offline app (no database) shows without touching storage. Behaviour on data: modules/items test/http and
// test/integration.
test.each([
  ["POST", "/api/games/nope/items:search", { product_id: "note" }],
  ["POST", "/api/games/nope/items:count", { group_by: "PRODUCT" }],
  ["GET", "/api/games/nope/items/i1", undefined],
  ["GET", "/api/games/nope/items/i1/lineage", undefined],
  ["GET", "/api/games/nope/items/i1/content", undefined],
  ["GET", "/api/games/nope/items/i1/report", undefined],
  ["GET", "/api/games/nope/grade-ladders/note", undefined],
] as const)("%s %s runs its handler: unknown game is 404 GAME_NOT_FOUND", async (method, url, payload) => {
  const response = await app.inject({
    method,
    url,
    headers: { ...HOST, ...(method === "POST" ? { "x-client": "CLI" } : {}) },
    ...(payload === undefined ? {} : { payload }),
  });
  expect(response.statusCode).toBe(404);
  expect(response.json()).toMatchObject({ code: "GAME_NOT_FOUND", status: 404 });
});

test("items:import reads multipart only: a JSON body is refused before any work", async () => {
  const response = await app.inject({
    method: "POST",
    url: "/api/games/example/items:import",
    headers: { ...HOST, "x-client": "CLI" },
    payload: { metadata: {} },
  });
  expect(response.statusCode).toBe(400);
  expect(response.json()).toMatchObject({
    code: "INVALID_REQUEST",
    errors: [{ pointer: "/headers/content-type", code: "NOT_ALLOWED" }],
  });
});

test("declared M2 routes already validate their requests", async () => {
  const response = await app.inject({
    method: "POST",
    url: "/api/games/example/items:search",
    headers: { ...HOST, "x-client": "CLI" },
    payload: { conditions: [{ attribute: "size", op: "RANGE", value: {} }], sort: ["title", "-title"] },
  });
  expect(response.statusCode).toBe(400);
  expect(response.json()).toMatchObject({ code: "INVALID_REQUEST" });
});

test("a foreign Host is refused and writes need X-Client", async () => {
  const foreign = await app.inject({ method: "GET", url: "/api/games", headers: { host: "evil.example:5401" } });
  expect(foreign.statusCode).toBe(400);
  expect(foreign.json()).toMatchObject({ code: "INVALID_REQUEST", errors: [{ pointer: "/headers/host" }] });

  const anonymous = await app.inject({ method: "POST", url: "/api/games", headers: HOST, payload: {} });
  expect(anonymous.statusCode).toBe(400);
  expect(anonymous.json()).toMatchObject({ errors: [{ pointer: "/headers/x-client", code: "REQUIRED" }] });

  const declared = await app.inject({ method: "POST", url: "/api/games", headers: { ...HOST, "x-client": "CLI" } });
  expect(declared.statusCode).toBe(404);
  expect(declared.json()).toMatchObject({ code: "NOT_FOUND" });
});
