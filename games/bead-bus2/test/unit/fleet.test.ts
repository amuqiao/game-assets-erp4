// 车队（B2-0007 §1，R1、R27）：每色 ⌈b ÷ Smax⌉ 辆、色内座位差 ≤ 1、珠子数 < Smax 的颜色 1 辆且座位 = 珠子数；
// 车数由画作与 Smax 唯一决定。
import { describe, expect, test } from "vitest";
import { beadCounts, deriveFleet, fleetSize, SIZE_PRESETS, splitColor } from "../../src/shared/index.ts";
import { PRESET_SIZES, presetGrid } from "./support/presets.ts";

describe("deriveFleet", () => {
  test("each colour splits into ⌈b ÷ Smax⌉ cars with seats differing by at most one", () => {
    expect(splitColor(100, 45)).toEqual([34, 33, 33]);
    expect(splitColor(90, 45)).toEqual([45, 45]);
    expect(splitColor(91, 45)).toEqual([31, 30, 30]);
    expect(splitColor(15, 15)).toEqual([15]);
    expect(splitColor(16, 15)).toEqual([8, 8]);
  });

  test("a colour with fewer beads than Smax is one car seating all of them (an accent colour stays a small car)", () => {
    expect(splitColor(3, 24)).toEqual([3]);
    expect(deriveFleet({ b: 30, a: 2 }, 24)).toEqual([
      { color: "a", seats: 2 },
      { color: "b", seats: 15 },
      { color: "b", seats: 15 },
    ]);
  });

  test("the fleet conserves beads per colour and the car count is Σ⌈b ÷ Smax⌉ within R27's bounds", () => {
    for (const size of PRESET_SIZES) {
      const grid = presetGrid(size);
      const seatCap = (SIZE_PRESETS.find((p) => p.key === size) as { seatCap: number }).seatCap;
      const counts = beadCounts(grid.rows);
      const fleet = deriveFleet(counts, seatCap);
      for (const [color, b] of Object.entries(counts)) {
        const own = fleet.filter((c) => c.color === color).map((c) => c.seats);
        expect(own.reduce((s, x) => s + x, 0)).toBe(b);
        expect(Math.max(...own) - Math.min(...own)).toBeLessThanOrEqual(1);
        expect(Math.max(...own)).toBeLessThanOrEqual(seatCap);
      }
      const total = Object.values(counts).reduce((s, b) => s + b, 0);
      const n = Object.keys(counts).length;
      expect(fleet.length).toBe(fleetSize(counts, seatCap));
      expect(fleet.length).toBeGreaterThanOrEqual(Math.ceil(total / seatCap));
      expect(fleet.length).toBeLessThan(total / seatCap + n);
    }
  });

  test("R27's example: 38×52 evenly split, Smax 45 — 12 colours 48 cars, 16 colours 48 cars, 20 colours 60 cars", () => {
    const even = (colors: number): Record<string, number> => {
      const keys = "abcdefghijklmnopqrst".slice(0, colors);
      const base = Math.floor(1976 / colors);
      return Object.fromEntries([...keys].map((k, i) => [k, base + (i < 1976 - base * colors ? 1 : 0)]));
    };
    expect(fleetSize(even(12), 45)).toBe(48);
    expect(fleetSize(even(16), 45)).toBe(48);
    expect(fleetSize(even(20), 45)).toBe(60);
  });

  test("bad input is a caller error", () => {
    expect(() => deriveFleet({}, 15)).toThrow(RangeError);
    expect(() => deriveFleet({ a: 3 }, 0)).toThrow(RangeError);
    expect(() => deriveFleet({ a: 3 }, 65)).toThrow(RangeError);
    expect(() => splitColor(0, 15)).toThrow(RangeError);
  });
});
