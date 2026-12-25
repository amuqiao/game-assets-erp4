import {
  ONCE_SCHEDULE,
  onceAt,
  RESTOCK_SCHEDULE,
  SEED_ALBUM,
  seedCardLabSchedules,
  seedCardLabTrash,
  seedCurveAlbum,
  TRASH_ALBUM,
} from "@erp4/game-card-lab/seed";
import { seedExample } from "@erp4/game-example/seed";
import { PIXEL_BUS_ALBUM, seedPixelBus } from "@erp4/game-pixel-bus/seed";
import { seedFakeImageProvider, seedFakeTextProvider } from "@erp4/sdk/seed";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { httpSeedClient, SEEDS } from "../../src/seed.ts";

const API = "http://127.0.0.1:5998";

interface Submission {
  readonly key: string | null;
  readonly client: string | null;
  readonly type: string;
  readonly params: Record<string, unknown>;
}

const submissions: Submission[] = [];
/** How many reads each Job stays RUNNING before it succeeds. */
let runningReads = 0;
const reads = new Map<string, number>();

const job = (id: string, state: string, type: string, params: unknown) => ({
  id,
  type,
  state,
  params,
  outputs: { count: 2, first: null },
  failure: state === "FAILED" ? { code: "X", title: "出错了", hint: null, retryable: false } : null,
});

const server = setupServer(
  http.post(`${API}/api/games/:game/jobs`, async ({ request }) => {
    const body = (await request.json()) as { type: string; params: Record<string, unknown> };
    submissions.push({
      key: request.headers.get("idempotency-key"),
      client: request.headers.get("x-client"),
      ...body,
    });
    const id = `job-${submissions.length}`;
    reads.set(id, 0);
    return HttpResponse.json(job(id, runningReads > 0 ? "RUNNING" : "SUCCEEDED", body.type, body.params), {
      status: 202,
    });
  }),
  http.get(`${API}/api/games/:game/jobs/:id`, ({ params }) => {
    const id = String(params.id);
    const count = (reads.get(id) ?? 0) + 1;
    reads.set(id, count);
    return HttpResponse.json(job(id, count >= runningReads ? "SUCCEEDED" : "RUNNING", "example.notes_write", {}));
  }),
  http.post(`${API}/api/games/:game/items:search`, async ({ request }) => {
    const body = (await request.json()) as { producer_job_id: string[] };
    const id = body.producer_job_id[0];
    return HttpResponse.json({ items: [{ id: `${id}-a` }, { id: `${id}-b` }], total: 2, page: 1, page_size: 200 });
  }),
);

beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  server.resetHandlers();
  submissions.length = 0;
  reads.clear();
  runningReads = 0;
});
afterAll(() => server.close());

const client = (log: string[] = []) =>
  httpSeedClient({ base: API, sleep: async () => {}, log: (text) => log.push(text), maxPolls: 5 });

test("every Job goes through the api with a fixed idempotency key, later steps use earlier outputs", async () => {
  await seedExample(client());
  expect(submissions.map((s) => [s.key, s.type])).toEqual([
    ["seed-v1:example:note-morning", "example.notes_write"],
    ["seed-v1:example:note-idea", "example.notes_write"],
    ["seed-v1:example:note-weekend", "example.notes_write"],
    ["seed-v1:example:note-morning-next", "example.notes_write"],
    ["seed-v1:example:collection-week", "example.notes_collect"],
    ["seed-v1:example:art-sunrise", "example.art_draw"],
    ["seed-v1:example:arts-seasons", "example.arts_draw"],
  ]);
  expect(submissions.every((s) => s.client === "CLI")).toBe(true);
  expect(submissions[3]?.params).toMatchObject({ previous: "job-1-a" });
  expect(submissions[4]?.params).toMatchObject({ notes: ["job-1-b", "job-2-a", "job-3-a"] });
});

test("a running Job is read again until it finishes", async () => {
  runningReads = 2;
  const log: string[] = [];
  const done = await client(log).run("example", "k", "example.notes_write", { title: "a", lines: 1 });
  expect(done.state).toBe("SUCCEEDED");
  expect(reads.get("job-1")).toBe(2);
  expect(log).toEqual(["  example k：example.notes_write 完成，产出 2 件"]);
});

test("a Job that never finishes stops the seed after the poll limit", async () => {
  runningReads = 99;
  await expect(client().run("example", "k", "example.notes_write", {})).rejects.toThrow("在 5 次查询后仍未结束");
});

test("an api refusal stops the seed with its code and title", async () => {
  server.use(
    http.post(`${API}/api/games/:game/jobs`, () =>
      HttpResponse.json(
        { type: "about:blank", title: "参数不合法", status: 422, code: "VALIDATION_FAILED", request_id: "r" },
        { status: 422, headers: { "Content-Type": "application/problem+json" } },
      ),
    ),
  );
  await expect(client().run("example", "k", "example.notes_write", {})).rejects.toThrow(
    "POST /api/games/example/jobs 失败（HTTP 422 VALIDATION_FAILED）：参数不合法",
  );
});

/** The api of one card-lab album, as the seed sees it. */
function albumApi() {
  const state = {
    created: 0,
    revision: 0,
    cells: [null, null, null] as (string | null)[],
    allocations: new Map<string, { id: string; revision: number }>(),
    applied: [] as { job: string; ifMatch: string | null }[],
    setCells: 0,
  };
  const base = `${API}/api/games/card-lab`;
  const head = () =>
    HttpResponse.json(
      { id: "album-1", name: SEED_ALBUM, state: "DRAFT", revision: state.revision },
      { headers: { ETag: `"rev-${state.revision}"` } },
    );
  // One handler routing by path: `:verb` suffixes would read as path parameters in msw patterns.
  server.use(
    http.all(`${base}/*`, async ({ request }) => {
      const url = new URL(request.url);
      const route = `${request.method} ${url.pathname.slice("/api/games/card-lab".length)}`;
      switch (route) {
        case "GET /albums": {
          expect(url.searchParams.get("q")).toBe(SEED_ALBUM);
          const items = state.created > 0 ? [{ id: "album-1", name: SEED_ALBUM }] : [];
          return HttpResponse.json({ items, total: items.length, page: 1, page_size: 50 });
        }
        case "POST /albums":
          state.created += 1;
          return HttpResponse.json({ id: "album-1", name: SEED_ALBUM, revision: 0 }, { status: 201 });
        case "GET /albums/album-1":
          return head();
        case "GET /albums/album-1/cells":
          return HttpResponse.json({
            cells: state.cells.map((item, i) => ({ id: `c${i}`, item: item === null ? null : { id: item } })),
            actions: {},
          });
        case "POST /albums/album-1:set-cells": {
          state.setCells += 1;
          const body = (await request.json()) as { changes: { cell_id: string; item_id: string }[] };
          for (const change of body.changes) state.cells[Number(change.cell_id.slice(1))] = change.item_id;
          return HttpResponse.json({ cells: [] });
        }
        case "POST /albums/album-1:allocate": {
          const key = request.headers.get("idempotency-key") as string;
          expect(request.headers.get("if-match")).toMatch(/^"rev-\d+"$/);
          const known = state.allocations.get(key);
          const plan = known ?? { id: `alloc-${state.allocations.size + 1}`, revision: state.revision };
          state.allocations.set(key, plan);
          return HttpResponse.json(
            { id: plan.id, type: "albums.allocate", state: "SUCCEEDED", result: { album_revision: plan.revision } },
            { status: known === undefined ? 202 : 200 },
          );
        }
        case "POST /albums/album-1:apply-plan": {
          const body = (await request.json()) as { job_id: string };
          state.applied.push({ job: body.job_id, ifMatch: request.headers.get("if-match") });
          state.revision += 1;
          return head();
        }
        default:
          throw new Error(`unexpected ${route}`);
      }
    }),
  );
  return state;
}

test("card-lab's album: created, two cells by hand, allocated once, applied once; a second run changes nothing", async () => {
  const state = albumApi();
  const log: string[] = [];
  await seedCurveAlbum(client(log), ["card-a", "card-b"]);
  expect(state).toMatchObject({ created: 1, setCells: 1, revision: 1 });
  expect(state.cells).toEqual(["card-a", "card-b", null]);
  expect([...state.allocations.keys()]).toEqual(["seed-v1:card-lab:album-allocate:album-1"]);
  expect(state.applied).toEqual([{ job: "alloc-1", ifMatch: '"rev-0"' }]);

  await seedCurveAlbum(client(log), ["card-a", "card-b"]);
  expect(state).toMatchObject({ created: 1, setCells: 1, revision: 1 });
  expect(state.applied).toHaveLength(1);
  expect(log).toEqual([
    `  card-lab 册「${SEED_ALBUM}」已新建`,
    "  card-lab 方案 alloc-1 已应用",
    `  card-lab 册「${SEED_ALBUM}」已存在`,
    "  card-lab 方案 alloc-1 已应用过或册已变化，跳过应用",
  ]);
});

/** The image settings of one game: GET with an entity tag, PUT under If-Match. */
function settingsApi(initial: { provider: string | null; default_model: string | null }) {
  const state = { ...initial, revision: 0, puts: [] as { body: unknown; ifMatch: string | null }[] };
  server.use(
    http.get(`${API}/api/games/:game/image-settings`, () =>
      HttpResponse.json(
        { provider: state.provider, default_model: state.default_model, revision: state.revision, providers: [] },
        { headers: { ETag: `"s-${state.revision}"` } },
      ),
    ),
    http.put(`${API}/api/games/:game/image-settings`, async ({ request }) => {
      const body = (await request.json()) as { provider: string; default_model: string };
      state.puts.push({ body, ifMatch: request.headers.get("if-match") });
      Object.assign(state, body, { revision: state.revision + 1 });
      return HttpResponse.json({ ...body, revision: state.revision, providers: [] });
    }),
  );
  return state;
}

test("the image provider is set to FAKE under If-Match, and left alone once it is", async () => {
  const state = settingsApi({ provider: "OPENAI", default_model: "gpt-image-2.5-flare" });
  const log: string[] = [];
  await seedFakeImageProvider(client(log), "card-lab");
  await seedFakeImageProvider(client(log), "card-lab");
  expect(state.puts).toEqual([{ body: { provider: "FAKE", default_model: "fake-flat" }, ifMatch: '"s-0"' }]);
  expect(log).toEqual([
    "  card-lab 生图供应商设为 FAKE（fake-flat，原为 OPENAI）",
    "  card-lab 生图供应商已是 FAKE（fake-flat）",
  ]);
});

/** The text settings of one game: GET with an entity tag, PUT under If-Match. */
function textSettingsApi(initial: { provider: string | null; default_model: string | null }) {
  const state = { ...initial, revision: 0, puts: [] as { body: unknown; ifMatch: string | null }[] };
  server.use(
    http.get(`${API}/api/games/:game/text-settings`, () =>
      HttpResponse.json(
        { provider: state.provider, default_model: state.default_model, revision: state.revision, providers: [] },
        { headers: { ETag: `"t-${state.revision}"` } },
      ),
    ),
    http.put(`${API}/api/games/:game/text-settings`, async ({ request }) => {
      const body = (await request.json()) as { provider: string; default_model: string };
      state.puts.push({ body, ifMatch: request.headers.get("if-match") });
      Object.assign(state, body, { revision: state.revision + 1 });
      return HttpResponse.json({ ...body, revision: state.revision, providers: [] });
    }),
  );
  return state;
}

test("the text provider is set to FAKE fake-schema under If-Match, and left alone once it is", async () => {
  const state = textSettingsApi({ provider: null, default_model: null });
  const log: string[] = [];
  await seedFakeTextProvider(client(log), "pixel-bus");
  await seedFakeTextProvider(client(log), "pixel-bus");
  expect(state.puts).toEqual([{ body: { provider: "FAKE", default_model: "fake-schema" }, ifMatch: '"t-0"' }]);
  expect(log).toEqual([
    "  pixel-bus 文本模型设为 FAKE（fake-schema，原为 未设置）",
    "  pixel-bus 文本模型已是 FAKE（fake-schema）",
  ]);
});

test("pixel-bus's seed asks for the FAKE providers: fake-multi and fake-schema", async () => {
  const state = settingsApi({ provider: "FAKE", default_model: "fake-flat" });
  const text = textSettingsApi({ provider: null, default_model: null });
  server.use(
    http.post(`${API}/api/games/pixel-bus/jobs`, () =>
      HttpResponse.json(
        { type: "about:blank", title: "停", status: 422, code: "STOP", request_id: "r" },
        { status: 422 },
      ),
    ),
  );
  await expect((SEEDS["pixel-bus"] as (typeof SEEDS)[string])(client())).rejects.toThrow("STOP");
  expect(state.puts).toEqual([{ body: { provider: "FAKE", default_model: "fake-multi" }, ifMatch: '"s-0"' }]);
  expect(text.puts).toEqual([{ body: { provider: "FAKE", default_model: "fake-schema" }, ifMatch: '"t-0"' }]);
});

test("every game's seed sets the FAKE provider before its first Job", async () => {
  const state = settingsApi({ provider: null, default_model: null });
  const order: string[] = [];
  server.use(
    http.put(`${API}/api/games/:game/image-settings`, async ({ request }) => {
      order.push("settings");
      const body = (await request.json()) as { provider: string; default_model: string };
      Object.assign(state, body);
      return HttpResponse.json({ ...body, revision: 1, providers: [] });
    }),
    http.post(`${API}/api/games/:game/jobs`, () => {
      order.push("job");
      return HttpResponse.json(
        { type: "about:blank", title: "停", status: 422, code: "STOP", request_id: "r" },
        {
          status: 422,
        },
      );
    }),
  );
  expect(Object.keys(SEEDS)).toEqual(["card-lab", "example", "pixel-bus"]);
  await expect((SEEDS.example as (typeof SEEDS)[string])(client())).rejects.toThrow("STOP");
  expect(order).toEqual(["settings", "job"]);
});

/** card-lab 回收站数据看到的 api：Job 交给默认处理器；产出按 Job 给 3 张卡或 1 个组合，删掉的不再列出。 */
function trashApi(options: { refuse?: string } = {}) {
  const state = {
    deleted: new Set<string>(),
    albumCreated: 0,
    albumInTrash: false,
    setCells: [] as unknown[],
    albumDeletes: [] as (string | null)[],
    batches: [] as string[][],
  };
  const base = "/api/games/card-lab";
  server.use(
    // 按路径分派：msw 的路径模式会把 `:verb` 当成路径参数。
    http.all(`${API}${base}/*`, async ({ request }) => {
      const url = new URL(request.url);
      const route = `${request.method} ${url.pathname.slice(base.length)}`;
      switch (route) {
        case "POST /items:search": {
          const body = (await request.json()) as { producer_job_id: string[] };
          // 默认处理器不按防重键重放，产出按提交时的键给固定的 id。
          const key = submissions[Number(body.producer_job_id[0]?.slice("job-".length)) - 1]?.key;
          const ids = key === "seed-v1:card-lab:draw-trash" ? ["card-a", "card-b", "card-c"] : ["combo"];
          const items = ids.filter((id) => !state.deleted.has(id)).map((id) => ({ id }));
          return HttpResponse.json({ items, total: items.length, page: 1, page_size: 200 });
        }
        case "GET /trash-entries": {
          expect(url.searchParams.get("kind")).toBe("ALBUM");
          const items = state.albumInTrash ? [{ kind: "ALBUM", id: "album-t", title: TRASH_ALBUM }] : [];
          return HttpResponse.json({ items, total: items.length, page: 1, page_size: 50 });
        }
        case "GET /albums":
          return HttpResponse.json({ items: [], total: 0, page: 1, page_size: 50 });
        case "POST /albums":
          state.albumCreated += 1;
          return HttpResponse.json({ id: "album-t", name: TRASH_ALBUM, revision: 0 }, { status: 201 });
        case "GET /albums/album-t/cells":
          return HttpResponse.json({
            cells: [
              { id: "c0", item: null },
              { id: "c1", item: null },
            ],
            actions: {},
          });
        case "POST /albums/album-t:set-cells":
          state.setCells.push(await request.json());
          return HttpResponse.json({ cells: [] });
        case "GET /albums/album-t":
          return HttpResponse.json({ id: "album-t", state: "DRAFT", revision: 1 }, { headers: { ETag: '"rev-1"' } });
        case "DELETE /albums/album-t":
          state.albumDeletes.push(request.headers.get("if-match"));
          state.albumInTrash = true;
          return new HttpResponse(null, { status: 204 });
        case "POST /items:batch-delete": {
          const { item_ids } = (await request.json()) as { item_ids: string[] };
          state.batches.push(item_ids);
          const results = item_ids.map((id) => {
            if (id === options.refuse)
              return {
                id,
                status: 409,
                problem: {
                  type: "about:blank",
                  title: "被持有",
                  status: 409,
                  code: "ITEM_HAS_HOLDERS",
                  request_id: "r",
                },
              };
            state.deleted.add(id);
            return { id, status: 204 };
          });
          return HttpResponse.json({ results }, { status: 207 });
        }
        default:
          // Job 的提交与查询交给默认处理器。
          if (route.startsWith("POST /jobs") || route.startsWith("GET /jobs/")) return undefined;
          throw new Error(`unexpected ${route}`);
      }
    }),
  );
  return state;
}

test("card-lab trash: a combo of two drawn cards, an album holding the third deleted first, then one batch delete", async () => {
  const state = trashApi();
  const log: string[] = [];
  await seedCardLabTrash(client(log));
  expect(submissions.map((s) => [s.key, s.type, s.params])).toEqual([
    ["seed-v1:card-lab:draw-trash", "card_lab.card_draw", { seed: 61, count: 3 }],
    ["seed-v1:card-lab:combo-trash", "card_lab.combo_make", { title: "待删双卡", lead: "card-a", support: "card-b" }],
  ]);
  expect(state.albumCreated).toBe(1);
  expect(state.setCells).toEqual([{ changes: [{ cell_id: "c0", expected_item_id: null, item_id: "card-c" }] }]);
  expect(state.albumDeletes).toEqual(['"rev-1"']);
  expect(state.batches).toEqual([["combo", "card-a", "card-b", "card-c"]]);

  // 再跑一次：卡已不在库里，整步跳过（Job 只按防重键重放）。
  await seedCardLabTrash(client(log));
  expect(state.albumCreated).toBe(1);
  expect(state.batches).toHaveLength(1);
  expect(log.slice(-1)).toEqual(["  card-lab 待删的卡已不在库里，跳过回收站数据"]);
});

test("card-lab trash: an album already in the trash is not made again; a refused delete stops the seed", async () => {
  const state = trashApi({ refuse: "card-b" });
  state.albumInTrash = true;
  await expect(seedCardLabTrash(client())).rejects.toThrow("批量删除有 1 件失败：card-b ITEM_HAS_HOLDERS");
  expect(state.albumCreated).toBe(0);
  expect(state.albumDeletes).toEqual([]);
});

/** card-lab 定时看到的 api：按名称查、建、立即执行（同一防重键重放同一个 Job）。 */
function schedulesApi() {
  const state = {
    created: [] as { name: string }[],
    triggers: [] as (string | null)[],
  };
  const base = "/api/games/card-lab";
  server.use(
    http.all(`${API}${base}/schedules*`, async ({ request }) => {
      const url = new URL(request.url);
      const route = `${request.method} ${url.pathname.slice(base.length)}`;
      if (route === "GET /schedules") {
        const q = url.searchParams.get("q");
        const items = state.created.map((s, i) => ({ id: `sch-${i + 1}`, name: s.name })).filter((s) => s.name === q);
        return HttpResponse.json({ items, total: items.length, page: 1, page_size: 50 });
      }
      if (route === "POST /schedules") {
        const body = (await request.json()) as { name: string };
        state.created.push(body);
        return HttpResponse.json({ id: `sch-${state.created.length}`, name: body.name }, { status: 201 });
      }
      if (route === "POST /schedules/sch-1:trigger") {
        state.triggers.push(request.headers.get("idempotency-key"));
        return HttpResponse.json(job("job-t", "SUCCEEDED", "card_lab.card_draw", {}), {
          status: state.triggers.length === 1 ? 202 : 200,
        });
      }
      throw new Error(`unexpected ${route}`);
    }),
  );
  return state;
}

test("card-lab schedules: a restocking schedule triggered once and a one-off schedule; a second run only replays", async () => {
  const state = schedulesApi();
  const now = new Date("2026-11-30T08:15:42.123Z");
  const log: string[] = [];
  await seedCardLabSchedules(client(log), now);
  expect(state.created).toEqual([
    {
      name: RESTOCK_SCHEDULE,
      rule: { kind: "RECURRING", cron: "0 9 * * *", timezone: "Asia/Shanghai" },
      job: { type: "card_lab.card_draw", params: { seed: 71, count: 5 } },
      condition: { kind: "ITEMS_STOCK_BELOW", product_id: "card", threshold: 40 },
    },
    {
      name: ONCE_SCHEDULE,
      rule: { kind: "ONCE", at: "2026-12-07T08:15:00.000Z" },
      job: { type: "card_lab.card_draw", params: { seed: 81, count: 3, element: "fire" } },
    },
  ]);
  expect(state.triggers).toEqual(["seed-v1:card-lab:schedule-trigger:sch-1"]);

  await seedCardLabSchedules(client(log), new Date("2026-12-01T00:00:00Z"));
  expect(state.created).toHaveLength(2);
  expect(state.triggers).toEqual(Array(2).fill("seed-v1:card-lab:schedule-trigger:sch-1"));
  expect(log.slice(-3)).toEqual([
    `  card-lab 定时「${RESTOCK_SCHEDULE}」已存在`,
    `  card-lab 定时「${RESTOCK_SCHEDULE}」立即执行：Job job-t 产出 2 件`,
    `  card-lab 定时「${ONCE_SCHEDULE}」已存在`,
  ]);
});

test("a one-off schedule runs seven days later on a whole minute", () => {
  expect(onceAt(new Date("2026-02-25T23:59:59.999Z"))).toBe("2026-03-04T23:59:00.000Z");
});

/** pixel-bus 看到的 api：批量的选中结果、一册（新建、按曲线分配、应用、发布），其余交给默认处理器。 */
function pixelBusApi(approved = true) {
  const state = { created: [] as unknown[], allocate: [] as unknown[], published: false, revision: 0 };
  const base = "/api/games/pixel-bus";
  const head = () =>
    HttpResponse.json(
      {
        id: "album-2",
        name: PIXEL_BUS_ALBUM,
        state: state.published ? "PUBLISHED" : "DRAFT",
        revision: state.revision,
      },
      { headers: { ETag: `"rev-${state.revision}"` } },
    );
  server.use(
    http.all(`${API}${base}/*`, async ({ request }) => {
      const url = new URL(request.url);
      const route = `${request.method} ${url.pathname.slice(base.length)}`;
      switch (route) {
        case "POST /items:search": {
          const body = (await request.clone().json()) as { id?: string[]; review_status?: string };
          if (!body.id) return undefined;
          expect(body.review_status).toBe("APPROVED");
          return HttpResponse.json({ items: approved ? body.id.map((id) => ({ id })) : [] });
        }
        case "GET /albums": {
          const items = state.created.length > 0 ? [{ id: "album-2", name: PIXEL_BUS_ALBUM }] : [];
          return HttpResponse.json({ items, total: items.length, page: 1, page_size: 50 });
        }
        case "POST /albums":
          state.created.push(await request.json());
          return HttpResponse.json({ id: "album-2", name: PIXEL_BUS_ALBUM, revision: 0 }, { status: 201 });
        case "GET /albums/album-2":
          return head();
        case "POST /albums/album-2:allocate":
          state.allocate.push({ body: await request.json(), key: request.headers.get("idempotency-key") });
          return HttpResponse.json(
            { id: "alloc-2", type: "albums.allocate", state: "SUCCEEDED", result: { album_revision: state.revision } },
            { status: 202 },
          );
        case "POST /albums/album-2:apply-plan":
          state.revision += 1;
          return head();
        case "GET /albums/album-2/cells":
          return HttpResponse.json({ review_digest: "review" });
        case "POST /albums/album-2:publish":
          expect(request.headers.get("if-match")).toBe('"review"');
          state.published = true;
          state.revision += 1;
          return HttpResponse.json(
            { id: "release-2", type: "albums.publish", state: "SUCCEEDED", result: {} },
            { status: 202 },
          );
        case "POST /jobs": {
          // 批量出关的结果带选中的件；其余 Job 交给默认处理器。
          const body = (await request.clone().json()) as { type: string; params: Record<string, unknown> };
          if (body.type !== "pixel_bus.levels_make") return undefined;
          submissions.push({
            key: request.headers.get("idempotency-key"),
            client: request.headers.get("x-client"),
            ...body,
          });
          return HttpResponse.json(
            { ...job("batch", "SUCCEEDED", body.type, body.params), result: { selected: ["l1", "l2", "l3"] } },
            { status: 202 },
          );
        }
        default:
          if (route.startsWith("GET /jobs/")) return undefined;
          throw new Error(`unexpected ${route}`);
      }
    }),
  );
  return state;
}

test("pixel-bus: design-pack pictures imported as one 17×18 artwork each → a batch by spec preset and one single level → level album published", async () => {
  const state = pixelBusApi();
  const log: string[] = [];
  await seedPixelBus(client(log));
  expect(submissions.map((s) => [s.key, s.type])).toEqual([
    ["seed-v1:pixel-bus:art-cat-s17x18", "pixel_bus.art_import"],
    ["seed-v1:pixel-bus:art-balloon-s17x18", "pixel_bus.art_import"],
    ["seed-v1:pixel-bus:art-tractor-s17x18", "pixel_bus.art_import"],
    ["seed-v1:pixel-bus:levels-starter", "pixel_bus.levels_make"],
    ["seed-v1:pixel-bus:level-balloon-regular", "pixel_bus.level_make"],
  ]);
  // 画作由随种子带的 PNG 导入（免费、确定）；出关取画作的产出，规格用预设名。
  expect(submissions[0]?.params).toMatchObject({
    size: "s17x18",
    title: "小猫",
    source: "设计包画作（种子）",
    image: expect.stringMatching(/^iVBORw0KGgo/),
  });
  expect(submissions[3]?.params).toEqual({
    entries: [
      { artwork: "job-1-a", spec: "starter" },
      { artwork: "job-2-a", spec: "starter" },
      { artwork: "job-3-a", spec: "starter" },
    ],
    seed: 2026,
  });
  expect(submissions[4]?.params).toEqual({ artwork: "job-2-a", spec: "regular", seed: 9 });
  expect(state.created).toEqual([
    {
      name: PIXEL_BUS_ALBUM,
      exporter: "pixel-bus.client",
      slots: [{ name: "第一章", spec: { sizes: ["s17x18"] }, requirements: [{ product_id: "level", count: 1 }] }],
    },
  ]);
  expect(state.allocate).toEqual([
    { body: { mode: "EMPTY_ONLY", allocator: "level_requirements" }, key: "seed-v1:pixel-bus:album-allocate:album-2" },
  ]);
  expect(state.published).toBe(true);
  expect(log).toContain("  pixel-bus 批量出关（starter）选中 3 件");

  // 再跑一次：Job 按同一防重键重放，已发布的册不动。
  await seedPixelBus(client(log));
  expect(state.created).toHaveLength(1);
  expect(state.allocate).toHaveLength(1);
  expect(log.slice(-1)).toEqual([`  pixel-bus 册「${PIXEL_BUS_ALBUM}」已发布，跳过分配`]);
});

test("pixel-bus seed stops before level production until the user adopts the pictures", async () => {
  pixelBusApi(false);
  await expect(seedPixelBus(client([]))).rejects.toThrow("审核并采用种子画作");
  expect(submissions.map((s) => s.type)).toEqual(Array(3).fill("pixel_bus.art_import"));
});
