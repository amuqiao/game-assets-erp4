// The constructive generator (ADR-0030, 必然可解): a level is built together with its winning play, so it is solvable
// by construction, never by search. The cars are drawn per colour from the beads' counts; the play dispatches a car
// exactly when the next bead has no car to board ("just in time"), so no bead ever waits and the dock never holds more
// cars than there are colours. The dispatch order is then dealt round-robin into the columns, which puts every car at
// the front of its column when the play needs it. The result is checked by the simulator before it is returned.
import { type Grid, gridStats, PALETTE } from "./art.ts";
import { LEVEL_FORMAT, type LevelInput, type RunOutcome, simulate, type TestCar, type TestLevel } from "./level.ts";
import { mulberry32, nextInt } from "./random.ts";
import type { LevelRow } from "./rows.ts";

export interface LevelStats {
  readonly ticks: number;
  readonly peakDock: number;
  readonly cars: number;
  readonly beads: number;
}

export interface BuiltLevel {
  readonly level: TestLevel;
  readonly stats: LevelStats;
}

/** Builds the level for `grid` from `seed` under `row`'s seat range, columns and waiting room. */
export function buildLevel(grid: Grid, seed: number, row: LevelRow): BuiltLevel {
  const random = mulberry32(seed);
  const stats = gridStats(grid);
  const beads = grid.flatMap((cells) => [...cells].filter((cell) => cell !== ".").map(Number));
  const supply: TestCar[][] = PALETTE.map(() => []);
  const seatSpan = row.seats.max - row.seats.min + 1;
  stats.perColor.forEach((count, color) => {
    let left = count;
    while (left > 0) {
      const seats = Math.min(row.seats.min + nextInt(random, seatSpan), left);
      (supply[color - 1] as TestCar[]).push({ color, seats });
      left -= seats;
    }
  });

  const order: TestCar[] = [];
  const taken = new Array<number>(PALETTE.length + 1).fill(0);
  const open = new Array<number>(PALETTE.length + 1).fill(0);
  const dispatches: { tick: number }[] = [];
  beads.forEach((color, tick) => {
    if (open[color] === 0) {
      const car = (supply[color - 1] as TestCar[])[taken[color] as number] as TestCar;
      taken[color] = (taken[color] as number) + 1;
      order.push(car);
      dispatches.push({ tick });
      open[color] = car.seats;
    }
    open[color] = (open[color] as number) - 1;
  });

  const columnCount = Math.min(row.columns, order.length);
  const columns: TestCar[][] = Array.from({ length: columnCount }, () => []);
  order.forEach((car, k) => {
    (columns[k % columnCount] as TestCar[]).push(car);
  });
  const witness: LevelInput[] = dispatches.map((d, k) => ({ tick: d.tick, column: k % columnCount }));
  const level: TestLevel = {
    format: LEVEL_FORMAT,
    seed,
    width: stats.width,
    height: stats.height,
    grid,
    dock: stats.colors,
    waiting: row.waiting,
    columns,
    witness,
  };
  const outcome: RunOutcome = simulate(level, witness);
  if (outcome.status !== "won")
    throw new Error(`generator bug: seed ${seed} built an unsolvable level (${outcome.status})`);
  return {
    level,
    stats: { ticks: outcome.ticks, peakDock: outcome.peakDock, cars: order.length, beads: beads.length },
  };
}
