// 出关改进（B2-0006 / B2-0007 / B2-0008 实现修订「出关改进」）：颜色遮挡度、遮挡变体车队、准入派生的车队集合、
// 多起点搜索的确定性与评估预算，以及真实生图画作（热气球 c1）的命中率回归。真实画作夹具来自开发库的 OpenAI 生图
// （test/fixtures/artworks/real.json）：改进前 32 个种子全部停在 pRand = pGreedy = 1、critical = 0。
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { artworkPng, EVALUATIONS_MAX } from "../../src/server/index.ts";
import { admitArtwork } from "../../src/server/make/admit.ts";
import { searchSeed } from "../../src/server/search/climb.ts";
import {
  analyze,
  Board,
  beadCounts,
  curveRowByKey,
  DOCKS,
  deriveFleet,
  Geometry,
  OCCLUSION_SCALE,
  occludedColors,
  occlusion,
  RuleCore,
  rowTier,
  SplitMix64,
  STATE_LIMIT,
  splitMix64,
  tierDistance,
} from "../../src/shared/index.ts";

interface Art {
  readonly name: string;
  readonly row: string;
  readonly width: number;
  readonly height: number;
  readonly rows: readonly string[];
}
const REAL = JSON.parse(readFileSync(new URL("../fixtures/artworks/real.json", import.meta.url), "utf8")) as Art[];
const balloon = REAL.find((a) => a.name === "hot-air-balloon") as Art;
const geometryOf = (art: Art) => new Geometry(art.width, art.height, art.rows);

describe("occlusion", () => {
  test("a colour fully enclosed by another is 1, a colour that peels itself from the bottom is 0", () => {
    const g = new Geometry(3, 3, ["aaa", "aba", "aaa"]);
    expect(occlusion(g)).toEqual([0, OCCLUSION_SCALE]);
    expect(occludedColors(g)).toEqual(["b"]);
  });

  test("empty cells reach the bottom only when they connect to it; a bottom-row bead is at the exit", () => {
    // b sits behind a's top row but has an empty corridor to the bottom on the right; c's pocket is sealed by a.
    const g = new Geometry(4, 4, ["aaaa", "acab", "aaa.", "aaa."]);
    const level = occlusion(g);
    expect(level[g.colorIndex("a")]).toBe(0);
    expect(level[g.colorIndex("b")]).toBe(0);
    expect(level[g.colorIndex("c")]).toBe(OCCLUSION_SCALE);
  });

  test("the real hot-air balloon: the orange band is fully hidden, the blue band partly, the rest peel themselves", () => {
    const g = geometryOf(balloon);
    expect(occludedColors(g)).toEqual(["o", "u"]);
    expect(occlusion(g)[g.colorIndex("o")]).toBe(OCCLUSION_SCALE);
  });
});

describe("heavy fleet variants", () => {
  const seats = { min: 6, max: 10 };

  test("heavy colours are split into as many cars as their seats allow, in order, until the car count runs out", () => {
    const beads = beadCounts(balloon.rows); // u 44, o 44, j 44, q 28, h 12
    const plain = deriveFleet(beads, 22, seats);
    const heavy = deriveFleet(beads, 22, seats, ["o", "u"]);
    const cars = (fleet: readonly { color: string }[], color: string) => fleet.filter((c) => c.color === color).length;
    expect(cars(plain, "o")).toBe(6);
    // Every colour's minimum is u 5, o 5, j 5, q 3, h 2 = 20: the two spare cars all go to o first.
    expect([cars(heavy, "o"), cars(heavy, "u")]).toEqual([7, 5]);
    const roomy = deriveFleet(beads, 24, seats, ["o", "u"]);
    expect([cars(roomy, "o"), cars(roomy, "u")]).toEqual([7, 7]); // ⌊44 / 6⌋ each
    expect(heavy).toHaveLength(22);
    // At the lowest car count the heavy colours get what is left after every colour's minimum.
    const tight = deriveFleet(beads, 20, seats, ["o"]);
    expect(cars(tight, "o")).toBe(5 + (20 - [5, 5, 5, 3, 2].reduce((s, x) => s + x, 0)));
  });

  test("conservation, even split within a colour and the seat range hold for every variant", () => {
    const rng = new SplitMix64(11n);
    for (let n = 0; n < 300; n++) {
      const keys = ["a", "b", "c", "d", "e"].slice(0, 3 + rng.below(3));
      const beads = Object.fromEntries(keys.map((k) => [k, 12 + rng.below(50)]));
      const lo = keys.reduce((s, k) => s + Math.ceil((beads[k] as number) / seats.max), 0);
      const hi = keys.reduce((s, k) => s + Math.floor((beads[k] as number) / seats.min), 0);
      if (keys.some((k) => Math.ceil((beads[k] as number) / seats.max) > Math.floor((beads[k] as number) / seats.min)))
        continue;
      const heavy = keys.filter(() => rng.below(2) === 0);
      for (let cars = lo; cars <= hi; cars++) {
        const fleet = deriveFleet(beads, cars, seats, heavy);
        expect(fleet).toHaveLength(cars);
        for (const k of keys) {
          const mine = fleet.filter((c) => c.color === k).map((c) => c.seats);
          expect(mine.reduce((s, x) => s + x, 0)).toBe(beads[k]);
          expect(Math.max(...mine) - Math.min(...mine)).toBeLessThanOrEqual(1);
          for (const s of mine) expect(s >= seats.min && s <= seats.max).toBe(true);
        }
      }
    }
  });

  test("a heavy colour that is not in the artwork is a defect", () => {
    expect(() => deriveFleet({ a: 20 }, 2, seats, ["z"])).toThrow(RangeError);
  });

  test("admission derives the plain fleet and each occlusion-heavy variant per car count, without duplicates", () => {
    const row = curveRowByKey("c1");
    const out = admitArtwork(
      artworkPng({ width: balloon.width, height: balloon.height, rows: [...balloon.rows] }),
      row,
    );
    if (!out.ok) throw new Error(out.detail);
    const { fleets } = out.admission;
    const keys = fleets.map((f) => f.map((c) => `${c.color}${c.seats}`).join(","));
    expect(new Set(keys).size).toBe(fleets.length);
    const counts = [...new Set(fleets.map((f) => f.length))];
    expect(counts).toEqual([20, 21, 22, 23, 24]);
    const beads = beadCounts(balloon.rows);
    for (const cars of counts) {
      const mine = fleets.filter((f) => f.length === cars).map((f) => f.map((c) => `${c.color}${c.seats}`).join(","));
      expect(mine[0]).toBe(
        deriveFleet(beads, cars, rowTier(row).seats)
          .map((c) => `${c.color}${c.seats}`)
          .join(","),
      );
      // 20 cars is every colour's minimum (no spare car: the variants coincide with the plain fleet); from 23 cars on,
      // o-heavy and o-then-u-heavy differ.
      expect(mine).toHaveLength(({ 20: 1, 21: 2, 22: 2, 23: 3, 24: 3 } as Record<number, number>)[cars] as number);
    }
  });
});

describe("multi-start search", () => {
  const row = curveRowByKey("c1");
  const tier = rowTier(row);
  const admitted = admitArtwork(
    artworkPng({ width: balloon.width, height: balloon.height, rows: [...balloon.rows] }),
    row,
  );
  if (!admitted.ok) throw new Error(admitted.detail);
  const { fleets } = admitted.admission;
  const geometry = geometryOf(balloon);
  const seeds = splitMix64(1n, 8);

  test("hit-rate regression on the real hot-air balloon (c1): fixed seeds reach the casual tier, confirmed by full analysis", () => {
    // Seeds 0, 4 and 6 of the stream from 1 hit within a few dozen evaluations; before the change no seed hit at all.
    for (const i of [0, 4, 6]) {
      const found = searchSeed({ geometry, row, fleets, seed: seeds[i] as bigint });
      expect(found.status).toBe("SOLVED");
      expect(found.distance).toBe(0);
      const full = analyze(new RuleCore(new Board(geometry, found.columns), { docks: DOCKS, waitCapacity: 3 }), {
        stateLimit: STATE_LIMIT,
      });
      if (full.status !== "COMPLETE" || full.readings === null) throw new Error("the balloon levels enumerate");
      expect(tierDistance(full.readings, tier)).toBe(0);
    }
  });

  test("the same input gives the same candidate", () => {
    const a = searchSeed({ geometry, row, fleets, seed: seeds[4] as bigint });
    const b = searchSeed({ geometry, row, fleets, seed: seeds[4] as bigint });
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  });

  test("an artwork that cannot be made casual spends exactly the evaluation budget over several starts and returns its nearest level", () => {
    // Four vertical stripes open to the bottom: every colour peels itself, any order wins, the casual band is out of reach.
    const stripes = Array.from({ length: 10 }, () => "aaabbbcccddd");
    const g = new Geometry(12, 10, stripes);
    const plain = [14, 15, 16].map((cars) => deriveFleet(beadCounts(stripes), cars, { min: 6, max: 10 }));
    const found = searchSeed({ geometry: g, row: curveRowByKey("p4"), fleets: plain, seed: 5n });
    expect(found.evaluations).toBe(EVALUATIONS_MAX);
    expect(found.status).toBe("SOLVED");
    expect(found.distance).toBeGreaterThan(0);
    expect(found.readings).toEqual({ pRand: 1, pGreedy: 1, critical: 0 });
  });
});
