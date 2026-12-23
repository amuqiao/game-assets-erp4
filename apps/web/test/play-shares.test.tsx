import type { components } from "@erp4/api-types";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { beforeEach, expect, test } from "vitest";
import { page } from "./fixtures.ts";
import { CARD_LADDER, CARD_LINEAGE, itemId } from "./item-fixtures.ts";
import { problem, server } from "./msw.ts";
import { PLAYABLE_ITEM, PLAYERS, playShare } from "./play-fixtures.ts";
import { renderApp } from "./render.tsx";

type Share = components["schemas"]["PlayShare"];

const REVOKE = /\/api\/games\/card-lab\/play-shares\/([^/]+):revoke$/;

/** A listed share (P2 answers without the token and URLs). */
const listed = (n: number, extra: Partial<Share> = {}): Share => {
  const { token: _t, play_url: _p, lan_url: _l, ...share } = playShare("PLAY", n, false);
  return { ...share, ...extra };
};

const ACTIVE = listed(1);
const REVOKED = listed(2, {
  state: "REVOKED",
  revoked_at: "2026-11-29T06:30:00.000Z",
  actions: { revoke: { allowed: false, reason_code: "PLAY_SHARE_ALREADY_REVOKED", reason: "分享已撤销" } },
});
const PREVIEW = { ...listed(3), purpose: "PREVIEW", player_id: "card_preview" } satisfies Share;

let shares: Share[];
const queries: URLSearchParams[] = [];
const revokes: { id: string; client: string | null }[] = [];

beforeEach(() => {
  shares = [ACTIVE, REVOKED];
  queries.length = 0;
  revokes.length = 0;
  server.use(
    http.get("/api/games/card-lab/players", () => HttpResponse.json(PLAYERS)),
    http.get("/api/games/card-lab/play-shares", ({ request }) => {
      const query = new URL(request.url).searchParams;
      queries.push(query);
      const purposes = query.getAll("purpose");
      const shown = (purposes.length === 0 ? shares.filter((s) => s.purpose === "PLAY") : shares).filter(
        (s) => purposes.length === 0 || purposes.includes(s.purpose),
      );
      return HttpResponse.json({ ...page(shown), page_size: 50 });
    }),
    http.post(REVOKE, ({ request }) => {
      const id = new URL(request.url).pathname.match(REVOKE)?.[1];
      if (id === undefined) throw new Error("revoke without a share id");
      revokes.push({ id, client: request.headers.get("x-client") });
      shares = shares.map((s) =>
        s.id === id
          ? {
              ...s,
              state: "REVOKED",
              revoked_at: "2026-11-29T07:00:00.000Z",
              actions: { revoke: { allowed: false, reason_code: "PLAY_SHARE_ALREADY_REVOKED", reason: "分享已撤销" } },
            }
          : s,
      );
      const share = shares.find((s) => s.id === id);
      return share ? HttpResponse.json(share) : problem(404, "PLAY_SHARE_NOT_FOUND", "分享不存在");
    }),
  );
});

const table = async () => within((await screen.findAllByRole("table"))[0] as HTMLElement);
const rowOf = async (text: string) => {
  const row = (await (await table()).findAllByText(text))[0]?.closest("tr");
  if (!row) throw new Error(`no row with ${text}`);
  return within(row);
};

test("the list shows PLAY shares by default with state, purpose, item, player and expiry", async () => {
  renderApp("/games/card-lab/play-shares");
  expect(await screen.findByRole("heading", { name: "试玩分享" })).toBeDefined();
  const active = await rowOf("有效");
  expect(active.getByText("试玩")).toBeDefined();
  expect(active.getByText("fire-21-1")).toBeDefined();
  expect(active.getByText("卡牌试玩")).toBeDefined();
  const revoked = await rowOf("已撤销");
  expect(revoked.getByText(/^已于 .+ 撤销$/)).toBeDefined();
  // No purpose sent: the server's default (PLAY only); newest first; no create button on the page.
  expect(queries[0]?.getAll("purpose")).toEqual([]);
  expect(queries[0]?.getAll("sort")).toEqual(["-created_at"]);
  expect(screen.queryByRole("button", { name: /^(新建|创建)/ })).toBeNull();
});

test("filters and the sort go to the server; preview shares are filtered in on purpose", async () => {
  shares = [ACTIVE, REVOKED, PREVIEW];
  const router = renderApp("/games/card-lab/play-shares");
  await rowOf("有效");
  expect(screen.queryByText("卡牌预览")).toBeNull();

  fireEvent.mouseDown(screen.getByRole("combobox", { name: "用途" }));
  fireEvent.click(await screen.findByTitle("预览"));
  await waitFor(() => expect(router.state.location.search).toEqual({ purpose: ["PLAY", "PREVIEW"] }));
  expect(await screen.findByText("卡牌预览")).toBeDefined();
  expect(queries.at(-1)?.getAll("purpose")).toEqual(["PLAY", "PREVIEW"]);
  expect(screen.getByText("用途：试玩、预览")).toBeDefined();

  fireEvent.mouseDown(screen.getByRole("combobox", { name: "状态" }));
  fireEvent.click(await screen.findByTitle("有效"));
  await waitFor(() => expect(queries.at(-1)?.getAll("state")).toEqual(["ACTIVE"]));

  fireEvent.mouseDown(screen.getByRole("combobox", { name: "排序" }));
  fireEvent.click(await screen.findByTitle("最早到期"));
  await waitFor(() => expect(queries.at(-1)?.getAll("sort")).toEqual(["expires_at"]));

  fireEvent.click(screen.getByRole("button", { name: "清除全部" }));
  await waitFor(() => expect(router.state.location.search).toEqual({ sort: "expires_at" }));
});

test("撤销 follows actions.revoke: confirmed, it revokes and the row rereads; a revoked share says why it cannot", async () => {
  renderApp("/games/card-lab/play-shares");
  const revoked = await rowOf("已撤销");
  const disabled = revoked.getByRole("button", { name: "撤销" });
  expect(disabled.hasAttribute("disabled")).toBe(true);
  fireEvent.mouseEnter(disabled.parentElement as HTMLElement);
  expect(await screen.findByText("分享已撤销")).toBeDefined();

  const active = await rowOf("有效");
  fireEvent.click(active.getByRole("button", { name: "撤销" }));
  fireEvent.click(await confirmRevoke());
  await waitFor(() => expect(revokes).toEqual([{ id: ACTIVE.id, client: "WORKBENCH" }]));
  expect(await screen.findByText("已撤销", { selector: ".ant-message *" })).toBeDefined();
  await waitFor(() => expect(screen.queryByText("有效")).toBeNull());
});

/** The Popconfirm's 撤销, which shares its name with the row button that opened it. */
async function confirmRevoke(): Promise<HTMLElement> {
  await waitFor(() => expect(document.querySelector(".ant-popconfirm")).not.toBeNull());
  return within(document.querySelector(".ant-popconfirm") as HTMLElement).getByRole("button", { name: "撤销" });
}

test("a refused revoke shows the problem and rereads the list", async () => {
  server.use(http.post(REVOKE, () => problem(409, "PLAY_SHARE_EXPIRED", "分享已过期")));
  renderApp("/games/card-lab/play-shares");
  const active = await rowOf("有效");
  const before = queries.length;
  fireEvent.click(active.getByRole("button", { name: "撤销" }));
  fireEvent.click(await confirmRevoke());
  expect(await screen.findByText("分享已过期")).toBeDefined();
  await waitFor(() => expect(queries.length).toBeGreaterThan(before));
});

test("a row opens its item in the drawer", async () => {
  server.use(
    http.get("/api/games/card-lab/items/:id", () => HttpResponse.json(PLAYABLE_ITEM)),
    http.get("/api/games/card-lab/items/:id/lineage", () => HttpResponse.json(CARD_LINEAGE)),
    http.get("/api/games/card-lab/grade-ladders/:productId", () => HttpResponse.json(CARD_LADDER)),
    http.get(
      "/api/games/card-lab/items/:id/content",
      () => new HttpResponse("x", { headers: { "Content-Type": "text/plain" } }),
    ),
    http.post(/\/api\/games\/card-lab\/items:search$/, () => HttpResponse.json({ ...page([]), page_size: 50 })),
    http.post(/\/api\/games\/card-lab\/play-shares$/, () =>
      HttpResponse.json(playShare("PREVIEW", 9, false), { status: 201 }),
    ),
  );
  const router = renderApp("/games/card-lab/play-shares");
  fireEvent.click((await rowOf("有效")).getByText("fire-21-1"));
  await waitFor(() => expect(router.state.location.search).toEqual({ open: `item:${itemId(1)}` }));
  // 抽屉外壳先出现，等件详情返回并创建预览后再卸载，避免请求落到下一条用例。
  const drawer = within(await screen.findByRole("dialog"));
  expect(await drawer.findByTitle("预览：fire-21-1")).toBeDefined();
});

test("创建时间 and 件 filter the list through P2's created_at_from and item_id, each with a chip", async () => {
  const router = renderApp("/games/card-lab/play-shares");
  await screen.findAllByText("fire-21-1");
  const before = Date.now();
  fireEvent.mouseDown(
    within(screen.getByLabelText("创建时间").closest(".ant-select") as HTMLElement).getByRole("combobox"),
  );
  fireEvent.click(await screen.findByText("最近 24 小时"));
  await waitFor(() => expect(router.state.location.search).toHaveProperty("from"));
  const from = Date.parse(String((router.state.location.search as { from?: string }).from));
  expect(Math.abs(from - (before - 86_400_000))).toBeLessThan(10_000);
  await waitFor(() => expect(queries.at(-1)?.get("created_at_from")).not.toBeNull());
  expect(screen.getByText(/^创建于 .* 之后$/)).toBeDefined();

  const input = screen.getByRole("searchbox", { name: "件 id" });
  fireEvent.change(input, { target: { value: "not-an-id" } });
  fireEvent.keyDown(input, { key: "Enter", keyCode: 13 });
  fireEvent.keyUp(input, { key: "Enter", keyCode: 13 });
  expect(router.state.location.search).not.toHaveProperty("item");
  fireEvent.change(input, { target: { value: itemId(1) } });
  fireEvent.keyDown(input, { key: "Enter", keyCode: 13 });
  fireEvent.keyUp(input, { key: "Enter", keyCode: 13 });
  await waitFor(() => expect(router.state.location.search).toHaveProperty("item", itemId(1)));
  await waitFor(() => expect(queries.at(-1)?.get("item_id")).toBe(itemId(1)));
  // 筛选标签用返回行里的件标题称呼它。
  expect(await screen.findByText("件：fire-21-1")).toBeDefined();
});
