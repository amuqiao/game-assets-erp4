// The schedules configuration checker (Y2; ADR-0017 §2, ADR-0013 §3; M5 2A): a schedule whose Job type is gone, no
// longer public (user schedules) or whose parameters no longer parse is reported as SCHEDULE_DEFINITION_INVALID.
import type { ConfigChecker } from "@erp4/platform";

function notImplemented(block: string): never {
  throw new Error(`Not implemented: M5 ${block}`);
}

export function scheduleDefinitionChecker(): ConfigChecker {
  return { code: "SCHEDULE_DEFINITION_INVALID", check: async () => notImplemented("2A") };
}
