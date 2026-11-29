// Album races with real concurrent transactions (ADR-0026 §2): the global lock order items → album row → cells, and
// every multi-cell write taking the album row FOR UPDATE. A holder session keeps a conflicting row lock open so the
// requests under test queue up behind it and then race when it is released; a monitor session waits until the expected
// number of sessions are blocked (never by sleeping). No outcome may be a 500 (a deadlock would be one).
import { waitUntil } from "@erp4/testkit/jobs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import {
  type AlbumsHarness,
  call,
  cellsOf,
  createAlbum,
  createItems,
  etagOf,
  openAlbumsHarness,
  place,
} from "./albums-harness.ts";

let h: AlbumsHarness;
let holder: pg.Client;
let deleter: pg.Client;
let monitor: pg.Client;

beforeAll(async () => {
  h = await openAlbumsHarness({ poolMax: 16 });
});
afterAll(() => h.close());

beforeEach(async () => {
  holder = new pg.Client({ connectionString: h.testDb.url });
  deleter = new pg.Client({ connectionString: h.testDb.url });
  monitor = new pg.Client({ connectionString: h.testDb.url });
  await Promise.all([holder.connect(), deleter.connect(), monitor.connect()]);
});
afterEach(async () => {
  await Promise.all([holder.end(), deleter.end(), monitor.end()]);
});

/** Sessions of this database currently waiting for a lock. */
async function waiting(): Promise<number> {
  const { rows } = await monitor.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
  );
  return rows[0]?.n ?? 0;
}
const blocked = (what: string, n: number) => waitUntil(async () => (await waiting()) === n, 10_000, what);

/** Holds the album rows FOR UPDATE until `release`. */
async function holdAlbums(...ids: string[]) {
  await holder.query("BEGIN");
  await holder.query("SELECT id FROM albums.albums WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE", [ids]);
  return () => holder.query("ROLLBACK");
}

const swap = (albumId: string, [c1, c2]: [string, string], [a, b]: [string, string]) =>
  call(h, "POST", `/albums/${albumId}:set-cells`, {
    body: {
      changes: [
        { cell_id: c1, expected_item_id: a, item_id: b },
        { cell_id: c2, expected_item_id: b, item_id: a },
      ],
    },
  });

async function cardAlbum(name: string, count: number) {
  const album = await createAlbum(h, name, [{ name: "一", requirements: [{ product_id: "card", count }] }]);
  return { ...album, cells: (await cellsOf(h, album.id)).map((c) => c.id) };
}

test("the same swap twice at once: one wins, the other sees the changed cells (CELL_ITEM_CHANGED)", async () => {
  for (let round = 0; round < 3; round += 1) {
    const album = await cardAlbum(`同换-${round}`, 2);
    const [a, b] = (await createItems(h, "card", [{ name: "甲" }, { name: "乙" }])) as [string, string];
    const cells = album.cells as [string, string];
    await place(h, album.id, [
      [cells[0], a],
      [cells[1], b],
    ]);
    const release = await holdAlbums(album.id);
    const first = swap(album.id, cells, [a, b]);
    const second = swap(album.id, cells, [a, b]);
    await blocked("both swaps wait for the album row", 2);
    await release();
    const outcomes = await Promise.all([first, second]);
    expect(outcomes.map((o) => o.status).sort()).toEqual([200, 409]);
    const loser = outcomes.find((o) => o.status === 409);
    expect(loser?.body.conflicts.map((c: { reason_code: string }) => c.reason_code)).toEqual([
      "CELL_ITEM_CHANGED",
      "CELL_ITEM_CHANGED",
    ]);
    expect((await cellsOf(h, album.id)).map((c) => c.item?.id)).toEqual([b, a]);
  }
});

test("one item placed into two cells at once: one wins, the other is ITEM_ALREADY_IN_ALBUM, never a 500", async () => {
  for (let round = 0; round < 3; round += 1) {
    const album = await cardAlbum(`同件-${round}`, 2);
    const [z] = (await createItems(h, "card", [{ name: "争" }])) as [string];
    const release = await holdAlbums(album.id);
    const left = place(h, album.id, [[album.cells[0] as string, z]]);
    const right = place(h, album.id, [[album.cells[1] as string, z]]);
    await blocked("both placements wait for the album row", 2);
    await release();
    const outcomes = await Promise.all([left, right]);
    expect(outcomes.map((o) => o.status).sort()).toEqual([200, 409]);
    expect(outcomes.find((o) => o.status === 409)?.body.conflicts[0].reason_code).toBe("ITEM_ALREADY_IN_ALBUM");
    expect((await cellsOf(h, album.id)).filter((c) => c.item?.id === z)).toHaveLength(1);
  }
});

test("crossing swaps that do not overlap both succeed, in one album and across two (items in reverse order)", async () => {
  const album = await cardAlbum("不重叠", 4);
  const [a, b, c, d] = (await createItems(h, "card", [
    { name: "甲" },
    { name: "乙" },
    { name: "丙" },
    { name: "丁" },
  ])) as [string, string, string, string];
  const [c1, c2, c3, c4] = album.cells as [string, string, string, string];
  await place(h, album.id, [
    [c1, a],
    [c2, b],
    [c3, c],
    [c4, d],
  ]);
  const release = await holdAlbums(album.id);
  const left = swap(album.id, [c1, c2], [a, b]);
  const right = swap(album.id, [c3, c4], [c, d]);
  await blocked("both swaps wait", 2);
  await release();
  expect((await Promise.all([left, right])).map((o) => o.status)).toEqual([200, 200]);
  expect((await cellsOf(h, album.id)).map((cell) => cell.item?.id)).toEqual([b, a, d, c]);

  // Two albums, the same two items placed in opposite order: the items' share locks are taken in id order by both.
  const p = await cardAlbum("交叉甲", 2);
  const q = await cardAlbum("交叉乙", 2);
  const [x, y] = (await createItems(h, "card", [{ name: "叉一" }, { name: "叉二" }])) as [string, string];
  const releaseBoth = await holdAlbums(p.id, q.id);
  const intoP = place(h, p.id, [
    [p.cells[0] as string, x],
    [p.cells[1] as string, y],
  ]);
  const intoQ = place(h, q.id, [
    [q.cells[0] as string, y],
    [q.cells[1] as string, x],
  ]);
  await blocked("both placements wait for their album rows", 2);
  await releaseBoth();
  expect((await Promise.all([intoP, intoQ])).map((o) => o.status)).toEqual([200, 200]);
});

test("lockAlive against deleting an item: a placement waits for the deletion and then refuses the deleted item", async () => {
  const album = await cardAlbum("删件先", 1);
  const [item] = (await createItems(h, "card", [{ name: "将删" }])) as [string];
  await deleter.query("BEGIN");
  await deleter.query("SELECT id FROM items.items WHERE id = $1 FOR UPDATE", [item]);
  await deleter.query("UPDATE items.items SET deleted_at = now(), deletion_generation = 1 WHERE id = $1", [item]);
  const placing = place(h, album.id, [[album.cells[0] as string, item]]);
  await blocked("the placement waits for the deletion", 1);
  await deleter.query("COMMIT");
  const outcome = await placing;
  expect(outcome.status).toBe(409);
  expect(outcome.body.conflicts).toEqual([
    { cell_id: album.cells[0], reason_code: "ITEM_DELETED", expected_item_id: null, actual_item_id: null },
  ]);
});

test("lockAlive against deleting an item: a deletion waits while a placement holds the item (taken before the album)", async () => {
  const album = await cardAlbum("放置先", 1);
  const [item] = (await createItems(h, "card", [{ name: "被放" }])) as [string];
  const release = await holdAlbums(album.id);
  const placing = place(h, album.id, [[album.cells[0] as string, item]]);
  await blocked("the placement holds the item and waits for the album row", 1);
  await deleter.query("BEGIN");
  const deletion = deleter.query("SELECT id FROM items.items WHERE id = $1 FOR UPDATE", [item]);
  await blocked("the deletion waits for the placement's share lock", 2);
  await release();
  expect((await placing).status).toBe(200);
  await deletion;
  await deleter.query("ROLLBACK");
  expect((await cellsOf(h, album.id))[0]?.item?.id).toBe(item);
});

test("copy against deleting an item: the copy waits for the deletion and copies that cell empty", async () => {
  const source = await cardAlbum("复制删件先", 2);
  const [kept, doomed] = (await createItems(h, "card", [{ name: "留" }, { name: "删" }])) as [string, string];
  await place(h, source.id, [
    [source.cells[0] as string, kept],
    [source.cells[1] as string, doomed],
  ]);
  await deleter.query("BEGIN");
  await deleter.query("SELECT id FROM items.items WHERE id = $1 FOR UPDATE", [doomed]);
  await deleter.query("UPDATE items.items SET deleted_at = now(), deletion_generation = 1 WHERE id = $1", [doomed]);
  const copying = call(h, "POST", `/albums/${source.id}:copy`, { body: {} });
  await blocked("the copy waits for the deletion", 1);
  await deleter.query("COMMIT");
  const copied = await copying;
  expect(copied.status).toBe(201);
  expect((await cellsOf(h, copied.body.id)).map((c) => c.item?.id ?? null)).toEqual([kept, null]);
});

test("copy against deleting an item: a deletion waits while the copy holds the source's items", async () => {
  const source = await cardAlbum("复制先", 1);
  const [item] = (await createItems(h, "card", [{ name: "复制中" }])) as [string];
  await place(h, source.id, [[source.cells[0] as string, item]]);
  const release = await holdAlbums(source.id);
  const copying = call(h, "POST", `/albums/${source.id}:copy`, { body: { name: "副本" } });
  await blocked("the copy holds the item and waits for the source row", 1);
  await deleter.query("BEGIN");
  const deletion = deleter.query("SELECT id FROM items.items WHERE id = $1 FOR UPDATE", [item]);
  await blocked("the deletion waits for the copy", 2);
  await release();
  const copied = await copying;
  expect(copied.status).toBe(201);
  await deletion;
  await deleter.query("ROLLBACK");
  expect((await cellsOf(h, copied.body.id))[0]?.item?.id).toBe(item);
});

test("copy starts over when the source's cells change between reading and locking", async () => {
  const source = await cardAlbum("复制重来", 2);
  const [a, b] = (await createItems(h, "card", [{ name: "先" }, { name: "后" }])) as [string, string];
  await place(h, source.id, [[source.cells[0] as string, a]]);
  // The holder locks the source row and places b while the copy (which read only a) waits for its share lock.
  await holdAlbums(source.id);
  const copying = call(h, "POST", `/albums/${source.id}:copy`, { body: {} });
  await blocked("the copy waits for the source row", 1);
  await holder.query("UPDATE albums.cells SET item_id = $1 WHERE id = $2", [b, source.cells[1]]);
  await holder.query("COMMIT");
  const copied = await copying;
  expect(copied.status).toBe(201);
  expect((await cellsOf(h, copied.body.id)).map((c) => c.item?.id ?? null)).toEqual([a, b]);
});

test("publishing and :set-cells are serialised: an album is never published with an empty cell", async () => {
  for (let round = 0; round < 3; round += 1) {
    const album = await cardAlbum(`发布并发-${round}`, 2);
    const [a, b] = (await createItems(h, "card", [{ name: "甲" }, { name: "乙" }])) as [string, string];
    await place(h, album.id, [
      [album.cells[0] as string, a],
      [album.cells[1] as string, b],
    ]);
    const etag = await etagOf(h, album.id);
    const release = await holdAlbums(album.id);
    const clearing = call(h, "POST", `/albums/${album.id}:set-cells`, {
      body: { changes: [{ cell_id: album.cells[1], expected_item_id: b, item_id: null }] },
    });
    const publishing = call(h, "POST", `/albums/${album.id}:publish`, { ifMatch: etag });
    await blocked("both wait for the album row", 2);
    await release();
    const [cleared, published] = await Promise.all([clearing, publishing]);
    const head = await call(h, "GET", `/albums/${album.id}`);
    const items = (await cellsOf(h, album.id)).map((c) => c.item?.id ?? null);
    if (published.status === 200) {
      // Publish went first: the clear met a published album.
      expect(cleared.body).toMatchObject({ status: 409, code: "ALBUM_PUBLISHED" });
      expect(head.body.state).toBe("PUBLISHED");
      expect(items).toEqual([a, b]);
    } else {
      expect(cleared.status).toBe(200);
      expect(published.body).toMatchObject({ status: 409, code: "ALBUM_NOT_FULL" });
      expect(head.body.state).toBe("DRAFT");
      expect(items).toEqual([a, null]);
    }
  }
});

test(":set-slots shrinking and :set-cells at once: either order ends with the same album", async () => {
  for (let round = 0; round < 3; round += 1) {
    const album = await cardAlbum(`缩小并发-${round}`, 3);
    const [a, b] = (await createItems(h, "card", [{ name: "留" }, { name: "晚到" }])) as [string, string];
    await place(h, album.id, [[album.cells[0] as string, a]]);
    const etag = await etagOf(h, album.id);
    const release = await holdAlbums(album.id);
    const placing = place(h, album.id, [[album.cells[2] as string, b]]);
    const shrinking = call(h, "POST", `/albums/${album.id}:set-slots`, {
      body: { slots: [{ id: album.slots[0]?.id, name: "一", requirements: [{ product_id: "card", count: 1 }] }] },
      ifMatch: etag,
    });
    await blocked("both wait for the album row", 2);
    await release();
    const [placed, shrunk] = await Promise.all([placing, shrinking]);
    expect(shrunk.status).toBe(200);
    if (placed.status !== 200)
      expect(placed.body.conflicts).toEqual([
        { cell_id: album.cells[2], reason_code: "CELL_NOT_FOUND", expected_item_id: null, actual_item_id: null },
      ]);
    // Empty cells go first, then filled cells from the end: only the first cell with a remains.
    expect((await cellsOf(h, album.id)).map((c) => [c.id, c.item?.id ?? null])).toEqual([[album.cells[0], a]]);
  }
});
