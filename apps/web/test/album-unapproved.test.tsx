// 册里含未采用素材：提示涉及的格，一键移除只清这些格，就地采用提交读到的审核版本，已发布的册不能移除。
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, expect, test } from "vitest";
import { ALBUM_ID, albumCells, albumHead, cellId, PUBLISHED_EDIT } from "./album-fixtures.ts";
import { page } from "./fixtures.ts";
import { CARD_LADDER, CARD_ROWS, itemId } from "./item-fixtures.ts";
import { server } from "./msw.ts";
import { renderApp } from "./render.tsx";

const BASE = `/api/games/card-lab/albums/${ALBUM_ID}`;
const EDITOR = `/games/card-lab/albums/${ALBUM_ID}`;
const ART = itemId(90);
const problems = [0, 1].map((position) => ({
  slot_index: 0,
  cell_id: cellId(0, position),
  code: "ITEM_NOT_APPROVED",
  message: "格里的件引用了未采用的素材",
  unapproved_item_ids: [ART],
}));
let head = albumHead(1);
let approved = false;
const reviews: unknown[] = [];
const cleared: unknown[] = [];

beforeEach(() => {
  head = albumHead(1);
  approved = false;
  reviews.length = 0;
  cleared.length = 0;
  // jsdom 没有布局，也没有 scrollTo。
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: () => undefined });
  const source = CARD_ROWS[0];
  if (!source) throw new Error("Missing card fixture");
  server.use(
    http.get(BASE, () => HttpResponse.json(head, { headers: { ETag: '"r"' } })),
    http.get(`${BASE}/cells`, () =>
      HttpResponse.json(albumCells(head, (_, position) => position + 1, {}, approved ? [] : problems)),
    ),
    http.get("/api/games/card-lab/grade-ladders/card", () => HttpResponse.json(CARD_LADDER)),
    http.post(/\/api\/games\/card-lab\/items:search$/, () =>
      HttpResponse.json(
        page([
          {
            ...source,
            id: ART,
            title: "望月兔",
            review: { status: "REJECTED", revision: 3, note: "眼睛丢失", tags: [] },
            actions: { ...source.actions, review: { allowed: true } },
          },
        ]),
      ),
    ),
    http.put(`/api/games/card-lab/items/${ART}/review`, async ({ request }) => {
      reviews.push(await request.json());
      approved = true;
      return new HttpResponse(null, { status: 204 });
    }),
    http.post(new RegExp(`${BASE}:set-cells$`), async ({ request }) => {
      cleared.push(await request.json());
      return HttpResponse.json({ cells: [], sources: [] });
    }),
  );
});
afterEach(() => Reflect.deleteProperty(HTMLElement.prototype, "scrollTo"));

test("one click clears exactly the cells with unapproved items", async () => {
  renderApp(EDITOR);
  expect(await screen.findByText("2 格含未采用的素材")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "一键移除" }));
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.click(dialog.getByRole("button", { name: /移\s*除/ }));
  await waitFor(() =>
    expect(cleared).toEqual([
      {
        changes: [0, 1].map((position) => ({
          cell_id: cellId(0, position),
          expected_item_id: itemId(position + 1),
          item_id: null,
        })),
      },
    ]),
  );
});

test("adopting the shared picture in place submits its revision and clears the notice", async () => {
  renderApp(EDITOR);
  fireEvent.click(await screen.findByRole("button", { name: "采用素材" }));
  const list = within(await screen.findByRole("list", { name: "未采用的素材" }));
  expect(list.getByText("眼睛丢失")).toBeDefined();
  fireEvent.click(list.getByRole("button", { name: /采\s*用/ }));
  await waitFor(() => expect(reviews).toEqual([{ status: "APPROVED", revision: 3, tags: [] }]));
  expect(await screen.findByText("都已采用。")).toBeDefined();
  await waitFor(() => expect(screen.queryByText("2 格含未采用的素材")).toBeNull());
});

test("a published album is marked but its cells cannot be removed", async () => {
  const draft = albumHead(1);
  head = { ...draft, state: "PUBLISHED", actions: { ...draft.actions, edit: PUBLISHED_EDIT } };
  renderApp(EDITOR);
  expect(await screen.findByText(/已发布的内容不变/)).toBeDefined();
  expect(screen.getByRole("button", { name: "一键移除" })).toHaveProperty("disabled", true);
});
