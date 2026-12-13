import { SLOT_NAME_MAX as PUBLISHED } from "@erp4/sdk";
import { expect, test } from "vitest";
import { SLOT_NAME_MAX } from "../../domain/manifest.ts";

test("the slot-name limit the domain enforces is the one the SDK publishes", () => {
  expect(SLOT_NAME_MAX).toBe(PUBLISHED);
});
