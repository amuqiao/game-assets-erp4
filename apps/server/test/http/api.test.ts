// The api listener as the process builds it (real assembly, no database): platform guards, G1, Y1 and Y3.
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

test("G1 lists the example game", async () => {
  const response = await app.inject({ method: "GET", url: "/api/games", headers: HOST });
  expect(response.statusCode).toBe(200);
  expect(response.headers["x-request-id"]).toBeTruthy();
  expect(response.json()).toEqual({
    items: [{ id: "example", title: "示例游戏", error_prefix: "EXAMPLE" }],
    total: 1,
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

test("Y3 serves the OpenAPI 3.1 document with the M1 paths", async () => {
  const response = await app.inject({ method: "GET", url: "/api/openapi.json", headers: HOST });
  expect(response.statusCode).toBe(200);
  const document = response.json();
  expect(document.openapi).toBe("3.1.0");
  expect(Object.keys(document.paths).sort()).toEqual([
    "/api/games",
    "/api/games/{game_id}/job-types",
    "/api/games/{game_id}/products",
    "/api/openapi.json",
    "/api/system-status",
  ]);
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
