// A20 on PostgreSQL (ADR-0042 §10): a manifest creates the album of its pack, again it is an empty diff and writes
// nothing, then renames, spec changes, stale and revived slots, a changed product and conflicts; `validate_only` answers
// the same diff; the preconditions (`base_digest`, exporter, state) and the rules of a bound album (A6, publish).
import { afterAll, beforeAll, expect, test } from "vitest";
import {
  type AlbumsHarness,
  call,
  cellsOf,
  createItems,
  etagOf,
  GAME,
  openAlbumsHarness,
  place,
  shelfGame,
} from "./albums-harness.ts";

let h: AlbumsHarness;
beforeAll(async () => {
  h = await openAlbumsHarness({ games: [shelfGame({ slotted: true })] });
});
afterAll(() => h.close());

type Slot = {
  name: string;
  renamed_from?: string;
  product_id: string;
  title?: string;
  brief?: string;
  target?: string;
  part?: string | null;
  variant?: number;
  spec: object;
};
const slot = (name: string, max_height: number, extra: Partial<Slot> = {}): Slot => ({
  name,
  product_id: "skin",
  spec: { max_height },
  ...extra,
});
const body = (pack: string, slots: Slot[], extra: object = {}) => ({
  exporter: "zip",
  manifest: { format: "erp4.slot-manifest/1", game_id: GAME, pack, slots },
  ...extra,
});
const apply = (payload: object, validateOnly = false) =>
  call(h, "POST", `/albums:apply-manifest${validateOnly ? "?validate_only=true" : ""}`, { body: payload });
const revisionOf = async (albumId: string) =>
  Number((await h.sql.query("SELECT revision FROM albums.albums WHERE id = $1", [albumId])).rows[0].revision);

test("a first application creates a draft named after the pack; the same manifest again is an empty diff, nothing written", async () => {
  const first = await apply(body("p.first", [slot("a", 30), slot("b", 40, { title: "乙", brief: "说明" })]));
  expect(first.status).toBe(201);
  expect(first.etag).toBeDefined();
  const album = first.body.album;
  expect(album).toMatchObject({ name: "p.first", state: "DRAFT", exporter: "zip", manifest: { pack: "p.first" } });
  expect(first.body.digest).toBe(album.manifest.digest);
  expect(first.body.diff.added).toEqual([
    { name: "a", product_id: "skin" },
    { name: "b", product_id: "skin" },
  ]);
  expect(
    album.slots.map((s: { name: string; state: string; title: string | null }) => [s.name, s.state, s.title]),
  ).toEqual([
    ["a", "ACTIVE", null],
    ["b", "ACTIVE", "乙"],
  ]);
  // The conditions are computed from the spec now, never stored.
  expect(album.slots[0].conditions).toEqual([{ attribute: "height", op: "RANGE", value: { max: 30 } }]);
  const revision = await revisionOf(album.id);

  const again = await apply(
    body("p.first", [slot("a", 30), slot("b", 40, { title: "乙", brief: "说明" })], {
      base_digest: album.manifest.digest,
    }),
  );
  expect(again.status).toBe(200);
  expect(again.body.diff).toEqual({
    added: [],
    updated: [],
    renamed: [],
    stale: [],
    revived: [],
    product_changed: [],
    conflicts: [],
  });
  expect(again.body.digest).toBe(album.manifest.digest);
  expect(await revisionOf(album.id)).toBe(revision);
  const audits = await h.sql.query(
    "SELECT count(*)::int AS n FROM audit.records WHERE action = 'ALBUM_APPLY_MANIFEST' AND object_id = $1",
    [album.id],
  );
  expect(audits.rows[0].n).toBe(1);
});

test("preconditions: base_digest required for an existing album, the digest must match, validate_only may omit it", async () => {
  const first = await apply(body("p.pre", [slot("a", 30)]));
  const digest = first.body.digest as string;
  expect((await apply(body("p.pre", [slot("a", 31)]))).status).toBe(428);
  expect((await apply(body("p.pre", [slot("a", 31)], { base_digest: "0".repeat(64) }))).body).toMatchObject({
    status: 409,
    code: "ALBUM_MANIFEST_DIGEST_MISMATCH",
  });
  // An unknown pack with a base_digest is no match either.
  expect((await apply(body("p.nope", [], { base_digest: digest }))).body).toMatchObject({
    code: "ALBUM_MANIFEST_DIGEST_MISMATCH",
  });
  const checked = await apply(body("p.pre", [slot("a", 31)]), true);
  expect(checked).toMatchObject({
    status: 200,
    body: { ok: true, diff: { updated: [{ name: "a", fields: ["spec"] }] } },
  });
  expect(await revisionOf(first.body.album.id)).toBe(0);
});

test("validate_only and the real application answer the same diff and digest", async () => {
  const first = await apply(body("p.same", [slot("a", 30), slot("b", 30)]));
  const next = body("p.same", [slot("a", 30, { title: "甲" }), slot("c", 20)], { base_digest: first.body.digest });
  const checked = await apply(next, true);
  const real = await apply(next);
  expect(real.status).toBe(200);
  expect(checked.body.diff).toEqual(real.body.diff);
  expect(checked.body.digest).toBe(real.body.digest);
  expect(real.body.diff).toMatchObject({
    added: [{ name: "c" }],
    updated: [{ name: "a", fields: ["title"] }],
    stale: [{ name: "b" }],
  });
  expect(real.body.album.revision).toBe(1);
});

test("rename keeps the slot and its item; stale slots keep their cells until A6 removes them; revived when listed again", async () => {
  const [item] = await createItems(h, "skin", [{ name: "旧件", attributes: { target_slot: "old", height: 10 } }]);
  const first = await apply(body("p.life", [slot("old", 30), slot("keep", 30)]));
  const album = first.body.album;
  const cells = await cellsOf(h, album.id);
  expect((await place(h, album.id, [[cells[0]?.id as string, item as string]])).status).toBe(200);

  const renamed = await apply(
    body("p.life", [slot("new", 30, { renamed_from: "old" }), slot("keep", 30)], { base_digest: first.body.digest }),
  );
  expect(renamed.body.diff.renamed).toEqual([{ from: "old", to: "new" }]);
  expect(renamed.body.album.slots[0]).toMatchObject({ id: album.slots[0].id, name: "new" });
  expect((await cellsOf(h, album.id))[0]?.item?.id).toBe(item);
  // The same manifest again: the rename is idempotent (the old name is gone, the new one matches).
  const idem = await apply(
    body("p.life", [slot("new", 30, { renamed_from: "old" }), slot("keep", 30)], { base_digest: renamed.body.digest }),
  );
  expect(idem.body.diff).toMatchObject({ renamed: [], added: [] });

  const gone = await apply(body("p.life", [slot("keep", 30)], { base_digest: idem.body.digest }));
  expect(gone.body.diff.stale).toEqual([{ name: "new" }]);
  expect(gone.body.album.slots.map((s: { state: string }) => s.state)).toEqual(["STALE", "ACTIVE"]);
  expect((await cellsOf(h, album.id))[0]?.item?.id).toBe(item);

  // A bound album: slots are the manifest's; only STALE ones can be removed (A6); publishing waits for them.
  const stale = gone.body.album.slots[0];
  const active = gone.body.album.slots[1];
  const etag = await etagOf(h, album.id);
  const refused = await call(h, "POST", `/albums/${album.id}:set-slots`, {
    body: { slots: [{ id: active.id, name: "keep", requirements: [{ product_id: "skin", count: 2 }] }] },
    ifMatch: etag,
  });
  expect(refused.body).toMatchObject({ status: 409, code: "ALBUM_MANIFEST_BOUND" });
  expect((await call(h, "POST", `/albums/${album.id}:publish`, { ifMatch: etag })).body.code).toBe("ALBUM_NOT_FULL");
  const keepCell = (await cellsOf(h, album.id))[1];
  const [other] = await createItems(h, "skin", [{ name: "另一件", attributes: { target_slot: "keep", height: 10 } }]);
  await place(h, album.id, [[keepCell?.id as string, other as string]]);
  const stalePublish = await call(h, "POST", `/albums/${album.id}:publish`, { ifMatch: await etagOf(h, album.id) });
  expect(stalePublish.body).toMatchObject({
    status: 409,
    code: "ALBUM_SLOTS_STALE",
    problems: [{ slot_index: 0, code: "SLOT_STALE" }],
  });

  const revived = await apply(body("p.life", [slot("new", 30), slot("keep", 30)], { base_digest: gone.body.digest }));
  expect(revived.body.diff).toMatchObject({ revived: [{ name: "new" }] });
  expect(revived.body.album.slots[0].state).toBe("ACTIVE");

  const removed = await apply(body("p.life", [slot("keep", 30)], { base_digest: revived.body.digest }));
  const removeStale = await call(h, "POST", `/albums/${album.id}:set-slots`, {
    body: { slots: [{ id: active.id, name: "keep", requirements: [{ product_id: "skin", count: 1 }] }] },
    ifMatch: await etagOf(h, album.id),
  });
  expect(removeStale.status).toBe(200);
  expect(removeStale.body.slots.map((s: { id: string }) => s.id)).toEqual([active.id]);
  expect(removed.body.album.slots[0].id).toBe(stale.id);
  const published = await call(h, "POST", `/albums/${album.id}:publish`, { ifMatch: await etagOf(h, album.id) });
  expect(published.status).toBe(200);
});

test("a changed product moves the old cell out with its item; an item failing the new conditions is a conflict, kept", async () => {
  const [tall, kept] = await createItems(h, "skin", [
    { name: "高", attributes: { target_slot: "x", height: 50 } },
    { name: "留", attributes: { target_slot: "y", height: 10 } },
  ]);
  const first = await apply(body("p.prod", [slot("x", 90), slot("y", 90)]));
  const album = first.body.album;
  const cells = await cellsOf(h, album.id);
  await place(h, album.id, [
    [cells[0]?.id as string, tall as string],
    [cells[1]?.id as string, kept as string],
  ]);
  const next = body("p.prod", [slot("x", 90, { product_id: "badge" }), slot("y", 20)], {
    base_digest: first.body.digest,
  });
  const result = await apply(next);
  expect(result.body.diff.product_changed).toEqual([
    { name: "x", from_product_id: "skin", to_product_id: "badge", removed_item_id: tall },
  ]);
  const after = await cellsOf(h, album.id);
  expect(after.map((c) => [c.product_id, c.item?.id ?? null])).toEqual([
    ["badge", null],
    ["skin", kept],
  ]);
  expect(result.body.diff.conflicts).toEqual([]);

  const tighter = await apply(
    body("p.prod", [slot("x", 90, { product_id: "badge" }), slot("y", 5)], { base_digest: result.body.digest }),
  );
  expect(tighter.body.diff.conflicts).toEqual([{ name: "y", cell_id: after[1]?.id, item_id: kept }]);
  // Listed, never moved out; publishing then refuses with the located cell.
  expect((await cellsOf(h, album.id))[1]?.item?.id).toBe(kept);
});

test("refusals: unknown or other game's manifest, bad names and specs with pointers, products, exporter, limits", async () => {
  const bad = await apply(
    body("p.bad", [slot("a/b", 30), slot("a/b", 30), { name: "c", product_id: "skin", spec: { max_height: "tall" } }]),
  );
  expect(bad.status).toBe(422);
  expect(bad.body.code).toBe("VALIDATION_FAILED");
  expect(bad.body.errors.map((e: { pointer: string }) => e.pointer)).toEqual([
    "/manifest/slots/0/name",
    "/manifest/slots/1/name",
    "/manifest/slots/2/spec/max_height",
  ]);
  expect(
    (await apply({ ...body("p.bad", []), manifest: { ...body("p.bad", []).manifest, game_id: "other" } })).body
      .errors[0].pointer,
  ).toBe("/manifest/game_id");
  expect((await apply(body("Bad Pack", []))).body.errors[0].pointer).toBe("/manifest/pack");
  expect((await apply(body("p.bad", [{ name: "a", product_id: "ghost", spec: {} }]))).body.code).toBe(
    "PRODUCT_NOT_FOUND",
  );
  expect((await apply(body("p.bad", [{ name: "a", product_id: "card", spec: {} }]))).body).toMatchObject({
    code: "VALIDATION_FAILED",
    errors: [{ pointer: "/manifest/slots/0/product_id" }],
  });
  expect((await apply({ ...body("p.bad", []), exporter: "nope" })).body.code).toBe("EXPORTER_NOT_FOUND");
  const many = Array.from({ length: 1001 }, (_, i) => slot(`s${i}`, 30));
  expect((await apply(body("p.many", many))).body.code).toBe("ALBUM_LIMIT_EXCEEDED");
  // Nothing was created by any refusal.
  expect(
    (await h.sql.query("SELECT count(*)::int AS n FROM albums.albums WHERE manifest_pack IN ('p.bad','p.many')"))
      .rows[0].n,
  ).toBe(0);
});

test("exporter mismatch, published and deleted albums refuse; the pair stays unique after deletion", async () => {
  const first = await apply(body("p.state", [slot("a", 30)]));
  const digest = first.body.digest as string;
  expect(
    (await apply({ ...body("p.state", [slot("a", 31)], { base_digest: digest }), exporter: "other" })).body.code,
  ).toBe("EXPORTER_NOT_FOUND");
  const album = first.body.album;
  await h.sql.query("UPDATE albums.albums SET state = 'PUBLISHED' WHERE id = $1", [album.id]);
  expect((await apply(body("p.state", [slot("a", 31)], { base_digest: digest }))).body.code).toBe("ALBUM_PUBLISHED");
  await h.sql.query("UPDATE albums.albums SET state = 'DRAFT', deleted_at = now() WHERE id = $1", [album.id]);
  expect((await apply(body("p.state", [slot("a", 31)], { base_digest: digest }))).body.code).toBe("ALBUM_DELETED");
  expect((await apply(body("p.state", [slot("a", 31)]))).body.code).toBe("ALBUM_DELETED");
});

test("two first applications of one pack meet: one creates, the other finds the album and needs base_digest", async () => {
  const payload = body("p.race", [slot("a", 30)]);
  const results = await Promise.all([apply(payload), apply(payload)]);
  expect(results.map((r) => r.status).sort()).toEqual([201, 428]);
  expect(
    (await h.sql.query("SELECT count(*)::int AS n FROM albums.albums WHERE manifest_pack = 'p.race'")).rows[0].n,
  ).toBe(1);
});

test("target, part and variant are stored and returned (A3), default to the name, and a change is a field-level update", async () => {
  const first = await apply(
    body("p.delivery", [
      slot("car.body", 30),
      slot("car.body.doorl", 30, { target: "car.body", part: "doorL" }),
      slot("car.wheel.2", 30, { target: "car.wheel", variant: 2 }),
    ]),
  );
  expect(first.status, JSON.stringify(first.body)).toBe(201);
  const album = first.body.album;
  expect(
    album.slots.map((s: { name: string; target: string; part: string | null; variant: number }) => [
      s.name,
      s.target,
      s.part,
      s.variant,
    ]),
  ).toEqual([
    ["car.body", "car.body", null, 1],
    ["car.body.doorl", "car.body", "doorL", 1],
    ["car.wheel.2", "car.wheel", null, 2],
  ]);

  // Spelling out the defaults is no change: same digest, empty diff.
  const spelled = await apply(
    body(
      "p.delivery",
      [
        slot("car.body", 30, { target: "car.body", part: null, variant: 1 }),
        slot("car.body.doorl", 30, { target: "car.body", part: "doorL" }),
        slot("car.wheel.2", 30, { target: "car.wheel", variant: 2 }),
      ],
      { base_digest: album.manifest.digest },
    ),
  );
  expect(spelled.status).toBe(200);
  expect(spelled.body.digest).toBe(album.manifest.digest);
  expect(spelled.body.diff.updated).toEqual([]);

  const changed = await apply(
    body(
      "p.delivery",
      [
        slot("car.body", 30),
        slot("car.body.doorl", 30, { target: "car.body", part: "doorR" }),
        slot("car.wheel.2", 30, { target: "car.wheel", variant: 3 }),
      ],
      { base_digest: album.manifest.digest },
    ),
  );
  expect(changed.status, JSON.stringify(changed.body)).toBe(200);
  expect(changed.body.diff.updated).toEqual([
    { name: "car.body.doorl", fields: ["part"] },
    { name: "car.wheel.2", fields: ["variant"] },
  ]);
  expect(changed.body.album.slots.map((s: { part: string | null; variant: number }) => [s.part, s.variant])).toEqual([
    [null, 1],
    ["doorR", 1],
    [null, 3],
  ]);
});

test("a target or part that is not one safe segment is refused with a pointer", async () => {
  const refused = await apply(body("p.badnames", [slot("a", 30, { target: "x/y", part: "p..q" })]));
  expect(refused.status).toBe(422);
  expect(refused.body.errors.map((e: { pointer: string }) => e.pointer)).toEqual([
    "/manifest/slots/0/target",
    "/manifest/slots/0/part",
  ]);
});
