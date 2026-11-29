// 求解器性能门槛（B2-0011 §5，暂定）：精确求解 p99 ≤ 50 ms、便宜档读数 p95 ≤ 150 ms、≤ 20 万状态的全枚举 ≤ 10 s；
// 挑战档上限的大关（4 列 30 车、7 色、上限 2）记录状态数与耗时。关卡集固定：设计包 5 张真实画作按各曲线行缩成格网
// （test/fixtures/artworks/samples.json），每张按行的车数派生车队、种子洗牌发列。超出门槛先查原因，不放宽数值。
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  analyze,
  Board,
  beadCounts,
  type CarSpec,
  curveRowByKey,
  DOCKS,
  deriveFleet,
  Geometry,
  outcomeTable,
  quickReadings,
  RuleCore,
  rowTier,
  SplitMix64,
  STATE_LIMIT,
  solve,
} from "../../src/shared/index.ts";

interface Art {
  readonly name: string;
  readonly row: string;
  readonly width: number;
  readonly height: number;
  readonly rows: readonly string[];
}
const ARTS = JSON.parse(readFileSync(new URL("../fixtures/artworks/samples.json", import.meta.url), "utf8")) as Art[];

/** 能派生的车数（行的区间 ∩ 每色可拆的区间）。 */
function feasibleCars(art: Art): number[] {
  const row = curveRowByKey(art.row);
  const { seats } = rowTier(row);
  const b = Object.values(beadCounts(art.rows));
  if (b.some((x) => Math.ceil(x / seats.max) > Math.floor(x / seats.min))) return [];
  const lo = Math.max(
    row.cars.min,
    b.reduce((s, x) => s + Math.ceil(x / seats.max), 0),
  );
  const hi = Math.min(
    row.cars.max,
    b.reduce((s, x) => s + Math.floor(x / seats.min), 0),
  );
  return Array.from({ length: Math.max(0, hi - lo + 1) }, (_, i) => lo + i);
}

function arrange(fleet: readonly CarSpec[], columns: number, rng: SplitMix64): CarSpec[][] {
  const order = [...fleet];
  for (let i = order.length - 1; i >= 1; i--) {
    const j = rng.below(i + 1);
    [order[i], order[j]] = [order[j] as CarSpec, order[i] as CarSpec];
  }
  const out: CarSpec[][] = Array.from({ length: columns }, () => []);
  order.forEach((car, i) => {
    (out[i % columns] as CarSpec[]).push(car);
  });
  return out;
}

/** 固定关卡集：每张可派生的画作 × 5 个排列（车数与列数由种子在行里取）。 */
function levels(): { name: string; core: RuleCore }[] {
  const rng = new SplitMix64(20261130n);
  return ARTS.flatMap((art) => {
    const cars = feasibleCars(art);
    if (cars.length === 0) return [];
    const row = curveRowByKey(art.row);
    const tier = rowTier(row);
    const geometry = new Geometry(art.width, art.height, art.rows);
    return Array.from({ length: 5 }, (_, i) => {
      const t = cars[rng.below(cars.length)] as number;
      const shapes = tier.shapes.filter((s) => s.cars.min <= t && t <= s.cars.max);
      const shape = shapes[rng.below(shapes.length)] as (typeof shapes)[number];
      const k = shape.columns.min + rng.below(shape.columns.max - shape.columns.min + 1);
      const board = new Board(geometry, arrange(deriveFleet(beadCounts(art.rows), t, tier.seats), k, rng));
      return {
        name: `${art.name}/${art.row}/${i}`,
        core: new RuleCore(board, { docks: DOCKS, waitCapacity: tier.waitCapacity }),
      };
    });
  });
}

const quantile = (xs: readonly number[], p: number): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))] as number;
};
const timed = <T>(work: () => T): [T, number] => {
  const t0 = performance.now();
  const value = work();
  return [value, performance.now() - t0];
};

describe("solver performance gates (provisional)", () => {
  const set = levels();

  test("exact solve: p99 ≤ 50 ms on the fixed tier-range set", () => {
    const ms: number[] = [];
    const status = { SOLVED: 0, UNSOLVABLE: 0, BUDGET_EXHAUSTED: 0 };
    for (const { core } of set) {
      const [r, t] = timed(() => solve(core, { nodeBudget: 200_000 }));
      ms.push(t);
      status[r.status]++;
    }
    console.info("exact solve", {
      levels: set.length,
      status,
      p50: quantile(ms, 0.5),
      p99: quantile(ms, 0.99),
      max: Math.max(...ms),
    });
    expect(set.length).toBeGreaterThanOrEqual(200);
    expect(quantile(ms, 0.99)).toBeLessThanOrEqual(50);
  });

  test("cheap readings: p95 ≤ 150 ms (64 games while climbing; 1 024 for the final read recorded)", () => {
    const climb: number[] = [];
    const final: number[] = [];
    for (const { core } of set) {
      const table = outcomeTable(core);
      if (solve(core, { nodeBudget: 200_000, table }).status !== "SOLVED") continue;
      climb.push(timed(() => quickReadings(core, { nodeBudget: 200_000, rollouts: 64, seed: 1, table }))[1]);
      final.push(timed(() => quickReadings(core, { nodeBudget: 200_000, rollouts: 1024, seed: 1 }))[1]);
    }
    console.info("cheap readings", {
      levels: climb.length,
      climb: { p50: quantile(climb, 0.5), p95: quantile(climb, 0.95), max: Math.max(...climb) },
      final: { p50: quantile(final, 0.5), p95: quantile(final, 0.95), max: Math.max(...final) },
    });
    expect(quantile(climb, 0.95)).toBeLessThanOrEqual(150);
  });

  test("full enumeration: every run within 200 000 states finishes in ≤ 10 s", () => {
    const ms: number[] = [];
    const states: number[] = [];
    let overLimit = 0;
    for (const { core } of set) {
      const [r, t] = timed(() => analyze(core, { stateLimit: STATE_LIMIT }));
      if (r.status === "STATE_LIMIT") {
        overLimit++;
        continue;
      }
      ms.push(t);
      states.push(r.states);
      expect(t).toBeLessThanOrEqual(10_000);
    }
    console.info("full enumeration", {
      complete: ms.length,
      overLimit,
      ms: { p50: quantile(ms, 0.5), p95: quantile(ms, 0.95), max: Math.max(...ms) },
      states: { p50: quantile(states, 0.5), p95: quantile(states, 0.95), max: Math.max(...states) },
    });
  });

  test("challenge-tier ceiling (4 columns, 30 cars, 7 colours, cap 2): states, enumeration and cheap readings recorded", () => {
    const rng = new SplitMix64(7n);
    const runs: {
      name: string;
      status: string;
      states: number;
      analyzeMs: number;
      climbMs: number;
      finalMs: number;
    }[] = [];
    for (const art of ARTS.filter((a) => a.row === "c3" && feasibleCars(a).includes(30))) {
      const geometry = new Geometry(art.width, art.height, art.rows);
      if (geometry.colorKeys.length !== 7) continue;
      for (let i = 0; i < 4; i++) {
        const fleet = deriveFleet(beadCounts(art.rows), 30, rowTier(curveRowByKey("c3")).seats);
        const core = new RuleCore(new Board(geometry, arrange(fleet, 4, rng)), { docks: DOCKS, waitCapacity: 2 });
        const [a, analyzeMs] = timed(() => analyze(core, { stateLimit: STATE_LIMIT }));
        const [, climbMs] = timed(() => quickReadings(core, { nodeBudget: 200_000, rollouts: 64, seed: 3 }));
        const [, finalMs] = timed(() => quickReadings(core, { nodeBudget: 200_000, rollouts: 1024, seed: 3 }));
        runs.push({ name: `${art.name}/${i}`, status: a.status, states: a.states, analyzeMs, climbMs, finalMs });
        expect(analyzeMs).toBeLessThanOrEqual(10_000);
      }
    }
    console.info("challenge ceiling", runs);
    expect(runs.length).toBeGreaterThan(0);
    expect(
      quantile(
        runs.map((r) => r.climbMs),
        0.95,
      ),
    ).toBeLessThanOrEqual(150);
  });
});
