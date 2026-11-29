// The audit module (ADR-0012 §1, ADR-0021; agent 裁决，M5): U1–U4 over the platform's `audit.records`, the retention
// settings (`audit.settings`) and, with M5 2D, the retention clean-up Job type and its per-game system schedule (why
// `jobs` is a dependency: `packages/platform` cannot depend on the engine). The behaviour arrives with M5 2D.
import { defineModule } from "@erp4/platform";
import { AUDIT_ERRORS } from "./contract/errors.ts";
import { AUDIT_MODULE_ID } from "./contract/index.ts";
import { auditRoutes } from "./interface/routes.ts";

export const auditModule = defineModule({
  name: AUDIT_MODULE_ID,
  depends: ["jobs"],
  errors: AUDIT_ERRORS,
  build: () => ({ routes: auditRoutes() }),
});
