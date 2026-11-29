// The production module (ADR-0012 §1): the Job user interface, and from M2 step 3 the execution side of production,
// batch and composite types (building items through the items service). M2 step 1 declares its routes.
import { defineModule } from "@erp4/platform";
import { PRODUCTION_MODULE_ID } from "./contract/index.ts";
import { jobRoutes } from "./interface/job-routes.ts";

export const productionModule = defineModule({
  name: PRODUCTION_MODULE_ID,
  depends: ["jobs", "items"],
  build: () => ({ routes: jobRoutes() }),
});
