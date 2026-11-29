// The shared cron wrapper (ADR-0017 §2): five fields, day of month OR day of week, the time zone checked with Intl,
// and the assembly's problem text for a system schedule.

import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { CRON_OPTIONS, cronOf, cronProblem, isKnownTimezone, nextDue, ruleProblem } from "../../domain/rule.ts";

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

// ---- Rules as stored (ADR-0017 §2) and the contract vectors shared with the workbench (ADR-0017 §4).

interface Vector {
  readonly name: string;
  readonly cron: string;
  readonly timezone: string;
  readonly from: string;
  readonly next: readonly string[];
}
const vectors = JSON.parse(readFileSync(new URL("../fixtures/cron-vectors.json", import.meta.url), "utf8")) as {
  options: unknown;
  vectors: Vector[];
};

test("the contract vectors use the wrapper's fixed options", () => {
  expect(vectors.options).toEqual(CRON_OPTIONS);
});

test.each(vectors.vectors)("contract vector: $name", (vector) => {
  expect(
    cronOf(vector.cron, vector.timezone)
      .nextRuns(5, new Date(vector.from))
      .map((d) => d.toISOString()),
  ).toEqual(vector.next);
});

test("the daylight-saving vectors of ADR-0017: skipped time moves on, repeated time once, stepped rules ring twice", () => {
  const byName = new Map(vectors.vectors.filter((v) => v.timezone === "America/New_York").map((v) => [v.cron, v]));
  // 02:30 does not exist on 2026-03-08 in New York: 03:00 EDT = 07:00Z.
  expect(byName.get("30 2 * * *")?.next[0]).toBe("2026-03-08T07:00:00.000Z");
  // 01:30 happens twice on 2026-11-01: it rings once.
  expect(byName.get("30 1 * * *")?.next.filter((t) => t.startsWith("2026-11-01"))).toHaveLength(1);
  // */30 in hour 1: both the EDT and the EST hour ring.
  expect(byName.get("*/30 1 * * *")?.next.filter((t) => t.startsWith("2026-11-01"))).toHaveLength(4);
});

describe("one-off rules", () => {
  const at = (iso: string) => ({ kind: "ONCE" as const, at: new Date(iso) });
  test("a whole minute after now and within a year is valid; it keeps its instant as the due time", () => {
    expect(ruleProblem(at("2026-11-29T00:01:00Z"), now)).toBeNull();
    expect(ruleProblem(at("2027-11-29T00:00:00Z"), now)).toBeNull();
    expect(nextDue(at("2026-12-01T08:00:00Z"), now).toISOString()).toBe("2026-12-01T08:00:00.000Z");
  });
  test("seconds, the past, now itself and beyond a year are refused", () => {
    expect(ruleProblem(at("2026-11-29T00:01:30Z"), now)).toMatch(/整分钟/);
    expect(ruleProblem(at("2026-11-29T00:00:00Z"), now)).toMatch(/晚于现在/);
    expect(ruleProblem(at("2026-11-28T23:00:00Z"), now)).toMatch(/晚于现在/);
    expect(ruleProblem(at("2027-11-29T00:01:00Z"), now)).toMatch(/一年/);
  });
});

test("a recurring rule rings strictly after now, never counted on from the last due time", () => {
  const hourly = { kind: "RECURRING" as const, cron: "0 * * * *", timezone: "UTC" };
  expect(nextDue(hourly, new Date("2026-11-29T10:00:00Z")).toISOString()).toBe("2026-11-29T11:00:00.000Z");
  expect(nextDue(hourly, new Date("2026-11-29T13:20:00Z")).toISOString()).toBe("2026-11-29T14:00:00.000Z");
  expect(ruleProblem({ kind: "RECURRING", cron: "0 3 * * *", timezone: "" }, now)).toMatch(/time zone/);
});
