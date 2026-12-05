import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { auditRecords } from "./audit-fixtures.ts";
import { CARD_LAB_PRODUCTS, CARD_LADDER } from "./item-fixtures.ts";
import { CARD_LAB_JOB_TYPES, job, PRESETS } from "./job-fixtures.ts";
import { problem, server } from "./msw.ts";
import { renderApp } from "./render.tsx";
import { DAILY, DAILY_RUNS, PAUSED, SCHEDULES, SYSTEM, scheduleId } from "./schedule-fixtures.ts";

const ACTION = /\/api\/games\/card-lab\/schedules\/([^/:]+):(pause|resume|trigger)$/;

let listQueries: URLSearchParams[];
let calls: { id: string; action: string; client: string | null }[];
let deleted: string[];
let auditQueries: URLSearchParams[];
let replaced: { validateOnly: boolean; body: Record<string, unknown> }[];

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  listQueries = [];
  calls = [];
  deleted = [];
  auditQueries = [];
  replaced = [];
  server.use(
    http.get("/api/games/card-lab/presets", () => HttpResponse.json(PRESETS)),
    http.put("/api/games/card-lab/schedules/:id", async ({ request, params }) => {
      const validateOnly = new URL(request.url).searchParams.get("validate_only") === "true";
      const body = (await request.json()) as Record<string, unknown>;
      replaced.push({ validateOnly, body });
      if (validateOnly) return HttpResponse.json({ ok: true });
      return HttpResponse.json({ ...DAILY, id: String(params.id), ...body });
    }),
    http.get("/api/games/card-lab/products", () => HttpResponse.json(CARD_LAB_PRODUCTS)),
    http.get("/api/games/card-lab/job-types", () => HttpResponse.json(CARD_LAB_JOB_TYPES)),
    http.get("/api/games/card-lab/grade-ladders/card", () => HttpResponse.json(CARD_LADDER)),
    http.get("/api/games/card-lab/schedules", ({ request }) => {
      listQueries.push(new URL(request.url).searchParams);
      return HttpResponse.json(SCHEDULES);
    }),
    http.get("/api/games/card-lab/schedules/:id", ({ params }) => {
      const found = SCHEDULES.items.find((s) => s.id === params.id);
      return found ? HttpResponse.json(found) : problem(404, "SCHEDULE_NOT_FOUND", "定时不存在");
    }),
    http.get("/api/games/card-lab/schedules/:id/runs", () => HttpResponse.json(DAILY_RUNS)),
    http.post(ACTION, ({ request }) => {
      const [, id, action] = new URL(request.url).pathname.match(ACTION) ?? [];
      calls.push({ id: id ?? "", action: action ?? "", client: request.headers.get("x-client") });
      if (action === "trigger") return HttpResponse.json(job(90, { state: "QUEUED" }), { status: 202 });
      return HttpResponse.json(action === "pause" ? { ...DAILY, state: "PAUSED" } : DAILY);
    }),
    http.delete("/api/games/card-lab/schedules/:id", ({ params }) => {
      deleted.push(String(params.id));
      return new HttpResponse(null, { status: 204 });
    }),
    http.get("/api/games/card-lab/audit-records", ({ request }) => {
      const query = new URL(request.url).searchParams;
      auditQueries.push(query);
      return HttpResponse.json(auditRecords("SCHEDULE", query.get("object_id") ?? "", "每日补卡"));
    }),
  );
});

const table = async (index = 0) => within((await screen.findAllByRole("table"))[index] as HTMLElement);
const drawer = async () => within(await screen.findByRole("dialog"));

test("the list manages, never creates: DONE hidden by default, user schedules first, system ones folded at the end", async () => {
  renderApp("/games/card-lab/schedules");
  expect(await screen.findByRole("heading", { name: "定时生产" })).toBeDefined();
  const rows = await table();
  expect(await rows.findByText("每日补卡")).toBeDefined();
  expect(rows.getByText("周末抽卡")).toBeDefined();
  expect(rows.getByText("连续 3 次失败")).toBeDefined();
  expect(rows.getByText("重复 · 每天 09:00（Asia/Shanghai）")).toBeDefined();
  expect(await rows.findByText("卡 · 挑战 少于 20 件时")).toBeDefined();
  // The finished one-off schedule is hidden; the system schedule is not among the user rows.
  expect(screen.queryByText("一次性试抽")).toBeNull();
  expect(rows.queryByText("证据过期清理")).toBeNull();
  // Read whole (every state), filtered here.
  expect(listQueries[0]?.getAll("state")).toEqual(["ACTIVE", "PAUSED", "EXPIRED", "DONE"]);
  expect(screen.queryByRole("button", { name: /^(新建|创建)/ })).toBeNull();

  fireEvent.click(screen.getByText("系统定时生产（1）"));
  const system = await table(1);
  expect(await system.findByText("证据过期清理")).toBeDefined();
  expect(system.getByText("超期")).toBeDefined();
});

test("the state filter brings DONE in; the name search and the chips work locally", async () => {
  const router = renderApp("/games/card-lab/schedules");
  await (await table()).findByText("每日补卡");
  fireEvent.mouseDown(screen.getByRole("combobox", { name: "状态" }));
  fireEvent.click(await screen.findByTitle("已完成"));
  await waitFor(() => expect(router.state.location.search).toEqual({ state: ["ACTIVE", "PAUSED", "EXPIRED", "DONE"] }));
  expect(await screen.findByText("一次性试抽")).toBeDefined();

  fireEvent.change(screen.getByRole("searchbox", { name: "搜索" }), { target: { value: "周末" } });
  fireEvent.keyDown(screen.getByRole("searchbox", { name: "搜索" }), { key: "Enter" });
  await waitFor(() => expect(screen.queryByText("每日补卡")).toBeNull());
  expect(screen.getByText("周末抽卡")).toBeDefined();
  expect(screen.getByText("名称：周末")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "清除全部" }));
  await waitFor(() => expect(router.state.location.search).toEqual({}));
  expect(listQueries).toHaveLength(1);
});

test("a row opens the detail: rule, condition, rings with the manual mark, audit records; the ring's Job opens in place", async () => {
  const router = renderApp("/games/card-lab/schedules");
  fireEvent.click(await (await table()).findByText("每日补卡"));
  await waitFor(() => expect(router.state.location.search).toEqual({ open: `schedule:${DAILY.id}` }));
  const detail = await drawer();
  expect(await detail.findByText("连续失败")).toBeDefined();
  const runs = within(await detail.findByRole("table", { name: "执行记录" }));
  expect(await runs.findByText("立即执行")).toBeDefined();
  expect(runs.getByText("错过")).toBeDefined();
  expect(runs.getByText("错过 1 次")).toBeDefined();
  const audit = within(await detail.findByRole("table", { name: "操作记录" }));
  expect(await audit.findByText("修改定时")).toBeDefined();
  expect(audit.getByText("1 处")).toBeDefined();
  expect(auditQueries[0]?.getAll("object_kind")).toEqual(["SCHEDULE"]);
  expect(auditQueries[0]?.get("object_id")).toBe(DAILY.id);
  // 「查看全部」 leads to 操作记录 filtered to this schedule.
  const all = detail.getByRole("link", { name: "查看全部" });
  expect(decodeURIComponent(all.getAttribute("href") ?? "")).toBe(
    `/games/card-lab/audit-records?kind=["SCHEDULE"]&object=${DAILY.id}`,
  );

  server.use(http.get("/api/games/card-lab/jobs/:id", () => problem(404, "JOB_NOT_FOUND", "Job 不存在")));
  const ring = DAILY_RUNS.items[0]?.job?.id ?? "";
  fireEvent.click(runs.getByText(ring.slice(-6)));
  await waitFor(() => expect(router.state.location.search).toEqual({ open: `job:${ring}` }));
  expect(await screen.findByRole("button", { name: /返回：每日补卡/ })).toBeDefined();
});

test("actions follow `actions`: pause, trigger once, delete confirmed returns to the list", async () => {
  const router = renderApp(`/games/card-lab/schedules?open=%22schedule%3A${DAILY.id}%22`);
  const detail = await drawer();
  fireEvent.click(await detail.findByRole("button", { name: /暂停/ }));
  await waitFor(() => expect(calls).toEqual([{ id: DAILY.id, action: "pause", client: "WORKBENCH" }]));

  fireEvent.click(detail.getByRole("button", { name: /立即执行/ }));
  expect(await screen.findByText("已提交 Job 000090")).toBeDefined();
  expect(calls.at(-1)?.action).toBe("trigger");

  fireEvent.click(detail.getByRole("button", { name: /删除/ }));
  fireEvent.click(await screen.findByRole("button", { name: "删除" }));
  await waitFor(() => expect(deleted).toEqual([DAILY.id]));
  await waitFor(() => expect(router.state.location.search).toEqual({}));
});

test("修改 opens 新建生产's form with the schedule's rule and parameters as saved", async () => {
  const router = renderApp(`/games/card-lab/schedules?open=%22schedule%3A${DAILY.id}%22`);
  const detail = await drawer();
  fireEvent.click(await detail.findByRole("button", { name: /修改/ }));
  await waitFor(() => expect(router.state.location.search).toEqual({ schedule: DAILY.id }));
  expect(await screen.findByRole("heading", { name: "修改定时生产" })).toBeDefined();
  // The rule is shown as saved: 条件 (it has a stock condition), every day at 09:00, its zone, its threshold; no 立即.
  const modes = screen.getByRole("radiogroup", { name: "执行方式" });
  expect(within(modes).queryByText("立即")).toBeNull();
  expect((within(modes).getByText("条件").closest("label") as HTMLElement).className).toContain("selected");
  expect((screen.getByLabelText("定时名称") as HTMLInputElement).value).toBe("每日补卡");
  expect((screen.getByLabelText("时间") as HTMLInputElement).value).toBe("09:00");
  expect(screen.getByLabelText("时区").closest(".ant-select")?.textContent).toContain("Asia/Shanghai");
  expect((screen.getByLabelText("库存阈值") as HTMLInputElement).value).toBe("20");
});

// 与上一例分开：直接从修改表单的地址进，避免一个用例里连渲染两个页面（单例 1 秒的软预算，ADR-0037 §6）。
test("saving a 修改 replaces the schedule (S6) once and reopens its drawer", async () => {
  // 表单的服务端检查有 400 毫秒的防抖：用假时钟越过它，不按真实时间等待。
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const router = renderApp(`/games/card-lab/production/new?schedule=%22${DAILY.id}%22`);
  expect(await screen.findByRole("heading", { name: "修改定时生产" })).toBeDefined();
  // Checked with S6's validate_only, then saved once.
  await act(() => vi.advanceTimersByTimeAsync(450));
  await waitFor(() => expect(replaced.filter((r) => r.validateOnly)).not.toHaveLength(0));
  fireEvent.click(await screen.findByRole("button", { name: "保存修改" }));
  await waitFor(() => expect(replaced.filter((r) => !r.validateOnly)).toHaveLength(1));
  expect(replaced.at(-1)?.body).toEqual({
    name: "每日补卡",
    rule: DAILY.rule,
    // The form fills the schema's defaults the saved parameters left out.
    job: { type: DAILY.job.type, params: { ...DAILY.job.params, preference: "strongest" } },
    condition: DAILY.condition,
  });
  await waitFor(() =>
    expect(router.state.location).toMatchObject({
      pathname: "/games/card-lab/schedules",
      search: { open: `schedule:${DAILY.id}` },
    }),
  );
});

test("a paused schedule offers 恢复 and says why it paused", async () => {
  renderApp(`/games/card-lab/schedules?open=%22schedule%3A${PAUSED.id}%22`);
  const detail = await drawer();
  expect(await detail.findByText("已暂停：连续 3 次失败")).toBeDefined();
  expect(detail.getByText("最近 3 次响铃的 Job 都失败了")).toBeDefined();
  fireEvent.click(detail.getByRole("button", { name: /恢复/ }));
  await waitFor(() => expect(calls).toEqual([{ id: PAUSED.id, action: "resume", client: "WORKBENCH" }]));
});

test("a system schedule warns when overdue; deleting it is refused with the reason", async () => {
  renderApp(`/games/card-lab/schedules/${SYSTEM.id}`);
  expect(await screen.findByText("系统定时超期：最近三个周期没有成功执行")).toBeDefined();
  const remove = screen.getByRole("button", { name: /删除/ });
  expect(remove.hasAttribute("disabled")).toBe(true);
  fireEvent.mouseEnter(remove.parentElement as HTMLElement);
  expect((await screen.findAllByText("系统定时只读")).length).toBeGreaterThan(0);
  // The breadcrumb leads back to the list (besides the navigation's own link).
  expect(screen.getAllByRole("link", { name: "定时生产" })).toHaveLength(2);
});

test("an unknown schedule's page says so", async () => {
  renderApp(`/games/card-lab/schedules/${scheduleId(99)}`);
  expect(await screen.findByText("没有这个定时生产")).toBeDefined();
});
