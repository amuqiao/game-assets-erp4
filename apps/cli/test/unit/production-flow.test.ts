import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { run } from "../../src/main.ts";
import { API, io } from "./io.ts";

const server = setupServer();
const base = `${API}/api/games/g`;
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

test("plan reads every page and prints the registered checkpoints and child types and supported values", async () => {
  const method = {
    type: "g.mix",
    inputs: [],
    title: "合成",
    visibility: "PUBLIC",
    production_method: {
      entry_type: "g.mix",
      axis: { title: "规格", parameter: "size", values: [{ value: "m", title: "中" }] },
    },
    steps: [{ key: "pick", title: "选取" }],
    child_types: ["g.other"],
    examples: [
      {
        title: "示例合成",
        params: { size: "m" },
        diagram: { edges: [{ source: "step:pick", target: "child:g.other" }] },
      },
    ],
  };
  server.use(
    http.get(`${base}/job-types`, ({ request }) =>
      HttpResponse.json({
        total: 2,
        items:
          new URL(request.url).searchParams.get("page") === "1"
            ? [{ ...method, type: "g.other", title: "生成背景", visibility: "INTERNAL" }]
            : [method],
      }),
    ),
  );
  const cli = io();
  expect(await run(["production", "plan", "g", "g.mix"], cli.value)).toBe(0);
  expect(cli.out.join("")).toContain("选取  pick");
  expect(cli.out.join("")).toContain("生成背景  g.other");
  expect(cli.out.join("")).toContain("中");
  expect(cli.out.join("")).toContain("示例合成");
  expect(cli.out.join("")).toContain("选取 → 生成背景");
  const json = io();
  expect(await run(["production", "plan", "g", "g.mix", "--json"], json.value)).toBe(0);
  expect(JSON.parse(json.out.join(""))[0].examples).toEqual(method.examples);
});

test("trace reads all attempts and current direct children without printing inputs", async () => {
  const job = {
    id: "root",
    type: "g.mix",
    state: "SUCCEEDED",
    child_count: 1,
    params: { token: "private" },
  };
  server.use(
    http.get(`${base}/jobs/root`, () => HttpResponse.json(job)),
    http.get(`${base}/jobs/root/attempts`, ({ request }) =>
      HttpResponse.json({
        total: 2,
        items: [
          {
            attempt: Number(new URL(request.url).searchParams.get("page")),
            steps: [{ name: "prepare", state: "SUCCEEDED", started_at: "2026-01-01T00:00:00Z" }],
            topology: {
              nodes: [
                { id: "a", step_index: 0 },
                { id: "pic", call_key: "pic" },
              ],
              edges: [{ source: "a", target: "pic" }],
            },
          },
        ],
      }),
    ),
    http.get(`${base}/jobs`, ({ request }) => {
      const query = new URL(request.url).searchParams;
      if (query.get("parent_job_id") !== "root" || !query.getAll("visibility").includes("INTERNAL"))
        return new HttpResponse(null, { status: 400 });
      return HttpResponse.json({ total: 1, items: [{ ...job, id: "c", type: "g.art", call_key: "pic" }] });
    }),
  );
  const cli = io();
  expect(await run(["job", "trace", "g", "root", "--json"], cli.value)).toBe(0);
  expect(JSON.parse(cli.out[0] ?? "")).toMatchObject({
    attempts: [{ attempt: 1 }, { attempt: 2 }],
    children: [{ id: "c", call_key: "pic" }],
  });
  expect(cli.out.join("")).not.toContain("private");
  const plain = io();
  expect(await run(["job", "trace", "g", "root"], plain.value)).toBe(0);
  expect(plain.out.join("")).toContain("prepare → pic");
});

test("trace without attempts only reports the actual job", async () => {
  server.use(
    http.get(`${base}/jobs/old`, () =>
      HttpResponse.json({ id: "old", state: "FAILED", type: "g.legacy", basis: {}, child_count: 0 }),
    ),
    http.get(`${base}/jobs/old/attempts`, () => HttpResponse.json({ items: [], total: 0 })),
  );
  const cli = io();
  expect(await run(["job", "trace", "g", "old"], cli.value)).toBe(0);
  expect(cli.out.join("")).toContain("g.legacy  old  FAILED");
});

test("plan lists public standalone production types and folds batch alternatives like the workbench", async () => {
  const single = {
    type: "g.one",
    visibility: "PUBLIC",
    kind: "PRODUCTION",
    product_ids: ["note"],
    inputs: [],
    production_method: null,
  };
  const items = [
    single,
    { ...single, type: "g.private", visibility: "INTERNAL" },
    { ...single, type: "g.action", kind: "OBJECT_ACTION" },
    { ...single, type: "g.plain", kind: "PLAIN", product_ids: [] },
    { ...single, type: "g.batch", kind: "BATCH", production_method: { entry_type: single.type } },
  ];
  server.use(http.get(`${base}/job-types`, () => HttpResponse.json({ items, total: items.length })));
  const cli = io();
  expect(await run(["production", "plan", "g", "--json"], cli.value)).toBe(0);
  expect(JSON.parse(cli.out.join(""))).toMatchObject([{ type: single.type }]);
});
