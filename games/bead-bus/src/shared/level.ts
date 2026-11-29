// The test level format `bead-bus-test-level@0` and its simplified rules (ADR-0030: a quick, deterministic, always
// solvable stand-in until the real game is designed; the real format will carry a different name).
//
// The rules, in whole ticks (the outcome never depends on frame rate):
// - The beads of the artwork wait on a conveyor in row-major order. Cars wait in columns, the front car of a column
//   can be dispatched into the dock (at most `dock` cars there). A player input is "dispatch the front car of column c
//   at tick t"; at most one per tick, ticks strictly increasing.
// - Every tick: first the tick's input (if any) is applied, then exactly one bead moves, in this order:
//   1. the oldest waiting bead that a dock car of its colour with a free seat can take boards that car;
//   2. else the next conveyor bead (if any) boards a dock car of its colour, or joins the waiting beads — more than
//      `waiting` of them is a loss (overflow);
//   3. else nothing moves.
//   A car with no free seat leaves the dock at once.
// - The level is won when the conveyor and the waiting beads are both empty; reaching `tickLimit` is a loss (timeout);
//   an input that cannot be applied makes the run invalid (it is not a player move).
import { type Grid, gridShapeProblems, gridStats, PALETTE } from "./art.ts";
import { SEED_LIMIT } from "./random.ts";

export const LEVEL_FORMAT = "bead-bus-test-level@0";

export interface TestCar {
  readonly color: number;
  readonly seats: number;
}

/** One player input: dispatch the front car of `column` at `tick`. */
export interface LevelInput {
  readonly tick: number;
  readonly column: number;
}

export interface TestLevel {
  readonly format: typeof LEVEL_FORMAT;
  /** The candidate seed the level was generated from. */
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  readonly grid: Grid;
  /** How many cars the dock holds. */
  readonly dock: number;
  /** How many beads may wait before the level is lost. */
  readonly waiting: number;
  /** Cars per column, front first. */
  readonly columns: readonly (readonly TestCar[])[];
  /** A winning input sequence: proof the level can be solved. */
  readonly witness: readonly LevelInput[];
}

export const LEVEL_LIMITS = { maxSide: 64, maxDock: 16, maxWaiting: 16, maxColumns: 8, maxSeats: 99 } as const;

/** The beads' colours (1–8) in conveyor order. */
export function beadsOf(grid: Grid): number[] {
  return grid.flatMap((row) => [...row].filter((cell) => cell !== ".").map(Number));
}

/** The tick at which a run that has not been won is lost. */
export function tickLimit(beadCount: number): number {
  return 4 * beadCount + 16;
}

export type RunOutcome =
  | { readonly status: "won"; readonly ticks: number; readonly peakDock: number; readonly peakWaiting: number }
  | { readonly status: "lost"; readonly reason: "overflow" | "timeout"; readonly ticks: number }
  | {
      readonly status: "invalid";
      readonly reason: "order" | "no_column" | "column_empty" | "dock_full";
      readonly tick: number;
    };

/** A run that has ended (not `invalid`: that is a verdict on an input sequence, never a state of a run). */
export type FinalOutcome = Extract<RunOutcome, { status: "won" | "lost" }>;

export type DispatchRefusal = "no_column" | "column_empty" | "dock_full";

export interface DockCar {
  readonly color: number;
  seats: number;
}

/**
 * The state of a run between ticks: plain data (JSON-safe, no classes, no functions), fully determined by the level and
 * the inputs so far. `step` advances it in place (the server's search runs it millions of times, so no copy per tick).
 */
export interface RunState {
  readonly level: TestLevel;
  /** The beads' colours in conveyor order. */
  readonly beads: readonly number[];
  /** The accepted inputs so far: the run's whole history (what `simulate` replays). */
  readonly inputs: LevelInput[];
  /** Cars left per column, front first. */
  readonly columns: TestCar[][];
  readonly dock: DockCar[];
  /** Colours of the beads waiting for a seat, oldest first. */
  readonly waiting: number[];
  /** Index of the next conveyor bead. */
  next: number;
  /** The next tick to run. */
  tick: number;
  peakDock: number;
  peakWaiting: number;
  /** Set when the run ends; a run with an outcome cannot be stepped. */
  outcome: FinalOutcome | null;
}

/** What one tick did, for whoever draws the run (the rules do not read it). */
export interface StepEvent {
  readonly tick: number;
  readonly dispatched: { readonly column: number; readonly car: TestCar } | null;
  /** The bead that moved this tick: it boarded a dock car, or joined the waiting beads. */
  readonly bead: { readonly color: number; readonly from: "conveyor" | "waiting"; readonly boarded: boolean } | null;
}

/** A run at tick 0 with nothing dispatched. */
export function createRun(level: TestLevel): RunState {
  return {
    level,
    beads: beadsOf(level.grid),
    inputs: [],
    columns: level.columns.map((column) => [...column]),
    dock: [],
    waiting: [],
    next: 0,
    tick: 0,
    peakDock: 0,
    peakWaiting: 0,
    outcome: null,
  };
}

/** Why dispatching the front car of `column` right now is not a move (null: it is one). */
export function refusal(run: RunState, column: number): DispatchRefusal | null {
  const cars = run.columns[column];
  if (cars === undefined) return "no_column";
  if (cars.length === 0) return "column_empty";
  if (run.dock.length >= run.level.dock) return "dock_full";
  return null;
}

const hasSeat = (run: RunState, color: number): boolean => run.dock.some((car) => car.color === color);

function board(run: RunState, color: number): boolean {
  const at = run.dock.findIndex((car) => car.color === color);
  const car = run.dock[at];
  if (car === undefined) return false;
  car.seats -= 1;
  if (car.seats === 0) run.dock.splice(at, 1);
  return true;
}

/**
 * Runs one tick: the input (dispatch the front car of `column`, or null for none), then one bead moves, then the end
 * is checked (overflow, won, timeout). An input that `refusal` names is not a move: throws, changes nothing. The only
 * implementation of the rules: `simulate`, the server's search and the player's scene all run it.
 */
export function step(run: RunState, column: number | null): StepEvent {
  if (run.outcome !== null) throw new Error("step: the run has already ended");
  const tick = run.tick;
  let dispatched: StepEvent["dispatched"] = null;
  if (column !== null) {
    const refused = refusal(run, column);
    if (refused !== null) throw new Error(`step: cannot dispatch column ${column} at tick ${tick}: ${refused}`);
    const car = (run.columns[column] as TestCar[]).shift() as TestCar;
    run.dock.push({ color: car.color, seats: car.seats });
    run.peakDock = Math.max(run.peakDock, run.dock.length);
    run.inputs.push({ tick, column });
    dispatched = { column, car };
  }
  let bead: StepEvent["bead"] = null;
  const waitingAt = run.waiting.findIndex((color) => hasSeat(run, color));
  if (waitingAt >= 0) {
    const color = run.waiting[waitingAt] as number;
    board(run, color);
    run.waiting.splice(waitingAt, 1);
    bead = { color, from: "waiting", boarded: true };
  } else if (run.next < run.beads.length) {
    const color = run.beads[run.next] as number;
    run.next += 1;
    const boarded = board(run, color);
    if (!boarded) {
      run.waiting.push(color);
      run.peakWaiting = Math.max(run.peakWaiting, run.waiting.length);
    }
    bead = { color, from: "conveyor", boarded };
  }
  run.tick = tick + 1;
  if (run.waiting.length > run.level.waiting) run.outcome = { status: "lost", reason: "overflow", ticks: tick + 1 };
  else if (run.next >= run.beads.length && run.waiting.length === 0)
    run.outcome = { status: "won", ticks: tick + 1, peakDock: run.peakDock, peakWaiting: run.peakWaiting };
  else if (run.tick >= tickLimit(run.beads.length))
    run.outcome = { status: "lost", reason: "timeout", ticks: tickLimit(run.beads.length) };
  return { tick, dispatched, bead };
}

/** Runs a level with the given inputs from tick 0 to its end. */
export function simulate(level: TestLevel, inputs: readonly LevelInput[]): RunOutcome {
  const run = createRun(level);
  const limit = tickLimit(run.beads.length);
  for (let i = 0; i < inputs.length; i++) {
    const input = inputs[i] as LevelInput;
    const previous = inputs[i - 1];
    if (
      !Number.isInteger(input.tick) ||
      input.tick < 0 ||
      input.tick >= limit ||
      (previous !== undefined && input.tick <= previous.tick)
    )
      return { status: "invalid", reason: "order", tick: input.tick };
  }
  let nextInput = 0;
  while (run.outcome === null) {
    const input = inputs[nextInput];
    let column: number | null = null;
    if (input !== undefined && input.tick === run.tick) {
      const refused = refusal(run, input.column);
      if (refused !== null) return { status: "invalid", reason: refused, tick: run.tick };
      column = input.column;
      nextInput += 1;
    }
    step(run, column);
  }
  return run.outcome;
}

/** The level as stored: fixed key order, compact JSON, so the same level is always the same bytes. */
export function levelJson(level: TestLevel): string {
  return JSON.stringify({
    format: level.format,
    seed: level.seed,
    width: level.width,
    height: level.height,
    grid: level.grid,
    dock: level.dock,
    waiting: level.waiting,
    columns: level.columns.map((column) => column.map((car) => ({ color: car.color, seats: car.seats }))),
    witness: level.witness.map((input) => ({ tick: input.tick, column: input.column })),
  });
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isInt = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

const LEVEL_KEYS = ["format", "seed", "width", "height", "grid", "dock", "waiting", "columns", "witness"];

export type ParsedLevel =
  | { readonly ok: true; readonly level: TestLevel; readonly outcome: Extract<RunOutcome, { status: "won" }> }
  | { readonly ok: false; readonly problems: readonly string[] };

/**
 * The one reader of level files (the server validates and exports with it, the player loads with it): strict about
 * keys and values, collects every structural problem, then checks the witness really wins. A level that parses is
 * solvable.
 */
export function parseLevel(value: unknown): ParsedLevel {
  if (!isRecord(value)) return { ok: false, problems: ["关卡不是对象"] };
  const problems: string[] = [];
  for (const key of Object.keys(value)) if (!LEVEL_KEYS.includes(key)) problems.push(`未知字段 ${key}`);
  for (const key of LEVEL_KEYS) if (!(key in value)) problems.push(`缺少字段 ${key}`);
  if (problems.length > 0) return { ok: false, problems };
  if (value.format !== LEVEL_FORMAT) problems.push(`format 应为 ${LEVEL_FORMAT}`);
  if (!isInt(value.seed, 0, SEED_LIMIT - 1)) problems.push("seed 应为 0–2^32-1 的整数");
  if (!isInt(value.width, 1, LEVEL_LIMITS.maxSide)) problems.push(`width 应为 1–${LEVEL_LIMITS.maxSide} 的整数`);
  if (!isInt(value.height, 1, LEVEL_LIMITS.maxSide)) problems.push(`height 应为 1–${LEVEL_LIMITS.maxSide} 的整数`);
  if (!isInt(value.dock, 1, LEVEL_LIMITS.maxDock)) problems.push(`dock 应为 1–${LEVEL_LIMITS.maxDock} 的整数`);
  if (!isInt(value.waiting, 0, LEVEL_LIMITS.maxWaiting))
    problems.push(`waiting 应为 0–${LEVEL_LIMITS.maxWaiting} 的整数`);

  const grid = Array.isArray(value.grid) && value.grid.every((row) => typeof row === "string") ? value.grid : null;
  if (grid === null) problems.push("grid 应为字符串数组");
  else {
    problems.push(...gridShapeProblems(grid));
    if (grid.length !== value.height || grid.some((row) => row.length !== value.width))
      problems.push("grid 与 width、height 不一致");
  }

  const columns: TestCar[][] = [];
  if (!Array.isArray(value.columns) || value.columns.length < 1 || value.columns.length > LEVEL_LIMITS.maxColumns)
    problems.push(`columns 应为 1–${LEVEL_LIMITS.maxColumns} 列`);
  else
    value.columns.forEach((column: unknown, c: number) => {
      const cars: TestCar[] = [];
      if (!Array.isArray(column)) problems.push(`第 ${c + 1} 列不是数组`);
      else
        for (const car of column) {
          if (
            isRecord(car) &&
            Object.keys(car).sort().join() === "color,seats" &&
            isInt(car.color, 1, PALETTE.length) &&
            isInt(car.seats, 1, LEVEL_LIMITS.maxSeats)
          )
            cars.push({ color: car.color, seats: car.seats });
          else problems.push(`第 ${c + 1} 列有无效的车`);
        }
      columns.push(cars);
    });

  const witness: LevelInput[] = [];
  if (!Array.isArray(value.witness)) problems.push("witness 应为数组");
  else
    for (const input of value.witness) {
      if (
        isRecord(input) &&
        Object.keys(input).sort().join() === "column,tick" &&
        isInt(input.tick, 0, 1_000_000) &&
        isInt(input.column, 0, LEVEL_LIMITS.maxColumns - 1)
      )
        witness.push({ tick: input.tick, column: input.column });
      else problems.push("witness 里有无效的输入");
    }
  if (problems.length > 0 || grid === null) return { ok: false, problems };

  // Every car must have a bead: the seats of each colour add up to the beads of that colour.
  const beads = gridStats(grid).perColor;
  const seats = new Array<number>(PALETTE.length + 1).fill(0);
  for (const car of columns.flat()) seats[car.color] = (seats[car.color] as number) + car.seats;
  for (let color = 1; color <= PALETTE.length; color++)
    if (seats[color] !== beads[color])
      problems.push(`${PALETTE[color - 1]?.title}色：车座位共 ${seats[color]}，珠子 ${beads[color]}，应相等`);
  if (problems.length > 0) return { ok: false, problems };

  const level: TestLevel = {
    format: LEVEL_FORMAT,
    seed: value.seed as number,
    width: value.width as number,
    height: value.height as number,
    grid,
    dock: value.dock as number,
    waiting: value.waiting as number,
    columns,
    witness,
  };
  const outcome = simulate(level, witness);
  if (outcome.status !== "won") return { ok: false, problems: [`获胜见证无效：${describeOutcome(outcome)}`] };
  return { ok: true, level, outcome };
}

export function describeOutcome(outcome: RunOutcome): string {
  switch (outcome.status) {
    case "won":
      return `第 ${outcome.ticks} 刻通关`;
    case "lost":
      return outcome.reason === "overflow" ? `第 ${outcome.ticks} 刻候场珠子溢出` : "到时限仍未通关";
    case "invalid":
      return `第 ${outcome.tick} 刻的输入不合规则（${outcome.reason}）`;
  }
}
