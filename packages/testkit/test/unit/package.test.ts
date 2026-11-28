import { expect, test } from "vitest";
import { TESTKIT_PACKAGE } from "../../src/index.ts";

test("exposes its package name", () => {
  expect(TESTKIT_PACKAGE).toBe("@erp4/testkit");
});
