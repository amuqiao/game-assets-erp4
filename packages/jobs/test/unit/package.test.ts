import { expect, test } from "vitest";
import { JOBS_PACKAGE } from "../../src/index.ts";

test("exposes its package name", () => {
  expect(JOBS_PACKAGE).toBe("@erp4/jobs");
});
