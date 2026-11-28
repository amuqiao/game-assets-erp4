import { expect, test } from "vitest";
import { describeScores } from "../../src/server/index.ts";
import { totalScore } from "../../src/shared/index.ts";

test("total score is the sum and the server describes it", () => {
  expect(totalScore([1, 2, 3])).toBe(6);
  expect(describeScores([4])).toBe("total 4");
});
