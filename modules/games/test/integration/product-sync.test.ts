// The start-up product sync on PostgreSQL: register, refresh, deactivate, reactivate; concurrent syncs serialise.
import { createDatabase, createLogger, type Database } from "@erp4/platform";
import type { GameDeclaration } from "@erp4/sdk";
import { createTestDatabase, migrateDatabase, type TestDatabase } from "@erp4/testkit";
import { afterAll, beforeAll, expect, test } from "vitest";
import { syncProducts } from "../../application/sync-products.ts";
import { productRegistrations } from "../../infrastructure/product-registrations.ts";
import { album, sticker, stickers } from "../fixtures/registry.ts";

let testDb: TestDatabase;
let database: Database;
const registrations = productRegistrations();

beforeAll(async () => {
  testDb = await createTestDatabase();
  await migrateDatabase(testDb.url);
  database = createDatabase({ url: testDb.url, poolMax: 4, logger: createLogger({ level: "fatal" }) });
});

afterAll(async () => {
  await database.close();
  await testDb.drop();
});

const sync = (games: readonly GameDeclaration[], now: string) =>
  database.transaction((tx) => syncProducts(tx, { games, registrations, now: new Date(now) }));
const rows = () => database.transaction((tx) => registrations.listGame(tx, "stickers"));
const withProducts = (...products: GameDeclaration["products"]) => ({ ...stickers, products, jobs: [] });

test("registers, refreshes, deactivates and reactivates by the code, keeping the first registration time", async () => {
  expect(await sync([withProducts(sticker, album)], "2026-11-01T00:00:00Z")).toEqual({
    registered: ["stickers/sticker", "stickers/album"],
    reactivated: [],
    deactivated: [],
  });

  const renamed = { ...sticker, title: "新贴纸" };
  expect(await sync([withProducts(album, renamed)], "2026-11-02T00:00:00Z")).toEqual({
    registered: [],
    reactivated: [],
    deactivated: [],
  });
  let current = await rows();
  expect(current.map((r) => [r.product_id, r.position, r.declaration.title])).toEqual([
    ["album", 0, "贴纸册"],
    ["sticker", 1, "新贴纸"],
  ]);
  expect(current.every((r) => r.deactivated_at === null)).toBe(true);

  expect(await sync([withProducts(album)], "2026-11-03T00:00:00Z")).toMatchObject({
    deactivated: ["stickers/sticker"],
  });
  current = await rows();
  const gone = current.find((r) => r.product_id === "sticker");
  expect(gone?.deactivated_at?.toISOString()).toBe("2026-11-03T00:00:00.000Z");
  expect(gone?.declaration.title).toBe("新贴纸");

  // A second sync without it changes nothing; bringing it back reactivates it.
  expect(await sync([withProducts(album)], "2026-11-04T00:00:00Z")).toMatchObject({ deactivated: [] });
  expect(await sync([withProducts(album, sticker)], "2026-11-05T00:00:00Z")).toMatchObject({
    reactivated: ["stickers/sticker"],
  });
  current = await rows();
  expect(current.every((r) => r.deactivated_at === null)).toBe(true);
  expect(current.map((r) => r.registered_at.toISOString())).toEqual([
    "2026-11-01T00:00:00.000Z",
    "2026-11-01T00:00:00.000Z",
  ]);
});

test("a game that left the host has all its products deactivated", async () => {
  expect(await sync([], "2026-11-06T00:00:00Z")).toMatchObject({
    deactivated: ["stickers/album", "stickers/sticker"],
  });
});

test("concurrent syncs (api and worker starting together) serialise and register once", async () => {
  const fresh = { ...stickers, id: "fresh", products: [sticker], jobs: [] };
  const reports = await Promise.all([1, 2, 3].map(() => sync([fresh], "2026-11-07T00:00:00Z")));
  expect(reports.flatMap((r) => r.registered)).toEqual(["fresh/sticker"]);
});
