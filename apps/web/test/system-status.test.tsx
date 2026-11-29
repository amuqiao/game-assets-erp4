import { screen, within } from "@testing-library/react";
import { http } from "msw";
import { expect, test } from "vitest";
import { problem, server } from "./msw.ts";
import { renderApp } from "./render.tsx";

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
  // Configuration problems are game-level and come from Y2 (ADR-0040; agent 裁决，M5), not from the system status.
  expect(screen.queryByText("配置问题", { selector: ".ant-card-head-title" })).toBeNull();
});

test("a failed read shows the problem's title", async () => {
  server.use(http.get("/api/system-status", () => problem(500, "INTERNAL", "服务内部错误")));
  renderApp("/games/example/system-status");
  expect(await screen.findByText("服务内部错误")).toBeDefined();
});
