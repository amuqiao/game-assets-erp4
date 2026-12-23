// 系统状态（ADR-0036 §2）：Y1 的各组件、本游戏的系统定时及其健康（S1 `origin=SYSTEM`）、配置问题（Y2），以及「平台维护」：
// 平台级系统定时与最近的平台 Job。
import { screen, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { beforeEach, expect, test } from "vitest";
import { page } from "./fixtures.ts";
import { CARD_LAB_JOB_TYPES, FAILED_JOB } from "./job-fixtures.ts";
import { problem, server } from "./msw.ts";
import { renderApp } from "./render.tsx";
import { SYSTEM, schedule } from "./schedule-fixtures.ts";

const PURGE = schedule(9, {
  name: "清理 Job 临时文件",
  origin: "SYSTEM",
  job: { type: "card.sweep", params: {} },
  health: { last_round_at: "2026-11-29T01:00:00.000Z", last_success_at: "2026-11-29T01:00:00.000Z", overdue: false },
});
const scheduleQueries: URLSearchParams[] = [];
const jobQueries: URLSearchParams[] = [];

beforeEach(() => {
  scheduleQueries.length = 0;
  jobQueries.length = 0;
  server.use(
    http.get("/api/games/example/jobs", () => HttpResponse.json(page([]))),
    http.get("/api/games/card-lab/job-types", () => HttpResponse.json(CARD_LAB_JOB_TYPES)),
    http.get("/api/games/card-lab/schedules", ({ request }) => {
      const params = new URL(request.url).searchParams;
      scheduleQueries.push(params);
      return HttpResponse.json(page(params.get("scope") === "PLATFORM" ? [PURGE] : [SYSTEM]));
    }),
    http.get("/api/games/card-lab/jobs", ({ request }) => {
      jobQueries.push(new URL(request.url).searchParams);
      return HttpResponse.json(page([{ ...FAILED_JOB, type: "card.sweep" }]));
    }),
    http.get("/api/games/card-lab/config-issues", () =>
      HttpResponse.json(
        page([
          { code: "GRADE_LADDER_INVALID", title: "运行时档位阶梯失效", detail: "属性 power 已不存在", object: null },
        ]),
      ),
    ),
  );
});

const card = (title: string) => {
  const heading = screen.getByText(title, { selector: ".ant-card-head-title" });
  const element = heading.closest(".ant-card");
  if (!(element instanceof HTMLElement)) throw new Error(`no card ${title}`);
  return within(element);
};

test("each component shows its health in words", async () => {
  renderApp("/games/example/system-status");
  await screen.findByText("0003_games");
  expect(card("数据库").getByText("正常")).toBeDefined();
  expect(card("对象存储").getByText("故障")).toBeDefined();
  expect(card("Worker").getByText("正常")).toBeDefined();
  expect(card("局域网试玩").getByText("未开启")).toBeDefined();
  // 这个游戏什么都没登记：各块折成一行。
  expect(await screen.findByText("没有配置问题")).toBeDefined();
  expect(screen.getByText("这个游戏没有系统定时")).toBeDefined();
});

test("system schedules show their health, configuration problems are listed, 平台维护 reads the platform scope", async () => {
  renderApp("/games/card-lab/system-status");
  const game = within(await screen.findByRole("generic", { name: "系统定时（本游戏）" }));
  expect(await game.findByRole("link", { name: "证据过期清理" })).toBeDefined();
  expect(game.getByText("超期")).toBeDefined();
  const issues = within(screen.getByRole("generic", { name: "配置问题" }));
  expect(await issues.findByText("运行时档位阶梯失效")).toBeDefined();
  expect(issues.getByText("属性 power 已不存在")).toBeDefined();

  expect(screen.getByRole("heading", { name: "平台维护" })).toBeDefined();
  const platform = within(screen.getByRole("generic", { name: "平台定时" }));
  expect(await platform.findByText("清理 Job 临时文件")).toBeDefined();
  const jobs = within(screen.getByRole("generic", { name: "最近的平台 Job" }));
  expect(await jobs.findByText("清扫")).toBeDefined();
  expect(jobs.getByText("失败")).toBeDefined();
  expect(scheduleQueries.some((q) => q.get("scope") === "PLATFORM" && q.getAll("origin").join() === "SYSTEM")).toBe(
    true,
  );
  const platformJobs = jobQueries.find((q) => q.get("scope") === "PLATFORM");
  expect(platformJobs?.getAll("visibility")).toEqual(["PUBLIC", "INTERNAL"]);
});

test("a failed read shows the problem's title", async () => {
  server.use(http.get("/api/system-status", () => problem(500, "INTERNAL", "服务内部错误")));
  renderApp("/games/example/system-status");
  expect(await screen.findByText("服务内部错误")).toBeDefined();
});
