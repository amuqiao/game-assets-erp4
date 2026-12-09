// 选择器（B2-0016 §4）：`profile` 按损失、保真分、序号排；`admitted` 按序号取；重复跳过；不足照数交出。
import { describe, expect, test } from "vitest";
import { PICK_CRAFTS, type PickInput, pickArtworks } from "../../src/server/art/pick-craft.ts";

const grid = (n: number) => [`r${n}`];
const at = (rows: readonly string[], admitted: boolean, loss: number, fidelity: number | null): PickInput => ({
  rows,
  admitted,
  loss,
  fidelity,
});

describe("pick_craft/profile", () => {
  test("ranks by loss, then higher fidelity with a missing fidelity last, then position", () => {
    const candidates = [
      at(grid(0), true, 0.2, null),
      at(grid(1), true, 0.1, null),
      at(grid(2), true, 0.1, 0.5),
      at(grid(3), true, 0.2, null),
    ];
    expect(pickArtworks("profile", candidates, 4).picked).toEqual([2, 1, 0, 3]);
  });
});

describe("pick_craft/admitted", () => {
  test("takes admitted candidates in order, whatever their loss", () => {
    const candidates = [
      at(grid(0), false, 0, null),
      at(grid(1), true, 0.9, null),
      at(grid(2), true, 0.1, null),
      at(grid(3), true, 0, null),
    ];
    expect(pickArtworks("admitted", candidates, 2).picked).toEqual([1, 2]);
  });
});

describe("selector", () => {
  test("a grid equal to an earlier one is marked and never picked", () => {
    const candidates = [at(grid(0), true, 0.5, null), at(grid(0), true, 0, null), at(grid(1), true, 0.4, null)];
    for (const craft of PICK_CRAFTS.keys) {
      const result = pickArtworks(craft, candidates, 3);
      expect(result.duplicateOf).toEqual([null, 0, null]);
      expect(result.picked).not.toContain(1);
    }
  });

  test("hands over what is eligible when fewer than count, and nothing when none is admitted", () => {
    for (const craft of PICK_CRAFTS.keys) {
      expect(pickArtworks(craft, [at(grid(0), true, 0, null), at(grid(1), false, 0, null)], 3).picked).toEqual([0]);
      expect(pickArtworks(craft, [at(grid(0), false, 0, null)], 1).picked).toEqual([]);
    }
  });

  test("names the rule it used", () => {
    expect(pickArtworks("admitted", [at(grid(0), true, 0, null)], 1).rule).toBe(PICK_CRAFTS.ref("admitted"));
  });
});
