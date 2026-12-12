// Public contract of the games module (pure declarations): what the host and other modules may call.
import type { Tx } from "@erp4/platform";
import type { AttributeConstraints, AttributeItemType, AttributeType, EnumValue } from "@erp4/sdk";
import type { z } from "zod";
import type { Product } from "./schemas.ts";

/** Constraints as the stored JSON carries them (an absent bound may read as undefined). */
type StoredConstraints = { readonly [K in keyof AttributeConstraints]?: AttributeConstraints[K] | undefined };

export const GAMES_MODULE_ID = "games";

export {
  AppearanceColor,
  AppearanceIcon,
  AttributeDeclaration,
  AttributeItemType,
  AttributeSource,
  AttributeType,
  Product,
} from "./schemas.ts";

/** What one start-up sync changed, as `<game>/<product>` keys. */
export interface ProductSyncReport {
  readonly registered: readonly string[];
  readonly reactivated: readonly string[];
  readonly deactivated: readonly string[];
}

/**
 * A registered product that left the code: the last declaration the sync saw (the G2 representation), so items of it
 * stay readable (titles, attribute types, source roles) after it is deactivated (ADR-0023 §2).
 */
export interface DeactivatedProduct {
  readonly id: string;
  readonly title_attribute: string;
  readonly attributes: readonly {
    readonly name: string;
    readonly type: AttributeType;
    readonly item_type: AttributeItemType | null;
    readonly constraints: StoredConstraints;
    readonly enum_values: readonly EnumValue[] | null;
    readonly required: boolean;
  }[];
  readonly media: { readonly content: readonly string[]; readonly report: readonly string[] | null };
  readonly sources: readonly {
    readonly role: string;
    readonly product_id: string;
    readonly required: boolean;
    readonly many: { readonly min: number; readonly max: number } | null;
    readonly required_on_restore: boolean;
  }[];
}

export interface GamesService {
  /**
   * The start-up task of ADR-0023 §2: registers products new in the code, refreshes declared ones and deactivates the
   * ones that left it (their rows and items stay). Runs in the caller's transaction; concurrent runs serialise.
   */
  syncProducts(tx: Tx): Promise<ProductSyncReport>;
  /** The game's registered products no longer declared in the code, with their last declaration. */
  deactivatedProducts(tx: Tx, gameId: string): Promise<readonly DeactivatedProduct[]>;
  /**
   * A product the game declares in the code, as G2 publishes it (`Product`, `deactivated_at: null`); undefined when the
   * game or the product is not declared. The single projection other modules hand out (W1, ADR-0040 §2.7).
   */
  declaredProduct(gameId: string, productId: string): z.output<typeof Product> | undefined;
}
