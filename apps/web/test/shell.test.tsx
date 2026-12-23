import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { beforeEach, expect, test } from "vitest";
import { page } from "./fixtures.ts";
import { server } from "./msw.ts";
import { renderApp } from "./render.tsx";

beforeEach(() => {
  server.use(
    http.get("/api/game-retirements", () => HttpResponse.json(page([]))),
    ...["example", "card-lab"].flatMap((gameId) => [
      http.get(`/api/games/${gameId}/jobs`, () => HttpResponse.json(page([]))),
      http.get(`/api/games/${gameId}/presets`, () => HttpResponse.json(page([]))),
      http.post(new RegExp(`/api/games/${gameId}/items:search$`), () => HttpResponse.json(page([]))),
    ]),
  );
});

test("the start page opens the first loaded game's home page", async () => {
  const router = renderApp("/");
  await waitFor(() => expect(router.state.location.pathname).toBe("/games/example"));
  expect(await screen.findByRole("heading", { name: "首页" })).toBeDefined();
});

test("the start page reopens the game this browser used last", async () => {
  localStorage.setItem("erp4:last-game", "card-lab");
  const router = renderApp("/");
  await waitFor(() => expect(router.state.location.pathname).toBe("/games/card-lab"));
});

test("the shell shows the brand and the pages that exist, in ADR-0036's groups and order", async () => {
  renderApp("/games/example/integration");
  expect(await screen.findByText("GAERP")).toBeDefined();
  const nav = await screen.findByRole("navigation", { name: "导航" });
  const links = within(nav)
    .getAllByRole("link")
    .map((link) => link.textContent);
  expect(links).toEqual([
    "首页",
    "新建生产",
    "生产记录",
    "定时生产",
    "素材库",
    "册",
    "产品",
    "算子",
    "游戏接入",
    "试玩分享",
    "回收站",
    "操作记录",
    "系统状态",
  ]);
  for (const group of ["生产", "素材", "编排", "设置"]) expect(within(nav).getByText(group)).toBeDefined();
});

test("n opens 新建生产 from any page, but not while typing", async () => {
  const router = renderApp("/games/example/integration");
  await screen.findByRole("heading", { name: "游戏接入" });
  const input = document.createElement("input");
  document.body.append(input);
  fireEvent.keyDown(input, { key: "n" });
  expect(router.state.location.pathname).toBe("/games/example/integration");
  input.remove();
  fireEvent.keyDown(document.body, { key: "n" });
  await waitFor(() => expect(router.state.location.pathname).toBe("/games/example/production/new"));
});

test("an unknown game says it is not loaded", async () => {
  renderApp("/games/nope/system-status");
  expect(await screen.findByText("游戏「nope」未加载")).toBeDefined();
  expect(screen.queryByRole("navigation", { name: "导航" })).toBeNull();
});

test("switching the game keeps the page and shows the other game's data", async () => {
  const router = renderApp("/games/example/integration?tab=products");
  expect(await screen.findByText("便签")).toBeDefined();
  fireEvent.mouseDown(screen.getByRole("combobox", { name: "切换游戏" }));
  fireEvent.click(await screen.findByTitle("卡牌实验"));
  await waitFor(() => expect(router.state.location.pathname).toBe("/games/card-lab/integration"));
  expect(await screen.findByText("卡牌实验（card-lab）· 错误码前缀 CARD")).toBeDefined();
  fireEvent.click(screen.getByRole("tab", { name: /产品/ }));
  expect(await screen.findByText("一张带元素、稀有度、费用与攻击的卡")).toBeDefined();
  expect(localStorage.getItem("erp4:last-game")).toBe("card-lab");
});
