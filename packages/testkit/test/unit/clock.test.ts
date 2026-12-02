// The test clock of the engine (ADR-0015 §9): `advance` fires, at that moment, the timers the new time made due.
import { describe, expect, test } from "vitest";
import { createTestClock } from "../../src/jobs/clock.ts";

describe("test clock", () => {
  test("advance moves now forward and fires the timers that fell due, once", () => {
    const clock = createTestClock();
    const fired: string[] = [];
    const start = clock.now().getTime();
    clock.timer(start + 10_000, () => fired.push("soon"));
    clock.timer(start + 60 * 60_000, () => fired.push("later"));
    clock.advance(30_000);
    expect(fired).toEqual(["soon"]);
    clock.advance(30_000);
    expect(fired).toEqual(["soon"]);
    clock.advance(60 * 60_000);
    expect(fired).toEqual(["soon", "later"]);
    expect(clock.now().getTime()).toBeGreaterThanOrEqual(start + 60 * 60_000 + 60_000);
  });

  test("a timer already due fires at once; a canceled one never fires", () => {
    const clock = createTestClock();
    const fired: string[] = [];
    clock.timer(clock.now().getTime() - 1, () => fired.push("due"));
    expect(fired).toEqual(["due"]);
    const canceled = clock.timer(clock.now().getTime() + 5_000, () => fired.push("canceled"));
    canceled.cancel();
    clock.advance(10_000);
    expect(fired).toEqual(["due"]);
  });

  test("it only moves forward", () => {
    expect(() => createTestClock().advance(0)).toThrow(/only moves forward/);
  });
});
