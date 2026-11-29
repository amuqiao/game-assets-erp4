// The adapter's tick engine: the same rules as `simulate` in src/shared, advanced one whole tick at a time so the scene
// can show the state between ticks. `simulate` stays the authority: `Session` replays every finished run through it and
// refuses to show an outcome it does not confirm, and the conformance test recomputes the server's vectors with this
// engine (not with `simulate`), so the two cannot drift apart unnoticed (ADR-0028 §3).
import {
  beadsOf,
  type LevelInput,
  type RunOutcome,
  type TestCar,
  type TestLevel,
  tickLimit,
} from "../../src/shared/index.ts";

export type FinalOutcome = Extract<RunOutcome, { status: "won" | "lost" }>;

export type DispatchRefusal = "no_column" | "column_empty" | "dock_full";

export interface DockCar {
  readonly color: number;
  seats: number;
}

/** What one tick did, for the scene's animation. */
export interface TickEvent {
  readonly tick: number;
  readonly dispatched: { readonly column: number; readonly car: TestCar } | null;
  /** The bead that moved this tick: it boarded a dock car, or joined the waiting beads. */
  readonly bead: { readonly color: number; readonly from: "conveyor" | "waiting"; readonly boarded: boolean } | null;
}

export class Run {
  readonly level: TestLevel;
  /** The accepted inputs so far: the run's whole history (what `simulate` replays). */
  readonly inputs: LevelInput[] = [];
  readonly beads: readonly number[];
  readonly columns: TestCar[][];
  readonly dock: DockCar[] = [];
  readonly waiting: number[] = [];
  /** Index of the next conveyor bead. */
  next = 0;
  /** The next tick to run. */
  tick = 0;
  outcome: FinalOutcome | null = null;
  private readonly limit: number;
  private peakDock = 0;
  private peakWaiting = 0;

  constructor(level: TestLevel) {
    this.level = level;
    this.beads = beadsOf(level.grid);
    this.limit = tickLimit(this.beads.length);
    this.columns = level.columns.map((column) => [...column]);
  }

  /** Whether the front car of `column` can be dispatched right now (null: it can). */
  refusal(column: number): DispatchRefusal | null {
    const cars = this.columns[column];
    if (cars === undefined) return "no_column";
    if (cars.length === 0) return "column_empty";
    if (this.dock.length >= this.level.dock) return "dock_full";
    return null;
  }

  /** Runs one tick, with an input (dispatch the front car of that column) or without. */
  step(column: number | null): TickEvent {
    if (this.outcome !== null) throw new Error("run: the run has already ended");
    const tick = this.tick;
    let dispatched: TickEvent["dispatched"] = null;
    if (column !== null) {
      const refused = this.refusal(column);
      if (refused !== null) throw new Error(`run: cannot dispatch column ${column} at tick ${tick}: ${refused}`);
      const car = (this.columns[column] as TestCar[]).shift() as TestCar;
      this.dock.push({ color: car.color, seats: car.seats });
      this.peakDock = Math.max(this.peakDock, this.dock.length);
      this.inputs.push({ tick, column });
      dispatched = { column, car };
    }
    let bead: TickEvent["bead"] = null;
    const waitingAt = this.waiting.findIndex((color) => this.hasSeat(color));
    if (waitingAt >= 0) {
      const color = this.waiting[waitingAt] as number;
      this.board(color);
      this.waiting.splice(waitingAt, 1);
      bead = { color, from: "waiting", boarded: true };
    } else if (this.next < this.beads.length) {
      const color = this.beads[this.next] as number;
      this.next += 1;
      const boarded = this.board(color);
      if (!boarded) {
        this.waiting.push(color);
        this.peakWaiting = Math.max(this.peakWaiting, this.waiting.length);
      }
      bead = { color, from: "conveyor", boarded };
    }
    this.tick = tick + 1;
    if (this.waiting.length > this.level.waiting)
      this.outcome = { status: "lost", reason: "overflow", ticks: tick + 1 };
    else if (this.next >= this.beads.length && this.waiting.length === 0)
      this.outcome = { status: "won", ticks: tick + 1, peakDock: this.peakDock, peakWaiting: this.peakWaiting };
    else if (this.tick >= this.limit) this.outcome = { status: "lost", reason: "timeout", ticks: this.limit };
    return { tick, dispatched, bead };
  }

  private hasSeat(color: number): boolean {
    return this.dock.some((car) => car.color === color);
  }

  private board(color: number): boolean {
    const at = this.dock.findIndex((car) => car.color === color);
    const car = this.dock[at];
    if (car === undefined) return false;
    car.seats -= 1;
    if (car.seats === 0) this.dock.splice(at, 1);
    return true;
  }
}

/**
 * Plays `inputs` through a fresh run, one tick at a time, until it ends. Returns the outcome in the shape of
 * `simulate`, including its refusals, so the conformance vectors compare directly.
 */
export function replay(level: TestLevel, inputs: readonly LevelInput[]): RunOutcome {
  const run = new Run(level);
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
      const refused = run.refusal(input.column);
      if (refused !== null) return { status: "invalid", reason: refused, tick: run.tick };
      column = input.column;
      nextInput += 1;
    }
    run.step(column);
  }
  return run.outcome;
}
