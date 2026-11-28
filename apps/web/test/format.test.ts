import { expect, test } from "vitest";
import { formatDuration, formatRange, formatRelative } from "../src/lib/format.ts";

const NOW = Date.parse("2026-11-29T06:00:00.000Z");

test.each([
  ["2026-11-29T05:59:55.000Z", "刚刚"],
  ["2026-11-29T05:59:30.000Z", "30秒钟前"],
  ["2026-11-29T05:57:00.000Z", "3分钟前"],
  ["2026-11-29T03:00:00.000Z", "3小时前"],
  ["2026-11-27T06:00:00.000Z", "前天"],
])("relative time of %s is %s", (iso, expected) => {
  expect(formatRelative(iso, NOW)).toBe(expected);
});

test.each([
  [450, "450 毫秒"],
  [60_000, "1 分"],
  [72_000, "1 分 12 秒"],
  [3_600_000 + 5_000, "1 小时"],
  [90_061_000, "1 天 1 小时"],
])("duration %d ms reads %s", (ms, expected) => {
  expect(formatDuration(ms)).toBe(expected);
});

test.each([
  [1, 20, "", "1–20"],
  [undefined, 40, "字", "≤ 40 字"],
  [0, null, "克", "≥ 0 克"],
  [undefined, undefined, "", null],
])("range %s..%s %s reads %s", (min, max, unit, expected) => {
  expect(formatRange(min, max, unit)).toBe(expected);
});
