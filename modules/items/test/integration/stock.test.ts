// The stock read of a schedule's condition on PostgreSQL (ADR-0017 §2, R4): items not deleted, exactly the grade when
// given, items in albums counted alike (placements are albums', not read here); PENDING items and an invalid runtime
// ladder refuse instead of counting; a grade outside the ladder in effect is VALIDATION_FAILED.
import { afterAll, beforeAll, expect, test } from "vitest";
import { asCli, create, GAME, type Harness, openHarness } from "./harness.ts";

let h: Harness;
let parts: ReturnType<Harness["parts"]>;

beforeAll(async () => {
  h = await openHarness();
  parts = h.parts();
  await asCli(() => h.database.transaction((tx) => parts.service.syncGradeLadders(tx, { regrade: true })));
});
afterAll(() => h.close());

const stock = (query: { product_id: string; grade?: string }) =>
  h.database.transaction((tx) => parts.service.countStock(tx, GAME, query));

test("counts the product's items not deleted, exactly the grade when given", async () => {
  expect(await stock({ product_id: "card" })).toBe(0);
  const [cheap, , , gone] = await create(h, parts, "card", [
    { attributes: { name: "cheap", cost: 1 } },
    { attributes: { name: "pricey", cost: 9 } },
    { attributes: { name: "shiny", rarity: "SR" } },
    { attributes: { name: "gone", cost: 9 } },
  ]);
  await create(h, parts, "deck", [{ attributes: { name: "other product" } }]);
  await h.database.pool.query("UPDATE items.items SET deleted_at = now() WHERE id = $1", [gone]);
  expect(await stock({ product_id: "card" })).toBe(3);
  expect(await stock({ product_id: "card", grade: "rare" })).toBe(1);
  expect(await stock({ product_id: "card", grade: "epic" })).toBe(1);
  expect(cheap).toBeDefined();
});

test("a grade outside the ladder (UNGRADED included) is VALIDATION_FAILED; an unknown product PRODUCT_NOT_FOUND", async () => {
  await expect(stock({ product_id: "card", grade: "legend" })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  await expect(stock({ product_id: "card", grade: "UNGRADED" })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  await expect(stock({ product_id: "ghost" })).rejects.toMatchObject({ code: "PRODUCT_NOT_FOUND" });
});

test("a PENDING item or an invalid runtime ladder refuses with GRADE_LADDER_PENDING instead of counting", async () => {
  const [pending] = await create(h, parts, "card", [{ attributes: { name: "pending" } }]);
  await h.database.pool.query("UPDATE items.items SET grade = 'PENDING' WHERE id = $1", [pending]);
  await expect(stock({ product_id: "card" })).rejects.toMatchObject({ code: "GRADE_LADDER_PENDING" });
  await h.database.pool.query("UPDATE items.items SET deleted_at = now() WHERE id = $1", [pending]);
  expect(await stock({ product_id: "card" })).toBe(3);
  await h.database.pool.query(
    "UPDATE items.grade_ladders SET source = 'RUNTIME', invalid = true WHERE game_id = $1 AND product_id = 'card'",
    [GAME],
  );
  await expect(stock({ product_id: "card" })).rejects.toMatchObject({ code: "GRADE_LADDER_PENDING" });
});
