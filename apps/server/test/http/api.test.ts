// The api listener as the process builds it (real assembly, no database): platform guards, G1, G3, G4, G6, G7, G8, G9,
// Y1, Y3, the M2–M4 routes that refuse before opening a transaction, and the M5 contract (D1 included: the offline
// document always lists it).
import { exampleGame } from "@erp4/game-example/module";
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
      { id: "bead-bus", title: "珠车", error_prefix: "BEAD_BUS" },
      { id: "bead-bus2", title: "珠车 2", error_prefix: "BEAD_BUS2" },
    ],
    total: 4,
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

test("Y3 serves the OpenAPI 3.1 document with the M1–M5 and M9 paths", async () => {
  const response = await app.inject({ method: "GET", url: "/api/openapi.json", headers: HOST });
  expect(response.statusCode).toBe(200);
  const document = response.json();
  expect(document.openapi).toBe("3.1.0");
  expect(Object.keys(document.paths).sort()).toEqual(
    [
      "/api/games",
      "/api/games/{game_id}/album-placements",
      "/api/games/{game_id}/albums",
      "/api/games/{game_id}/albums/{album_id}",
      "/api/games/{game_id}/albums/{album_id}/candidates:search",
      "/api/games/{game_id}/albums/{album_id}/cells",
      "/api/games/{game_id}/albums/{album_id}:allocate",
      "/api/games/{game_id}/albums/{album_id}:apply-plan",
      "/api/games/{game_id}/albums/{album_id}:copy",
      "/api/games/{game_id}/albums/{album_id}:export",
      "/api/games/{game_id}/albums/{album_id}:publish",
      "/api/games/{game_id}/albums/{album_id}:set-cells",
      "/api/games/{game_id}/albums/{album_id}:set-slots",
      "/api/games/{game_id}/albums/{album_id}:withdraw",
      "/api/games/{game_id}/allocators",
      "/api/games/{game_id}/audit-records",
      "/api/games/{game_id}/audit-records/export",
      "/api/games/{game_id}/audit-settings",
      "/api/games/{game_id}/config-issues",
      "/api/games/{game_id}/error-codes",
      "/api/games/{game_id}/exporters",
      "/api/games/{game_id}/grade-ladders",
      "/api/games/{game_id}/grade-ladders/{product_id}",
      "/api/games/{game_id}/grade-ladders/{product_id}:preview",
      "/api/games/{game_id}/image-evidence",
      "/api/games/{game_id}/image-evidence/{evidence_id}/content",
      "/api/games/{game_id}/image-settings",
      "/api/games/{game_id}/items/{item_id}",
      "/api/games/{game_id}/items/{item_id}/content",
      "/api/games/{game_id}/items/{item_id}/lineage",
      "/api/games/{game_id}/items/{item_id}/report",
      "/api/games/{game_id}/items:batch-delete",
      "/api/games/{game_id}/items:clear",
      "/api/games/{game_id}/items:count",
      "/api/games/{game_id}/items:export",
      "/api/games/{game_id}/items:import",
      "/api/games/{game_id}/items:search",
      "/api/games/{game_id}/job-types",
      "/api/games/{game_id}/jobs",
      "/api/games/{game_id}/jobs/{job_id}",
      "/api/games/{game_id}/jobs/{job_id}/attempts",
      "/api/games/{game_id}/jobs/{job_id}/files/{name}",
      "/api/games/{game_id}/jobs/{job_id}:cancel",
      "/api/games/{game_id}/jobs/{job_id}:retry",
      "/api/games/{game_id}/jobs:batch-cancel",
      "/api/games/{game_id}/jobs:batch-retry",
      "/api/games/{game_id}/play-shares",
      "/api/games/{game_id}/play-shares/{share_id}:revoke",
      "/api/games/{game_id}/players",
      "/api/games/{game_id}/presets",
      "/api/games/{game_id}/products",
      "/api/games/{game_id}/schedules",
      "/api/games/{game_id}/schedules/{schedule_id}",
      "/api/games/{game_id}/schedules/{schedule_id}/runs",
      "/api/games/{game_id}/schedules/{schedule_id}:pause",
      "/api/games/{game_id}/schedules/{schedule_id}:resume",
      "/api/games/{game_id}/schedules/{schedule_id}:trigger",
      "/api/games/{game_id}/text-settings",
      "/api/games/{game_id}/tools",
      "/api/games/{game_id}/tools/{tool_name}:call",
      "/api/games/{game_id}/trash-entries",
      "/api/games/{game_id}/trash-entries:batch-purge",
      "/api/games/{game_id}/trash-entries:batch-restore",
      "/api/openapi.json",
      "/api/play/content",
      "/api/play/share",
      "/api/play/sources/{role}",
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

// The albums routes of M3 step 2 run their use cases: an unknown game is refused before any transaction opens, which
// the offline app (no database) shows. Behaviour on data: modules/albums test/http and test/integration.
const ALBUM_ROUTES = [
  ["GET", "/albums?state=DRAFT&filled=false&sort=-updated_at", undefined],
  [
    "POST",
    "/albums",
    { name: "第一册", slots: [{ name: "第 1 位", requirements: [{ product_id: "note", count: 2 }] }] },
  ],
  ["GET", "/albums/a1", undefined],
  ["DELETE", "/albums/a1", undefined],
  ["POST", "/albums/a1:set-slots?validate_only=true", { slots: [{ id: "s1", name: "第 1 位", requirements: [] }] }],
  ["POST", "/albums/a1:publish", undefined],
  ["POST", "/albums/a1:withdraw", undefined],
  ["POST", "/albums/a1:copy", {}],
  ["GET", "/albums/a1/cells", undefined],
  ["POST", "/albums/a1:set-cells", { changes: [{ cell_id: "c1", expected_item_id: null, item_id: "i1" }] }],
  ["GET", "/album-placements?item_id=i1", undefined],
  ["POST", "/albums/a1/candidates:search", { product_id: "note" }],
] as const;

// The object actions, the plan and the registry lists of albums.
const M3_ROUTES = [
  ["POST", "/albums/a1:allocate?validate_only=true", { mode: "EMPTY_ONLY" }],
  ["POST", "/albums/a1:apply-plan", { job_id: "j1" }],
  ["POST", "/albums/a1:export", { format: "zip" }],
  ["GET", "/allocators", undefined],
  ["GET", "/exporters", undefined],
] as const;

const injectM3 = (game: string, method: string, path: string, payload: object | undefined) =>
  app.inject({
    method: method as "GET",
    url: `/api/games/${game}${path}`,
    headers: { ...HOST, ...(method === "GET" ? {} : { "x-client": "CLI" }) },
    ...(payload === undefined ? {} : { payload }),
  });

test("G6 lists the platform's recommended_first first, then the game's allocators in declaration order", async () => {
  const lab = await injectM3("card-lab", "GET", "/allocators", undefined);
  expect(lab.statusCode).toBe(200);
  expect(lab.json()).toEqual({
    items: [
      {
        id: "recommended_first",
        title: "推荐优先",
        description: expect.any(String),
        origin: "PLATFORM",
        product_ids: [],
        default: false,
      },
      {
        id: "card_curve",
        title: "档位曲线",
        description: expect.any(String),
        origin: "GAME",
        product_ids: ["card"],
        default: true,
      },
    ],
    total: 2,
    page: 1,
    page_size: 50,
  });
  const example = await injectM3("example", "GET", "/allocators?page_size=1&page=2", undefined);
  expect(example.json()).toMatchObject({ items: [], total: 1, page: 2, page_size: 1 });
});

test("G7 lists the platform's generic ZIP first, then the game's exporters", async () => {
  const example = await injectM3("example", "GET", "/exporters", undefined);
  expect(example.statusCode).toBe(200);
  expect(example.json().items.map((e: { format: string; origin: string }) => [e.format, e.origin])).toEqual([
    ["zip", "PLATFORM"],
    ["example.pinned", "GAME"],
  ]);
  const lab = await injectM3("card-lab", "GET", "/exporters", undefined);
  expect(lab.json().items.map((e: { format: string }) => e.format)).toEqual(["zip"]);
});

test.each([...ALBUM_ROUTES, ...M3_ROUTES])("%s %s refuses an unknown game first", async (method, path, payload) => {
  const response = await injectM3("nope", method, path, payload);
  expect(response.statusCode).toBe(404);
  expect(response.json()).toMatchObject({ code: "GAME_NOT_FOUND" });
});

test("PATCH /albums/{album_id} reads a JSON Merge Patch body", async () => {
  const patch = (contentType: string, payload: string) =>
    app.inject({
      method: "PATCH",
      url: "/api/games/nope/albums/a1",
      headers: { ...HOST, "x-client": "CLI", "content-type": contentType, "if-match": '"x"' },
      payload,
    });
  // Accepted by validation, then refused by the handler for the unknown game.
  expect((await patch("application/merge-patch+json", JSON.stringify({ name: "新名" }))).statusCode).toBe(404);
  const unknown = await patch("application/merge-patch+json", JSON.stringify({ name: "新名", state: "DRAFT" }));
  expect(unknown.statusCode).toBe(400);
  expect(unknown.json()).toMatchObject({ code: "INVALID_REQUEST" });
});

test("declared M3 routes already validate their requests", async () => {
  const cases = [
    ["POST", "/albums/a1:set-cells", { changes: [] }],
    ["POST", "/albums/a1:allocate", { mode: "SOME" }],
    ["POST", "/albums", { name: "" }],
    ["GET", "/album-placements", undefined],
  ] as const;
  for (const [method, path, payload] of cases) {
    const response = await injectM3("example", method, path, payload);
    expect(response.statusCode, `${method} ${path}`).toBe(400);
    expect(response.json()).toMatchObject({ code: "INVALID_REQUEST" });
  }
});

// M4: the images routes are implemented (step 2A); offline they refuse an unknown game before touching the database.
test.each([
  ["GET", "/image-evidence?id=e1&job_id=j1&root_job_id=r1", undefined],
  ["GET", "/image-evidence/e1/content", undefined],
  ["GET", "/image-settings", undefined],
  ["PUT", "/image-settings", { provider: "FAKE", default_model: "fake-flat" }],
  ["GET", "/text-settings", undefined],
  ["PUT", "/text-settings", { provider: "FAKE", default_model: "fake-schema" }],
] as const)("%s %s refuses an unknown game", async (method, path, payload) => {
  const unknown = await injectM3("nope", method, path, payload);
  expect(unknown.statusCode).toBe(404);
  expect(unknown.json()).toMatchObject({ code: "GAME_NOT_FOUND" });
});

// The play routes of M4 step 2B run their use cases: an unknown game is refused before any transaction opens, which the
// offline app (no database) shows. Behaviour on data: test/integration/play.test.ts.
test.each([
  ["GET", "/players", undefined],
  ["POST", "/play-shares", { item_id: "i1", player_id: "p1", purpose: "PLAY", ttl_hours: 2 }],
  ["GET", "/play-shares?state=ACTIVE&purpose=PREVIEW&sort=-expires_at", undefined],
  ["POST", "/play-shares/s1:revoke", undefined],
] as const)("%s %s refuses an unknown game first", async (method, path, payload) => {
  const response = await injectM3("nope", method, path, payload);
  expect(response.statusCode).toBe(404);
  expect(response.json()).toMatchObject({ code: "GAME_NOT_FOUND" });
});

test("G8 lists the game's declared players", async () => {
  const response = await injectM3("example", "GET", "/players", undefined);
  expect(response.statusCode).toBe(200);
  const players = (exampleGame.players ?? []).map((p) => ({
    id: p.id,
    title: p.title,
    product_ids: [...p.products],
    uses: [...p.uses],
    entry: p.entry,
  }));
  expect(response.json()).toEqual({ items: players, total: players.length, page: 1, page_size: 50 });
});

// A missing or malformed token is refused before any transaction opens, with the same 404 as every bad token.
test.each([
  ["/api/play/share", {}],
  ["/api/play/share", { authorization: "Bearer x" }],
  ["/api/play/content", { authorization: "Basic dXNlcjpwYXNz" }],
  ["/api/play/sources/artwork?position=1", { authorization: "Bearer 0190f3c4-8b4a-7c3e-9f00-000000000000.short" }],
])("gateway GET %s needs no X-Client or game prefix; a bad token %j is 404", async (url, headers) => {
  const response = await app.inject({ method: "GET", url, headers: { ...HOST, ...headers } });
  expect(response.statusCode).toBe(404);
  expect(response.json()).toMatchObject({ code: "PLAY_SHARE_NOT_FOUND" });
  expect(response.headers["cache-control"]).toBe("private, no-store");
  expect(response.headers.vary).toMatch(/Authorization/);
});

test("declared M4 routes already validate their requests", async () => {
  const cases = [
    ["PUT", "/image-settings", { provider: "MIDJOURNEY", default_model: "m" }],
    ["PUT", "/image-settings", { provider: "FAKE" }],
    ["POST", "/play-shares", { item_id: "i1", player_id: "p1", purpose: "PLAY", ttl_hours: 721 }],
    ["POST", "/play-shares", { item_id: "i1", player_id: "p1", purpose: "DEMO" }],
    ["GET", "/play-shares?sort=-expires_at&sort=expires_at", undefined],
    ["GET", "/play-shares?state=GONE", undefined],
  ] as const;
  for (const [method, path, payload] of cases) {
    const response = await injectM3("example", method, path, payload);
    expect(response.statusCode, `${method} ${path}`).toBe(400);
    expect(response.json()).toMatchObject({ code: "INVALID_REQUEST" });
  }
  const position = await app.inject({ method: "GET", url: "/api/play/sources/artwork?position=-1", headers: HOST });
  expect(position.statusCode).toBe(400);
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
