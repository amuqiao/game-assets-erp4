// The items configuration checker (Y2; ADR-0023 §4, ADR-0013 §3; M5 2C): a runtime ladder the code no longer fits (an
// attribute gone, a type changed) leaves the product's items PENDING and is reported as GRADE_LADDER_INVALID.
import type { ConfigChecker } from "@erp4/platform";
import { staleLadderIssues } from "../application/config-check.ts";
import type { ItemsDeps } from "../application/deps.ts";

export function gradeLadderChecker(deps: ItemsDeps): ConfigChecker {
  return { code: "GRADE_LADDER_INVALID", check: (tx, gameId) => staleLadderIssues(tx, deps, gameId) };
}
