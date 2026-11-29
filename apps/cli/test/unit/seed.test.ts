import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import {
  BEAD_BUS_ALBUM,
  httpSeedClient,
  SEED_ALBUM,
  SEEDS,
  seedBeadBus,
  seedCurveAlbum,
  seedExample,
  seedFakeImageProvider,
} from "../../src/seed.ts";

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
    return HttpResponse.json(job(id, count >= runningReads ? "SUCCEEDED" : "RUNNING", "notes.write", {}));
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
    ["seed-v1:example:note-morning", "notes.write"],
    ["seed-v1:example:note-idea", "notes.write"],
    ["seed-v1:example:note-weekend", "notes.write"],
    ["seed-v1:example:note-morning-next", "notes.write"],
    ["seed-v1:example:collection-week", "notes.collect"],
    ["seed-v1:example:art-sunrise", "art.draw"],
    ["seed-v1:example:arts-seasons", "arts.draw"],
  ]);
  expect(submissions.every((s) => s.client === "CLI")).toBe(true);
  expect(submissions[3]?.params).toMatchObject({ previous: "job-1-a" });
  expect(submissions[4]?.params).toMatchObject({ notes: ["job-1-b", "job-2-a", "job-3-a"] });
});

test("a running Job is read again until it finishes", async () => {
  runningReads = 2;
  const log: string[] = [];
  const done = await client(log).run("example", "k", "notes.write", { title: "a", lines: 1 });
  expect(done.state).toBe("SUCCEEDED");
  expect(reads.get("job-1")).toBe(2);
  expect(log).toEqual(["  example k：notes.write 完成，产出 2 件"]);
});

test("a Job that never finishes stops the seed after the poll limit", async () => {
  runningReads = 99;
  await expect(client().run("example", "k", "notes.write", {})).rejects.toThrow("在 5 次查询后仍未结束");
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
  await expect(client().run("example", "k", "notes.write", {})).rejects.toThrow(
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
  await seedFakeImageProvider(client(log), "bead-bus");
  await seedFakeImageProvider(client(log), "bead-bus");
  expect(state.puts).toEqual([{ body: { provider: "FAKE", default_model: "fake-flat" }, ifMatch: '"s-0"' }]);
  expect(log).toEqual(["  bead-bus 生图供应商设为 FAKE（原为 OPENAI）", "  bead-bus 生图供应商已是 FAKE"]);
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
  expect(Object.keys(SEEDS)).toEqual(["card-lab", "example", "bead-bus"]);
  await expect((SEEDS.example as (typeof SEEDS)[string])(client())).rejects.toThrow("STOP");
  expect(order).toEqual(["settings", "job"]);
});

/** The api of bead-bus's album: created, allocated by the curve, applied and published; then found published. */
function beadBusAlbumApi() {
  const state = {
    created: [] as unknown[],
    revision: 0,
    published: false,
    allocate: [] as { body: unknown; key: string | null }[],
    applied: 0,
  };
  const base = "/api/games/bead-bus";
  const head = () =>
    HttpResponse.json(
      { id: "album-b", name: BEAD_BUS_ALBUM, state: state.published ? "PUBLISHED" : "DRAFT", revision: state.revision },
      { headers: { ETag: `"rev-${state.revision}"` } },
    );
  server.use(
    http.all(`${API}${base}/albums*`, async ({ request }) => {
      const url = new URL(request.url);
      const route = `${request.method} ${url.pathname.slice(base.length)}`;
      switch (route) {
        case "GET /albums": {
          const items = state.created.length > 0 ? [{ id: "album-b", name: BEAD_BUS_ALBUM }] : [];
          return HttpResponse.json({ items, total: items.length, page: 1, page_size: 50 });
        }
        case "POST /albums":
          state.created.push(await request.json());
          return HttpResponse.json({ id: "album-b", name: BEAD_BUS_ALBUM, revision: 0 }, { status: 201 });
        case "GET /albums/album-b":
          return head();
        case "POST /albums/album-b:allocate":
          state.allocate.push({ body: await request.json(), key: request.headers.get("idempotency-key") });
          return HttpResponse.json(
            { id: "alloc-b", type: "albums.allocate", state: "SUCCEEDED", result: { album_revision: state.revision } },
            { status: 202 },
          );
        case "POST /albums/album-b:apply-plan":
          state.applied += 1;
          state.revision += 1;
          return head();
        case "POST /albums/album-b:publish":
          expect(request.headers.get("if-match")).toBe(`"rev-${state.revision}"`);
          state.published = true;
          state.revision += 1;
          return head();
        default:
          throw new Error(`unexpected ${route}`);
      }
    }),
  );
  return state;
}

test("bead-bus: themes → artworks → levels for positions 1–3 → album allocated by the curve, applied, published", async () => {
  const state = beadBusAlbumApi();
  const log: string[] = [];
  await seedBeadBus(client(log));
  expect(submissions.map((s) => [s.key, s.type])).toEqual([
    ["seed-v1:bead-bus:theme-cat", "theme.record"],
    ["seed-v1:bead-bus:art-cat", "art.generate"],
    ["seed-v1:bead-bus:theme-lighthouse", "theme.record"],
    ["seed-v1:bead-bus:art-lighthouse", "art.generate"],
    ["seed-v1:bead-bus:theme-mushroom", "theme.record"],
    ["seed-v1:bead-bus:art-mushroom", "art.generate"],
    ["seed-v1:bead-bus:levels-1-3", "levels.make"],
  ]);
  expect(submissions[1]?.params).toEqual({ theme: "job-1-a", side: 8 });
  expect(submissions[6]?.params).toEqual({
    entries: [
      { artwork: "job-2-a", position: 1, seed: 1000 },
      { artwork: "job-4-a", position: 2, seed: 1001 },
      { artwork: "job-6-a", position: 3, seed: 1002 },
    ],
    candidates: 16,
    count: 2,
  });
  expect(state.created).toEqual([
    {
      name: BEAD_BUS_ALBUM,
      slots: [1, 2, 3].map((n) => ({ name: `第 ${n} 关`, requirements: [{ product_id: "level", count: 1 }] })),
    },
  ]);
  expect(state.allocate).toEqual([
    { body: { mode: "EMPTY_ONLY", allocator: "level_curve" }, key: "seed-v1:bead-bus:album-allocate:album-b" },
  ]);
  expect(state).toMatchObject({ applied: 1, published: true, revision: 2 });

  // Again: the Jobs replay under the same keys; the published album is left alone.
  await seedBeadBus(client(log));
  expect(state.created).toHaveLength(1);
  expect(state.allocate).toHaveLength(1);
  expect(log.slice(-2)).toEqual([
    `  bead-bus 册「${BEAD_BUS_ALBUM}」已存在`,
    `  bead-bus 册「${BEAD_BUS_ALBUM}」已发布，跳过分配`,
  ]);
});
