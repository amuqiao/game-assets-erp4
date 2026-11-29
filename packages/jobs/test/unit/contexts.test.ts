// The platform leaf's engine contract stays out of game code (ADR-0014 §4, roadmap M4 risk 「引擎合同变宽」):
// `deadline_ms`, `guard` and `recordCost` are on the engine's LeafContext only, never on the SDK's contexts.
import type { GameContext, OrchestrationContext as GameOrchestrationContext } from "@erp4/sdk";
import { describe, expectTypeOf, test } from "vitest";
import type { LeafContext } from "../../src/contract/define.ts";

type PlatformOnly = "deadline_ms" | "guard" | "recordCost";

describe("engine contract width", () => {
  test("LeafContext has deadline_ms, guard and recordCost", () => {
    expectTypeOf<LeafContext<unknown>>().toHaveProperty("deadline_ms").toEqualTypeOf<number | null>();
    expectTypeOf<LeafContext<unknown>>().toHaveProperty("guard");
    expectTypeOf<LeafContext<unknown>>().toHaveProperty("recordCost");
  });

  test("the SDK's game contexts have none of them", () => {
    expectTypeOf<Extract<keyof GameContext<unknown>, PlatformOnly>>().toBeNever();
    expectTypeOf<Extract<keyof GameOrchestrationContext<unknown>, PlatformOnly>>().toBeNever();
  });
});
