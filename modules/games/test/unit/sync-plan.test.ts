import { expect, test } from "vitest";
import { syncPlan } from "../../domain/sync-plan.ts";

const declared = (game_id: string, product_id: string, position = 0) => ({
  game_id,
  product_id,
  position,
  declaration: product_id,
});

test("new products are registered, declared ones refreshed, missing active ones deactivated", () => {
  const plan = syncPlan(
    [declared("g", "a", 0), declared("g", "b", 1), declared("g", "c", 2)],
    [
      { game_id: "g", product_id: "b", deactivated: false },
      { game_id: "g", product_id: "c", deactivated: true },
      { game_id: "g", product_id: "gone", deactivated: false },
      { game_id: "g", product_id: "long_gone", deactivated: true },
      { game_id: "removed_game", product_id: "x", deactivated: false },
    ],
  );
  expect(plan.register.map((p) => p.product_id)).toEqual(["a"]);
  expect(plan.refresh.map((p) => [p.product_id, p.reactivate])).toEqual([
    ["b", false],
    ["c", true],
  ]);
  expect(plan.deactivate).toEqual([
    { game_id: "g", product_id: "gone" },
    { game_id: "removed_game", product_id: "x" },
  ]);
});

test("the same product id in two games is two registrations", () => {
  const plan = syncPlan(
    [declared("g1", "a"), declared("g2", "a")],
    [{ game_id: "g1", product_id: "a", deactivated: false }],
  );
  expect(plan.register.map((p) => p.game_id)).toEqual(["g2"]);
  expect(plan.refresh.map((p) => p.game_id)).toEqual(["g1"]);
});
