import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { httpSeedClient, seedExample } from "../../src/seed.ts";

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
