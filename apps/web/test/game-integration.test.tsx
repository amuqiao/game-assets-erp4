import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { renderApp } from "./render.tsx";

const drawer = async () => within(await screen.findByRole("dialog"));

test("the Job types tab lists G3 with the game in the header", async () => {
  renderApp("/games/example/integration");
  expect(await screen.findByText("合计分数")).toBeDefined();
  expect(screen.getByText("示例游戏（example）· 错误码前缀 EXAMPLE")).toBeDefined();
  expect(screen.getByRole("tab", { name: "Job 类型 2" })).toBeDefined();
  expect(screen.getByRole("tab", { name: "产品 1" })).toBeDefined();
});

test("a Job type row opens its manual with the input field table", async () => {
  const router = renderApp("/games/example/integration");
  fireEvent.click(await screen.findByText("合计分数"));
  await waitFor(() => expect(router.state.location.search).toEqual({ open: "job-type:notes.tally" }));
  const manual = await drawer();
  expect(manual.getByText("scores")).toBeDefined();
  expect(manual.getByText("整数列表")).toBeDefined();
  expect(manual.getByText("必填输入")).toBeDefined();
  expect(manual.getByText("1–50 项，0–1000")).toBeDefined();
  expect(manual.getByText("标签")).toBeDefined();
  expect(manual.getByText("EXAMPLE_SCORES_TOO_HIGH")).toBeDefined();
  expect(manual.getByText("1 分")).toBeDefined();
});

test("links browse inside the drawer with a way back, and closing leaves the page as before", async () => {
  const router = renderApp("/games/example/integration");
  fireEvent.click(await screen.findByText("写便签"));
  fireEvent.click((await drawer()).getByText("便签"));
  await waitFor(() => expect(router.state.location.search).toEqual({ open: "product:note" }));
  const product = await drawer();
  expect(product.getByText("一张写着几行字的便签")).toBeDefined();
  expect(product.getByText("平静")).toBeDefined();
  expect(product.getByText("实测")).toBeDefined();

  fireEvent.click(product.getByRole("button", { name: "← 返回：写便签" }));
  await waitFor(() => expect(router.state.location.search).toEqual({ open: "job-type:notes.write" }));
  expect((await drawer()).queryByRole("button", { name: /← 返回/ })).toBeNull();

  fireEvent.click((await drawer()).getByText("便签"));
  await waitFor(() => expect(router.state.location.search).toEqual({ open: "product:note" }));
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  await waitFor(() => expect(router.state.location.search).toEqual({}));
});

test("a shared link opens the drawer without a way back; closing removes the object", async () => {
  const router = renderApp("/games/example/integration?open=product%3Anote");
  const product = await drawer();
  expect(await product.findByText("一张写着几行字的便签")).toBeDefined();
  expect(product.queryByRole("button", { name: /← 返回/ })).toBeNull();
  fireEvent.click(product.getByRole("button", { name: "关闭" }));
  await waitFor(() => expect(router.state.location.search).toEqual({}));
});

test("an unknown object in the URL says so", async () => {
  renderApp("/games/example/integration?open=job-type%3Anope");
  expect(await (await drawer()).findByText("没有这个 Job 类型")).toBeDefined();
});

test("an invalid search parameter is an error page whose 「清除参数」 reopens the page without them", async () => {
  const router = renderApp("/games/example/integration?tab=bogus&extra=1");
  expect(await screen.findByText("网址参数不正确")).toBeDefined();
  expect(screen.getByText("无法识别的参数：tab、extra")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "清除参数" }));
  await waitFor(() => expect(router.state.location.search).toEqual({}));
  expect(await screen.findByRole("tab", { name: "Job 类型 2", selected: true })).toBeDefined();
});

test("the products tab lists products with their attribute counts", async () => {
  renderApp("/games/example/integration?tab=products");
  expect(await screen.findByText("便签")).toBeDefined();
  expect(screen.getByText("2 个")).toBeDefined();
  expect(screen.getByText("启用")).toBeDefined();
});
