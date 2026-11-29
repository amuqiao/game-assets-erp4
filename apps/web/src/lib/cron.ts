// The workbench's cron wrapper (ADR-0017 §2, §4; ADR-0031 §4): croner 11.0.1, locked to the same exact version as the
// server, called with the server's fixed options — five fields, day of month and day of week combined with OR (Vixie
// cron), fixed-time rules by single values (`30 2 * * *` moves past a skipped local time and rings once on a repeated
// one). The workbench cannot import the server's wrapper (modules/schedules/domain/rule.ts); the shared contract vectors
// (modules/schedules/test/fixtures/cron-vectors.json) keep the two equal. It only previews: whether a rule is accepted is
// the server's `validate_only`, and the due time after saving is the server's `next_run_at`.
import { Cron } from "croner";

export const CRON_OPTIONS = { mode: "5-part", domAndDow: false, fixedTimeRule: "single-value" } as const;

/** How many coming times the preview lists (ADR-0033). */
export const PREVIEW_COUNT = 5;

/** The next `count` due times of `cron` read in `timezone`, strictly after `from`; throws for a pattern croner rejects. */
export function nextRuns(cron: string, timezone: string, count: number, from: Date): Date[] {
  return new Cron(cron, { ...CRON_OPTIONS, timezone }).nextRuns(count, from);
}

export type Preview = { readonly runs: readonly Date[] } | { readonly problem: string };

/**
 * The coming due times of a recurring rule, or why there are none to show: not five fields, a pattern croner rejects,
 * or one that never fires.
 */
export function previewRuns(cron: string, timezone: string, from: Date, count = PREVIEW_COUNT): Preview {
  if (cron.trim().split(/\s+/).length !== 5) return { problem: "cron 需要 5 段：分 时 日 月 周" };
  let runs: Date[];
  try {
    runs = nextRuns(cron, timezone, count, from);
  } catch (error) {
    return { problem: `cron 无法解析：${error instanceof Error ? error.message : String(error)}` };
  }
  return runs.length === 0 ? { problem: "这条规则永远不会触发" } : { runs };
}

/** The browser's IANA time zone: what a new recurring rule is read in (需求「默认本机时区」, ADR-0017 §2). */
export const browserTimezone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * The time zones to choose from: the browser's list plus `UTC` (`supportedValuesOf` leaves it out, ADR-0017 §2), and the
 * current one when the list lacks it.
 */
export function timezoneOptions(current: string): string[] {
  const zones = ["UTC", ...Intl.supportedValuesOf("timeZone").filter((zone) => zone !== "UTC")];
  return zones.includes(current) ? zones : [current, ...zones];
}

/** A due time as people read it in `timezone`, e.g. `2026/12/01 周二 09:00`. */
export function formatInZone(date: Date, timezone: string): string {
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}
