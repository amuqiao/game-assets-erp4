// The product lifecycle on PostgreSQL (ADR-0043): sync registers, adopts lossless differences and plans the rest, the
// frozen check, the worker's staleness check, finishing a confirmed entry, and serialised concurrent syncs.
import {
  type AppError,
  createAudit,
  createDatabase,
  createLogger,
  type Database,
  newId,
  runInContext,
} from "@erp4/platform";
import type { GameDeclaration } from "@erp4/sdk";
import { defineProduct } from "@erp4/sdk";
import { createTestDatabase, migrateDatabase, type TestDatabase } from "@erp4/testkit";
import { afterAll, beforeAll, expect, test } from "vitest";
import { completeEntry, lockProducts, readPlan } from "../../application/lifecycle.ts";
import { isSynced, syncProducts } from "../../application/sync-products.ts";
import { productRegistrations } from "../../infrastructure/product-registrations.ts";
import { album, sticker, stickers } from "../fixtures/registry.ts";

let testDb: TestDatabase;
let database: Database;
const registrations = productRegistrations();
const audit = createAudit();

beforeAll(async () => {
  testDb = await createTestDatabase();
  await migrateDatabase(testDb.url);
  database = createDatabase({ url: testDb.url, poolMax: 4, logger: createLogger({ level: "fatal" }) });
});

afterAll(async () => {
  await database.close();
  await testDb.drop();
});

const inStartup = <T>(work: () => Promise<T>) => runInContext({ request_id: newId(), source: "STARTUP" }, work);
const sync = (games: readonly GameDeclaration[], now = "2026-11-01T00:00:00Z") =>
  inStartup(() => database.transaction((tx) => syncProducts(tx, { games, registrations, audit, now: new Date(now) })));
const rows = (gameId = "stickers") => database.transaction((tx) => registrations.listGame(tx, gameId));
const withProducts = (...products: GameDeclaration["products"]) => ({ ...stickers, products, jobs: [] });
const lifecycle = (games: readonly GameDeclaration[]) => ({
  registry: { games, game: (id: string) => games.find((g) => g.id === id) } as never,
  registrations,
  audit,
});
const plan = (gameId = "stickers") => database.transaction((tx) => readPlan(tx, lifecycle([stickers]), gameId));
const changes = async (productId: string) =>
  (await database.transaction((tx) => registrations.listChanges(tx, "stickers", productId, { page: 1, page_size: 50 })))
    .items;
const frozen = async () => (await rows()).filter((r) => r.frozen).map((r) => r.product_id);

const tighter = defineProduct({
  ...sticker,
  attributes: sticker.attributes.map((a) => (a.name === "size" ? { ...a, constraints: { min: 5 } } : a)),
});

test("a new product is registered with its first change record; a lossless difference is adopted and recorded", async () => {
  expect(await sync([withProducts(sticker, album)])).toEqual({
    registered: ["stickers/sticker", "stickers/album"],
    adopted: [],
    pending: [],
  });
  expect((await changes("sticker")).map((c) => c.category)).toEqual(["REGISTER"]);

  const renamed = defineProduct({ ...sticker, title: "新贴纸" });
  expect(await sync([withProducts(renamed, album)], "2026-11-02T00:00:00Z")).toMatchObject({
    adopted: ["stickers/sticker"],
  });
  const current = await rows();
  expect(current.map((r) => [r.product_id, r.declaration.title, r.frozen])).toEqual([
    ["sticker", "新贴纸", false],
    ["album", "贴纸册", false],
  ]);
  expect((await changes("sticker")).map((c) => c.category)).toEqual(["LOSSLESS", "REGISTER"]);
  // A repeat changes nothing and writes nothing more.
  expect(await sync([withProducts(renamed, album)], "2026-11-03T00:00:00Z")).toEqual({
    registered: [],
    adopted: [],
    pending: [],
  });
  expect(await changes("sticker")).toHaveLength(2);
});

test("an impactful difference freezes the product and waits in the plan; the effective declaration does not move", async () => {
  const games = [withProducts(tighter, album)];
  expect(await sync(games, "2026-11-04T00:00:00Z")).toMatchObject({ pending: ["stickers/sticker"] });
  expect(await frozen()).toEqual(["sticker"]);
  const waiting = await plan();
  expect(waiting.entries).toMatchObject([{ product_id: "sticker", kind: "IMPACT", impact: null }]);
  expect((await rows()).find((r) => r.product_id === "sticker")?.declaration.attributes[1]?.constraints).toEqual({
    min: 0,
  });

  await expect(
    database.transaction((tx) => lockProducts(tx, { registrations }, "stickers", ["album", "sticker"])),
  ).rejects.toMatchObject({
    code: "PRODUCT_FROZEN",
  } satisfies Partial<AppError>);
  await database.transaction((tx) => lockProducts(tx, { registrations }, "stickers", ["album"]));

  // A restart changes nothing: same entry, same digest.
  expect((await sync(games, "2026-11-05T00:00:00Z")).pending).toEqual(["stickers/sticker"]);
  expect((await plan()).entries[0]?.digest).toBe(waiting.entries[0]?.digest);
});

test("the worker's check: the effective declarations of unfrozen products must be the code's", async () => {
  const check = (games: readonly GameDeclaration[]) =>
    database.transaction((tx) => isSynced(tx, { registrations }, games));
  expect(await check([withProducts(tighter, album)])).toEqual([]);
  // Older or newer code than the api synced: a changed, a missing and an extra product.
  expect(await check([withProducts(tighter, defineProduct({ ...album, title: "别的" }))])).toEqual(["stickers"]);
  expect(await check([withProducts(tighter)])).toEqual(["stickers"]);
  expect(await check([withProducts(tighter, album, defineProduct({ ...album, id: "extra" }))])).toEqual(["stickers"]);
});

test("completing the entry makes the code's declaration the effective one, thaws the product and records the change", async () => {
  const games = [withProducts(tighter, album)];
  const [entry] = (await plan()).entries;
  if (entry === undefined) throw new Error("no entry");
  await inStartup(() =>
    database.transaction((tx) =>
      completeEntry(tx, lifecycle(games), "stickers", entry, { items_affected: 7, items_trashed: 2 }),
    ),
  );
  expect(await frozen()).toEqual([]);
  expect((await rows()).find((r) => r.product_id === "sticker")?.declaration.attributes[1]?.constraints).toEqual({
    min: 5,
  });
  expect((await plan()).entries).toEqual([]);
  expect((await changes("sticker"))[0]).toMatchObject({ category: "IMPACT", items_affected: 7, items_trashed: 2 });
  // Finishing it twice: the entry is gone.
  await expect(
    inStartup(() =>
      database.transaction((tx) =>
        completeEntry(tx, lifecycle(games), "stickers", entry, { items_affected: 0, items_trashed: 0 }),
      ),
    ),
  ).rejects.toMatchObject({ code: "PRODUCT_NOT_PENDING" });
});

test("a plan that moved under the confirmation is refused", async () => {
  const stricter = defineProduct({
    ...sticker,
    attributes: sticker.attributes.map((a) => (a.name === "size" ? { ...a, constraints: { min: 9 } } : a)),
  });
  await sync([withProducts(stricter, album)], "2026-11-06T00:00:00Z");
  const [seen] = (await plan()).entries;
  const moved = defineProduct({
    ...sticker,
    attributes: sticker.attributes.map((a) => (a.name === "size" ? { ...a, constraints: { min: 10 } } : a)),
  });
  await sync([withProducts(moved, album)], "2026-11-07T00:00:00Z");
  if (seen === undefined) throw new Error("no entry");
  await expect(
    inStartup(() =>
      database.transaction((tx) =>
        completeEntry(tx, lifecycle([withProducts(moved, album)]), "stickers", seen, {
          items_affected: 0,
          items_trashed: 0,
        }),
      ),
    ),
  ).rejects.toMatchObject({ code: "PRODUCT_PLAN_STALE" });
});

test("a dropped product is a DELETE entry (frozen, still readable); completing it removes the row", async () => {
  const games = [withProducts(moved())];
  expect(await sync(games, "2026-11-08T00:00:00Z")).toMatchObject({
    pending: expect.arrayContaining(["stickers/album"]),
  });
  expect(await frozen()).toContain("album");
  const entry = (await plan()).entries.find((e) => e.product_id === "album");
  expect(entry).toMatchObject({ kind: "DELETE" });
  if (entry === undefined) throw new Error("no entry");
  await inStartup(() =>
    database.transaction((tx) =>
      completeEntry(tx, lifecycle(games), "stickers", entry, { items_affected: 0, items_trashed: 0 }),
    ),
  );
  expect((await rows()).map((r) => r.product_id)).not.toContain("album");
  expect((await changes("album"))[0]).toMatchObject({ category: "DELETE" });
});

function moved() {
  return defineProduct({
    ...sticker,
    attributes: sticker.attributes.map((a) => (a.name === "size" ? { ...a, constraints: { min: 10 } } : a)),
  });
}

test("formerly turns a drop plus a new id into a rename: the new id is registered frozen, completing swaps the rows", async () => {
  await sync([withProducts(moved(), album)], "2026-11-09T00:00:00Z");
  const poster = defineProduct({ ...album, id: "poster", formerly: ["album"] });
  const games = [withProducts(moved(), poster)];
  expect(await sync(games, "2026-11-10T00:00:00Z")).toMatchObject({ registered: ["stickers/poster"] });
  expect((await plan()).entries.map((e) => [e.product_id, e.kind, e.renamed_to])).toContainEqual([
    "album",
    "RENAME",
    "poster",
  ]);
  expect(new Set(await frozen())).toEqual(new Set(["sticker", "album", "poster"]));
  // Restart: still one pending rename, no second registration.
  expect(await sync(games, "2026-11-11T00:00:00Z")).toMatchObject({ registered: [] });
  const entry = (await plan()).entries.find((e) => e.product_id === "album");
  if (entry === undefined) throw new Error("no entry");
  await inStartup(() =>
    database.transaction((tx) =>
      completeEntry(tx, lifecycle(games), "stickers", entry, { items_affected: 3, items_trashed: 0 }),
    ),
  );
  expect((await rows()).map((r) => [r.product_id, r.frozen, r.renamed_from])).toEqual(
    expect.arrayContaining([["poster", false, null]]),
  );
  expect((await rows()).map((r) => r.product_id)).not.toContain("album");
  // Only the earlier, unconfirmed sticker entry still freezes anything.
  expect(await frozen()).toEqual(["sticker"]);
});

test("concurrent syncs (api restarting twice) serialise and register once", async () => {
  const fresh = { ...stickers, id: "fresh", products: [sticker], jobs: [] };
  const reports = await Promise.all([1, 2, 3].map(() => sync([fresh], "2026-11-12T00:00:00Z")));
  expect(reports.flatMap((r) => r.registered)).toEqual(["fresh/sticker"]);
});

test("a stored declaration spelled differently (a null member absent) is respelled by sync, unrecorded, so the worker's check passes", async () => {
  const game = { ...stickers, id: "respell", products: [album], jobs: [] } as GameDeclaration;
  const check = () => database.transaction((tx) => isSynced(tx, { registrations }, [game]));
  await sync([game]);
  const [row] = await rows("respell");
  if (row === undefined) throw new Error("not registered");
  const { default_grades: _dropped, ...older } = row.declaration as Record<string, unknown>;
  await database.transaction((tx) => registrations.update(tx, "respell", "album", { declaration: older as never }));
  expect(await check()).toEqual(["respell"]);
  const before = (
    await database.transaction((tx) => registrations.listChanges(tx, "respell", "album", { page: 1, page_size: 50 }))
  ).items.length;
  expect(await sync([game], "2026-11-09T00:00:00Z")).toMatchObject({ adopted: [], pending: [] });
  expect(await check()).toEqual([]);
  const after = (
    await database.transaction((tx) => registrations.listChanges(tx, "respell", "album", { page: 1, page_size: 50 }))
  ).items.length;
  expect(after).toBe(before);
});
