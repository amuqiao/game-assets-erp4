// One play of one level, DOM-free: the clock, the input mapping (a tap on a column becomes "tick t: dispatch column c")
// and the run. The scene feeds it frames and taps and only draws what it reports.
import { describeOutcome, type LevelInput, simulate, type TestLevel } from "../../src/shared/index.ts";
import { advance, type Clock, newClock, TICKS_PER_SECOND } from "./clock.ts";
import { PlayerError } from "./errors.ts";
import { type DispatchRefusal, type FinalOutcome, Run, type TickEvent } from "./run.ts";

export type TapResult = "queued" | "busy" | "not_started" | "ended" | DispatchRefusal;

export class Session {
  readonly level: TestLevel;
  run: Run;
  started = false;
  private clock: Clock = newClock();
  /** The column to dispatch at the next tick: at most one input per tick. */
  private pending: number | null = null;

  constructor(level: TestLevel) {
    this.level = level;
    this.run = new Run(level);
  }

  get outcome(): FinalOutcome | null {
    return this.run.outcome;
  }

  /** Starts the clock; ticks only run after this (the first tap is not a move). */
  start(): void {
    this.started = true;
  }

  restart(): void {
    this.run = new Run(this.level);
    this.clock = newClock();
    this.pending = null;
    this.started = false;
  }

  /** A tap on a column. Taps that cannot be a move are refused with the reason and change nothing. */
  tap(column: number): TapResult {
    if (this.run.outcome !== null) return "ended";
    if (!this.started) return "not_started";
    if (this.pending !== null) return "busy";
    const refused = this.run.refusal(column);
    if (refused !== null) return refused;
    this.pending = column;
    return "queued";
  }

  /** One frame of `frameMs` real milliseconds; returns the ticks it ran. */
  frame(frameMs: number, ticksPerSecond: number = TICKS_PER_SECOND): TickEvent[] {
    if (!this.started || this.run.outcome !== null) return [];
    const events: TickEvent[] = [];
    for (let n = advance(this.clock, frameMs, ticksPerSecond); n > 0 && this.run.outcome === null; n--) {
      const column = this.pending;
      this.pending = null;
      events.push(this.run.step(column));
    }
    if (this.run.outcome !== null) this.confirm(this.run.outcome);
    return events;
  }

  /** `simulate` must agree with the run that just ended, or the page refuses to show a result. */
  private confirm(outcome: FinalOutcome): void {
    const inputs: LevelInput[] = this.run.inputs;
    const expected = simulate(this.level, inputs);
    if (JSON.stringify(expected) !== JSON.stringify(outcome))
      throw new PlayerError(
        "PLAYER_OUTCOME_MISMATCH",
        `试玩器与共享规则对结局的判定不一致（${describeOutcome(outcome)} / ${describeOutcome(expected)}）`,
      );
  }
}
