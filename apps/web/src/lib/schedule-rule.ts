// 执行方式 as data (ADR-0033 执行方式, ADR-0017 §2): run now, once at a moment, again and again on a frequency, or on a
// frequency only while the stock condition holds. The common frequencies — every N minutes, every N hours, every day,
// some weekdays or one day of the month at a time — are kept as fields and written as a five-field cron; anything else
// is 「高级」, a cron typed by hand. `frequencyOf` reads a cron back into the form it came from (any other cron stays
// 「高级」), so the editor can open a saved rule (`executionOf`, for 修改) and a saved rule reads in words
// (`describeRule`, the schedules list and detail). Pure: the editor component only edits an `Execution`.
import type { components } from "@erp4/api-types";
import { formatAbsolute } from "./format.ts";

type Schemas = components["schemas"];

export type ExecutionMode = "now" | "once" | "repeat" | "condition";

export type Frequency =
  | { readonly kind: "minutes"; readonly every: number }
  | { readonly kind: "hours"; readonly every: number; readonly minute: number }
  | { readonly kind: "daily"; readonly hour: number | null; readonly minute: number | null }
  | {
      readonly kind: "weekly";
      readonly days: readonly number[];
      readonly hour: number | null;
      readonly minute: number | null;
    }
  | { readonly kind: "monthly"; readonly day: number; readonly hour: number | null; readonly minute: number | null }
  | { readonly kind: "cron"; readonly cron: string };

export type FrequencyKind = Frequency["kind"];

export interface StockCondition {
  readonly product_id: string;
  /** Count only items of exactly this grade; null counts every item of the product. */
  readonly grade: string | null;
  readonly threshold: number | null;
}

/** Everything the editor holds; switching modes keeps what the other modes had. */
export interface Execution {
  readonly mode: ExecutionMode;
  /** The schedule's name (not used by `now`). */
  readonly name: string;
  /** `once`: the chosen instant (ISO), or null until one is picked. */
  readonly at: string | null;
  /** `repeat` and `condition` (how often the condition is checked). */
  readonly frequency: Frequency;
  /** The IANA zone the cron is read in; prefilled with the browser's. */
  readonly timezone: string;
  readonly condition: StockCondition;
}

export const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"] as const;

export const FREQUENCY_TITLES: Readonly<Record<FrequencyKind, string>> = {
  minutes: "每 N 分钟",
  hours: "每 N 小时",
  daily: "每天",
  weekly: "每周",
  monthly: "每月",
  cron: "高级（cron）",
};

/** A new execution: run now; the other modes start from every day, in the browser's zone, for `productId`'s stock. */
export const initialExecution = (name: string, timezone: string, productId: string): Execution => ({
  mode: "now",
  name,
  at: null,
  frequency: { kind: "daily", hour: null, minute: null },
  timezone,
  condition: { product_id: productId, grade: null, threshold: null },
});

/**
 * A saved schedule as the editor holds it (修改): its name, rule, zone and condition. `timezone` and `productId` are the
 * defaults of what the rule does not say (a one-off rule has no zone, a schedule without a condition no product), used
 * should the user switch modes.
 */
export function executionOf(schedule: Schemas["Schedule"], timezone: string, productId: string): Execution {
  const { rule, condition } = schedule;
  const base = initialExecution(schedule.name, rule.kind === "RECURRING" ? rule.timezone : timezone, productId);
  if (rule.kind === "ONCE") return { ...base, mode: "once", at: rule.at };
  return {
    ...base,
    mode: condition === null ? "repeat" : "condition",
    frequency: frequencyOf(rule.cron),
    condition:
      condition === null
        ? base.condition
        : { product_id: condition.product_id, grade: condition.grade ?? null, threshold: condition.threshold },
  };
}

const two = (n: number): string => String(n).padStart(2, "0");

/** `HH:mm`, or null while the time of day is not chosen. */
export const clockOf = (hour: number | null, minute: number | null): string | null =>
  hour === null || minute === null ? null : `${two(hour)}:${two(minute)}`;

/** The cron of a frequency, or why there is none yet (a time of day not chosen, no weekday). */
export function cronOf(frequency: Frequency): { readonly cron: string } | { readonly problem: string } {
  if (frequency.kind === "minutes") return { cron: `*/${frequency.every} * * * *` };
  if (frequency.kind === "hours") return { cron: `${frequency.minute} */${frequency.every} * * *` };
  if (frequency.kind === "cron") {
    const cron = frequency.cron.trim().split(/\s+/).join(" ");
    return cron === "" ? { problem: "填写 cron" } : { cron };
  }
  if (frequency.hour === null || frequency.minute === null) return { problem: "选择时间" };
  const at = `${frequency.minute} ${frequency.hour}`;
  if (frequency.kind === "daily") return { cron: `${at} * * *` };
  if (frequency.kind === "monthly") return { cron: `${at} ${frequency.day} * *` };
  if (frequency.days.length === 0) return { problem: "至少选一天" };
  return { cron: `${at} * * ${[...frequency.days].sort((a, b) => a - b).join(",")}` };
}

const within = (text: string, min: number, max: number): number | null => {
  if (!/^\d{1,2}$/.test(text)) return null;
  const value = Number(text);
  return value >= min && value <= max ? value : null;
};

/** The form a cron came from, when it is one the editor writes; any other cron stays 「高级」 as it is. */
export function frequencyOf(cron: string): Frequency {
  const kept: Frequency = { kind: "cron", cron };
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) return kept;
  const [minute, hour, day, month, week] = fields as [string, string, string, string, string];
  if (month !== "*") return kept;
  const step = (field: string, max: number) => {
    const match = /^\*\/(\d{1,2})$/.exec(field);
    return match ? within(match[1] as string, 1, max) : null;
  };
  const everyMinutes = step(minute, 59);
  if (everyMinutes !== null && hour === "*" && day === "*" && week === "*")
    return { kind: "minutes", every: everyMinutes };
  const m = within(minute, 0, 59);
  if (m === null) return kept;
  const everyHours = step(hour, 23);
  if (everyHours !== null && day === "*" && week === "*") return { kind: "hours", every: everyHours, minute: m };
  const h = within(hour, 0, 23);
  if (h === null) return kept;
  if (day === "*" && week === "*") return { kind: "daily", hour: h, minute: m };
  if (day === "*") {
    const days = week.split(",").map((text) => within(text, 0, 6));
    const sorted = days.every((d, i) => d !== null && (i === 0 || d > (days[i - 1] as number)));
    return sorted ? { kind: "weekly", days: days as number[], hour: h, minute: m } : kept;
  }
  if (week !== "*") return kept;
  const d = within(day, 1, 31);
  return d === null ? kept : { kind: "monthly", day: d, hour: h, minute: m };
}

/** A frequency of another kind, keeping the time of day where both have one. */
export function switchFrequency(from: Frequency, kind: FrequencyKind): Frequency {
  const hour = "hour" in from ? from.hour : null;
  const minute = "minute" in from ? from.minute : null;
  switch (kind) {
    case "minutes":
      return { kind, every: 30 };
    case "hours":
      return { kind, every: 2, minute: minute ?? 0 };
    case "daily":
      return { kind, hour, minute };
    case "weekly":
      return { kind, days: [1], hour, minute };
    case "monthly":
      return { kind, day: 1, hour, minute };
    case "cron": {
      const written = cronOf(from);
      return { kind, cron: "cron" in written ? written.cron : "" };
    }
  }
}

/** The frequency in Chinese (`每天 09:00`, `每周一、三 08:30`); null for 「高级」, which shows only its coming times. */
export function describeFrequency(frequency: Frequency): string | null {
  switch (frequency.kind) {
    case "minutes":
      return `每 ${frequency.every} 分钟`;
    case "hours":
      return `每 ${frequency.every} 小时的第 ${frequency.minute} 分`;
    case "cron":
      return null;
    default: {
      const clock = clockOf(frequency.hour, frequency.minute) ?? "（未选时间）";
      if (frequency.kind === "daily") return `每天 ${clock}`;
      if (frequency.kind === "monthly") return `每月 ${frequency.day} 日 ${clock}`;
      return `每周${frequency.days.map((d) => WEEKDAYS[d]).join("、")} ${clock}`;
    }
  }
}

/** A saved rule in words: 「一次性 · <时刻>」, 「重复 · 每天 09:00（<时区>）」, or the cron itself for 「高级」. */
export function describeRule(rule: Schemas["Schedule"]["rule"]): string {
  if (rule.kind === "ONCE") return `一次性 · ${formatAbsolute(rule.at)}`;
  return `重复 · ${describeFrequency(frequencyOf(rule.cron)) ?? rule.cron}（${rule.timezone}）`;
}

export type ScheduleInput = Schemas["ScheduleInput"];

/**
 * The schedule to create from an execution and the Job it submits, or what is still missing. Whether the server accepts
 * it (a whole minute within a year, a cron that fires, a stock condition it can judge) is its `validate_only`.
 */
export function scheduleInputOf(
  execution: Execution,
  job: Schemas["ScheduleJob"],
): { readonly input: ScheduleInput } | { readonly problem: string } {
  if (execution.mode === "now") throw new Error("「立即」 does not create a schedule");
  const name = execution.name.trim();
  if (name === "") return { problem: "填写定时的名称" };
  if (execution.mode === "once") {
    if (execution.at === null) return { problem: "选择执行时间" };
    return { input: { name, rule: { kind: "ONCE", at: execution.at }, job } };
  }
  const written = cronOf(execution.frequency);
  if ("problem" in written) return written;
  const rule = { kind: "RECURRING", cron: written.cron, timezone: execution.timezone } as const;
  if (execution.mode === "repeat") return { input: { name, rule, job } };
  const { product_id, grade, threshold } = execution.condition;
  if (threshold === null) return { problem: "填写库存阈值" };
  return {
    input: {
      name,
      rule,
      job,
      condition: { kind: "ITEMS_STOCK_BELOW", product_id, threshold, ...(grade === null ? {} : { grade }) },
    },
  };
}

/** An instant cut to its whole minute (a one-off rule is minute-precise, ADR-0017 §2). */
export const wholeMinute = (ms: number): string => new Date(ms - (ms % 60_000)).toISOString();
