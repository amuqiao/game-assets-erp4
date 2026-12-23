// 新建生产's 执行方式 (ADR-0033, ADR-0017): the same parameters made into a schedule — the check while editing is
// `POST /schedules?validate_only=true` with the whole schedule, the coming times are previewed in the browser, and
// submitting creates the schedule once and opens it in 定时生产.
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CARD_LADDER, EMPTY_LADDER } from "./item-fixtures.ts";
import { CARD_LAB_JOB_TYPES, PRESETS } from "./job-fixtures.ts";
import { server } from "./msw.ts";
import { renderApp } from "./render.tsx";
import { createdSchedule } from "./schedule-fixtures.ts";

interface Sent {
  readonly validateOnly: boolean;
  readonly body: Record<string, unknown> & { rule: Record<string, unknown> };
}
const sent: Sent[] = [];
const jobChecks: unknown[] = [];
let checkAnswer: () => Response = () => HttpResponse.json({ ok: true });
const NEXT_RUN = "2026-11-30T01:00:00.000Z";

beforeEach(() => {
  sent.length = 0;
  jobChecks.length = 0;
  checkAnswer = () => HttpResponse.json({ ok: true });
  vi.useFakeTimers({ shouldAdvanceTime: true });
  server.use(
    http.get("/api/games/card-lab/job-types", () => HttpResponse.json(CARD_LAB_JOB_TYPES)),
    http.get("/api/games/card-lab/presets", () => HttpResponse.json(PRESETS)),
    http.get("/api/games/card-lab/grade-ladders/:productId", ({ params }) =>
      HttpResponse.json(params.productId === "card" ? CARD_LADDER : EMPTY_LADDER(String(params.productId))),
    ),
    http.post("/api/games/card-lab/jobs", async ({ request }) => {
      jobChecks.push(await request.json());
      return HttpResponse.json({ ok: true });
    }),
    http.post("/api/games/card-lab/schedules", async ({ request }) => {
      const validateOnly = new URL(request.url).searchParams.get("validate_only") === "true";
      const body = (await request.json()) as Sent["body"];
      sent.push({ validateOnly, body });
      if (validateOnly) return checkAnswer();
      return HttpResponse.json(createdSchedule(body as never, NEXT_RUN), { status: 201 });
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
});

const checks = () => sent.filter((entry) => entry.validateOnly);
const creates = () => sent.filter((entry) => !entry.validateOnly);
const passCheckDelay = () => act(() => vi.advanceTimersByTimeAsync(450));
const BROWSER_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Opens 新建生产 for 抽卡 with a preset (its parameters complete) and picks the execution mode. */
async function openWith(mode: "一次性" | "重复" | "条件") {
  const router = renderApp('/games/card-lab/production/new?type="card_lab.card_draw"&preset="draw_five"');
  const modes = await screen.findByRole("radiogroup", { name: "执行方式" });
  fireEvent.click(within(modes).getByText(mode));
  return router;
}

/** Chooses `label` in the antd Select named `name`. */
async function choose(name: string, label: string) {
  fireEvent.mouseDown(within(screen.getByLabelText(name).closest(".ant-select") as HTMLElement).getByRole("combobox"));
  fireEvent.click(await screen.findByTitle(label));
}

test("「立即」 is the default; the other modes unfold only when chosen", async () => {
  renderApp('/games/card-lab/production/new?type="card_lab.card_draw"&preset="draw_five"');
  expect(await screen.findByRole("button", { name: "立即生产" })).toBeDefined();
  expect(screen.queryByLabelText("定时名称")).toBeNull();
  expect(screen.queryByLabelText("频率")).toBeNull();
  fireEvent.click(within(screen.getByRole("radiogroup", { name: "执行方式" })).getByText("重复"));
  expect(await screen.findByRole("button", { name: "创建定时" })).toBeDefined();
  expect((screen.getByLabelText("定时名称") as HTMLInputElement).value).toBe("抽卡");
  // The time zone is the browser's, sent explicitly (ADR-0017 §2: the server has no default).
  expect(screen.getByLabelText("时区").closest(".ant-select")?.textContent).toContain(BROWSER_ZONE);
});

test("every N hours: its words, the next five times, the server's check of the whole schedule, then one create", async () => {
  const router = await openWith("重复");
  await choose("频率", "每 N 小时");
  expect(await screen.findByText("每 2 小时的第 0 分")).toBeDefined();
  const coming = screen.getByLabelText("未来 5 次");
  expect(within(coming).getAllByRole("listitem")).toHaveLength(5);
  await passCheckDelay();
  await waitFor(() => expect(checks()).toHaveLength(1));
  expect(checks()[0]?.body).toEqual({
    name: "抽卡",
    rule: { kind: "RECURRING", cron: "0 */2 * * *", timezone: BROWSER_ZONE },
    job: { type: "card_lab.card_draw", params: { seed: 1, count: 5, preference: "strongest" } },
  });
  // The schedule's check replaces the Job's: no Job check was sent.
  expect(jobChecks).toHaveLength(0);
  expect(await screen.findByText("定时检查通过")).toBeDefined();

  const button = screen.getByRole("button", { name: "创建定时" });
  fireEvent.click(button);
  fireEvent.click(button);
  // Created once; 定时生产 opens with the new schedule's drawer.
  await waitFor(() =>
    expect(router.state.location).toMatchObject({
      pathname: "/games/card-lab/schedules",
      search: { open: `schedule:${createdSchedule(creates()[0]?.body as never, NEXT_RUN).id}` },
    }),
  );
  expect(creates()).toHaveLength(1);
});

test("「高级」: a cron typed by hand shows only its coming times, or why it has none", async () => {
  await openWith("重复");
  await choose("频率", "高级（cron）");
  const cron = screen.getByLabelText("cron");
  fireEvent.change(cron, { target: { value: "0 9 * *" } });
  expect(await screen.findByText("cron 需要 5 段：分 时 日 月 周")).toBeDefined();
  fireEvent.change(cron, { target: { value: "0 9 * * 1-5" } });
  const coming = await screen.findByLabelText("未来 5 次");
  await waitFor(() => expect(within(coming).getAllByRole("listitem")).toHaveLength(5));
  expect(within(coming).queryByText(/^每/)).toBeNull();
  await passCheckDelay();
  await waitFor(() => expect(checks().at(-1)?.body.rule).toMatchObject({ cron: "0 9 * * 1-5" }));
});

test("a daily schedule without its time is not sent to the server; the form says what is missing", async () => {
  await openWith("重复");
  await passCheckDelay();
  expect(await screen.findByText("还需选择时间")).toBeDefined();
  expect(checks()).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "创建定时" }));
  await passCheckDelay();
  expect(creates()).toHaveLength(0);
});

test("the server's refusal: a rule problem shows above the button, a parameter's error on its field", async () => {
  checkAnswer = () =>
    HttpResponse.json(
      {
        type: "about:blank",
        title: "定时规则不成立",
        status: 422,
        code: "SCHEDULE_RULE_INVALID",
        request_id: "r",
        errors: [
          { pointer: "/rule/cron", code: "SCHEDULE_RULE_INVALID", message: "这条规则永远不会触发" },
          { pointer: "/job/params/seed", code: "OUT_OF_RANGE", message: "这个种子已被占用" },
        ],
      },
      { status: 422, headers: { "Content-Type": "application/problem+json" } },
    );
  await openWith("重复");
  await choose("频率", "每 N 分钟");
  await passCheckDelay();
  expect(await screen.findByText("这个种子已被占用")).toBeDefined();
  expect(screen.getByText("参数有问题，见标出的字段")).toBeDefined();
});

test("a rule problem without field errors is shown with its title and message", async () => {
  checkAnswer = () =>
    HttpResponse.json(
      {
        type: "about:blank",
        title: "定时规则不成立",
        status: 422,
        code: "SCHEDULE_RULE_INVALID",
        request_id: "r",
        errors: [{ pointer: "/rule/at", code: "SCHEDULE_RULE_INVALID", message: "一次性时间必须在一年之内" }],
      },
      { status: 422, headers: { "Content-Type": "application/problem+json" } },
    );
  await openWith("重复");
  await choose("频率", "每 N 分钟");
  await passCheckDelay();
  expect(await screen.findByText("定时规则不成立")).toBeDefined();
  expect(screen.getByText("一次性时间必须在一年之内")).toBeDefined();
  expect(screen.getByText("检查未通过，见上方说明")).toBeDefined();
});

test("条件: the stock condition watches the product being made, any grade unless one of its ladder is chosen", async () => {
  await openWith("条件");
  await choose("频率", "每 N 小时");
  expect(screen.getByLabelText("条件产品").closest(".ant-select")?.textContent).toBe("卡");
  fireEvent.change(screen.getByLabelText("库存阈值"), { target: { value: "10" } });
  await choose("条件档位", "挑战");
  await passCheckDelay();
  await waitFor(() =>
    expect(checks().at(-1)?.body.condition).toEqual({
      kind: "ITEMS_STOCK_BELOW",
      product_id: "card",
      grade: "challenge",
      threshold: 10,
    }),
  );
});

test("一次性: the picked minute is sent as the rule's instant", async () => {
  await openWith("一次性");
  const picker = screen.getByLabelText("执行时间");
  const day = new Date(Date.now() + 3 * 86_400_000);
  const typed = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")} 08:30`;
  fireEvent.change(picker, { target: { value: typed } });
  fireEvent.keyDown(picker, { key: "Enter", code: "Enter" });
  await passCheckDelay();
  const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 8, 30).toISOString();
  await waitFor(() => expect(checks().at(-1)?.body.rule).toEqual({ kind: "ONCE", at }));
});
