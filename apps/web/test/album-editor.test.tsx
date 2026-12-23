import type { components } from "@erp4/api-types";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, expect, test } from "vitest";
import { itemContentUrl } from "../src/lib/urls.ts";
import { OVERSCAN, ROW_HEIGHT } from "../src/pages/album-editor/slot-rows.tsx";
import {
  ALBUM_ID,
  albumCells,
  albumHead,
  CELLS_PER_SLOT,
  cardItem,
  cardSummary,
  cellId,
  MIXED_FILL,
  PUBLISHED_EDIT,
  slotId,
} from "./album-fixtures.ts";
import { page } from "./fixtures.ts";
import { CARD_ITEM, CARD_LAB_PRODUCTS, CARD_LADDER, CARD_ROWS, EMPTY_LADDER, itemId } from "./item-fixtures.ts";
import { problem, server } from "./msw.ts";
import { renderApp } from "./render.tsx";

type Schemas = components["schemas"];

const BASE = `/api/games/card-lab/albums/${ALBUM_ID}`;
// msw reads `:name` in a path as a parameter, so the custom methods are matched by regular expressions.
const action = (name: string) => new RegExp(`/api/games/card-lab/albums/${ALBUM_ID}:${name}$`);
const CANDIDATES = new RegExp(`/api/games/card-lab/albums/${ALBUM_ID}/candidates:search$`);
const EDITOR = `/games/card-lab/albums/${ALBUM_ID}`;

/** The page body's height in these tests: jsdom lays nothing out. */
const VIEW = 600;

interface Sent {
  readonly url: string;
  readonly ifMatch: string | null;
  readonly body: unknown;
}

/** The current answers and what the page sent, newest last. */
let head: { album: Schemas["Album"]; etag: string };
let cells: Schemas["AlbumCells"];
let cellReads = 0;
const writes: Sent[] = [];
const candidateQueries: Record<string, unknown>[] = [];
const scrolls: number[] = [];

const record = async (request: Request): Promise<Sent> => {
  const text = await request.text();
  const sent = { url: request.url, ifMatch: request.headers.get("If-Match"), body: text ? JSON.parse(text) : null };
  writes.push(sent);
  return sent;
};

const clientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
const scrollTo = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollTo");

beforeEach(() => {
  head = { album: albumHead(3), etag: '"rev-1"' };
  cells = albumCells(head.album, MIXED_FILL);
  cellReads = 0;
  writes.length = 0;
  candidateQueries.length = 0;
  scrolls.length = 0;
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute("data-page-body") ? VIEW : 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "scrollTo", {
    configurable: true,
    value(this: HTMLElement, options: ScrollToOptions) {
      const top = options.top ?? 0;
      scrolls.push(top);
      Object.defineProperty(this, "scrollTop", { configurable: true, writable: true, value: top });
      this.dispatchEvent(new Event("scroll"));
    },
  });
  server.use(
    http.get(`/api/games/card-lab/items/${itemId(1)}`, () => HttpResponse.json(cardItem(1))),
    http.get(`/api/games/card-lab/items/${itemId(11)}`, () => HttpResponse.json(cardItem(11))),
    http.get(BASE, () => HttpResponse.json(head.album, { headers: { ETag: head.etag } })),
    http.get(`${BASE}/cells`, () => {
      cellReads += 1;
      return HttpResponse.json(cells);
    }),
    http.get("/api/games/card-lab/grade-ladders/card", () => HttpResponse.json(CARD_LADDER)),
    http.post(CANDIDATES, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      candidateQueries.push(body);
      const rows = body.q === "water" ? CARD_ROWS.filter((row) => row.title.startsWith("water")) : CARD_ROWS;
      return HttpResponse.json({ ...page(rows), page_size: 5 });
    }),
  );
});

afterEach(() => {
  if (clientHeight) Object.defineProperty(HTMLElement.prototype, "clientHeight", clientHeight);
  if (scrollTo) Object.defineProperty(HTMLElement.prototype, "scrollTo", scrollTo);
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
});

const map = async () => within(await screen.findByRole("navigation", { name: "册位地图" }));
const rows = () => within(screen.getByRole("list", { name: "册位" }));
const panel = async () => within(await screen.findByRole("region", { name: "选中的格" }));

test("the map colours each slot by its fill and a click scrolls its row into view and selects its first cell", async () => {
  head = { album: albumHead(60), etag: '"rev-1"' };
  cells = albumCells(head.album, MIXED_FILL);
  const router = renderApp(EDITOR);
  const squares = await map();
  expect(squares.getByRole("button", { name: "#1 第 1 关：空 0/3" }).getAttribute("data-status")).toBe("empty");
  expect(squares.getByRole("button", { name: "#2 第 2 关：部分 1/3" }).getAttribute("data-status")).toBe("partial");
  expect(squares.getByRole("button", { name: "#3 第 3 关：满 3/3" }).getAttribute("data-status")).toBe("full");
  expect(squares.getByText("空 58")).toBeDefined();
  expect(rows().queryByRole("listitem", { name: "#40 第 40 关" })).toBeNull();

  fireEvent.click(squares.getByRole("button", { name: /^#40 / }));
  expect(scrolls.at(-1)).toBe(39 * ROW_HEIGHT);
  await waitFor(() => expect(router.state.location.search).toEqual({ cell: cellId(39, 0) }));
  expect(await rows().findByRole("listitem", { name: "#40 第 40 关" })).toBeDefined();
  expect((await panel()).getByText(/第 40 关 · 第 1 格/)).toBeDefined();
  expect(squares.getByRole("button", { name: /^#40 / }).getAttribute("aria-current")).toBe("true");
});

test("only the rows in view are rendered, however many slots the album has", async () => {
  head = { album: albumHead(200), etag: '"rev-1"' };
  cells = albumCells(head.album);
  renderApp(EDITOR);
  await map();
  const shown = rows().getAllByRole("listitem");
  expect(shown).toHaveLength(Math.ceil(VIEW / ROW_HEIGHT) + OVERSCAN);
  expect(shown[0]?.getAttribute("aria-label")).toBe("#1 第 1 关");
  expect(rows().queryByRole("listitem", { name: "#200 第 200 关" })).toBeNull();
  // Each rendered row shows its cells.
  expect(within(shown[0] as HTMLElement).getAllByRole("button")).toHaveLength(CELLS_PER_SLOT);
});

test("an empty cell's candidates come from A19 and are searchable; putting one in sends the expected empty item", async () => {
  server.use(
    http.post(action("set-cells"), async ({ request }) => {
      await record(request);
      return HttpResponse.json({ cells: [] });
    }),
  );
  renderApp(`${EDITOR}?cell=${cellId(0, 0)}`);
  const selected = await panel();
  expect(selected.getByText("这一格还是空的")).toBeDefined();
  expect(await selected.findByRole("listitem", { name: "fire-21-1" })).toBeDefined();
  expect(candidateQueries.at(-1)).toEqual({ product_id: "card", slot_id: slotId(0), page: 1, page_size: 5 });

  fireEvent.change(selected.getByRole("searchbox", { name: "搜索候选" }), { target: { value: "water" } });
  fireEvent.keyDown(selected.getByRole("searchbox", { name: "搜索候选" }), { key: "Enter", code: "Enter" });
  await waitFor(() =>
    expect(candidateQueries.at(-1)).toEqual({
      product_id: "card",
      slot_id: slotId(0),
      q: "water",
      page: 1,
      page_size: 5,
    }),
  );
  const water = await selected.findByRole("listitem", { name: "water-31-2" });
  await waitFor(() => expect(selected.queryByRole("listitem", { name: "fire-21-1" })).toBeNull());

  const reads = cellReads;
  fireEvent.click(within(water).getByRole("button", { name: /放\s?入$/ }));
  await screen.findByText("已放入");
  expect(writes).toHaveLength(1);
  expect(writes[0]?.body).toEqual({
    changes: [{ cell_id: cellId(0, 0), expected_item_id: null, item_id: itemId(2) }],
  });
  // The contract's optimistic check is per cell (`expected_item_id`); A12 takes no If-Match.
  expect(writes[0]?.ifMatch).toBeNull();
  await waitFor(() => expect(cellReads).toBeGreaterThan(reads));
});

test("a filled cell replaces its item or takes it out, each carrying the item it holds", async () => {
  server.use(
    http.post(action("set-cells"), async ({ request }) => {
      await record(request);
      return HttpResponse.json({ cells: [] });
    }),
  );
  renderApp(`${EDITOR}?cell=${cellId(2, 1)}`);
  const selected = await panel();
  expect(selected.getByText("card-11")).toBeDefined();
  const fire = await selected.findByRole("listitem", { name: "fire-21-1" });
  fireEvent.click(within(fire).getByRole("button", { name: /替\s?换$/ }));
  await screen.findByText("已替换");
  fireEvent.click(await selected.findByRole("button", { name: /移\s?出$/ }));
  await screen.findByText("已移出");
  expect(writes.map((sent) => sent.body)).toEqual([
    { changes: [{ cell_id: cellId(2, 1), expected_item_id: itemId(11), item_id: itemId(1) }] },
    { changes: [{ cell_id: cellId(2, 1), expected_item_id: itemId(11), item_id: null }] },
  ]);
});

test("a refused cell write lists each conflicting cell with its reason and rereads the cells", async () => {
  server.use(
    http.post(action("set-cells"), () =>
      HttpResponse.json(
        {
          type: "about:blank",
          title: "格已被修改",
          status: 409,
          code: "ALBUM_CELL_CONFLICT",
          request_id: "test-request",
          conflicts: [
            {
              cell_id: cellId(0, 0),
              reason_code: "ITEM_ALREADY_IN_ALBUM",
              expected_item_id: null,
              actual_item_id: null,
            },
          ],
        },
        { status: 409, headers: { "Content-Type": "application/problem+json" } },
      ),
    ),
  );
  renderApp(`${EDITOR}?cell=${cellId(0, 0)}`);
  const selected = await panel();
  const fire = await selected.findByRole("listitem", { name: "fire-21-1" });
  const reads = cellReads;
  fireEvent.click(within(fire).getByRole("button", { name: /放\s?入$/ }));
  expect(await selected.findByText("格已被修改")).toBeDefined();
  expect(selected.getByText("#1 第 1 关 · 第 1 格：件已在本册的其他格里")).toBeDefined();
  await waitFor(() => expect(cellReads).toBeGreaterThan(reads));
});

test("a 412 rereads the album, says so, keeps the selection, and the next write sends the new ETag", async () => {
  server.use(
    http.patch(BASE, async ({ request }) => {
      const sent = await record(request);
      if (sent.ifMatch !== head.etag) return problem(412, "PRECONDITION_FAILED", "册已被修改");
      head = { album: { ...head.album, name: (sent.body as { name: string }).name, revision: 3 }, etag: '"rev-3"' };
      return HttpResponse.json(head.album);
    }),
  );
  const router = renderApp(`${EDITOR}?cell=${cellId(1, 0)}`);
  await panel();
  // Somebody renamed the album meanwhile.
  head = { album: { ...head.album, name: "被别人改过", revision: 2 }, etag: '"rev-2"' };

  fireEvent.click(screen.getByRole("button", { name: /改\s?名$/ }));
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.change(dialog.getByRole("textbox", { name: "名称" }), { target: { value: "第一册" } });
  fireEvent.click(dialog.getByRole("button", { name: /保\s?存$/ }));
  expect(await screen.findByText("册已被修改，已刷新")).toBeDefined();
  expect(writes[0]?.ifMatch).toBe('"rev-1"');
  expect(writes[0]?.body).toEqual({ name: "第一册" });
  expect(await screen.findByRole("heading", { name: /被别人改过/ })).toBeDefined();
  expect(router.state.location.search).toEqual({ cell: cellId(1, 0) });
  expect((await panel()).getByText(/第 2 关 · 第 1 格/)).toBeDefined();

  fireEvent.click(dialog.getByRole("button", { name: /保\s?存$/ }));
  expect(await screen.findByText("已改名")).toBeDefined();
  expect(writes[1]?.ifMatch).toBe('"rev-2"');
  expect(await screen.findByRole("heading", { name: /第一册/ })).toBeDefined();
});

test("setting slots checks first, lists the items it would take out, and writes only on confirmation", async () => {
  server.use(
    http.post(action("set-slots"), async ({ request }) => {
      const sent = await record(request);
      if (new URL(sent.url).searchParams.get("validate_only") === "true")
        return HttpResponse.json({
          ok: true,
          removed: [0, 1, 2].map((position) => ({
            slot_id: slotId(2),
            cell_id: cellId(2, position),
            item: cardSummary(10 + position),
          })),
        });
      head = { album: albumHead(2, { revision: 2 }), etag: '"rev-2"' };
      cells = albumCells(head.album, MIXED_FILL);
      return HttpResponse.json(head.album);
    }),
  );
  renderApp(EDITOR);
  await map();
  fireEvent.click(screen.getByRole("button", { name: "设置册位" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getAllByRole("group")).toHaveLength(3);
  fireEvent.change(dialog.getByRole("spinbutton", { name: "册位数" }), { target: { value: "2" } });
  await waitFor(() => expect(dialog.getAllByRole("group")).toHaveLength(2));
  fireEvent.click(dialog.getByRole("button", { name: /检\s?查$/ }));

  const result = within(await dialog.findByRole("region", { name: "检查结果" }));
  expect(result.getByText("保存后将移出 3 件")).toBeDefined();
  const removed = within(result.getByRole("list", { name: "将移出的件" })).getAllByRole("listitem");
  expect(removed.map((entry) => entry.textContent)).toEqual([
    "card-10（#3 第 3 关）",
    "card-11（#3 第 3 关）",
    "card-12（#3 第 3 关）",
  ]);
  const slots = [0, 1].map((index) => ({
    id: slotId(index),
    name: `第 ${index + 1} 关`,
    requirements: [{ product_id: "card", count: CELLS_PER_SLOT }],
  }));
  expect(writes).toEqual([{ url: expect.stringContaining("validate_only=true"), ifMatch: null, body: { slots } }]);

  fireEvent.click(dialog.getByRole("button", { name: /确认保存/ }));
  expect(await screen.findByText("已保存册位")).toBeDefined();
  expect(writes[1]).toEqual({ url: expect.not.stringContaining("validate_only"), ifMatch: '"rev-1"', body: { slots } });
  await waitFor(() => expect(screen.queryByRole("button", { name: /^#3 / })).toBeNull());
});

test("publish and withdraw are disabled with the API's reason when actions refuse them", async () => {
  cells = albumCells(head.album, MIXED_FILL, {
    publish: { allowed: false, reason_code: "ALBUM_NOT_FULL", reason: "还有 5 格未填" },
  });
  renderApp(EDITOR);
  await map();
  const publish = screen.getByRole("button", { name: /发\s?布$/ });
  expect(publish).toHaveProperty("disabled", true);
  expect(screen.getByRole("button", { name: /撤\s?回$/ })).toHaveProperty("disabled", true);
  fireEvent.mouseEnter(publish.parentElement as HTMLElement);
  expect(await screen.findByText("还有 5 格未填")).toBeDefined();
});

test("publishing sends If-Match; the reread published album enables withdraw, which sends the new ETag", async () => {
  const publishedActions = { ...albumHead(3).actions, edit: PUBLISHED_EDIT, withdraw: { allowed: true } };
  server.use(
    http.post(action("publish"), async ({ request }) => {
      await record(request);
      head = { album: albumHead(3, { state: "PUBLISHED", revision: 2, actions: publishedActions }), etag: '"rev-2"' };
      cells = albumCells(head.album, () => 1, {
        publish: { allowed: false, reason_code: "ALBUM_PUBLISHED", reason: "册已发布" },
      });
      return HttpResponse.json(head.album);
    }),
    http.post(action("withdraw"), async ({ request }) => {
      await record(request);
      head = { album: albumHead(3, { revision: 3 }), etag: '"rev-3"' };
      cells = albumCells(head.album, () => 1, { publish: { allowed: true } });
      return HttpResponse.json(head.album);
    }),
  );
  cells = albumCells(head.album, () => 1, { publish: { allowed: true } });
  renderApp(EDITOR);
  await map();
  fireEvent.click(screen.getByRole("button", { name: /发\s?布$/ }));
  expect(await screen.findByText("已发布")).toBeDefined();
  expect(writes[0]?.ifMatch).toBe('"rev-1"');
  const withdraw = screen.getByRole("button", { name: /撤\s?回$/ });
  await waitFor(() => expect(withdraw).toHaveProperty("disabled", false));
  expect(screen.getByText("已锁定，复制为草稿后可编辑")).toBeDefined();
  expect(screen.queryByRole("button", { name: /发\s?布$/ })).toBeNull();
  expect(screen.queryByRole("button", { name: /改\s?名$/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "设置册位" })).toBeNull();

  fireEvent.click(withdraw);
  expect(await screen.findByText("已撤回为草稿")).toBeDefined();
  expect(writes[1]?.ifMatch).toBe('"rev-2"');
  await waitFor(() => expect(screen.getByRole("button", { name: /发\s?布$/ })).toHaveProperty("disabled", false));
});

test("a cell tile shows its item's whole name on hover (the tile cuts it short)", async () => {
  renderApp(EDITOR);
  await map();
  const tile = await rows().findByRole("button", { name: "第 1 格：card-1" });
  fireEvent.mouseEnter(tile);
  expect((await screen.findByRole("tooltip")).textContent).toBe("card-1");
});

test("a published cell previews its image separately from selection and links to the held item", async () => {
  head = {
    album: albumHead(3, { state: "PUBLISHED", actions: { ...head.album.actions, edit: PUBLISHED_EDIT } }),
    etag: '"rev-2"',
  };
  cells = albumCells(head.album, MIXED_FILL);
  const filled = cells.cells.find((cell) => cell.id === cellId(1, 0));
  if (filled === undefined) throw new Error("Missing the filled cell");
  filled.item = { ...cardSummary(1), thumbnail: { item_id: itemId(42) } };
  server.use(http.get(`/api/games/card-lab/items/${itemId(1)}`, () => HttpResponse.json(CARD_ITEM)));
  const router = renderApp(`${EDITOR}?cell=${cellId(0, 0)}`);
  await map();
  const slot = within(await rows().findByRole("listitem", { name: "#2 第 2 关" }));

  fireEvent.click(slot.getByRole("img", { name: "card-1" }));
  const preview = within(await screen.findByRole("dialog", { name: "card-1" }));
  expect(preview.getByRole("img", { name: "card-1" }).getAttribute("src")).toBe(itemContentUrl("card-lab", itemId(42)));
  expect(preview.getByRole("button", { name: "zoomIn" })).toBeDefined();
  expect(router.state.location.search).toEqual({ cell: cellId(0, 0) });
  fireEvent.click(preview.getByRole("button", { name: /close/i }));

  fireEvent.click(slot.getByRole("button", { name: "第 1 格：card-1" }));
  await waitFor(() => expect(router.state.location.search).toEqual({ cell: cellId(1, 0) }));
  const selected = await panel();
  const idLink = await selected.findByRole("link", { name: itemId(1) });
  expect(idLink.getAttribute("href")).toBe(`/games/card-lab/items/${itemId(1)}`);
  expect(selected.getByRole("button", { name: "复制资源 ID" })).toBeDefined();
});

test("the editor previews a replacement without applying it", async () => {
  server.use(
    http.post(action("set-cells"), async ({ request }) => {
      await record(request);
      return HttpResponse.json({
        cells: [],
        sources: [
          { cell_id: cellId(2, 1), role: "front", position: null, before_item_id: itemId(5), after_item_id: itemId(5) },
          { cell_id: cellId(2, 1), role: "back", position: null, before_item_id: itemId(6), after_item_id: itemId(7) },
        ],
      });
    }),
  );
  renderApp(`${EDITOR}?cell=${cellId(2, 1)}`);
  const selected = await panel();
  const candidate = await selected.findByRole("listitem", { name: "fire-21-1" });
  fireEvent.click(within(candidate).getByRole("button", { name: /预\s?演/ }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText("front · 复用")).toBeDefined();
  expect(dialog.getByText("back · 替换")).toBeDefined();
  expect(writes).toHaveLength(1);
  expect(new URL(writes[0]?.url ?? "").searchParams.get("validate_only")).toBe("true");
  expect(writes[0]?.body).toEqual({
    changes: [{ cell_id: cellId(2, 1), expected_item_id: itemId(11), item_id: itemId(1) }],
  });
});

test("contract slot configuration shows every output role and spec while preserving required positions", async () => {
  const digest = "c".repeat(64);
  head.album = albumHead(2, { exporter: "art.delivery", manifest: { pack: "art", digest, contract_digest: digest } });
  head.album.slots[0]!.name = "vehicle";
  head.album.slots[1]!.name = "reserve";
  cells = albumCells(head.album);
  server.use(
    http.get("/api/games/:gameId/exporters", () =>
      HttpResponse.json(
        page([
          {
            album_kind: "ASSETS",
            format: "art.delivery",
            title: "游戏美术",
            origin: "PLATFORM",
            description: "正式素材",
            contracts: [
              {
                id: "art",
                version: 2,
                digest,
                slots: [
                  {
                    name: "vehicle",
                    product_id: "card",
                    outputs: [
                      { role: "drive", key: "vehicle.drive", product_id: "card", spec: { width: 64, height: 64 } },
                      {
                        role: "portrait",
                        key: "vehicle.portrait",
                        product_id: "card",
                        spec: { width: 256, height: 256 },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ]),
      ),
    ),
  );
  renderApp(EDITOR);
  await map();
  fireEvent.click(screen.getByRole("button", { name: "设置册位" }));
  const dialog = within(await screen.findByRole("dialog"));
  const required = within(await dialog.findByRole("group", { name: "必需位置 vehicle" }));
  expect(required.getByText("vehicle.drive")).toBeDefined();
  expect(required.getByText("vehicle.portrait")).toBeDefined();
  expect(required.getByText(/256/)).toBeDefined();
  expect(required.queryByRole("textbox")).toBeNull();
  expect(dialog.getAllByRole("button", { name: "移除" })).toHaveLength(1);
  expect(dialog.getByText(/储备位置独立配置/)).toBeDefined();
});

test("level stages add independent names and quantities and retain the server's change preview", async () => {
  head.album = albumHead(2, { exporter: "campaign.play" });
  const first = head.album.slots[0];
  if (!first) throw Error("Missing initial stage");
  first.spec = { difficulty: "starter" };
  cells = albumCells(head.album);
  server.use(
    http.get("/api/games/:gameId/exporters", () =>
      HttpResponse.json(
        page([
          {
            album_kind: "LEVELS",
            format: "campaign.play",
            title: "运行包",
            description: "关卡",
            origin: "GAME",
            products: ["card"],
            release_formats: ["campaign.play", "campaign.proof"],
          },
        ]),
      ),
    ),
    http.post(action("set-slots"), async ({ request }) => {
      await record(request);
      return HttpResponse.json({ ok: true, removed: [] });
    }),
  );
  renderApp(EDITOR);
  await map();
  fireEvent.click(screen.getByRole("button", { name: "设置册位" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText("已登记规格（只读）")).toBeDefined();
  expect(dialog.getByText(/starter/)).toBeDefined();
  fireEvent.click(await dialog.findByRole("button", { name: "添加阶段" }));
  fireEvent.change(dialog.getByRole("textbox", { name: "#3 名称" }), { target: { value: "挑战阶段" } });
  fireEvent.change(dialog.getByRole("spinbutton", { name: "#3 数量" }), { target: { value: "7" } });
  fireEvent.click(dialog.getByRole("button", { name: /检\s*查/ }));
  expect(await dialog.findByText("不会移出任何件")).toBeDefined();
  expect(writes).toEqual([
    {
      url: expect.stringContaining("validate_only=true"),
      ifMatch: null,
      body: {
        slots: [
          ...head.album.slots.map(({ id, name, requirements }) => ({ id, name, requirements })),
          { name: "挑战阶段", requirements: [{ product_id: "card", count: 7 }] },
        ],
      },
    },
  ]);
  expect(dialog.getByRole("button", { name: "确认保存" })).toBeDefined();
});

test("slot requirements are edited through the product schema and submitted to the normal structure check", async () => {
  head.album.slots = head.album.slots.map((slot, index) => (index === 0 ? { ...slot, spec: { max_steps: 30 } } : slot));
  server.use(
    http.get("/api/games/card-lab/products", () =>
      HttpResponse.json(
        page(
          CARD_LAB_PRODUCTS.items.map((product) =>
            product.id !== "card"
              ? product
              : {
                  ...product,
                  slot_spec: {
                    schema: {
                      type: "object",
                      required: ["max_steps"],
                      properties: { max_steps: { type: "integer", minimum: 1, title: "步数上限" } },
                    },
                  },
                },
          ),
        ),
      ),
    ),
    http.post(action("set-slots"), async ({ request }) => {
      await record(request);
      return HttpResponse.json({ ok: true, removed: [] });
    }),
  );
  renderApp(EDITOR);
  await map();
  fireEvent.click(screen.getByRole("button", { name: "设置册位" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText("设置册位")).toBeDefined();
  fireEvent.click(await dialog.findByRole("button", { name: "编辑选件条件" }));
  const editorTitle = await screen.findByText("第 1 个册位的选件条件");
  const modal = editorTitle.closest<HTMLElement>('[role="dialog"]');
  if (!modal) throw new Error("Missing slot conditions dialog");
  const editor = within(modal);
  const field = editor.getByRole("spinbutton", { name: /步数上限/ });
  expect((field as HTMLInputElement).value).toBe("30");
  fireEvent.change(field, { target: { value: "12" } });
  fireEvent.click(editor.getByRole("button", { name: "保存条件" }));
  await waitFor(() => expect(screen.queryByText("第 1 个册位的选件条件")).toBeNull());
  fireEvent.click(dialog.getByRole("button", { name: /检\s?查$/ }));
  expect(await dialog.findByText("不会移出任何件")).toBeDefined();
  expect(writes[0]?.body).toMatchObject({ slots: [{ id: slotId(0), spec: { max_steps: 12 } }, {}, {}] });
});

test("review notes remain visible on published albums and list their exact sequence positions", async () => {
  head.album = albumHead(2, { state: "PUBLISHED" });
  cells = albumCells(head.album, () => 1);
  cells.review_album.notes = [
    { cell_id: cellId(0, 0), message: "未完成精测" },
    { cell_id: cellId(1, 1), message: "未完成精测" },
    { cell_id: cellId(1, 1), message: "需人工确认" },
  ];
  renderApp(EDITOR);
  const review = within(await screen.findByRole("region", { name: "审核提醒" }));
  expect(review.getByText("有 2 个位置需要留意")).toBeDefined();
  const group = review.getByText("未完成精测 · 2 个位置");
  expect(group.tagName).toBe("SUMMARY");
  fireEvent.click(group);
  expect(review.getByText("序号 1、5")).toBeDefined();
  expect(review.getByText("需人工确认 · 1 个位置")).toBeDefined();
  expect(await screen.findByText("已发布")).toBeDefined();
});

test("an album with no review notes adds no warning", async () => {
  renderApp(EDITOR);
  await map();
  expect(screen.queryByRole("region", { name: "审核提醒" })).toBeNull();
});

test("the inspector gives the space back to the rows when a selection is cleared", async () => {
  cells = albumCells(head.album, () => 1);
  renderApp(EDITOR);
  const slots = await map();
  expect(screen.queryByRole("complementary", { name: "册位检查" })).toBeNull();
  fireEvent.click(slots.getByRole("button", { name: /^#1 / }));
  await panel();
  fireEvent.click(screen.getByRole("button", { name: "取消选中" }));
  await waitFor(() => expect(screen.queryByRole("complementary", { name: "册位检查" })).toBeNull());
});

test("clearing the selection keeps the unfilled places visible", async () => {
  renderApp(EDITOR);
  const slots = await map();
  fireEvent.click(slots.getByRole("button", { name: /^#1 / }));
  await panel();
  fireEvent.click(screen.getByRole("button", { name: "取消选中" }));
  await waitFor(() => expect(screen.queryByRole("region", { name: "选中的格" })).toBeNull());
  expect(screen.getByRole("region", { name: "未满足的格" })).toBeDefined();
});

test("a locked album keeps inspection but never loads replacement candidates or offers edits", async () => {
  const album = albumHead(1, { state: "PUBLISHED", actions: { ...head.album.actions, edit: PUBLISHED_EDIT } });
  head = { album, etag: '"rev-2"' };
  cells = albumCells(album, () => 1);
  server.use(http.get("/api/games/card-lab/grade-ladders/card", () => HttpResponse.json(EMPTY_LADDER("card"))));
  renderApp(`${EDITOR}?cell=${cellId(0, 0)}`);
  const selected = await panel();
  expect(await selected.findByRole("link", { name: itemId(1) })).toBeDefined();
  expect(selected.queryByRole("searchbox", { name: "搜索候选" })).toBeNull();
  expect(selected.queryByRole("button", { name: /移\s?出/ })).toBeNull();
  expect(selected.queryByText("未分级")).toBeNull();
  expect(candidateQueries).toHaveLength(0);
});
