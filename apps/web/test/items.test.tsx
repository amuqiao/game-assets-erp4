import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { delay, HttpResponse, http } from "msw";
import { beforeEach, expect, test } from "vitest";
import { page } from "./fixtures.ts";
import {
  CARD_ITEM,
  CARD_LADDER,
  CARD_LINEAGE,
  CARD_ROWS,
  COMBO_ITEM,
  COMBO_LINEAGE,
  COMBO_REPORT,
  COUNTS_BY_GRADE,
  COUNTS_BY_PRODUCT,
  EMPTY_LADDER,
  itemId,
} from "./item-fixtures.ts";
import { job } from "./job-fixtures.ts";
import { problem, server } from "./msw.ts";
import { PLAYERS, playShare } from "./play-fixtures.ts";
import { renderApp } from "./render.tsx";

// msw reads `:name` in a path as a parameter, so the custom methods are matched by regular expressions.
const SEARCH = /\/api\/games\/card-lab\/items:search$/;
const COUNT = /\/api\/games\/card-lab\/items:count$/;

/** Every `items:search` body the page sent, newest last. */
const searches: Record<string, unknown>[] = [];
const counts: Record<string, unknown>[] = [];

beforeEach(() => {
  searches.length = 0;
  counts.length = 0;
  server.use(
    http.post(SEARCH, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      searches.push(body);
      const rows = body.product_id === "card" ? CARD_ROWS : [];
      return HttpResponse.json({ ...page(rows), page_size: 50 });
    }),
    http.post(COUNT, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      counts.push(body);
      return HttpResponse.json(body.group_by === "PRODUCT" ? COUNTS_BY_PRODUCT : COUNTS_BY_GRADE);
    }),
    http.get("/api/games/card-lab/grade-ladders/:productId", ({ params }) =>
      HttpResponse.json(params.productId === "card" ? CARD_LADDER : EMPTY_LADDER(String(params.productId))),
    ),
    http.get("/api/games/card-lab/items/:id", ({ params }) =>
      params.id === itemId(10)
        ? HttpResponse.json(COMBO_ITEM)
        : params.id === itemId(1)
          ? HttpResponse.json(CARD_ITEM)
          : problem(404, "ITEM_NOT_FOUND", "件不存在"),
    ),
    http.get("/api/games/card-lab/items/:id/lineage", ({ params }) =>
      HttpResponse.json(params.id === itemId(10) ? COMBO_LINEAGE : CARD_LINEAGE),
    ),
    http.get(
      "/api/games/card-lab/items/:id/content",
      () => new HttpResponse("烈焰潮汐 synergy=26", { headers: { "Content-Type": "text/plain" } }),
    ),
    http.get("/api/games/card-lab/items/:id/report", () =>
      HttpResponse.json(COMBO_REPORT, { headers: { "Content-Type": "application/vnd.erp4.report+json" } }),
    ),
  );
});

const lastSearch = () => searches.at(-1);
const drawer = async () => within(await screen.findByRole("dialog"));

test("a visible directory per product carries its item count; the first product's items load with its attribute columns", async () => {
  renderApp("/games/card-lab/items");
  expect(await screen.findByText("fire-21-1")).toBeDefined();
  expect(
    within(screen.getByRole("navigation", { name: "产品目录" })).getByRole("button", { name: "卡", current: "page" }),
  ).toBeDefined();
  expect(
    within(screen.getByRole("navigation", { name: "产品目录" })).getByRole("button", { name: "组合" }),
  ).toBeDefined();
  expect(
    within(screen.getByRole("navigation", { name: "产品目录" })).getByRole("button", { name: "卡组" }),
  ).toBeDefined();
  expect(within(screen.getByRole("button", { name: "卡", current: "page" })).getByText("31")).toBeDefined();
  expect(counts).toContainEqual({ group_by: "PRODUCT" });
  expect(lastSearch()).toEqual({ product_id: "card", page: 1, page_size: 50, sort: ["-created_at"] });
  for (const name of ["名称", "档位", "元素", "稀有度", "费用", "攻击", "创建时间"])
    expect(screen.getByRole("columnheader", { name: new RegExp(name) })).toBeDefined();
  // Enum values by their titles, grades by the ladder's titles, the recommended mark.
  expect(screen.getAllByText("史诗").length).toBeGreaterThan(0);
  expect(screen.getByText("挑战")).toBeDefined();
  expect(screen.getByText("推荐")).toBeDefined();
});

test("switching the product loads the other product and keeps only the view", async () => {
  const router = renderApp("/games/card-lab/items?view=%22card%22&q=%22fire%22");
  await screen.findByRole("button", { name: "组合" });
  fireEvent.click(within(screen.getByRole("navigation", { name: "产品目录" })).getByRole("button", { name: "组合" }));
  await waitFor(() => expect(router.state.location.search).toEqual({ product: "combo", view: "card" }));
  await waitFor(() => expect(lastSearch()).toMatchObject({ product_id: "combo" }));
  expect(lastSearch()).not.toHaveProperty("q");
});

test("clicking an attribute header sorts by it on the server, a second click reverses, a third clears", async () => {
  const router = renderApp("/games/card-lab/items");
  await screen.findByText("fire-21-1");
  fireEvent.click(screen.getByRole("columnheader", { name: /费用/ }));
  await waitFor(() =>
    expect(lastSearch()).toMatchObject({ sort_attribute: { attribute: "cost", order: "ASC" }, sort: ["-created_at"] }),
  );
  expect(router.state.location.search).toEqual({ sort_attribute: { attribute: "cost", order: "ASC" } });
  fireEvent.click(screen.getByRole("columnheader", { name: /费用/ }));
  await waitFor(() => expect(lastSearch()).toMatchObject({ sort_attribute: { attribute: "cost", order: "DESC" } }));
  fireEvent.click(screen.getByRole("columnheader", { name: /费用/ }));
  // Back to the default sort (its page is already cached, so no new request).
  await waitFor(() => expect(router.state.location.search).toEqual({}));

  fireEvent.click(screen.getByRole("columnheader", { name: /名称/ }));
  await waitFor(() => expect(lastSearch()).toMatchObject({ sort: ["title"] }));
});

test("the created_at header toggles between newest and oldest and never sticks; the grade header sorts by the ladder", async () => {
  const router = renderApp("/games/card-lab/items");
  await screen.findByText("fire-21-1");
  const created = () => screen.getByRole("columnheader", { name: /创建时间/ });
  for (const expected of [{ sort: "created_at" }, {}, { sort: "created_at" }, {}]) {
    fireEvent.click(created());
    await waitFor(() => expect(router.state.location.search).toEqual(expected));
  }
  fireEvent.click(screen.getByRole("columnheader", { name: /档位/ }));
  await waitFor(() => expect(lastSearch()).toMatchObject({ sort: ["grade"] }));
  fireEvent.click(screen.getByRole("columnheader", { name: /档位/ }));
  await waitFor(() => expect(lastSearch()).toMatchObject({ sort: ["-grade"] }));
  // 档位排序时点创建时间：先给降序，即回到默认。
  fireEvent.click(created());
  await waitFor(() => expect(router.state.location.search).toEqual({}));
});

test("the view switch shows cards and back; the open object and filters stay", async () => {
  const router = renderApp("/games/card-lab/items?grade=%5B%22casual%22%5D");
  await screen.findByText("fire-21-1");
  fireEvent.click(screen.getByText("卡片"));
  await waitFor(() => expect(router.state.location.search).toEqual({ grade: ["casual"], view: "card" }));
  const cards = await screen.findByRole("region", { name: "卡片视图" });
  expect(within(cards).getByText("water-31-2")).toBeDefined();
  expect(screen.queryByRole("columnheader", { name: /费用/ })).toBeNull();
  fireEvent.click(within(cards).getByText("water-31-2"));
  await waitFor(() => expect(router.state.location.search).toMatchObject({ open: `item:${itemId(2)}` }));
  // 卡片：档位与关键枚举是标签，关键数值是名称下的一行。
  const card = within(within(cards).getByText("water-31-2").closest(".ant-card") as HTMLElement);
  for (const tag of ["休闲", "水", "稀有"]) expect(card.getByText(tag)).toBeDefined();
  expect(card.getByText("费用 5 · 攻击 9")).toBeDefined();
  fireEvent.click(screen.getByText("表格"));
  await waitFor(() => expect(router.state.location.search).toEqual({ grade: ["casual"], open: `item:${itemId(2)}` }));
  expect(await screen.findByRole("columnheader", { name: /费用/ })).toBeDefined();
});

test("the grade filter offers the ladder's grades with counts and filters on the server", async () => {
  renderApp("/games/card-lab/items");
  await screen.findByText("fire-21-1");
  fireEvent.mouseDown(screen.getByRole("combobox", { name: "档位" }));
  fireEvent.click(await screen.findByTitle("休闲（1）"));
  await waitFor(() => expect(lastSearch()).toMatchObject({ grade: ["casual"] }));
  expect(screen.getByText("档位：休闲")).toBeDefined();
  // Grade counts apply every filter but the grade itself.
  expect(counts.at(-1)).toEqual({ group_by: "GRADE", product_id: "card" });
});

test("a product without a grade ladder shows no grade column, filter or grade sort", async () => {
  server.use(
    http.post(SEARCH, () => HttpResponse.json({ ...page([{ ...CARD_ROWS[0], ...COMBO_ITEM }]), page_size: 50 })),
  );
  renderApp("/games/card-lab/items?product=%22combo%22");
  await screen.findByText("烈焰潮汐");
  await waitFor(() => expect(screen.queryByRole("columnheader", { name: /档位/ })).toBeNull());
  expect(screen.queryByRole("combobox", { name: "档位" })).toBeNull();
  expect(screen.queryByText("未分级")).toBeNull();
  fireEvent.mouseDown(screen.getByRole("combobox", { name: "排序" }));
  expect((await screen.findAllByTitle("最新创建")).length).toBeGreaterThan(0);
  expect(screen.queryByTitle("档位从高到低")).toBeNull();
});

test("every selected grade shows as a tag inside the grade filter, by its title, never folded into +N", async () => {
  renderApp("/games/card-lab/items?grade=%5B%22challenge%22%2C%22casual%22%2C%22starter%22%2C%22UNGRADED%22%5D");
  await screen.findByText("fire-21-1");
  const box = screen.getByRole("combobox", { name: "档位" }).closest(".ant-select") as HTMLElement;
  for (const title of ["挑战", "休闲", "入门", "未分级"]) expect(within(box).getByText(title)).toBeDefined();
  expect(within(box).queryByText(/^\+/)).toBeNull();
});

/** Opens a select and picks the option titled `title` in the dropdown that just opened. */
async function pick(select: HTMLElement, title: string) {
  fireEvent.mouseDown(select);
  const dropdowns = await waitFor(() => {
    const open = [...document.querySelectorAll<HTMLElement>(".ant-select-dropdown:not(.ant-select-dropdown-hidden)")];
    if (open.length === 0) throw new Error("no open dropdown");
    return open;
  });
  fireEvent.click(await within(dropdowns.at(-1) as HTMLElement).findByTitle(title));
}

const conditionPanel = async () =>
  (await screen.findByText("属性条件（同时满足）")).closest(".ant-card") as HTMLElement;
const ruleAt = (panel: HTMLElement, index: number) =>
  panel.querySelectorAll<HTMLElement>(".rule")[index] as HTMLElement;

test("the condition builder makes one AND group of conditions with ops limited by attribute type", async () => {
  renderApp("/games/card-lab/items");
  await screen.findByText("fire-21-1");
  fireEvent.click(screen.getByRole("button", { name: /属性条件/ }));
  const panel = await conditionPanel();

  // 费用 is an integer: its first op is 介于, and string or list ops are not offered.
  fireEvent.click(within(panel).getByRole("button", { name: "添加条件" }));
  const first = () => within(ruleAt(panel, 0));
  await pick(first().getAllByRole("combobox")[0] as HTMLElement, "费用");
  const operator = first().getAllByRole("combobox")[1] as HTMLElement;
  fireEvent.mouseDown(operator);
  const open = [...document.querySelectorAll<HTMLElement>(".ant-select-dropdown:not(.ant-select-dropdown-hidden)")];
  const titles = within(open.at(-1) as HTMLElement)
    .getAllByRole("option")
    .map((option) => option.textContent);
  expect(titles).toEqual(["介于", "等于", "属于", "不属于", "有值"]);
  fireEvent.keyDown(operator, { key: "Escape" });
  fireEvent.change(first().getByRole("spinbutton", { name: "下限" }), { target: { value: "3" } });
  fireEvent.change(first().getByRole("spinbutton", { name: "上限" }), { target: { value: "8" } });

  // 稀有度 is an enum: its first op is 属于, values are its enum titles.
  fireEvent.click(within(panel).getByRole("button", { name: "添加条件" }));
  const second = () => within(ruleAt(panel, 1));
  await pick(second().getAllByRole("combobox")[0] as HTMLElement, "稀有度");
  await pick(second().getByRole("combobox", { name: "取值" }), "史诗");
  await pick(second().getByRole("combobox", { name: "取值" }), "传说");
  expect(within(panel).getByText("且")).toBeDefined();

  fireEvent.click(within(panel).getByRole("button", { name: /应\s?用/ }));
  await waitFor(() =>
    expect(lastSearch()).toMatchObject({
      product_id: "card",
      conditions: [
        { attribute: "cost", op: "RANGE", value: { min: 3, max: 8 } },
        { attribute: "rarity", op: "IN", value: ["epic", "legendary"] },
      ],
    }),
  );
  expect(screen.getByText("费用 3–8")).toBeDefined();
  expect(screen.getByText("稀有度 属于 史诗、传说")).toBeDefined();
});

test("an incomplete condition cannot be applied and says why", async () => {
  renderApp("/games/card-lab/items");
  await screen.findByText("fire-21-1");
  fireEvent.click(screen.getByRole("button", { name: /属性条件/ }));
  const panel = within(await conditionPanel());
  fireEvent.click(panel.getByRole("button", { name: "添加条件" }));
  expect(panel.getByRole("button", { name: /应\s?用/ }).hasAttribute("disabled")).toBe(true);
  expect(panel.getByText("「名称」等于：还没有填值")).toBeDefined();
});

test("conditions in the URL are sent as they are and shown as chips that remove one at a time", async () => {
  const conditions = encodeURIComponent(JSON.stringify([{ attribute: "power", op: "RANGE", value: { min: 8 } }]));
  const router = renderApp(`/games/card-lab/items?conditions=${conditions}&q=%22fire%22`);
  await screen.findByText("fire-21-1");
  expect(lastSearch()).toMatchObject({
    q: "fire",
    conditions: [{ attribute: "power", op: "RANGE", value: { min: 8 } }],
  });
  expect(screen.getByText("攻击 ≥ 8")).toBeDefined();
  expect(screen.getByText("名称：fire")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "清除全部" }));
  await waitFor(() => expect(router.state.location.search).toEqual({}));
});

test.each([
  ["an unknown parameter", "?bogus=1", "bogus"],
  ["a malformed condition", `?conditions=${encodeURIComponent('[{"attribute":"cost","op":"LIKE"}]')}`, "conditions"],
  ["a page below one", "?page=0", "page"],
  ["an open value that is not an item", "?open=%22job%3A1%22", "open"],
])("%s is an error page with 「清除参数」, not a silent fallback", async (_, query, name) => {
  const router = renderApp(`/games/card-lab/items${query}`);
  expect(await screen.findByText("网址参数不正确")).toBeDefined();
  expect(screen.getByText(`无法识别的参数：${name}`)).toBeDefined();
  expect(searches).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "清除参数" }));
  await waitFor(() => expect(router.state.location.search).toEqual({}));
  expect(await screen.findByText("fire-21-1")).toBeDefined();
});

test("a row opens the item drawer: header, original, report, attributes folded", async () => {
  server.use(
    http.post(SEARCH, () => HttpResponse.json({ ...page([{ ...CARD_ROWS[0], ...COMBO_ITEM }]), page_size: 50 })),
  );
  const router = renderApp("/games/card-lab/items?product=%22combo%22");
  fireEvent.click(await screen.findByText("烈焰潮汐"));
  await waitFor(() => expect(router.state.location.search).toEqual({ product: "combo", open: `item:${itemId(10)}` }));
  const detail = await drawer();
  expect(await detail.findByText("烈焰潮汐 synergy=26")).toBeDefined();
  // 组合没有档位阶梯（来源 NONE）：头部不显示档位。
  expect(detail.queryByText("未分级")).toBeNull();
  expect(detail.getByText(itemId(10).slice(-6))).toBeDefined();
  expect(detail.getByText("00abcd")).toBeDefined();
  // 关键属性在头部常显；全部属性默认收起，点开才看到。
  expect(within(detail.getByRole("list", { name: "关键属性" })).getByText("26")).toBeDefined();
  const shown = detail.getAllByText("26").length;
  fireEvent.click(detail.getByText(/^全部属性（\d+）$/));
  await waitFor(() => expect(detail.getAllByText("26")).toHaveLength(shown + 1));
  expect(detail.getByRole("link", { name: /下载原件/ }).getAttribute("href")).toBe(
    `/api/games/card-lab/items/${itemId(10)}/content`,
  );
  // The report through its fixed components.
  const report = within(detail.getByRole("region", { name: "报告" }));
  expect(await report.findByText("同元素加成")).toBeDefined();
  expect(report.getByText("点")).toBeDefined();
  expect(report.getByRole("region", { name: "计算过程" })).toBeDefined();
  expect(report.getByRole("columnheader", { name: "攻击" })).toBeDefined();
  expect(report.getByText("协同 = 两张卡攻击之和")).toBeDefined();
});

test("an item without a report has no report section", async () => {
  renderApp(`/games/card-lab/items?open=%22item%3A${itemId(1)}%22`);
  const detail = await drawer();
  expect(await detail.findByText("费用")).toBeDefined();
  expect(detail.queryByRole("region", { name: "报告" })).toBeNull();
  expect(await detail.findByText("没有来源：这件不是由其他件做成的")).toBeDefined();
});

test("buttons follow the item's actions: a product without a player shows no 试玩; allowed actions are enabled", async () => {
  renderApp(`/games/card-lab/items?open=%22item%3A${itemId(10)}%22`);
  const detail = await drawer();
  // Allowed by `actions.delete`: enabled.
  expect((await detail.findByRole("button", { name: /删除/ })).hasAttribute("disabled")).toBe(false);
  // `actions.play` refused with PRODUCT_HAS_NO_PLAYER: the button is not there at all.
  expect(detail.queryByRole("button", { name: /试玩/ })).toBeNull();
});

test("the lineage runs upstream to the item; a source opens in the same drawer with a way back", async () => {
  server.use(
    http.post(SEARCH, () => HttpResponse.json({ ...page([{ ...CARD_ROWS[0], ...COMBO_ITEM }]), page_size: 50 })),
  );
  const router = renderApp("/games/card-lab/items?product=%22combo%22");
  fireEvent.click(await screen.findByText("烈焰潮汐"));
  const detail = await drawer();
  const lineage = within(await detail.findByRole("region", { name: "来源链" }));
  expect(await lineage.findByText("上游 1 层")).toBeDefined();
  expect(lineage.getByText("本件")).toBeDefined();
  expect(lineage.getByText("主卡：")).toBeDefined();
  expect(lineage.getByText("辅卡：")).toBeDefined();

  fireEvent.click(lineage.getByText("fire-21-1（卡）"));
  await waitFor(() => expect(router.state.location.search).toMatchObject({ open: `item:${itemId(1)}` }));
  const card = await drawer();
  expect(await card.findByRole("button", { name: "← 返回：烈焰潮汐" })).toBeDefined();
  expect(await card.findByText("攻击")).toBeDefined();

  fireEvent.click(card.getByRole("button", { name: "← 返回：烈焰潮汐" }));
  await waitFor(() => expect(router.state.location.search).toMatchObject({ open: `item:${itemId(10)}` }));
  expect((await drawer()).queryByRole("button", { name: /← 返回/ })).toBeNull();
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  await waitFor(() => expect(router.state.location.search).toEqual({ product: "combo" }));
});

test("a purged source reads 「来源已清除」", async () => {
  server.use(
    http.get("/api/games/card-lab/items/:id/lineage", () =>
      HttpResponse.json({
        nodes: COMBO_LINEAGE.nodes.filter((node) => node.id !== itemId(2)),
        edges: COMBO_LINEAGE.edges,
      }),
    ),
  );
  renderApp(`/games/card-lab/items?open=%22item%3A${itemId(10)}%22`);
  const lineage = within(await (await drawer()).findByRole("region", { name: "来源链" }));
  expect(await lineage.findByText("辅卡：来源已清除")).toBeDefined();
});

test("an unknown item in the URL says so", async () => {
  renderApp(`/games/card-lab/items?open=%22item%3A${itemId(99)}%22`);
  expect(await (await drawer()).findByText("没有这件")).toBeDefined();
});

test("the drawer's 「打开整页」 opens the item page with its breadcrumb; sources open their own page", async () => {
  const router = renderApp(`/games/card-lab/items?open=%22item%3A${itemId(10)}%22`);
  fireEvent.click(await (await drawer()).findByRole("button", { name: "打开整页" }));
  await waitFor(() => expect(router.state.location.pathname).toBe(`/games/card-lab/items/${itemId(10)}`));
  expect(await screen.findByRole("heading", { level: 4, name: "烈焰潮汐" })).toBeDefined();
  const crumbs = within(document.querySelector(".ant-breadcrumb") as HTMLElement);
  expect(crumbs.getByRole("link", { name: "素材库" })).toBeDefined();
  expect(crumbs.getByRole("link", { name: "组合" })).toBeDefined();
  fireEvent.click(await screen.findByText("fire-21-1（卡）"));
  await waitFor(() => expect(router.state.location.pathname).toBe(`/games/card-lab/items/${itemId(1)}`));
  expect(await screen.findByRole("heading", { level: 4, name: "fire-21-1" })).toBeDefined();
});

test("a product without items says how items arrive; a filter without results offers to clear", async () => {
  server.use(
    http.post(SEARCH, async ({ request }) => {
      searches.push((await request.json()) as Record<string, unknown>);
      return HttpResponse.json({ ...page([]), page_size: 50 });
    }),
  );
  const router = renderApp("/games/card-lab/items?product=%22deck%22");
  expect(await screen.findByText("还没有卡组：用「新建生产」产出后会出现在这里")).toBeDefined();
  router.navigate({ to: ".", search: { product: "deck", q: "zzz" } as never });
  expect(await screen.findByText("没有符合条件的件")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "清除筛选" }));
  await waitFor(() => expect(router.state.location.search).toEqual({ product: "deck" }));
});

test("an api refusal of the query shows its title", async () => {
  server.use(http.post(SEARCH, () => problem(422, "VALIDATION_FAILED", "条件里的属性不存在")));
  renderApp("/games/card-lab/items");
  expect(await screen.findByText("条件里的属性不存在")).toBeDefined();
});

/** Presses a key where the focus is, as the browser sends it. */
const press = (key: string, init: Partial<KeyboardEventInit> & { keyCode?: number } = {}) =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init });
const highlighted = () => document.querySelector("tr[aria-selected=true]")?.getAttribute("data-row-key");

test("j / k and ↑ / ↓ move the highlight through the rows; Enter opens the highlighted one", async () => {
  const router = renderApp("/games/card-lab/items");
  await screen.findByText("fire-21-1");
  press("j");
  expect(highlighted()).toBe(itemId(1));
  expect(document.activeElement?.getAttribute("data-row-key")).toBe(itemId(1));
  press("ArrowDown");
  press("j");
  expect(highlighted()).toBe(itemId(3));
  press("j");
  expect(highlighted()).toBe(itemId(3));
  press("k");
  press("ArrowUp");
  expect(highlighted()).toBe(itemId(1));
  // Nothing focused: the page-wide Enter opens the highlighted row.
  (document.activeElement as HTMLElement).blur();
  press("Enter");
  await waitFor(() => expect(router.state.location.search).toEqual({ open: `item:${itemId(1)}` }));
});

test("with the drawer open, j replaces the open row with the next and drops the way back", async () => {
  server.use(
    http.post(SEARCH, () =>
      HttpResponse.json({ ...page([{ ...CARD_ROWS[0], ...COMBO_ITEM }, CARD_ROWS[1]]), page_size: 50 }),
    ),
  );
  const router = renderApp("/games/card-lab/items?product=%22combo%22");
  fireEvent.click(await screen.findByText("烈焰潮汐"));
  const lineage = within(await (await drawer()).findByRole("region", { name: "来源链" }));
  fireEvent.click(await lineage.findByText("fire-21-1（卡）"));
  expect(await (await drawer()).findByRole("button", { name: "← 返回：烈焰潮汐" })).toBeDefined();
  const length = router.history.length;

  press("j");
  await waitFor(() => expect(router.state.location.search).toEqual({ product: "combo", open: `item:${itemId(2)}` }));
  expect(router.history.length).toBe(length);
  expect((await drawer()).queryByRole("button", { name: /← 返回/ })).toBeNull();
  // Closing still goes back to before the drawer opened.
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  await waitFor(() => expect(router.state.location.search).toEqual({ product: "combo" }));
});

test("keys of an IME composition and keys typed into the search box do not move the highlight", async () => {
  renderApp("/games/card-lab/items");
  await screen.findByText("fire-21-1");
  press("j", { isComposing: true });
  press("j", { keyCode: 229 });
  press("Process", { code: "KeyJ", keyCode: 229 });
  expect(highlighted()).toBeUndefined();
  const box = screen.getByRole("searchbox", { name: "搜索" });
  box.focus();
  press("j");
  press("ArrowDown");
  expect(highlighted()).toBeUndefined();
  box.blur();
  press("j");
  expect(highlighted()).toBe(itemId(1));
});

const ITEM_VIEWS = "erp4:saved-views:card-lab:items";

test("常用视图 saves the filters, sort and view in this browser, applies and deletes them", async () => {
  const router = renderApp(
    `/games/card-lab/items?grade=${encodeURIComponent('["challenge"]')}&sort=%22title%22&view=%22card%22&page=2`,
  );
  fireEvent.click(await screen.findByRole("button", { name: /常用视图/ }));
  expect(await screen.findByText("还没有常用视图")).toBeDefined();
  fireEvent.change(screen.getByRole("textbox", { name: "视图名称" }), { target: { value: " 挑战卡 " } });
  fireEvent.click(screen.getByRole("button", { name: "保存视图" }));
  const saved = [{ name: "挑战卡", search: { product: "card", grade: ["challenge"], sort: "title", view: "card" } }];
  expect(JSON.parse(localStorage.getItem(ITEM_VIEWS) ?? "null")).toEqual(saved);

  router.navigate({ to: ".", search: {} as never });
  await waitFor(() => expect(router.state.location.search).toEqual({}));
  const list = within(await screen.findByRole("list", { name: "常用视图列表" }));
  fireEvent.click(list.getByRole("button", { name: "挑战卡" }));
  await waitFor(() => expect(router.state.location.search).toEqual(saved[0]?.search));

  fireEvent.click(await screen.findByRole("button", { name: /常用视图/ }));
  fireEvent.click(await screen.findByRole("button", { name: "删除「挑战卡」" }));
  expect(localStorage.getItem(ITEM_VIEWS)).toBeNull();
  expect(await screen.findByText("还没有常用视图")).toBeDefined();
});

test("stored views that no longer parse are dropped with a notice", async () => {
  localStorage.setItem(ITEM_VIEWS, JSON.stringify([{ name: "旧", search: { grade: "challenge" } }]));
  renderApp("/games/card-lab/items");
  expect(await screen.findByText("本机保存的常用视图已损坏，已丢弃")).toBeDefined();
  expect(localStorage.getItem(ITEM_VIEWS)).toBeNull();
});

test("a card offers 试玩 by the row's actions.play; playing opens the dialog, not the item", async () => {
  const shares: unknown[] = [];
  server.use(
    http.get("/api/games/card-lab/players", () => HttpResponse.json(PLAYERS)),
    http.post(/\/api\/games\/card-lab\/items:search$/, () =>
      HttpResponse.json({
        ...page(
          CARD_ROWS.map((row, n) =>
            n === 0
              ? { ...row, actions: { ...row.actions, play: { allowed: true } } }
              : n === 1
                ? {
                    ...row,
                    actions: {
                      ...row.actions,
                      play: { allowed: false, reason_code: "ITEM_DELETED", reason: "件已删除" },
                    },
                  }
                : row,
          ),
        ),
        page_size: 50,
      }),
    ),
    http.post("/api/games/card-lab/play-shares", async ({ request }) => {
      shares.push(await request.json());
      return HttpResponse.json(playShare("PLAY", 1, false), { status: 201 });
    }),
  );
  const router = renderApp('/games/card-lab/items?view="card"');
  const cards = await screen.findByRole("region", { name: "卡片视图" });
  const buttons = await within(cards).findAllByRole("button", { name: /试玩/ });
  // 第三张卡的产品没有试玩器：不显示按钮；第二张因其他原因不能试玩：按钮置灰，悬停看原因。
  expect(buttons).toHaveLength(2);
  expect(buttons[1]?.hasAttribute("disabled")).toBe(true);
  fireEvent.mouseEnter(buttons[1]?.parentElement as HTMLElement);
  expect(await screen.findByText("件已删除")).toBeDefined();
  await waitFor(() => {
    expect(buttons[0]?.hasAttribute("disabled")).toBe(false);
    expect(buttons[0]?.className).not.toContain("loading");
  });
  fireEvent.click(buttons[0] as HTMLElement);
  expect((await screen.findByText("试玩：fire-21-1")).closest("[role=dialog]")).not.toBeNull();
  expect(shares).toEqual([{ item_id: itemId(1), player_id: "card_play", purpose: "PLAY", ttl_hours: 2 }]);
  expect(router.state.location.search).toEqual({ view: "card" });
});

const STEPPED_REPORT = {
  blocks: [
    { kind: "LIST", title: "结论", entries: ["命中常规档"] },
    {
      kind: "SECTION",
      title: "① 准入",
      summary: "合并到 13 色",
      collapsed: true,
      blocks: [{ kind: "LIST", entries: ["准入做法"] }],
    },
    {
      kind: "SECTION",
      title: "② 加难",
      summary: "评估 113 次",
      collapsed: true,
      blocks: [{ kind: "LIST", entries: ["加难做法"] }],
    },
  ],
};

const steppedReport = () =>
  server.use(
    http.get(`/api/games/card-lab/jobs/${COMBO_ITEM.producer_job_id}`, () =>
      HttpResponse.json(job(1, { id: COMBO_ITEM.producer_job_id })),
    ),
    http.get("/api/games/card-lab/items/:id/report", () =>
      HttpResponse.json(STEPPED_REPORT, { headers: { "Content-Type": "application/vnd.erp4.report+json" } }),
    ),
  );

test("a step of the item's report opens in place without leaving the item; 整页 opens the report page", async () => {
  steppedReport();
  const router = renderApp(`/games/card-lab/items?open=%22item%3A${itemId(10)}%22`);
  const detail = await drawer();
  const report = within(await detail.findByRole("region", { name: "报告" }));
  expect(await report.findByText("命中常规档")).toBeDefined();
  expect(report.getByText("评估 113 次")).toBeDefined();
  expect(report.queryByText("加难做法")).toBeNull();
  fireEvent.click(report.getByText("② 加难"));
  expect(await report.findByText("加难做法")).toBeDefined();
  expect(report.queryByText("准入做法")).toBeNull();
  expect(router.state.location.search).toEqual({ open: `item:${itemId(10)}` });
  fireEvent.click(report.getByRole("button", { name: "全部展开" }));
  expect(await report.findByText("准入做法")).toBeDefined();
  fireEvent.click(report.getByRole("button", { name: "全部收起" }));
  await waitFor(() => expect(report.getByRole("button", { name: "全部展开" })).toBeDefined());
  fireEvent.click(report.getByRole("button", { name: /整页/ }));
  await waitFor(() => expect(router.state.location.pathname).toBe(`/games/card-lab/items/${itemId(10)}/report`));
  expect(await screen.findByText("加难做法")).toBeDefined();
});

test("a report page link past its last step says so", async () => {
  steppedReport();
  renderApp(`/games/card-lab/items/${itemId(10)}/report?step=9`);
  expect(await screen.findByText("报告没有第 9 步（共 2 步）")).toBeDefined();
});

test("switching products hides the previous product while the new query loads", async () => {
  server.use(
    http.post(SEARCH, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      if (body.product_id === "combo") await delay(250);
      return HttpResponse.json({ ...page(body.product_id === "card" ? CARD_ROWS : []), page_size: 50 });
    }),
  );
  const router = renderApp("/games/card-lab/items");
  await screen.findByText("fire-21-1");
  fireEvent.click(within(screen.getByRole("navigation", { name: "产品目录" })).getByRole("button", { name: "组合" }));
  await waitFor(() => expect(router.state.location.search.product).toBe("combo"));
  await waitFor(() => expect(screen.queryByText("fire-21-1")).toBeNull());
  expect(await screen.findByText(/还没有组合/)).toBeDefined();
});

test("a stale grade never silently opens a broader result set", async () => {
  renderApp("/games/card-lab/items?product=%22combo%22&grade=%5B%22retired%22%5D");
  const clear = await screen.findByRole("button", { name: "清除失效档位条件" });
  expect(searches).toHaveLength(0);
  fireEvent.click(clear);
  await waitFor(() => expect(lastSearch()).toMatchObject({ product_id: "combo" }));
});

test("a declared PNG handoff adds a separate source copy without changing the download link", async () => {
  server.use(
    http.post(SEARCH, () => HttpResponse.json({ ...page([{ ...CARD_ROWS[0], ...COMBO_ITEM }]), page_size: 50 })),
    http.get("/api/games/card-lab/job-types", () =>
      HttpResponse.json(
        page([
          {
            type: "g.import",
            visibility: "PUBLIC",
            params_schema: { "x-png-source-product": "combo" },
          },
        ]),
      ),
    ),
    http.get("/api/games/card-lab/items/:id", () =>
      HttpResponse.json({ ...COMBO_ITEM, content: { ...COMBO_ITEM.content, media_type: "image/png" } }),
    ),
  );
  renderApp("/games/card-lab/items?product=%22combo%22");
  fireEvent.click(await screen.findByText("烈焰潮汐"));
  const detail = await drawer();
  expect(await detail.findByRole("button", { name: /下载带来源 PNG/ })).toBeDefined();
  expect(detail.getByRole("link", { name: /下载原件/ }).getAttribute("href")).toBe(
    `/api/games/card-lab/items/${itemId(10)}/content`,
  );
});
