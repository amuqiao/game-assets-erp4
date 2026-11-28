// Public contract of the games module (pure declarations): what the host and other modules may call.
import type { Tx } from "@erp4/platform";

export const GAMES_MODULE_ID = "games";

/** What one start-up sync changed, as `<game>/<product>` keys. */
export interface ProductSyncReport {
  readonly registered: readonly string[];
  readonly reactivated: readonly string[];
  readonly deactivated: readonly string[];
}

export interface GamesService {
  /**
   * The start-up task of ADR-0023 §2: registers products new in the code, refreshes declared ones and deactivates the
   * ones that left it (their rows and items stay). Runs in the caller's transaction; concurrent runs serialise.
   */
  syncProducts(tx: Tx): Promise<ProductSyncReport>;
}
