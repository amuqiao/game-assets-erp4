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
