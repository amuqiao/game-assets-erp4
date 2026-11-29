import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { renderApp } from "./render.tsx";

test("the start page opens the first loaded game's system status", async () => {
  const router = renderApp("/");
  await waitFor(() => expect(router.state.location.pathname).toBe("/games/example/system-status"));
  expect(await screen.findByRole("heading", { name: "系统状态" })).toBeDefined();
});

test("the start page reopens the game this browser used last", async () => {
  localStorage.setItem("erp4:last-game", "card-lab");
  const router = renderApp("/");
  await waitFor(() => expect(router.state.location.pathname).toBe("/games/card-lab/system-status"));
});

test("the shell shows the brand and only the pages that exist", async () => {
  renderApp("/games/example/integration");
  expect(await screen.findByText("GAERP")).toBeDefined();
  const nav = await screen.findByRole("navigation", { name: "导航" });
  expect(within(nav).getByText("设置")).toBeDefined();
  expect(within(nav).getByRole("link", { name: "游戏接入" })).toBeDefined();
  expect(within(nav).getByRole("link", { name: "系统状态" })).toBeDefined();
  expect(within(nav).getByText("素材")).toBeDefined();
  expect(within(nav).getByRole("link", { name: "素材库" })).toBeDefined();
  expect(within(nav).queryByText("生产")).toBeNull();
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
