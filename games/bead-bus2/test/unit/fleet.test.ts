// 车队派生（B2-0006 §2 ① 第 3 步、B2-0011 §4）与读数对档位的距离（B2-0008 §3）。
import { describe, expect, test } from "vitest";
import { beadCounts, deriveFleet, SplitMix64, tierById, tierDistance, tierMisses } from "../../src/shared/index.ts";

describe("deriveFleet", () => {
  test("each colour's seats sum to its beads, split evenly (differ by ≤ 1), every car within the seat range", () => {
    const rng = new SplitMix64(3n);
    for (let n = 0; n < 500; n++) {
      const colors = 3 + rng.below(5);
      const beads: Record<string, number> = {};
      for (let i = 0; i < colors; i++) beads[String.fromCharCode(97 + i)] = 8 + rng.below(80);
      const seats = [
        { min: 4, max: 8 },
        { min: 6, max: 10 },
        { min: 8, max: 12 },
      ][rng.below(3)] as { min: number; max: number };
      const keys = Object.keys(beads);
      const lo = keys.reduce((s, k) => s + Math.ceil((beads[k] as number) / seats.max), 0);
      const hi = keys.reduce((s, k) => s + Math.floor((beads[k] as number) / seats.min), 0);
      const splittable = keys.every(
        (k) => Math.ceil((beads[k] as number) / seats.max) <= Math.floor((beads[k] as number) / seats.min),
      );
      if (!splittable || lo > hi) continue;
      for (const cars of [lo, Math.floor((lo + hi) / 2), hi]) {
        const fleet = deriveFleet(beads, cars, seats);
        expect(fleet.length).toBe(cars);
        for (const k of keys) {
          const mine = fleet.filter((c) => c.color === k).map((c) => c.seats);
          expect(mine.reduce((s, x) => s + x, 0)).toBe(beads[k]);
          expect(Math.max(...mine) - Math.min(...mine)).toBeLessThanOrEqual(1);
        }
        for (const c of fleet) {
          expect(c.seats).toBeGreaterThanOrEqual(seats.min);
          expect(c.seats).toBeLessThanOrEqual(Math.min(seats.max, 12));
        }
      }
    }
  });

  test("extra cars go to the colour furthest below its ideal share b·T/B", () => {
    // 40 + 20 beads, seats 4–10: at least 4 + 2 cars; T = 9 → ideal shares 6 and 3.
    expect(deriveFleet({ a: 40, b: 20 }, 9, { min: 4, max: 10 }).map((c) => `${c.color}${c.seats}`)).toEqual([
      "a7",
      "a7",
      "a7",
      "a7",
      "a6",
      "a6",
      "b7",
      "b7",
      "b6",
    ]);
  });

  test("an infeasible car count is refused", () => {
    expect(() => deriveFleet({ a: 10 }, 1, { min: 4, max: 8 })).toThrow(RangeError);
    expect(() => deriveFleet({ a: 10 }, 3, { min: 4, max: 8 })).toThrow(RangeError);
    expect(() => deriveFleet({ a: 10 }, 2, { min: 4, max: 13 })).toThrow(RangeError);
  });

  test("bead counts come from the rows", () => {
    expect(beadCounts(["ab.", "aa."])).toEqual({ a: 3, b: 1 });
  });
});

describe("tier distance", () => {
  test("zero inside every interval; probability gaps add, critical gaps count one eighth each", () => {
    const casual = tierById("casual");
    expect(tierDistance({ pGreedy: 0.8, pRand: 0.3, critical: 2 }, casual)).toBe(0);
    expect(tierDistance({ pGreedy: 0.4, pRand: 0.7, critical: 5 }, casual)).toBeCloseTo(0.1 + 0.1 + 2 / 8, 12);
    expect(tierMisses({ pGreedy: 0.4, pRand: 0.7, critical: 0 }, casual)).toEqual([
      { metric: "pGreedy", value: 0.4, bound: { min: 0.5 }, direction: "hard" },
      { metric: "pRand", value: 0.7, bound: { min: 0.15, max: 0.6 }, direction: "easy" },
      { metric: "critical", value: 0, bound: { min: 1, max: 3 }, direction: "easy" },
    ]);
    expect(tierMisses({ pGreedy: 0.2, pRand: 0.1, critical: 1 }, tierById("challenge"))).toEqual([
      { metric: "critical", value: 1, bound: { min: 3 }, direction: "easy" },
    ]);
  });
});
