// 求解与读数的性能门槛（B2-0014 §4，暂定，首轮基准后修订一次）：按预设尺寸分组——
//   单次评估（快档读数）p95：17×18 / 24×28 ≤ 20 ms、30×32 ≤ 50 ms、38×42 / 38×52 ≤ 200 ms；
//   精测 p95：≤ 2 s、≤ 10 s、≤ 30 s。
// 关卡集固定：五个预设尺寸的夹具（test/unit/support/presets.ts）× 三个排布策略 × 4 个起点的基础关。单关出关耗时
// （4 线程、8 候选）属出关编排，在编排的基准里量。超出门槛先查原因，不放宽数值。
import { describe, expect, test } from "vitest";
import {
  Board,
  beadCounts,
  buildBase,
  deriveFleet,
  LAYOUT_KEYS,
  preciseReadings,
  quickReadings,
  type SizeKey,
  STREAMS,
  sizePreset,
} from "../../src/shared/index.ts";
import { PRESET_SIZES, presetGrid } from "../unit/support/presets.ts";

const GROUPS: readonly { readonly sizes: readonly SizeKey[]; readonly quickMs: number; readonly preciseMs: number }[] =
  [
    { sizes: ["s17x18", "s24x28"], quickMs: 20, preciseMs: 2_000 },
    { sizes: ["s30x32"], quickMs: 50, preciseMs: 10_000 },
    { sizes: ["s38x42", "s38x52"], quickMs: 200, preciseMs: 30_000 },
  ];

interface Case {
  readonly name: string;
  readonly board: Board;
  readonly witness: readonly number[];
}

function cases(size: SizeKey): Case[] {
  const grid = presetGrid(size);
  const preset = sizePreset(size);
  const fleet = deriveFleet(beadCounts(grid.rows), preset.seatCap);
  return LAYOUT_KEYS.flatMap((layout) =>
    Array.from({ length: 4 }, (_, start): Case[] => {
      const b = buildBase({
        layout,
        grid,
        fleet,
        columns: preset.columns,
        candidate: STREAMS.candidate(20261130n, 0),
        start,
      });
      if (!b.ok) throw new Error(`${size}/${layout}/${start}: ${b.detail}`);
      const board = Board.of({ width: grid.width, height: grid.height, rows: grid.rows, columns: b.columns });
      return [{ name: `${size}/${layout}/${start}`, board, witness: b.witness }];
    }).flat(),
  );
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

describe("readings performance gates by preset size (provisional, B2-0014 §4)", () => {
  test.each(GROUPS)("quick readings p95 within the gate: $sizes", ({ sizes, quickMs }) => {
    const ms: number[] = [];
    let unknown = 0;
    for (const size of sizes)
      for (const c of cases(size)) {
        const [r, t] = timed(() => quickReadings(c.board, { witness: c.witness }));
        ms.push(t);
        if (r.status !== "SOLVED" || !r.exact) unknown++;
      }
    console.info("quick", {
      sizes,
      levels: ms.length,
      unknown,
      p50: quantile(ms, 0.5),
      p95: quantile(ms, 0.95),
      max: Math.max(...ms),
    });
    expect(quantile(ms, 0.95)).toBeLessThanOrEqual(quickMs);
  });

  test.each(GROUPS)("precise readings p95 within the gate: $sizes", ({ sizes, preciseMs }) => {
    const ms: number[] = [];
    let exact = 0;
    for (const size of sizes)
      for (const c of cases(size).filter((_, i) => i % 4 === 0)) {
        const [r, t] = timed(() => preciseReadings(c.board, { witness: c.witness, seed: 1 }));
        ms.push(t);
        if (r.status === "SOLVED" && r.exact) exact++;
      }
    console.info("precise", {
      sizes,
      levels: ms.length,
      exact,
      p50: quantile(ms, 0.5),
      p95: quantile(ms, 0.95),
      max: Math.max(...ms),
    });
    expect(quantile(ms, 0.95)).toBeLessThanOrEqual(preciseMs);
  });
});

test("every preset has a fixture", () => {
  expect(PRESET_SIZES).toHaveLength(5);
});
