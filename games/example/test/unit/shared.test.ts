import { expect, test } from "vitest";
import { tally } from "../../src/server/index.ts";
import { totalScore } from "../../src/shared/index.ts";

test("total score is the sum and the server summarises it", () => {
  expect(totalScore([1, 2, 3])).toBe(6);
  expect(tally([4, 5])).toEqual({ total: 9, summary: "2 个分数，合计 9" });
});
