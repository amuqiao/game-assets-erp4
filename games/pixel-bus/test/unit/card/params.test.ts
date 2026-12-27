import { expect, test } from "vitest";
import { briefParam as brief } from "../../../src/server/card/index.ts";

test("a brief is optional, supports controlled inputs, and rejects ambiguous combinations", () => {
  expect(brief.parse(undefined)).toBeUndefined();
  expect(
    brief.parse({ subject: "sandwich", direction: "personify", required: ["fork"], excluded: ["tea"] }),
  ).toMatchObject({ direction: "personify" });
  for (const invalid of [
    { subject: "" },
    { subject: "church" },
    { subject: "fox", category: "food" },
    { subject: "red fox", excluded: ["fox"] },
    { strategy: "free", direction: "natural" },
    { inspirations: ["x"] },
    { strategy: "collision", inspirations: ["a", "b", "c"] },
    { required: ["x", "X"] },
    { subject: "中文" },
  ])
    expect(brief.safeParse(invalid).success).toBe(false);
});
