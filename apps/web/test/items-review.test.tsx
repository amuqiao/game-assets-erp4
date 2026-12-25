import type { components } from "@erp4/api-types";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { beforeEach, expect, test, vi } from "vitest";
import { ALBUM_ID, albumHead, cellId, slotId } from "./album-fixtures.ts";
import { page } from "./fixtures.ts";
import {
  CARD,
  CARD_ITEM,
  CARD_LAB_PRODUCTS,
  CARD_LADDER,
  CARD_LINEAGE,
  CARD_ROWS,
  COMBO,
  EMPTY_LADDER,
} from "./item-fixtures.ts";
import { problem, server } from "./msw.ts";
import { renderApp } from "./render.tsx";

// jsdom 不运行 CSS 退场动画，关闭动画以验证弹窗之间的实际状态交接。
vi.mock("../src/app/theme.ts", async (original) => {
  const mod = await original<typeof import("../src/app/theme.ts")>();
  const { THEME } = mod;
  return { ...mod, THEME: { ...THEME, token: { ...THEME.token, motion: false } } };
});

type Row = components["schemas"]["ItemRow"];
const SEARCH = /\/api\/games\/card-lab\/items:search$/;
const COUNT = /\/api\/games\/card-lab\/items:count$/;
const searches: Record<string, unknown>[] = [];
let rows: Row[];
const reviews: { id: string; body: Record<string, unknown> }[] = [];

beforeEach(() => {
  searches.length = 0;
  reviews.length = 0;
  rows = CARD_ROWS.slice(0, 2).map((row, i) => ({
    ...row,
    title: ["望月兔", "小水獭"][i] ?? "角色",
    media_type: "image/png",
    thumbnail: { item_id: row.id },
    review: { status: "PENDING", revision: 3, note: null, tags: [] },
    actions: { ...row.actions, review: { allowed: true } },
  }));
  server.use(
    http.get("/api/games/card-lab/products", () =>
      HttpResponse.json(
        page([
          {
            ...CARD,
            review_required: true,
            review_tags: { approved: ["轮廓清晰", "配色协调"], rejected: ["轮廓断裂", "规整失真"] },
            media: { ...CARD.media, content: ["image/png"] },
          },
          COMBO,
        ]),
      ),
    ),
    http.post(SEARCH, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      searches.push(body);
      const shown = rows.filter(
        (row) => body.review_status === "ALL" || row.review?.status === (body.review_status ?? "APPROVED"),
      );
      return HttpResponse.json({ ...page(shown), page_size: 50 });
    }),
    http.post(COUNT, () => HttpResponse.json({ groups: [{ key: "card", count: rows.length }], total: rows.length })),
    http.get("/api/games/card-lab/grade-ladders/:id", ({ params }) =>
      HttpResponse.json(params.id === "card" ? CARD_LADDER : EMPTY_LADDER(String(params.id))),
    ),
    http.get("/api/games/card-lab/items/:id", () =>
      HttpResponse.json({ ...CARD_ITEM, ...rows[0], purged: false, thumbnail: null, media_type: "text/plain" }),
    ),
    http.get("/api/games/card-lab/items/:id/lineage", () => HttpResponse.json(CARD_LINEAGE)),
    http.get("/api/games/card-lab/items/:id/content", () => new HttpResponse("content")),
    http.get("/api/games/card-lab/album-placements", () => HttpResponse.json(page([]))),
    http.put("/api/games/card-lab/items/:id/review", async ({ params, request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      reviews.push({ id: String(params.id), body });
      const index = rows.findIndex((row) => row.id === params.id);
      const row = rows[index];
      if (!row?.review) return problem(404, "ITEM_NOT_FOUND", "素材不存在");
      rows[index] = {
        ...row,
        review: {
          status: body.status as NonNullable<Row["review"]>["status"],
          revision: row.review.revision + 1,
          note: String(body.note ?? ""),
          tags: body.tags as string[],
        },
        actions: { ...row.actions, review: { allowed: true } },
      };
      return new HttpResponse(null, { status: 204 });
    }),
  );
});

const PLACED = {
  album: { kind: "ALBUM", id: ALBUM_ID, name: "第一章" },
  album_state: "PUBLISHED",
  slot_id: slotId(0),
  slot_index: 0,
  cell_id: cellId(0, 0),
} as const;

const publishedAlbum = (withdrawals: (string | null)[], refuse = false) => {
  const head = albumHead(1, { name: "第一章", state: "PUBLISHED" });
  const published = { ...head, actions: { ...head.actions, withdraw: { allowed: true } } };
  return [
    http.get(`/api/games/card-lab/albums/${ALBUM_ID}`, () =>
      HttpResponse.json(published, { headers: { ETag: '"rev-4"' } }),
    ),
    http.post(new RegExp(`/albums/${ALBUM_ID}:withdraw$`), ({ request }) => {
      withdrawals.push(request.headers.get("if-match"));
      return refuse ? problem(412, "PRECONDITION_FAILED", "册已被修改") : HttpResponse.json(head);
    }),
  ];
};

async function pickReview(title: string) {
  fireEvent.mouseDown(screen.getByRole("combobox", { name: "审核状态" }));
  const dropdown = await waitFor(() => {
    const open = document.querySelector<HTMLElement>(".ant-select-dropdown:not(.ant-select-dropdown-hidden)");
    if (!open) throw new Error("审核状态未展开");
    return open;
  });
  fireEvent.click(within(dropdown).getByTitle(title));
}

test("library shows all historical originals and candidates with visible review filters", async () => {
  const source = CARD_ROWS[2] as Row;
  rows.push({
    ...source,
    title: "历史原件",
    review: { status: "APPROVED", revision: 1, note: null, tags: [] },
    actions: { ...source.actions, review: { allowed: false } },
  });
  const router = renderApp("/games/card-lab/items");
  await router.load();
  await screen.findByRole("combobox", { name: "审核状态" });
  await screen.findByRole("checkbox", { name: "选择「望月兔」" });
  expect(screen.getByRole("checkbox", { name: "选择「历史原件」" })).toBeDefined();
  expect(searches.at(-1)).toMatchObject({ product_id: "card", review_status: "ALL" });
  expect(screen.getByRole("region", { name: "卡片视图" })).toBeDefined();
  expect(screen.getByAltText("望月兔").style.imageRendering).toBe("pixelated");
  const grid = within(screen.getByRole("region", { name: "卡片视图" }));
  expect(grid.getByText("火")).toBeDefined();
  expect(grid.getByText("史诗")).toBeDefined();
  expect(grid.getByText(/费用 3.*攻击 17.*生产 Job/)).toBeDefined();
  expect(screen.queryByRole("button", { name: "更多" })).toBeNull();
  await pickReview("待审核");
  await waitFor(() => expect(router.state.location.search.review).toBe("PENDING"));
  await waitFor(() => expect(screen.queryByRole("checkbox", { name: "选择「历史原件」" })).toBeNull());
  expect(searches.at(-1)).toMatchObject({ review_status: "PENDING" });
  await pickReview("全部审核状态");
  await waitFor(() => expect(router.state.location.search.review).toBeUndefined());
  expect(await screen.findByRole("checkbox", { name: "选择「历史原件」" })).toBeDefined();
});

test("adoption is confirmed with the inspected revision and refreshes inventory", async () => {
  const router = renderApp("/games/card-lab/items?review=PENDING");
  await screen.findByRole("checkbox", { name: "选择「望月兔」" });
  fireEvent.click(screen.getAllByRole("button", { name: "采用" })[0] as HTMLElement);
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByAltText("望月兔")).toBeDefined();
  expect(within(dialog).getByText("采用后进入正式原料库，可随时改判。")).toBeDefined();
  expect(reviews).toHaveLength(0);
  fireEvent.click(within(dialog).getByRole("checkbox", { name: "轮廓清晰" }));
  fireEvent.change(within(dialog).getByRole("textbox", { name: "审核备注" }), { target: { value: "  轮廓清晰  " } });
  fireEvent.click(within(dialog).getByRole("button", { name: "确认采用" }));
  await waitFor(() => expect(reviews).toHaveLength(1));
  expect(reviews[0]).toEqual({
    id: CARD_ROWS[0]?.id,
    body: { status: "APPROVED", revision: 3, tags: ["轮廓清晰"], note: "轮廓清晰" },
  });
  await waitFor(() => expect(screen.queryByRole("checkbox", { name: "选择「望月兔」" })).toBeNull());
  await pickReview("全部审核状态");
  await waitFor(() => expect(router.state.location.search.review).toBeUndefined());
  expect(await screen.findByText("望月兔")).toBeDefined();
});

test("batch review preserves only failed selections and surfaces stale revision conflicts", async () => {
  server.use(
    http.put("/api/games/card-lab/items/:id/review", async ({ params, request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      reviews.push({ id: String(params.id), body });
      if (params.id === rows[1]?.id) {
        rows[1] = { ...(rows[1] as Row), review: { status: "PENDING", revision: 4, note: null, tags: [] } };
        return problem(409, "ITEM_REVIEW_CONFLICT", "这件素材已被其他人修改，请刷新后重试");
      }
      const row = rows[0] as Row;
      rows[0] = { ...row, review: { status: "APPROVED", revision: 4, note: null, tags: [] } };
      return new HttpResponse(null, { status: 204 });
    }),
  );
  renderApp("/games/card-lab/items?review=PENDING");
  fireEvent.click(await screen.findByRole("checkbox", { name: "选择「望月兔」" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "选择「小水獭」" }));
  fireEvent.click(within(screen.getByRole("region", { name: "批量操作" })).getByRole("button", { name: "采用" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "确认采用" }));
  expect(await screen.findByText("这件素材已被其他人修改，请刷新后重试")).toBeDefined();
  expect(reviews).toHaveLength(2);
  expect(screen.queryByRole("checkbox", { name: "选择「望月兔」" })).toBeNull();
  expect((screen.getByRole("checkbox", { name: "选择「小水獭」" }) as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "知道了" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const rejectButton = within(screen.getByRole("region", { name: "批量操作" })).getByRole("button", { name: "淘汰" });
  await waitFor(() => expect(rejectButton).toHaveProperty("disabled", false));
  fireEvent.click(rejectButton);
  fireEvent.click(await screen.findByRole("button", { name: "确认淘汰" }));
  await waitFor(() => expect(reviews).toHaveLength(3));
  expect(reviews[2]?.body.revision).toBe(4);
});

test("products without review requirements do not expose review and invalid URLs stay explicit", async () => {
  server.use(http.get("/api/games/card-lab/products", () => HttpResponse.json(CARD_LAB_PRODUCTS)));
  renderApp("/games/card-lab/items?review=PENDING");
  expect(await screen.findByText("这个产品不需要人工审核")).toBeDefined();
  expect(searches).toHaveLength(0);
  expect(screen.queryByRole("combobox", { name: "审核状态" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "清除审核条件" }));
  await waitFor(() => expect(searches.length).toBeGreaterThan(0));
});

test("competitor references have a read-only state and cannot be selected as a review decision", async () => {
  const first = rows[0] as Row;
  rows[0] = {
    ...first,
    review: { status: "REFERENCE", revision: 0, note: null, tags: [] },
    actions: {
      ...first.actions,
      review: { allowed: false, reason: "参考素材不能审核", reason_code: "ITEM_REVIEW_FINAL" },
    },
  };
  renderApp("/games/card-lab/items?review=REFERENCE");
  expect(await screen.findByRole("checkbox", { name: "选择「望月兔」" })).toBeDefined();
  const grid = within(screen.getByRole("region", { name: "卡片视图" }));
  expect(grid.getByText("竞品参考")).toBeDefined();
  expect(grid.queryByText("仅供对照，不能用于出关")).toBeNull();
  expect(screen.queryByRole("button", { name: "采用" })).toBeNull();
  expect(screen.queryByRole("button", { name: "更多" })).toBeNull();
  expect(reviews).toHaveLength(0);
});

/** 抽屉也是对话框，按确认按钮找到弹窗本身。 */
async function confirmDialog(button: string): Promise<HTMLElement> {
  return (await screen.findByRole("button", { name: button })).closest('[role="dialog"]') as HTMLElement;
}

test("rejected pictures preserve reasons while a new decision starts with its own tags", async () => {
  const first = rows[0] as Row;
  rows[0] = { ...first, review: { status: "REJECTED", revision: 2, note: "眼睛丢失", tags: ["规整失真"] } };
  renderApp("/games/card-lab/items?review=REJECTED");
  await screen.findByRole("checkbox", { name: "选择「望月兔」" });
  expect(screen.queryByText("规整失真")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "淘汰" }));
  const review = within(await screen.findByRole("region", { name: "人工审核" }));
  expect(review.getByText("规整失真")).toBeDefined();
  fireEvent.click(review.getByRole("button", { name: "淘汰" }));
  let dialog = await confirmDialog("确认淘汰");
  expect(within(dialog).getByRole("checkbox", { name: "规整失真" }).getAttribute("aria-checked")).toBe("true");
  expect((within(dialog).getByRole("textbox", { name: "审核备注" }) as HTMLTextAreaElement).value).toBe("眼睛丢失");
  fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "确认淘汰" })).toBeNull());
  fireEvent.click(review.getByRole("button", { name: "采用" }));
  dialog = await confirmDialog("确认采用");
  expect(within(dialog).queryByRole("checkbox", { name: "规整失真" })).toBeNull();
  const tag = within(dialog).getByRole("checkbox", { name: "轮廓清晰" });
  expect(tag.getAttribute("aria-checked")).toBe("false");
  fireEvent.keyDown(tag, { key: " " });
  expect(tag.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(within(dialog).getByRole("button", { name: "确认采用" }));
  await waitFor(() => expect(reviews).toHaveLength(1));
  expect(reviews[0]?.body).toEqual({ status: "APPROVED", revision: 2, tags: ["轮廓清晰"] });
});

test("batch decisions exclude read-only originals before submitting", async () => {
  const source = rows[1] as Row;
  rows[1] = {
    ...source,
    review: { status: "REFERENCE", revision: 0, note: null, tags: [] },
    actions: { ...source.actions, review: { allowed: false } },
  };
  renderApp("/games/card-lab/items");
  fireEvent.click(await screen.findByRole("checkbox", { name: "选择「望月兔」" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "选择「小水獭」" }));
  fireEvent.click(within(screen.getByRole("region", { name: "批量操作" })).getByRole("button", { name: "淘汰" }));
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText("已排除 1 件当前不可审核的素材。")).toBeDefined();
  expect(within(dialog).queryByText("小水獭")).toBeNull();
  fireEvent.click(within(dialog).getByRole("button", { name: "确认淘汰" }));
  await waitFor(() => expect(reviews).toHaveLength(1));
  expect(reviews[0]?.id).toBe(rows[0]?.id);
});

test("a decided card keeps one button that opens the drawer, where the decision can be reversed", async () => {
  const first = rows[0] as Row;
  rows = [{ ...first, review: { status: "APPROVED", revision: 5, note: "主体完整", tags: ["轮廓清晰"] } }];
  const made = { ...(CARD_ROWS[2] as Row), title: "望月兔关卡" };
  const held = { ...made, actions: { ...made.actions, delete: { allowed: false, reason: "仍被引用" } } };
  const placements: string[] = [];
  const withdrawals: (string | null)[] = [];
  server.use(
    http.post(SEARCH, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      return HttpResponse.json({ ...page(body.source_item_id ? [held] : rows), page_size: 50 });
    }),
    http.get("/api/games/card-lab/album-placements", ({ request }) => {
      const id = new URL(request.url).searchParams.get("item_id") ?? "";
      placements.push(id);
      return HttpResponse.json(page([{ ...PLACED, item_id: id }]));
    }),
    ...publishedAlbum(withdrawals),
  );
  renderApp("/games/card-lab/items");
  const grid = within(await screen.findByRole("region", { name: "卡片视图" }));
  const adopted = await grid.findByRole("button", { name: "采用" });
  expect(grid.queryByRole("button", { name: "淘汰" })).toBeNull();
  for (const text of ["待审核", "已采用", "已进入正式原料库", "轮廓清晰"]) expect(grid.queryByText(text)).toBeNull();

  fireEvent.click(adopted);
  const review = within(await screen.findByRole("region", { name: "人工审核" }));
  expect(review.getByText("已进入正式原料库")).toBeDefined();
  expect(review.getByText("轮廓清晰")).toBeDefined();
  expect(review.getByText("审核备注 · 主体完整")).toBeDefined();
  expect(review.getByRole("button", { name: "采用" }).getAttribute("aria-pressed")).toBe("true");
  expect(reviews).toHaveLength(0);

  fireEvent.click(review.getByRole("button", { name: "淘汰" }));
  const confirm = await screen.findByRole("button", { name: "确认淘汰" });
  const usage = within(await screen.findByRole("region", { name: "受影响的册" }));
  expect(usage.getByText("第一章")).toBeDefined();
  expect((usage.getByRole("checkbox", { name: /撤回为草稿/ }) as HTMLInputElement).checked).toBe(true);
  await waitFor(() => expect(placements).toContain(held.id));
  fireEvent.click(confirm);
  await waitFor(() => expect(reviews.at(-1)?.body).toEqual({ status: "REJECTED", revision: 5, tags: [] }));
  await waitFor(() => expect(withdrawals).toEqual(['"rev-4"']));
  expect(await grid.findByRole("button", { name: "淘汰" })).toBeDefined();
  expect(grid.queryByRole("button", { name: "采用" })).toBeNull();
});

test("a batch decision submits only the items it changes", async () => {
  rows[1] = { ...(rows[1] as Row), review: { status: "REJECTED", revision: 7, note: null, tags: [] } };
  renderApp("/games/card-lab/items");
  fireEvent.click(await screen.findByRole("checkbox", { name: "选择「望月兔」" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "选择「小水獭」" }));
  fireEvent.click(within(screen.getByRole("region", { name: "批量操作" })).getByRole("button", { name: "淘汰" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText("已跳过 1 件决定相同的素材。")).toBeDefined();
  fireEvent.click(dialog.getByRole("button", { name: "确认淘汰" }));
  await waitFor(() => expect(reviews.map((r) => r.id)).toEqual([rows[0]?.id]));
});

test("a batch rejection can leave the published album, and a refused withdrawal is reported after the decision", async () => {
  const withdrawals: (string | null)[] = [];
  rows = rows.map((row) => ({
    ...row,
    review: { status: "APPROVED" as const, revision: 1, note: null, tags: [] },
    actions: { ...row.actions, delete: { allowed: false, reason: "仍被引用" } },
  }));
  server.use(
    http.post(SEARCH, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      return HttpResponse.json({ ...page(body.source_item_id ? [] : rows), page_size: 50 });
    }),
    http.get("/api/games/card-lab/album-placements", ({ request }) =>
      HttpResponse.json(page([{ ...PLACED, item_id: new URL(request.url).searchParams.get("item_id") ?? "" }])),
    ),
    ...publishedAlbum(withdrawals, true),
  );
  const router = renderApp("/games/card-lab/items");
  const rejectBoth = async () => {
    for (const title of ["望月兔", "小水獭"]) {
      const box = await screen.findByRole("checkbox", { name: `选择「${title}」` });
      if (!(box as HTMLInputElement).checked) fireEvent.click(box);
    }
    fireEvent.click(within(screen.getByRole("region", { name: "批量操作" })).getByRole("button", { name: "淘汰" }));
    return within(await screen.findByRole("region", { name: "受影响的册" }));
  };
  const usage = await rejectBoth();
  fireEvent.click(usage.getByRole("checkbox", { name: /撤回为草稿/ }));
  expect(usage.getByText(/册保持发布/)).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "确认淘汰" }));
  await waitFor(() => expect(reviews).toHaveLength(2));
  await waitFor(() => expect(screen.queryByRole("button", { name: "确认淘汰" })).toBeNull());
  expect(withdrawals).toEqual([]);

  rows = rows.map((row) => ({ ...row, review: { status: "APPROVED" as const, revision: 9, note: null, tags: [] } }));
  await pickReview("已采用");
  // 切换筛选会清空选择，等新的一页就位再勾选。
  await waitFor(() => expect(router.state.location.search.review).toBe("APPROVED"));
  await rejectBoth();
  fireEvent.click(screen.getByRole("button", { name: "确认淘汰" }));
  expect((await screen.findAllByText("素材已改判，部分册未能撤回")).length).toBeGreaterThan(0);
  expect(screen.getByText("册已被修改")).toBeDefined();
  // 两件都在同一本册里，只撤回一次。
  expect(withdrawals).toEqual(['"rev-4"']);
  expect(reviews).toHaveLength(4);
});
