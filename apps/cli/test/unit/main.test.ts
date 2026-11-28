import { expect, test } from "vitest";
import { knownPaths } from "../../src/main.ts";

test("lists no paths before the contract exists", () => {
  expect(knownPaths({})).toEqual([]);
});
