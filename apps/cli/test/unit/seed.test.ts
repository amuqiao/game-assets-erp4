import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { httpSeedClient, SEED_ALBUM, seedCurveAlbum, seedExample } from "../../src/seed.ts";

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
