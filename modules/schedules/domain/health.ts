// A system schedule's health (ADR-0017 §3): overdue when its last success (its creation while it never succeeded) is
// older than the third due time before `now − grace`; a paused or finished schedule is never overdue.
import type { ScheduleState } from "../contract/schemas.ts";
import { GRACE_MS } from "./ring.ts";
import { cronOf, type RuleValue } from "./rule.ts";

export interface HealthFacts {
  readonly rule: RuleValue;
  readonly state: ScheduleState;
  readonly last_round_at: Date | null;
  readonly last_success_at: Date | null;
  readonly created_at: Date;
}

export interface Health {
  readonly last_round_at: Date | null;
  readonly last_success_at: Date | null;
  readonly overdue: boolean;
}

/** How many due times a system schedule may go without a success. */
const OVERDUE_ROUNDS = 3;

export function isOverdue(facts: HealthFacts, now: Date): boolean {
  if (facts.state !== "ACTIVE" || facts.rule.kind !== "RECURRING") return false;
  const previous = cronOf(facts.rule.cron, facts.rule.timezone).previousRuns(
    OVERDUE_ROUNDS,
    new Date(now.getTime() - GRACE_MS),
  );
  const third = previous[OVERDUE_ROUNDS - 1];
  if (third === undefined) return false;
  const reference = facts.last_success_at ?? facts.created_at;
  return reference.getTime() < third.getTime();
}

export function healthOf(facts: HealthFacts, now: Date): Health {
  return {
    last_round_at: facts.last_round_at,
    last_success_at: facts.last_success_at,
    overdue: isOverdue(facts, now),
  };
}
