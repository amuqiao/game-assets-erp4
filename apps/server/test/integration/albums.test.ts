// Albums through HTTP on PostgreSQL (ADR-0026, ADR-0040 A1–A12, A18, A19): head and ETag, rename, structure change and
// its preview from the same function, publishing, withdrawing, copying, deleting (ALBUM_DELETED first), cells and
// their actions, the list with fill and cover, placements, candidates, `:set-cells` (swap in one request, uniqueness
// on the whole album as a 409, every conflict at once), audit records and the items reference checker.
import { afterAll, beforeAll, expect, test } from "vitest";
import {
  type AlbumsHarness,
  type CreatedAlbum,
  call,
  cellsOf,
  createAlbum,
  createItems,
  etagOf,
  openAlbumsHarness,
  place,
} from "./albums-harness.ts";

let h: AlbumsHarness;
beforeAll(async () => {
  h = await openAlbumsHarness();
});
afterAll(() => h.close());

const auditActions = async (albumId: string) =>
  (
    await h.sql.query<{ action: string }>(
      "SELECT action FROM audit.records WHERE object_kind = 'ALBUM' AND object_id = $1 ORDER BY created_at, id",
      [albumId],
    )
  ).rows.map((r) => r.action);

test("A2 / A3: a new draft with its cells; the head carries an ETag and actions; requirements read back sorted", async () => {
  const created = await call(h, "POST", "/albums", {
    body: {
      name: "第一册",
      exporter: "zip",
      slots: [
        {
          name: "第 1 位",
          requirements: [
            { product_id: "deck", count: 1 },
            { product_id: "card", count: 2 },
          ],
        },
        { name: "空位", requirements: [] },
      ],
    },
  });
  expect(created.status).toBe(201);
  expect(created.etag).toMatch(/^".+"$/);
  expect(created.body).toMatchObject({
    name: "第一册",
    state: "DRAFT",
    revision: 0,
    published_at: null,
    deleted_at: null,
    actions: {
      edit: { allowed: true },
      withdraw: { allowed: false, reason_code: "ALBUM_NOT_PUBLISHED" },
      allocate: { allowed: true },
      copy: { allowed: true },
      delete: { allowed: true },
    },
  });
  expect(created.body.slots.map((s: { requirements: unknown }) => s.requirements)).toEqual([
    [
      { product_id: "card", count: 2 },
      { product_id: "deck", count: 1 },
    ],
    [],
  ]);
  const read = await call(h, "GET", `/albums/${created.body.id}`);
  expect(read.etag).toBe(created.etag);
  expect(read.body).toEqual(created.body);
  const cells = await cellsOf(h, created.body.id);
  expect(cells.map((c) => [c.product_id, c.item])).toEqual([
    ["card", null],
    ["card", null],
    ["deck", null],
  ]);
  expect(await auditActions(created.body.id)).toEqual(["ALBUM_CREATE"]);
  expect((await call(h, "GET", "/albums/not-a-uuid")).status).toBe(404);
});

test("A2 refuses invalid structures with the right code: 422 duplicates and count, unknown product, limits", async () => {
  const create = (requirements: unknown[]) =>
    call(h, "POST", "/albums", { body: { name: "坏", exporter: "zip", slots: [{ name: "位", requirements }] } });
  const duplicate = await create([
    { product_id: "card", count: 1 },
    { product_id: "card", count: 0 },
  ]);
  expect(duplicate.status).toBe(422);
  expect(duplicate.body).toMatchObject({
    code: "VALIDATION_FAILED",
    errors: [
      { pointer: "/slots/0/requirements/1/product_id", code: "DUPLICATE" },
      { pointer: "/slots/0/requirements/1/count", code: "OUT_OF_RANGE" },
    ],
  });
  expect((await create([{ product_id: "ghost", count: 1 }])).body).toMatchObject({
    status: 422,
    code: "PRODUCT_NOT_FOUND",
  });
  expect((await create([{ product_id: "card", count: 5001 }])).body).toMatchObject({
    status: 422,
    code: "ALBUM_LIMIT_EXCEEDED",
  });
});

test("A4 renames a draft: 428 without If-Match, 412 with a stale one, revision +1 and a new ETag", async () => {
  const album = await createAlbum(h, "旧名", []);
  expect((await call(h, "PATCH", `/albums/${album.id}`, { body: { name: "新名" } })).status).toBe(428);
  expect((await call(h, "PATCH", `/albums/${album.id}`, { body: { name: "新名" }, ifMatch: '"stale"' })).status).toBe(
    412,
  );
  const renamed = await call(h, "PATCH", `/albums/${album.id}`, { body: { name: "新名" }, ifMatch: album.etag });
  expect(renamed.status).toBe(200);
  expect(renamed.body).toMatchObject({ name: "新名", revision: 1 });
  expect(renamed.etag).not.toBe(album.etag);
  // The old tag no longer matches.
  expect((await call(h, "PATCH", `/albums/${album.id}`, { body: { name: "再改" }, ifMatch: album.etag })).status).toBe(
    412,
  );
  expect(await auditActions(album.id)).toEqual(["ALBUM_CREATE", "ALBUM_RENAME"]);
});

test("A6: the preview lists what the real request removes (same function); kept ids keep their items", async () => {
  const album = await createAlbum(h, "改结构", [
    { name: "一", requirements: [{ product_id: "card", count: 4 }] },
    { name: "二", requirements: [{ product_id: "deck", count: 1 }] },
  ]);
  const [c1, c2, c3] = await createItems(h, "card", [{ name: "甲" }, { name: "乙" }, { name: "丙" }]);
  const [d1] = await createItems(h, "deck", [{ name: "组" }]);
  const cells = await cellsOf(h, album.id);
  // Card cells: filled, empty, filled, filled.
  expect(
    (
      await place(h, album.id, [
        [cells[0]?.id as string, c1 as string],
        [cells[2]?.id as string, c2 as string],
        [cells[3]?.id as string, c3 as string],
        [cells[4]?.id as string, d1 as string],
      ])
    ).status,
  ).toBe(200);
  const placed = await cellsOf(h, album.id);
  const [s1, s2] = album.slots as [CreatedAlbum["slots"][number], CreatedAlbum["slots"][number]];
  // Shrink card to 2 (the empty cell, then the last filled cell go), drop slot two, add a new slot.
  const body = {
    slots: [
      { name: "新位", requirements: [{ product_id: "deck", count: 1 }] },
      { id: s1.id, name: "一改", requirements: [{ product_id: "card", count: 2 }] },
    ],
  };
  const preview = await call(h, "POST", `/albums/${album.id}:set-slots?validate_only=true`, { body });
  expect(preview.status).toBe(200);
  expect(preview.body.ok).toBe(true);
  const removed = preview.body.removed.map((r: { cell_id: string; slot_id: string; item: { id: string } }) => [
    r.cell_id,
    r.slot_id,
    r.item.id,
  ]);
  expect(removed).toEqual([
    [cells[3]?.id, s1.id, c3],
    [cells[4]?.id, s2.id, d1],
  ]);
  // The preview wrote nothing.
  expect(await etagOf(h, album.id)).toBe(album.etag);
  expect(await cellsOf(h, album.id)).toEqual(placed);

  expect((await call(h, "POST", `/albums/${album.id}:set-slots`, { body })).status).toBe(428);
  const written = await call(h, "POST", `/albums/${album.id}:set-slots`, { body, ifMatch: album.etag });
  expect(written.status).toBe(200);
  expect(written.body.revision).toBe(1);
  expect(written.body.slots.map((s: { id: string; name: string }) => s.name)).toEqual(["新位", "一改"]);
  expect(written.body.slots[1].id).toBe(s1.id);
  const after = await cellsOf(h, album.id);
  expect(after.map((c) => [c.slot_id === s1.id ? "s1" : "new", c.product_id, c.item?.id ?? null])).toEqual([
    ["new", "deck", null],
    ["s1", "card", c1],
    ["s1", "card", c2],
  ]);
  // Kept cells keep their ids.
  expect(after[1]?.id).toBe(cells[0]?.id);
  expect(after[2]?.id).toBe(cells[2]?.id);
  // An unknown slot id and a stale ETag.
  const unknown = await call(h, "POST", `/albums/${album.id}:set-slots`, {
    body: { slots: [{ id: s2.id, name: "已删", requirements: [] }] },
    ifMatch: written.etag as string,
  });
  expect(unknown.status).toBe(422);
  expect(unknown.body).toMatchObject({ code: "ALBUM_SLOT_NOT_FOUND", errors: [{ pointer: "/slots/0/id" }] });
  expect((await call(h, "POST", `/albums/${album.id}:set-slots`, { body, ifMatch: album.etag })).status).toBe(412);
});

test("A8 / A9: only a full draft is published; published albums are read-only until withdrawn", async () => {
  const album = await createAlbum(h, "发布", [{ name: "一", requirements: [{ product_id: "card", count: 2 }] }]);
  const [i1, i2] = await createItems(h, "card", [{ name: "一" }, { name: "二" }]);
  const cells = await cellsOf(h, album.id);
  await place(h, album.id, [[cells[0]?.id as string, i1 as string]]);
  const cellsView = await call(h, "GET", `/albums/${album.id}/cells`);
  expect(cellsView.body.actions).toEqual({
    publish: { allowed: false, reason_code: "ALBUM_NOT_FULL", reason: "还有 1 格未填" },
    export: { allowed: false, reason_code: "ALBUM_NOT_PUBLISHED", reason: "册不是已发布状态" },
  });
  // Placing does not change the revision, so the ETag still matches.
  expect(await etagOf(h, album.id)).toBe(album.etag);
  const notFull = await call(h, "POST", `/albums/${album.id}:publish`, { ifMatch: album.etag });
  expect(notFull.status).toBe(409);
  expect(notFull.body).toMatchObject({ code: "ALBUM_NOT_FULL", detail: "还有 1 格未填" });
  await place(h, album.id, [[cells[1]?.id as string, i2 as string]]);
  const published = await call(h, "POST", `/albums/${album.id}:publish`, { ifMatch: album.etag });
  expect(published.status).toBe(200);
  expect(published.body).toMatchObject({
    state: "PUBLISHED",
    revision: 1,
    actions: { edit: { allowed: false, reason_code: "ALBUM_PUBLISHED" }, withdraw: { allowed: true } },
  });
  expect(published.body.published_at).not.toBeNull();
  expect((await call(h, "GET", `/albums/${album.id}/cells`)).body.actions).toEqual({
    publish: { allowed: false, reason_code: "ALBUM_PUBLISHED", reason: "册已发布" },
    export: { allowed: true },
  });
  const etag = published.etag as string;
  expect((await call(h, "PATCH", `/albums/${album.id}`, { body: { name: "改" }, ifMatch: etag })).body.code).toBe(
    "ALBUM_PUBLISHED",
  );
  const clear = await call(h, "POST", `/albums/${album.id}:set-cells`, {
    body: { changes: [{ cell_id: cells[0]?.id, expected_item_id: i1, item_id: null }] },
  });
  expect(clear).toMatchObject({ status: 409, body: { code: "ALBUM_PUBLISHED" } });
  expect((await call(h, "POST", `/albums/${album.id}:publish`, { ifMatch: etag })).body.code).toBe("ALBUM_PUBLISHED");
  const withdrawn = await call(h, "POST", `/albums/${album.id}:withdraw`, { ifMatch: etag });
  expect(withdrawn.body).toMatchObject({ state: "DRAFT", revision: 2, published_at: null });
  expect(
    (await call(h, "POST", `/albums/${album.id}:withdraw`, { ifMatch: withdrawn.etag as string })).body,
  ).toMatchObject({ status: 409, code: "ALBUM_NOT_PUBLISHED" });
  const empty = await createAlbum(h, "无格", []);
  expect((await call(h, "POST", `/albums/${empty.id}:publish`, { ifMatch: empty.etag })).body).toMatchObject({
    code: "ALBUM_NOT_FULL",
    detail: "册没有格",
  });
  expect(await auditActions(album.id)).toEqual([
    "ALBUM_CREATE",
    "ALBUM_SET_CELLS",
    "ALBUM_SET_CELLS",
    "ALBUM_PUBLISH",
    "ALBUM_WITHDRAW",
  ]);
});

test("A10 copies structure and items into a new draft with new ids; the source is untouched", async () => {
  const source = await createAlbum(h, "源", [
    { name: "一", requirements: [{ product_id: "card", count: 2 }] },
    { name: "二", requirements: [{ product_id: "deck", count: 1 }] },
  ]);
  const [i1] = await createItems(h, "card", [{ name: "复" }]);
  const cells = await cellsOf(h, source.id);
  await place(h, source.id, [[cells[1]?.id as string, i1 as string]]);
  const copied = await call(h, "POST", `/albums/${source.id}:copy`, { body: {} });
  expect(copied.status).toBe(201);
  expect(copied.body).toMatchObject({ name: "源 副本", state: "DRAFT", revision: 0 });
  expect(copied.body.id).not.toBe(source.id);
  expect(copied.body.slots.map((s: { name: string; requirements: unknown }) => [s.name, s.requirements])).toEqual(
    source.slots.map((s) => [s.name, s.requirements]),
  );
  expect(copied.body.slots.map((s: { id: string }) => s.id)).not.toContain(source.slots[0]?.id);
  const copiedCells = await cellsOf(h, copied.body.id);
  expect(copiedCells.map((c) => [c.product_id, c.item?.id ?? null])).toEqual([
    ["card", null],
    ["card", i1],
    ["deck", null],
  ]);
  expect(copiedCells.map((c) => c.id)).not.toContain(cells[0]?.id);
  const named = await call(h, "POST", `/albums/${source.id}:copy`, { body: { name: "指定名" } });
  expect(named.body.name).toBe("指定名");
  expect(await auditActions(copied.body.id)).toEqual(["ALBUM_COPY"]);
});

test("A7: a deleted album stays readable, refuses every write with ALBUM_DELETED first, and leaves lists", async () => {
  const album = await createAlbum(h, "将删", [{ name: "一", requirements: [{ product_id: "card", count: 1 }] }]);
  const [item] = await createItems(h, "card", [{ name: "删册里的件" }]);
  const cells = await cellsOf(h, album.id);
  await place(h, album.id, [[cells[0]?.id as string, item as string]]);
  expect((await call(h, "GET", `/album-placements?item_id=${item}`)).body.total).toBe(1);
  expect((await call(h, "DELETE", `/albums/${album.id}`)).status).toBe(428);
  const deleted = await h.app.inject({
    method: "DELETE",
    url: `/api/games/shelf/albums/${album.id}`,
    headers: { host: "127.0.0.1:5401", "x-client": "CLI", "if-match": album.etag },
  });
  expect(deleted.statusCode).toBe(204);
  const head = await call(h, "GET", `/albums/${album.id}`);
  expect(head.body).toMatchObject({
    revision: 1,
    actions: {
      edit: { reason_code: "ALBUM_DELETED" },
      withdraw: { reason_code: "ALBUM_DELETED" },
      allocate: { reason_code: "ALBUM_DELETED" },
      copy: { reason_code: "ALBUM_DELETED" },
      delete: { reason_code: "ALBUM_DELETED" },
    },
  });
  expect(head.body.deleted_at).not.toBeNull();
  // Deleted wins over a missing or stale If-Match and over every other rule.
  for (const [method, path, body] of [
    ["PATCH", "", { name: "x" }],
    ["DELETE", "", undefined],
    ["POST", ":set-slots", { slots: [] }],
    ["POST", ":publish", undefined],
    ["POST", ":withdraw", undefined],
    ["POST", ":copy", {}],
    ["POST", ":set-cells", { changes: [{ cell_id: cells[0]?.id, expected_item_id: "wrong", item_id: null }] }],
  ] as const) {
    const refused = await call(h, method, `/albums/${album.id}${path}`, { body, ifMatch: '"stale"' });
    expect(refused.body, `${method} ${path}`).toMatchObject({ status: 409, code: "ALBUM_DELETED" });
  }
  const cellsView = await call(h, "GET", `/albums/${album.id}/cells`);
  expect(cellsView.body.actions.publish.reason_code).toBe("ALBUM_DELETED");
  expect(cellsView.body.actions.export.reason_code).toBe("ALBUM_DELETED");
  expect((await call(h, "GET", "/albums?page_size=200")).body.items.map((r: { id: string }) => r.id)).not.toContain(
    album.id,
  );
  expect((await call(h, "GET", `/album-placements?item_id=${item}`)).body.total).toBe(0);
  expect(await h.database.transaction((tx) => h.holders.check(tx, [item as string]))).toEqual([]);
});

test("A1 lists albums with fill, cover (first filled cell in album order) and filters; sorts are stable", async () => {
  const tag = `列表-${Date.now()}`;
  const empty = await createAlbum(h, `${tag}-空`, []);
  const partial = await createAlbum(h, `${tag}-部分`, [
    { name: "一", requirements: [{ product_id: "card", count: 1 }] },
    { name: "二", requirements: [{ product_id: "card", count: 1 }] },
  ]);
  const full = await createAlbum(h, `${tag}-满`, [{ name: "一", requirements: [{ product_id: "deck", count: 1 }] }]);
  const [c1] = await createItems(h, "card", [{ name: "封" }]);
  const [d1] = await createItems(h, "deck", [{ name: "满" }]);
  const partialCells = await cellsOf(h, partial.id);
  // Only the second slot's cell is filled: it is the cover.
  await place(h, partial.id, [[partialCells[1]?.id as string, c1 as string]]);
  await place(h, full.id, [[(await cellsOf(h, full.id))[0]?.id as string, d1 as string]]);
  await call(h, "POST", `/albums/${full.id}:publish`, { ifMatch: full.etag });

  const subset = await call(h, "GET", `/albums?id=${empty.id}&id=${full.id}&id=${crypto.randomUUID()}`);
  expect(subset.status).toBe(200);
  expect(subset.body.total).toBe(2);
  expect(subset.body.items.map((row: { id: string }) => row.id).sort()).toEqual([empty.id, full.id].sort());
  const list = await call(h, "GET", `/albums?q=${encodeURIComponent(tag)}&sort=name`);
  expect(list.status).toBe(200);
  expect(list.body.total).toBe(3);
  const rows = Object.fromEntries(list.body.items.map((r: { id: string }) => [r.id, r]));
  expect(rows[empty.id]).toMatchObject({ slot_count: 0, fill: { cell_count: 0, filled_count: 0 }, cover: null });
  expect(rows[partial.id]).toMatchObject({
    slot_count: 2,
    fill: { cell_count: 2, filled_count: 1 },
    cover: { item_id: c1 },
    actions: { copy: { allowed: true }, delete: { allowed: true } },
  });
  expect(rows[full.id]).toMatchObject({ state: "PUBLISHED", fill: { cell_count: 1, filled_count: 1 } });

  const ids = async (query: string) =>
    (await call(h, "GET", `/albums?q=${encodeURIComponent(tag)}&${query}`)).body.items.map((r: { id: string }) => r.id);
  expect(await ids("filled=true")).toEqual([full.id]);
  expect((await ids("filled=false")).sort()).toEqual([empty.id, partial.id].sort());
  expect(await ids("state=PUBLISHED")).toEqual([full.id]);
  expect(await ids("state=DRAFT&sort=created_at")).toEqual([empty.id, partial.id]);
  // Placing touches updated_at: the partial album was written after the empty one.
  expect(await ids("state=DRAFT&sort=-updated_at")).toEqual([partial.id, empty.id]);
  expect(
    (await call(h, "GET", `/albums?q=${encodeURIComponent(tag)}&page_size=1&page=2&sort=name`)).body,
  ).toMatchObject({ total: 3, page: 2, page_size: 1 });
  expect(await ids(`created_at_from=${encodeURIComponent(new Date(Date.now() + 60_000).toISOString())}`)).toEqual([]);
});

test("A18 lists an item's placements by album with the slot index; A19 leaves out the album's items", async () => {
  const first = await createAlbum(h, "所在一", [
    { name: "一", requirements: [{ product_id: "deck", count: 1 }] },
    { name: "二", requirements: [{ product_id: "card", count: 2 }] },
  ]);
  const second = await createAlbum(h, "所在二", [{ name: "一", requirements: [{ product_id: "card", count: 1 }] }]);
  const [x, y, z] = await createItems(h, "card", [
    { name: "候选甲", recommended: true },
    { name: "候选乙", rarity: "SR" },
    { name: "候选丙" },
  ]);
  const firstCells = await cellsOf(h, first.id);
  await place(h, first.id, [[firstCells[2]?.id as string, x as string]]);
  await place(h, second.id, [[(await cellsOf(h, second.id))[0]?.id as string, x as string]]);

  const placements = await call(h, "GET", `/album-placements?item_id=${x}`);
  expect(placements.body.total).toBe(2);
  const byAlbum = Object.fromEntries(placements.body.items.map((p: { album: { id: string } }) => [p.album.id, p]));
  expect(byAlbum[first.id]).toEqual({
    album: { kind: "ALBUM", id: first.id, name: "所在一" },
    album_state: "DRAFT",
    slot_id: first.slots[1]?.id,
    slot_index: 1,
    cell_id: firstCells[2]?.id,
    item_id: x,
  });
  expect(placements.body.items.map((p: { album: { id: string } }) => p.album.id)).toEqual([first.id, second.id].sort());
  expect((await call(h, "GET", "/album-placements?item_id=nonsense")).body).toMatchObject({ total: 0, items: [] });

  const all = await call(h, "POST", `/albums/${first.id}/candidates:search`, {
    body: { product_id: "card", page_size: 200 },
  });
  expect(all.status).toBe(200);
  const candidateIds = all.body.items.map((r: { id: string }) => r.id);
  expect(candidateIds).not.toContain(x);
  expect(candidateIds).toEqual(expect.arrayContaining([y, z]));
  expect(all.body.total).toBe(candidateIds.length);
  const top = await call(h, "POST", `/albums/${first.id}/candidates:search`, {
    body: { product_id: "card", grade: ["top"] },
  });
  expect(top.body.items.map((r: { id: string }) => r.id)).toEqual([y]);
  const unknown = await call(h, "POST", `/albums/${first.id}/candidates:search`, { body: { product_id: "ghost" } });
  expect(unknown.body).toMatchObject({ status: 422, code: "PRODUCT_NOT_FOUND" });
});

test("A12: swapping in one request passes; an item already in another cell is a 409 and nothing is written", async () => {
  const album = await createAlbum(h, "换位", [{ name: "一", requirements: [{ product_id: "card", count: 3 }] }]);
  const [a, b, c] = await createItems(h, "card", [{ name: "甲" }, { name: "乙" }, { name: "丙" }]);
  const [c1, c2, c3] = (await cellsOf(h, album.id)).map((cell) => cell.id) as [string, string, string];
  await place(h, album.id, [
    [c1, a as string],
    [c2, b as string],
  ]);
  const swapped = await call(h, "POST", `/albums/${album.id}:set-cells`, {
    body: {
      changes: [
        { cell_id: c1, expected_item_id: a, item_id: b },
        { cell_id: c2, expected_item_id: b, item_id: a },
      ],
    },
  });
  expect(swapped.status).toBe(200);
  expect(swapped.body.cells.map((cell: { id: string; item: { id: string } }) => [cell.id, cell.item.id])).toEqual([
    [c1, b],
    [c2, a],
  ]);
  const duplicate = await call(h, "POST", `/albums/${album.id}:set-cells`, {
    body: {
      changes: [
        { cell_id: c3, expected_item_id: null, item_id: a },
        { cell_id: c1, expected_item_id: b, item_id: c },
      ],
    },
  });
  expect(duplicate.status).toBe(409);
  expect(duplicate.body).toMatchObject({
    code: "ALBUM_CELL_CONFLICT",
    conflicts: [{ cell_id: c3, reason_code: "ITEM_ALREADY_IN_ALBUM", expected_item_id: null, actual_item_id: null }],
  });
  expect((await cellsOf(h, album.id)).map((cell) => cell.item?.id ?? null)).toEqual([b, a, null]);
  // Moving an item to another cell while clearing its old one is a legal change of the whole album.
  const moved = await call(h, "POST", `/albums/${album.id}:set-cells`, {
    body: {
      changes: [
        { cell_id: c3, expected_item_id: null, item_id: a },
        { cell_id: c2, expected_item_id: a, item_id: null },
      ],
    },
  });
  expect(moved.status).toBe(200);
  expect((await cellsOf(h, album.id)).map((cell) => cell.item?.id ?? null)).toEqual([b, null, a]);
});

test("A12 reports every conflict at once; request duplicates are 422 at /changes/<i>", async () => {
  const album = await createAlbum(h, "冲突", [
    { name: "一", requirements: [{ product_id: "card", count: 2 }] },
    { name: "二", requirements: [{ product_id: "deck", count: 1 }] },
  ]);
  const [a, b] = await createItems(h, "card", [{ name: "甲" }, { name: "乙" }]);
  const [gone] = await createItems(h, "card", [{ name: "已删" }]);
  await h.sql.query("UPDATE items.items SET deleted_at = now() WHERE id = $1", [gone]);
  const [c1, c2, d1] = (await cellsOf(h, album.id)).map((cell) => cell.id) as [string, string, string];
  await place(h, album.id, [[c1, a as string]]);
  const conflicts = await call(h, "POST", `/albums/${album.id}:set-cells`, {
    body: {
      changes: [
        { cell_id: c1, expected_item_id: null, item_id: b },
        { cell_id: c2, expected_item_id: null, item_id: gone },
        { cell_id: d1, expected_item_id: null, item_id: "0193a000-0000-7000-8000-00000000dead" },
        { cell_id: "0193a000-0000-7000-8000-00000000beef", expected_item_id: null, item_id: null },
      ],
    },
  });
  expect(conflicts.status).toBe(409);
  expect(
    conflicts.body.conflicts.map((c: { cell_id: string; reason_code: string; actual_item_id: string | null }) => [
      c.cell_id,
      c.reason_code,
      c.actual_item_id,
    ]),
  ).toEqual([
    [c1, "CELL_ITEM_CHANGED", a],
    [c2, "ITEM_DELETED", null],
    [d1, "ITEM_NOT_ELIGIBLE", null],
    ["0193a000-0000-7000-8000-00000000beef", "CELL_NOT_FOUND", null],
  ]);
  const mismatch = await call(h, "POST", `/albums/${album.id}:set-cells`, {
    body: { changes: [{ cell_id: d1, expected_item_id: null, item_id: b }] },
  });
  expect(mismatch.body.conflicts).toEqual([
    { cell_id: d1, reason_code: "PRODUCT_MISMATCH", expected_item_id: null, actual_item_id: null },
  ]);
  const duplicates = await call(h, "POST", `/albums/${album.id}:set-cells`, {
    body: {
      changes: [
        { cell_id: c2, expected_item_id: null, item_id: b },
        { cell_id: c2, expected_item_id: null, item_id: null },
      ],
    },
  });
  expect(duplicates.status).toBe(422);
  expect(duplicates.body).toMatchObject({
    code: "VALIDATION_FAILED",
    errors: [{ pointer: "/changes/1", code: "DUPLICATE" }],
  });
  expect((await cellsOf(h, album.id)).map((cell) => cell.item?.id ?? null)).toEqual([a, null, null]);
});

test("the items reference checker lists the albums (not deleted) that hold each item, with a plain read", async () => {
  const album = await createAlbum(h, "持有者", [{ name: "一", requirements: [{ product_id: "card", count: 1 }] }]);
  const [held, free] = await createItems(h, "card", [{ name: "被持有" }, { name: "自由" }]);
  await place(h, album.id, [[(await cellsOf(h, album.id))[0]?.id as string, held as string]]);
  expect(await h.database.transaction((tx) => h.holders.check(tx, [held as string, free as string]))).toEqual([
    { id: held, holder: { kind: "ALBUM", id: album.id, name: "持有者" } },
  ]);
});

test("A12 previews swaps, rejects duplicates and leaves cells and audit untouched", async () => {
  const album = await createAlbum(h, "预演", [{ name: "一", requirements: [{ product_id: "card", count: 2 }] }]);
  const [a, b] = (await createItems(h, "card", [{ name: "甲" }, { name: "乙" }])) as [string, string];
  const [first, second] = (await cellsOf(h, album.id)).map((cell) => cell.id) as [string, string];
  await place(h, album.id, [
    [first, a],
    [second, b],
  ]);
  const original = await cellsOf(h, album.id);
  const actions = await auditActions(album.id);
  const changes = [
    { cell_id: first, expected_item_id: a, item_id: b },
    { cell_id: second, expected_item_id: b, item_id: a },
  ];
  const preview = (limit: number) =>
    call(h, "POST", `/albums/${album.id}:set-cells?validate_only=true`, {
      body: { changes: changes.slice(0, limit) },
    });
  expect((await preview(1)).status).toBe(409);
  const plan = await preview(2);
  expect(plan.status).toBe(200);
  expect(plan.body).toMatchObject({
    cells: [
      { id: first, item: { id: b } },
      { id: second, item: { id: a } },
    ],
    sources: [],
  });
  expect(await cellsOf(h, album.id)).toEqual(original);
  expect(await auditActions(album.id)).toEqual(actions);
  const written = await call(h, "POST", `/albums/${album.id}:set-cells`, { body: { changes } });
  expect(written.body.cells).toEqual(plan.body.cells);
  expect((await preview(2)).status).toBe(409);
});
