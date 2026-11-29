// Deactivated products in albums (ADR-0023 §2, ADR-0026 §2): a product that left the code keeps its cells; `:set-slots`
// may keep or reduce its requirement but not add or increase it (422 PRODUCT_DEACTIVATED, also on creation); placing
// one of its items is a PRODUCT_DEACTIVATED conflict while clearing works; candidates are an empty page; copying is not
// affected. The product is registered by a first assembly and deactivated by the product sync of a second one.
import { afterAll, beforeAll, expect, test } from "vitest";
import {
  type AlbumsHarness,
  call,
  cellsOf,
  createAlbum,
  createItems,
  etagOf,
  openAlbumsHarness,
  place,
  shelfGame,
} from "./albums-harness.ts";

let h: AlbumsHarness;
let albumId: string;
let slotId: string;
let relicItems: string[];
let relicCells: string[];

beforeAll(async () => {
  const before = await openAlbumsHarness({ games: [shelfGame({ relic: true })] });
  const album = await createAlbum(before, "遗物册", [
    {
      name: "一",
      requirements: [
        { product_id: "relic", count: 3 },
        { product_id: "card", count: 1 },
      ],
    },
  ]);
  albumId = album.id;
  slotId = album.slots[0]?.id as string;
  relicItems = await createItems(before, "relic", [{ name: "旧一" }, { name: "旧二" }, { name: "旧三" }]);
  relicCells = (await cellsOf(before, album.id)).filter((c) => c.product_id === "relic").map((c) => c.id);
  await place(before, album.id, [[relicCells[0] as string, relicItems[0] as string]]);
  await before.close({ keepDatabase: true });
  h = await openAlbumsHarness({ games: [shelfGame({ relic: false })], testDb: before.testDb });
});
afterAll(() => h.close());

const setSlots = async (relic: number, extra: unknown[] = []) =>
  call(h, "POST", `/albums/${albumId}:set-slots?validate_only=true`, {
    body: {
      slots: [
        {
          id: slotId,
          name: "一",
          requirements: [
            ...(relic > 0 ? [{ product_id: "relic", count: relic }] : []),
            { product_id: "card", count: 1 },
          ],
        },
        ...extra,
      ],
    },
  });

test("the deactivated product's cells and items stay readable", async () => {
  const cells = await cellsOf(h, albumId);
  expect(cells.filter((c) => c.product_id === "relic").map((c) => c.item?.id ?? null)).toEqual([
    relicItems[0],
    null,
    null,
  ]);
  expect((await call(h, "GET", `/albums/${albumId}`)).body.slots[0].requirements).toEqual([
    { product_id: "card", count: 1 },
    { product_id: "relic", count: 3 },
  ]);
});

test(":set-slots keeps or reduces a deactivated requirement, refuses adding or increasing it", async () => {
  expect((await setSlots(3)).status).toBe(200);
  expect((await setSlots(1)).body).toEqual({ ok: true, removed: [] });
  expect((await setSlots(0)).body.removed.map((r: { item: { id: string } }) => r.item.id)).toEqual([relicItems[0]]);
  const increased = await setSlots(4);
  expect(increased.status).toBe(422);
  expect(increased.body).toMatchObject({
    code: "PRODUCT_DEACTIVATED",
    errors: [{ pointer: "/slots/0/requirements/0/product_id", code: "NOT_ALLOWED" }],
  });
  const added = await setSlots(3, [{ name: "新", requirements: [{ product_id: "relic", count: 1 }] }]);
  expect(added.body).toMatchObject({ status: 422, code: "PRODUCT_DEACTIVATED" });
  const created = await call(h, "POST", "/albums", {
    body: { name: "新册", slots: [{ name: "一", requirements: [{ product_id: "relic", count: 1 }] }] },
  });
  expect(created.body).toMatchObject({ status: 422, code: "PRODUCT_DEACTIVATED" });
});

test(":set-cells refuses placing the deactivated product's items and still clears its cells", async () => {
  const placing = await place(h, albumId, [[relicCells[1] as string, relicItems[1] as string]]);
  expect(placing.status).toBe(409);
  expect(placing.body.conflicts).toEqual([
    { cell_id: relicCells[1], reason_code: "PRODUCT_DEACTIVATED", expected_item_id: null, actual_item_id: null },
  ]);
  const clearing = await call(h, "POST", `/albums/${albumId}:set-cells`, {
    body: { changes: [{ cell_id: relicCells[0], expected_item_id: relicItems[0], item_id: null }] },
  });
  expect(clearing.status).toBe(200);
  expect(clearing.body.cells[0].item).toBeNull();
  // Put it back for the copy below (a direct write: the rules no longer allow placing it).
  await h.sql.query("UPDATE albums.cells SET item_id = $1 WHERE id = $2", [relicItems[0], relicCells[0]]);
});

test("candidates of a deactivated product are an empty page; copying keeps its cells and items", async () => {
  const candidates = await call(h, "POST", `/albums/${albumId}/candidates:search`, { body: { product_id: "relic" } });
  expect(candidates.status).toBe(200);
  expect(candidates.body).toEqual({ items: [], total: 0, page: 1, page_size: 50 });
  const copied = await call(h, "POST", `/albums/${albumId}:copy`, { body: {} });
  expect(copied.status).toBe(201);
  expect(
    (await cellsOf(h, copied.body.id)).filter((c) => c.product_id === "relic").map((c) => c.item?.id ?? null),
  ).toEqual([relicItems[0], null, null]);
});

test("reducing a deactivated requirement for real removes its empty cells first", async () => {
  const written = await call(h, "POST", `/albums/${albumId}:set-slots`, {
    body: {
      slots: [
        {
          id: slotId,
          name: "一",
          requirements: [
            { product_id: "card", count: 1 },
            { product_id: "relic", count: 1 },
          ],
        },
      ],
    },
    ifMatch: await etagOf(h, albumId),
  });
  expect(written.status).toBe(200);
  expect(
    (await cellsOf(h, albumId)).filter((c) => c.product_id === "relic").map((c) => [c.id, c.item?.id ?? null]),
  ).toEqual([[relicCells[0], relicItems[0]]]);
});
