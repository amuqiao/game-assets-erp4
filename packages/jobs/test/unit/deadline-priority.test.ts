// A deadline counts from the start of the run (ADR-0015 §6) and a queue priority encodes the Job priority and the
// parent orchestration's start order (ADR-0015 §3): both pure.
import { describe, expect, test } from "vitest";
import { deadlineOf } from "../../src/domain/deadline.ts";
import { dbosPriority, PRIORITY_STRIDE } from "../../src/domain/priority.ts";

describe("deadlineOf", () => {
  const start = new Date("2030-01-01T00:00:00Z");
  const at = (ms: number) => new Date(start.getTime() + ms);

  test("the type's own budget from the start; without a timeout only the cap; without either none", () => {
    expect(deadlineOf(start, 30_000, null)).toEqual(at(30_000));
    expect(deadlineOf(start, undefined, at(10_000))).toEqual(at(10_000));
    expect(deadlineOf(start, undefined, null)).toBeNull();
  });

  test("the cap (the parent's absolute deadline) wins when it is earlier", () => {
    expect(deadlineOf(start, 30_000, at(10_000))).toEqual(at(10_000));
    expect(deadlineOf(start, 30_000, at(60_000))).toEqual(at(30_000));
  });
});

describe("dbosPriority", () => {
  test("a smaller Job priority is always earlier than a larger one, whatever the start order", () => {
    expect(dbosPriority(1, PRIORITY_STRIDE - 1)).toBeLessThan(dbosPriority(2, 0));
    expect(dbosPriority(5, 0)).toBeLessThan(dbosPriority(6, 0));
  });

  test("within one priority the earlier-started orchestration's children come first; roots take the lowest value", () => {
    expect(dbosPriority(5, 1)).toBeLessThan(dbosPriority(5, 2));
    expect(dbosPriority(5, null)).toBe(4 * PRIORITY_STRIDE);
    expect(dbosPriority(5, null)).toBeLessThanOrEqual(dbosPriority(5, 0));
  });

  test("the start order wraps inside its level instead of crossing into the next priority", () => {
    expect(dbosPriority(5, PRIORITY_STRIDE + 3)).toBe(dbosPriority(5, 3));
  });

  test("every value is a valid DBOS priority (0 to 2^31 - 1)", () => {
    expect(dbosPriority(1, null)).toBe(0);
    expect(dbosPriority(9, PRIORITY_STRIDE - 1)).toBeLessThanOrEqual(2 ** 31 - 1);
  });

  test("a priority outside 1-9 or a bad sequence is refused", () => {
    expect(() => dbosPriority(0, null)).toThrow(/outside 1-9/);
    expect(() => dbosPriority(10, null)).toThrow(/outside 1-9/);
    expect(() => dbosPriority(5.5, null)).toThrow(/outside 1-9/);
    expect(() => dbosPriority(5, -1)).toThrow(/run sequence/);
  });
});
