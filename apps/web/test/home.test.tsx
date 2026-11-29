// 首页（ADR-0036 §2，ADR-0040 §3）：待处理计四项、各带链接（为零的行不显示），进行中、最近产出与快捷生产只放链接；
// 空块折成一行，读取失败只留在自己的块里。
import { screen, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { beforeEach, expect, test } from "vitest";
import { page } from "./fixtures.ts";
import { CARD_ROWS } from "./item-fixtures.ts";
import { CARD_LAB_JOB_TYPES, FAILED_JOB, PRESETS, RUNNING_JOB } from "./job-fixtures.ts";
import { problem, server } from "./msw.ts";
import { renderApp } from "./render.tsx";
import { PAUSED } from "./schedule-fixtures.ts";

const SEARCH = /\/api\/games\/card-lab\/items:search$/;
const ISSUE = {
  code: "GRADE_LADDER_INVALID",
  title: "运行时档位阶梯失效",
  detail: "产品「卡」的件待判定：属性 power 已不存在",
  object: { kind: "GRADE_LADDER" as const, id: "card", name: "卡" },
};
let running = [RUNNING_JOB];
let failed = [FAILED_JOB];
const jobQueries: URLSearchParams[] = [];
const scheduleQueries: URLSearchParams[] = [];

beforeEach(() => {
  running = [RUNNING_JOB];
  failed = [FAILED_JOB];
  jobQueries.length = 0;
  scheduleQueries.length = 0;
  server.use(
    http.get("/api/games/card-lab/job-types", () => HttpResponse.json(CARD_LAB_JOB_TYPES)),
    http.get("/api/games/card-lab/presets", () => HttpResponse.json(PRESETS)),
    http.get("/api/games/card-lab/jobs", ({ request }) => {
      const params = new URL(request.url).searchParams;
      jobQueries.push(params);
      return HttpResponse.json(page(params.getAll("state").includes("FAILED") ? failed : running));
    }),
    http.get("/api/games/card-lab/config-issues", () => HttpResponse.json(page([ISSUE]))),
    http.get("/api/games/card-lab/schedules", ({ request }) => {
      scheduleQueries.push(new URL(request.url).searchParams);
      return HttpResponse.json(page([]));
    }),
    http.post(SEARCH, () => HttpResponse.json({ ...page(CARD_ROWS), page_size: 12 })),
  );
});

const block = (name: string) => within(screen.getByRole("generic", { name }));

test("a game opens on its home page with the production blocks, each holding links", async () => {
  renderApp("/games/card-lab");
  expect(await screen.findByRole("heading", { name: "首页" })).toBeDefined();
  const runningLink = await screen.findByRole("link", { name: "抽卡" });
  expect(runningLink.getAttribute("href")).toContain("/games/card-lab/jobs");
  const recent = await screen.findByRole("link", { name: /fire-21-1/ });
  expect(recent.getAttribute("href")).toContain("/games/card-lab/items");
  const preset = screen.getByRole("link", { name: /按元素抽卡/ });
  expect(preset.getAttribute("href")).toContain("preset=");
  expect(block("进行中（1）")).toBeDefined();
});

test("待处理 counts the unhandled failed Jobs, configuration problems and paused schedules, each linking to its list", async () => {
  renderApp("/games/card-lab");
  const pending = within(await screen.findByRole("generic", { name: "待处理" }));
  const failedLink = await pending.findByRole("link", { name: "未处理的失败 Job" });
  expect(failedLink.getAttribute("href")).toContain("/games/card-lab/jobs");
  expect(failedLink.getAttribute("href")).toContain("handled=false");
  expect(failedLink.closest("div")?.textContent).toContain("1");
  expect(pending.getByRole("link", { name: "配置问题" }).getAttribute("href")).toContain("tab=");
  // 没有暂停的定时、没有未填满的草稿册：这两行不显示，而不是显示 0。
  expect(pending.queryByRole("link", { name: "暂停的定时" })).toBeNull();
  expect(pending.queryByRole("link", { name: "未填满的草稿册" })).toBeNull();
  // 只读总数：未处理的失败根 Job、暂停的定时。
  const failedQuery = jobQueries.find((q) => q.getAll("state").includes("FAILED"));
  expect(failedQuery?.get("handled")).toBe("false");
  expect(failedQuery?.get("root_only")).toBe("true");
  expect(failedQuery?.get("page_size")).toBe("1");
  expect(scheduleQueries.some((q) => q.getAll("state").join() === "PAUSED")).toBe(true);
});

test("a paused schedule shows in 待处理 with a link to the schedules filtered by it", async () => {
  server.use(http.get("/api/games/card-lab/schedules", () => HttpResponse.json(page([PAUSED]))));
  renderApp("/games/card-lab");
  const link = await screen.findByRole("link", { name: "暂停的定时" });
  expect(link.getAttribute("href")).toContain("/games/card-lab/schedules");
  expect(decodeURIComponent(link.getAttribute("href") ?? "")).toContain("PAUSED");
});

test("an empty block folds to one line, a failed block shows its problem, the others still load", async () => {
  running = [];
  failed = [];
  server.use(
    http.get("/api/games/card-lab/presets", () => problem(500, "INTERNAL_ERROR", "服务内部错误")),
    http.get("/api/games/card-lab/config-issues", () => HttpResponse.json(page([]))),
  );
  renderApp("/games/card-lab");
  expect(await screen.findByText("没有进行中的 Job")).toBeDefined();
  expect(await screen.findByText("没有待处理的事")).toBeDefined();
  expect(await screen.findByText("服务内部错误")).toBeDefined();
  expect(await screen.findByRole("link", { name: /fire-21-1/ })).toBeDefined();
});
