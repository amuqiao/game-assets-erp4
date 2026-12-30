// 册编辑器的规格与未满足列表（ADR-0042 §9，2b 块 8）：选中格的册位显示它的规格与算出的条件（只读）；未满足的格——清单里
// 已不存在的册位、件已不满足条件的格（`AlbumCells.problems`）、必填却空着的格——逐条列出原因，点一条定位到那一格。
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, expect, test } from "vitest";
import { slotRows } from "../src/pages/album-editor/model.ts";
import { unsatisfiedPlaces } from "../src/pages/album-editor/spec-panel.tsx";
import { ALBUM_ID, albumCells, albumHead, cardItem, cellId } from "./album-fixtures.ts";
import { page } from "./fixtures.ts";
import { CARD_LADDER, CARD_ROWS, itemId } from "./item-fixtures.ts";
import { server } from "./msw.ts";
import { renderApp } from "./render.tsx";

const BASE = `/api/games/card-lab/albums/${ALBUM_ID}`;
const EDITOR = `/games/card-lab/albums/${ALBUM_ID}`;

test("the selected slot shows its spec and computed conditions, and the unsatisfied cells are listed with reasons", async () => {
  const album = albumHead(3);
  const slots = album.slots.map((slot, index) => {
    if (index === 0)
      return { ...slot, spec: { layers: ["body"] }, conditions: [{ attribute: "frames", op: "EXISTS" as const }] };
    return index === 1 ? { ...slot, state: "STALE" as const } : slot;
  });
  const head = { ...album, slots };
  // Slot 0 full (its first cell no longer meets the conditions), slot 1 full, slot 2 empty.
  const cells = albumCells(head, (slot, position) => (slot < 2 ? slot * 10 + position + 1 : null), {}, [
    {
      slot_index: 0,
      cell_id: cellId(0, 0),
      code: "CELL_SPEC_MISMATCH",
      message: "册位「第 1 关」的格里的件不满足条件",
    },
    { slot_index: 1, code: "SLOT_STALE", message: "册位「第 2 关」已不在清单里" },
  ]);
  server.use(
    http.get(`/api/games/card-lab/items/${itemId(2)}`, () => HttpResponse.json(cardItem(2))),
    http.get(BASE, () => HttpResponse.json(head, { headers: { ETag: '"r"' } })),
    http.get(`${BASE}/cells`, () => HttpResponse.json(cells)),
    http.get("/api/games/card-lab/grade-ladders/card", () => HttpResponse.json(CARD_LADDER)),
    http.post(new RegExp(`${BASE}/candidates:search$`), () => HttpResponse.json({ ...page(CARD_ROWS), page_size: 5 })),
  );
  // jsdom lays nothing out and has no `scrollTo`.
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: () => undefined });
  const router = renderApp(`${EDITOR}?cell=${cellId(0, 1)}`);

  const spec = within(await screen.findByRole("region", { name: "册位的规格" }));
  expect(spec.getByText(/"layers"/)).toBeDefined();
  expect(within(spec.getByRole("list", { name: "册位的条件" })).getAllByRole("listitem")).toHaveLength(1);

  const list = within(await screen.findByRole("region", { name: "未满足的格" }));
  const lines = list.getAllByRole("listitem").map((li) => li.textContent);
  expect(lines).toEqual([
    "#1 第 1 关 · 第 1 格 册位「第 1 关」的格里的件不满足条件",
    "#2 第 2 关 册位「第 2 关」已不在清单里",
    "#3 第 3 关 · 第 1 格 必填的格还空着",
    "#3 第 3 关 · 第 2 格 必填的格还空着",
    "#3 第 3 关 · 第 3 格 必填的格还空着",
  ]);

  fireEvent.click(list.getByRole("button", { name: "#3 第 3 关 · 第 2 格" }));
  await waitFor(() => expect(router.state.location.search).toEqual({ cell: cellId(2, 1) }));
});

afterEach(() => Reflect.deleteProperty(HTMLElement.prototype, "scrollTo"));

test("empty optional positions stay visible without reporting a required gap", () => {
  const head = albumHead(2);
  const cells = albumCells(head).cells.filter((_, i) => i % 3 === 0);
  const rows = slotRows(head, cells, new Set(["第 1 关"]));
  expect(rows.map((row) => row.status)).toEqual(["omitted", "empty"]);
  expect(unsatisfiedPlaces(rows, [])).toMatchObject([{ slotIndex: 1, cellId: cellId(1, 0) }]);
  expect(unsatisfiedPlaces(rows, [{ slot_index: 0, code: "SLOT_STALE", message: "已失效" }])).toHaveLength(2);
});
