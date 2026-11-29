// 页面时钟：结局只取决于 tick，从不取决于帧长。
import { describe, expect, test } from "vitest";
import { advance, MAX_FRAME_MS, newClock } from "../../../player/src/clock.ts";
import { TICKS_PER_SECOND } from "../../../src/shared/index.ts";

describe("clock", () => {
  const total = (frames: readonly number[]): number => {
    const clock = newClock();
    return frames.reduce((sum, ms) => sum + advance(clock, ms), 0);
  };

  test("runs the rules at 60 ticks per second (D2-48)", () => {
    expect(TICKS_PER_SECOND).toBe(60);
    expect(total(new Array(4).fill(250))).toBe(60);
  });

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
