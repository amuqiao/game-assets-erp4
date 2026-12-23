// The api listener as the process builds it (real assembly, no database): platform guards, G1, G3, G4, G6, G7, G8, G9,
// Y1, Y3, the M2–M4 routes that refuse before opening a transaction, and the M5 contract (D1 included: the offline
// document always lists it).
import { exampleGame } from "@erp4/game-example/module";
import type { HttpServer } from "@erp4/platform";
import { gameErrorPrefix } from "@erp4/sdk";
import { afterAll, beforeAll, expect, test } from "vitest";
import { GAMES } from "../../host/index.ts";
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
  // 期望从 host 的 GAMES 推出：注册哪些游戏、各自的标题与错误前缀是装配的事，不在这里写死。
  expect(response.json()).toEqual({
    items: GAMES.map((g) => ({
      id: g.id,
      title: g.title,
      error_prefix: gameErrorPrefix(g.id),
      ...(g.audio_design ? { audio_design_revision: g.audio_design.revision } : {}),
    })),
    total: GAMES.length,
    page: 1,
    page_size: 50,
  });
});

test("G3 reads the frozen engine's types in the offline app, without database or DBOS", async () => {
  const response = await app.inject({ method: "GET", url: "/api/games/example/job-types", headers: HOST });
  expect(response.statusCode).toBe(200);
  expect(response.json().items.map((t: { type: string }) => t.type)).toContain("example.notes_tally");
});

test("Y1 reports components with 200 even when one is down", async () => {
  const response = await app.inject({ method: "GET", url: "/api/system-status", headers: HOST });
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual(STATUS);
});

// Y3 不列路径：路径集合就是提交的 openapi.json（漂移测试比对），这里只守「响应如实给出应用生成的文档」，
// 序列化不剥字段（ADR-0005 §2）。
test("Y3 serves the app's own OpenAPI 3.1 document unchanged", async () => {
  const response = await app.inject({ method: "GET", url: "/api/openapi.json", headers: HOST });
  expect(response.statusCode).toBe(200);
  const document = response.json();
  expect(document.openapi).toBe("3.1.0");
  expect(document).toEqual(JSON.parse(JSON.stringify(app.swagger())));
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
    job_type: "example.notes_write",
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
  ["POST", "/api/games/nope/jobs?validate_only=true", { type: "example.notes_tally", params: {} }],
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
    { name: "第一册", exporter: "zip", slots: [{ name: "第 1 位", requirements: [{ product_id: "note", count: 2 }] }] },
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
  const gameOf = (id: string) => GAMES.find((g) => g.id === id) as (typeof GAMES)[number];
  const lab = gameOf("card-lab");
  const response = await injectM3(lab.id, "GET", "/allocators", undefined);
  expect(response.statusCode).toBe(200);
  const body = response.json();
  const ids = ["recommended_first", ...(lab.allocators ?? []).map((a) => a.id)];
  expect(body.items.map((a: { id: string }) => a.id)).toEqual(ids);
  expect(body.items.map((a: { origin: string }) => a.origin)).toEqual(
    ids.map((id) => (id === "recommended_first" ? "PLATFORM" : "GAME")),
  );
  expect(body).toMatchObject({ total: ids.length, page: 1, page_size: 50 });
  // 分页：越过末页给空页，total 仍是全部数量。
  const example = gameOf("example");
  const beyond = await injectM3(
    example.id,
    "GET",
    `/allocators?page_size=1&page=${(example.allocators ?? []).length + 2}`,
    undefined,
  );
  expect(beyond.json()).toMatchObject({
    items: [],
    total: 1 + (example.allocators ?? []).length,
    page: (example.allocators ?? []).length + 2,
    page_size: 1,
  });
});

test("G7 lists the platform's exporters (generic ZIP, asset pack) first, then the game's", async () => {
  for (const game of GAMES) {
    const response = await injectM3(game.id, "GET", "/exporters", undefined);
    expect(response.statusCode).toBe(200);
    expect(response.json().items.map((e: { format: string; origin: string }) => [e.format, e.origin])).toEqual([
      ["zip", "PLATFORM"],
      ["asset-pack", "PLATFORM"],
      ...(game.exporters ?? []).map((e) => [e.format, "GAME"]),
    ]);
  }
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
