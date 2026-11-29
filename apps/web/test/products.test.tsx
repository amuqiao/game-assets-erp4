import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { beforeEach, expect, test } from "vitest";
import { CARD_LADDER, COUNTS_BY_GRADE, COUNTS_BY_PRODUCT, EMPTY_LADDER } from "./item-fixtures.ts";
import { server } from "./msw.ts";
import { renderApp } from "./render.tsx";

const COUNT = /\/api\/games\/card-lab\/items:count$/;
const counted: Record<string, unknown>[] = [];

beforeEach(() => {
  counted.length = 0;
  server.use(
    http.post(COUNT, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      counted.push(body);
      return HttpResponse.json(
        body.group_by === "PRODUCT"
          ? COUNTS_BY_PRODUCT
          : { ...COUNTS_BY_GRADE, groups: [...COUNTS_BY_GRADE.groups, { key: "UNGRADED", count: 28 }] },
      );
    }),
    http.get("/api/games/card-lab/grade-ladders/:productId", ({ params }) =>
      HttpResponse.json(params.productId === "card" ? CARD_LADDER : EMPTY_LADDER(String(params.productId))),
    ),
  );
});

test("the products list carries each product's item count from one count request", async () => {
  renderApp("/games/card-lab/products");
  expect(await screen.findByText("31 件")).toBeDefined();
  expect(screen.getByText("4 件")).toBeDefined();
  expect(screen.getByText("主卡、辅卡")).toBeDefined();
  expect(counted).toEqual([{ group_by: "PRODUCT" }]);
  fireEvent.click(screen.getByText("卡片"));
  expect(await screen.findByRole("region", { name: "卡片视图" })).toBeDefined();
});

test("a product's drawer shows its ladder in words, top to bottom, with every grade's item count", async () => {
  const router = renderApp("/games/card-lab/products");
  fireEvent.click(await screen.findByText("卡", { selector: "strong" }));
  await waitFor(() => expect(router.state.location.search).toEqual({ open: "product:card" }));
  const ladder = within(await screen.findByRole("region", { name: "档位阶梯" }));
  expect(await ladder.findByText("攻击 ≥ 15")).toBeDefined();
  expect(ladder.getByText("代码默认")).toBeDefined();
  const text = ladder.getByText("挑战").closest(".ant-card")?.parentElement?.textContent ?? "";
  expect(text.indexOf("挑战")).toBeLessThan(text.indexOf("休闲"));
  expect(text.indexOf("休闲")).toBeLessThan(text.indexOf("入门"));
  await waitFor(() => expect(ladder.getAllByText("1 件")).toHaveLength(3));
  expect(ladder.getByText("28 件")).toBeDefined();
  expect(counted).toContainEqual({ group_by: "GRADE", product_id: "card" });
  // A grade's count links to the item library filtered by it.
  expect(ladder.getAllByRole("link", { name: "1 件" })[0]?.getAttribute("href")).toContain("grade=");
  expect(within(screen.getByRole("region", { name: "属性" })).getByText("稀有度")).toBeDefined();
});

test("j moves through the products and Enter opens the highlighted one", async () => {
  const router = renderApp("/games/card-lab/products");
  await screen.findByText("31 件");
  fireEvent.keyDown(document.body, { key: "j" });
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "j" });
  expect(document.activeElement?.getAttribute("data-row-key")).toBe("combo");
  expect(document.querySelector("tr[aria-selected=true]")?.getAttribute("data-row-key")).toBe("combo");
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Enter" });
  await waitFor(() => expect(router.state.location.search).toEqual({ open: "product:combo" }));
});
