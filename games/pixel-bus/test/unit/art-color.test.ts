import { describe, expect, test } from "vitest";
import { readLevelDistinct } from "../../src/server/art/level-distinct.ts";
import { deltaE2000, type Lab } from "../../src/shared/artwork/color.ts";
import { PALETTE } from "../../src/shared/core/palette.ts";
import { PICTURE_MIN_DELTA_E } from "../../src/shared/limits.ts";

// Sharma, Wu, Dalal (2005) 附录的测试数据（含色相角跨 180°/360° 边界与近中性色的各分支）。
const SHARMA: readonly [Lab, Lab, number][] = [
  [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
  [[50, 3.1571, -77.2803], [50, 0, -82.7485], 2.8615],
  [[50, 2.8361, -74.02], [50, 0, -82.7485], 3.4412],
  [[50, -1.3802, -84.2814], [50, 0, -82.7485], 1.0],
  [[50, 0, 0], [50, -1, 2], 2.3669],
  [[50, 2.5, 0], [73, 25, -18], 27.1492],
  [[50, 2.5, 0], [61, -5, 29], 22.8977],
  [[50, 2.5, 0], [56, -27, -3], 31.903],
  [[50, 2.5, 0], [58, 24, 15], 19.4535],
  [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
  [[63.0109, -31.0961, -5.8663], [62.8187, -29.7946, -4.0864], 1.263],
  [[35.0831, -44.1164, 3.7933], [35.0232, -40.0716, 1.5901], 1.8645],
  [[36.4612, 47.858, 18.3852], [36.2715, 50.5065, 21.2231], 1.4146],
  [[2.0776, 0.0795, -1.135], [0.9033, -0.0636, -0.5514], 0.9082],
];

describe("deltaE2000", () => {
  test.each(SHARMA)("matches the Sharma 2005 reference %#", (a, b, expected) => {
    expect(deltaE2000(a, b)).toBeCloseTo(expected, 4);
    expect(deltaE2000(b, a)).toBeCloseTo(expected, 4);
  });
});

describe("readLevelDistinct", () => {
  const key = (hex: string) => (PALETTE.find((c) => c.hex === hex) as (typeof PALETTE)[number]).key;
  const level = (rows: string[]) => ({
    id: 1,
    artwork: { width: rows[0]?.length as number, height: rows.length, palette: {}, rows },
  });

  test("a level whose closest pair is below the minimum is flagged with the merges a re-production would do", () => {
    const [x, y] = PALETTE.flatMap((a, i) => PALETTE.slice(i + 1).map((b) => [a.key, b.key] as const)).find(
      ([a, b]) =>
        readLevelDistinct(level([`${a}${b}`])).closest?.deltaE !== undefined &&
        (readLevelDistinct(level([`${a}${b}`])).closest?.deltaE as number) < PICTURE_MIN_DELTA_E,
    ) as readonly [string, string];
    const r = readLevelDistinct(level([`${x}${x}${y}`]));
    expect(r.ok).toBe(false);
    expect(r.wouldMerge.map((m) => [m.from, m.into, m.reason])).toEqual([[y, x, "distinct"]]);
  });

  test("a single-color level passes", () => {
    const r = readLevelDistinct(level([key("#14101e").repeat(3)]));
    expect(r).toMatchObject({ ok: true, closest: null, wouldMerge: [] });
  });
});
