// The images module (ADR-0012 §1, ADR-0019): the image-buying child Job, evidence, the providers and each game's
// provider setting, the buy-once ledger and the purchase breaker. Depends on `jobs` (images.generate runs on the
// engine; the platform leaf contract `guard` / `recordCost` / `deadline_ms`). M4 step 1 is the skeleton: error codes,
// the declared routes and the tables; the Job type, service and use cases arrive with step 2A.
import { defineModule } from "@erp4/platform";
import { IMAGES_ERRORS } from "./contract/errors.ts";
import { IMAGES_MODULE_ID } from "./contract/index.ts";
import { imagesRoutes } from "./interface/routes.ts";

export const imagesModule = defineModule({
  name: IMAGES_MODULE_ID,
  depends: ["jobs"],
  errors: IMAGES_ERRORS,
  build: (ctx) => ({ routes: imagesRoutes({ registry: ctx.registry }) }),
});
