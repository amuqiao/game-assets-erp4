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

test("plan reads every page and prints the dependency joins and supported values", async () => {
  const method = {
    type: "g.mix",
    inputs: [],
    title: "合成",
    visibility: "PUBLIC",
    production_method: {
      entry_type: "g.mix",
      axis: { title: "规格", parameter: "size", values: [{ value: "m", title: "中" }] },
    },
    flow: [
      { key: "a", title: "前景", after: [] },
      { key: "b", title: "底图", after: [] },
      { key: "join", title: "生成", after: ["a", "b"] },
    ],
  };
  server.use(
    http.get(`${base}/job-types`, ({ request }) =>
      HttpResponse.json({
        total: 2,
        items: new URL(request.url).searchParams.get("page") === "1" ? [{ ...method, type: "g.other" }] : [method],
      }),
    ),
  );
  const cli = io();
  expect(await run(["production", "plan", "g", "g.mix"], cli.value)).toBe(0);
  expect(cli.out.join("")).toContain("前景 + 底图");
  expect(cli.out.join("")).toContain("中");
});

test("trace reads the frozen plan, all attempts and current direct children without printing inputs", async () => {
  const job = {
    id: "root",
    type: "g.mix",
    state: "SUCCEEDED",
    child_count: 1,
    params: { token: "private" },
    basis: { flow: [{ kind: "CHILD", key: "image", title: "原工序", child_types: ["g.art"], after: [] }] },
  };
  server.use(
    http.get(`${base}/jobs/root`, () => HttpResponse.json(job)),
    http.get(`${base}/jobs/root/attempts`, ({ request }) =>
      HttpResponse.json({
        total: 2,
        items: [{ attempt: Number(new URL(request.url).searchParams.get("page")), steps: [] }],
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
    flow: [{ title: "原工序" }],
    attempts: [{ attempt: 1 }, { attempt: 2 }],
    children: [{ id: "c", call_key: "pic" }],
  });
  expect(cli.out.join("")).not.toContain("private");
});

test("missing snapshot never consults the current production plan", async () => {
  server.use(
    http.get(`${base}/jobs/old`, () =>
      HttpResponse.json({ id: "old", state: "FAILED", type: "g.legacy", basis: {}, child_count: 0 }),
    ),
    http.get(`${base}/jobs/old/attempts`, () => HttpResponse.json({ items: [], total: 0 })),
  );
  const cli = io();
  expect(await run(["job", "trace", "g", "old"], cli.value)).toBe(0);
  expect(cli.out.join("")).toContain("未记录流程");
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
