// Public contract of the production module (pure declarations): the execution side of game Job types. The host asks
// the service for every game's types as engine types (registered under the game, not the module: a game type keeps its
// own name `<game namespace>.<name>`) and registers them with the engine.
import type { AnyJobType } from "@erp4/jobs";

export const PRODUCTION_MODULE_ID = "production";

export { PRODUCTION_ERRORS } from "./errors.ts";
export { BATCH_RESULT, batchParams, PRODUCTION_RESULT, ProducedItemResult, productionParams } from "./shapes.ts";

export interface ProductionService {
  /**
   * Every game's Job declarations as engine types, in game then declaration order: production types (admission hook
   * locking inputs and freezing the target grade's ladder; the step writes files; the success hook creates items,
   * ranks and judges them), batches (frozen plan, one production child per entry, selection), composite and plain
   * types (game code run with the SDK's contexts).
   */
  gameJobTypes(): readonly AnyJobType[];
}
