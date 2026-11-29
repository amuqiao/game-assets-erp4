// @vitest-environment jsdom
// Clock, input mapping and the session that joins them: outcomes depend on ticks, never on frame lengths.
import { describe, expect, test } from "vitest";
import { advance, MAX_FRAME_MS, newClock, TICKS_PER_SECOND } from "../../../player/src/clock.ts";
import { columnAt, layoutFor } from "../../../player/src/layout.ts";
import { Session } from "../../../player/src/session.ts";
import { simulate } from "../../../src/shared/index.ts";
import { CYCLE_ROWS, INITIAL_ROWS } from "../../../src/shared/rows.ts";
import { firstLevel } from "./support/levels.ts";

test("the page's pace leaves a hand at least 1.5 s between a bead starting to wait and the overflow, on every row", () => {
  for (const row of [...INITIAL_ROWS, ...CYCLE_ROWS])
    expect(row.waiting / TICKS_PER_SECOND).toBeGreaterThanOrEqual(1.5);
});

describe("clock", () => {
  const total = (frames: readonly number[]): number => {
    const clock = newClock();
    return frames.reduce((sum, ms) => sum + advance(clock, ms), 0);
  };

  test("the same elapsed time gives the same ticks however it is cut into frames", () => {
    const whole = total(new Array(40).fill(250));
    expect(whole).toBe(10 * TICKS_PER_SECOND);
    expect(total(new Array(10_000).fill(1))).toBe(whole);
    expect(total([...new Array(500).fill(7), ...new Array(1500).fill(4), 250, 250])).toBe(whole);
  });

  test("a long frame (a tab coming back) counts as MAX_FRAME_MS", () => {
    expect(total([60_000])).toBe(total([MAX_FRAME_MS]));
  });

  test("a bad frame length is an error, not a silent zero", () => {
    expect(() => advance(newClock(), Number.NaN)).toThrow(/bad frame/);
    expect(() => advance(newClock(), -1)).toThrow(/bad frame/);
  });
});

describe("input mapping", () => {
  const { level } = firstLevel();
  const layout = layoutFor(level, 960, 1280);

  test("a point inside a column's strip maps to that column, anywhere else to nothing", () => {
    layout.columns.forEach((strip, c) => {
      expect(columnAt(layout, strip.x + strip.w / 2, strip.y + strip.h / 2)).toBe(c);
      const head = layout.heads[c];
      expect(columnAt(layout, (head?.x ?? 0) + 1, (head?.y ?? 0) + 1)).toBe(c);
    });
    expect(columnAt(layout, 10, 10)).toBeNull();
    expect(columnAt(layout, -5, 1200)).toBeNull();
    const last = layout.columns.at(-1);
    expect(columnAt(layout, (last?.x ?? 0) + (last?.w ?? 0) + 1, 1200)).toBeNull();
  });

  test("the conveyor, waiting and dock lie above the columns and inside the canvas", () => {
    const top = layout.columns[0]?.y ?? 0;
    for (const rect of [layout.conveyor, ...layout.waiting, layout.overflow, ...layout.dock]) {
      expect(rect.y + rect.h).toBeLessThanOrEqual(top);
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.x + rect.w).toBeLessThanOrEqual(layout.width);
    }
    expect(layout.waiting).toHaveLength(level.waiting);
    expect(layout.dock).toHaveLength(level.dock);
  });
});

describe("session", () => {
  const { level } = firstLevel();
  const TPS = 1000;

  /** Plays the witness: taps at its ticks, one tick per 1 ms frame at 1000 ticks per second. */
  function playWitness(session: Session): void {
    session.start();
    const inputs = [...level.witness];
    while (session.outcome === null) {
      const next = inputs[0];
      if (next !== undefined && next.tick === session.run.tick) {
        expect(session.tap(next.column)).toBe("queued");
        inputs.shift();
      }
      session.frame(1, TPS);
    }
  }

  test("tapping the witness's columns at the witness's ticks wins at the tick the rules say", () => {
    const session = new Session(level);
    playWitness(session);
    expect(session.outcome).toEqual(simulate(level, level.witness));
    expect(session.run.inputs).toEqual(level.witness);
  });

  test("nothing runs before the start, and a tap before it is not a move", () => {
    const session = new Session(level);
    expect(session.tap(0)).toBe("not_started");
    expect(session.frame(5_000)).toEqual([]);
    expect(session.run.tick).toBe(0);
  });

  test("at most one input per tick: a second tap before the tick runs is busy", () => {
    const session = new Session(level);
    session.start();
    expect(session.tap(0)).toBe("queued");
    expect(session.tap(0)).toBe("busy");
    session.frame(1, TPS);
    expect(session.run.inputs).toEqual([{ tick: 0, column: 0 }]);
  });

  test("a tap that cannot be a move is refused with the reason and changes nothing", () => {
    const session = new Session(level);
    session.start();
    expect(session.tap(level.columns.length)).toBe("no_column");
    session.frame(1, TPS);
    expect(session.run.inputs).toEqual([]);
  });

  test("with no input the outcome is the same whatever the frame lengths", () => {
    const outcomes = [1, 16, 33, 250].map((ms) => {
      const session = new Session(level);
      session.start();
      while (session.outcome === null) session.frame(ms);
      return session.outcome;
    });
    for (const outcome of outcomes) expect(outcome).toEqual(simulate(level, []));
  });

  test("after the end taps are refused, and restart gives a fresh run", () => {
    const session = new Session(level);
    playWitness(session);
    expect(session.tap(0)).toBe("ended");
    session.restart();
    expect(session.outcome).toBeNull();
    expect(session.run.tick).toBe(0);
    expect(session.started).toBe(false);
  });
});
