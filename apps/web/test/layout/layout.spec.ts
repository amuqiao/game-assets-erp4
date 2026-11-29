import { expect, type Page, test } from "@playwright/test";
import { ALBUM_ID, albumCells, albumHead, albumRow, cellId, MIXED_FILL } from "../album-fixtures.ts";
import { GAMES, MANY_JOB_TYPES, PRODUCTS, page as pageOf, SYSTEM_STATUS } from "../fixtures.ts";
import {
  CARD_LAB_PRODUCTS,
  CARD_LADDER,
  CARD_ROWS,
  COUNTS_BY_GRADE,
  COUNTS_BY_PRODUCT,
  MANY_CARD_ROWS,
} from "../item-fixtures.ts";
import { CARD_LAB_JOB_TYPES, MANY_JOBS, PRESETS } from "../job-fixtures.ts";

const ALBUM = albumHead(60);
const ALBUM_PATH = `/api/games/card-lab/albums/${ALBUM_ID}`;
const EDITOR = `/games/card-lab/albums/${ALBUM_ID}?cell=%22${cellId(1, 0)}%22`;

const FIXTURES: Readonly<Record<string, unknown>> = {
  "/api/games/card-lab/albums": pageOf([albumRow()]),
  [`${ALBUM_PATH}/cells`]: albumCells(ALBUM, MIXED_FILL),
  [`${ALBUM_PATH}/candidates:search`]: { ...pageOf(CARD_ROWS), page_size: 5 },
  "/api/games": GAMES,
  "/api/games/example/products": PRODUCTS,
  "/api/games/example/job-types": MANY_JOB_TYPES,
  "/api/system-status": SYSTEM_STATUS,
  "/api/games/card-lab/products": CARD_LAB_PRODUCTS,
  "/api/games/card-lab/grade-ladders/card": CARD_LADDER,
  "/api/games/card-lab/items:search": MANY_CARD_ROWS,
  "/api/games/card-lab/job-types": CARD_LAB_JOB_TYPES,
  "/api/games/card-lab/presets": PRESETS,
  "/api/games/card-lab/jobs": MANY_JOBS,
};

/** `items:count` answers by its grouping. */
const countsOf = (body: string | null) =>
  (JSON.parse(body ?? "{}") as { group_by?: string }).group_by === "PRODUCT" ? COUNTS_BY_PRODUCT : COUNTS_BY_GRADE;

test.beforeEach(async ({ page }) => {
  // Only the api: the dev server's own modules live under /src/api/ too.
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === ALBUM_PATH) return route.fulfill({ json: ALBUM, headers: { ETag: '"rev-1"' } });
      const body = path.endsWith("/items:count") ? countsOf(route.request().postData()) : FIXTURES[path];
      return body === undefined ? route.fulfill({ status: 404 }) : route.fulfill({ json: body });
    },
  );
});

const body = (page: Page) => page.locator("[data-page-body]");
const top = async (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((element) => element.getBoundingClientRect().top);

const LONG_LISTS = [
  { path: "/games/example/integration", last: "步骤 49" },
  { path: "/games/card-lab/items", last: "fire-149-0" },
  { path: "/games/card-lab/jobs", last: "组合两张卡" },
];

for (const { path, last } of LONG_LISTS)
  test(`the page header stays fixed and the table header sticks to the body's top while the body scrolls on ${path}`, async ({
    page,
  }) => {
    await page.goto(path);
    await expect(page.getByText(last, { exact: true })).toBeAttached();
    const bodyTop = await body(page).evaluate((element) => element.getBoundingClientRect().top);
    const titleBefore = await top(page, "h4");
    const headBefore = await top(page, "thead th");
    expect(headBefore).toBeGreaterThan(bodyTop);

    await body(page).evaluate((element) => element.scrollTo(0, 1200));
    await expect.poll(() => body(page).evaluate((element) => element.scrollTop)).toBeGreaterThan(1000);
    expect(await top(page, "h4")).toBe(titleBefore);
    expect(Math.abs((await top(page, "thead th")) - bodyTop)).toBeLessThanOrEqual(1);
    // The window itself never scrolls.
    expect(await page.evaluate(() => document.scrollingElement?.scrollTop)).toBe(0);
  });

for (const path of [
  "/games/example/integration",
  "/games/example/system-status",
  "/games/card-lab/items",
  '/games/card-lab/items?view="card"',
  "/games/card-lab/jobs",
  '/games/card-lab/jobs?view="card"',
  "/games/card-lab/products",
  '/games/card-lab/products?view="card"',
  "/games/card-lab/production/new?type=%22card.draw%22",
  "/games/card-lab",
  "/games/card-lab/albums",
  EDITOR,
]) {
  test(`no horizontal scroll at 1280px on ${path}`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 4 })).toBeVisible();
    await page.waitForLoadState("networkidle");
    const overflow = await page.evaluate(() => {
      const root = document.scrollingElement as HTMLElement;
      const scroller = document.querySelector<HTMLElement>("[data-page-body]");
      return {
        window: root.scrollWidth - root.clientWidth,
        body: scroller ? scroller.scrollWidth - scroller.clientWidth : 0,
      };
    });
    expect(overflow).toEqual({ window: 0, body: 0 });
  });
}

test("dragging a column's edge resizes it and the width survives a reload", async ({ page }) => {
  await page.goto("/games/example/integration");
  const header = page.getByRole("columnheader", { name: "名称" });
  await expect(page.getByText("步骤 0", { exact: true })).toBeVisible();
  const before = await header.evaluate((element) => element.getBoundingClientRect().width);
  const handle = page.getByRole("button", { name: "调整「名称」列宽" });
  const box = await handle.boundingBox();
  if (box === null) throw new Error("resize handle is not visible");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  const after = await header.evaluate((element) => element.getBoundingClientRect().width);
  expect(after).toBeGreaterThan(before + 100);
  expect(after).toBeLessThan(before + 140);

  await page.reload();
  await expect(page.getByText("步骤 0", { exact: true })).toBeVisible();
  const reloaded = await header.evaluate((element) => element.getBoundingClientRect().width);
  expect(Math.abs(reloaded - after)).toBeLessThanOrEqual(1);
});

test("the album editor keeps its header fixed; map, rows and panel live in the one scroll area; a map click scrolls its row to the top", async ({
  page,
}) => {
  await page.goto(EDITOR);
  const map = page.getByRole("navigation", { name: "册位地图" });
  const rows = page.getByRole("list", { name: "册位" });
  await expect(rows.getByRole("listitem", { name: "#1 第 1 关" })).toBeVisible();
  // Map, rows and the selected cell's panel are inside the page body.
  for (const part of [map, rows, page.getByRole("region", { name: "选中的格" })])
    expect(await part.evaluate((element) => element.closest("[data-page-body]") !== null)).toBe(true);
  // The rows are not a scroll box of their own: the list is as tall as all its rows.
  expect(await rows.evaluate((element) => getComputedStyle(element).overflowY)).toBe("visible");
  const bodyTop = await body(page).evaluate((element) => element.getBoundingClientRect().top);
  const titleBefore = await top(page, "h4");

  await map.getByRole("button", { name: /^#40 / }).click();
  const row = rows.getByRole("listitem", { name: "#40 第 40 关" });
  await expect(row).toBeVisible();
  await expect
    .poll(async () => Math.abs((await row.evaluate((element) => element.getBoundingClientRect().top)) - bodyTop))
    .toBeLessThanOrEqual(1);
  expect(await body(page).evaluate((element) => element.scrollTop)).toBeGreaterThan(1000);
  // The header stays, the map and the panel stick at the body's top, the window never scrolls.
  expect(await top(page, "h4")).toBe(titleBefore);
  await expect(map).toBeInViewport();
  await expect(page.getByRole("region", { name: "选中的格" })).toBeInViewport();
  expect(await page.evaluate(() => document.scrollingElement?.scrollTop)).toBe(0);
  // Rows far from the view are not rendered.
  await expect(rows.getByRole("listitem", { name: "#1 第 1 关" })).toHaveCount(0);
});
