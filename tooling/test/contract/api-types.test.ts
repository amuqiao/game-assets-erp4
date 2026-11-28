import type { paths } from "@erp4/api-types";
import { expectTypeOf, test } from "vitest";

// Placeholder for the contract layer; the OpenAPI rule, cumulative 0040 comparison and drift tests replace it in M1
// step 5 (ADR-0037 §1, ADR-0041 §5).
test("api-types exposes the paths type", () => {
  expectTypeOf<paths>().toEqualTypeOf<Record<string, never>>();
});
