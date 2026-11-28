import { expect, test } from "vitest";
import { PLATFORM_PACKAGE } from "../../src/index.ts";

test("exposes its package name", () => {
  expect(PLATFORM_PACKAGE).toBe("@erp4/platform");
});
