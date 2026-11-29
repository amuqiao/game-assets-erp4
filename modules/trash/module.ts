// The trash module (ADR-0012 §1, ADR-0020): the unified trash (T1–T3) over the kinds other modules register. No table,
// no package dependency on items or albums: the kinds come through the platform service `ctx.platform.trash`, bound
// after assembly. The behaviour arrives with M5 2B.
import { defineModule } from "@erp4/platform";
import { TRASH_ERRORS } from "./contract/errors.ts";
import { TRASH_MODULE_ID } from "./contract/index.ts";
import { trashRoutes } from "./interface/routes.ts";

export const trashModule = defineModule({
  name: TRASH_MODULE_ID,
  depends: [],
  errors: TRASH_ERRORS,
  build: () => ({ routes: trashRoutes() }),
});
