import type { components } from "@erp4/api-types";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { beforeEach, expect, test, vi } from "vitest";
import { page } from "./fixtures.ts";
import { CARD, CARD_LAB_PRODUCTS, CARD_LADDER, CARD_ROWS, COMBO, EMPTY_LADDER } from "./item-fixtures.ts";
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
    review: { status: "PENDING", revision: 3, note: null },
    actions: { ...row.actions, review: { allowed: true } },
  }));
  server.use(
    http.get("/api/games/card-lab/products", () =>
      HttpResponse.json(
        page([{ ...CARD, review_required: true, media: { ...CARD.media, content: ["image/png"] } }, COMBO]),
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
        },
        actions: { ...row.actions, review: { allowed: body.status !== "APPROVED" && body.status !== "REFERENCE" } },
      };
      return new HttpResponse(null, { status: 204 });
    }),
  );
});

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
    review: { status: "APPROVED", revision: 1, note: null },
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
  expect(screen.getAllByText(/生产 Job/)).toHaveLength(3);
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
  expect(within(dialog).getByText("采用后成为正式原料，不能撤回。")).toBeDefined();
  expect(reviews).toHaveLength(0);
  fireEvent.change(within(dialog).getByRole("textbox", { name: "审核备注" }), { target: { value: "  轮廓清晰  " } });
  fireEvent.click(within(dialog).getByRole("button", { name: "确认采用" }));
  await waitFor(() => expect(reviews).toHaveLength(1));
  expect(reviews[0]).toEqual({ id: CARD_ROWS[0]?.id, body: { status: "APPROVED", revision: 3, note: "轮廓清晰" } });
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
        rows[1] = { ...(rows[1] as Row), review: { status: "PENDING", revision: 4, note: null } };
        return problem(409, "ITEM_REVIEW_CONFLICT", "这件素材已被其他人修改，请刷新后重试");
      }
      const row = rows[0] as Row;
      rows[0] = { ...row, review: { status: "APPROVED", revision: 4, note: null } };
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
  const reworkButton = within(screen.getByRole("region", { name: "批量操作" })).getByRole("button", { name: "待修改" });
  await waitFor(() => expect(reworkButton).toHaveProperty("disabled", false));
  fireEvent.click(reworkButton);
  fireEvent.click(await screen.findByRole("button", { name: "确认待修改" }));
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

test("competitor references remain visible and require an explicit final decision", async () => {
  renderApp("/games/card-lab/items");
  await screen.findByRole("checkbox", { name: "选择「望月兔」" });
  fireEvent.click(screen.getAllByRole("button", { name: "更多" })[0] as HTMLElement);
  fireEvent.click(await screen.findByRole("menuitem", { name: "标为竞品参考" }));
  const confirm = await screen.findByRole("button", { name: "确认标为竞品参考" });
  expect(screen.getByText("只作竞品参考，不能用于出关，确认后不能改判。")).toBeDefined();
  expect(reviews).toHaveLength(0);
  fireEvent.click(confirm);
  await waitFor(() => expect(reviews).toHaveLength(1));
  expect(reviews[0]?.body).toEqual({ status: "REFERENCE", revision: 3 });
  await pickReview("竞品参考");
  await waitFor(() => expect(searches.at(-1)?.review_status).toBe("REFERENCE"));
  expect(await screen.findByRole("checkbox", { name: "选择「望月兔」" })).toBeDefined();
  expect(screen.queryByRole("checkbox", { name: "选择「小水獭」" })).toBeNull();
  expect(await screen.findByText("仅供对照，不能用于出关")).toBeDefined();
  expect(screen.queryByRole("button", { name: "采用" })).toBeNull();
});
