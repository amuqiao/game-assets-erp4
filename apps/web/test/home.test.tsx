import { screen, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { beforeEach, expect, test } from "vitest";
import { page } from "./fixtures.ts";
import { CARD_ROWS } from "./item-fixtures.ts";
import { CARD_LAB_JOB_TYPES, FAILED_JOB, PRESETS, RUNNING_JOB } from "./job-fixtures.ts";
import { problem, server } from "./msw.ts";
import { renderApp } from "./render.tsx";

const SEARCH = /\/api\/games\/card-lab\/items:search$/;
let running = [RUNNING_JOB];

beforeEach(() => {
  running = [RUNNING_JOB];
  server.use(
    http.get("/api/games/card-lab/job-types", () => HttpResponse.json(CARD_LAB_JOB_TYPES)),
    http.get("/api/games/card-lab/presets", () => HttpResponse.json(PRESETS)),
    http.get("/api/games/card-lab/jobs", ({ request }) => {
      const states = new URL(request.url).searchParams.getAll("state");
      return HttpResponse.json(page(states.includes("FAILED") ? [FAILED_JOB] : running));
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
  expect(await screen.findByText("两张卡元素相克")).toBeDefined();
  expect(screen.getByRole("link", { name: /组合两张卡/ }).getAttribute("href")).toContain("open=");
  const recent = await screen.findByRole("link", { name: /fire-21-1/ });
  expect(recent.getAttribute("href")).toContain("/games/card-lab/items");
  const preset = screen.getByRole("link", { name: /按元素抽卡/ });
  expect(preset.getAttribute("href")).toContain("preset=");
  expect(block("进行中（1）")).toBeDefined();
});

test("an empty block folds to one line, a failed block shows its problem, the others still load", async () => {
  running = [];
  server.use(http.get("/api/games/card-lab/presets", () => problem(500, "INTERNAL_ERROR", "服务内部错误")));
  renderApp("/games/card-lab");
  expect(await screen.findByText("没有进行中的 Job")).toBeDefined();
  expect(await screen.findByText("服务内部错误")).toBeDefined();
  expect(await screen.findByText("两张卡元素相克")).toBeDefined();
});
