// The play module (ADR-0012 §1, ADR-0029): play shares, the read-only play gateway (route group `play-gateway`),
// static hosting of player builds and the player list (G8). Depends on `items` (the shared item, its content and
// sources) and `games` (product declarations). M4 step 1 is the skeleton: error codes, the declared routes and the
// table; use cases, tokens, build checks and the static hosting arrive with step 2B.
import { defineModule } from "@erp4/platform";
import { PLAY_ERRORS } from "./contract/errors.ts";
import { PLAY_MODULE_ID } from "./contract/index.ts";
import { playRoutes } from "./interface/routes.ts";

export const playModule = defineModule({
  name: PLAY_MODULE_ID,
  depends: ["games", "items"],
  errors: PLAY_ERRORS,
  build: (ctx) => ({ routes: playRoutes({ registry: ctx.registry }) }),
});
