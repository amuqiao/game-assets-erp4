import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { expect, test } from "vitest";
import { page } from "./fixtures.ts";
import { server } from "./msw.ts";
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
  await waitFor(() => expect(router.state.location.search).toEqual({ open: "job-type:example.notes_tally" }));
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
  await waitFor(() => expect(router.state.location.search).toEqual({ open: "job-type:example.notes_write" }));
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

test("the configuration problems tab lists Y2 with the object each is about, linked to where it is managed", async () => {
  server.use(
    http.get("/api/games/example/config-issues", () =>
      HttpResponse.json(
        page([
          {
            code: "GRADE_LADDER_INVALID",
            title: "运行时档位阶梯失效",
            detail: "产品「便签」的件待判定：属性 mood 已不存在",
            object: { kind: "GRADE_LADDER", id: "note", name: "便签" },
          },
          { code: "EXAMPLE_SETUP", title: "示例缺少设置", detail: null, object: null },
        ]),
      ),
    ),
  );
  const router = renderApp('/games/example/integration?tab="config-issues"');
  expect(await screen.findByRole("tab", { name: "配置问题 2" })).toBeDefined();
  expect(await screen.findByText("运行时档位阶梯失效")).toBeDefined();
  expect(screen.getByText("产品「便签」的件待判定：属性 mood 已不存在")).toBeDefined();
  const link = screen.getByRole("link", { name: "档位阶梯「便签」" });
  expect(link.getAttribute("href")).toContain("/games/example/products");
  expect(decodeURIComponent(link.getAttribute("href") ?? "")).toContain("product:note");
  expect(screen.getByText("EXAMPLE_SETUP")).toBeDefined();
  expect(router.state.location.search).toEqual({ tab: "config-issues" });
});

test("without configuration problems the tab says so", async () => {
  renderApp('/games/example/integration?tab="config-issues"');
  expect(await screen.findByText("没有配置问题")).toBeDefined();
});
