// The constructive generator (ADR-0030): deterministic, and every level it builds is solvable — checked by running
// the winning play through the simulator and through the one reader of level files.
import { expect, test } from "vitest";
import {
  buildLevel,
  CYCLE_ROWS,
  INITIAL_ROWS,
  type LevelInput,
  levelJson,
  parseLevel,
  rowMisses,
  simulate,
} from "../../src/shared/index.ts";
import { randomGrid } from "./support/grids.ts";

const ROWS = [...INITIAL_ROWS, ...CYCLE_ROWS];

test("the same grid, seed and row always give the same level, byte for byte", () => {
  const grid = randomGrid(10, 3, 5);
  const row = INITIAL_ROWS[1] as (typeof ROWS)[number];
  expect(levelJson(buildLevel(grid, 77, row).level)).toBe(levelJson(buildLevel(grid, 77, row).level));
  expect(levelJson(buildLevel(grid, 77, row).level)).not.toBe(levelJson(buildLevel(grid, 78, row).level));
});

test("every generated level is solvable: its witness wins, and the file reader accepts it", () => {
  let built = 0;
  for (const row of ROWS)
    for (let seed = 0; seed < 25; seed++) {
      const grid = randomGrid(row.side.min + (seed % (row.side.max - row.side.min + 1)), seed, 2 + (seed % 5));
      const { level, stats } = buildLevel(grid, seed * 7919, row);
      const outcome = simulate(level, level.witness);
      expect(outcome.status, `${row.key} seed ${seed}`).toBe("won");
      const parsed = parseLevel(JSON.parse(levelJson(level)));
      expect(parsed.ok, `${row.key} seed ${seed}`).toBe(true);
      expect(stats.ticks).toBe(stats.beads);
      expect(stats.cars).toBe(level.columns.flat().length);
      built += 1;
    }
  expect(built).toBe(ROWS.length * 25);
});

test("the level follows its row: columns, seats and the waiting room", () => {
  const row = INITIAL_ROWS[0] as (typeof ROWS)[number];
  const { level } = buildLevel(randomGrid(8, 1, 4), 5, row);
  expect(level.columns).toHaveLength(row.columns);
  expect(level.waiting).toBe(row.waiting);
  expect(level.dock).toBe(4);
  for (const car of level.columns.flat()) expect(car.seats).toBeLessThanOrEqual(row.seats.max);
  expect(rowMisses(row, { width: level.width, height: level.height, columns: level.columns.length, cars: 5 })).toEqual(
    [],
  );
  expect(rowMisses(row, { width: 9, height: 5, columns: 3, cars: 99 })).toEqual(["width", "height", "columns", "cars"]);
});

test("a level with fewer cars than columns uses fewer columns", () => {
  const { level } = buildLevel(["11", "11"], 1, {
    ...(INITIAL_ROWS[0] as (typeof ROWS)[number]),
    seats: { min: 4, max: 4 },
  });
  expect(level.columns).toHaveLength(1);
});

test("the witness is needed: taking a dispatch away, or dispatching in the wrong order, no longer wins", () => {
  const { level } = buildLevel(randomGrid(8, 9, 4), 11, INITIAL_ROWS[0] as (typeof ROWS)[number]);
  const dropped = level.witness.slice(1);
  expect(simulate(level, dropped).status).not.toBe("won");
  const swapped: LevelInput[] = level.witness.map((input, i) =>
    i === 0 ? { ...input, column: (input.column + 1) % level.columns.length } : input,
  );
  expect(simulate(level, swapped).status).not.toBe("won");
  const tampered = JSON.parse(levelJson({ ...level, witness: dropped }));
  expect(parseLevel(tampered)).toMatchObject({ ok: false });
});
