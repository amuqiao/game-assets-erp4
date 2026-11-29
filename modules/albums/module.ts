// The albums module (ADR-0012 §1, ADR-0026): albums, slots and cells, publishing, copying, candidates, allocation and
// export, placements of an item, and the allocator and exporter lists (G6, G7). Depends on `items` (candidates, locks,
// summaries, snapshots), `games` (products that left the code) and `jobs` (allocation and export are object-action
// Jobs). M3 step 1 is the skeleton: error codes and the declared routes; tables, use cases and Job types arrive with
// steps 2 and 4.
import { defineModule } from "@erp4/platform";
import { ALBUMS_ERRORS } from "./contract/errors.ts";
import { ALBUMS_MODULE_ID } from "./contract/index.ts";
import { albumsRoutes } from "./interface/routes.ts";

export const albumsModule = defineModule({
  name: ALBUMS_MODULE_ID,
  depends: ["jobs", "games", "items"],
  errors: ALBUMS_ERRORS,
  build: (ctx) => ({ routes: albumsRoutes({ registry: ctx.registry }) }),
});
