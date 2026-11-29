// The cron wrapper the server and the workbench call with the same options (ADR-0017 §2, ADR-0004「M5 依赖」): croner
// 11.0.1, five fields, day of month and day of week combined with OR (Vixie cron), fixed-time jobs by single values
// (`30 2 * * *` moves past a skipped local time and rings once on a repeated one). The workbench has its own copy of
// this wrapper; shared contract vectors keep the two equal.
import { Cron } from "croner";

export const CRON_OPTIONS = { mode: "5-part", domAndDow: false, fixedTimeRule: "single-value" } as const;

/** System schedules declare no time zone (they are the platform's own): they run in UTC. */
export const SYSTEM_TIMEZONE = "UTC";

/** Whether `timeZone` names a zone this runtime knows (`Intl.supportedValuesOf` lacks UTC and some aliases). */
export function isKnownTimezone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** The pattern, parsed for `timezone`; throws croner's TypeError / RangeError for a pattern it rejects. */
export function cronOf(cron: string, timezone: string): Cron {
  return new Cron(cron, { ...CRON_OPTIONS, timezone });
}

/** Why `cron` in `timezone` cannot be a recurring rule at `now`, or null. */
export function cronProblem(cron: string, timezone: string, now: Date): string | null {
  if (cron.trim().split(/\s+/).length !== 5) return `cron "${cron}" must have five fields`;
  if (!isKnownTimezone(timezone)) return `time zone "${timezone}" is unknown`;
  let pattern: Cron;
  try {
    pattern = cronOf(cron, timezone);
  } catch (error) {
    return `cron "${cron}" is invalid: ${error instanceof Error ? error.message : String(error)}`;
  }
  return pattern.nextRun(now) === null ? `cron "${cron}" never fires` : null;
}

/** A rule as the domain reads it: a one-off instant, or a cron read in an IANA time zone (ADR-0017 §2). */
export type RuleValue =
  | { readonly kind: "ONCE"; readonly at: Date }
  | { readonly kind: "RECURRING"; readonly cron: string; readonly timezone: string };

const MINUTE_MS = 60_000;

/** One year after `now` (calendar year in UTC; 29 February moves to 1 March). */
function oneYearAfter(now: Date): Date {
  const limit = new Date(now.getTime());
  limit.setUTCFullYear(limit.getUTCFullYear() + 1);
  return limit;
}

/**
 * Why `rule` cannot be stored at `now`, or null (SCHEDULE_RULE_INVALID): a one-off time on a whole minute, after now and
 * within a year; a five-field cron the shared wrapper accepts in a known time zone that fires at all.
 */
export function ruleProblem(rule: RuleValue, now: Date): string | null {
  if (rule.kind === "RECURRING") return cronProblem(rule.cron, rule.timezone, now);
  if (rule.at.getTime() % MINUTE_MS !== 0) return "一次性时间必须是整分钟";
  if (rule.at.getTime() <= now.getTime()) return "一次性时间必须晚于现在";
  if (rule.at.getTime() > oneYearAfter(now).getTime()) return "一次性时间必须在一年之内";
  return null;
}

/**
 * The next due time from `now` (ADR-0017 §2 「推进」): a one-off rule keeps its instant; a recurring one rings at
 * `nextRun(now)` — strictly after now, never counted on from the last due time, so a stopped scan rings once, not in a
 * burst. A cron that no longer fires is an invariant broken (stored rules passed `ruleProblem`).
 */
export function nextDue(rule: RuleValue, now: Date): Date {
  if (rule.kind === "ONCE") return rule.at;
  const next = cronOf(rule.cron, rule.timezone).nextRun(now);
  if (next === null) throw new Error(`cron "${rule.cron}" in ${rule.timezone} never fires after ${now.toISOString()}`);
  return next;
}
