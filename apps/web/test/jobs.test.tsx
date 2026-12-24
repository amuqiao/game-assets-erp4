import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { reselectTypes } from "../src/pages/jobs/job-evidence.tsx";
import { jobType, page } from "./fixtures.ts";
import { CARD_LADDER, CARD_ROWS, EMPTY_LADDER, itemId } from "./item-fixtures.ts";
import {
  BATCH_CHILDREN,
  BATCH_JOB,
  CARD_LAB_JOB_TYPES,
  DRAW_ATTEMPTS,
  DRAW_JOB,
  EMPTY_BATCH_JOB,
  FAILED_JOB,
  job,
  jobId,
  RUNNING_JOB,
} from "./job-fixtures.ts";
import { problem, server } from "./msw.ts";
import { renderApp } from "./render.tsx";

const SEARCH = /\/api\/games\/card-lab\/items:search$/;
const RETRY = /\/api\/games\/card-lab\/jobs\/[^/]+:retry$/;
const CANCEL = /\/api\/games\/card-lab\/jobs\/[^/]+:cancel$/;

/** The query strings of every `GET /jobs`, and the bodies of every `items:search`. */
const listed: URLSearchParams[] = [];
const searched: { id?: string[] }[] = [];
let roots = [DRAW_JOB, BATCH_JOB, FAILED_JOB];
const JOBS = [DRAW_JOB, BATCH_JOB, EMPTY_BATCH_JOB, RUNNING_JOB, FAILED_JOB, ...BATCH_CHILDREN];

beforeEach(() => {
  listed.length = 0;
  searched.length = 0;
  roots = [DRAW_JOB, BATCH_JOB, FAILED_JOB];
  server.use(
    http.get("/api/games/card-lab/job-types", () => HttpResponse.json(CARD_LAB_JOB_TYPES)),
    http.get("/api/games/card-lab/grade-ladders/:productId", ({ params }) =>
      HttpResponse.json(params.productId === "card" ? CARD_LADDER : EMPTY_LADDER(String(params.productId))),
    ),
    http.get("/api/games/card-lab/jobs", ({ request }) => {
      const query = new URL(request.url).searchParams;
      listed.push(query);
      const parent = query.get("parent_job_id") ?? query.get("root_job_id");
      if (parent === jobId(2)) return HttpResponse.json(page(BATCH_CHILDREN));
      if (parent !== null) return HttpResponse.json(page([]));
      return HttpResponse.json(page(roots));
    }),
    http.get("/api/games/card-lab/jobs/:id", ({ params }) => {
      const found = JOBS.find((entry) => entry.id === params.id);
      return found ? HttpResponse.json(found) : problem(404, "NOT_FOUND", "Job 不存在");
    }),
    http.get("/api/games/card-lab/jobs/:id/attempts", () => HttpResponse.json(DRAW_ATTEMPTS)),
    http.post(SEARCH, async ({ request }) => {
      const body = (await request.json()) as { id?: string[] };
      searched.push(body);
      const rows = CARD_ROWS.filter((row) => body.id?.includes(row.id) ?? true);
      return HttpResponse.json({ ...page(rows), page_size: 200 });
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
});

const rootLists = () => listed.filter((query) => query.get("root_only") === "true");
const drawer = async () => within(await screen.findByRole("dialog"));

test("the list shows root Jobs of public types, with the first outputs read in one batch request", async () => {
  renderApp("/games/card-lab/jobs");
  expect(await screen.findByText("批量抽卡")).toBeDefined();
  expect(screen.getByText("组合两张卡")).toBeDefined();
  // 代码标识留在详情，首屏用对象与执行动作阅读。
  expect(screen.queryByText("card_lab.combo_make")).toBeNull();
  const [query] = rootLists();
  expect(query?.getAll("visibility")).toEqual(["PUBLIC"]);
  expect(query?.get("root_only")).toBe("true");
  // One `items:search { id[] }` for the whole page's outputs, shown by name with the rest counted.
  expect((await screen.findAllByText("fire-21-1")).length).toBeGreaterThan(0);
  expect(screen.getByText("等 3 件")).toBeDefined();
  const outputReads = searched.filter((body) => body.id !== undefined);
  expect(outputReads).toHaveLength(1);
  expect(outputReads[0]?.id).toEqual([itemId(1), itemId(2), itemId(3)].sort());
  // Finished Jobs read as grey dots, the failed one as a red tag.
  expect(screen.getAllByText("已完成").length).toBe(2);
  expect(screen.getByText("失败")).toBeDefined();
});

test("an unfinished Job is polled every 2 seconds and polling stops once it has finished", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  let calls = 0;
  server.use(
    http.get("/api/games/card-lab/jobs", () => {
      calls += 1;
      return HttpResponse.json(page([calls === 1 ? RUNNING_JOB : { ...RUNNING_JOB, state: "SUCCEEDED" }]));
    }),
  );
  renderApp("/games/card-lab/jobs");
  expect(await screen.findByText("运行中")).toBeDefined();
  expect(calls).toBe(1);
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(await screen.findByText("已完成")).toBeDefined();
  expect(calls).toBe(2);
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(calls).toBe(2);
});

test("a batch row unfolds its children, each opening in the drawer", async () => {
  const router = renderApp("/games/card-lab/jobs");
  await screen.findByText("批量抽卡");
  fireEvent.click(screen.getByRole("button", { name: "展开行" }));
  const children = within(await screen.findByRole("table", { name: "子 Job" }));
  expect(await children.findByText("第 1 条")).toBeDefined();
  expect(children.getByText("第 3 条")).toBeDefined();
  expect(listed.some((query) => query.get("parent_job_id") === jobId(2))).toBe(true);
  fireEvent.click(children.getByText("第 2 条"));
  await waitFor(() => expect(router.state.location.search).toEqual({ open: `job:${jobId(21)}` }));
});

test("unfolded children leave out internal types unless 含内部类型 is on", async () => {
  const childQuery = () => listed.filter((query) => query.get("parent_job_id") === jobId(2)).at(-1);
  renderApp("/games/card-lab/jobs");
  await screen.findByText("批量抽卡");
  fireEvent.click(screen.getByRole("button", { name: "展开行" }));
  await screen.findByRole("table", { name: "子 Job" });
  expect(childQuery()?.getAll("visibility")).toEqual(["PUBLIC"]);
});

test("with 含内部类型 on, unfolded children include internal types", async () => {
  const childQuery = () => listed.filter((query) => query.get("parent_job_id") === jobId(2)).at(-1);
  renderApp("/games/card-lab/jobs?internal=true");
  await screen.findByText("批量抽卡");
  fireEvent.click(screen.getByRole("button", { name: "展开行" }));
  await screen.findByRole("table", { name: "子 Job" });
  expect(childQuery()?.getAll("visibility")).toEqual(["PUBLIC", "INTERNAL"]);
});

test("the Job tree hides internal sub-steps until asked, then shows them", async () => {
  const sweep = job(29, {
    type: "card.sweep",
    source: "JOB",
    parent_job_id: jobId(2),
    root_job_id: jobId(2),
    call_key: "sweep",
  });
  server.use(
    http.get("/api/games/card-lab/jobs", ({ request }) => {
      const query = new URL(request.url).searchParams;
      listed.push(query);
      if (query.get("root_job_id") === jobId(2)) return HttpResponse.json(page([...BATCH_CHILDREN, sweep]));
      return HttpResponse.json(page([]));
    }),
  );
  renderApp(`/games/card-lab/jobs?open="job:${jobId(2)}"`);
  const panel = await drawer();
  const tree = within(await panel.findByRole("region", { name: "Job 树" }));
  expect(await tree.findByText("第 3 条")).toBeDefined();
  expect(tree.queryByText("清扫")).toBeNull();
  fireEvent.click(tree.getByRole("checkbox", { name: "显示内部子 Job（1 个）" }));
  expect(await tree.findByText("清扫")).toBeDefined();
});

test("filters go into the URL and the request; internal types appear only when asked for", async () => {
  const router = renderApp('/games/card-lab/jobs?state=["FAILED"]&internal=true');
  await screen.findByText("组合两张卡");
  const query = rootLists().at(-1);
  expect(query?.getAll("state")).toEqual(["FAILED"]);
  expect(query?.getAll("visibility")).toEqual(["PUBLIC", "INTERNAL"]);
  expect(screen.getByText("状态：失败")).toBeDefined();
  fireEvent.click(screen.getByText("清除全部"));
  await waitFor(() => expect(router.state.location.search).toEqual({}));
});

test("a Job looked up by an item searches all Jobs, not only roots", async () => {
  renderApp(`/games/card-lab/jobs?item="${itemId(1)}"&item_role="input"`);
  await screen.findByText("组合两张卡");
  const query = listed.at(-1);
  expect(query?.get("input_ref_kind")).toBe("ITEM");
  expect(query?.get("input_ref_id")).toBe(itemId(1));
  expect(query?.get("root_only")).toBe("false");
});

test("a production Job's outputs follow the result's rank, marking the recommended one and the grade match", async () => {
  renderApp(`/games/card-lab/jobs?open="job:${jobId(1)}"`);
  const panel = await drawer();
  const region = await panel.findByRole("region", { name: "产出" });
  const outputs = within(region);
  await outputs.findByText("fire-21-1");
  const text = region.textContent ?? "";
  expect(text.indexOf("fire-21-1")).toBeLessThan(text.indexOf("water-31-2"));
  expect(text.indexOf("water-31-2")).toBeLessThan(text.indexOf("air-51-1"));
  expect(outputs.getByText("推荐")).toBeDefined();
  expect(outputs.getAllByText("达标")).toHaveLength(2);
  expect(outputs.getByText("未达标")).toBeDefined();
  // These outputs' product has no player: no 试玩 buttons.
  expect(outputs.queryAllByRole("button", { name: /试玩/ })).toHaveLength(0);
  // 时间线保留实际步骤键，不用当前声明改写历史。
  const process = within(panel.getByRole("region", { name: "过程" }));
  expect(await process.findByText("开始")).toBeDefined();
  expect(process.getByText("执行")).toBeDefined();
  expect(process.getByText("shuffle")).toBeDefined();
  expect(process.queryByText("洗牌")).toBeNull();
  expect(process.getByText("polish")).toBeDefined();
  expect(process.getByText("登记成功")).toBeDefined();
});

test("a batch lists its selected items, the unavailable ones, and its tree", async () => {
  renderApp(`/games/card-lab/jobs?open="job:${jobId(2)}"`);
  const panel = await drawer();
  const outputs = within(await panel.findByRole("region", { name: "产出" }));
  expect(await outputs.findByText("选交 2 件")).toBeDefined();
  expect(await outputs.findByText("air-51-1")).toBeDefined();
  expect(outputs.getByText("water-31-2")).toBeDefined();
  expect(outputs.getByText("1 件已删除，不再可用")).toBeDefined();
  const tree = within(await panel.findByRole("region", { name: "Job 树" }));
  expect(await tree.findByText("第 3 条")).toBeDefined();
});

test("a batch where nothing met the grade says 0 件达标", async () => {
  renderApp(`/games/card-lab/jobs?open="job:${jobId(3)}"`);
  const panel = await drawer();
  expect(await panel.findByText("0 件达标：没有选交的件")).toBeDefined();
});

test("an output opens in the same drawer with the way back to the Job", async () => {
  server.use(http.get("/api/games/card-lab/items/:id", () => problem(404, "ITEM_NOT_FOUND", "件不存在")));
  const router = renderApp("/games/card-lab/jobs");
  fireEvent.click(await screen.findByText("抽卡"));
  const panel = await drawer();
  fireEvent.click(await panel.findByText("water-31-2"));
  await waitFor(() => expect(router.state.location.search).toEqual({ open: `item:${itemId(2)}` }));
  expect(await screen.findByText("← 返回：抽卡")).toBeDefined();
});

test("a failed Job shows its failure and hint, and retries by its actions (cancel stays off)", async () => {
  const retried: unknown[] = [];
  server.use(
    http.post(RETRY, async ({ request }) => {
      retried.push(await request.json());
      return HttpResponse.json({ ...FAILED_JOB, state: "QUEUED" }, { status: 202 });
    }),
  );
  renderApp(`/games/card-lab/jobs?open="job:${jobId(5)}"`);
  const panel = await drawer();
  expect(await panel.findByText("两张卡元素相克")).toBeDefined();
  expect(panel.getByText("换一张不同元素的辅卡再试")).toBeDefined();
  const retry = await screen.findByRole("button", { name: /重\s?试/ });
  expect((screen.getByRole("button", { name: /取\s?消/ }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(retry);
  await waitFor(() => expect(retried).toEqual([{}]));
  // The inputs come from `inputs`, by role.
  const inputs = within(panel.getByRole("region", { name: "输入件" }));
  expect(await inputs.findByText("主卡")).toBeDefined();
  expect(await inputs.findByText("fire-21-1")).toBeDefined();
});

test("a running Job can be canceled after confirming", async () => {
  const canceled: string[] = [];
  server.use(
    http.post(CANCEL, ({ request }) => {
      canceled.push(request.url);
      return HttpResponse.json({ ...RUNNING_JOB, state: "CANCELED" });
    }),
  );
  renderApp(`/games/card-lab/jobs?open="job:${jobId(4)}"`);
  await drawer();
  const cancel = (await screen.findByRole("button", { name: /取\s?消/ })) as HTMLButtonElement;
  expect(cancel.disabled).toBe(false);
  expect((screen.getByRole("button", { name: /重\s?试/ }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(cancel);
  fireEvent.click(await screen.findByRole("button", { name: "取消 Job" }));
  await waitFor(() => expect(canceled).toHaveLength(1));
});

test("以此参数再生产 opens 新建生产 prefilled from the Job", async () => {
  server.use(http.get("/api/games/card-lab/presets", () => HttpResponse.json(page([]))));
  const router = renderApp(`/games/card-lab/jobs?open="job:${jobId(1)}"`);
  fireEvent.click(await screen.findByRole("button", { name: "以此参数再生产" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/games/card-lab/production/new"));
  expect(router.state.location.search).toEqual({ type: "card_lab.card_draw", from_job: jobId(1) });
  expect(((await screen.findByLabelText("张数")) as HTMLInputElement).value).toBe("3");
});

test("an open Job is polled until it finishes, then its final steps are read once more", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  let jobReads = 0;
  let attemptReads = 0;
  server.use(
    http.get("/api/games/card-lab/jobs/:id", () => {
      jobReads += 1;
      return HttpResponse.json(jobReads === 1 ? RUNNING_JOB : { ...RUNNING_JOB, state: "SUCCEEDED" });
    }),
    http.get("/api/games/card-lab/jobs/:id/attempts", () => {
      attemptReads += 1;
      const [first] = DRAW_ATTEMPTS.items;
      return HttpResponse.json(
        attemptReads === 1
          ? page([{ ...first, state: "RUNNING", finished_at: null, steps: [], topology: { nodes: [], edges: [] } }])
          : DRAW_ATTEMPTS,
      );
    }),
  );
  renderApp(`/games/card-lab/jobs?open="job:${jobId(4)}"`);
  const panel = await drawer();
  expect(await panel.findByText("第 1 次尝试")).toBeDefined();
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(await panel.findByText("登记成功")).toBeDefined();
  const reads = jobReads;
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(jobReads).toBe(reads);
});

test("j / k move through the Jobs; with the drawer open, j opens the next Job in its place", async () => {
  const router = renderApp("/games/card-lab/jobs");
  await screen.findByText("批量抽卡");
  fireEvent.keyDown(document.body, { key: "j" });
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Enter" });
  await waitFor(() => expect(router.state.location.search).toEqual({ open: `job:${jobId(1)}` }));
  await drawer();
  const length = router.history.length;
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "j" });
  await waitFor(() => expect(router.state.location.search).toEqual({ open: `job:${jobId(2)}` }));
  expect(router.history.length).toBe(length);
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "k" });
  await waitFor(() => expect(router.state.location.search).toEqual({ open: `job:${jobId(1)}` }));
});

test("常用视图 of the records keeps filters and view per game, without the time window", async () => {
  const router = renderApp(
    `/games/card-lab/jobs?state=${encodeURIComponent('["FAILED"]')}&from=%222026-11-28T00:00:00.000Z%22&view=%22card%22`,
  );
  fireEvent.click(await screen.findByRole("button", { name: /常用视图/ }));
  fireEvent.change(await screen.findByRole("textbox", { name: "视图名称" }), { target: { value: "失败" } });
  fireEvent.click(screen.getByRole("button", { name: "保存视图" }));
  expect(JSON.parse(localStorage.getItem("erp4:saved-views:card-lab:jobs") ?? "null")).toEqual([
    { name: "失败", search: { state: ["FAILED"], view: "card" } },
  ]);
  router.navigate({ to: ".", search: {} as never });
  const list = within(await screen.findByRole("list", { name: "常用视图列表" }));
  fireEvent.click(list.getByRole("button", { name: "失败" }));
  await waitFor(() => expect(router.state.location.search).toEqual({ state: ["FAILED"], view: "card" }));
});

test("export results identify their files in the list without per-job reads", async () => {
  roots = [
    job(90, {
      type: "albums.export",
      target: { kind: "ALBUM", id: "album-a", action: "export" },
      result: {
        format: "example.client",
        album_revision: 7,
        files: [
          {
            name: "游戏素材册.client.zip",
            media_type: "application/zip",
            size_bytes: 2048,
            expires_at: "2999-01-01T00:00:00.000Z",
          },
        ],
      },
    }),
  ];
  let detailReads = 0;
  server.use(
    http.get("/api/games/card-lab/jobs/:id", () => {
      detailReads += 1;
      return problem(404, "JOB_NOT_FOUND", "Job 不存在");
    }),
  );
  renderApp("/games/card-lab/jobs");
  expect(await screen.findByText("游戏素材册.client.zip")).toBeDefined();
  expect(screen.getByText("第 7 版 · example.client")).toBeDefined();
  expect(detailReads).toBe(0);
  expect(searched).toHaveLength(0);
});

test("an invalid successful export exposes the result error instead of an empty output", async () => {
  roots = [job(90, { type: "albums.export", target: { kind: "ALBUM", id: "album-a", action: "export" }, result: {} })];
  renderApp("/games/card-lab/jobs");
  expect(await screen.findByText("结果不符合导出文件的平台外壳")).toBeDefined();
});

test("record product filtering is sent to the server and never inferred from its output", async () => {
  const router = renderApp("/games/card-lab/jobs?output_type=%22card%22");
  await screen.findByText("组合两张卡");
  expect(rootLists()[0]?.get("output_type")).toBe("card");
  expect(screen.getAllByText("目标未记录").length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole("button", { name: "清除全部" }));
  await waitFor(() => expect(router.state.location.search.output_type).toBeUndefined());
});

test("an execution identity opens its Job and keeps its product target distinct from actual output", async () => {
  roots = [{ ...DRAW_JOB, basis: { output_types: ["combo"] } }];
  const router = renderApp("/games/card-lab/jobs");
  const identity = (await screen.findAllByRole("link", { name: "fire-21-1" }))[0];
  expect(identity).toBeDefined();
  const row = identity?.closest("tr");
  expect(row).not.toBeNull();
  expect(within(row as HTMLElement).getByText("组合")).toBeDefined();
  fireEvent.click(identity as HTMLElement);
  await waitFor(() => expect(router.state.location.search.open).toBe(`job:${DRAW_JOB.id}`));
});

test("a failed root exposes committed child items while retaining its failure", async () => {
  const failed = { ...FAILED_JOB, child_count: 201, root_job_id: FAILED_JOB.id };
  const firstPage = Array.from({ length: 200 }, (_, i) =>
    job(100 + i, { parent_job_id: failed.id, root_job_id: failed.id }),
  );
  const child = job(95, {
    parent_job_id: failed.id,
    root_job_id: failed.id,
    outputs: DRAW_JOB.outputs,
    result: DRAW_JOB.result,
    type: DRAW_JOB.type,
  });
  roots = [failed];
  server.use(
    http.get("/api/games/card-lab/jobs/:id", ({ params }) =>
      HttpResponse.json(params.id === failed.id ? failed : child),
    ),
    http.get("/api/games/card-lab/jobs", ({ request }) => {
      const query = new URL(request.url).searchParams;
      if (!query.has("root_job_id")) return HttpResponse.json(page([failed]));
      return HttpResponse.json({ ...page(query.get("page") === "2" ? [child] : firstPage), total: 201 });
    }),
  );
  const router = renderApp(`/games/card-lab/jobs?open="job:${failed.id}"`);
  const panel = await drawer();
  expect(await panel.findByText("本次执行失败，以下为子流程已保存的成果。")).toBeDefined();
  expect(await panel.findByRole("link", { name: "fire-21-1" })).toBeDefined();
  // 成果移入回收站后，按 ID 的查询和任务内成果一起失效。
  server.use(http.post(SEARCH, () => HttpResponse.json(page([]))));
  await act(async () => {
    await router.options.context.queryClient.invalidateQueries({ queryKey: ["card-lab", "items-by-id"] });
  });
  await waitFor(() => expect(panel.queryByRole("link", { name: "fire-21-1" })).toBeNull());
  expect(panel.getAllByText(/已不在/).length).toBeGreaterThan(0);
  expect(panel.getAllByText("失败").length).toBeGreaterThan(0);
});

test("evidence reselection accepts every declared output of a composite without unrelated products", () => {
  const schema = { type: "object", properties: { evidence: { type: "string", "x-ref": { kind: "IMAGE_EVIDENCE" } } } };
  const entries = ["card", "combo", "poster"].map((product) =>
    jobType(`draw.${product}`, product, { product_ids: [product], params_schema: schema }),
  );
  expect(reselectTypes(entries, ["card", "combo"]).map((entry) => entry.title)).toEqual(["card", "combo"]);
  expect(reselectTypes(entries, [])).toEqual([]);
});

test("a failed tree page reports the error instead of claiming there are no saved items", async () => {
  const failed = { ...FAILED_JOB, child_count: 201, root_job_id: FAILED_JOB.id };
  server.use(
    http.get("/api/games/card-lab/jobs/:id", () => HttpResponse.json(failed)),
    http.get("/api/games/card-lab/jobs", ({ request }) => {
      const query = new URL(request.url).searchParams;
      if (!query.has("root_job_id")) return HttpResponse.json(page([failed]));
      if (query.get("page") === "2") return problem(500, "INTERNAL_ERROR", "无法读取第二页");
      return HttpResponse.json({
        ...page(
          Array.from({ length: 200 }, (_, i) => job(100 + i, { parent_job_id: failed.id, root_job_id: failed.id })),
        ),
        total: 201,
      });
    }),
  );
  renderApp(`/games/card-lab/jobs?open="job:${failed.id}"`);
  const panel = await drawer();
  expect((await panel.findAllByText(/无法读取第二页/)).length).toBeGreaterThan(0);
  expect(panel.queryByText(/尚无可列出/)).toBeNull();
});
