// 示例的普通叶子 Job，经 SDK 的 `runJob` 夹具跑（与引擎同形，ADR-0027 §7）。
import { isGameFailure } from "@erp4/sdk";
import { runJob } from "@erp4/sdk/testing";
import { expect, test } from "vitest";
import { exampleGame } from "../../module.ts";

const run = (scores: number[]) => runJob(exampleGame, "example.notes_tally", { scores });

test("example.notes_tally sums the scores", async () => {
  expect((await run([3, 4])).result).toEqual({ total: 7, summary: "2 个分数，合计 7" });
});

test("example.notes_tally fails with the game's code above the limit", async () => {
  const error = await run(Array.from({ length: 11 }, () => 1000)).catch((e: unknown) => e);
  expect(isGameFailure(error) && error.code).toBe("EXAMPLE_SCORES_TOO_HIGH");
});
