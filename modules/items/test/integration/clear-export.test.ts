// D1 (`erp4 dev clear-items`) and the export's id check (I10) on PostgreSQL: clearing removes every item of the
// product, deleted ones included; any holder outside the product (a live item of another product made from one, a
// registered holder such as an album) refuses the whole request and nothing is removed; the files no row references
// any more are marked unreferenced; one ITEM_CLEAR record with source DEV. The export admission refuses unknown,
// deleted and malformed ids with one pointer each.
import { AppError, createAudit, createPlatformRegistries, type Holding, type Tx } from "@erp4/platform";
import { REPORT_MEDIA_TYPE } from "@erp4/sdk";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { checkExportIds } from "../../application/export-items.ts";
import { itemsParts } from "../../module.ts";
import { asCli, cardGame, create, GAME, type Harness, openHarness, registryOf } from "./harness.ts";

let h: Harness;
let parts: ReturnType<typeof itemsParts>;
/** Ids the fake album holds. */
const held = new Set<string>();

beforeAll(async () => {
  h = await openHarness();
  const registry = registryOf([cardGame()]);
  const registries = createPlatformRegistries();
  registries.freeze({
    gameData: [],
    upgradeContracts: [],
    referenceCheckers: [
      {
        kind: "ITEM",
        check: async (_tx: Tx, ids: readonly string[]): Promise<Holding[]> =>
          ids.filter((id) => held.has(id)).map((id) => ({ id, holder: { kind: "ALBUM", id: "a1", name: "第一册" } })),
      },
    ],
    trashKinds: [],
    configCheckers: [],
  });
  parts = itemsParts({
    registry,
    errors: registry.errors,
    database: h.database,
    storage: h.storage,
    audit: createAudit(),
    games: { leftProducts: async () => [], lockProducts: async () => undefined },
    references: registries.references,
    jobs: {} as never,
    images: h.images,
    audio: h.audio,
    importMaxBytes: 1024,
  });
  await asCli(() => h.database.transaction((tx) => parts.service.syncGradeLadders(tx, { regrade: true })));
});

afterAll(() => h.close());

beforeEach(async () => {
  held.clear();
  await h.database.pool.query("DELETE FROM items.items");
});

const clear = (productId: string, confirm = productId) =>
  asCli(() => h.database.transaction((tx) => parts.useCases.clearItems(tx, GAME, { product_id: productId, confirm })));
const remove = (id: string) => asCli(() => h.database.transaction((tx) => parts.useCases.deleteItem(tx, GAME, id)));
const count = async (productId: string) =>
  (
    await h.database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM items.items WHERE product_id = $1", [
      productId,
    ])
  ).rows[0]?.n;

async function rejection(work: Promise<unknown>): Promise<AppError> {
  const error = await work.then(
    () => undefined,
    (e: unknown) => e,
  );
  if (!(error instanceof AppError)) throw new Error(`expected an AppError, got ${String(error)}`);
  return error;
}

test("clears every item of the product, deleted ones included, once nothing outside it holds them", async () => {
  const [c1, c2, c3] = await create(h, parts, "card", [
    { attributes: { name: "a" } },
    { attributes: { name: "b" } },
    { attributes: { name: "c" } },
  ]);
  const [d1] = await create(h, parts, "deck", [
    { attributes: { name: "deck" }, sources: [{ role: "lead", position: null, item_id: c1 as string }] },
  ]);
  await remove(c3 as string);

  // A live deck made from c1 holds it: the whole request is refused, nothing removed.
  const byDeck = await rejection(clear("card"));
  expect(byDeck.code).toBe("ITEM_HAS_HOLDERS");
  expect(byDeck.extensions?.holders).toEqual([{ kind: "ITEM", id: d1, name: "deck" }]);
  expect(await count("card")).toBe(3);

  // An album holding c2 refuses it too.
  await remove(d1 as string);
  held.add(c2 as string);
  const byAlbum = await rejection(clear("card"));
  expect(byAlbum.extensions?.holders).toEqual([{ kind: "ALBUM", id: "a1", name: "第一册" }]);
  expect(await count("card")).toBe(3);

  held.clear();
  const shas = (
    await h.database.pool.query<{ sha: string }>(
      "SELECT content_sha256 AS sha FROM items.items WHERE product_id = 'card'",
    )
  ).rows.map((r) => r.sha);
  expect(await clear("card")).toEqual({ deleted: 3 });
  expect(await count("card")).toBe(0);
  // Their evidence pins go with them (ADR-0018 §4).
  expect(h.pins.unpinned).toEqual(expect.arrayContaining([c1, c2, c3]));
  // The deck in the trash stays; its source link names a cleared item, as after a purge.
  expect(await count("deck")).toBe(1);
  const blobs = await h.database.pool.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM items.blobs WHERE sha256 = ANY($1::text[]) AND unreferenced_since IS NOT NULL",
    [shas],
  );
  expect(blobs.rows[0]?.n).toBe(3);
  const audit = await h.database.pool.query(
    "SELECT source, object_kind, object_id, before, after FROM audit.records WHERE action = 'ITEM_CLEAR'",
  );
  expect(audit.rows).toEqual([
    { source: "DEV", object_kind: "PRODUCT", object_id: "card", before: { items: 3 }, after: { items: 0 } },
  ]);
});

test("a confirmation other than the product id is refused; an unknown product is not found", async () => {
  await create(h, parts, "card", [{ attributes: { name: "a" } }]);
  expect((await rejection(clear("card", "cards"))).code).toBe("DEV_CONFIRMATION_MISMATCH");
  expect((await rejection(clear("nope"))).code).toBe("NOT_FOUND");
  expect(await count("card")).toBe(1);
  expect(await clear("deck")).toEqual({ deleted: 0 });
});

test("the export admission names every id that is no live item of the game", async () => {
  const [live, gone] = await create(h, parts, "card", [{ attributes: { name: "a" } }, { attributes: { name: "b" } }]);
  await remove(gone as string);
  const unknown = "0193a000-0000-7000-8000-0000000000ff";
  const error = await rejection(
    h.database.transaction((tx) =>
      checkExportIds(tx, parts.items, GAME, [live as string, gone as string, "nope", unknown], ""),
    ),
  );
  expect(error.code).toBe("VALIDATION_FAILED");
  expect(error.errors?.map((e) => [e.pointer, e.code])).toEqual([
    ["/item_ids/1", "REF_NOT_FOUND"],
    ["/item_ids/2", "REF_NOT_FOUND"],
    ["/item_ids/3", "REF_NOT_FOUND"],
  ]);
  await h.database.transaction((tx) =>
    checkExportIds(tx, parts.items, GAME, [(live as string).toUpperCase()], "/params"),
  );
});

test("import: evidence an IMAGES block references is pinned with the item; evidence that is gone refuses it", async () => {
  const evidence = "0e0f6a3c-1f0f-4c5e-9a0a-000000000001";
  const gone = "0e0f6a3c-1f0f-4c5e-9a0a-000000000002";
  const encoder = new TextEncoder();
  const request = (key: string, id: string) => ({
    game_id: GAME,
    metadata: { product_id: "deck", attributes: { name: key }, sources: [], import_key: key },
    content: { bytes: encoder.encode(`{"k":"${key}"}`), media_type: "application/json" },
    report: {
      bytes: encoder.encode(
        JSON.stringify({
          blocks: [{ kind: "IMAGES", images: [{ label: "原图", source: { kind: "EVIDENCE", evidence_id: id } }] }],
        }),
      ),
      media_type: REPORT_MEDIA_TYPE,
    },
  });
  const run = (key: string, id: string) =>
    asCli(async () => {
      const r = request(key, id);
      const prepared = await h.database.transaction((tx) => parts.useCases.prepareImport(tx, r));
      return h.database.transaction((tx) => parts.useCases.commitImport(tx, r, prepared));
    });
  const { id } = await run("pin-1", evidence);
  expect(h.pins.pinned).toContainEqual({ item_id: id, ids: [evidence] });
  h.pins.missing.push(gone);
  const refused = await run("pin-2", gone).catch((e: AppError) => e);
  expect(refused).toMatchObject({ code: "ITEM_REPORT_INVALID" });
  expect((refused as AppError).detail).toContain(gone);
});

test("import: evidence an AUDIO block references is pinned by the audio service; gone audio evidence refuses it", async () => {
  const clip = "0e0f6a3c-1f0f-4c5e-9a0a-0000000000a1";
  const gone = "0e0f6a3c-1f0f-4c5e-9a0a-0000000000a2";
  const encoder = new TextEncoder();
  const request = (key: string, id: string) => ({
    game_id: GAME,
    metadata: { product_id: "deck", attributes: { name: key }, sources: [], import_key: key },
    content: { bytes: encoder.encode(`{"k":"${key}"}`), media_type: "application/json" },
    report: {
      bytes: encoder.encode(
        JSON.stringify({
          blocks: [{ kind: "AUDIO", clips: [{ label: "试听", source: { kind: "AUDIO_EVIDENCE", evidence_id: id } }] }],
        }),
      ),
      media_type: REPORT_MEDIA_TYPE,
    },
  });
  const run = (key: string, id: string) =>
    asCli(async () => {
      const r = request(key, id);
      const prepared = await h.database.transaction((tx) => parts.useCases.prepareImport(tx, r));
      return h.database.transaction((tx) => parts.useCases.commitImport(tx, r, prepared));
    });
  const { id } = await run("audio-pin-1", clip);
  expect(h.pins.audioPinned).toContainEqual({ item_id: id, ids: [clip] });
  expect(h.pins.pinned.filter((p) => p.item_id === id).flatMap((p) => p.ids)).toEqual([]);
  h.pins.missing.push(gone);
  const refused = await run("audio-pin-2", gone).catch((e: AppError) => e);
  expect(refused).toMatchObject({ code: "ITEM_REPORT_INVALID" });
  expect((refused as AppError).detail).toContain(gone);
});
