import { expect, test } from "vitest";
import { creativeTexts } from "../src/pages/production-new/creative-usage.tsx";
import { DRAW } from "./job-fixtures.ts";

test("creative production plans one text call per card, single or batch", () => {
  const creative = {
    ...DRAW,
    paid: true,
    params_schema: { properties: { brief: { "x-parameter-role": "CREATIVE_BRIEF" } } },
  };
  expect(creativeTexts(creative, {})).toBe(1);
  expect(creativeTexts({ ...creative, kind: "BATCH" }, { n: 3 })).toBe(3);
  expect(creativeTexts({ ...creative, kind: "BATCH" }, {})).toBeNull();
  expect(creativeTexts({ ...creative, kind: "BATCH" }, { n: 0 })).toBeNull();
  expect(creativeTexts(DRAW, {})).toBeNull();
});
