// The items module (ADR-0012 §1): items, their files, sources and grades. M2 step 1 declares its routes; the tables,
// use cases and the service other modules call arrive with M2 step 2.
import { defineModule } from "@erp4/platform";
import { ITEMS_MODULE_ID } from "./contract/index.ts";
import { itemsRoutes } from "./interface/routes.ts";

export const itemsModule = defineModule({
  name: ITEMS_MODULE_ID,
  depends: [],
  build: () => ({ routes: itemsRoutes() }),
});
