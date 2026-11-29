// What one ring of a due schedule does (ADR-0017 §1–§2): the decision table of the scan, pure and driven by an injected
// `now`. The scan settles the schedule's open rings first, then asks this table, in this order: consecutive failures
// reached → missed (beyond the grace period) → definition no longer valid → previous Job still running → condition →
// submit. A one-off schedule rings once whatever happens (R1): it ends DONE, or EXPIRED when the ring was missed.
import type { SchedulePauseReason, ScheduleRunOutcome } from "../contract/schemas.ts";
import { cronOf, type RuleValue } from "./rule.ts";

/** A ring later than this after its due time is missed (ADR-0017 §2). */
export const GRACE_MS = 5 * 60_000;

/** Consecutive failures (FAILED or REJECTED) that pause a schedule. */
export const FAILURE_LIMIT = 3;

/** Missed rings are counted up to this many (a minute cron stopped for weeks would otherwise loop for long). */
export const MISSED_COUNT_CAP = 10_000;

/** What the schedule's condition said; a schedule without one is always MET. */
export type ConditionResult =
  | { readonly kind: "MET" }
  | { readonly kind: "NOT_MET"; readonly detail: string }
  | { readonly kind: "ERROR"; readonly detail: string };

/** How the schedule row changes with this ring. */
export type Transition =
  /** Recurring: stays ACTIVE, `next_run_at = nextRun(now)`. */
  | { readonly kind: "ADVANCE" }
  /** Ends: `next_run_at = null`. */
  | { readonly kind: "FINISH"; readonly state: "DONE" | "EXPIRED" }
  | { readonly kind: "PAUSE"; readonly reason: SchedulePauseReason; readonly detail: string };

/** A ring's record and the transition written with it in the same savepoint. */
export interface RingRecord {
  readonly kind: "RECORD";
  readonly outcome: ScheduleRunOutcome;
  readonly detail: string | null;
  readonly transition: Transition;
}

export type RingDecision = RingRecord | { readonly kind: "NEED_CONDITION" } | { readonly kind: "SUBMIT" };

export interface RingFacts {
  readonly rule: RuleValue;
  /** The due time this ring answers (`next_run_at`). */
  readonly due: Date;
  readonly now: Date;
  /** Consecutive failures counted after settlement (`consecutiveFailures`). */
  readonly failures: number;
  /** Why the stored Job definition no longer holds, or null. */
  readonly definitionProblem: string | null;
  /** An unsettled ring (manual ones included) whose Job has not finished. */
  readonly running: boolean;
  readonly hasCondition: boolean;
  /** Undefined until evaluated: the table asks for it (NEED_CONDITION) only when it is the deciding fact. */
  readonly condition?: ConditionResult;
}

const record = (outcome: ScheduleRunOutcome, detail: string | null, transition: Transition): RingRecord => ({
  kind: "RECORD",
  outcome,
  detail,
  transition,
});

/** After a ring that did its job: recurring rules go on, a one-off rule is done. */
const onward = (rule: RuleValue): Transition =>
  rule.kind === "ONCE" ? { kind: "FINISH", state: "DONE" } : { kind: "ADVANCE" };

const pause = (reason: SchedulePauseReason, detail: string): Transition => ({ kind: "PAUSE", reason, detail });

export function isMissed(due: Date, now: Date): boolean {
  return now.getTime() - due.getTime() > GRACE_MS;
}

/**
 * How many due times of a recurring rule fell in [due, now] (none of them rang); capped at `MISSED_COUNT_CAP`. A one-off
 * rule missed its only one.
 */
export function missedCount(rule: RuleValue, due: Date, now: Date): number {
  if (rule.kind === "ONCE") return 1;
  const pattern = cronOf(rule.cron, rule.timezone);
  let count = 0;
  let next: Date | null = pattern.nextRun(new Date(due.getTime() - 1));
  while (next !== null && next.getTime() <= now.getTime() && count < MISSED_COUNT_CAP) {
    count += 1;
    next = pattern.nextRun(next);
  }
  return Math.max(count, 1);
}

/** The decision table (ADR-0017 §1 「这次响铃怎么处理」). */
export function decideRing(facts: RingFacts): RingDecision {
  const { rule } = facts;
  if (facts.failures >= FAILURE_LIMIT)
    return record(
      "PAUSED",
      `连续失败 ${facts.failures} 次`,
      pause("CONSECUTIVE_FAILURES", `连续失败 ${facts.failures} 次`),
    );
  if (isMissed(facts.due, facts.now)) {
    if (rule.kind === "ONCE") return record("EXPIRED", "已过期未响", { kind: "FINISH", state: "EXPIRED" });
    const count = missedCount(rule, facts.due, facts.now);
    return record("MISSED", `错过 ${count >= MISSED_COUNT_CAP ? `${count}+` : count} 次`, { kind: "ADVANCE" });
  }
  if (facts.definitionProblem !== null)
    return record("PAUSED", facts.definitionProblem, pause("DEFINITION_INVALID", facts.definitionProblem));
  if (facts.running)
    return record("SKIPPED_RUNNING", rule.kind === "ONCE" ? "上次未完；一次性定时只响一次" : null, onward(rule));
  if (facts.hasCondition) {
    if (facts.condition === undefined) return { kind: "NEED_CONDITION" };
    if (facts.condition.kind === "ERROR")
      return record("PAUSED", facts.condition.detail, pause("CONDITION_ERROR", facts.condition.detail));
    if (facts.condition.kind === "NOT_MET")
      return record(
        "CONDITION_FALSE",
        rule.kind === "ONCE" ? `${facts.condition.detail}；一次性定时只响一次` : facts.condition.detail,
        onward(rule),
      );
  }
  return { kind: "SUBMIT" };
}

/** What admitting the ring's Job gave: a Job (or the replay of the same due time's Job), or a business refusal. */
export type Submission =
  | { readonly kind: "SUBMITTED"; readonly replayed: boolean }
  | { readonly kind: "REJECTED"; readonly code: string; readonly detail: string | undefined };

/**
 * The record of a submitting ring. A refusal at admission counts as a failure (R2, M5 review): reaching the limit with
 * it pauses a recurring schedule at once; a one-off schedule is done either way.
 */
export function afterSubmission(rule: RuleValue, submission: Submission, failures: number): RingRecord {
  if (submission.kind === "SUBMITTED")
    return record("SUBMITTED", submission.replayed ? "同一到期时刻的 Job 已存在（防重键重放）" : null, onward(rule));
  const detail = submission.detail === undefined ? submission.code : `${submission.code}: ${submission.detail}`;
  if (rule.kind === "RECURRING" && failures + 1 >= FAILURE_LIMIT)
    return record("REJECTED", detail, pause("CONSECUTIVE_FAILURES", `连续失败 ${failures + 1} 次`));
  return record("REJECTED", detail, onward(rule));
}
