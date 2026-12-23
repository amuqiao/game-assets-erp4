import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { page } from "./fixtures.ts";
import {
  CARD,
  CARD_ITEM,
  CARD_LAB_PRODUCTS,
  CARD_LADDER,
  CARD_LINEAGE,
  CARD_ROWS,
  COUNTS_BY_GRADE,
  COUNTS_BY_PRODUCT,
  cardRow,
  EMPTY_LADDER,
  itemId,
} from "./item-fixtures.ts";
import { server } from "./msw.ts";
import { renderApp } from "./render.tsx";

const SEARCH = /\/api\/games\/card-lab\/items:search$/;
const COUNT = /\/api\/games\/card-lab\/items:count$/;
/** A card whose name a spreadsheet would run as a formula. */
const FORMULA = cardRow(4, '=HYPERLINK("http://evil")', { element: "earth", rarity: "legendary", cost: 9, power: 20 });
const ROWS = [...CARD_ROWS, FORMULA];
const byId: string[][] = [];

beforeEach(() => {
  byId.length = 0;
  server.use(
    http.post(SEARCH, async ({ request }) => {
      const body = (await request.json()) as { id?: string[] };
      if (body.id) byId.push(body.id);
      const rows = body.id ? ROWS.filter((row) => body.id?.includes(row.id)) : ROWS;
      return HttpResponse.json({ ...page(rows), page_size: 50 });
    }),
    http.post(COUNT, async ({ request }) =>
      HttpResponse.json(
        ((await request.json()) as { group_by: string }).group_by === "PRODUCT" ? COUNTS_BY_PRODUCT : COUNTS_BY_GRADE,
      ),
    ),
    http.get("/api/games/card-lab/grade-ladders/:productId", ({ params }) =>
      HttpResponse.json(params.productId === "card" ? CARD_LADDER : EMPTY_LADDER(String(params.productId))),
    ),
    http.get("/api/games/card-lab/items/:id", () => HttpResponse.json(CARD_ITEM)),
    http.get("/api/games/card-lab/items/:id/lineage", () => HttpResponse.json(CARD_LINEAGE)),
    http.get(
      "/api/games/card-lab/items/:id/content",
      () => new HttpResponse("x", { headers: { "Content-Type": "text/plain" } }),
    ),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

const rowCheckbox = (title: string) => {
  const row = screen.getByText(title).closest("tr");
  if (row === null) throw new Error(`no row ${title}`);
  return within(row).getByRole("checkbox");
};

test("the batch bar appears with a selection and compares 2–4 items side by side from one request", async () => {
  renderApp("/games/card-lab/items");
  await screen.findByText("fire-21-1");
  expect(screen.queryByRole("region", { name: "批量操作" })).toBeNull();
  fireEvent.click(rowCheckbox("fire-21-1"));
  const bar = within(await screen.findByRole("region", { name: "批量操作" }));
  expect(bar.getByText("已选 1 项")).toBeDefined();
  expect((bar.getByRole("button", { name: /对比/ }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(rowCheckbox("water-31-2"));
  fireEvent.click(bar.getByRole("button", { name: /对比/ }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(await dialog.findByText("对比 2 件卡")).toBeDefined();
  expect(await dialog.findByText("史诗")).toBeDefined();
  expect(dialog.getByText("稀有")).toBeDefined();
  expect(byId).toEqual([[itemId(1), itemId(2)].sort()]);
  fireEvent.click(bar.getByRole("button", { name: "清除" }));
  await waitFor(() => expect(screen.queryByRole("region", { name: "批量操作" })).toBeNull());
});

test("导出 CSV writes the selected items' attribute sheet in the browser, formulas kept as text", async () => {
  let blob: Blob | undefined;
  vi.spyOn(URL, "createObjectURL").mockImplementation((value) => {
    blob = value as Blob;
    return "blob:test";
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  renderApp("/games/card-lab/items");
  await screen.findByText("fire-21-1");
  fireEvent.click(rowCheckbox("fire-21-1"));
  fireEvent.click(rowCheckbox(FORMULA.title));
  fireEvent.click(await screen.findByRole("button", { name: /导出 CSV/ }));
  await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
  const text = await (blob as Blob).text();
  const lines = text.replace("﻿", "").trimEnd().split("\r\n");
  expect(lines[0]).toBe("名称,id,档位,元素,稀有度,费用,攻击,创建时间");
  expect(lines[1]).toBe(`fire-21-1,${itemId(1)},挑战,火,史诗,3,17,2026-11-29T02:43:55.832Z`);
  expect(lines[2]?.startsWith(`"'=HYPERLINK(""http://evil"")"`)).toBe(true);
  expect(byId).toHaveLength(1);
});

test("a product without a grade ladder shows no 档位 in 对比 or the CSV sheet", async () => {
  server.use(
    http.get("/api/games/card-lab/grade-ladders/:productId", ({ params }) =>
      HttpResponse.json(EMPTY_LADDER(String(params.productId))),
    ),
  );
  let blob: Blob | undefined;
  vi.spyOn(URL, "createObjectURL").mockImplementation((value) => {
    blob = value as Blob;
    return "blob:test";
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  renderApp("/games/card-lab/items");
  await screen.findByText("fire-21-1");
  fireEvent.click(rowCheckbox("fire-21-1"));
  fireEvent.click(rowCheckbox("water-31-2"));
  const bar = within(await screen.findByRole("region", { name: "批量操作" }));
  fireEvent.click(bar.getByRole("button", { name: /对比/ }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(await dialog.findByText("史诗")).toBeDefined();
  expect(dialog.queryByText("档位")).toBeNull();
  fireEvent.click(bar.getByRole("button", { name: /导出 CSV/ }));
  await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
  const header = (await (blob as Blob).text()).replace("\ufeff", "").split("\r\n")[0];
  expect(header).toBe("名称,id,元素,稀有度,费用,攻击,创建时间");
});

/** The attribute columns the table shows, left to right. */
const orderedHeaders = () =>
  screen
    .getAllByRole("columnheader")
    .map((h) => CARD.attributes.find((a) => a.title === h.textContent)?.name)
    .filter((name) => name !== undefined && name !== CARD.title_attribute);

test("without summary attributes every attribute column shows; 「列」 hides one and remembers it", async () => {
  renderApp("/games/card-lab/items");
  await screen.findByText("fire-21-1");
  const all = CARD.attributes.filter((a) => a.name !== CARD.title_attribute).map((a) => a.name);
  expect(orderedHeaders()).toEqual(all);
  fireEvent.click(screen.getByRole("button", { name: "列" }));
  fireEvent.click(await screen.findByRole("checkbox", { name: "攻击" }));
  await waitFor(() => expect(screen.queryByRole("columnheader", { name: /攻击/ })).toBeNull());
  expect(JSON.parse(localStorage.getItem("erp4:shown-columns:card-lab:items:card") ?? "null")).toEqual(
    all.filter((name) => name !== "power"),
  );
});

describe("a product declaring summary attributes", () => {
  const SUMMARY = ["power", "element"];
  beforeEach(() => {
    server.use(
      http.get("/api/games/card-lab/products", () =>
        HttpResponse.json(page([{ ...CARD, summary_attributes: SUMMARY }, ...CARD_LAB_PRODUCTS.items.slice(1)])),
      ),
    );
  });

  test("shows the title and the summary attributes by default, in declared order", async () => {
    renderApp("/games/card-lab/items");
    await screen.findByText("fire-21-1");
    expect(screen.getByRole("columnheader", { name: /名称/ })).toBeDefined();
    expect(orderedHeaders()).toEqual(SUMMARY);
  });

  test("「列」 shows any other attribute, keeps the choice, and 「恢复默认」 goes back to the summary", async () => {
    renderApp("/games/card-lab/items");
    await screen.findByText("fire-21-1");
    const hidden = CARD.attributes.find((a) => a.name !== CARD.title_attribute && !SUMMARY.includes(a.name));
    if (hidden === undefined) throw new Error("the fixture has an attribute outside the summary");
    expect(screen.queryByRole("columnheader", { name: new RegExp(hidden.title) })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "列" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: hidden.title }));
    expect(await screen.findByRole("columnheader", { name: new RegExp(hidden.title) })).toBeDefined();
    expect(orderedHeaders()).toEqual([...SUMMARY, hidden.name]);
    expect(JSON.parse(localStorage.getItem("erp4:shown-columns:card-lab:items:card") ?? "null")).toEqual([
      ...SUMMARY,
      hidden.name,
    ]);
    fireEvent.click(screen.getByRole("button", { name: "恢复默认" }));
    await waitFor(() => expect(orderedHeaders()).toEqual(SUMMARY));
    expect(localStorage.getItem("erp4:shown-columns:card-lab:items:card")).toBeNull();
  });
});

test("an item's producing Job opens in the same drawer", async () => {
  server.use(http.get("/api/games/card-lab/jobs/:id", () => new HttpResponse(null, { status: 404 })));
  const router = renderApp(`/games/card-lab/items?open="item:${itemId(1)}"`);
  const drawer = within(await screen.findByRole("dialog"));
  fireEvent.click(await drawer.findByText("dbfc4d"));
  await waitFor(() =>
    expect(router.state.location.search).toEqual({ open: "job:01a22530-09d3-7366-9946-e82b11dbfc4d" }),
  );
});

test("obsolete saved columns are visible as a notice and reset to the product defaults", async () => {
  localStorage.setItem("erp4:shown-columns:card-lab:items:card", JSON.stringify(["power", "removed_metric"]));
  renderApp("/games/card-lab/items");
  await screen.findByText("fire-21-1");
  expect(orderedHeaders()).toEqual(["power"]);
  expect(screen.getByText("1 个已移除字段不再显示")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "恢复产品默认" }));
  expect(orderedHeaders()).toEqual(CARD.attributes.filter((a) => a.name !== CARD.title_attribute).map((a) => a.name));
  expect(localStorage.getItem("erp4:shown-columns:card-lab:items:card")).toBeNull();
});
