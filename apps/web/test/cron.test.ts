// The workbench's cron wrapper against the contract vectors the server's wrapper also runs (ADR-0017 §4): the same
// rules, zones and start instants must give the same next five due times, daylight-saving cases included. The vectors are
// read from the schedules module's fixture file (the workbench never imports server code).
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { CRON_OPTIONS, nextRuns, previewRuns, timezoneOptions } from "../src/lib/cron.ts";
import {
  cronOf,
  describeFrequency,
  type Execution,
  type Frequency,
  frequencyOf,
  initialExecution,
  scheduleInputOf,
  switchFrequency,
  wholeMinute,
} from "../src/lib/schedule-rule.ts";

interface Vector {
  readonly name: string;
  readonly cron: string;
  readonly timezone: string;
  readonly from: string;
  readonly next: readonly string[];
}
const fixture = JSON.parse(
  readFileSync(`${import.meta.dirname}/../../../modules/schedules/test/fixtures/cron-vectors.json`, "utf8"),
) as { options: unknown; vectors: Vector[] };

describe("contract vectors shared with the server", () => {
  test("the vectors are written for the wrapper's fixed options", () => {
    expect(fixture.options).toEqual(CRON_OPTIONS);
    expect(fixture.vectors.length).toBeGreaterThanOrEqual(3);
  });
  test.each(fixture.vectors)("$name", (vector) => {
    expect(nextRuns(vector.cron, vector.timezone, 5, new Date(vector.from)).map((d) => d.toISOString())).toEqual(
      vector.next,
    );
  });
});

describe("the preview", () => {
  const from = new Date("2026-11-29T00:00:00Z");
  test("lists the next five due times of a rule", () => {
    const preview = previewRuns("0 9 * * 1-5", "Asia/Shanghai", from);
    expect("runs" in preview && preview.runs.map((d) => d.toISOString())).toEqual([
      "2026-11-30T01:00:00.000Z",
      "2026-12-01T01:00:00.000Z",
      "2026-12-02T01:00:00.000Z",
      "2026-12-03T01:00:00.000Z",
      "2026-12-04T01:00:00.000Z",
    ]);
  });
  test("day of month and day of week combine with OR, as on the server", () => {
    const preview = previewRuns("0 0 1 * 1", "UTC", from, 3);
    expect("runs" in preview && preview.runs.map((d) => d.toISOString())).toEqual([
      "2026-11-30T00:00:00.000Z",
      "2026-12-01T00:00:00.000Z",
      "2026-12-07T00:00:00.000Z",
    ]);
  });
  test("says why there is nothing to show: not five fields, unreadable, never firing", () => {
    expect(previewRuns("0 9 * *", "UTC", from)).toEqual({ problem: "cron 需要 5 段：分 时 日 月 周" });
    expect(previewRuns("0 9 * * 1 2", "UTC", from)).toEqual({ problem: "cron 需要 5 段：分 时 日 月 周" });
    expect(previewRuns("61 9 * * *", "UTC", from)).toMatchObject({ problem: expect.stringMatching(/^cron 无法解析/) });
    expect(previewRuns("0 0 30 2 *", "UTC", from)).toMatchObject({ problem: expect.any(String) });
  });
  test("the time zones offer UTC first and keep a zone the list lacks", () => {
    expect(timezoneOptions("Asia/Shanghai")[0]).toBe("UTC");
    expect(timezoneOptions("Asia/Shanghai")).toContain("Asia/Shanghai");
    expect(timezoneOptions("Etc/Unknown")[0]).toBe("Etc/Unknown");
  });
});

describe("frequencies and cron", () => {
  const forms: [Frequency, string, string][] = [
    [{ kind: "minutes", every: 15 }, "*/15 * * * *", "每 15 分钟"],
    [{ kind: "hours", every: 2, minute: 30 }, "30 */2 * * *", "每 2 小时的第 30 分"],
    [{ kind: "daily", hour: 9, minute: 5 }, "5 9 * * *", "每天 09:05"],
    [{ kind: "weekly", days: [1, 3, 5], hour: 8, minute: 30 }, "30 8 * * 1,3,5", "每周一、三、五 08:30"],
    [{ kind: "weekly", days: [0], hour: 20, minute: 0 }, "0 20 * * 0", "每周日 20:00"],
    [{ kind: "monthly", day: 15, hour: 0, minute: 0 }, "0 0 15 * *", "每月 15 日 00:00"],
  ];
  test.each(forms)("%o is written as %s and read back to the same form", (frequency, cron, words) => {
    expect(cronOf(frequency)).toEqual({ cron });
    expect(frequencyOf(cron)).toEqual(frequency);
    expect(describeFrequency(frequency)).toBe(words);
  });
  test("any other cron stays 「高级」 as it is, and is described only by its times", () => {
    for (const cron of ["0 9 * * 1-5", "0 9 1 6 *", "*/5 9-17 * * *", "0 9 * * 3,1", "0 9 1 * 1"])
      expect(frequencyOf(cron)).toEqual({ kind: "cron", cron });
    expect(describeFrequency({ kind: "cron", cron: "0 9 * * 1-5" })).toBeNull();
    expect(cronOf({ kind: "cron", cron: "  0  9 * *  1-5 " })).toEqual({ cron: "0 9 * * 1-5" });
  });
  test("a frequency without its time of day or weekday has no cron yet", () => {
    expect(cronOf({ kind: "daily", hour: null, minute: null })).toEqual({ problem: "选择时间" });
    expect(cronOf({ kind: "weekly", days: [], hour: 9, minute: 0 })).toEqual({ problem: "至少选一天" });
    expect(cronOf({ kind: "cron", cron: " " })).toEqual({ problem: "填写 cron" });
  });
  test("switching kinds keeps the time of day; switching to 「高级」 starts from the cron written so far", () => {
    const daily: Frequency = { kind: "daily", hour: 7, minute: 45 };
    expect(switchFrequency(daily, "weekly")).toEqual({ kind: "weekly", days: [1], hour: 7, minute: 45 });
    expect(switchFrequency(daily, "monthly")).toEqual({ kind: "monthly", day: 1, hour: 7, minute: 45 });
    expect(switchFrequency(daily, "hours")).toEqual({ kind: "hours", every: 2, minute: 45 });
    expect(switchFrequency(daily, "cron")).toEqual({ kind: "cron", cron: "45 7 * * *" });
    expect(switchFrequency({ kind: "daily", hour: null, minute: null }, "cron")).toEqual({ kind: "cron", cron: "" });
  });
});

describe("the schedule an execution creates", () => {
  const job = { type: "card_lab.card_draw", params: { count: 2 } };
  const base: Execution = { ...initialExecution("抽卡", "Asia/Shanghai", "card"), name: "每日抽卡" };
  test("一次性 is the picked whole minute", () => {
    const at = wholeMinute(Date.parse("2026-12-01T08:30:42.123Z"));
    expect(at).toBe("2026-12-01T08:30:00.000Z");
    expect(scheduleInputOf({ ...base, mode: "once", at }, job)).toEqual({
      input: { name: "每日抽卡", rule: { kind: "ONCE", at }, job },
    });
    expect(scheduleInputOf({ ...base, mode: "once" }, job)).toEqual({ problem: "选择执行时间" });
  });
  test("重复 is a cron read in the chosen zone", () => {
    const frequency: Frequency = { kind: "daily", hour: 9, minute: 0 };
    expect(scheduleInputOf({ ...base, mode: "repeat", frequency }, job)).toEqual({
      input: { name: "每日抽卡", rule: { kind: "RECURRING", cron: "0 9 * * *", timezone: "Asia/Shanghai" }, job },
    });
    expect(scheduleInputOf({ ...base, mode: "repeat" }, job)).toEqual({ problem: "选择时间" });
  });
  test("条件 adds the stock condition; the grade only when one is chosen", () => {
    const frequency: Frequency = { kind: "hours", every: 1, minute: 0 };
    const condition = { product_id: "card", grade: null, threshold: 10 };
    expect(scheduleInputOf({ ...base, mode: "condition", frequency, condition }, job)).toMatchObject({
      input: { condition: { kind: "ITEMS_STOCK_BELOW", product_id: "card", threshold: 10 } },
    });
    const graded = scheduleInputOf(
      { ...base, mode: "condition", frequency, condition: { ...condition, grade: "rare" } },
      job,
    );
    expect(graded).toMatchObject({ input: { condition: { grade: "rare" } } });
    expect(
      scheduleInputOf({ ...base, mode: "condition", frequency, condition: { ...condition, threshold: null } }, job),
    ).toEqual({ problem: "填写库存阈值" });
  });
  test("a schedule needs a name", () => {
    expect(scheduleInputOf({ ...base, name: "  ", mode: "repeat" }, job)).toEqual({ problem: "填写定时的名称" });
  });
});
