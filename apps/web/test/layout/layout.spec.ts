import { expect, type Page, test } from "@playwright/test";
import {
  ALBUM_ID,
  ALLOCATORS,
  albumCells,
  albumHead,
  albumRow,
  cellId,
  EXPORTERS,
  MIXED_FILL,
} from "../album-fixtures.ts";
import { FOREVER, MANY_AUDIT_RECORDS } from "../audit-fixtures.ts";
import { GAMES, jobType, MANY_JOB_TYPES, PRODUCTS, page as pageOf, SYSTEM_STATUS } from "../fixtures.ts";
import { imageSettings } from "../image-fixtures.ts";
import {
  CARD_LAB_PRODUCTS,
  CARD_LADDER,
  CARD_LINEAGE,
  CARD_ROWS,
  COUNTS_BY_GRADE,
  COUNTS_BY_PRODUCT,
  itemId,
  MANY_CARD_ROWS,
} from "../item-fixtures.ts";
import { CARD_LAB_JOB_TYPES, DRAW, job, jobId, MANY_JOBS, PRESETS } from "../job-fixtures.ts";
import { PLAYABLE_ITEM, PLAYER_ORIGIN, PLAYERS, playShare } from "../play-fixtures.ts";
import { DAILY, DAILY_RUNS, SCHEDULES, TRASH } from "../schedule-fixtures.ts";

const ALBUM = albumHead(60);
const ALBUM_PATH = `/api/games/card-lab/albums/${ALBUM_ID}`;
const EDITOR = `/games/card-lab/albums/${ALBUM_ID}?cell=%22${cellId(1, 0)}%22`;
const PLAN_JOB = jobId(70);
const EXPORT_JOB = jobId(71);
/** The editor previewing a plan that touches every cell of the first 30 slots, with a refused export beside it. */
const EDITOR_WITH_PLAN = `${EDITOR}&plan=%22${PLAN_JOB}%22&export=%22${EXPORT_JOB}%22`;
const PLAN_JOB_BODY = job(70, {
  type: "albums.allocate",
  target: { kind: "ALBUM", id: ALBUM_ID, action: "allocate" },
  result: {
    album_revision: 1,
    mode: "ALL",
    allocator: "card.curve",
    assignments: Array.from({ length: 90 }, (_, n) => {
      const slot = Math.floor(n / 3);
      const position = n % 3;
      const kind = n % 3;
      return {
        cell_id: cellId(slot, position),
        from_item_id: kind === 0 ? CARD_ROWS[0]?.id : null,
        item_id: kind === 2 ? null : (CARD_ROWS[1 + (n % 2)]?.id ?? null),
        empty_reason: kind === 2 ? { code: "CURVE_SHORT", message: "缺少入门档且费用不高于 3 的卡" } : null,
      };
    }),
  },
});
const EXPORT_JOB_BODY = job(71, {
  type: "albums.export",
  state: "FAILED",
  target: { kind: "ALBUM", id: ALBUM_ID, action: "export" },
  failure: {
    code: "ALBUM_EXPORT_REJECTED",
    title: "导出器拒绝了这本册",
    hint: null,
    retryable: false,
    problems: Array.from({ length: 30 }, (_, n) => ({
      cell_id: cellId(n, 0),
      code: "CARD_TOO_WEAK",
      message: `第 ${n + 1} 关的第一张卡攻击太低，低于这一关曲线要求的下限`,
    })),
  },
});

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
  "/api/games/card-lab/allocators": ALLOCATORS,
  "/api/games/card-lab/exporters": EXPORTERS,
  [`/api/games/card-lab/jobs/${PLAN_JOB}`]: PLAN_JOB_BODY,
  [`/api/games/card-lab/jobs/${EXPORT_JOB}`]: EXPORT_JOB_BODY,
  "/api/games/card-lab/players": PLAYERS,
  [`/api/games/card-lab/items/${itemId(1)}`]: PLAYABLE_ITEM,
  [`/api/games/card-lab/items/${itemId(1)}/lineage`]: CARD_LINEAGE,
  [`/api/games/card-lab/items/${itemId(1)}/content`]: "fire-21-1 power=17",
  "/api/games/card-lab/album-placements": pageOf([]),
  "/api/games/card-lab/schedules": SCHEDULES,
  [`/api/games/card-lab/schedules/${DAILY.id}`]: DAILY,
  [`/api/games/card-lab/schedules/${DAILY.id}/runs`]: DAILY_RUNS,
  "/api/games/card-lab/audit-records": MANY_AUDIT_RECORDS,
  "/api/games/card-lab/audit-settings": FOREVER,
  "/api/games/card-lab/trash-entries": TRASH,
  "/api/games/card-lab/config-issues": pageOf([
    {
      code: "GRADE_LADDER_INVALID",
      title: "运行时档位阶梯失效",
      detail:
        "产品「卡」的件待判定：属性 power 已不存在，这条说明故意写得很长，用来检查配置问题表格会不会把页面撑出横向滚动条",
      object: { kind: "GRADE_LADDER", id: "card", name: "卡" },
    },
  ]),
};

/** P2's page: a long-titled item's shares in every state, the last one revoked. */
const SHARE_LIST = pageOf(
  (["ACTIVE", "EXPIRED", "REVOKED"] as const).map((state, n) => {
    const { token: _t, play_url: _p, lan_url: _l, ...share } = playShare("PLAY", n + 1, false);
    return {
      ...share,
      state,
      item: { ...share.item, title: "一张名字相当长的卡牌用来检查件这一列会不会把表格撑出横向滚动条" },
      revoked_at: state === "REVOKED" ? "2026-11-29T06:30:00.000Z" : null,
    };
  }),
);

/** P1 answers by the share's purpose. */
const shareOf = (body: string | null) =>
  playShare((JSON.parse(body ?? "{}") as { purpose?: string }).purpose === "PLAY" ? "PLAY" : "PREVIEW", 1, true);

/** `items:count` answers by its grouping. */
/** 可编辑的卡牌阶梯（运行时设置过，可保存、可回到默认）。 */
const EDITABLE_LADDER = {
  ...CARD_LADDER,
  source: "RUNTIME",
  actions: { save: { allowed: true }, reset: { allowed: true } },
};

const countsOf = (body: string | null) =>
  (JSON.parse(body ?? "{}") as { group_by?: string }).group_by === "PRODUCT" ? COUNTS_BY_PRODUCT : COUNTS_BY_GRADE;

test.beforeEach(async ({ page }) => {
  // Only the api: the dev server's own modules live under /src/api/ too.
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === ALBUM_PATH) return route.fulfill({ json: ALBUM, headers: { ETag: '"rev-1"' } });
      if (path === "/api/games/card-lab/grade-ladders/card")
        return route.fulfill({ json: EDITABLE_LADDER, headers: { ETag: '"v1"' } });
      if (path === "/api/games/card-lab/image-settings")
        return route.fulfill({ json: imageSettings(2, "FAKE", "flare"), headers: { ETag: '"rev-2"' } });
      if (path === "/api/games/card-lab/text-settings")
        return route.fulfill({
          json: {
            ...imageSettings(1, "FAKE", "fake-schema"),
            providers: [
              {
                id: "FAKE",
                title: "假供应商（免费）",
                configured: true,
                models: [{ id: "fake-schema", title: "按 schema" }],
              },
            ],
          },
          headers: { ETag: '"t-1"' },
        });
      if (path === "/api/games/card-lab/play-shares" && route.request().method() === "GET")
        return route.fulfill({ json: SHARE_LIST });
      // S3 with validate_only: 新建生产's execution mode checks a schedule before creating it.
      if (path === "/api/games/card-lab/schedules" && route.request().method() === "POST")
        return route.fulfill({ json: { ok: true } });
      const posted = route.request().postData();
      const body = path.endsWith("/items:count")
        ? countsOf(posted)
        : path.endsWith("/play-shares")
          ? shareOf(posted)
          : FIXTURES[path];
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
  { path: "/games/card-lab/audit-records", last: "对象 49" },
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
  "/games/card-lab/production/new?type=%22card_lab.card_draw%22",
  "/games/card-lab",
  "/games/card-lab/albums",
  '/games/card-lab/albums?view="card"',
  EDITOR,
  EDITOR_WITH_PLAN,
  "/games/card-lab/play-shares",
  "/games/card-lab/operators",
  "/games/card-lab/schedules",
  `/games/card-lab/schedules?open=%22schedule%3A${DAILY.id}%22`,
  "/games/card-lab/trash",
  "/games/card-lab/audit-records",
  "/games/card-lab/system-status",
  '/games/card-lab/integration?tab="config-issues"',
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

test("with a plan previewed and an export's problems listed, the editor keeps its three columns and its one scroll area", async ({
  page,
}) => {
  await page.goto(EDITOR_WITH_PLAN);
  const rows = page.getByRole("list", { name: "册位" });
  const plan = page.getByRole("region", { name: "分配方案" });
  const exported = page.getByRole("region", { name: "导出" });
  await expect(plan.getByText("替换 30 · 新填 30 · 留空 30")).toBeVisible();
  await expect(exported.getByText("导出器拒绝了这本册")).toBeVisible();
  // Ghosts lie inside their tiles.
  const tile = rows.getByRole("button", { name: /^第 3 格：.*；方案：留空/ }).first();
  const ghost = tile.locator("[data-ghost]");
  await expect(ghost).toBeVisible();
  const [tileBox, ghostBox] = [await tile.boundingBox(), await ghost.boundingBox()];
  if (tileBox === null || ghostBox === null) throw new Error("tile or ghost not laid out");
  expect(ghostBox.x).toBeGreaterThanOrEqual(tileBox.x);
  expect(ghostBox.x + ghostBox.width).toBeLessThanOrEqual(tileBox.x + tileBox.width + 0.5);
  expect(ghostBox.height).toBeLessThanOrEqual(tileBox.height + 0.5);
  // Rows end before the right-hand panel begins; the panel stays within the window.
  const rowsBox = await rows.boundingBox();
  const planBox = await plan.boundingBox();
  if (rowsBox === null || planBox === null) throw new Error("rows or panel not laid out");
  expect(rowsBox.x + rowsBox.width).toBeLessThanOrEqual(planBox.x);
  expect(planBox.x + planBox.width).toBeLessThanOrEqual(1280);
  // The rows still virtualize against the page body: a jump lands the slot's row at the body's top.
  const bodyTop = await body(page).evaluate((element) => element.getBoundingClientRect().top);
  await page.getByRole("navigation", { name: "册位地图" }).getByRole("button", { name: /^#40 / }).click();
  const row = rows.getByRole("listitem", { name: "#40 第 40 关" });
  await expect
    .poll(async () => Math.abs((await row.evaluate((element) => element.getBoundingClientRect().top)) - bodyTop))
    .toBeLessThanOrEqual(1);
  await expect(plan).toBeInViewport();
  expect(await page.evaluate(() => document.scrollingElement?.scrollTop)).toBe(0);
});

// A stand-in player at the shares' `play_url`: it reports a 480 × 640 size and that it is ready and done.
const STUB_PLAYER = `<!doctype html><script>
for (const body of [{ type: "SIZE", width: 480, height: 640 }, { type: "READY" }, { type: "PREVIEW_DONE" }])
  parent.postMessage({ protocol: "erp4.play/1", ...body }, "*");
</script>`;

test("the item's play dialog sizes its frame from the player and nothing scrolls sideways", async ({ page }) => {
  await page.route(`${PLAYER_ORIGIN}/players/**`, (route) =>
    route.fulfill({ body: STUB_PLAYER, contentType: "text/html" }),
  );
  await page.goto(`/games/card-lab/items?open=%22item%3A${itemId(1)}%22`);
  const drawer = page.locator(".ant-drawer-section");
  // The preview in 原件 · 图 came through the protocol too.
  await expect(drawer.locator('iframe[title="预览：fire-21-1"]')).toHaveCSS("height", "640px");
  await drawer.getByRole("button", { name: /试玩/ }).click();
  const dialog = page.locator(".ant-modal");
  const frame = dialog.locator('iframe[title="试玩器：fire-21-1"]');
  await expect(frame).toHaveCSS("height", "640px");
  await expect(dialog.getByText("试玩器加载中")).toHaveCount(0);
  await expect(dialog.getByRole("img", { name: "局域网试玩二维码" })).toBeVisible();
  const overflow = await page.evaluate(() => {
    const sideways = (element: Element | null) => (element ? element.scrollWidth - element.clientWidth : 0);
    return {
      window: sideways(document.scrollingElement),
      drawer: sideways(document.querySelector(".ant-drawer-body")),
      modalWrap: sideways(document.querySelector(".ant-modal-wrap")),
      modalBody: sideways(document.querySelector(".ant-modal-body")),
    };
  });
  expect(overflow).toEqual({ window: 0, drawer: 0, modalWrap: 0, modalBody: 0 });
  // The frame fits inside the dialog.
  const [frameBox, dialogBox] = [await frame.boundingBox(), await dialog.boundingBox()];
  if (frameBox === null || dialogBox === null) throw new Error("frame or dialog not laid out");
  expect(frameBox.x + frameBox.width).toBeLessThanOrEqual(dialogBox.x + dialogBox.width);
});

test("in a 1024×700 window the play dialog shrinks the player to fit: nothing below the fold, nothing scrolls", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 700 });
  await page.route(`${PLAYER_ORIGIN}/players/**`, (route) =>
    route.fulfill({ body: STUB_PLAYER, contentType: "text/html" }),
  );
  await page.goto(`/games/card-lab/items?open=%22item%3A${itemId(1)}%22`);
  await page.locator(".ant-drawer-section").getByRole("button", { name: /试玩/ }).click();
  const dialog = page.locator(".ant-modal");
  const frame = dialog.locator('iframe[title="试玩器：fire-21-1"]');
  // The player reported 480×640: it keeps that size and is scaled as a whole.
  await expect(frame).toHaveCSS("height", "640px");
  await expect(dialog.getByText("试玩器加载中")).toHaveCount(0);
  await expect.poll(async () => (await frame.boundingBox())?.height ?? 0).toBeLessThan(640);
  const [frameBox, dialogBox] = [await frame.boundingBox(), await dialog.boundingBox()];
  if (frameBox === null || dialogBox === null) throw new Error("frame or dialog not laid out");
  // Width and height shrink alike.
  expect(Math.abs(frameBox.width / frameBox.height - 480 / 640)).toBeLessThan(0.01);
  expect(frameBox.y + frameBox.height).toBeLessThanOrEqual(700);
  expect(dialogBox.y + dialogBox.height).toBeLessThanOrEqual(700);
  const scrolls = await page.evaluate(() => {
    const down = (element: Element | null) => (element ? element.scrollHeight - element.clientHeight : 0);
    return {
      window: down(document.scrollingElement),
      modalWrap: down(document.querySelector(".ant-modal-wrap")),
      modalBody: down(document.querySelector(".ant-modal-body")),
    };
  });
  expect(scrolls).toEqual({ window: 0, modalWrap: 0, modalBody: 0 });
});

const noSideways = (page: Page) =>
  page.evaluate(() => {
    const sideways = (element: Element | null) => (element ? element.scrollWidth - element.clientWidth : 0);
    return { window: sideways(document.scrollingElement), body: sideways(document.querySelector("[data-page-body]")) };
  });

test("新建生产 with 条件 unfolded (frequency, time zone, condition, the next five times) fits without scrolling sideways", async ({
  page,
}) => {
  await page.goto("/games/card-lab/production/new?type=%22card_lab.card_draw%22");
  await page.getByRole("radiogroup", { name: "执行方式" }).getByText("条件").click();
  await page.getByLabel("频率").click();
  await page.getByTitle("每 N 小时").click();
  await expect(page.getByLabel("未来 5 次").getByRole("listitem")).toHaveCount(5);
  expect(await noSideways(page)).toEqual({ window: 0, body: 0 });
});

test("an unfolded record's before / after keeps long values on one line inside the table", async ({ page }) => {
  await page.goto("/games/card-lab/audit-records");
  await expect(page.getByText("对象 1", { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: /展开行|Expand row/ })
    .first()
    .click();
  const diff = page.getByRole("table", { name: "前后差异" });
  await expect(diff.getByText("rule › cron")).toBeVisible();
  expect(await noSideways(page)).toEqual({ window: 0, body: 0 });
  const [diffBox, bodyBox] = [await diff.boundingBox(), await body(page).boundingBox()];
  if (diffBox === null || bodyBox === null) throw new Error("diff or body not laid out");
  expect(diffBox.x + diffBox.width).toBeLessThanOrEqual(bodyBox.x + bodyBox.width);
});

test("the ladder editor in the product drawer fits the drawer: no sideways scroll, conditions inside their grade cards", async ({
  page,
}) => {
  await page.goto("/games/card-lab/products?open=%22product%3Acard%22");
  const section = page.getByRole("region", { name: "档位阶梯" });
  await section.getByRole("button", { name: "编辑" }).click();
  const first = section.locator('[aria-label="第 1 档"]');
  await expect(first.locator(".rule").first()).toBeVisible();
  const overflow = await page.evaluate(() => {
    const sideways = (element: Element | null) => (element ? element.scrollWidth - element.clientWidth : 0);
    return {
      window: sideways(document.scrollingElement),
      drawer: sideways(document.querySelector(".ant-drawer-body")),
    };
  });
  expect(overflow).toEqual({ window: 0, drawer: 0 });
  const [card, rule] = [await first.boundingBox(), await first.locator(".rule").first().boundingBox()];
  if (card === null || rule === null) throw new Error("grade card or condition not laid out");
  expect(rule.x + rule.width).toBeLessThanOrEqual(card.x + card.width);
});

test("a card's name starts at the same place whether or not its selection box shows", async ({ page }) => {
  await page.goto('/games/card-lab/items?view="card"');
  const card = page.getByRole("region", { name: "卡片视图" }).locator(".ant-card").first();
  const title = card.locator(".ant-typography strong, strong.ant-typography, .ant-typography").first();
  await expect(title).toBeVisible();
  const before = await title.boundingBox();
  await card.hover();
  await expect(card.locator(".erp4-card-check")).toHaveCSS("opacity", "1");
  const after = await title.boundingBox();
  const body = await card.locator(".ant-card-body").boundingBox();
  if (before === null || after === null || body === null) throw new Error("card not laid out");
  expect(after.x).toBe(before.x);
  // The name starts at the body's padding, not after an invisible box.
  expect(before.x - body.x).toBeLessThanOrEqual(16);
});

test("production choices stay above the fold with a full product catalogue", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.route("**/api/games/card-lab/products", (route) =>
    route.fulfill({
      json: pageOf([
        ...CARD_LAB_PRODUCTS.items,
        ...Array.from({ length: 14 }, (_, i) => ({
          ...CARD_LAB_PRODUCTS.items[0],
          id: `extra_${i}`,
          title: `产品 ${i}`,
        })),
      ]),
    }),
  );
  await page.goto("/games/card-lab/production/new");
  const action = page.getByRole("region", { name: "生产方式" }).getByRole("button", { name: "抽卡", exact: true });
  await expect(action).toBeInViewport({ ratio: 1 });
  await action.focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("group", { name: "参数" })).toBeVisible();
  const seed = page.getByLabel("种子", { exact: true });
  await seed.fill("123");
  const combo = page.getByRole("navigation", { name: "产品目录" }).getByRole("button", { name: "组合", exact: true });
  await combo.click();
  const dialog = page.getByRole("dialog", { name: "离开当前配置？" });
  await dialog.getByRole("button", { name: "继续配置" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(seed).toHaveValue("123");
  await combo.click();
  await dialog.getByRole("button", { name: "确认离开" }).click();
  await expect(page.getByRole("button", { name: "组合两张卡", exact: true })).toBeVisible();
  await expect(page.getByRole("group", { name: "参数" })).toHaveCount(0);
});

test("a long export name fits the album inspector without changing the download name", async ({ page }) => {
  const name = "a".repeat(160) + ".zip";
  await page.route("**/api/games/card-lab/jobs/" + EXPORT_JOB, (route) =>
    route.fulfill({
      json: job(71, {
        type: "albums.export",
        target: { kind: "ALBUM", id: ALBUM_ID, action: "export" },
        result: {
          format: "zip",
          album_revision: 1,
          files: [{ name, media_type: "application/zip", size_bytes: 2048, expires_at: "2999-01-01T00:00:00.000Z" }],
        },
      }),
    }),
  );
  await page.goto(EDITOR + "&export=" + encodeURIComponent(JSON.stringify(EXPORT_JOB)));
  const files = page.getByRole("list", { name: "导出的文件" });
  await expect(files.getByRole("link")).toHaveAttribute("download", name);
  expect(await files.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
});

test("the narrow product directory clears a hidden search and restores keyboard focus", async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 800 });
  await page.goto("/games/card-lab/production/new");
  const directory = page.getByRole("navigation", { name: "产品目录" });
  const expand = directory.getByRole("button", { name: "全部产品" });
  await expand.click();
  const input = directory.getByRole("searchbox", { name: "查找产品" });
  await input.fill("not-in-catalogue");
  await expect(directory.getByText("没有匹配产品")).toBeVisible();
  await input.press("Escape");
  await expect(expand).toBeFocused();
  await expect(directory.getByRole("button", { name: "组合", exact: true })).toBeVisible();
  await directory.getByRole("button", { name: "组合", exact: true }).press("Enter");
  await expect(page.getByRole("button", { name: "组合两张卡", exact: true })).toBeVisible();
});

const ORCHESTRATION_TYPES = [
  {
    ...DRAW,
    execution: "ORCHESTRATED" as const,
    description: "按登记工序制作卡片。",
    steps: [{ key: "prepare", title: "整理参数" }],
    child_types: ["card_lab.front", "card_lab.back"],
  },
  jobType("card_lab.front", "制作正面", { description: "使用角色制作正面。", paid: true }),
  jobType("card_lab.back", "制作背面", { description: "使用背景制作背面。" }),
];
async function openProductionGraph(page: Page, types = ORCHESTRATION_TYPES) {
  await page.route("**/api/games/card-lab/job-types*", (route) => route.fulfill({ json: pageOf(types) }));
  await page.goto("/games/card-lab/production/new?type=%22card_lab.card_draw%22");
  await page.getByRole("button", { name: "查看编排", exact: true }).click();
  const modal = page.getByRole("dialog", { name: "任务编排" });
  const graph = modal.getByRole("region", { name: "生产流程图" });
  await expect(graph).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(1);
  return graph;
}

for (const viewport of [
  { name: "wide", width: 1680 },
  { name: "narrow", width: 490 },
])
  test(`production orchestration maps registered steps and direct children on a ${viewport.name} screen`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: viewport.width, height: 1000 });
    const graph = await openProductionGraph(page);
    await expect(graph.locator(".react-flow__node")).toHaveCount(4);
    await expect(graph.locator(".react-flow__edge")).toHaveCount(3);
    for (const title of ["抽卡", "整理参数", "制作正面", "制作背面"])
      await expect(graph.getByRole("button", { name: title, exact: true })).toBeVisible();
    await expect(graph.getByText("可能付费")).toBeVisible();
    await graph.getByRole("button", { name: "制作正面", exact: true }).press("Enter");
    const detail = graph.getByRole("region", { name: "节点详情" });
    await expect(detail.getByText("使用角色制作正面。")).toBeVisible();
    await graph.getByRole("button", { name: "整理参数", exact: true }).click();
    await expect(detail.getByText("prepare", { exact: true })).toBeVisible();
    await graph.getByRole("button", { name: "整理参数", exact: true }).click();
    await expect(detail).toHaveCount(0);
    await expect(graph).toBeVisible();
  });

test("production orchestration load failure leaves the entered parameters available", async ({ page }) => {
  await page.route("**/production-flow-graph.tsx*", (route) => route.abort());
  await page.goto("/games/card-lab/production/new?type=%22card_lab.card_draw%22");
  const seed = page.getByLabel("种子", { exact: true });
  await seed.fill("123");
  await page.getByRole("button", { name: "查看编排", exact: true }).click();
  await expect(page.getByRole("dialog").getByText("无法显示任务图")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(seed).toHaveValue("123");
  await seed.fill("456");
  await expect(seed).toHaveValue("456");
});

test("production orchestration remains read-only and a leaf needs one node", async ({ page }) => {
  const leaf = { ...DRAW, steps: [], child_types: [], description: "只执行一次完整制作。" };
  const graph = await openProductionGraph(page, [leaf]);
  await expect(graph.locator(".react-flow__node")).toHaveCount(1);
  await expect(graph.locator(".react-flow__edge")).toHaveCount(0);
  const target = graph.locator(".react-flow__node");
  const initialTransform = await target.evaluate((element) => (element as HTMLElement).style.transform);
  await graph.getByRole("button", { name: "抽卡", exact: true }).click();
  await expect(graph.getByRole("region", { name: "节点详情" }).getByText(leaf.description)).toBeVisible();
  await page.keyboard.press("Delete");
  await page.keyboard.press("Backspace");
  await expect(graph.locator(".react-flow__node")).toHaveCount(1);
  const point = await target.boundingBox();
  if (!point) throw new Error("Missing node position");
  await page.mouse.move(point.x + 3, point.y + 3);
  await page.mouse.down();
  await page.mouse.move(point.x + 80, point.y + 40, { steps: 5 });
  await page.mouse.up();
  expect(await target.evaluate((element) => (element as HTMLElement).style.transform)).toBe(initialTransform);
  await expect(graph.locator(".react-flow__edge")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "任务编排" })).toHaveCount(0);
});

test("job details open the same graph with actual execution state", async ({ page }) => {
  const leaf = jobType("card_lab.leaf", "独立制作", { description: "运行时制作说明。" });
  const current = job(95, { type: leaf.type });
  await page.route("**/api/games/card-lab/job-types*", (route) =>
    route.fulfill({ json: pageOf([...CARD_LAB_JOB_TYPES.items, leaf]) }),
  );
  await page.route(`**/api/games/card-lab/jobs/${current.id}`, (route) => route.fulfill({ json: current }));
  await page.route(`**/api/games/card-lab/jobs/${current.id}/attempts*`, (route) =>
    route.fulfill({ json: pageOf([]) }),
  );
  await page.goto(`/games/card-lab/jobs/${current.id}`);
  await page.getByRole("button", { name: "查看执行图", exact: true }).click();
  const execution = page.getByRole("dialog", { name: "任务执行" });
  const graph = execution.getByRole("region", { name: "生产流程图" });
  await expect(graph).toBeVisible();
  await expect(graph.locator(".react-flow__node")).toHaveCount(1);
  await expect(graph.getByText("已完成", { exact: true })).toBeVisible();
  await graph.getByRole("button", { name: "独立制作", exact: true }).click();
  await expect(graph.getByRole("region", { name: "节点详情" }).getByText(/整个任务.*产出 0 件/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(execution).toHaveCount(0);
});

test("production orchestration follows the selected job declaration", async ({ page }) => {
  await page.route("**/api/games/card-lab/job-types*", (route) =>
    route.fulfill({
      json: pageOf([
        { ...DRAW, child_types: ["card_lab.other"], steps: [{ key: "prepare", title: "准备材料" }] },
        jobType("card_lab.other", "另一种制作", {
          description: "直接完成另一项任务。",
          kind: "PRODUCTION",
          product_ids: ["card"],
          max_items: 1,
        }),
      ]),
    }),
  );
  await page.goto("/games/card-lab/production/new?type=%22card_lab.card_draw%22");
  await page.getByRole("button", { name: "查看编排", exact: true }).click();
  const modal = page.getByRole("dialog", { name: "任务编排" });
  await expect(modal.locator(".react-flow__node")).toHaveCount(3);
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await page.goto("/games/card-lab/production/new?type=%22card_lab.other%22");
  await page.getByRole("button", { name: "查看编排", exact: true }).click();
  await expect(modal.locator(".react-flow__node")).toHaveCount(1);
  await expect(modal.getByRole("button", { name: "另一种制作", exact: true })).toBeVisible();
  await expect(modal.getByRole("button", { name: "抽卡", exact: true })).toHaveCount(0);
  await expect(modal.getByRole("button", { name: "准备材料", exact: true })).toHaveCount(0);
});

for (const width of [1280, 490])
  test(`production orchestration renders declared branches and joins at ${width}px without inventing a root`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    const original = ORCHESTRATION_TYPES[0];
    if (!original) throw Error("Missing root fixture");
    const root = {
      ...original,
      steps: [
        { key: "prepare", title: "整理参数" },
        { key: "finish", title: "合并成果" },
      ],
      examples: [
        {
          title: "双面制作",
          params: { seed: 13 },
          diagram: {
            edges: [
              { source: "step:prepare", target: "child:card_lab.front" },
              { source: "step:prepare", target: "child:card_lab.back" },
              { source: "child:card_lab.front", target: "step:finish" },
              { source: "child:card_lab.back", target: "step:finish" },
            ],
          },
        },
        { title: "独立制作", params: { seed: 24 }, diagram: { edges: [] } },
      ],
    };
    const graph = await openProductionGraph(page, [root, ...ORCHESTRATION_TYPES.slice(1)]);
    await expect(page.getByRole("tab", { name: "示例流程", selected: true })).toBeVisible();
    await expect(graph.locator(".react-flow__node")).toHaveCount(4);
    await expect(graph.locator(".react-flow__edge")).toHaveCount(4);
    await expect(graph.getByRole("button", { name: "抽卡", exact: true })).toHaveCount(0);
    const positions = await Promise.all(
      ["step:prepare", "child:card_lab.front", "child:card_lab.back", "step:finish"].map(async (id) => {
        const node = graph.locator(`.react-flow__node[data-id="${id}"]`);
        const rect = await node.boundingBox();
        if (!rect) throw Error(`Missing diagram node: ${id}`);
        return rect;
      }),
    );
    const [prepare, front, back, finish] = positions;
    if (!prepare || !front || !back || !finish) throw Error("Missing branch layout");
    expect(prepare.y + prepare.height).toBeLessThan(front.y);
    expect(Math.abs(front.y - back.y)).toBeLessThan(1);
    expect(front.y + front.height).toBeLessThan(finish.y);
    expect(back.y + back.height).toBeLessThan(finish.y);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    await graph.getByRole("button", { name: "制作正面", exact: true }).click();
    await expect(graph.getByRole("region", { name: "节点详情" })).toBeVisible();
    const scenes = page.getByRole("radiogroup", { name: "示例场景" });
    await scenes.getByText("独立制作", { exact: true }).click();
    await expect(scenes.getByRole("radio", { name: "独立制作" })).toBeChecked();
    await expect(graph.locator(".react-flow__node")).toHaveCount(1);
    await expect(graph.locator(".react-flow__edge")).toHaveCount(0);
    await expect(graph.getByRole("region", { name: "节点详情" })).toHaveCount(0);
    await expect(graph.getByRole("button", { name: "抽卡", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "示例参数", exact: true }).click();
    await expect(page.getByText(/"seed": 24/)).toBeVisible();
  });

test("production orchestration keeps a six-step example legible inside a desktop viewport", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const steps = Array.from({ length: 6 }, (_, index) => ({ key: `stage_${index}`, title: `制作步骤 ${index + 1}` }));
  const root = {
    ...DRAW,
    steps,
    examples: [
      {
        title: "完整制作",
        params: { seed: 13 },
        diagram: {
          edges: steps.slice(1).map((step, index) => ({ source: `step:stage_${index}`, target: `step:${step.key}` })),
        },
      },
    ],
  };
  const graph = await openProductionGraph(page, [root]);
  await expect(graph.locator(".react-flow__node")).toHaveCount(6);
  await expect(graph.locator(".react-flow__edge")).toHaveCount(5);
  const overflow = await graph.locator(".react-flow").evaluate((element) => {
    const viewport = element.parentElement?.parentElement;
    if (!viewport) throw Error("Missing graph viewport");
    return {
      horizontal: viewport.scrollWidth - viewport.clientWidth,
      vertical: viewport.scrollHeight - viewport.clientHeight,
    };
  });
  expect(overflow).toEqual({ horizontal: 0, vertical: 0 });
  for (const step of steps)
    await expect(graph.getByRole("button", { name: step.title, exact: true })).toBeInViewport({ ratio: 1 });
});

test("long example labels fit the orchestration dialog on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const names = ["先制作正反两面的插画然后合成卡片", "只制作一面并保留最接近的候选卡片"];
  await openProductionGraph(page, [
    { ...DRAW, examples: names.map((title, seed) => ({ title, params: { seed }, diagram: { edges: [] } })) },
  ]);
  const modal = page.getByRole("dialog", { name: "任务编排" });
  const group = modal.getByRole("radiogroup", { name: "示例场景" });
  for (const name of names) {
    const label = group.getByText(name, { exact: true });
    await expect(label).toBeInViewport({ ratio: 1 });
    expect(await label.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
  expect(await modal.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});
