// The stock of a schedule's condition (ADR-0017 §2, R4) judged on stand-in facts: the count is returned as read; an
// unknown or deactivated product, PENDING items, a runtime ladder that no longer fits and a grade outside the ladder in
// effect are errors, never a stock of 0. The SQL count itself is tested in test/integration/stock.test.ts.
import type { Tx } from "@erp4/platform";
import { describe, expect, test } from "vitest";
import type { Catalogs } from "../../application/catalog.ts";
import type { StockFacts } from "../../application/ports.ts";
import { countStock } from "../../application/stock.ts";
import { catalogOf, type ProductSpec } from "../../domain/products.ts";

const tx = {} as Tx;
const spec = (id: string, active: boolean): ProductSpec => ({
  id,
  active,
  grading: true,
  title_attribute: "name",
  attributes: [],
  media: { content: ["image/png"], report: [] },
  sources: [],
});
const catalogs: Catalogs = {
  game: () => ({}) as never,
  lockProducts: async () => undefined,
  load: async (_tx, gameId) => catalogOf(gameId, [spec("card", true), spec("old", false)]),
};
const facts = (extra: Partial<StockFacts> = {}): StockFacts => ({
  grades: ["epic", "rare"],
  invalid: false,
  stock: 7,
  pending: false,
  ...extra,
});
const count = (query: { product_id: string; grade?: string }, read: StockFacts = facts()) => {
  const asked: unknown[] = [];
  const stock = {
    read: async (...args: unknown[]) => {
      asked.push(args.slice(1));
      return read;
    },
  };
  return { result: countStock(tx, { catalogs, stock }, "cards", query), asked };
};

describe("countStock", () => {
  test("returns the count read for the product, the grade handed to the read", async () => {
    const all = count({ product_id: "card" });
    expect(await all.result).toBe(7);
    expect(all.asked).toEqual([["cards", "card", undefined, false]]);
    const graded = count({ product_id: "card", grade: "rare" }, facts({ stock: 2 }));
    expect(await graded.result).toBe(2);
    expect(graded.asked).toEqual([["cards", "card", "rare", false]]);
  });

  test("an unknown product is PRODUCT_NOT_FOUND, one that left the code PRODUCT_FROZEN", async () => {
    await expect(count({ product_id: "ghost" }).result).rejects.toMatchObject({ code: "PRODUCT_NOT_FOUND" });
    await expect(count({ product_id: "old" }).result).rejects.toMatchObject({ code: "PRODUCT_FROZEN" });
  });

  test("PENDING items or an invalid runtime ladder are GRADE_LADDER_PENDING, not a stock of 0", async () => {
    await expect(count({ product_id: "card" }, facts({ pending: true, stock: 0 })).result).rejects.toMatchObject({
      code: "GRADE_LADDER_PENDING",
    });
    await expect(count({ product_id: "card" }, facts({ invalid: true })).result).rejects.toMatchObject({
      code: "GRADE_LADDER_PENDING",
    });
  });

  test("a grade outside the ladder in effect (the reserved values included) is VALIDATION_FAILED at /grade", async () => {
    for (const grade of ["legend", "UNGRADED", "PENDING"])
      await expect(count({ product_id: "card", grade }).result).rejects.toMatchObject({
        code: "VALIDATION_FAILED",
        errors: [{ pointer: "/grade" }],
      });
  });
});
