// The ring decision table (ADR-0017 §1–§2) against an injected clock: failures first, then missed (5-minute grace),
// definition, overlap, condition, submit; one-off rules ring once (R1); refusals count as failures (R2); the
// consecutive-failure count; health of system schedules; and the `actions` refusals (ADR-0040 §2.6).
import { describe, expect, test } from "vitest";
import { consecutiveFailures } from "../../domain/failures.ts";
import { isOverdue } from "../../domain/health.ts";
import { afterSubmission, decideRing, GRACE_MS, missedCount, type RingFacts } from "../../domain/ring.ts";
import type { RuleValue } from "../../domain/rule.ts";
import {
  deleteRefusal,
  editRefusal,
  pauseRefusal,
  resumeRefusal,
  type ScheduleFacts,
  triggerRefusal,
} from "../../domain/rules.ts";

const hourly: RuleValue = { kind: "RECURRING", cron: "0 * * * *", timezone: "UTC" };
const once: RuleValue = { kind: "ONCE", at: new Date("2026-11-29T10:00:00Z") };
const due = new Date("2026-11-29T10:00:00Z");
const at = (minutes: number, seconds = 0) => new Date(due.getTime() + minutes * 60_000 + seconds * 1000);

const facts = (extra: Partial<RingFacts> = {}): RingFacts => ({
  rule: hourly,
  due,
  now: at(0, 20),
  failures: 0,
  definitionProblem: null,
  running: false,
  hasCondition: false,
  ...extra,
});

describe("decideRing", () => {
  test("a due ring with nothing in the way submits", () => {
    expect(decideRing(facts())).toEqual({ kind: "SUBMIT" });
    expect(decideRing(facts({ rule: once }))).toEqual({ kind: "SUBMIT" });
  });

  test("the grace period is 5 minutes: exactly 5 still rings, later is missed — recurring MISSED, one-off EXPIRED", () => {
    expect(decideRing(facts({ now: new Date(due.getTime() + GRACE_MS) }))).toEqual({ kind: "SUBMIT" });
    expect(decideRing(facts({ now: at(5, 1) }))).toEqual({
      kind: "RECORD",
      outcome: "MISSED",
      detail: "错过 1 次",
      transition: { kind: "ADVANCE" },
    });
    expect(decideRing(facts({ rule: once, now: at(5, 1) }))).toEqual({
      kind: "RECORD",
      outcome: "EXPIRED",
      detail: "已过期未响",
      transition: { kind: "FINISH", state: "EXPIRED" },
    });
  });

  test("a stopped scan records how many due times it missed, once, without running any of them", () => {
    // 10:00 … 13:00 all passed without ringing: four due times, one MISSED record.
    const decision = decideRing(facts({ now: at(185) }));
    expect(decision).toMatchObject({ kind: "RECORD", outcome: "MISSED", detail: "错过 4 次" });
    expect(missedCount(hourly, due, at(185))).toBe(4);
  });

  test("three consecutive failures pause before anything else", () => {
    expect(decideRing(facts({ failures: 3, now: at(30), running: true }))).toEqual({
      kind: "RECORD",
      outcome: "PAUSED",
      detail: "连续失败 3 次",
      transition: { kind: "PAUSE", reason: "CONSECUTIVE_FAILURES", detail: "连续失败 3 次" },
    });
    expect(decideRing(facts({ failures: 2 }))).toEqual({ kind: "SUBMIT" });
  });

  test("a definition that no longer holds pauses (DEFINITION_INVALID)", () => {
    expect(decideRing(facts({ definitionProblem: "Job 类型 x 不存在", running: true }))).toEqual({
      kind: "RECORD",
      outcome: "PAUSED",
      detail: "Job 类型 x 不存在",
      transition: { kind: "PAUSE", reason: "DEFINITION_INVALID", detail: "Job 类型 x 不存在" },
    });
  });

  test("a running previous Job skips the ring; a one-off schedule is done anyway (R1)", () => {
    expect(decideRing(facts({ running: true, hasCondition: true }))).toEqual({
      kind: "RECORD",
      outcome: "SKIPPED_RUNNING",
      detail: null,
      transition: { kind: "ADVANCE" },
    });
    expect(decideRing(facts({ rule: once, running: true }))).toMatchObject({
      outcome: "SKIPPED_RUNNING",
      transition: { kind: "FINISH", state: "DONE" },
    });
  });

  test("the condition is asked for only when it decides, then MET submits, NOT_MET skips, ERROR pauses", () => {
    expect(decideRing(facts({ hasCondition: true }))).toEqual({ kind: "NEED_CONDITION" });
    expect(decideRing(facts({ hasCondition: true, condition: { kind: "MET" } }))).toEqual({ kind: "SUBMIT" });
    expect(decideRing(facts({ hasCondition: true, condition: { kind: "NOT_MET", detail: "库存 5" } }))).toEqual({
      kind: "RECORD",
      outcome: "CONDITION_FALSE",
      detail: "库存 5",
      transition: { kind: "ADVANCE" },
    });
    expect(
      decideRing(facts({ rule: once, hasCondition: true, condition: { kind: "NOT_MET", detail: "库存 5" } })),
    ).toMatchObject({ outcome: "CONDITION_FALSE", transition: { kind: "FINISH", state: "DONE" } });
    expect(decideRing(facts({ hasCondition: true, condition: { kind: "ERROR", detail: "产品已停用" } }))).toEqual({
      kind: "RECORD",
      outcome: "PAUSED",
      detail: "产品已停用",
      transition: { kind: "PAUSE", reason: "CONDITION_ERROR", detail: "产品已停用" },
    });
  });
});

describe("afterSubmission", () => {
  test("a submitted Job goes on (recurring) or finishes (one-off); a replay says so", () => {
    expect(afterSubmission(hourly, { kind: "SUBMITTED", replayed: false }, 0)).toEqual({
      kind: "RECORD",
      outcome: "SUBMITTED",
      detail: null,
      transition: { kind: "ADVANCE" },
    });
    expect(afterSubmission(once, { kind: "SUBMITTED", replayed: true }, 0)).toMatchObject({
      outcome: "SUBMITTED",
      detail: expect.stringMatching(/防重键/),
      transition: { kind: "FINISH", state: "DONE" },
    });
  });

  test("a refusal is REJECTED and counts: the third consecutive one pauses a recurring schedule at once", () => {
    const refused = { kind: "REJECTED" as const, code: "FIXTURE_BROKEN", detail: "额度不足" };
    expect(afterSubmission(hourly, refused, 1)).toEqual({
      kind: "RECORD",
      outcome: "REJECTED",
      detail: "FIXTURE_BROKEN: 额度不足",
      transition: { kind: "ADVANCE" },
    });
    expect(afterSubmission(hourly, refused, 2)).toMatchObject({
      outcome: "REJECTED",
      transition: { kind: "PAUSE", reason: "CONSECUTIVE_FAILURES", detail: "连续失败 3 次" },
    });
    expect(afterSubmission(once, refused, 2)).toMatchObject({ transition: { kind: "FINISH", state: "DONE" } });
  });
});

describe("consecutiveFailures", () => {
  const settled = (job_state: string) => ({ outcome: "SUBMITTED", job_state });
  const rejected = { outcome: "REJECTED", job_state: null };
  test("FAILED and REJECTED count until the first success, newest first; CANCELED is skipped", () => {
    expect(consecutiveFailures([])).toBe(0);
    expect(consecutiveFailures([settled("FAILED"), rejected, settled("CANCELED"), settled("FAILED")])).toBe(3);
    expect(consecutiveFailures([settled("FAILED"), settled("SUCCEEDED"), settled("FAILED"), rejected])).toBe(1);
    expect(consecutiveFailures([settled("SUCCEEDED"), settled("FAILED")])).toBe(0);
    expect(consecutiveFailures([settled("CANCELED"), settled("CANCELED")])).toBe(0);
  });
});

describe("health of system schedules", () => {
  const daily: RuleValue = { kind: "RECURRING", cron: "0 3 * * *", timezone: "UTC" };
  const base = {
    rule: daily,
    state: "ACTIVE" as const,
    last_round_at: null,
    created_at: new Date("2026-11-01T00:00:00Z"),
  };
  const now = new Date("2026-11-29T03:04:00Z");
  test("overdue when the last success is older than the third due time before now − grace", () => {
    // Due times before 02:59: 11-28, 11-27, 11-26 03:00 — the third is 11-26 03:00.
    expect(isOverdue({ ...base, last_success_at: new Date("2026-11-26T03:01:00Z") }, now)).toBe(false);
    expect(isOverdue({ ...base, last_success_at: new Date("2026-11-26T02:59:00Z") }, now)).toBe(true);
  });
  test("without any success the creation is the reference; paused schedules are never overdue", () => {
    expect(isOverdue({ ...base, last_success_at: null, created_at: new Date("2026-11-27T00:00:00Z") }, now)).toBe(
      false,
    );
    expect(isOverdue({ ...base, last_success_at: null }, now)).toBe(true);
    expect(isOverdue({ ...base, state: "PAUSED", last_success_at: null }, now)).toBe(false);
  });
});

describe("actions", () => {
  const user = (state: ScheduleFacts["state"], definitionProblem: string | null = null): ScheduleFacts => ({
    origin: "USER",
    state,
    definitionProblem,
  });
  const codes = (f: ScheduleFacts) =>
    [editRefusal, pauseRefusal, resumeRefusal, triggerRefusal, deleteRefusal].map((r) => r(f)?.code ?? null);

  test("an active user schedule can be edited, paused, triggered and deleted, not resumed", () => {
    expect(codes(user("ACTIVE"))).toEqual([null, null, "SCHEDULE_NOT_PAUSED", null, null]);
  });
  test("a paused one resumes and is triggered (R3), not paused again", () => {
    expect(codes(user("PAUSED"))).toEqual([null, "SCHEDULE_ALREADY_PAUSED", null, null, null]);
  });
  test("DONE and EXPIRED only allow delete", () => {
    for (const state of ["DONE", "EXPIRED"] as const)
      expect(codes(user(state))).toEqual([
        "SCHEDULE_FINISHED",
        "SCHEDULE_FINISHED",
        "SCHEDULE_FINISHED",
        "SCHEDULE_FINISHED",
        null,
      ]);
  });
  test("system schedules are read-only: pause, resume and trigger only", () => {
    expect(codes({ origin: "SYSTEM", state: "ACTIVE", definitionProblem: null })).toEqual([
      "SCHEDULE_SYSTEM_READONLY",
      null,
      "SCHEDULE_NOT_PAUSED",
      null,
      "SCHEDULE_SYSTEM_READONLY",
    ]);
  });
  test("a definition that no longer holds refuses resume and trigger with its reason", () => {
    expect(resumeRefusal(user("PAUSED", "类型不存在"))).toEqual({
      code: "SCHEDULE_DEFINITION_INVALID",
      reason: "类型不存在",
    });
    expect(triggerRefusal(user("ACTIVE", "类型不存在"))?.code).toBe("SCHEDULE_DEFINITION_INVALID");
  });
});
