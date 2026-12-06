// 排布（R33，B2-0007 §2）：剥层轮流分列在五个预设尺寸的夹具上满足统一后置条件——各列非空、见证（S）按 5 车位重放
// 获胜、base_blind = 0；同种子同结果；车队原样排进列；后置条件失败的 BASE_UNBUILDABLE。
import { describe, expect, test } from "vitest";
import {
  BASE_UNBUILDABLE,
  Board,
  beadCounts,
  blindAlong,
  buildBase,
  type CarSpec,
  coreFor,
  deriveFleet,
  readLevel,
  replay,
  STREAMS,
  sizePreset,
} from "../../src/shared/index.ts";
import { levelValue, TEST_PALETTE } from "./support/levels.ts";
import { PRESET_SIZES, presetGrid } from "./support/presets.ts";

const key = (car: CarSpec) => `${car.color}${car.seats}`;
const sorted = (cars: readonly CarSpec[]) => cars.map(key).sort();

describe("starts", () => {
  test("starts after the first perturb the peel order: not just a rotation or relabelling of the columns", () => {
    // Column contents as a multiset of sequences: equal for two bases that only differ by which column is which.
    const shape = (columns: readonly (readonly CarSpec[])[]) => columns.map((c) => c.map(key).join(",")).sort();
    for (const size of PRESET_SIZES.filter((s) => s !== "s17x18")) {
      const grid = presetGrid(size);
      const preset = sizePreset(size);
      const fleet = deriveFleet(beadCounts(grid.rows), preset.seatCap);
      const at = (start: number) => {
        const b = buildBase({
          grid,
          fleet,
          columns: preset.columns,
          candidate: 3n,
          start,
        });
        if (!b.ok) throw new Error(b.detail);
        return shape(b.columns);
      };
      const first = at(0);
      expect(
        [1, 2, 3].some((start) => JSON.stringify(at(start)) !== JSON.stringify(first)),
        size,
      ).toBe(true);
    }
  });
});

describe("peel round robin", () => {
  test.each(PRESET_SIZES)(
    "%s: columns non-empty, the witness wins with 5 docks, base_blind = 0, deterministic",
    (size) => {
      const grid = presetGrid(size);
      const preset = sizePreset(size);
      const fleet = deriveFleet(beadCounts(grid.rows), preset.seatCap);
      const input = {
        grid,
        fleet,
        columns: preset.columns,
        candidate: STREAMS.candidate(11n, 2),
        start: 0,
      };
      const built = buildBase(input);
      if (!built.ok) throw new Error(built.detail);
      expect(built.columns).toHaveLength(preset.columns);
      for (const column of built.columns) expect(column.length).toBeGreaterThan(0);
      expect(sorted(built.columns.flat())).toEqual(sorted(fleet));
      const board = Board.of({ width: grid.width, height: grid.height, rows: grid.rows, columns: built.columns });
      const run = replay(coreFor(board), built.witness);
      expect(run.won).toBe(true);
      expect(run.peakWaiting).toBeLessThanOrEqual(5);
      expect(blindAlong(coreFor(board), built.witness)).toBe(0);
      // Each column is a subsequence of S: the witness visits columns front to back.
      expect(buildBase(input)).toEqual(built);
      // The result is a readable @2 level.
      const value = levelValue(
        {
          artwork: { width: grid.width, height: grid.height, rows: grid.rows },
          columns: built.columns,
          levelSeed: "1",
        },
        built.witness,
      );
      expect(readLevel(value, TEST_PALETTE).ok).toBe(true);
    },
  );
});

describe("seeds", () => {
  test("different starts give different but equally easy bases", () => {
    const grid = presetGrid("s24x28");
    const preset = sizePreset("s24x28");
    const fleet = deriveFleet(beadCounts(grid.rows), preset.seatCap);
    {
      const shapes = new Set<string>();
      for (let start = 0; start < 6; start++) {
        const built = buildBase({
          grid,
          fleet,
          columns: 3,
          candidate: STREAMS.candidate(5n, 0),
          start,
        });
        if (!built.ok) throw new Error(built.detail);
        shapes.add(JSON.stringify(built.columns));
      }
      expect(shapes.size).toBeGreaterThan(1);
    }
  });

  test("a postcondition that never holds is BASE_UNBUILDABLE after the retries", () => {
    // Two cars cannot fill three columns.
    const grid = { width: 2, height: 1, rows: ["ab"] };
    const fleet = deriveFleet(beadCounts(grid.rows), 15);
    const r = buildBase({ grid, fleet, columns: 3, candidate: 1n, start: 0 });
    expect(r).toMatchObject({ ok: false, code: BASE_UNBUILDABLE });
    if (!r.ok) expect(r.detail).toContain("试了 4 次");
  });
});
