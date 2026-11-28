import { isGameFailure } from "@erp4/sdk";
import { createFakeContext } from "@erp4/sdk/testing";
import { expect, test } from "vitest";
import { notesTally } from "../../module.ts";

function run(scores: number[]) {
  if (notesTally.kind !== "PLAIN" || notesTally.execution !== "LEAF") throw new Error("notes.tally is a plain leaf");
  const params = notesTally.params.parse({ scores });
  const ctx = createFakeContext({ params });
  return { ctx, result: notesTally.execute(ctx, params) };
}

test("notes.tally sums the scores and logs the total", async () => {
  const { ctx, result } = run([3, 4]);
  expect(await result).toEqual({ total: 7, summary: "2 个分数，合计 7" });
  expect(ctx.logLines).toEqual([{ level: "info", event: "notes.tallied", fields: { total: 7 } }]);
});

test("notes.tally fails with the game's code above the limit", async () => {
  const { result } = run(Array.from({ length: 11 }, () => 1000));
  const error = await result.catch((e: unknown) => e);
  expect(isGameFailure(error) && error.code).toBe("EXAMPLE_SCORES_TOO_HIGH");
});
