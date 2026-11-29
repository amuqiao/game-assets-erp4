import type { components } from "@erp4/api-types";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { beforeEach, expect, test } from "vitest";
import { ALBUM_ID, albumCells, albumHead, cellId, MIXED_FILL } from "./album-fixtures.ts";
import { page } from "./fixtures.ts";
import { CARD_LADDER, CARD_ROWS, itemId } from "./item-fixtures.ts";
import { server } from "./msw.ts";
import { PLAYABLE_ITEM, PLAYER_ORIGIN, PLAYERS, playShare } from "./play-fixtures.ts";
import { renderApp } from "./render.tsx";

const BASE = `/api/games/card-lab/albums/${ALBUM_ID}`;
/** The editor with cell 1 of slot 2 selected: it holds card 1 (`MIXED_FILL`). */
const FILLED = `/games/card-lab/albums/${ALBUM_ID}?cell=%22${cellId(1, 0)}%22`;
const EMPTY = `/games/card-lab/albums/${ALBUM_ID}?cell=%22${cellId(0, 0)}%22`;

let item: components["schemas"]["Item"] = PLAYABLE_ITEM;
const created: Record<string, unknown>[] = [];

beforeEach(() => {
  item = PLAYABLE_ITEM;
  created.length = 0;
  const head = albumHead(3);
  server.use(
    http.get(BASE, () => HttpResponse.json(head, { headers: { ETag: '"rev-1"' } })),
    http.get(`${BASE}/cells`, () => HttpResponse.json(albumCells(head, MIXED_FILL))),
    http.get("/api/games/card-lab/grade-ladders/card", () => HttpResponse.json(CARD_LADDER)),
    http.post(new RegExp(`${BASE}/candidates:search$`), () => HttpResponse.json({ ...page(CARD_ROWS), page_size: 5 })),
    http.get("/api/games/card-lab/players", () => HttpResponse.json(PLAYERS)),
    http.get("/api/games/card-lab/items/:id", () => HttpResponse.json(item)),
    http.post(/\/api\/games\/card-lab\/play-shares$/, async ({ request }) => {
      created.push((await request.json()) as Record<string, unknown>);
      return HttpResponse.json(playShare("PLAY", 1, false), { status: 201 });
    }),
  );
});

const panel = async () => within(await screen.findByRole("region", { name: "选中的格" }));

test("the selected cell's item can be played: a PLAY share opens in the play dialog", async () => {
  renderApp(FILLED);
  const view = await panel();
  const button = await view.findByRole("button", { name: /试玩/ });
  await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
  fireEvent.click(button);
  const frame = (await screen.findByTitle("试玩器：fire-21-1")) as HTMLIFrameElement;
  expect(frame.getAttribute("src")?.startsWith(PLAYER_ORIGIN)).toBe(true);
  expect(created).toEqual([{ item_id: itemId(1), player_id: "card_play", purpose: "PLAY", ttl_hours: 2 }]);
  expect(screen.getByText("试玩：fire-21-1")).toBeDefined();
});

test("an item its actions refuse to play shows the reason on hover", async () => {
  item = {
    ...PLAYABLE_ITEM,
    actions: { ...PLAYABLE_ITEM.actions, play: { allowed: false, reason: "件已删除，不能试玩" } },
  };
  renderApp(FILLED);
  const button = await (await panel()).findByRole("button", { name: /试玩/ });
  expect(button.hasAttribute("disabled")).toBe(true);
  fireEvent.mouseEnter(button.parentElement as HTMLElement);
  expect(await screen.findByText("件已删除，不能试玩")).toBeDefined();
  expect(created).toHaveLength(0);
});

test("an empty cell offers no 试玩", async () => {
  renderApp(EMPTY);
  const view = await panel();
  expect(await view.findByText("这一格还是空的")).toBeDefined();
  expect(view.queryByRole("button", { name: /试玩/ })).toBeNull();
});
