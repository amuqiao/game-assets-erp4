// One play of one level, DOM-free: the clock, the input mapping (a tap on a column becomes "tick t: dispatch column c")
// and the run. The scene feeds it frames and taps and only draws what it reports. The rules are not here: the run is
// the shared `RunState` advanced by the shared `step` (ADR-0028), the same code `simulate` runs on the server.
import {
  createRun,
  type DispatchRefusal,
  type FinalOutcome,
  type RunState,
  refusal,
  type StepEvent,
  step,
  type TestLevel,
} from "../../src/shared/index.ts";
import { advance, type Clock, newClock, TICKS_PER_SECOND } from "./clock.ts";

export type TapResult = "queued" | "busy" | "not_started" | "ended" | DispatchRefusal;

export class Session {
  readonly level: TestLevel;
  run: RunState;
  started = false;
  private clock: Clock = newClock();
  /** The column to dispatch at the next tick: at most one input per tick. */
  private pending: number | null = null;

  constructor(level: TestLevel) {
    this.level = level;
    this.run = createRun(level);
  }

  get outcome(): FinalOutcome | null {
    return this.run.outcome;
  }

  /** Starts the clock; ticks only run after this (the first tap is not a move). */
  start(): void {
    this.started = true;
  }

  restart(): void {
    this.run = createRun(this.level);
    this.clock = newClock();
    this.pending = null;
    this.started = false;
  }

  /** A tap on a column. Taps that cannot be a move are refused with the reason and change nothing. */
  tap(column: number): TapResult {
    if (this.run.outcome !== null) return "ended";
    if (!this.started) return "not_started";
    if (this.pending !== null) return "busy";
    const refused = refusal(this.run, column);
    if (refused !== null) return refused;
    this.pending = column;
    return "queued";
  }

  /** One frame of `frameMs` real milliseconds; returns the ticks it ran. */
  frame(frameMs: number, ticksPerSecond: number = TICKS_PER_SECOND): StepEvent[] {
    if (!this.started || this.run.outcome !== null) return [];
    const events: StepEvent[] = [];
    for (let n = advance(this.clock, frameMs, ticksPerSecond); n > 0 && this.run.outcome === null; n--) {
      const column = this.pending;
      this.pending = null;
      events.push(step(this.run, column));
    }
    return events;
  }
}
