// The shared cron wrapper (ADR-0017 §2): five fields, day of month OR day of week, the time zone checked with Intl,
// and the assembly's problem text for a system schedule.
import { expect, test } from "vitest";
import { cronOf, cronProblem, isKnownTimezone } from "../../domain/rule.ts";

const now = new Date("2026-11-29T00:00:00Z");

test("a valid five-field cron has no problem; anything else names it", () => {
  expect(cronProblem("0 3 * * *", "UTC", now)).toBeNull();
  expect(cronProblem("0 3 * *", "UTC", now)).toMatch(/five fields/);
  expect(cronProblem("0 0 3 * * *", "UTC", now)).toMatch(/five fields/);
  expect(cronProblem("61 3 * * *", "UTC", now)).toMatch(/invalid/);
  expect(cronProblem("0 3 * * *", "Mars/Olympus", now)).toMatch(/time zone/);
  expect(cronProblem("0 0 30 2 *", "UTC", now)).toMatch(/never fires/);
});

test("time zones are checked by Intl, so UTC and aliases Node does not list are accepted", () => {
  expect(isKnownTimezone("UTC")).toBe(true);
  expect(isKnownTimezone("Asia/Kolkata")).toBe(true);
  expect(isKnownTimezone("Nowhere/City")).toBe(false);
});

test("day of month and day of week combine with OR (Vixie cron)", () => {
  // The 1st of the month or any Monday: from Sunday 2026-11-29 the next is Monday 2026-11-30.
  expect(cronOf("0 0 1 * 1", "UTC").nextRun(now)?.toISOString()).toBe("2026-11-30T00:00:00.000Z");
});
