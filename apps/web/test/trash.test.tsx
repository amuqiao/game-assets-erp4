import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { beforeEach, expect, test } from "vitest";
import { ALBUM_ID, albumCells, albumHead, cellId, slotId } from "./album-fixtures.ts";
import { page } from "./fixtures.ts";
import { CARD_ITEM, CARD_LAB_PRODUCTS, CARD_LINEAGE, itemId } from "./item-fixtures.ts";
import { server } from "./msw.ts";
import { renderApp } from "./render.tsx";
import { TRASH, TRASH_ALBUM, TRASH_ITEM, TRASH_SOURCELESS } from "./schedule-fixtures.ts";

const ALBUM = albumHead(2);

let queries: URLSearchParams[];
let restores: unknown[];
let purges: unknown[];

beforeEach(() => {
  queries = [];
  restores = [];
  purges = [];
  server.use(
    http.get("/api/games/card-lab/products", () => HttpResponse.json(CARD_LAB_PRODUCTS)),
    http.get("/api/games/card-lab/trash-entries", ({ request }) => {
      queries.push(new URL(request.url).searchParams);
      return HttpResponse.json({ ...TRASH, page_size: 50 });
    }),
    http.post(/\/api\/games\/card-lab\/trash-entries:batch-restore$/, async ({ request }) => {
      restores.push(await request.json());
      return HttpResponse.json(
        {
          results: [
            { id: TRASH_ITEM.id, status: 200 },
            {
              id: ALBUM_ID,
              status: 200,
              output: { cleared_cells: [{ slot_id: slotId(1), cell_id: cellId(1, 1), item_id: itemId(7) }] },
            },
            {
              id: TRASH_SOURCELESS.id,
              status: 409,
              problem: {
                type: "about:blank",
                title: "来源还在回收站，先恢复来源",
                status: 409,
                code: "TRASH_SOURCE_MISSING",
                request_id: "r",
              },
            },
          ],
        },
        { status: 207 },
      );
    }),
    http.post(/\/api\/games\/card-lab\/trash-entries:batch-purge$/, async ({ request }) => {
      purges.push(await request.json());
      return HttpResponse.json({ results: [{ id: TRASH_ITEM.id, status: 200 }] }, { status: 207 });
    }),
    http.get(`/api/games/card-lab/albums/${ALBUM_ID}`, () =>
      HttpResponse.json(ALBUM, { headers: { ETag: '"rev-1"' } }),
    ),
    http.get(`/api/games/card-lab/albums/${ALBUM_ID}/cells`, () => HttpResponse.json(albumCells(ALBUM))),
    http.get("/api/games/card-lab/items/:id", () => HttpResponse.json(CARD_ITEM)),
    http.get("/api/games/card-lab/items/:id/lineage", () => HttpResponse.json(CARD_LINEAGE)),
    http.get(
      "/api/games/card-lab/items/:id/content",
      () => new HttpResponse("x", { headers: { "Content-Type": "text/plain" } }),
    ),
  );
});

const rowOf = async (title: string) => {
  const row = (await screen.findByText(title)).closest("tr");
  if (row === null) throw new Error(`no row ${title}`);
  return within(row);
};
const bar = async () => within(await screen.findByRole("region", { name: "批量操作" }));

test("the bin lists deleted items and albums newest first; kind, title and sort go to the server", async () => {
  const router = renderApp("/games/card-lab/trash");
  expect(await screen.findByRole("heading", { name: "回收站" })).toBeDefined();
  expect((await rowOf("新手册")).getByText("册")).toBeDefined();
  expect((await rowOf("fire-21-1")).getByText("件")).toBeDefined();
  expect(queries[0]?.getAll("sort")).toEqual(["-deleted_at"]);

  fireEvent.mouseDown(screen.getByRole("combobox", { name: "种类" }));
  fireEvent.click(await screen.findByTitle("册"));
  await waitFor(() => expect(queries.at(-1)?.getAll("kind")).toEqual(["ALBUM"]));
  fireEvent.change(screen.getByRole("searchbox", { name: "搜索" }), { target: { value: "新手" } });
  fireEvent.keyDown(screen.getByRole("searchbox", { name: "搜索" }), { key: "Enter" });
  await waitFor(() => expect(queries.at(-1)?.get("q")).toBe("新手"));
  fireEvent.mouseDown(screen.getByRole("combobox", { name: "排序" }));
  fireEvent.click(await screen.findByTitle("最早删除"));
  await waitFor(() => expect(queries.at(-1)?.getAll("sort")).toEqual(["deleted_at"]));
  expect(screen.getByText("种类：册")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "清除全部" }));
  await waitFor(() => expect(router.state.location.search).toEqual({ sort: "deleted_at" }));
});

test("恢复 sends each entry's generation; the results list the refused entry and the album's emptied cells", async () => {
  renderApp("/games/card-lab/trash");
  for (const title of ["fire-21-1", "新手册", "combo-1"]) fireEvent.click((await rowOf(title)).getByRole("checkbox"));
  fireEvent.click((await bar()).getByRole("button", { name: /恢复/ }));
  await waitFor(() =>
    expect(restores).toEqual([
      {
        entries: [
          { kind: "ITEM", id: TRASH_ITEM.id, deletion_generation: 1 },
          { kind: "ALBUM", id: TRASH_ALBUM.id, deletion_generation: 2 },
          { kind: "ITEM", id: TRASH_SOURCELESS.id, deletion_generation: 1 },
        ],
      },
    ]),
  );
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText("成功 2 项，失败 1 项（仍保持选中）")).toBeDefined();
  expect(dialog.getByText("件「combo-1」")).toBeDefined();
  expect(dialog.getByText("来源还在回收站，先恢复来源")).toBeDefined();
  expect(dialog.getByText("册「新手册」")).toBeDefined();
  expect(await dialog.findByText(/清空了 1 格（件已不在素材库）：#2 第 2 关 · 第 2 格（件 000007）/)).toBeDefined();
  fireEvent.click(dialog.getByRole("button", { name: "知道了" }));
  // Only the refused entry stays selected.
  expect((await bar()).getByText("已选 1 项")).toBeDefined();
});

test("永久清除 runs only after the confirmation word is typed", async () => {
  renderApp("/games/card-lab/trash");
  fireEvent.click((await rowOf("fire-21-1")).getByRole("checkbox"));
  fireEvent.click((await bar()).getByRole("button", { name: /永久清除/ }));
  const dialog = within(await screen.findByRole("dialog"));
  const ok = dialog.getByRole("button", { name: "永久清除" });
  expect(ok.hasAttribute("disabled")).toBe(true);
  fireEvent.change(dialog.getByRole("textbox", { name: "确认文字" }), { target: { value: "永久" } });
  expect(ok.hasAttribute("disabled")).toBe(true);
  fireEvent.change(dialog.getByRole("textbox", { name: "确认文字" }), { target: { value: "永久清除" } });
  expect(ok.hasAttribute("disabled")).toBe(false);
  fireEvent.click(ok);
  await waitFor(() =>
    expect(purges).toEqual([{ entries: [{ kind: "ITEM", id: TRASH_ITEM.id, deletion_generation: 1 }] }]),
  );
  expect(await screen.findByText("成功 1 项")).toBeDefined();
});

test("a refused action is disabled with the entry's reason; a deleted item opens in the drawer", async () => {
  server.use(
    http.get("/api/games/card-lab/trash-entries", () =>
      HttpResponse.json({
        ...page([
          {
            ...TRASH_ITEM,
            actions: {
              restore: { allowed: false, reason_code: "TRASH_SOURCE_MISSING", reason: "来源还在回收站" },
              purge: { allowed: true },
            },
          },
        ]),
        page_size: 50,
      }),
    ),
  );
  const router = renderApp("/games/card-lab/trash");
  fireEvent.click((await rowOf("fire-21-1")).getByRole("checkbox"));
  const restore = (await bar()).getByRole("button", { name: /恢复/ });
  expect(restore.hasAttribute("disabled")).toBe(true);
  fireEvent.mouseEnter(restore.parentElement as HTMLElement);
  expect(await screen.findByText("来源还在回收站")).toBeDefined();
  fireEvent.click(screen.getByText("fire-21-1"));
  await waitFor(() => expect(router.state.location.search).toEqual({ open: `item:${TRASH_ITEM.id}` }));
});
